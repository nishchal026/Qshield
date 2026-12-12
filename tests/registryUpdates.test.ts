import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BusinessServiceSchema, CryptographicAssetSchema, SupplierProductVersionSchema, SupplierSchema,
} from '../src/contracts/index.js';
import { parseCycloneDxCbom } from '../frontend/src/cbom/cyclonedx.js';
import { edge, evidence, product, service, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;

async function seed(c: Ctx) {
  const { A } = c;
  expect((await A.post('/api/v1/suppliers', supplier('s1', { tier: 1, legal_name: 'Supplier One Ltd' }))).status).toBe(201);
  expect((await A.post('/api/v1/suppliers', supplier('s2'))).status).toBe(201);
  expect((await A.post('/api/v1/product-versions', { ...product('p1', 's1'), release_date: '2025-01-01' })).status).toBe(201);
  expect((await A.post('/api/v1/business-services', service('svc'))).status).toBe(201);
  expect((await A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's1']))).status).toBe(201);
  expect((await A.post('/api/v1/crypto-assets', { id: 'ca1', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'RSA',
    key_size_bits: 2048, purpose: 'digital_signature', evidence_state: 'claimed', quantum_risk: { level: 'high', rationale: 'RSA-2048' },
    confidence: { level: 'medium' }, evidence_ids: ['ev1'] })).status).toBe(201);
  for (const e of [
    edge('e1', ['business_service', 'svc'], ['product_version', 'p1']),
    edge('e2', ['product_version', 'p1'], ['supplier', 's1'], { relation: 'supplies' }),
    edge('e3', ['product_version', 'p1'], ['crypto_asset', 'ca1'], { relation: 'uses_crypto' }),
  ]) expect((await A.post('/api/v1/graph/edges', e)).status).toBe(201);
}

const ENTITIES = [
  ['/api/v1/suppliers/s1', { alias: 'Renamed' }],
  ['/api/v1/product-versions/p1', { version: '2.0' }],
  ['/api/v1/business-services/svc', { alias: 'Renamed' }],
  ['/api/v1/crypto-assets/ca1', { purpose: 'key_agreement' }],
] as const;

describe('registry PATCH: authentication, authorization and isolation', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await seed(c); });

  it.each(ENTITIES)('%s rejects unauthenticated and under-privileged callers', async (path, body) => {
    expect((await request(c.app).patch(path).send(body)).status).toBe(401);
    expect((await c.as(c.tokens.expired).patch(path, body)).status).toBe(401);
    for (const token of [c.tokens.readonly, c.tokens.none, c.tokens.graphOnly]) {
      const r = await c.as(token).patch(path, body);
      expect(r.status).toBe(403);
      expect(r.body.error.message).toContain('graph:write');
    }
    const before = (await c.A.get(path)).body.data;
    expect((await c.A.get(path)).body.data).toEqual(before);
  });

  it.each(ENTITIES)('%s: another tenant sees 404 and cannot change it', async (path, body) => {
    const before = (await c.A.get(path)).body.data;
    const r = await c.B.patch(path, body);
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
    expect((await c.A.get(path)).body.data).toEqual(before);
  });

  it.each(ENTITIES)('%s: missing entity is 404', async (path, body) => {
    expect((await c.A.patch(path.replace(/[^/]+$/, 'ghost'), body)).status).toBe(404);
  });

  it.each(ENTITIES)('%s: empty, unknown-field and immutable-field bodies are 400 and change nothing', async (path, body) => {
    const before = (await c.A.get(path)).body.data;
    for (const bad of [{}, { ...body, nope: 1 }, { ...body, id: 'other' }, { ...body, tenant_id: 't-b' }, { ...body, org_id: 'org-b' }]) {
      const r = await c.A.patch(path, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(JSON.stringify(r.body)).not.toMatch(/"nope"|other|t-b|org-b/);
    }
    expect((await c.A.get(path)).body.data).toEqual(before);
  });

  it('rejects sensitive content without echoing it', async () => {
    const r = await c.A.patch('/api/v1/suppliers/s1', { alias: 'secret: hunter2' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('sensitive_content_rejected');
    expect(JSON.stringify(r.body) + c.logger.lines.join('')).not.toContain('hunter2');
  });
});

describe('registry PATCH: behaviour and integrity', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await seed(c); });

  it('updates a supplier, preserves unspecified fields and clears with null', async () => {
    const r = await c.A.patch('/api/v1/suppliers/s1', { alias: 'Supplier One', tier: 2, legal_name: null });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ id: 's1', tenant_id: 't-a', org_id: 'org-a', alias: 'Supplier One', tier: 2 });
    expect(SupplierSchema.safeParse(r.body.data).success).toBe(true);
    expect((await c.A.get('/api/v1/suppliers/s1')).body.data).toEqual(r.body.data);
    for (const tier of [0, 21, 1.5, '2']) expect((await c.A.patch('/api/v1/suppliers/s1', { tier })).status).toBe(400);
  });

  it('validates referenced evidence on supplier updates (including cross-tenant ids)', async () => {
    expect((await c.A.patch('/api/v1/suppliers/s1', { evidence_ids: ['ev1'] })).body.data.evidence_ids).toEqual(['ev1']);
    const missing = await c.A.patch('/api/v1/suppliers/s1', { evidence_ids: ['ev-ghost'] });
    expect(missing.status).toBe(422);
    expect(missing.body.error).toMatchObject({ code: 'invalid_reference', issues: [{ path: 'evidence_ids' }] });
    await c.B.post('/api/v1/suppliers', supplier('bs'));
    await c.B.post('/api/v1/evidence', evidence('ev-b', ['supplier', 'bs']));
    expect((await c.A.patch('/api/v1/suppliers/s1', { evidence_ids: ['ev-b'] })).status).toBe(422);
    expect((await c.A.get('/api/v1/suppliers/s1')).body.data.evidence_ids).toEqual(['ev1']);
  });

  it('updates a product version but never its supplier (ownership is immutable)', async () => {
    const r = await c.A.patch('/api/v1/product-versions/p1', { version: '2.0', end_of_support: '2030-12-31', release_date: null });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ id: 'p1', tenant_id: 't-a', org_id: 'org-a', supplier_id: 's1', product_alias: 'Product p1', version: '2.0', end_of_support: '2030-12-31' });
    expect(SupplierProductVersionSchema.safeParse(r.body.data).success).toBe(true);
    expect((await c.A.patch('/api/v1/product-versions/p1', { supplier_id: 's2' })).status).toBe(400);
    expect((await c.A.patch('/api/v1/product-versions/p1', { end_of_support: '2030-02-30' })).status).toBe(400);
    const row = c.db.prepare(`SELECT supplier_id FROM product_versions WHERE tenant_id = 't-a' AND org_id = 'org-a' AND id = 'p1'`).get() as { supplier_id: string };
    expect(row.supplier_id).toBe('s1');
  });

  it('updates a business service', async () => {
    const r = await c.A.patch('/api/v1/business-services/svc', {
      business_impact: { level: 'critical', rationale: 'Real-time payments' },
      data_protection: { sensitivity: 'restricted', confidentiality_years: 10 }, deadline: '2027-03-29',
    });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ alias: 'Service svc', business_impact: { level: 'critical' }, deadline: '2027-03-29' });
    expect(BusinessServiceSchema.safeParse(r.body.data).success).toBe(true);
    expect((await c.A.patch('/api/v1/business-services/svc', { business_impact: { level: 'catastrophic' } })).status).toBe(400);
    expect((await c.A.patch('/api/v1/business-services/svc', { business_impact: null })).body.data).not.toHaveProperty('business_impact');
  });

  it('invalidates recorded quantum_risk/confidence when a manual asset\'s cryptography changes', async () => {
    const r = await c.A.patch('/api/v1/crypto-assets/ca1', { key_size_bits: 3072 });
    expect(r.status).toBe(200);
    expect(r.body.meta).toEqual({ reassessment_required: true, invalidated_fields: ['quantum_risk', 'confidence'] });
    expect(r.body.data).not.toHaveProperty('quantum_risk');
    expect(r.body.data).not.toHaveProperty('confidence');
    expect(r.body.data).toMatchObject({ key_size_bits: 3072, owner: { kind: 'product_version', id: 'p1' }, evidence_ids: ['ev1'] });
    expect(CryptographicAssetSchema.safeParse(r.body.data).success).toBe(true);
    // A judgement supplied in the same request is kept; a same-value write is not a change.
    const s = await c.A.patch('/api/v1/crypto-assets/ca1', { algorithm: 'ML-DSA-65', quantum_risk: { level: 'low' } });
    expect(s.body.meta).toEqual({ reassessment_required: true, invalidated_fields: [] });
    expect(s.body.data.quantum_risk).toEqual({ level: 'low' });
    const same = await c.A.patch('/api/v1/crypto-assets/ca1', { algorithm: 'ML-DSA-65' });
    expect(same.body.meta).toEqual({ reassessment_required: false, invalidated_fields: [] });
    expect(same.body.data.quantum_risk).toEqual({ level: 'low' });
    // Annotation-only change: nothing invalidated.
    const note = await c.A.patch('/api/v1/crypto-assets/ca1', { confidence: { level: 'low' } });
    expect(note.body.meta.reassessment_required).toBe(false);
  });

  it('never moves a crypto asset to another owner and validates evidence strength', async () => {
    expect((await c.A.patch('/api/v1/crypto-assets/ca1', { owner: { kind: 'supplier', id: 's2' } })).status).toBe(400);
    const strong = await c.A.patch('/api/v1/crypto-assets/ca1', { evidence_state: 'confirmed' });
    expect(strong.status).toBe(422);
    expect(strong.body.error.code).toBe('evidence_insufficient');
    expect((await c.A.patch('/api/v1/crypto-assets/ca1', { evidence_state: 'observed' })).status).toBe(200);
    expect((await c.A.patch('/api/v1/crypto-assets/ca1', { evidence_ids: ['ev-ghost'] })).status).toBe(422);
    expect((await c.A.get('/api/v1/crypto-assets/ca1')).body.data).toMatchObject({ owner: { kind: 'product_version', id: 'p1' }, evidence_state: 'observed' });
  });

  it('locks a verified asset\'s facts and state against registry overwrites', async () => {
    await c.A.post('/api/v1/evidence', evidence('ev-v', ['product_version', 'p1']));
    expect((await c.V.post('/api/v1/evidence/ev-v/transitions', { to: 'verified', reason: 'independent review' })).status).toBe(200);
    expect((await c.A.post('/api/v1/crypto-assets', { id: 'ca-v', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'ML-KEM-768',
      evidence_state: 'verified', evidence_ids: ['ev-v'] })).status).toBe(201);
    for (const body of [{ algorithm: 'RSA' }, { evidence_state: 'claimed' }, { key_size_bits: 1024 }]) {
      const r = await c.A.patch('/api/v1/crypto-assets/ca-v', body);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('verified_record_locked');
    }
    expect((await c.A.patch('/api/v1/crypto-assets/ca-v', { evidence_ids: [] })).status).toBe(422); // would no longer back "verified"
    expect((await c.A.get('/api/v1/crypto-assets/ca-v')).body.data).toMatchObject({ algorithm: 'ML-KEM-768', evidence_state: 'verified', evidence_ids: ['ev-v'] });
  });

  it('keeps CBOM-ingested assets tied to their append-only ingestion', async () => {
    const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cbom', 'demo-supplier-cbom.cdx.json')));
    const parsed = await parseCycloneDxCbom({ name: 'demo.cdx.json', type: 'application/json', bytes });
    if (!parsed.ok) throw new Error('fixture must parse');
    const ing = (await c.A.post('/api/v1/suppliers/s1/cbom-ingestions', parsed.request)).body.data as { id: string; evidence_id: string; results: { asset_id: string }[] };
    const assetId = ing.results[0]!.asset_id;
    const path = `/api/v1/crypto-assets/${assetId}`;
    const before = (await c.A.get(path)).body.data;
    for (const body of [{ algorithm: 'ML-KEM-768' }, { evidence_state: 'observed' }, { evidence_assurance: 'observed' }, { evidence_ids: ['ev1'] }, { evidence_ids: null }]) {
      const r = await c.A.patch(path, body);
      expect(r.status, JSON.stringify(body)).toBe(409);
      expect(r.body.error.code).toBe('provenance_locked');
    }
    expect((await c.A.get(path)).body.data).toEqual(before);
    // Customer annotations and additional evidence links are allowed.
    const ok = await c.A.patch(path, { quantum_risk: { level: 'high', rationale: 'customer review' }, evidence_ids: [ing.evidence_id, 'ev1'] });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ algorithm: before.algorithm, evidence_state: 'claimed', evidence_assurance: 'declared' });
    // The stored ingestion record itself is untouched.
    expect((await c.A.get(`/api/v1/cbom-ingestions/${ing.id}`)).body.data.results[0].asset_id).toBe(assetId);
  });

  it('preserves graph relationships and evidence history across updates', async () => {
    const edgesBefore = (await c.A.get('/api/v1/graph/edges')).body.data;
    const historyBefore = (await c.A.get('/api/v1/evidence/ev1/history')).body.data;
    const evBefore = (await c.A.get('/api/v1/evidence/ev1')).body;
    await c.A.patch('/api/v1/suppliers/s1', { alias: 'S1 renamed' });
    await c.A.patch('/api/v1/product-versions/p1', { product_alias: 'P1 renamed' });
    await c.A.patch('/api/v1/business-services/svc', { alias: 'Svc renamed' });
    await c.A.patch('/api/v1/crypto-assets/ca1', { algorithm: 'ECDSA', curve: 'secp256r1', key_size_bits: null });
    expect((await c.A.get('/api/v1/graph/edges')).body.data).toEqual(edgesBefore);
    expect((await c.A.get('/api/v1/evidence/ev1/history')).body.data).toEqual(historyBefore);
    expect((await c.A.get('/api/v1/evidence/ev1')).body).toEqual(evBefore);
    const t = await c.A.get('/api/v1/graph/traverse?kind=business_service&id=svc&direction=upstream');
    expect(t.body.nodes.map((n: { id: string }) => n.id).sort()).toEqual(['ca1', 'p1', 's1', 'svc']);
    expect((await c.A.get('/api/v1/graph/nodes?kind=supplier')).body.data).toEqual(expect.arrayContaining([{ kind: 'supplier', id: 's1', alias: 'S1 renamed' }]));
  });
});
