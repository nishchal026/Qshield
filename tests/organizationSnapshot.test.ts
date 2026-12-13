import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { OrganizationSnapshotSchema, SNAPSHOT_LIMITS, type OrganizationSnapshot } from '../src/contracts/index.js';
import { parseCycloneDxCbom } from '../frontend/src/cbom/cyclonedx.js';
import { edge, evidence, product, service, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const SNAP = '/api/v1/organization/snapshot';
const ANALYTICS = ['supplier_readiness', 'risk_propagation', 'blast_radius', 'migration_blockers', 'critical_path',
  'impact_simulation', 'migration_optimization', 'continuous_reassessment'];

const snapshotOf = async (c: Ctx, token = c.tokens.a): Promise<OrganizationSnapshot> => {
  const r = await c.as(token).get(SNAP);
  expect(r.status).toBe(200);
  const parsed = OrganizationSnapshotSchema.safeParse(r.body.data);
  expect(parsed.error?.issues ?? []).toEqual([]);
  return r.body.data as OrganizationSnapshot;
};

/** svc -> p1 -> s1 ; p1 uses_crypto ca1 ; s1 -> s2 (tier 2) ; evidence on s1 and ca1. */
async function populate(c: Ctx) {
  const { A } = c;
  for (const id of ['s2', 's1']) expect((await A.post('/api/v1/suppliers', supplier(id, { tier: id === 's1' ? 1 : 2 }))).status).toBe(201);
  expect((await A.post('/api/v1/product-versions', product('p1', 's1'))).status).toBe(201);
  expect((await A.post('/api/v1/business-services', service('svc'))).status).toBe(201);
  expect((await A.post('/api/v1/evidence', evidence('ev-s1', ['supplier', 's1']))).status).toBe(201);
  expect((await A.post('/api/v1/crypto-assets', { id: 'ca1', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'RSA',
    key_size_bits: 2048, purpose: 'digital_signature', evidence_state: 'claimed', evidence_ids: ['ev-s1'] })).status).toBe(201);
  for (const e of [
    edge('e1', ['business_service', 'svc'], ['product_version', 'p1']),
    edge('e2', ['product_version', 'p1'], ['supplier', 's1'], { relation: 'supplies' }),
    edge('e3', ['product_version', 'p1'], ['crypto_asset', 'ca1'], { relation: 'uses_crypto' }),
    edge('e4', ['supplier', 's1'], ['supplier', 's2'], { tier: 2, dependency: 'unknown', evidence_state: 'inferred' }),
  ]) expect((await A.post('/api/v1/graph/edges', e)).status, e.id).toBe(201);
  await c.as(c.tokens.adminA).patch('/api/v1/organization', {
    display_name: 'Org A', migration_budget: { amount_minor: 300_000_000, currency: 'INR' }, migration_deadline: '2027-03-29',
  });
}

describe('GET /api/v1/organization/snapshot', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('requires authentication and graph:read', async () => {
    expect((await request(c.app).get(SNAP)).status).toBe(401);
    expect((await c.as(c.tokens.expired).get(SNAP)).status).toBe(401);
    expect((await c.as(c.tokens.none).get(SNAP)).status).toBe(403);
    expect((await c.A.get(`${SNAP}?limit=5`)).status).toBe(400);
  });

  it('returns an explicit empty snapshot for a new organization', async () => {
    const s = await snapshotOf(c);
    expect(s).toMatchObject({
      snapshot_version: '1.0', mode: 'real', scope: { tenant_id: 't-a', org_id: 'org-a' },
      organization: null, organization_revision: null,
      suppliers: [], product_versions: [], business_services: [], crypto_assets: [], dependency_edges: [],
      evidence: { access: 'granted', items: [] }, assessments: { access: 'granted', cbom_ingestions: [] },
    });
    for (const k of ['suppliers', 'product_versions', 'business_services', 'crypto_assets', 'dependency_edges', 'evidence', 'cbom_ingestions'] as const) {
      expect(s.collections[k]).toEqual({ returned: 0, total: 0, truncated: false });
    }
  });

  it('lists Phase 02 analytics as available on demand and the rest as not available (never zero risk or ready)', async () => {
    await populate(c);
    const s = await snapshotOf(c);
    expect(Object.keys(s.analytics).sort()).toEqual([...ANALYTICS].sort());
    // Phase 02: computed on demand by their endpoints; the snapshot itself still carries no computed values.
    for (const k of ANALYTICS.filter((a) => a !== 'continuous_reassessment')) expect((s.analytics as Record<string, unknown>)[k]).toMatchObject({ status: 'available', endpoint: expect.stringMatching(/^\/(intelligence|migration)\//) });
    // Phase 03: continuous reassessment is implemented (event-driven runs), served by /reassessment/runs.
    expect(s.analytics.continuous_reassessment).toEqual({ status: 'available', endpoint: '/reassessment/runs' });
    const text = JSON.stringify(s);
    for (const fabricated of ['readiness_score', 'risk_score', 'projected_cost', 'projected_completion', 'feasible']) expect(text).not.toContain(fabricated);
  });

  it('returns the populated registry, relationships, evidence and constraints exactly as stored', async () => {
    await populate(c);
    const s = await snapshotOf(c);
    expect(s.organization).toMatchObject({ id: 'org-a', display_name: 'Org A', migration_budget: { amount_minor: 300_000_000, currency: 'INR' }, migration_deadline: '2027-03-29' });
    expect(s.organization_revision).toBe(2);
    expect(s.suppliers.map((x) => x.id)).toEqual(['s1', 's2']); // ordered by id, not insertion
    expect(s.suppliers[0]).toEqual((await c.A.get('/api/v1/suppliers/s1')).body.data);
    expect(s.product_versions).toEqual([expect.objectContaining({ id: 'p1', supplier_id: 's1' })]);
    expect(s.business_services).toEqual([expect.objectContaining({ id: 'svc', business_impact: { level: 'high' } })]);
    expect(s.crypto_assets).toEqual([expect.objectContaining({ id: 'ca1', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'RSA', evidence_state: 'claimed' })]);
    expect(s.dependency_edges.map((e) => `${e.id}:${e.from.kind}:${e.from.id}->${e.to.kind}:${e.to.id}`)).toEqual([
      'e1:business_service:svc->product_version:p1', 'e2:product_version:p1->supplier:s1',
      'e3:product_version:p1->crypto_asset:ca1', 'e4:supplier:s1->supplier:s2',
    ]);
    expect(s.dependency_edges[3]).toMatchObject({ dependency: 'unknown', evidence_state: 'inferred' });
    expect(s.evidence.items).toEqual([{ data: expect.objectContaining({ id: 'ev-s1', state: 'claimed' }), meta: { version: 1, expired: false } }]);
    expect(s.collections.suppliers).toEqual({ returned: 2, total: 2, truncated: false });
    expect(s.collections.dependency_edges).toEqual({ returned: 4, total: 4, truncated: false });
    expect(s.limits.max_items_per_collection).toBe(SNAPSHOT_LIMITS.per_collection);
  });

  it('is deterministic apart from generated_at', async () => {
    await populate(c);
    const { generated_at: _a, ...first } = await snapshotOf(c);
    const { generated_at: _b, ...second } = await snapshotOf(c);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('isolates tenants', async () => {
    await populate(c);
    const b = await snapshotOf(c, c.tokens.b);
    expect(b.scope).toEqual({ tenant_id: 't-b', org_id: 'org-b' });
    expect(b.organization).toBeNull();
    expect([b.suppliers, b.product_versions, b.business_services, b.crypto_assets, b.dependency_edges, b.evidence.items]).toEqual([[], [], [], [], [], []]);
    expect(b.collections.suppliers.total).toBe(0);
    // Same ids in another tenant stay separate.
    await c.B.post('/api/v1/suppliers', supplier('s1', { alias: 'B s1' }));
    const b2 = await snapshotOf(c, c.tokens.b);
    expect(b2.suppliers).toEqual([expect.objectContaining({ id: 's1', alias: 'B s1', tenant_id: 't-b', org_id: 'org-b' })]);
    expect((await snapshotOf(c)).suppliers.find((x) => x.id === 's1')?.alias).toBe('Supplier s1');
    expect(JSON.stringify(b2)).not.toMatch(/t-a|org-a|ev-s1|ca1/);
  });

  it('omits evidence and assessment provenance, including their counts, without evidence:read', async () => {
    await populate(c);
    const s = await snapshotOf(c, c.tokens.graphOnly);
    expect(s.evidence).toEqual({ access: 'not_permitted', items: [] });
    expect(s.assessments).toEqual({ access: 'not_permitted', cbom_ingestions: [] });
    expect(s.collections.evidence).toBeNull();
    expect(s.collections.cbom_ingestions).toBeNull();
    expect(s.suppliers).toHaveLength(2);
    // The registry itself still shows references (ids only), as GET /crypto-assets/:id does for graph:read.
    expect(s.crypto_assets[0]!.evidence_ids).toEqual(['ev-s1']);
    expect(JSON.stringify(s)).not.toContain('supplier_attestation');
  });

  it('includes CBOM assessment provenance but never raw CBOM, source paths, file names or results', async () => {
    await populate(c);
    const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cbom', 'demo-supplier-cbom.cdx.json')));
    const parsed = await parseCycloneDxCbom({ name: 'acme-gateway.cdx.json', type: 'application/json', bytes });
    if (!parsed.ok) throw new Error('fixture must parse');
    const ing = await c.A.post('/api/v1/suppliers/s1/cbom-ingestions', parsed.request);
    expect(ing.status).toBe(201);
    const s = await snapshotOf(c);
    expect(s.assessments.cbom_ingestions).toEqual([{
      ingestion_id: ing.body.data.id, supplier_id: 's1', received_at: ing.body.data.received_at,
      evidence_id: ing.body.data.evidence_id, ruleset_version: ing.body.data.ruleset.version, summary: ing.body.data.summary,
    }]);
    expect(s.collections.cbom_ingestions).toEqual({ returned: 1, total: 1, truncated: false });
    // Ingested supplier-owned assets appear in the registry with their declared facts only.
    expect(s.crypto_assets.filter((a) => a.owner?.kind === 'supplier' && a.owner.id === 's1').length).toBe(ing.body.data.results.length);
    const text = JSON.stringify(s);
    for (const forbidden of ['acme-gateway', 'source_path', 'components.', 'bomFormat', 'cyclonedx', 'specVersion',
      'assessment_input', 'recommended_action', 'declared":{', 'BEGIN', 'qsk_', 'file_name']) expect(text).not.toContain(forbidden);
    // The artifact digest appears only as permitted evidence metadata (content_sha256), never as CBOM content.
    expect(text.match(/sha256/g)).toHaveLength(1);
    expect(text).not.toContain(c.tokens.a);
  });

  it('reports truncation when a collection exceeds the per-collection limit', async () => {
    const limit = SNAPSHOT_LIMITS.per_collection;
    const at = new Date().toISOString();
    const insert = c.db.prepare(`INSERT INTO suppliers (tenant_id, org_id, id, doc, created_at, updated_at) VALUES ('t-a', 'org-a', ?, ?, ?, ?)`);
    for (let i = 0; i < limit + 3; i += 1) {
      const id = `bulk-${String(i).padStart(4, '0')}`;
      insert.run(id, JSON.stringify({ id, tenant_id: 't-a', org_id: 'org-a', alias: `Bulk ${i}` }), at, at);
    }
    const s = await snapshotOf(c);
    expect(s.suppliers).toHaveLength(limit);
    expect(s.suppliers.at(-1)!.id).toBe(`bulk-${String(limit - 1).padStart(4, '0')}`);
    expect(s.collections.suppliers).toEqual({ returned: limit, total: limit + 3, truncated: true });
  });
});
