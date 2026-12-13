/** Quantum intelligence API: inventory (Stage A), supplier readiness, risk propagation, blast radius, blockers. */
import { beforeEach, describe, expect, it } from 'vitest';
import { BlastRadiusReportSchema, CryptoInventoryReportSchema, MigrationBlockerReportSchema, RiskPropagationReportSchema, SupplierReadinessListSchema } from '../src/contracts/index.js';
import { parseCycloneDxCbom } from '../frontend/src/cbom/cyclonedx.js';
import { edge, evidence, product, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const asset = (id: string, owner: [string, string] | null, extra: Record<string, unknown> = {}) => ({ id, ...(owner ? { owner: { kind: owner[0], id: owner[1] } } : {}), evidence_state: 'claimed', ...extra });

async function readiness(c: Ctx, token = c.tokens.a) {
  const r = await c.as(token).get('/api/v1/intelligence/supplier-readiness');
  expect(r.status).toBe(200);
  return SupplierReadinessListSchema.parse(r.body.data);
}
const of = (list: Awaited<ReturnType<typeof readiness>>, id: string) => list.suppliers.find((s) => s.supplier_id === id)!;

describe('supplier readiness', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('returns an empty list for an empty organization', async () => {
    const r = await readiness(c);
    expect(r).toMatchObject({ mode: 'real', suppliers: [], deadline: null, truncated: false });
  });

  it('keeps a supplier without assets insufficiently assessed (unknown, never zero risk)', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s0'));
    const s = of(await readiness(c), 's0');
    expect(s).toMatchObject({ readiness_class: 'insufficiently_assessed', stage: 'unknown', readiness_score: null, quantum_migration_risk: 'unknown', assessment_coverage: null, evidence_confidence: { level: 'unknown', score: null } });
    expect(s.recommended_actions.map((a) => a.code)).toEqual(['request_inventory']);
  });

  it('does not call a supplier ready because one asset is post-quantum', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    await c.A.post('/api/v1/crypto-assets', asset('pq', ['supplier', 's1'], { algorithm: 'ML-KEM-768', purpose: 'key_exchange' }));
    await c.A.post('/api/v1/crypto-assets', asset('unk1', ['supplier', 's1']));
    await c.A.post('/api/v1/crypto-assets', asset('unk2', ['supplier', 's1'], { evidence_state: 'unknown' }));
    const s = of(await readiness(c), 's1');
    expect(s).toMatchObject({ readiness_class: 'insufficiently_assessed', readiness_score: 100, assessment_coverage: 0.33, quantum_migration_risk: 'medium' });
    expect(s.counts).toMatchObject({ assets: 3, assessed: 1, post_quantum: 1, unknown: 2 });
  });

  it('classifies vulnerable, hybrid and fully post-quantum suppliers with explainable scores', async () => {
    for (const id of ['v', 'h', 'r']) await c.A.post('/api/v1/suppliers', supplier(id));
    await c.A.post('/api/v1/crypto-assets', asset('v1', ['supplier', 'v'], { algorithm: 'ECDHE', curve: 'secp256r1', purpose: 'key_exchange' }));
    await c.A.post('/api/v1/crypto-assets', asset('h1', ['supplier', 'h'], { algorithm: 'X25519MLKEM768', purpose: 'key_exchange' }));
    await c.A.post('/api/v1/crypto-assets', asset('h2', ['supplier', 'h'], { algorithm: 'ML-DSA-65', purpose: 'signature' }));
    await c.A.post('/api/v1/crypto-assets', asset('r1', ['supplier', 'r'], { algorithm: 'ML-KEM-768', purpose: 'key_exchange' }));
    await c.A.post('/api/v1/crypto-assets', asset('r2', ['supplier', 'r'], { algorithm: 'AES-256-GCM', purpose: 'encryption' }));
    const list = await readiness(c);
    expect(of(list, 'v')).toMatchObject({ readiness_class: 'not_ready', readiness_score: 0, quantum_migration_risk: 'critical', stage: 'not_started' });
    expect(of(list, 'h')).toMatchObject({ readiness_class: 'partially_ready', readiness_score: 85, stage: 'hybrid_deployed', quantum_migration_risk: 'low' });
    expect(of(list, 'h').recommended_actions.map((a) => a.code)).toContain('complete_hybrid_transition');
    expect(of(list, 'r')).toMatchObject({ readiness_class: 'ready', readiness_score: 100, stage: 'pqc_ready', quantum_migration_risk: 'none', evidence_confidence: { level: 'medium', score: 0.5 } });
    expect(of(list, 'v').recommended_actions.map((a) => a.code)).toEqual(['plan_vulnerable_migration', 'request_commitment']);
    expect(of(list, 'v').explanation[0]).toMatch(/Readiness score 0\/100/);
  });

  it('treats stale evidence as uncertainty: lower confidence, no "ready", refresh action', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    await c.A.post('/api/v1/evidence', evidence('old', ['supplier', 's1'], { expires_at: '2020-01-01T00:00:00Z' }));
    await c.A.post('/api/v1/crypto-assets', asset('pq', ['supplier', 's1'], { algorithm: 'ML-KEM-768', purpose: 'key_exchange', evidence_ids: ['old'] }));
    const s = of(await readiness(c), 's1');
    expect(s).toMatchObject({ readiness_class: 'partially_ready', evidence_confidence: { level: 'low', score: 0 }, quantum_migration_risk: 'medium' });
    expect(s.counts.stale_evidence).toBe(1);
    expect(s.recommended_actions.map((a) => a.code)).toContain('refresh_evidence');
  });

  it('weights confidence by evidence state (observed > claimed > unknown)', async () => {
    for (const id of ['o', 'u']) await c.A.post('/api/v1/suppliers', supplier(id));
    await c.A.post('/api/v1/crypto-assets', asset('o1', ['supplier', 'o'], { algorithm: 'RSA', key_size_bits: 2048, evidence_state: 'observed' }));
    await c.A.post('/api/v1/crypto-assets', asset('u1', ['supplier', 'u'], { algorithm: 'RSA', key_size_bits: 2048, evidence_state: 'unknown' }));
    const list = await readiness(c);
    expect(of(list, 'o').evidence_confidence).toEqual({ level: 'high', score: 0.8 });
    expect(of(list, 'u').evidence_confidence).toEqual({ level: 'low', score: 0.1 });
  });

  it('includes recorded commitments as claims without changing the score', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    await c.A.post('/api/v1/crypto-assets', asset('v1', ['supplier', 's1'], { algorithm: 'RSA', key_size_bits: 2048 }));
    await c.as(c.tokens.adminA).patch('/api/v1/organization', { migration_deadline: '2027-03-29' });
    const before = of(await readiness(c), 's1');
    expect((await c.as(c.tokens.plannerA).post('/api/v1/migration/commitments', { id: 'cm1', supplier_id: 's1', target_stage: 'pqc_ready', committed_date: '2027-06-01', evidence_state: 'claimed' })).status).toBe(201);
    const after = of(await readiness(c), 's1');
    expect(after.readiness_score).toBe(before.readiness_score);
    expect(after.commitment).toEqual({ id: 'cm1', target_stage: 'pqc_ready', committed_date: '2027-06-01', evidence_state: 'claimed', after_deadline: true });
    expect(after.recommended_actions.map((a) => a.code)).toContain('commitment_after_deadline');
  });

  it('serves one supplier and 404s for unknown or foreign suppliers', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    expect((await c.A.get('/api/v1/intelligence/supplier-readiness/s1')).body.data.supplier_id).toBe('s1');
    expect((await c.A.get('/api/v1/intelligence/supplier-readiness/nope')).status).toBe(404);
    expect((await c.B.get('/api/v1/intelligence/supplier-readiness/s1')).status).toBe(404);
  });
});

describe('inventory integration (Stage A)', () => {
  it('assesses registry assets with the existing engine and keeps CBOM provenance', async () => {
    const c = v1App();
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    await c.A.post('/api/v1/crypto-assets', asset('manual', ['supplier', 's1'], { algorithm: 'ECDSA', curve: 'secp256r1', purpose: 'signature', quantum_risk: { level: 'low' } }));
    await c.A.post('/api/v1/crypto-assets', asset('blank', ['supplier', 's1']));
    const bytes = new TextEncoder().encode(JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.6', components: [
      { type: 'cryptographic-asset', name: 'RSA-2048', 'bom-ref': 'r1', cryptoProperties: { assetType: 'algorithm', algorithmProperties: { primitive: 'signature', parameterSetIdentifier: '2048' } } },
    ] }));
    const parsed = await parseCycloneDxCbom({ name: 'demo.cdx.json', type: 'application/json', bytes });
    if (!parsed.ok) throw new Error('fixture CBOM did not parse');
    const ing = await c.A.post('/api/v1/suppliers/s1/cbom-ingestions', parsed.request);
    expect(ing.status).toBe(201);
    const r = await c.A.get('/api/v1/intelligence/crypto-inventory');
    const inv = CryptoInventoryReportSchema.parse(r.body.data);
    const by = Object.fromEntries(inv.assets.map((a) => [a.asset_id, a]));
    expect(by.manual).toMatchObject({ status: 'assessed', classification: 'vulnerable', provenance: { source: 'engine_on_registry_facts', ruleset_current: true }, declared_quantum_risk: 'low', risk_level: 'medium' });
    expect(by.blank).toMatchObject({ status: 'no_algorithm', classification: null, risk_level: 'unknown', provenance: { source: 'none' } });
    const cbomAsset = inv.assets.find((a) => a.provenance.source === 'cbom_ingestion')!;
    expect(cbomAsset).toMatchObject({ supplier_id: 's1', classification: 'vulnerable', provenance: { ingestion_id: ing.body.data.id, ruleset_current: true }, evidence: { state: 'claimed', assurance: 'declared' } });
    expect(inv.summary).toMatchObject({ total: 3, vulnerable: 2, unknown: 1 });
    // Newly ingested CBOM assets participate in readiness.
    expect(of(await readiness(c), 's1').counts).toMatchObject({ assets: 3, vulnerable: 2, unknown: 1 });
    // No raw CBOM, source paths or declared fields leak into intelligence output.
    expect(r.text).not.toMatch(/bomFormat|bom-ref|source_path|parameterSetIdentifier|demo\.cdx/);
  });

  it('flags assessments produced by an older ruleset as stale', async () => {
    const c = v1App();
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    const bytes = new TextEncoder().encode(JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.6', components: [{ type: 'cryptographic-asset', name: 'ML-KEM-768', 'bom-ref': 'k', cryptoProperties: { assetType: 'algorithm', algorithmProperties: { primitive: 'kem' } } }] }));
    const parsed = await parseCycloneDxCbom({ name: 'k.json', type: 'application/json', bytes });
    if (!parsed.ok) throw new Error();
    const id = (await c.A.post('/api/v1/suppliers/s1/cbom-ingestions', parsed.request)).body.data.id as string;
    // Simulate a database written by an older ruleset (the table is append-only, so rebuild the row outside triggers).
    const row = c.db.prepare('SELECT doc FROM cbom_ingestions WHERE id = ?').get(id) as { doc: string };
    const doc = JSON.parse(row.doc);
    doc.ruleset.version = '1.0.0';
    c.db.exec('DROP TRIGGER cbom_ingestions_no_update');
    c.db.prepare('UPDATE cbom_ingestions SET doc = ? WHERE id = ?').run(JSON.stringify(doc), id);
    const s = of(await readiness(c), 's1');
    expect(s.counts.stale_ruleset).toBe(1);
    expect(s.readiness_class).toBe('partially_ready');
    expect(s.recommended_actions.map((a) => a.code)).toContain('reingest_cbom');
  });
});

async function riskGraph(c: Ctx) {
  // svc -> p1 -> {asset rsa (vulnerable), s1}; svc2 -> p2 (optional) -> asset ecdh; p1 <-> p3 cycle; lonely node.
  for (const s of ['s1', 's2']) await c.A.post('/api/v1/suppliers', supplier(s));
  for (const [p, s] of [['p1', 's1'], ['p2', 's2'], ['p3', 's1']]) await c.A.post('/api/v1/product-versions', product(p!, s!));
  await c.A.post('/api/v1/business-services', { id: 'svc', alias: 'Payments', business_impact: { level: 'critical' } });
  await c.A.post('/api/v1/business-services', { id: 'svc2', alias: 'Portal', business_impact: { level: 'high' } });
  await c.A.post('/api/v1/business-services', { id: 'lonely', alias: 'Lonely', business_impact: { level: 'low' } });
  await c.A.post('/api/v1/crypto-assets', asset('rsa', ['product_version', 'p1'], { algorithm: 'ECDHE', curve: 'secp256r1', purpose: 'key_exchange' }));
  await c.A.post('/api/v1/crypto-assets', asset('ecdh', ['product_version', 'p2'], { algorithm: 'ECDHE', curve: 'secp256r1', purpose: 'key_exchange' }));
  await c.A.post('/api/v1/crypto-assets', asset('mystery', ['product_version', 'p3'], { evidence_state: 'unknown' }));
  for (const e of [
    edge('e1', ['business_service', 'svc'], ['product_version', 'p1']),
    edge('e2', ['business_service', 'svc'], ['product_version', 'p3']),
    edge('e3', ['business_service', 'svc2'], ['product_version', 'p2'], { dependency: 'optional' }),
    edge('e4', ['product_version', 'p1'], ['product_version', 'p3']),
    edge('e5', ['product_version', 'p3'], ['product_version', 'p1']),
  ]) expect((await c.A.post('/api/v1/graph/edges', e)).status).toBe(201);
}

describe('risk propagation and blast radius', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await riskGraph(c); });

  it('propagates direct and multi-hop risk with attenuation, uncertainty and cycle safety', async () => {
    const r = await c.A.get('/api/v1/intelligence/risk');
    const report = RiskPropagationReportSchema.parse(r.body.data);
    const node = (kind: string, id: string) => report.nodes.find((n) => n.node.kind === kind && n.node.id === id)!;
    expect(node('crypto_asset', 'rsa')).toMatchObject({ intrinsic_level: 'high', propagated_level: 'high' });
    expect(node('product_version', 'p1')).toMatchObject({ intrinsic_level: null, propagated_level: 'critical' }); // supplier s1 aggregate
    const svc = node('business_service', 'svc');
    expect(svc).toMatchObject({ propagated_level: 'critical', business_impact: 'critical', uncertain: true, unknown_dependencies: 1 });
    expect(svc.top_path.map((n) => n.id)).toEqual(['svc', 'p1', 's1']);
    expect(node('business_service', 'svc2')).toMatchObject({ propagated_level: 'high' }); // critical attenuated by optional edge
    expect(node('business_service', 'svc2').explanation).toMatch(/optional/);
    expect(node('business_service', 'lonely')).toMatchObject({ propagated_level: 'unknown', uncertain: false });
    expect(report.cycles).toEqual([[{ kind: 'product_version', id: 'p1' }, { kind: 'product_version', id: 'p3' }]]);
    // Deterministic across calls.
    const again = (await c.A.get('/api/v1/intelligence/risk')).body.data;
    expect(again.nodes).toEqual(r.body.data.nodes);
  });

  it('does not inflate risk through duplicate paths', async () => {
    const before = (await c.A.get('/api/v1/intelligence/risk?kind=business_service')).body.data.nodes;
    // A second, redundant path svc -> p3 -> p1 already exists; add a third via a new product.
    await c.A.post('/api/v1/product-versions', product('p4', 's1'));
    await c.A.post('/api/v1/graph/edges', edge('e6', ['business_service', 'svc'], ['product_version', 'p4']));
    await c.A.post('/api/v1/graph/edges', edge('e7', ['product_version', 'p4'], ['product_version', 'p1']));
    const after = (await c.A.get('/api/v1/intelligence/risk?kind=business_service')).body.data.nodes;
    const svc = (l: { node: { id: string }; propagated_level: string; unknown_dependencies: number }[]) => l.find((n) => n.node.id === 'svc')!;
    expect(svc(after).propagated_level).toBe(svc(before).propagated_level);
    expect(svc(after).unknown_dependencies).toBe(svc(before).unknown_dependencies);
  });

  it('computes modeled blast radius downstream of a supplier, product or asset', async () => {
    const r = await c.A.get('/api/v1/intelligence/blast-radius?kind=crypto_asset&id=rsa');
    const br = BlastRadiusReportSchema.parse(r.body.data);
    expect(br.modeled).toBe(true);
    expect(br.statement).toMatch(/not an observed security incident/);
    expect(br.affected.map((a) => [a.node.id, a.depth, a.relation])).toEqual([['p1', 1, 'direct'], ['svc', 2, 'indirect'], ['p3', 2, 'indirect']]); // depth, then kind, then id
    expect(br.business_services).toEqual([expect.objectContaining({ id: 'svc', impact_level: 'critical', critical: true, depth: 2 })]);
    const sup = BlastRadiusReportSchema.parse((await c.A.get('/api/v1/intelligence/blast-radius?kind=supplier&id=s2')).body.data);
    expect(sup.business_services).toEqual([expect.objectContaining({ id: 'svc2', via_dependency: 'optional' })]);
    expect(sup.summary).toMatchObject({ critical_services: 1 });
    expect((await c.A.get('/api/v1/intelligence/blast-radius?kind=business_service&id=svc')).status).toBe(400);
    expect((await c.A.get('/api/v1/intelligence/blast-radius?kind=supplier&id=ghost')).status).toBe(404);
  });

  it('detects blockers with stable ids and actionable explanations', async () => {
    await c.as(c.tokens.adminA).patch('/api/v1/organization', { migration_deadline: '2027-03-29' });
    await c.as(c.tokens.plannerA).post('/api/v1/migration/commitments', { id: 'late', supplier_id: 's2', target_stage: 'pqc_ready', committed_date: '2027-09-01', evidence_state: 'claimed' });
    const r = await c.A.get('/api/v1/intelligence/migration-blockers');
    const rep = MigrationBlockerReportSchema.parse(r.body.data);
    const codes = rep.blockers.map((b) => b.code);
    expect(codes).toEqual(expect.arrayContaining(['vulnerable_critical_dependency', 'missing_critical_evidence', 'commitment_after_deadline', 'constraints_not_configured']));
    expect(rep.blockers[0]!.severity).toBe('critical');
    expect(rep.blockers.find((b) => b.code === 'commitment_after_deadline')).toMatchObject({ subject: { kind: 'supplier', id: 's2' }, evidence_state: 'claimed', kind: 'supplier_not_ready' });
    const again = MigrationBlockerReportSchema.parse((await c.A.get('/api/v1/intelligence/migration-blockers')).body.data);
    expect(again.blockers.map((b) => b.id)).toEqual(rep.blockers.map((b) => b.id));
    expect(rep.summary.total).toBe(rep.blockers.length);
  });
});

describe('intelligence access control and isolation', () => {
  const paths = ['/api/v1/intelligence/crypto-inventory', '/api/v1/intelligence/supplier-readiness', '/api/v1/intelligence/risk', '/api/v1/intelligence/migration-blockers'];

  it('requires authentication and graph:read + evidence:read', async () => {
    const c = v1App();
    for (const p of paths) {
      expect((await c.as('qsk_' + 'x'.repeat(43)).get(p)).status).toBe(401);
      expect((await c.as(c.tokens.graphOnly).get(p)).status).toBe(403);
      expect((await c.as(c.tokens.none).get(p)).status).toBe(403);
      expect((await c.as(c.tokens.readonly).get(p)).status).toBe(200);
    }
    expect((await c.as(c.tokens.readonly).get('/api/v1/intelligence/migration-blockers?plan_id=x')).status).toBe(403);
  });

  it('isolates tenants', async () => {
    const c = v1App();
    await riskGraph(c);
    for (const p of paths) {
      const r = await c.B.get(p);
      expect(r.status).toBe(200);
      expect(r.text).not.toMatch(/"(s1|p1|svc|rsa)"/);
    }
    expect((await c.B.get('/api/v1/intelligence/blast-radius?kind=supplier&id=s1')).status).toBe(404);
  });

  it('rejects unexpected query parameters without echoing them', async () => {
    const c = v1App();
    const r = await c.A.get('/api/v1/intelligence/supplier-readiness?secret=hunter2');
    expect(r.status).toBe(400);
    expect(r.text).not.toContain('hunter2');
    expect((await c.A.get('/api/v1/intelligence/risk?kind=planet')).status).toBe(400);
  });
});
