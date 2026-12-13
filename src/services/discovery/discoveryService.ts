import { randomUUID } from 'node:crypto';
import {
  ConsentRecordSchema, DiscoveryAuthorizationSchema, DiscoveryJobViewSchema, ExternalDiscoveryJobSchema,
  type AccessContext, type ConsentRecord, type DiscoveryAuthorization, type DiscoveryAuthorizationCreate, type DiscoveryImportCreate,
  type DiscoveryJobView, type ExternalDiscoveryJob, type NodeRef, type ScannerAdapter,
} from '../../contracts/index.js';
import { transaction, type Db } from '../../db/database.js';
import { ApiError } from '../../middleware/errors.js';
import { exists, missingIds, nowIso, scope } from '../../repositories/common.js';
import type { DiscoveryOrchestrator } from '../boundaries.js';
import type { CbomIngestionService } from '../cbomIngestion.js';

const DAY_MS = 86_400_000;

export const DISCOVERY_STATEMENT = 'Imported from a sanitized report the organization was authorized to collect. QShield never scans '
  + 'networks or contacts external systems: it imports reports produced elsewhere. Imported inventory is a declaration '
  + '(evidence assurance "declared"), not independent verification of deployment.';

/** Scanner adapters known to this build. Only report import is available; nothing claims a live connection. */
export const SCANNER_ADAPTERS: readonly ScannerAdapter[] = [
  { id: 'cyclonedx-cbom-1.6', name: 'CycloneDX 1.6 CBOM report import', status: 'available',
    input_format: 'CycloneDX 1.6 JSON parsed in the browser; only the sanitized inventory is sent',
    statement: 'Reuses the browser-only CBOM parser and the server CBOM ingestion and assessment engine.' },
  { id: 'cryptodrishti', name: 'CryptoDrishti direct connector', status: 'not_connected',
    input_format: 'Not available',
    statement: 'No CryptoDrishti integration exists in this repository. A CycloneDX 1.6 CBOM exported by CryptoDrishti (or any scanner) can be imported through the CycloneDX adapter.' },
  { id: 'network-scanner', name: 'Active network / TLS discovery', status: 'not_connected',
    input_format: 'Not available',
    statement: 'QShield does not probe or scan networks. Active discovery is out of scope for this prototype.' },
];

const effective = (a: DiscoveryAuthorization, now = new Date()): DiscoveryAuthorization['status'] =>
  a.status === 'revoked' ? 'revoked' : Date.parse(a.expires_at) <= now.getTime() ? 'expired' : 'active';

/**
 * Authorized discovery: explicit authorization records (backed by an `external_discovery` consent record) and
 * import of sanitized inventory reports into the existing CBOM ingestion + assessment pipeline. Every import is
 * recorded as a discovery job with its authorization, source and resulting evidence.
 */
export class DiscoveryService implements DiscoveryOrchestrator {
  constructor(private readonly db: Db, private readonly cbom: CbomIngestionService, private readonly onImported?: (ctx: AccessContext, supplierId: string) => void) {}

  adapters(): readonly ScannerAdapter[] { return SCANNER_ADAPTERS; }

  /** DiscoveryOrchestrator boundary: active discovery is refused (after the consent check), since it is not supported. */
  async request(ctx: AccessContext, _target: NodeRef, consent: ConsentRecord): Promise<ExternalDiscoveryJob> {
    if (consent.purpose !== 'external_discovery' || consent.status !== 'active' || consent.tenant_id !== ctx.tenant_id || consent.org_id !== ctx.org_id) {
      throw new ApiError(403, 'discovery_not_authorized', 'An active external_discovery consent in your organization is required.');
    }
    throw new ApiError(501, 'active_discovery_unavailable', 'Active discovery is not supported; import a sanitized report instead.');
  }

  createAuthorization(ctx: AccessContext, input: DiscoveryAuthorizationCreate, now = new Date()): DiscoveryAuthorization {
    return transaction(this.db, () => {
      if (exists(this.db, 'discovery_authorizations', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      if (missingIds(this.db, 'suppliers', ctx, input.supplier_ids).length) {
        throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'supplier_ids', reason: 'not found in scope' }]);
      }
      const at = now.toISOString();
      const expires = new Date(now.getTime() + input.expires_in_days * DAY_MS).toISOString();
      const consent = ConsentRecordSchema.parse({
        id: `cns-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, grantor: { kind: 'organization', id: ctx.org_id },
        grantee_org_id: ctx.org_id, grantee_tenant_id: ctx.tenant_id, purpose: 'external_discovery', data_categories: ['crypto_inventory'],
        status: 'active', granted_at: at, expires_at: expires,
      });
      const auth = DiscoveryAuthorizationSchema.parse({
        id: input.id, tenant_id: ctx.tenant_id, org_id: ctx.org_id, consent_id: consent.id, supplier_ids: [...new Set(input.supplier_ids)],
        sources: [...new Set(input.sources)], status: 'active', authorized_by: ctx.principal_id, authorized_at: at, expires_at: expires,
        ...(input.statement ? { statement: input.statement } : {}), network_scanning: false,
      });
      this.db.prepare(`INSERT INTO consent_records (tenant_id, org_id, id, purpose, grantee_tenant_id, grantee_org_id, status, expires_at, doc, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...scope(ctx), consent.id, consent.purpose, ctx.tenant_id, ctx.org_id, 'active', expires, JSON.stringify(consent), at, at);
      this.db.prepare(`INSERT INTO discovery_authorizations (tenant_id, org_id, id, consent_id, expires_at, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(...scope(ctx), auth.id, consent.id, expires, JSON.stringify(auth), at, at);
      return auth;
    });
  }

  private authorization(ctx: AccessContext, id: string): DiscoveryAuthorization | undefined {
    const r = this.db.prepare('SELECT doc FROM discovery_authorizations WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { doc: string } | undefined;
    if (!r) return undefined;
    const a = JSON.parse(r.doc) as DiscoveryAuthorization;
    return { ...a, status: effective(a) };
  }

  listAuthorizations(ctx: AccessContext): DiscoveryAuthorization[] {
    const rows = this.db.prepare('SELECT doc FROM discovery_authorizations WHERE tenant_id = ? AND org_id = ? ORDER BY created_at DESC, id LIMIT 200').all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => { const a = JSON.parse(r.doc) as DiscoveryAuthorization; return { ...a, status: effective(a) }; });
  }

  revokeAuthorization(ctx: AccessContext, id: string): DiscoveryAuthorization {
    return transaction(this.db, () => {
      const a = this.authorization(ctx, id);
      if (!a) throw new ApiError(404, 'not_found', 'Authorization not found.');
      if (a.status !== 'active') throw new ApiError(409, 'invalid_transition', `An authorization in status ${a.status} cannot be revoked.`);
      const at = nowIso();
      const next = DiscoveryAuthorizationSchema.parse({ ...a, status: 'revoked', revoked_at: at });
      this.db.prepare('UPDATE discovery_authorizations SET revoked_at = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?').run(at, JSON.stringify(next), at, ...scope(ctx), id);
      const c = this.db.prepare('SELECT doc FROM consent_records WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), a.consent_id) as { doc: string };
      const consent = ConsentRecordSchema.parse({ ...JSON.parse(c.doc), status: 'revoked', revoked_at: at });
      this.db.prepare('UPDATE consent_records SET status = ?, doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?').run('revoked', JSON.stringify(consent), at, ...scope(ctx), consent.id);
      return next;
    });
  }

  private storeJob(ctx: AccessContext, view: DiscoveryJobView): void {
    const at = nowIso();
    this.db.prepare('INSERT INTO discovery_jobs (tenant_id, org_id, id, authorization_id, supplier_id, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(...scope(ctx), view.job.id, view.authorization_id, view.job.target.id, JSON.stringify(DiscoveryJobViewSchema.parse(view)), at, at);
  }

  /** Imports a sanitized report under an active authorization. A failed import is recorded as a failed job. */
  async importReport(ctx: AccessContext, input: DiscoveryImportCreate): Promise<DiscoveryJobView> {
    if (exists(this.db, 'discovery_jobs', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
    const auth = this.authorization(ctx, input.authorization_id);
    if (!auth) throw new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path: 'authorization_id', reason: 'not found in scope' }]);
    if (auth.status !== 'active') throw new ApiError(403, 'discovery_not_authorized', `The discovery authorization is ${auth.status}.`);
    if (!auth.supplier_ids.includes(input.supplier_id)) throw new ApiError(403, 'discovery_not_authorized', 'The supplier is outside the authorized discovery scope.');
    if (!auth.sources.includes(input.source)) throw new ApiError(403, 'discovery_not_authorized', 'The report source is not authorized.');
    const requestedAt = nowIso();
    const base = { id: input.id, tenant_id: ctx.tenant_id, org_id: ctx.org_id, target: { kind: 'supplier' as const, id: input.supplier_id }, consent_id: auth.consent_id, requested_at: requestedAt };
    try {
      const ingestion = await this.cbom.ingest(ctx, input.supplier_id, input.report);
      const view: DiscoveryJobView = {
        job: ExternalDiscoveryJobSchema.parse({ ...base, status: 'completed', completed_at: nowIso(), evidence_ids: [ingestion.evidence_id] }),
        source: input.source, authorization_id: auth.id, ingestion_id: ingestion.id, summary: ingestion.summary,
        evidence_assurance: 'declared', failure: null, statement: DISCOVERY_STATEMENT,
      };
      this.storeJob(ctx, view);
      this.onImported?.(ctx, input.supplier_id);
      return view;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      this.storeJob(ctx, {
        job: ExternalDiscoveryJobSchema.parse({ ...base, status: 'failed', completed_at: nowIso() }),
        source: input.source, authorization_id: auth.id, ingestion_id: null, summary: null, evidence_assurance: 'declared',
        failure: err.code, statement: DISCOVERY_STATEMENT,
      });
      throw err;
    }
  }

  listJobs(ctx: AccessContext): DiscoveryJobView[] {
    const rows = this.db.prepare('SELECT doc FROM discovery_jobs WHERE tenant_id = ? AND org_id = ? ORDER BY created_at DESC, id LIMIT 200').all(...scope(ctx)) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as DiscoveryJobView);
  }
}
