/** Phase 03 Stages D, E, G: continuous reassessment, authorized discovery import, actions, alerts and the decision report. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseCycloneDxCbom } from '../frontend/src/cbom/cyclonedx.js';
import {
  ActionListSchema, AlertListSchema, DiscoveryJobViewSchema, MigrationDecisionReportSchema, ReassessmentRunSchema,
  type CbomIngestionRequest, type DomainEvent, type ReassessmentRun,
} from '../src/contracts/index.js';
import { openDatabase } from '../src/db/database.js';
import { DiscoveryService } from '../src/services/discovery/discoveryService.js';
import { seedDemo } from '../scripts/seed-demo.js';
import { evidence, product, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const runsOf = async (c: Ctx, token: string): Promise<ReassessmentRun[]> => (await c.as(token).get('/api/v1/reassessment/runs?limit=200')).body.data.map((r: unknown) => ReassessmentRunSchema.parse(r));

async function demoCbom(): Promise<CbomIngestionRequest> {
  const bytes = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cbom', 'demo-supplier-cbom.cdx.json'));
  const out = await parseCycloneDxCbom({ name: 'demo-supplier-cbom.cdx.json', type: 'application/json', bytes: new Uint8Array(bytes) });
  if (!out.ok) throw new Error('fixture did not parse');
  return out.request as unknown as CbomIngestionRequest;
}

describe('continuous reassessment', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('reassesses on evidence events, registry writes and manual runs, recording differences', async () => {
    const A = c.as(c.tokens.issuerA);
    await A.post('/api/v1/suppliers', supplier('s0')); // first run: no previous run, so no differences
    await A.post('/api/v1/suppliers', supplier('s1'));
    await A.post('/api/v1/product-versions', product('p1', 's1'));
    let runs = await runsOf(c, c.tokens.issuerA);
    expect(runs.length).toBeGreaterThanOrEqual(3);
    expect(runs.at(-1)!.changes).toEqual([]);
    expect(runs[0]!.trigger.type).toBe('registry_update');
    expect(runs.find((r) => r.changes.some((x) => x.kind === 'supplier_added'))).toBeDefined();
    await A.post('/api/v1/evidence', evidence('e1', ['product_version', 'p1']));
    runs = await runsOf(c, c.tokens.issuerA);
    expect(runs[0]).toMatchObject({ trigger: { type: 'supplier_evidence_update', ref: null }, affected_supplier_ids: ['s1'], status: 'completed' });
    expect(runs[0]!.trigger.event_id).toMatch(/[0-9a-f-]{36}/);
    await A.post('/api/v1/crypto-assets', { id: 'ca1', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'RSA', key_size_bits: 2048, purpose: 'signature', evidence_state: 'claimed', evidence_ids: ['e1'] });
    runs = await runsOf(c, c.tokens.issuerA);
    const readiness = runs[0]!.changes.find((x) => x.kind === 'supplier_readiness' || x.kind === 'supplier_risk');
    expect(readiness).toMatchObject({ subject: { kind: 'supplier', id: 's1' } });
    const manual = await A.post('/api/v1/reassessment/run', {});
    expect(manual.status).toBe(200);
    expect(manual.body.data).toMatchObject({ trigger: { type: 'manual' }, changes: [] });
    expect(manual.body.data.snapshot.suppliers.find((x: { supplier_id: string }) => x.supplier_id === 's1')).toMatchObject({ supplier_id: 's1', readiness_class: 'not_ready' });
  });

  it('marks expired evidence stale on request and reports the freshness change', async () => {
    const A = c.as(c.tokens.issuerA);
    await A.post('/api/v1/suppliers', supplier('s1'));
    await A.post('/api/v1/evidence', evidence('old', ['supplier', 's1'], { expires_at: '2020-01-01T00:00:00Z' }));
    const res = await A.post('/api/v1/reassessment/run', { stale_check: true });
    expect(res.status).toBe(200);
    expect(res.body.meta.stale_marked).toBe(1);
    expect((await A.get('/api/v1/evidence/old')).body.data.state).toBe('stale');
    const runs = await runsOf(c, c.tokens.issuerA);
    expect(runs.some((r) => r.trigger.type === 'supplier_evidence_update')).toBe(true); // the stale transition event
    expect((await c.as(c.tokens.readonly).post('/api/v1/reassessment/run', { stale_check: true })).status).toBe(403);
    expect((await c.as(c.tokens.graphOnly).get('/api/v1/reassessment/runs')).status).toBe(403);
  });

  it('is idempotent, never re-publishes events, stays bounded and is tenant-scoped', async () => {
    const A = c.as(c.tokens.issuerA);
    await A.post('/api/v1/suppliers', supplier('s1'));
    const event: DomainEvent = { event_id: '11111111-1111-4111-8111-111111111111', event_type: 'supplier_migration_commitment', schema_version: '1.0',
      occurred_at: '2027-01-04T00:00:00Z', tenant_id: 't-a', org_id: 'org-a',
      payload: { id: 'cm1', tenant_id: 't-a', org_id: 'org-a', supplier_id: 's1', target_stage: 'pqc_ready', committed_date: '2027-06-01', evidence_state: 'claimed' } };
    const before = (await runsOf(c, c.tokens.issuerA)).length;
    const published = c.events.length;
    await c.bus.publish(event);
    await c.bus.publish(event);
    const after = await runsOf(c, c.tokens.issuerA);
    expect(after.length).toBe(before + 1);
    expect(after[0]).toMatchObject({ trigger: { type: 'supplier_migration_commitment', ref: 'cm1' }, affected_supplier_ids: ['s1'] });
    expect(c.events.length).toBe(published); // reassessment emitted no events
    expect(await runsOf(c, c.tokens.issuerB)).toEqual([]);
    const svc = c.app.qshield!.reassessment;
    for (let i = 0; i < 205; i++) svc.trigger({ tenant_id: 't-a', org_id: 'org-a' }, 'manual');
    const n = (c.db.prepare('SELECT COUNT(*) AS n FROM reassessment_runs WHERE tenant_id = ? AND org_id = ?').get('t-a', 'org-a') as { n: number }).n;
    expect(n).toBe(200);
  });
});

describe('authorized discovery import', () => {
  let c: Ctx;
  let report: CbomIngestionRequest;
  beforeAll(async () => { report = await demoCbom(); });
  beforeEach(async () => {
    c = v1App();
    const D = c.as(c.tokens.discoveryA);
    await D.post('/api/v1/suppliers', supplier('s1'));
    await D.post('/api/v1/suppliers', supplier('s2'));
  });

  it('lists adapters honestly: only report import is available', async () => {
    const res = await c.as(c.tokens.discoveryA).get('/api/v1/discovery/adapters');
    expect(res.body.data.map((a: { id: string; status: string }) => [a.id, a.status])).toEqual([
      ['cyclonedx-cbom-1.6', 'available'], ['cryptodrishti', 'not_connected'], ['network-scanner', 'not_connected']]);
  });

  it('imports a sanitized report under an active authorization with provenance and job status', async () => {
    const D = c.as(c.tokens.discoveryA);
    const auth = await D.post('/api/v1/discovery/authorizations', { id: 'auth-1', supplier_ids: ['s1'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 30, attestation: true, statement: 'Own deployment inventory' });
    expect(auth.status).toBe(201);
    expect(auth.body.data).toMatchObject({ status: 'active', network_scanning: false, consent_id: expect.stringMatching(/^cns-/) });
    const imp = await D.post('/api/v1/discovery/imports', { id: 'job-1', authorization_id: 'auth-1', supplier_id: 's1', source: 'cyclonedx_cbom_1_6', report });
    expect(imp.status).toBe(201);
    const job = DiscoveryJobViewSchema.parse(imp.body.data);
    expect(job.job).toMatchObject({ status: 'completed', target: { kind: 'supplier', id: 's1' }, consent_id: auth.body.data.consent_id });
    expect(job.ingestion_id).toMatch(/^cbom-/);
    expect(job.summary?.extracted).toBeGreaterThan(0);
    const inv = await D.get('/api/v1/intelligence/crypto-inventory');
    expect(inv.body.data.assets.filter((a: { supplier_id: string }) => a.supplier_id === 's1').length).toBe(job.summary!.extracted);
    expect((await D.get('/api/v1/discovery/jobs')).body.data).toHaveLength(1);
    const runs = await runsOf(c, c.tokens.discoveryA);
    expect(runs.some((r) => r.trigger.type === 'discovery_import' && r.affected_supplier_ids.includes('s1'))).toBe(true);
    // Duplicate artifact: rejected, and recorded as a failed job.
    const dup = await D.post('/api/v1/discovery/imports', { id: 'job-2', authorization_id: 'auth-1', supplier_id: 's1', source: 'cyclonedx_cbom_1_6', report });
    expect(dup.status).toBe(409);
    expect((await D.get('/api/v1/discovery/jobs')).body.data[0]).toMatchObject({ job: { id: 'job-2', status: 'failed' }, failure: 'duplicate_artifact' });
    expect(JSON.stringify(c.db.prepare("SELECT group_concat(doc, '') AS d FROM discovery_jobs").get())).not.toMatch(/bomFormat|cryptoProperties/);
  });

  it('refuses imports outside the authorized scope, after revocation or expiry, and without permission', async () => {
    const D = c.as(c.tokens.discoveryA);
    await D.post('/api/v1/discovery/authorizations', { id: 'auth-1', supplier_ids: ['s1'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 30, attestation: true });
    const outside = await D.post('/api/v1/discovery/imports', { id: 'j1', authorization_id: 'auth-1', supplier_id: 's2', source: 'cyclonedx_cbom_1_6', report });
    expect(outside.status).toBe(403);
    expect(outside.body.error.code).toBe('discovery_not_authorized');
    c.db.prepare("UPDATE discovery_authorizations SET doc = json_set(doc, '$.expires_at', '2020-01-01T00:00:00.000Z') WHERE id = 'auth-1'").run();
    expect((await D.post('/api/v1/discovery/imports', { id: 'j2', authorization_id: 'auth-1', supplier_id: 's1', source: 'cyclonedx_cbom_1_6', report })).status).toBe(403);
    await D.post('/api/v1/discovery/authorizations', { id: 'auth-2', supplier_ids: ['s1'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 30, attestation: true });
    expect((await D.post('/api/v1/discovery/authorizations/auth-2/revoke', {})).body.data.status).toBe('revoked');
    expect((await D.post('/api/v1/discovery/imports', { id: 'j3', authorization_id: 'auth-2', supplier_id: 's1', source: 'cyclonedx_cbom_1_6', report })).status).toBe(403);
    expect((await D.post('/api/v1/discovery/authorizations', { id: 'auth-3', supplier_ids: ['s1'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 30, attestation: false })).status).toBe(400);
    expect((await D.post('/api/v1/discovery/authorizations', { id: 'auth-4', supplier_ids: ['nope'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 30, attestation: true })).status).toBe(422);
    expect((await c.A.get('/api/v1/discovery/adapters')).status).toBe(403);
    expect((await c.as(c.tokens.issuerB).post('/api/v1/discovery/imports', { id: 'j4', authorization_id: 'auth-1', supplier_id: 's1', source: 'cyclonedx_cbom_1_6', report })).status).toBe(403);
    expect((await c.as(c.tokens.discoveryA).get('/api/v1/discovery/jobs')).body.data.every((j: { job: { status: string } }) => j.job.status !== 'completed')).toBe(true);
    await expect(new DiscoveryService(c.db, undefined as never).request({ tenant_id: 't-a', org_id: 'org-a', principal_id: 'x', principal_type: 'user', permissions: [] }, { kind: 'supplier', id: 's1' },
      { id: 'c', tenant_id: 't-a', org_id: 'org-a', grantor: { kind: 'organization', id: 'org-a' }, grantee_org_id: 'org-a', purpose: 'evidence_sharing', data_categories: [], status: 'active', granted_at: '2027-01-01T00:00:00Z' }))
      .rejects.toMatchObject({ code: 'discovery_not_authorized' });
  });
});

describe('actions, alerts and the migration decision report (fictional Foray seed)', () => {
  let c: Ctx;
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'qshield-p3-'));
    const dbPath = join(dir, 'dev.db');
    await seedDemo({ dbPath, tenant: 't-a', org: 'org-a' });
    c = v1App({ db: openDatabase(dbPath) });
  }, 60_000);
  afterAll(() => { c.db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('derives actions from backend findings with sources, and reports sections it may not include', async () => {
    const res = await c.as(c.tokens.issuerA).get('/api/v1/actions');
    expect(res.status).toBe(200);
    const list = ActionListSchema.parse(res.body.data);
    expect(list.sections).toMatchObject({ blockers: 'included', plan: 'included', optimizer: 'included', passports: 'included' });
    expect(list.actions.find((a) => a.source.rule === 'commitment_after_deadline')).toMatchObject({ priority: 'high', related: { kind: 'supplier', id: 'sup-helix' } });
    expect(list.actions.find((a) => a.source.rule === 'stale_evidence')).toBeDefined();
    expect(list.actions.find((a) => a.source.rule === 'plan_deadline_exceeded')).toBeDefined();
    expect(list.actions.find((a) => a.source.rule === 'optimizer_recommendation')?.title).toMatch(/Upgrade/);
    expect(list.actions.every((a) => a.source.endpoint.startsWith('/api/v1/'))).toBe(true);
    const ro = ActionListSchema.parse((await c.as(c.tokens.readonly).get('/api/v1/actions')).body.data);
    expect(ro.sections).toMatchObject({ plan: 'not_permitted', passports: 'not_permitted' });
    expect(ro.actions.some((a) => a.category === 'plan' && a.source.rule.startsWith('plan_'))).toBe(false);
    expect(ActionListSchema.parse((await c.as(c.tokens.issuerB).get('/api/v1/actions')).body.data).actions.some((a) => a.related?.id === 'sup-helix')).toBe(false);
  });

  it('shows evidence-driven alerts and states that no advisory feed is connected', async () => {
    const list = AlertListSchema.parse((await c.as(c.tokens.issuerA).get('/api/v1/alerts')).body.data);
    expect(list.advisory_feed.connected).toBe(false);
    expect(list.alerts.find((a) => a.ref === 'ev-ledger-doc')).toMatchObject({ source: 'evidence_lifecycle', severity: 'medium' });
    expect(list.alerts.some((a) => a.source === 'local_ruleset')).toBe(true);
  });

  it('builds the migration decision report from current computed results, including all three alternatives', async () => {
    const res = await c.as(c.tokens.issuerA).get('/api/v1/reports/migration-decision');
    expect(res.status).toBe(200);
    const r = MigrationDecisionReportSchema.parse(res.body.data);
    expect(r).toMatchObject({ fictional: true, constraints: { budget_minor: 300_000_000, currency: 'INR', deadline: '2027-03-29' } });
    if (r.plan.status !== 'included' || r.alternatives.status !== 'included' || r.inventory.status !== 'included') throw new Error('sections missing');
    expect(r.plan.data.baseline).toMatchObject({ feasibility: 'deadline_exceeded', completion_week: 15, total_cost_minor: 200_000_000 });
    const byLabel = (s: string) => r.alternatives.status === 'included' ? r.alternatives.data.candidates.find((x) => x.labels.join(' ').startsWith(s)) : undefined;
    expect(byLabel('Delay')).toMatchObject({ completion_week: 15, completion_date: '2027-04-19', total_cost_minor: 200_000_000, feasibility: 'deadline_exceeded' });
    expect(byLabel('Upgrade')).toMatchObject({ completion_week: 11, completion_date: '2027-03-22', total_cost_minor: 280_000_000, feasibility: 'feasible', rank: 1 });
    expect(byLabel('Replace')).toMatchObject({ completion_week: 10, completion_date: '2027-03-15', total_cost_minor: 340_000_000, feasibility: 'over_budget' });
    expect(r.alternatives.data.recommended?.labels[0]).toMatch(/^Upgrade/);
    expect(r.inventory.data.summary.total).toBe(7);
    expect(r.limitations.join(' ')).toMatch(/No external threat-advisory feed/);
    const ro = MigrationDecisionReportSchema.parse((await c.as(c.tokens.readonly).get('/api/v1/reports/migration-decision')).body.data);
    expect(ro.plan.status).toBe('not_permitted');
    expect(ro.alternatives.status).toBe('not_permitted');
    expect((await c.as(c.tokens.graphOnly).get('/api/v1/reports/migration-decision')).status).toBe(403);
    const other = MigrationDecisionReportSchema.parse((await c.as(c.tokens.issuerB).get('/api/v1/reports/migration-decision')).body.data);
    expect(other).toMatchObject({ organization: null, constraints: { budget_minor: null }, plan: { status: 'no_plan' } });
  });
});
