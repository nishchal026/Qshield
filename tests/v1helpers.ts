import request from 'supertest';
import { ApiKeyAuthenticator, generateToken, hashToken } from '../src/auth/apiKeys.js';
import type { DomainEvent, Permission } from '../src/contracts/index.js';
import { openDatabase, type Db } from '../src/db/database.js';
import { InMemoryEventBus } from '../src/services/eventBus.js';
import { PassportKeyring, generateSigningKey, signingKeyFrom } from '../src/services/passport/keys.js';
import { captureLogger, testApp } from './helpers.js';

/** Phase 03: one Ed25519 test issuer key per test process (never written to disk). */
export const TEST_SIGNING = generateSigningKey('qshield-test-issuer', 'test-key-1', 'Ed25519');
export const testKeyring = () => new PassportKeyring(signingKeyFrom(TEST_SIGNING.file), []);
const PASSPORT: Permission[] = ['passport:issue', 'passport:verify', 'passport:revoke'];
const SUPPLIER: Permission[] = ['supplier:respond', 'evidence:share'];

type EvidenceUpdateEvent = Extract<DomainEvent, { event_type: 'supplier_evidence_update' }>;

const ALL: Permission[] = ['graph:read', 'graph:write', 'evidence:read', 'evidence:write'];
const PLAN: Permission[] = ['plan:read', 'plan:write', 'simulation:run'];

/** Synthetic principals: two tenants with full graph/evidence rights, a read-only user and a no-graph user. */
export function v1App(opts: { db?: Db; keyring?: PassportKeyring; reassessment?: boolean } = {}) {
  const tokens = { a: generateToken(), b: generateToken(), readonly: generateToken(), none: generateToken(), expired: generateToken(), verifier: generateToken(), supplierUser: generateToken(),
    adminA: generateToken(), adminB: generateToken(), graphOnly: generateToken(),
    plannerA: generateToken(), plannerB: generateToken(), planViewer: generateToken(), noEvidencePlanner: generateToken(),
    issuerA: generateToken(), issuerB: generateToken(), passportViewerA: generateToken(), supplierS: generateToken(), supplierS2: generateToken(),
    respondOnlyS: generateToken(), discoveryA: generateToken() };
  const entry = (token: string, tenant: string, org: string, principal: string, permissions: Permission[], extra = {}) =>
    ({ sha256: hashToken(token), tenant_id: tenant, org_id: org, principal_id: principal, principal_type: 'user' as const, permissions, ...extra });
  const authenticator = new ApiKeyAuthenticator([
    entry(tokens.a, 't-a', 'org-a', 'user-a', ALL),
    entry(tokens.b, 't-b', 'org-b', 'user-b', ALL),
    entry(tokens.readonly, 't-a', 'org-a', 'viewer-a', ['graph:read', 'evidence:read']),
    entry(tokens.none, 't-a', 'org-a', 'assessor-a', ['assessment:run']),
    entry(tokens.verifier, 't-a', 'org-a', 'auditor-a', ALL),
    { ...entry(tokens.supplierUser, 't-a', 'org-a', 'supplier-user-a', ALL), principal_type: 'supplier' as const },
    entry(tokens.expired, 't-a', 'org-a', 'old-a', ALL, { expires_at: '2020-01-01T00:00:00Z' }),
    // Phase 01: organization administrators (org:admin) and a graph-only reader (no evidence:read).
    entry(tokens.adminA, 't-a', 'org-a', 'admin-a', [...ALL, 'org:admin']),
    entry(tokens.adminB, 't-b', 'org-b', 'admin-b', [...ALL, 'org:admin']),
    entry(tokens.graphOnly, 't-a', 'org-a', 'graph-reader-a', ['graph:read']),
    // Phase 02: migration planners (plan:* + simulation:run), a read-only plan viewer and a planner without evidence:read.
    entry(tokens.plannerA, 't-a', 'org-a', 'planner-a', [...ALL, 'org:admin', ...PLAN]),
    entry(tokens.plannerB, 't-b', 'org-b', 'planner-b', [...ALL, 'org:admin', ...PLAN]),
    entry(tokens.planViewer, 't-a', 'org-a', 'plan-viewer-a', ['graph:read', 'evidence:read', 'plan:read']),
    entry(tokens.noEvidencePlanner, 't-a', 'org-a', 'planner-noev-a', ['graph:read', ...PLAN]),
    // Phase 03: passport issuers, a verify-only viewer, enterprise inviters, two supplier organizations in their own
    // tenants (principal_type supplier), a supplier key without evidence:share, and a discovery operator.
    entry(tokens.issuerA, 't-a', 'org-a', 'issuer-a', [...ALL, 'org:admin', ...PLAN, ...PASSPORT, 'supplier:invite', 'discovery:request']),
    entry(tokens.issuerB, 't-b', 'org-b', 'issuer-b', [...ALL, 'org:admin', ...PLAN, ...PASSPORT, 'supplier:invite']),
    entry(tokens.passportViewerA, 't-a', 'org-a', 'pp-viewer-a', ['passport:verify']),
    { ...entry(tokens.supplierS, 't-s', 'org-s', 'supplier-s', [...ALL, 'org:admin', ...SUPPLIER, ...PASSPORT]), principal_type: 'supplier' as const },
    { ...entry(tokens.supplierS2, 't-s2', 'org-s2', 'supplier-s2', [...ALL, 'org:admin', ...SUPPLIER, ...PASSPORT]), principal_type: 'supplier' as const },
    { ...entry(tokens.respondOnlyS, 't-s', 'org-s', 'responder-s', ['supplier:respond']), principal_type: 'supplier' as const },
    entry(tokens.discoveryA, 't-a', 'org-a', 'discovery-a', [...ALL, 'discovery:request']),
  ]);
  const db = opts.db ?? openDatabase(':memory:');
  const logger = captureLogger();
  const bus = new InMemoryEventBus(logger);
  const events: EvidenceUpdateEvent[] = [];
  bus.subscribe('supplier_evidence_update', async (e) => { events.push(e); });
  const { app } = testApp({ db, authenticator, eventBus: bus, logger, passportKeyring: opts.keyring ?? testKeyring(), reassessmentDelayMs: 0, reassessment: opts.reassessment ?? true });
  const as = (token: string) => ({
    get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: unknown) => request(app).post(path).set('Authorization', `Bearer ${token}`).send(body as object),
    patch: (path: string, body: unknown) => request(app).patch(path).set('Authorization', `Bearer ${token}`).send(body as object),
  });
  return { app, db, bus, events, logger, tokens, A: as(tokens.a), B: as(tokens.b), V: as(tokens.verifier), as };
}

export const supplier = (id: string, extra = {}) => ({ id, alias: `Supplier ${id}`, ...extra });
export const service = (id: string) => ({ id, alias: `Service ${id}`, business_impact: { level: 'high' } });
export const product = (id: string, supplier_id: string) => ({ id, supplier_id, product_alias: `Product ${id}`, version: '1.0' });
export const edge = (id: string, from: [string, string], to: [string, string], extra = {}) => ({
  id, from: { kind: from[0], id: from[1] }, to: { kind: to[0], id: to[1] },
  relation: 'depends_on', dependency: 'mandatory', evidence_state: 'claimed', ...extra,
});
export const evidence = (id: string, subject: [string, string], extra = {}) => ({
  id, subject: { kind: subject[0], id: subject[1] }, kind: 'supplier_attestation', state: 'claimed',
  source: { type: 'supplier' }, collected_at: '2026-11-01T00:00:00Z', confidence: { level: 'medium' },
  verification: { status: 'unverified' }, ...extra,
});
