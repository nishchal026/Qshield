import { randomUUID } from 'node:crypto';
import {
  REASSESSMENT_LIMITS, ReassessmentRunSchema,
  type AccessContext, type DomainEvent, type DomainEventType, type ReassessmentChange, type ReassessmentRun, type ReassessmentTriggerType,
} from '../../contracts/index.js';
import type { Db } from '../../db/database.js';
import type { Logger } from '../../middleware/logger.js';
import { nowIso } from '../../repositories/common.js';
import type { EventBus, Reassessor } from '../boundaries.js';
import { loadOrgData, type IntelligenceDeps } from '../intelligence/context.js';
import { readinessFromData } from '../intelligence/supplierReadiness.js';
import type { MigrationEngineService } from '../migration/migrationEngine.js';

export const REASSESSMENT_METHODOLOGY = 'Event-driven, in-process: each run recomputes supplier readiness, blockers and active-plan '
  + 'feasibility with the existing on-demand engines and records the differences from the previous run. Runs happen only '
  + 'while the API is running; events published while it is down are not replayed (no external broker). Not continuous '
  + 'external monitoring.';

const SUBSCRIBED: readonly DomainEventType[] = [
  'supplier_evidence_update', 'supplier_invitation', 'evidence_request', 'evidence_access_grant', 'supplier_migration_commitment',
  'passport_revocation',
];

type Scope = { tenant_id: string; org_id: string };
const RANK: Record<string, number> = { ready: 3, partially_ready: 2, not_ready: 1, insufficiently_assessed: 0 };
const RISK: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4, unknown: 5 };

/** System context for internal recomputation of ONE scope. Never exposed; carries no permissions. */
const systemCtx = (s: Scope): AccessContext => ({ tenant_id: s.tenant_id, org_id: s.org_id, principal_id: 'qshield-reassessor', principal_type: 'service', permissions: [] });

/**
 * Reassessor boundary. Safety properties:
 * - Idempotent: a bus event is processed at most once (UNIQUE event_key = event_id).
 * - No recursion: runs never publish events, and a re-entrant trigger for a scope that is running is coalesced into
 *   one follow-up run.
 * - Bounded: at most REASSESSMENT_LIMITS.runs_kept_per_org runs are kept per organization (older derived rows are
 *   pruned; they hold no provenance).
 * - Scoped: a run reads only the event's own (tenant_id, org_id).
 */
export class ReassessmentService implements Reassessor {
  private readonly running = new Set<string>();
  private readonly pending = new Map<string, { type: ReassessmentTriggerType; ref: string | null; suppliers: string[] }>();

  constructor(private readonly db: Db, private readonly deps: IntelligenceDeps, private readonly engine: MigrationEngineService, private readonly logger?: Logger) {}

  subscribe(bus: EventBus): () => void {
    const offs = SUBSCRIBED.map((type) => bus.subscribe(type, async (e) => { await this.onEvent(e as DomainEvent); }));
    return () => offs.forEach((off) => off());
  }

  /** Reassessor boundary: processes the event and returns the events it emits (always none). */
  async onEvent(event: DomainEvent): Promise<DomainEvent[]> {
    if (!SUBSCRIBED.includes(event.event_type)) return [];
    const type = event.event_type as ReassessmentTriggerType;
    const p = event.payload as { supplier_id?: string; passport_id?: string; id?: string; revocation_id?: string };
    let suppliers = p.supplier_id ? [p.supplier_id] : [];
    if (event.event_type === 'passport_revocation' && p.passport_id) {
      const row = this.db.prepare('SELECT supplier_id FROM passports WHERE tenant_id = ? AND org_id = ? AND id = ?').get(event.tenant_id, event.org_id, p.passport_id) as { supplier_id: string } | undefined;
      suppliers = row ? [row.supplier_id] : [];
    }
    const ref = (p.id ?? p.revocation_id ?? p.passport_id ?? null) as string | null;
    this.run(event, { type, event_id: event.event_id, ref: ref && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(ref) ? ref : null }, suppliers);
    return [];
  }

  private readonly timers = new Map<string, { timer: ReturnType<typeof setTimeout>; scope: Scope; type: ReassessmentTriggerType; suppliers: Set<string> }>();

  /**
   * Coalesced trigger for bursts of writes: one run per scope after `delayMs` of quiet (0 = immediately). The timer is
   * unref'd, so it never keeps the process alive; pending runs are lost on shutdown (documented limitation).
   */
  schedule(s: Scope, type: ReassessmentTriggerType, suppliers: string[] = [], delayMs = 250): void {
    if (delayMs <= 0) { this.trigger(s, type, null, suppliers); return; }
    const key = `${s.tenant_id}|${s.org_id}`;
    const prev = this.timers.get(key);
    if (prev) clearTimeout(prev.timer);
    const entry = { scope: { tenant_id: s.tenant_id, org_id: s.org_id }, type, suppliers: new Set([...(prev?.suppliers ?? []), ...suppliers]),
      timer: setTimeout(() => { this.timers.delete(key); this.trigger(entry.scope, entry.type, null, [...entry.suppliers]); }, delayMs) };
    entry.timer.unref?.();
    this.timers.set(key, entry);
  }

  /** Runs every pending coalesced trigger now (tests, shutdown). */
  flush(): void {
    for (const [key, e] of [...this.timers]) { clearTimeout(e.timer); this.timers.delete(key); this.trigger(e.scope, e.type, null, [...e.suppliers]); }
  }

  /** Cancels pending coalesced triggers without running them. */
  cancelPending(): void {
    for (const e of this.timers.values()) clearTimeout(e.timer);
    this.timers.clear();
  }

  /** Direct trigger (registry writes, imports, manual runs). Errors are logged, never thrown to the caller's request. */
  trigger(ctx: Scope, type: ReassessmentTriggerType, ref: string | null = null, suppliers: string[] = []): ReassessmentRun | null {
    try {
      return this.run(ctx, { type, event_id: null, ref }, suppliers);
    } catch (err) {
      this.logger?.error('reassessment_failed', { trigger: type, error_name: err instanceof Error ? err.name : 'unknown' });
      return null;
    }
  }

  private run(s: Scope, trigger: ReassessmentRun['trigger'], suppliers: string[]): ReassessmentRun | null {
    const key = `${s.tenant_id}|${s.org_id}`;
    if (trigger.event_id && this.db.prepare('SELECT 1 AS x FROM reassessment_runs WHERE tenant_id = ? AND org_id = ? AND event_key = ?').get(s.tenant_id, s.org_id, trigger.event_id)) {
      return null; // duplicate delivery
    }
    if (this.running.has(key)) {
      const prev = this.pending.get(key);
      this.pending.set(key, { type: trigger.type, ref: trigger.ref, suppliers: [...new Set([...(prev?.suppliers ?? []), ...suppliers])] });
      return null;
    }
    this.running.add(key);
    try {
      const out = this.compute(s, trigger, suppliers);
      const next = this.pending.get(key);
      if (next) { this.pending.delete(key); this.compute(s, { type: next.type, event_id: null, ref: next.ref }, next.suppliers); }
      return out;
    } finally {
      this.running.delete(key);
    }
  }

  private compute(s: Scope, trigger: ReassessmentRun['trigger'], affected: string[]): ReassessmentRun {
    const ctx = systemCtx(s);
    const started = nowIso();
    const data = loadOrgData(this.deps, ctx);
    const readiness = readinessFromData(data);
    const blockers = this.engine.blockers(ctx, undefined).blockers;
    const plans = this.deps.migration.listPlans(ctx, { limit: 50, offset: 0 }).data.filter((p) => p.status === 'active').slice(0, REASSESSMENT_LIMITS.plans_per_run);
    const planSnaps = plans.map((p) => {
      const ev = this.engine.schedule(ctx, p.id).evaluation;
      return { plan_id: p.id, feasibility: ev.feasibility, completion_week: ev.completion_week, total_cost_minor: ev.total_cost_minor, currency: ev.currency };
    });
    const snapshot: ReassessmentRun['snapshot'] = {
      suppliers: readiness.slice(0, 500).map((r) => ({
        supplier_id: r.supplier_id, readiness_class: r.readiness_class, stage: r.stage, readiness_score: r.readiness_score,
        risk: r.quantum_migration_risk, confidence: r.evidence_confidence.level, stale_evidence: r.counts.stale_evidence,
      })),
      blockers_total: blockers.length,
      blockers_critical: blockers.filter((b) => b.severity === 'critical').length,
      stale_evidence: data.evidence.filter((e) => e.data.state === 'stale' || e.meta.expired).length,
      plans: planSnaps,
    };
    const previous = this.latest(s);
    const run = ReassessmentRunSchema.parse({
      id: `rr-${randomUUID()}`, tenant_id: s.tenant_id, org_id: s.org_id, trigger, status: 'completed', started_at: started, completed_at: nowIso(),
      affected_supplier_ids: [...new Set(affected)].slice(0, 500), snapshot,
      changes: previous ? diff(previous.snapshot, snapshot).slice(0, REASSESSMENT_LIMITS.changes_per_run) : [],
      methodology: REASSESSMENT_METHODOLOGY,
    });
    this.db.prepare('INSERT INTO reassessment_runs (tenant_id, org_id, id, trigger_type, event_key, started_at, doc) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(s.tenant_id, s.org_id, run.id, trigger.type, trigger.event_id, run.started_at, JSON.stringify(run));
    this.db.prepare(`DELETE FROM reassessment_runs WHERE tenant_id = ? AND org_id = ? AND id NOT IN
      (SELECT id FROM reassessment_runs WHERE tenant_id = ? AND org_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?)`)
      .run(s.tenant_id, s.org_id, s.tenant_id, s.org_id, REASSESSMENT_LIMITS.runs_kept_per_org);
    return run;
  }

  latest(s: Scope): ReassessmentRun | undefined {
    const r = this.db.prepare('SELECT doc FROM reassessment_runs WHERE tenant_id = ? AND org_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(s.tenant_id, s.org_id) as { doc: string } | undefined;
    return r ? (JSON.parse(r.doc) as ReassessmentRun) : undefined;
  }

  list(s: Scope, limit = 50): ReassessmentRun[] {
    const rows = this.db.prepare('SELECT doc FROM reassessment_runs WHERE tenant_id = ? AND org_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?').all(s.tenant_id, s.org_id, limit) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as ReassessmentRun);
  }
}

/** Differences between two snapshots, most important first. */
export function diff(prev: ReassessmentRun['snapshot'], next: ReassessmentRun['snapshot']): ReassessmentChange[] {
  const out: ReassessmentChange[] = [];
  const before = new Map(prev.suppliers.map((s) => [s.supplier_id, s]));
  for (const s of next.suppliers) {
    const subject = { kind: 'supplier' as const, id: s.supplier_id };
    const p = before.get(s.supplier_id);
    if (!p) { out.push({ kind: 'supplier_added', subject, from: null, to: s.readiness_class, severity: 'info', message: `Supplier ${s.supplier_id} entered the assessment (${s.readiness_class.replace(/_/g, ' ')}).` }); continue; }
    if (p.readiness_class !== s.readiness_class) {
      const worse = (RANK[s.readiness_class] ?? 0) < (RANK[p.readiness_class] ?? 0);
      out.push({ kind: 'supplier_readiness', subject, from: p.readiness_class, to: s.readiness_class, severity: worse ? 'high' : 'info',
        message: `Supplier ${s.supplier_id} readiness changed from ${p.readiness_class.replace(/_/g, ' ')} to ${s.readiness_class.replace(/_/g, ' ')}.` });
    }
    if (p.risk !== s.risk) {
      const worse = (RISK[s.risk] ?? 0) > (RISK[p.risk] ?? 0);
      out.push({ kind: 'supplier_risk', subject, from: p.risk, to: s.risk, severity: worse ? 'high' : 'info', message: `Supplier ${s.supplier_id} quantum migration risk changed from ${p.risk} to ${s.risk}.` });
    }
    if (s.stale_evidence > p.stale_evidence) {
      out.push({ kind: 'evidence_freshness', subject, from: String(p.stale_evidence), to: String(s.stale_evidence), severity: 'medium',
        message: `${s.stale_evidence - p.stale_evidence} more asset(s) of supplier ${s.supplier_id} now rely on stale or expired evidence.` });
    }
  }
  if (prev.blockers_total !== next.blockers_total || prev.blockers_critical !== next.blockers_critical) {
    out.push({ kind: 'blockers', subject: null, from: `${prev.blockers_total}/${prev.blockers_critical}`, to: `${next.blockers_total}/${next.blockers_critical}`,
      severity: next.blockers_critical > prev.blockers_critical ? 'critical' : next.blockers_total > prev.blockers_total ? 'medium' : 'info',
      message: `Migration blockers changed from ${prev.blockers_total} (${prev.blockers_critical} critical) to ${next.blockers_total} (${next.blockers_critical} critical).` });
  }
  const plans = new Map(prev.plans.map((p) => [p.plan_id, p]));
  for (const p of next.plans) {
    const q = plans.get(p.plan_id);
    if (q && q.feasibility !== p.feasibility) {
      out.push({ kind: 'plan_feasibility', subject: null, from: q.feasibility, to: p.feasibility, severity: p.feasibility === 'feasible' ? 'info' : 'critical',
        message: `Plan ${p.plan_id} baseline changed from ${q.feasibility.replace(/_/g, ' ')} to ${p.feasibility.replace(/_/g, ' ')}.` });
    }
  }
  const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
