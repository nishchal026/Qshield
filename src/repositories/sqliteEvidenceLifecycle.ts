import { randomUUID } from 'node:crypto';
import {
  EvidenceRecordSchema, type AccessContext, type DomainEvent, type EvidenceRecord, type EvidenceState, type NodeRef,
  type SupplierEvidenceUpdate,
} from '../contracts/index.js';
import { transaction, type Db } from '../db/database.js';
import { ApiError } from '../middleware/errors.js';
import type { Logger } from '../middleware/logger.js';
import type { EventBus, EvidenceLifecycle } from '../services/boundaries.js';
import { countRows, getDoc, missingIds, nodeExists, nowIso, paged, scope, type Page, type Paged } from './common.js';

/**
 * Explicit evidence state machine. `stale` and `contradictory` are system-derived (expiry / contradiction) and
 * cannot be submitted directly; `verified` is reachable only through an explicit transition by a principal with
 * evidence:write, which records who verified it and when. Qshield inferences can
 * never be promoted to confirmed/verified: new observed/claimed evidence must be submitted instead.
 */
export const TRANSITIONS: Record<EvidenceState, readonly EvidenceState[]> = {
  unknown: ['inferred', 'claimed', 'observed', 'stale'],
  inferred: ['claimed', 'observed', 'contradictory', 'stale'],
  claimed: ['confirmed', 'observed', 'verified', 'contradictory', 'stale'],
  observed: ['confirmed', 'verified', 'contradictory', 'stale'],
  confirmed: ['verified', 'contradictory', 'stale'],
  verified: ['contradictory', 'stale'],
  contradictory: ['claimed', 'observed', 'confirmed', 'verified', 'stale'],
  stale: ['claimed', 'observed', 'confirmed', 'verified'],
};
const SUBMITTABLE: readonly EvidenceState[] = ['unknown', 'inferred', 'claimed', 'observed', 'confirmed'];

export interface SubmittedEvidence { stored: EvidenceRecord; others: EvidenceRecord[] }
export interface EvidenceView { data: EvidenceRecord; meta: { version: number; expired: boolean } }
export interface HistoryEntry {
  version: number; change: 'created' | 'transition' | 'contradicted' | 'stale';
  from_state: EvidenceState | null; to_state: EvidenceState; reason: string; actor_id: string; at: string;
  record: EvidenceRecord;
}

const isExpired = (e: EvidenceRecord, asOf: Date): boolean =>
  (!!e.expires_at && Date.parse(e.expires_at) <= asOf.getTime())
  || (!!e.review_by && e.review_by < asOf.toISOString().slice(0, 10));

const unprocessable = (code: string, message: string, path: string, reason: string) =>
  new ApiError(422, code, message, [{ path, reason }]);

export class SqliteEvidenceLifecycle implements EvidenceLifecycle {
  constructor(private readonly db: Db, private readonly bus?: EventBus, private readonly logger?: Logger) {}

  private row(ctx: AccessContext, id: string): { record: EvidenceRecord; version: number } | undefined {
    const r = this.db.prepare('SELECT doc, version FROM evidence WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .get(...scope(ctx), id) as { doc: string; version: number } | undefined;
    return r ? { record: JSON.parse(r.doc) as EvidenceRecord, version: r.version } : undefined;
  }

  private appendHistory(ctx: AccessContext, rec: EvidenceRecord, version: number, change: HistoryEntry['change'],
    from: EvidenceState | null, reason: string, at: string): void {
    this.db.prepare(`INSERT INTO evidence_history (tenant_id, org_id, evidence_id, version, change, from_state, to_state, reason, actor_id, at, doc)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(...scope(ctx), rec.id, version, change, from, rec.state, reason, ctx.principal_id, at, JSON.stringify(rec));
  }

  /** Updates state (and history) of an existing record; returns the new record. Caller holds the transaction. */
  private applyState(ctx: AccessContext, id: string, to: EvidenceState, change: HistoryEntry['change'], reason: string,
    patch: Partial<EvidenceRecord> = {}): EvidenceRecord {
    const cur = this.row(ctx, id)!;
    const next = EvidenceRecordSchema.parse({ ...cur.record, ...patch, state: to });
    const at = nowIso();
    const version = cur.version + 1;
    this.db.prepare('UPDATE evidence SET state = ?, version = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ? AND version = ?')
      .run(to, version, JSON.stringify(next), at, ...scope(ctx), id, cur.version);
    this.appendHistory(ctx, next, version, change, cur.record.state, reason, at);
    return next;
  }

  /** Validated submission. Returns the stored record (state may become `contradictory`). */
  async submit(ctx: AccessContext, input: EvidenceRecord): Promise<EvidenceView> {
    const affected = this.submitSync(ctx, input);
    await this.publishSubmitted(ctx, affected);
    return this.view(ctx, affected.stored.id)!;
  }

  /**
   * Synchronous part of `submit`: validates and stores the record (joining the caller's transaction if one is
   * open, so callers can store evidence atomically with related rows). Call `publishSubmitted` after commit.
   */
  submitSync(ctx: AccessContext, input: EvidenceRecord): SubmittedEvidence {
    const ev = EvidenceRecordSchema.parse(input);
    if (ev.tenant_id !== ctx.tenant_id || ev.org_id !== ctx.org_id) {
      throw new ApiError(403, 'forbidden', 'Entity scope does not match the authenticated scope.');
    }
    if (!SUBMITTABLE.includes(ev.state)) {
      throw unprocessable('invalid_initial_state', 'Submitted evidence cannot start in this state.', 'state',
        'verified, contradictory and stale are set by the lifecycle only');
    }
    if (ev.verification.status === 'verified' || ev.verification.verified_at || ev.verification.verified_by) {
      throw unprocessable('verification_not_allowed', 'Verification is recorded only via a verified transition.', 'verification', 'cannot be self-asserted');
    }
    if (ev.kind === 'qshield_inference' && !['inferred', 'unknown'].includes(ev.state)) {
      throw unprocessable('invalid_initial_state', 'Qshield inferences can only be inferred or unknown.', 'state', 'inference cannot be asserted as fact');
    }
    if (ev.contradicts?.includes(ev.id) || ev.supersedes === ev.id) {
      throw unprocessable('invalid_reference', 'Evidence cannot reference itself.', 'contradicts', 'self reference');
    }
    const affected = transaction(this.db, () => {
      if (this.row(ctx, ev.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      if (!nodeExists(this.db, ctx, ev.subject)) throw unprocessable('invalid_reference', 'Request references an entity that does not exist in your scope.', 'subject', 'not found in scope');
      for (const [path, ids] of [['supersedes', ev.supersedes ? [ev.supersedes] : []], ['contradicts', ev.contradicts ?? []]] as const) {
        if (missingIds(this.db, 'evidence', ctx, ids).length) throw unprocessable('invalid_reference', 'Request references an entity that does not exist in your scope.', path, 'not found in scope');
      }
      const stored = ev.contradicts?.length ? { ...ev, state: 'contradictory' as const } : ev;
      const at = nowIso();
      this.db.prepare(`INSERT INTO evidence (tenant_id, org_id, id, subject_kind, subject_id, state, version, expires_at, review_by, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`)
        .run(...scope(ctx), stored.id, stored.subject.kind, stored.subject.id, stored.state, stored.expires_at ?? null,
          stored.review_by ?? null, JSON.stringify(stored), at, at);
      this.appendHistory(ctx, stored, 1, 'created', null, 'submitted', at);
      const others: EvidenceRecord[] = [];
      for (const id of new Set(ev.contradicts ?? [])) {
        const cur = this.row(ctx, id)!;
        others.push(cur.record.state === 'contradictory' ? cur.record
          : this.applyState(ctx, id, 'contradictory', 'contradicted', `contradicted_by:${ev.id}`));
      }
      return { stored, others };
    });
    return affected;
  }

  /** Publishes the events for a committed `submitSync`. Delivery failures are logged, never thrown. */
  async publishSubmitted(ctx: AccessContext, affected: SubmittedEvidence): Promise<void> {
    await this.emit(ctx, [affected.stored], 'added');
    if (affected.others.length) await this.emit(ctx, affected.others, 'updated');
  }

  async record(ctx: AccessContext, evidence: EvidenceRecord): Promise<void> {
    await this.submit(ctx, evidence);
  }

  view(ctx: AccessContext, id: string, asOf = new Date()): EvidenceView | undefined {
    const r = this.row(ctx, id);
    return r ? { data: r.record, meta: { version: r.version, expired: isExpired(r.record, asOf) } } : undefined;
  }

  list(ctx: AccessContext, page: Page, filter: { subject?: NodeRef | undefined; state?: EvidenceState | undefined } = {}): Paged<EvidenceView> {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.subject) { where.push('subject_kind = ? AND subject_id = ?'); params.push(filter.subject.kind, filter.subject.id); }
    if (filter.state) { where.push('state = ?'); params.push(filter.state); }
    const rows = this.db.prepare(`SELECT doc, version FROM evidence WHERE tenant_id = ? AND org_id = ? ${where.map((w) => `AND ${w}`).join(' ')}
      ORDER BY id LIMIT ? OFFSET ?`).all(...scope(ctx), ...params, page.limit + 1, page.offset) as { doc: string; version: number }[];
    const now = new Date();
    return paged(rows.map((r) => {
      const data = JSON.parse(r.doc) as EvidenceRecord;
      return { data, meta: { version: r.version, expired: isExpired(data, now) } };
    }), page);
  }

  count(ctx: AccessContext): number {
    return countRows(this.db, 'evidence', ctx);
  }

  history(ctx: AccessContext, id: string): HistoryEntry[] | undefined {
    if (!getDoc(this.db, 'evidence', ctx, id)) return undefined;
    const rows = this.db.prepare(`SELECT version, change, from_state, to_state, reason, actor_id, at, doc FROM evidence_history
      WHERE tenant_id = ? AND org_id = ? AND evidence_id = ? ORDER BY version`).all(...scope(ctx), id) as unknown as (Omit<HistoryEntry, 'record'> & { doc: string })[];
    return rows.map(({ doc, ...h }) => ({ ...h, record: JSON.parse(doc) as EvidenceRecord }));
  }

  async transitionVersioned(ctx: AccessContext, evidenceId: string, to: EvidenceState, reason: string, expectedVersion?: number): Promise<EvidenceView> {
    const rec = transaction(this.db, () => {
      const cur = this.row(ctx, evidenceId);
      if (!cur) throw new ApiError(404, 'not_found', 'Evidence not found.');
      if (expectedVersion !== undefined && expectedVersion !== cur.version) {
        throw new ApiError(409, 'version_conflict', 'Evidence was modified; reload and retry.');
      }
      if (!TRANSITIONS[cur.record.state].includes(to)) {
        throw new ApiError(409, 'invalid_transition', `Transition ${cur.record.state} -> ${to} is not allowed.`);
      }
      if (cur.record.kind === 'qshield_inference' && (to === 'confirmed' || to === 'verified')) {
        throw new ApiError(409, 'invalid_transition', 'Qshield inferences cannot be confirmed or verified; submit observed or claimed evidence.');
      }
      if (to === 'verified') {
        // Independent verification: never by a supplier principal, never by the principal that submitted the record.
        const submitter = this.db.prepare('SELECT actor_id FROM evidence_history WHERE tenant_id = ? AND org_id = ? AND evidence_id = ? AND version = 1')
          .get(...scope(ctx), evidenceId) as { actor_id: string } | undefined;
        if (ctx.principal_type === 'supplier' || submitter?.actor_id === ctx.principal_id) {
          throw new ApiError(403, 'verification_not_independent', 'Evidence must be verified by a principal independent of its submitter.');
        }
      }
      const patch: Partial<EvidenceRecord> = to === 'verified'
        ? { verification: { status: 'verified', verified_at: nowIso(), verified_by: ctx.principal_id } }
        : cur.record.verification.status === 'verified' ? { verification: { status: 'unverified' } } : {};
      return this.applyState(ctx, evidenceId, to, 'transition', reason, patch);
    });
    await this.emit(ctx, [rec], to === 'stale' ? 'expired' : 'updated');
    return this.view(ctx, evidenceId)!;
  }

  async transition(ctx: AccessContext, evidenceId: string, to: EvidenceState, reason: string): Promise<EvidenceRecord> {
    return (await this.transitionVersioned(ctx, evidenceId, to, reason)).data;
  }

  async markStale(ctx: AccessContext, asOf: Date): Promise<string[]> {
    const recs = transaction(this.db, () => {
      const rows = this.db.prepare(`SELECT id FROM evidence WHERE tenant_id = ? AND org_id = ? AND state <> 'stale'
        AND ((expires_at IS NOT NULL AND julianday(expires_at) <= julianday(?)) OR (review_by IS NOT NULL AND review_by < ?)) ORDER BY id`)
        .all(...scope(ctx), asOf.toISOString(), asOf.toISOString().slice(0, 10)) as { id: string }[];
      return rows.map((r) => this.applyState(ctx, r.id, 'stale', 'stale', `expired_as_of:${asOf.toISOString()}`));
    });
    if (recs.length) await this.emit(ctx, recs, 'expired');
    return recs.map((r) => r.id);
  }

  /** Resolves the supplier/product version a subject belongs to (explicit ownership only; nothing is inferred). */
  private supplierOf(ctx: AccessContext, subject: NodeRef, hops = 0): { supplier_id: string; product_version_id?: string } | undefined {
    if (subject.kind === 'supplier') return { supplier_id: subject.id };
    if (subject.kind === 'product_version') {
      const pv = this.db.prepare('SELECT supplier_id FROM product_versions WHERE tenant_id = ? AND org_id = ? AND id = ?')
        .get(...scope(ctx), subject.id) as { supplier_id: string } | undefined;
      return pv ? { supplier_id: pv.supplier_id, product_version_id: subject.id } : undefined;
    }
    if (subject.kind === 'crypto_asset' && hops === 0) {
      const ca = this.db.prepare('SELECT owner_kind, owner_id FROM crypto_assets WHERE tenant_id = ? AND org_id = ? AND id = ?')
        .get(...scope(ctx), subject.id) as { owner_kind: NodeRef['kind'] | null; owner_id: string | null } | undefined;
      return ca?.owner_kind && ca.owner_id ? this.supplierOf(ctx, { kind: ca.owner_kind, id: ca.owner_id }, 1) : undefined;
    }
    return undefined;
  }

  /**
   * Publishes one `supplier_evidence_update` per affected supplier/product version. Subjects with no explicit
   * supplier ownership (business services, organizations, unowned assets) have no shared event type yet.
   */
  private async emit(ctx: AccessContext, records: EvidenceRecord[], change: SupplierEvidenceUpdate['change']): Promise<void> {
    if (!this.bus) return;
    const groups = new Map<string, SupplierEvidenceUpdate>();
    for (const r of records) {
      const owner = this.supplierOf(ctx, r.subject);
      if (!owner) continue;
      const key = `${owner.supplier_id}|${owner.product_version_id ?? ''}`;
      const g = groups.get(key) ?? { tenant_id: ctx.tenant_id, org_id: ctx.org_id, ...owner, evidence_ids: [], change };
      g.evidence_ids.push(r.id);
      groups.set(key, g);
    }
    for (const payload of groups.values()) {
      const event: DomainEvent = {
        event_id: randomUUID(), event_type: 'supplier_evidence_update', schema_version: '1.0', occurred_at: nowIso(),
        tenant_id: ctx.tenant_id, org_id: ctx.org_id, actor_id: ctx.principal_id, payload,
      };
      try {
        await this.bus.publish(event);
      } catch (err) {
        // The state change is already committed; report delivery failure in logs rather than failing the request.
        this.logger?.error('event_publish_failed', { event_id: event.event_id, event_type: event.event_type,
          error_name: err instanceof Error ? err.name : 'unknown' });
      }
    }
  }
}
