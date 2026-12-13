import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ConsentRecordSchema, EvidenceAccessGrantSchema, EvidenceRecordSchema, SharedEvidencePackageSchema, TRUST_LIMITS, TrustEvidenceRequestSchema,
  TrustInvitationSchema,
  type AccessContext, type ConsentRecord, type DomainEvent, type EvidenceAccessGrant, type EvidenceGrantView, type EvidenceRecord,
  type EvidenceRequestApprove, type OrgRef, type QuantumPassport, type SharedEvidenceItem, type SharedEvidencePackage,
  type TrustEvidenceRequest, type TrustEvidenceRequestCreate, type TrustHistoryEntry, type TrustInvitation, type TrustInvitationCreate,
} from '../../contracts/index.js';
import { transaction, type Db } from '../../db/database.js';
import { ApiError } from '../../middleware/errors.js';
import type { Logger } from '../../middleware/logger.js';
import { exists, nowIso, scope } from '../../repositories/common.js';
import type { EventBus } from '../boundaries.js';
import type { PassportService } from '../passport/passportService.js';

const DAY_MS = 86_400_000;
const hashCode = (code: string): string => createHash('sha256').update(code, 'utf8').digest('hex');
export const generateInvitationCode = (): string => `qsi_${randomBytes(32).toString('base64url')}`;

export const SHARING_STATEMENT = 'Only the fields listed here leave the supplier\'s workspace, and only for the evidence and passports '
  + 'the supplier approved. Evidence is metadata about the supplier\'s own records (kind, state, dates, confidence, digests); '
  + 'no raw CBOM, source code, file paths, keys or credentials are stored or shared. A shared record is the supplier\'s '
  + 'declaration unless its state says otherwise.';

const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);
const invalidTransition = (message: string) => new ApiError(409, 'invalid_transition', message);
const sameOrg = (a: OrgRef, b: OrgRef) => a.tenant_id === b.tenant_id && a.org_id === b.org_id;
const orgOf = (ctx: AccessContext): OrgRef => ({ tenant_id: ctx.tenant_id, org_id: ctx.org_id });

/** Effective status: a pending invitation past expires_at is expired even before it is persisted as such. */
export function invitationStatus(inv: TrustInvitation, now = new Date()): TrustInvitation['status'] {
  return inv.status === 'pending' && Date.parse(inv.expires_at) <= now.getTime() ? 'expired' : inv.status;
}
export function requestStatus(req: TrustEvidenceRequest, now = new Date()): TrustEvidenceRequest['status'] {
  return req.status === 'open' && req.due !== undefined && req.due < now.toISOString().slice(0, 10) ? 'expired' : req.status;
}
export function grantStatus(grant: EvidenceAccessGrant, now = new Date()): 'active' | 'revoked' | 'expired' {
  if (grant.revoked_at) return 'revoked';
  return grant.expires_at && Date.parse(grant.expires_at) <= now.getTime() ? 'expired' : 'active';
}

const isStale = (e: EvidenceRecord, now: Date) => e.state === 'stale'
  || (!!e.expires_at && Date.parse(e.expires_at) <= now.getTime()) || (!!e.review_by && e.review_by < now.toISOString().slice(0, 10));

/** The approved projection of one evidence record: the only evidence fields that cross the organization boundary. */
export function projectEvidence(e: EvidenceRecord, now = new Date()): SharedEvidenceItem {
  return {
    evidence_id: e.id, kind: e.kind, state: e.state, subject_kind: e.subject.kind, collected_at: e.collected_at,
    confidence_level: e.confidence.level, verification_status: e.verification.status,
    ...(e.expires_at ? { expires_at: e.expires_at } : {}), ...(e.content_sha256 ? { content_sha256: e.content_sha256 } : {}),
    stale: isStale(e, now),
  };
}

/**
 * Supplier trust network: invitations, evidence requests, consent, scoped grants and status history.
 *
 * Authorization model (all identities from the authenticated AccessContext, never from the body):
 * - The enterprise (inviting org) owns invitations and requests; the supplier org owns consent records and grants.
 * - A supplier org becomes the counterpart of an invitation only by presenting its one-time code.
 * - Every query binds the caller's own (tenant_id, org_id) to exactly one side (owner or counterpart columns);
 *   cross-scope ids are indistinguishable from missing ones (404).
 * - Evidence of the supplier is read for the enterprise only through an active, unexpired, unrevoked grant whose
 *   grantee is the caller, while the relationship (accepted invitation) is still active, and only for the ids and
 *   fields in the grant. Revocation takes effect for every later retrieval.
 */
export class TrustNetworkService {
  constructor(private readonly db: Db, private readonly passports: PassportService, private readonly bus?: EventBus, private readonly logger?: Logger) {}

  /* ---------- helpers ---------- */

  private history(owner: OrgRef, counterpart: OrgRef | null, entity: TrustHistoryEntry['entity'], id: string, from: string | null, to: string, ctx: AccessContext, at: string): void {
    this.db.prepare(`INSERT INTO trust_history (owner_tenant_id, owner_org_id, counterpart_tenant_id, counterpart_org_id, entity, entity_id, from_status, to_status, actor_id, actor_org_id, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(owner.tenant_id, owner.org_id, counterpart?.tenant_id ?? null, counterpart?.org_id ?? null, entity, id, from, to, ctx.principal_id, ctx.org_id, at);
  }

  private async publish(envelope: OrgRef, ctx: AccessContext, event: Omit<DomainEvent, 'event_id' | 'schema_version' | 'occurred_at' | 'tenant_id' | 'org_id' | 'actor_id'>): Promise<void> {
    if (!this.bus) return;
    const full = { event_id: randomUUID(), schema_version: '1.0', occurred_at: nowIso(), ...envelope, actor_id: ctx.principal_id, ...event } as DomainEvent;
    try { await this.bus.publish(full); } catch (err) {
      this.logger?.error('event_publish_failed', { event_id: full.event_id, event_type: full.event_type, error_name: err instanceof Error ? err.name : 'unknown' });
    }
  }

  private invitationEvent(inv: TrustInvitation) {
    return { event_type: 'supplier_invitation' as const, payload: { id: inv.id, tenant_id: inv.tenant_id, org_id: inv.org_id, supplier_id: inv.supplier_id,
      requested_permissions: inv.requested_permissions, status: inv.status, invited_at: inv.invited_at, expires_at: inv.expires_at } };
  }
  private requestEvent(r: TrustEvidenceRequest) {
    return { event_type: 'evidence_request' as const, payload: { id: r.id, tenant_id: r.tenant_id, org_id: r.org_id, supplier_id: r.supplier_id,
      requested_kinds: r.requested_kinds, status: r.status, ...(r.due ? { due: r.due } : {}) } };
  }

  private writeInvitation(inv: TrustInvitation): void {
    this.db.prepare(`UPDATE supplier_invitations SET status = ?, counterpart_tenant_id = ?, counterpart_org_id = ?, doc = ?, updated_at = ?
      WHERE tenant_id = ? AND org_id = ? AND id = ?`)
      .run(inv.status, inv.supplier_org?.tenant_id ?? null, inv.supplier_org?.org_id ?? null, JSON.stringify(TrustInvitationSchema.parse(inv)), nowIso(), inv.tenant_id, inv.org_id, inv.id);
  }

  private writeRequest(r: TrustEvidenceRequest): void {
    this.db.prepare('UPDATE evidence_requests SET status = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .run(r.status, JSON.stringify(TrustEvidenceRequestSchema.parse(r)), nowIso(), r.tenant_id, r.org_id, r.id);
  }

  private ownInvitation(ctx: AccessContext, id: string): TrustInvitation | undefined {
    const r = this.db.prepare('SELECT doc FROM supplier_invitations WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { doc: string } | undefined;
    return r ? (JSON.parse(r.doc) as TrustInvitation) : undefined;
  }

  private invitationByOwner(owner: OrgRef, id: string): TrustInvitation | undefined {
    const r = this.db.prepare('SELECT doc FROM supplier_invitations WHERE tenant_id = ? AND org_id = ? AND id = ?').get(owner.tenant_id, owner.org_id, id) as { doc: string } | undefined;
    return r ? (JSON.parse(r.doc) as TrustInvitation) : undefined;
  }

  /** Persists an observed expiry (separate transaction, so the caller can then reject the request). */
  private expireIfDue(inv: TrustInvitation, ctx: AccessContext): TrustInvitation {
    if (inv.status !== 'pending' || invitationStatus(inv) !== 'expired') return inv;
    const next = { ...inv, status: 'expired' as const };
    transaction(this.db, () => { this.writeInvitation(next); this.history(inv, null, 'invitation', inv.id, 'pending', 'expired', ctx, nowIso()); });
    return next;
  }

  /* ---------- enterprise: invitations ---------- */

  createInvitation(ctx: AccessContext, input: TrustInvitationCreate, now = new Date()): { invitation: TrustInvitation; code: string } {
    if (!exists(this.db, 'suppliers', ctx, input.supplier_id)) {
      throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'supplier_id', reason: 'not found in scope' }]);
    }
    const code = generateInvitationCode();
    const invitation = TrustInvitationSchema.parse({
      id: `inv-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, supplier_id: input.supplier_id,
      requested_permissions: input.requested_permissions ?? ['supplier:respond', 'evidence:share'], status: 'pending',
      invited_at: now.toISOString(), invited_by: ctx.principal_id,
      expires_at: new Date(now.getTime() + (input.expires_in_days ?? TRUST_LIMITS.invitation_default_days) * DAY_MS).toISOString(),
      ...(input.note ? { note: input.note } : {}),
    });
    transaction(this.db, () => {
      this.db.prepare(`INSERT INTO supplier_invitations (tenant_id, org_id, id, supplier_id, code_sha256, status, expires_at, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(...scope(ctx), invitation.id, invitation.supplier_id, hashCode(code), 'pending', invitation.expires_at, JSON.stringify(invitation), invitation.invited_at, invitation.invited_at);
      this.history(ctx, null, 'invitation', invitation.id, null, 'pending', ctx, invitation.invited_at);
    });
    return { invitation, code };
  }

  listInvitations(ctx: AccessContext, now = new Date()): TrustInvitation[] {
    const rows = this.db.prepare('SELECT doc FROM supplier_invitations WHERE tenant_id = ? AND org_id = ? ORDER BY created_at DESC, id LIMIT 500').all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => { const inv = JSON.parse(r.doc) as TrustInvitation; return { ...inv, status: invitationStatus(inv, now) }; });
  }

  async revokeInvitation(ctx: AccessContext, id: string): Promise<TrustInvitation> {
    const next = transaction(this.db, () => {
      const inv = this.ownInvitation(ctx, id);
      if (!inv) throw notFound('Invitation');
      const status = invitationStatus(inv);
      if (status !== 'pending' && status !== 'accepted') throw invalidTransition(`An invitation in status ${status} cannot be revoked.`);
      const at = nowIso();
      const updated: TrustInvitation = { ...inv, status: 'revoked', revoked_at: at };
      this.writeInvitation(updated);
      this.history(ctx, inv.supplier_org ?? null, 'invitation', id, status, 'revoked', ctx, at);
      return updated;
    });
    await this.publish(ctx, ctx, this.invitationEvent(next));
    return next;
  }

  /* ---------- supplier: respond to an invitation (by code) ---------- */

  async respond(ctx: AccessContext, code: string, decision: 'accepted' | 'declined'): Promise<TrustInvitation> {
    const row = this.db.prepare('SELECT tenant_id, org_id, id FROM supplier_invitations WHERE code_sha256 = ?').get(hashCode(code)) as OrgRef & { id: string } | undefined;
    if (!row) throw notFound('Invitation');
    let inv = this.invitationByOwner(row, row.id)!;
    if (sameOrg(inv, orgOf(ctx))) throw new ApiError(422, 'self_invitation', 'An organization cannot respond to its own invitation.');
    inv = this.expireIfDue(inv, ctx);
    if (inv.status === 'expired') throw new ApiError(410, 'invitation_expired', 'This invitation has expired.');
    if (inv.status !== 'pending') throw invalidTransition(`An invitation in status ${inv.status} cannot be answered.`);
    const at = nowIso();
    const next: TrustInvitation = { ...inv, status: decision, supplier_org: orgOf(ctx), responded_at: at, responded_by: ctx.principal_id };
    transaction(this.db, () => {
      this.writeInvitation(next);
      this.history(inv, orgOf(ctx), 'invitation', inv.id, 'pending', decision, ctx, at);
    });
    await this.publish(inv, ctx, this.invitationEvent(next));
    return next;
  }

  /** Relationships where the caller's organization is the supplier (accepted or declined by it). */
  listRelationships(ctx: AccessContext): TrustInvitation[] {
    const rows = this.db.prepare('SELECT doc FROM supplier_invitations WHERE counterpart_tenant_id = ? AND counterpart_org_id = ? ORDER BY created_at DESC, id LIMIT 500')
      .all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as TrustInvitation);
  }

  /* ---------- enterprise: evidence requests ---------- */

  async createRequest(ctx: AccessContext, input: TrustEvidenceRequestCreate, now = new Date()): Promise<TrustEvidenceRequest> {
    const inv = this.ownInvitation(ctx, input.invitation_id);
    if (!inv) throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'invitation_id', reason: 'not found in scope' }]);
    if (inv.status !== 'accepted' || !inv.supplier_org) throw new ApiError(409, 'relationship_inactive', 'Evidence can only be requested from a supplier that accepted the invitation.');
    const kinds = [...new Set(input.requested_kinds)].sort();
    const open = this.db.prepare(`SELECT doc FROM evidence_requests WHERE tenant_id = ? AND org_id = ? AND invitation_id = ? AND status = 'open'`).all(...scope(ctx), inv.id) as { doc: string }[];
    if (open.some((r) => { const d = JSON.parse(r.doc) as TrustEvidenceRequest; return requestStatus(d, now) === 'open' && [...d.requested_kinds].sort().join() === kinds.join(); })) {
      throw new ApiError(409, 'duplicate_request', 'An open request for the same evidence kinds already exists for this supplier.');
    }
    const request = TrustEvidenceRequestSchema.parse({
      id: `req-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, invitation_id: inv.id, supplier_id: inv.supplier_id,
      requested_kinds: kinds, purpose: input.purpose, status: 'open', ...(input.due ? { due: input.due } : {}), ...(input.note ? { note: input.note } : {}),
      requested_at: now.toISOString(), requested_by: ctx.principal_id,
    });
    transaction(this.db, () => {
      this.db.prepare(`INSERT INTO evidence_requests (tenant_id, org_id, id, invitation_id, status, counterpart_tenant_id, counterpart_org_id, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(...scope(ctx), request.id, inv.id, 'open', inv.supplier_org!.tenant_id, inv.supplier_org!.org_id, JSON.stringify(request), request.requested_at, request.requested_at);
      this.history(ctx, inv.supplier_org!, 'evidence_request', request.id, null, 'open', ctx, request.requested_at);
    });
    await this.publish(ctx, ctx, this.requestEvent(request));
    return request;
  }

  listRequests(ctx: AccessContext, now = new Date()): TrustEvidenceRequest[] {
    const rows = this.db.prepare('SELECT doc FROM evidence_requests WHERE tenant_id = ? AND org_id = ? ORDER BY created_at DESC, id LIMIT 500').all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => { const d = JSON.parse(r.doc) as TrustEvidenceRequest; return { ...d, status: requestStatus(d, now) }; });
  }

  /* ---------- supplier: review requests ---------- */

  listInbox(ctx: AccessContext, now = new Date()): TrustEvidenceRequest[] {
    const rows = this.db.prepare('SELECT doc FROM evidence_requests WHERE counterpart_tenant_id = ? AND counterpart_org_id = ? ORDER BY created_at DESC, id LIMIT 500')
      .all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => { const d = JSON.parse(r.doc) as TrustEvidenceRequest; return { ...d, status: requestStatus(d, now) }; });
  }

  private inboxRequest(ctx: AccessContext, id: string): { request: TrustEvidenceRequest; invitation: TrustInvitation } {
    const r = this.db.prepare('SELECT doc FROM evidence_requests WHERE id = ? AND counterpart_tenant_id = ? AND counterpart_org_id = ?').get(id, ...scope(ctx)) as { doc: string } | undefined;
    if (!r) throw notFound('Evidence request');
    const request = JSON.parse(r.doc) as TrustEvidenceRequest;
    const invitation = this.invitationByOwner(request, request.invitation_id)!;
    return { request, invitation };
  }

  private ownEvidence(ctx: AccessContext, ids: readonly string[], allowedKinds: readonly string[]): EvidenceRecord[] {
    return [...new Set(ids)].map((id) => {
      const row = this.db.prepare('SELECT doc FROM evidence WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { doc: string } | undefined;
      if (!row) throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'evidence_ids', reason: 'not found in scope' }]);
      const e = EvidenceRecordSchema.parse(JSON.parse(row.doc));
      if (!allowedKinds.includes(e.kind)) throw new ApiError(422, 'out_of_requested_scope', 'Only evidence of the requested kinds can be shared for this request.', [{ path: 'evidence_ids', reason: 'kind not requested' }]);
      return e;
    });
  }

  private ownPassports(ctx: AccessContext, ids: readonly string[]): QuantumPassport[] {
    return [...new Set(ids)].map((id) => {
      const p = this.passports.get(ctx, id);
      if (!p) throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'passport_ids', reason: 'not found in scope' }]);
      if (p.meta.status !== 'active') throw new ApiError(422, 'passport_not_active', 'Only active (unexpired, unrevoked) passports can be shared.', [{ path: 'passport_ids', reason: p.meta.status }]);
      return p.data;
    });
  }

  private checkReviewable(request: TrustEvidenceRequest, invitation: TrustInvitation): void {
    const status = requestStatus(request);
    if (status !== 'open') throw invalidTransition(`A request in status ${status} cannot be answered.`);
    if (invitation.status !== 'accepted') throw new ApiError(409, 'relationship_inactive', 'The relationship for this request is no longer active.');
  }

  /** Exactly what the enterprise would receive if the supplier approved these items (nothing is stored). */
  preview(ctx: AccessContext, requestId: string, input: EvidenceRequestApprove, now = new Date()): SharedEvidencePackage {
    const { request, invitation } = this.inboxRequest(ctx, requestId);
    this.checkReviewable(request, invitation);
    const evidence = this.ownEvidence(ctx, input.evidence_ids, request.requested_kinds);
    const passports = this.ownPassports(ctx, input.passport_ids ?? []);
    return SharedEvidencePackageSchema.parse({
      mode: 'real', grant_id: null, request_id: request.id, grantor_org_id: ctx.org_id, generated_at: now.toISOString(),
      expires_at: new Date(now.getTime() + input.expires_in_days * DAY_MS).toISOString(),
      evidence: evidence.map((e) => projectEvidence(e, now)), passports: passports.map(stripRevocation), statement: SHARING_STATEMENT,
    });
  }

  async approve(ctx: AccessContext, requestId: string, input: EvidenceRequestApprove, now = new Date()): Promise<EvidenceGrantView> {
    const out = transaction(this.db, () => {
      const { request, invitation } = this.inboxRequest(ctx, requestId);
      this.checkReviewable(request, invitation);
      const evidence = this.ownEvidence(ctx, input.evidence_ids, request.requested_kinds);
      this.ownPassports(ctx, input.passport_ids ?? []);
      const at = now.toISOString();
      const expires = new Date(now.getTime() + input.expires_in_days * DAY_MS).toISOString();
      const enterprise: OrgRef = { tenant_id: request.tenant_id, org_id: request.org_id };
      const consent = ConsentRecordSchema.parse({
        id: `cns-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, grantor: { kind: 'organization', id: ctx.org_id },
        grantee_org_id: enterprise.org_id, grantee_tenant_id: enterprise.tenant_id, purpose: 'evidence_sharing',
        data_categories: request.requested_kinds, status: 'active', granted_at: at, expires_at: expires,
      });
      const grant = EvidenceAccessGrantSchema.parse({
        id: `grt-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, evidence_ids: evidence.map((e) => e.id),
        grantee_org_id: enterprise.org_id, grantee_tenant_id: enterprise.tenant_id, permissions: ['evidence:read'], consent_id: consent.id,
        granted_at: at, expires_at: expires, request_id: request.id, ...(input.passport_ids?.length ? { passport_ids: [...new Set(input.passport_ids)] } : {}),
      });
      this.db.prepare(`INSERT INTO consent_records (tenant_id, org_id, id, purpose, grantee_tenant_id, grantee_org_id, status, expires_at, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...scope(ctx), consent.id, consent.purpose, enterprise.tenant_id, enterprise.org_id, 'active', expires, JSON.stringify(consent), at, at);
      this.db.prepare(`INSERT INTO evidence_grants (tenant_id, org_id, id, grantee_tenant_id, grantee_org_id, request_tenant_id, request_org_id, request_id, consent_id, expires_at, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...scope(ctx), grant.id, enterprise.tenant_id, enterprise.org_id, enterprise.tenant_id, enterprise.org_id, request.id, consent.id, expires, JSON.stringify(grant), at, at);
      const updated: TrustEvidenceRequest = { ...request, status: 'fulfilled', responded_at: at, responded_by: ctx.principal_id, grant_id: grant.id };
      this.writeRequest(updated);
      this.history(enterprise, orgOf(ctx), 'evidence_request', request.id, 'open', 'fulfilled', ctx, at);
      this.history(ctx, enterprise, 'consent', consent.id, null, 'active', ctx, at);
      this.history(ctx, enterprise, 'grant', grant.id, null, 'active', ctx, at);
      return { grant, consent, request: updated, enterprise, invitation };
    });
    await this.publish(out.enterprise, ctx, this.requestEvent(out.request));
    await this.publish(out.enterprise, ctx, { event_type: 'evidence_access_grant', payload: out.grant });
    return { data: out.grant, meta: { status: 'active', invitation_id: out.invitation.id, consent: out.consent } };
  }

  async decline(ctx: AccessContext, requestId: string, reason: NonNullable<TrustEvidenceRequest['decline_reason']>): Promise<TrustEvidenceRequest> {
    const out = transaction(this.db, () => {
      const { request, invitation } = this.inboxRequest(ctx, requestId);
      this.checkReviewable(request, invitation);
      const at = nowIso();
      const updated: TrustEvidenceRequest = { ...request, status: 'declined', responded_at: at, responded_by: ctx.principal_id, decline_reason: reason };
      this.writeRequest(updated);
      this.history(request, orgOf(ctx), 'evidence_request', request.id, 'open', 'declined', ctx, at);
      return updated;
    });
    await this.publish(out, ctx, this.requestEvent(out));
    return out;
  }

  /* ---------- grants ---------- */

  private grantView(grant: EvidenceAccessGrant, consent: ConsentRecord, invitationId: string, now = new Date()): EvidenceGrantView {
    const status = grantStatus(grant, now);
    return { data: grant, meta: { status, invitation_id: invitationId, consent: { ...consent, status: status === 'active' ? 'active' : status } } };
  }

  private consentOf(owner: OrgRef, id: string): ConsentRecord {
    const r = this.db.prepare('SELECT doc FROM consent_records WHERE tenant_id = ? AND org_id = ? AND id = ?').get(owner.tenant_id, owner.org_id, id) as { doc: string };
    return JSON.parse(r.doc) as ConsentRecord;
  }

  private invitationIdOf(grant: EvidenceAccessGrant): string {
    const r = this.db.prepare('SELECT invitation_id FROM evidence_requests WHERE tenant_id = ? AND org_id = ? AND id = ?').get(grant.grantee_tenant_id ?? '', grant.grantee_org_id, grant.request_id ?? '') as { invitation_id: string } | undefined;
    return r?.invitation_id ?? 'unknown';
  }

  /** Grants issued by the caller's (supplier) organization. */
  listIssuedGrants(ctx: AccessContext): EvidenceGrantView[] {
    const rows = this.db.prepare('SELECT doc FROM evidence_grants WHERE tenant_id = ? AND org_id = ? ORDER BY created_at DESC, id LIMIT 500').all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => { const g = JSON.parse(r.doc) as EvidenceAccessGrant; return this.grantView(g, this.consentOf(ctx, g.consent_id), this.invitationIdOf(g)); });
  }

  /** Grants received by the caller's (enterprise) organization. */
  listReceivedGrants(ctx: AccessContext): EvidenceGrantView[] {
    const rows = this.db.prepare('SELECT tenant_id, org_id, doc FROM evidence_grants WHERE grantee_tenant_id = ? AND grantee_org_id = ? ORDER BY created_at DESC, id LIMIT 500')
      .all(...scope(ctx)) as (OrgRef & { doc: string })[];
    return rows.map((r) => { const g = JSON.parse(r.doc) as EvidenceAccessGrant; return this.grantView(g, this.consentOf(r, g.consent_id), this.invitationIdOf(g)); });
  }

  async revokeGrant(ctx: AccessContext, grantId: string): Promise<EvidenceGrantView> {
    const out = transaction(this.db, () => {
      const r = this.db.prepare('SELECT doc FROM evidence_grants WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), grantId) as { doc: string } | undefined;
      if (!r) throw notFound('Grant');
      const grant = JSON.parse(r.doc) as EvidenceAccessGrant;
      const status = grantStatus(grant);
      if (status !== 'active') throw invalidTransition(`A grant in status ${status} cannot be revoked.`);
      const at = nowIso();
      const next = EvidenceAccessGrantSchema.parse({ ...grant, revoked_at: at });
      const consent = ConsentRecordSchema.parse({ ...this.consentOf(ctx, grant.consent_id), status: 'revoked', revoked_at: at });
      this.db.prepare('UPDATE evidence_grants SET revoked_at = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?').run(at, JSON.stringify(next), at, ...scope(ctx), grantId);
      this.db.prepare('UPDATE consent_records SET status = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?').run('revoked', JSON.stringify(consent), at, ...scope(ctx), consent.id);
      const grantee: OrgRef = { tenant_id: grant.grantee_tenant_id ?? '', org_id: grant.grantee_org_id };
      this.history(ctx, grantee, 'grant', grantId, 'active', 'revoked', ctx, at);
      this.history(ctx, grantee, 'consent', consent.id, 'active', 'revoked', ctx, at);
      return { grant: next, consent, grantee };
    });
    await this.publish(out.grantee, ctx, { event_type: 'evidence_access_grant', payload: out.grant });
    return this.grantView(out.grant, out.consent, this.invitationIdOf(out.grant));
  }

  /** The grant the caller receives, with its active state checked (403 with a fixed reason when inactive). */
  private activeReceivedGrant(ctx: AccessContext, grantId: string, now = new Date()): { grant: EvidenceAccessGrant; grantor: OrgRef } {
    const r = this.db.prepare('SELECT tenant_id, org_id, doc FROM evidence_grants WHERE id = ? AND grantee_tenant_id = ? AND grantee_org_id = ?').get(grantId, ...scope(ctx)) as (OrgRef & { doc: string }) | undefined;
    if (!r) throw notFound('Grant');
    const grant = JSON.parse(r.doc) as EvidenceAccessGrant;
    const status = grantStatus(grant, now);
    if (status === 'revoked') throw new ApiError(403, 'grant_revoked', 'The supplier revoked this access grant.');
    if (status === 'expired') throw new ApiError(403, 'grant_expired', 'This access grant has expired.');
    const inv = this.invitationByOwner(ctx, this.invitationIdOf(grant));
    if (!inv || inv.status !== 'accepted') throw new ApiError(403, 'relationship_inactive', 'The supplier relationship for this grant is no longer active.');
    return { grant, grantor: { tenant_id: r.tenant_id, org_id: r.org_id } };
  }

  /** Enterprise retrieval of exactly the approved evidence projection and passports. */
  retrieve(ctx: AccessContext, grantId: string, now = new Date()): SharedEvidencePackage {
    const { grant, grantor } = this.activeReceivedGrant(ctx, grantId, now);
    const evidence = grant.evidence_ids.flatMap((id) => {
      const row = this.db.prepare('SELECT doc FROM evidence WHERE tenant_id = ? AND org_id = ? AND id = ?').get(grantor.tenant_id, grantor.org_id, id) as { doc: string } | undefined;
      return row ? [projectEvidence(JSON.parse(row.doc) as EvidenceRecord, now)] : [];
    });
    const passports = (grant.passport_ids ?? []).flatMap((id) => { const p = this.passports.getInScope(grantor, id, now); return p ? [stripRevocation(p.data)] : []; });
    this.logger?.info('evidence_grant_accessed', { grant_id: grant.id, items: evidence.length + passports.length });
    return SharedEvidencePackageSchema.parse({
      mode: 'real', grant_id: grant.id, request_id: grant.request_id ?? 'unknown', grantor_org_id: grantor.org_id, generated_at: now.toISOString(),
      expires_at: grant.expires_at ?? null, evidence, passports, statement: SHARING_STATEMENT,
    });
  }

  /** True when an active grant from `owner` to the caller covers the passport (used for revocation checks). */
  grantCoversPassport(ctx: AccessContext, owner: OrgRef, passportId: string): boolean {
    const rows = this.db.prepare('SELECT doc FROM evidence_grants WHERE tenant_id = ? AND org_id = ? AND grantee_tenant_id = ? AND grantee_org_id = ? AND revoked_at IS NULL')
      .all(owner.tenant_id, owner.org_id, ...scope(ctx)) as { doc: string }[];
    return rows.some((r) => { const g = JSON.parse(r.doc) as EvidenceAccessGrant; return grantStatus(g) === 'active' && (g.passport_ids ?? []).includes(passportId); });
  }

  /** Status history of one trust object, visible to its owner and its counterpart only. */
  historyOf(ctx: AccessContext, entity: TrustHistoryEntry['entity'], id: string): TrustHistoryEntry[] {
    const rows = this.db.prepare(`SELECT entity, entity_id, from_status, to_status, actor_id, actor_org_id, at FROM trust_history
      WHERE entity = ? AND entity_id = ? AND ((owner_tenant_id = ? AND owner_org_id = ?) OR (counterpart_tenant_id = ? AND counterpart_org_id = ?)) ORDER BY seq`)
      .all(entity, id, ...scope(ctx), ...scope(ctx)) as unknown as TrustHistoryEntry[];
    if (!rows.length) throw notFound('Record');
    return rows;
  }
}

/** Passports cross the boundary without the server-side revocation view (verifiers check revocation themselves). */
function stripRevocation(p: QuantumPassport): QuantumPassport {
  return { ...p, revocation: { status: 'unknown' } };
}
