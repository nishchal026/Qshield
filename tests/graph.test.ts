import { beforeEach, describe, expect, it } from 'vitest';
import { edge, evidence, product, service, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;

/** svc -> p1 -> s1 ; p1 -> s2 (optional) ; s2 -> s3 -> s4 ; s4 -> s2 (cycle) ; s9 disconnected */
async function seed({ A }: Ctx) {
  for (const id of ['s1', 's2', 's3', 's4', 's9']) expect((await A.post('/api/v1/suppliers', supplier(id))).status).toBe(201);
  expect((await A.post('/api/v1/product-versions', product('p1', 's1'))).status).toBe(201);
  expect((await A.post('/api/v1/business-services', service('svc'))).status).toBe(201);
  const edges = [
    edge('e1', ['business_service', 'svc'], ['product_version', 'p1']),
    edge('e2', ['product_version', 'p1'], ['supplier', 's1'], { relation: 'supplies' }),
    edge('e3', ['product_version', 'p1'], ['supplier', 's2'], { dependency: 'optional', evidence_state: 'inferred' }),
    edge('e4', ['supplier', 's2'], ['supplier', 's3'], { tier: 2 }),
    edge('e5', ['supplier', 's3'], ['supplier', 's4'], { tier: 3 }),
    edge('e6', ['supplier', 's4'], ['supplier', 's2'], { tier: 4 }),
  ];
  for (const e of edges) expect((await A.post('/api/v1/graph/edges', e)).status, e.id).toBe(201);
}

const ids = (nodes: { kind: string; id: string }[]) => nodes.map((n) => `${n.kind}:${n.id}`).sort();

describe('graph registration', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('registers and retrieves suppliers, products, services and crypto assets', async () => {
    await seed(c);
    expect((await c.A.get('/api/v1/suppliers/s1')).body.data).toMatchObject({ id: 's1', alias: 'Supplier s1', tenant_id: 't-a' });
    expect((await c.A.get('/api/v1/product-versions/p1')).body.data.supplier_id).toBe('s1');
    expect((await c.A.get('/api/v1/business-services/svc')).body.data.business_impact.level).toBe('high');
    const ca = await c.A.post('/api/v1/crypto-assets', { id: 'ca1', owner: { kind: 'product_version', id: 'p1' }, algorithm: 'RSA', key_size_bits: 2048, evidence_state: 'observed' });
    expect(ca.status).toBe(201);
    const fake = await c.A.post('/api/v1/crypto-assets', { id: 'ca2', algorithm: 'ML-KEM-768', evidence_state: 'verified' });
    expect(fake.status).toBe(422);
    expect(fake.body.error.code).toBe('evidence_insufficient');
    expect((await c.A.get('/api/v1/crypto-assets/ca1')).body.data.algorithm).toBe('RSA');
    const list = await c.A.get('/api/v1/suppliers?limit=2');
    expect(list.body.data).toHaveLength(2);
    expect(list.body.page).toEqual({ limit: 2, offset: 0, next_offset: 2 });
    expect((await c.A.get('/api/v1/suppliers/nope')).status).toBe(404);
  });

  it('rejects duplicate ids and missing parents', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    expect((await c.A.post('/api/v1/suppliers', supplier('s1'))).status).toBe(409);
    const orphan = await c.A.post('/api/v1/product-versions', product('p1', 'ghost'));
    expect(orphan.status).toBe(422);
    expect(orphan.body.error).toMatchObject({ code: 'invalid_reference', issues: [{ path: 'supplier_id' }] });
    expect((await c.A.post('/api/v1/crypto-assets', { id: 'ca', owner: { kind: 'supplier', id: 'ghost' }, evidence_state: 'unknown' })).status).toBe(422);
    expect((await c.A.post('/api/v1/suppliers', supplier('s2', { evidence_ids: ['ev-missing'] }))).status).toBe(422);
  });

  it('bounds pagination and rejects unknown query params', async () => {
    for (const q of ['limit=0', 'limit=101', 'offset=-1', 'offset=10001', 'limit=abc', 'foo=1']) {
      expect((await c.A.get(`/api/v1/suppliers?${q}`)).status, q).toBe(400);
    }
  });
});

describe('tenant isolation', () => {
  it('hides other tenants\' entities and rejects cross-tenant references', async () => {
    const c = v1App();
    await seed(c);
    expect((await c.B.get('/api/v1/suppliers/s1')).status).toBe(404);
    expect((await c.B.get('/api/v1/suppliers')).body.data).toEqual([]);
    expect((await c.B.get('/api/v1/graph/nodes')).body.data).toEqual([]);
    expect((await c.B.get('/api/v1/graph/edges')).body.data).toEqual([]);
    expect((await c.B.get('/api/v1/graph/traverse?kind=supplier&id=s1&direction=upstream')).status).toBe(404);
    // B may reuse the same ids in its own tenant.
    expect((await c.B.post('/api/v1/suppliers', supplier('s1'))).status).toBe(201);
    expect((await c.B.post('/api/v1/suppliers', supplier('b2'))).status).toBe(201);
    // ...but cannot point at A's nodes or evidence.
    const x = await c.B.post('/api/v1/graph/edges', edge('x1', ['supplier', 'b2'], ['supplier', 's3']));
    expect(x.status).toBe(422);
    expect(x.body.error.issues[0].path).toBe('to');
    await c.A.post('/api/v1/evidence', evidence('ev-a', ['supplier', 's1']));
    expect((await c.B.post('/api/v1/graph/edges', edge('x2', ['supplier', 'b2'], ['supplier', 's1'], { evidence_ids: ['ev-a'] }))).status).toBe(422);
    expect((await c.B.post('/api/v1/product-versions', product('bp', 's2'))).status).toBe(422);
    expect((await c.A.get('/api/v1/suppliers/s1')).body.data.tenant_id).toBe('t-a');
  });
});

describe('dependency edges', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await seed(c); });

  it('rejects duplicates, self-loops, missing nodes and bad relation targets', async () => {
    const dup = await c.A.post('/api/v1/graph/edges', edge('e1-dup', ['business_service', 'svc'], ['product_version', 'p1']));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate_edge');
    expect((await c.A.post('/api/v1/graph/edges', edge('e1', ['supplier', 's9'], ['supplier', 's1']))).body.error.code).toBe('conflict');
    expect((await c.A.post('/api/v1/graph/edges', edge('self', ['supplier', 's1'], ['supplier', 's1']))).status).toBe(400);
    const missing = await c.A.post('/api/v1/graph/edges', edge('m', ['supplier', 's1'], ['supplier', 'ghost']));
    expect(missing.status).toBe(422);
    expect((await c.A.post('/api/v1/graph/edges', edge('u', ['supplier', 's1'], ['supplier', 's9'], { relation: 'uses_crypto' }))).status).toBe(400);
    // A different relation between the same nodes is a distinct edge.
    expect((await c.A.post('/api/v1/graph/edges', edge('e1b', ['business_service', 'svc'], ['product_version', 'p1'], { relation: 'hosts' }))).status).toBe(201);
  });

  it('does not let an edge claim confirmed/verified without matching evidence', async () => {
    const bad = await c.A.post('/api/v1/graph/edges', edge('v1', ['supplier', 's1'], ['supplier', 's9'], { evidence_state: 'verified' }));
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('evidence_insufficient');
    await c.A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's9']));
    expect((await c.A.post('/api/v1/graph/edges', edge('v1', ['supplier', 's1'], ['supplier', 's9'], { evidence_state: 'confirmed', evidence_ids: ['ev1'] }))).status).toBe(422);
    await c.V.post('/api/v1/evidence/ev1/transitions', { to: 'verified', reason: 'checked contract annex' });
    expect((await c.A.post('/api/v1/graph/edges', edge('v1', ['supplier', 's1'], ['supplier', 's9'], { evidence_state: 'verified', evidence_ids: ['ev1'] }))).status).toBe(201);
  });

  it('lists nodes (including disconnected) and node edges', async () => {
    const nodes = await c.A.get('/api/v1/graph/nodes?limit=100');
    expect(ids(nodes.body.data)).toEqual(['business_service:svc', 'organization:org-a', 'product_version:p1',
      'supplier:s1', 'supplier:s2', 'supplier:s3', 'supplier:s4', 'supplier:s9']);
    expect((await c.A.get('/api/v1/graph/nodes?kind=supplier')).body.data).toHaveLength(5);
    const p1 = await c.A.get('/api/v1/graph/nodes/product_version/p1');
    expect(p1.body.edges.incoming.map((e: { id: string }) => e.id)).toEqual(['e1']);
    expect(p1.body.edges.outgoing.map((e: { id: string }) => e.id).sort()).toEqual(['e2', 'e3']);
    const s9 = await c.A.get('/api/v1/graph/nodes/supplier/s9');
    expect(s9.body.edges).toEqual({ incoming: [], outgoing: [] });
    expect((await c.A.get('/api/v1/graph/edges?node_kind=supplier&node_id=s2&direction=out')).body.data.map((e: { id: string }) => e.id)).toEqual(['e4']);
    expect((await c.A.get('/api/v1/graph/edges?node_kind=supplier')).status).toBe(400);
  });
});

describe('graph traversal', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await seed(c); });
  const trav = (q: string) => c.A.get(`/api/v1/graph/traverse?${q}`);

  it('walks multi-tier upstream dependencies and terminates on cycles', async () => {
    const r = await trav('kind=business_service&id=svc&direction=upstream&max_depth=20');
    expect(r.status).toBe(200);
    expect(ids(r.body.nodes)).toEqual(['business_service:svc', 'product_version:p1', 'supplier:s1', 'supplier:s2', 'supplier:s3', 'supplier:s4']);
    expect(r.body.nodes.find((n: { id: string }) => n.id === 's4').depth).toBe(4);
    expect(r.body.edges.map((e: { id: string }) => e.id).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(r.body.truncated).toBe(false);
    expect(new Set(ids(r.body.nodes)).size).toBe(r.body.nodes.length);
  });

  it('walks downstream (who depends on a node)', async () => {
    const r = await trav('kind=supplier&id=s3&direction=downstream');
    expect(ids(r.body.nodes)).toEqual(['business_service:svc', 'product_version:p1', 'supplier:s2', 'supplier:s3', 'supplier:s4']);
  });

  it('filters by mandatory/optional dependency', async () => {
    const mandatory = await trav('kind=business_service&id=svc&direction=upstream&dependency=mandatory');
    expect(ids(mandatory.body.nodes)).toEqual(['business_service:svc', 'product_version:p1', 'supplier:s1']);
    const optional = await trav('kind=product_version&id=p1&direction=upstream&dependency=optional');
    expect(ids(optional.body.nodes)).toEqual(['product_version:p1', 'supplier:s2']);
  });

  it('enforces max_depth and max_nodes and reports truncation', async () => {
    const d = await trav('kind=business_service&id=svc&direction=upstream&max_depth=2');
    expect(ids(d.body.nodes)).toEqual(['business_service:svc', 'product_version:p1', 'supplier:s1', 'supplier:s2']);
    expect(d.body.truncated).toBe(true);
    const n = await trav('kind=business_service&id=svc&direction=upstream&max_nodes=2');
    expect(n.body.nodes).toHaveLength(2);
    expect(n.body.truncated).toBe(true);
    expect(n.body.edges.map((e: { id: string }) => e.id)).toEqual(['e1']);
    for (const q of ['max_depth=0', 'max_depth=21', 'max_nodes=1001', 'direction=sideways']) {
      expect((await trav(`kind=supplier&id=s1&direction=upstream&${q}`)).status, q).toBe(400);
    }
  });

  it('returns stored evidence states without promotion and handles disconnected nodes', async () => {
    const r = await trav('kind=product_version&id=p1&direction=upstream');
    expect(r.body.edges.find((e: { id: string }) => e.id === 'e3').evidence_state).toBe('inferred');
    const lone = await trav('kind=supplier&id=s9&direction=upstream');
    expect(lone.body).toMatchObject({ nodes: [{ kind: 'supplier', id: 's9', depth: 0 }], edges: [], truncated: false });
    expect((await trav('kind=supplier&id=ghost&direction=upstream')).status).toBe(404);
  });
});
