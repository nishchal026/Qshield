import { beforeEach, describe, expect, it } from 'vitest';
import { evidence, product, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;

describe('evidence lifecycle', () => {
  let c: Ctx;
  beforeEach(async () => {
    c = v1App();
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    await c.A.post('/api/v1/product-versions', product('p1', 's1'));
  });

  it('submits and retrieves evidence with source, observation date, confidence, verification and scope', async () => {
    const res = await c.A.post('/api/v1/evidence', evidence('ev1', ['product_version', 'p1'], { assessment_scope_id: 'scope-1', review_by: '2099-01-01' }));
    expect(res.status).toBe(201);
    expect(res.body.meta).toEqual({ version: 1, expired: false });
    const got = await c.A.get('/api/v1/evidence/ev1');
    expect(got.body.data).toMatchObject({ source: { type: 'supplier' }, collected_at: '2026-11-01T00:00:00Z', confidence: { level: 'medium' },
      verification: { status: 'unverified' }, assessment_scope_id: 'scope-1', tenant_id: 't-a' });
    expect((await c.A.get('/api/v1/evidence?subject_kind=product_version&subject_id=p1')).body.data).toHaveLength(1);
    expect((await c.A.get('/api/v1/evidence?state=verified')).body.data).toHaveLength(0);
    expect((await c.A.get('/api/v1/evidence/ev1')).status).toBe(200);
    expect((await c.B.get('/api/v1/evidence/ev1')).status).toBe(404);
    expect((await c.as(c.tokens.none).get('/api/v1/evidence/ev1')).status).toBe(403);
  });

  it('never accepts a claim as verified at submission', async () => {
    for (const extra of [{ state: 'verified' }, { state: 'stale' }, { state: 'contradictory' },
      { verification: { status: 'verified' } }, { verification: { status: 'unverified', verified_by: 'me' } }]) {
      const r = await c.A.post('/api/v1/evidence', evidence('evx', ['supplier', 's1'], extra));
      expect(r.status, JSON.stringify(extra)).toBe(422);
    }
    expect((await c.A.post('/api/v1/evidence', evidence('inf', ['supplier', 's1'], { kind: 'qshield_inference', state: 'confirmed' }))).status).toBe(422);
    expect((await c.A.post('/api/v1/evidence', evidence('ghost', ['supplier', 'nope']))).status).toBe(422);
    expect((await c.A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's1'], { supersedes: 'missing' }))).status).toBe(422);
  });

  it('applies explicit transitions with append-only versioned history', async () => {
    await c.A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's1']));
    const t1 = await c.A.post('/api/v1/evidence/ev1/transitions', { to: 'observed', reason: 'seen in sanitized scan', expected_version: 1 });
    expect(t1.status).toBe(200);
    expect(t1.body.meta.version).toBe(2);
    const self = await c.A.post('/api/v1/evidence/ev1/transitions', { to: 'verified', reason: 'self check' });
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe('verification_not_independent');
    expect((await c.as(c.tokens.supplierUser).post('/api/v1/evidence/ev1/transitions', { to: 'verified', reason: 'x' })).status).toBe(403);
    const t2 = await c.V.post('/api/v1/evidence/ev1/transitions', { to: 'verified', reason: 'independent audit' });
    expect(t2.body.data.verification).toMatchObject({ status: 'verified', verified_by: 'auditor-a' });
    const stale = await c.A.post('/api/v1/evidence/ev1/transitions', { to: 'claimed', reason: 'downgrade' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('invalid_transition');
    expect((await c.A.post('/api/v1/evidence/ev1/transitions', { to: 'contradictory', reason: 'x', expected_version: 1 })).body.error.code).toBe('version_conflict');
    expect((await c.as(c.tokens.readonly).post('/api/v1/evidence/ev1/transitions', { to: 'stale', reason: 'x' })).status).toBe(403);
    expect((await c.B.post('/api/v1/evidence/ev1/transitions', { to: 'stale', reason: 'x' })).status).toBe(404);
    const h = await c.A.get('/api/v1/evidence/ev1/history');
    expect(h.body.data.map((e: { version: number; from_state: string | null; to_state: string; actor_id: string }) =>
      [e.version, e.from_state, e.to_state, e.actor_id])).toEqual([[1, null, 'claimed', 'user-a'], [2, 'claimed', 'observed', 'user-a'], [3, 'observed', 'verified', 'auditor-a']]);
    expect(h.body.data[0].record.state).toBe('claimed');
    expect(() => c.db.exec("UPDATE evidence_history SET reason = 'tampered'")).toThrow(/append-only/);
    expect(() => c.db.exec('DELETE FROM evidence_history')).toThrow(/append-only/);
    expect(() => c.db.exec('DELETE FROM evidence')).toThrow(/cannot be deleted/);
  });

  it('never promotes Qshield inferences to confirmed/verified', async () => {
    await c.A.post('/api/v1/evidence', evidence('inf', ['supplier', 's1'], { kind: 'qshield_inference', state: 'inferred', source: { type: 'qshield' } }));
    expect((await c.A.post('/api/v1/evidence/inf/transitions', { to: 'confirmed', reason: 'x' })).status).toBe(409);
    await c.A.post('/api/v1/evidence/inf/transitions', { to: 'claimed', reason: 'supplier asserted' });
    expect((await c.V.post('/api/v1/evidence/inf/transitions', { to: 'verified', reason: 'x' })).status).toBe(409);
  });

  it('identifies stale/expired evidence and marks it stale', async () => {
    await c.A.post('/api/v1/evidence', evidence('old', ['supplier', 's1'], { expires_at: '2026-01-01T00:00:00Z' }));
    await c.A.post('/api/v1/evidence', evidence('review', ['supplier', 's1'], { review_by: '2026-06-01' }));
    await c.A.post('/api/v1/evidence', evidence('fresh', ['supplier', 's1'], { expires_at: '2099-01-01T00:00:00Z' }));
    expect((await c.A.get('/api/v1/evidence/old')).body.meta.expired).toBe(true);
    const r = await c.A.post('/api/v1/evidence/stale-check', { as_of: '2026-12-01T00:00:00Z' });
    expect(r.body.stale_ids).toEqual(['old', 'review']);
    expect((await c.A.get('/api/v1/evidence/old')).body.data.state).toBe('stale');
    expect((await c.A.get('/api/v1/evidence/fresh')).body.data.state).toBe('claimed');
    expect((await c.A.post('/api/v1/evidence/stale-check', { as_of: '2026-12-01T00:00:00Z' })).body.stale_ids).toEqual([]);
    expect((await c.B.post('/api/v1/evidence/stale-check', {})).body.stale_ids).toEqual([]);
  });

  it('marks contradicted evidence and rejects cross-tenant contradiction references', async () => {
    await c.A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's1']));
    const r = await c.A.post('/api/v1/evidence', evidence('ev2', ['supplier', 's1'], { kind: 'external_discovery', state: 'observed', contradicts: ['ev1'] }));
    expect(r.status).toBe(201);
    expect(r.body.data.state).toBe('contradictory');
    const ev1 = await c.A.get('/api/v1/evidence/ev1');
    expect(ev1.body.data.state).toBe('contradictory');
    expect((await c.A.get('/api/v1/evidence/ev1/history')).body.data[1]).toMatchObject({ change: 'contradicted', reason: 'contradicted_by:ev2' });
    await c.B.post('/api/v1/suppliers', supplier('s1'));
    expect((await c.B.post('/api/v1/evidence', evidence('evb', ['supplier', 's1'], { contradicts: ['ev1'] }))).status).toBe(422);
    expect((await c.A.post('/api/v1/evidence', evidence('ev3', ['supplier', 's1'], { contradicts: ['ev3'] }))).status).toBe(422);
  });

  it('publishes supplier_evidence_update events identifying affected supplier and product', async () => {
    await c.A.post('/api/v1/evidence', evidence('ev1', ['product_version', 'p1']));
    await c.A.post('/api/v1/evidence/ev1/transitions', { to: 'observed', reason: 'scan' });
    await c.A.post('/api/v1/evidence', evidence('ev2', ['supplier', 's1'], { expires_at: '2026-01-01T00:00:00Z' }));
    await c.A.post('/api/v1/evidence/stale-check', {});
    expect(c.events.map((e) => [e.payload.change, e.payload.supplier_id, e.payload.product_version_id ?? null, e.payload.evidence_ids])).toEqual([
      ['added', 's1', 'p1', ['ev1']], ['updated', 's1', 'p1', ['ev1']], ['added', 's1', null, ['ev2']], ['expired', 's1', null, ['ev2']],
    ]);
    expect(c.events).toHaveLength(4);
    expect(c.events.every((e) => e.tenant_id === 't-a' && e.actor_id === 'user-a' && e.schema_version === '1.0')).toBe(true);
  });
});

describe('privacy', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await c.A.post('/api/v1/suppliers', supplier('s1')); });

  it.each([
    ['windows path', { alias: 'C:\\Users\\dev\\repo\\Crypto.java' }],
    ['posix path', { alias: 'see /home/dev/app/src/main.py' }],
    ['traversal', { alias: 'x ../secrets' }],
    ['private key', { alias: '-----BEGIN RSA PRIVATE KEY----- abc' }],
    ['credential', { alias: 'password= hunter2' }],
    ['source code', { alias: 'Cipher c = Cipher.getInstance("RSA");' }],
    ['raw cbom marker', { alias: 'bomFormat CycloneDX' }],
    ['multi-line snippet', { alias: 'line1\nline2' }],
  ])('rejects %s without echoing it', async (_n, extra) => {
    const r = await c.A.post('/api/v1/suppliers', supplier('s2', extra));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('sensitive_content_rejected');
    expect(JSON.stringify(r.body)).not.toContain(Object.values(extra)[0]!.slice(0, 12));
    expect(c.logger.lines.join('\n')).not.toContain(Object.values(extra)[0]!.slice(0, 12));
  });

  it('rejects snippet fields, local paths in ids and non-JSON bodies on evidence', async () => {
    expect((await c.A.post('/api/v1/evidence', evidence('e1', ['supplier', 's1'], { snippet: 'RSA keygen' }))).status).toBe(400);
    expect((await c.A.post('/api/v1/evidence', evidence('e1', ['supplier', 's1'], { source: { type: 'customer', ref: 'C:/src/a.java' } }))).status).toBe(400);
    expect((await c.A.post('/api/v1/evidence/x/transitions', { to: 'stale', reason: 'see /etc/passwd' })).status).toBe(400);
    const form = await c.A.post('/api/v1/evidence', 'a=b').set('Content-Type', 'application/x-www-form-urlencoded');
    expect(form.status).toBe(415);
    expect((await c.A.post('/api/v1/suppliers', { bomFormat: 'CycloneDX', components: [] })).status).toBe(400);
  });

  it('allows ordinary descriptive labels', async () => {
    expect((await c.A.post('/api/v1/suppliers', supplier('s3', { legal_name: 'Acme Payments Ltd. (EU)' }))).status).toBe(201);
    expect((await c.A.post('/api/v1/business-services', { id: 'svc', alias: 'Public checkout portal', business_impact: { level: 'high', rationale: 'Revenue-critical; 24x7 service.' } })).status).toBe(201);
  });
});
