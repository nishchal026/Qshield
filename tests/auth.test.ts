import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ApiKeyAuthenticator, generateToken, hashToken, loadApiKeys } from '../src/auth/apiKeys.js';
import { loadConfig } from '../src/config.js';
import { testApp, fixture } from './helpers.js';
import { supplier, v1App } from './v1helpers.js';

describe('v1 authentication', () => {
  it('denies by default when no keys are configured', async () => {
    const { app } = testApp();
    const res = await request(app).get('/api/v1/suppliers').set('Authorization', `Bearer ${generateToken()}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthenticated');
  });

  it.each([
    ['missing header', undefined],
    ['wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['malformed token', 'Bearer not-a-token'],
    ['unknown token', `Bearer ${generateToken()}`],
    ['empty bearer', 'Bearer '],
  ])('rejects %s with 401 and WWW-Authenticate', async (_n, header) => {
    const { app } = v1App();
    let req = request(app).get('/api/v1/graph/nodes');
    if (header !== undefined) req = req.set('Authorization', header);
    const res = await req;
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(res.body.error.request_id).toBeTruthy();
  });

  it('rejects expired keys', async () => {
    const { as, tokens } = v1App();
    expect((await as(tokens.expired).get('/api/v1/suppliers')).status).toBe(401);
  });

  it('protects every v1 graph/evidence route', async () => {
    const { app } = v1App();
    for (const path of ['/api/v1/suppliers', '/api/v1/product-versions', '/api/v1/business-services', '/api/v1/crypto-assets',
      '/api/v1/graph/edges', '/api/v1/graph/nodes', '/api/v1/graph/traverse', '/api/v1/evidence', '/api/v1/evidence/x/history']) {
      expect((await request(app).get(path)).status, path).toBe(401);
    }
    expect((await request(app).post('/api/v1/evidence/stale-check').send({})).status).toBe(401);
  });

  it('returns 403 when an explicit permission is missing', async () => {
    const { as, tokens } = v1App();
    const ro = as(tokens.readonly);
    expect((await ro.get('/api/v1/suppliers')).status).toBe(200);
    const w = await ro.post('/api/v1/suppliers', supplier('s1'));
    expect(w.status).toBe(403);
    expect(w.body.error.code).toBe('forbidden');
    expect((await ro.post('/api/v1/evidence/stale-check', {})).status).toBe(403);
    expect((await as(tokens.none).get('/api/v1/graph/nodes')).status).toBe(403);
    expect((await as(tokens.none).get('/api/v1/evidence')).status).toBe(403);
  });

  it('never trusts client-supplied tenant/org identity', async () => {
    const { A, B } = v1App();
    for (const field of [{ tenant_id: 't-b' }, { org_id: 'org-b' }]) {
      const res = await A.post('/api/v1/suppliers', supplier('s1', field));
      expect(res.status).toBe(400);
      expect(res.body.error.issues[0].reason).toMatch(/unknown field/);
    }
    const ok = await A.post('/api/v1/suppliers', supplier('s1'));
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ tenant_id: 't-a', org_id: 'org-a' });
    expect((await B.get('/api/v1/suppliers/s1')).status).toBe(404);
  });

  it('never logs tokens or authorization headers', async () => {
    const { A, tokens, logger } = v1App();
    await A.post('/api/v1/suppliers', supplier('s1'));
    await A.get('/api/v1/suppliers');
    const all = logger.lines.join('\n');
    expect(all).not.toContain(tokens.a);
    expect(all).not.toMatch(/authorization|bearer/i);
  });

  it('keeps /health and the assessment API unauthenticated and compatible', async () => {
    const { app } = v1App();
    expect((await request(app).get('/health')).status).toBe(200);
    const res = await request(app).post('/api/v1/assess').send(fixture('approved-request.json') as object);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(fixture('expected-placeholder-response.json'));
    expect((await request(app).post('/assess').send(fixture('approved-request.json') as object)).status).toBe(200);
  });

  it('allows the Authorization header for configured CORS origins only', async () => {
    const { app } = testApp({ config: { corsOrigins: ['http://localhost:5173'] } });
    const pre = await request(app).options('/api/v1/suppliers').set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(pre.headers['access-control-allow-headers']).toMatch(/Authorization/);
    const bad = await request(app).options('/api/v1/suppliers').set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('API key configuration', () => {
  it('stores only hashes and validates config', () => {
    const token = generateToken();
    const keys = loadApiKeys({ QSHIELD_API_KEYS: JSON.stringify([{ sha256: hashToken(token), tenant_id: 't', org_id: 'o',
      principal_id: 'p', principal_type: 'service', permissions: ['graph:read'] }]) });
    const auth = new ApiKeyAuthenticator(keys);
    expect(auth.authenticate(token)).toEqual({ tenant_id: 't', org_id: 'o', principal_id: 'p', principal_type: 'service', permissions: ['graph:read'] });
    expect(JSON.stringify(keys)).not.toContain(token);
    expect(() => loadApiKeys({ QSHIELD_API_KEYS: '{oops' })).toThrow(/not valid JSON/);
    expect(() => loadApiKeys({ QSHIELD_API_KEYS: JSON.stringify([{ sha256: 'x' }]) })).toThrow(/schema/);
    expect(() => loadApiKeys({ QSHIELD_API_KEYS: JSON.stringify([{ sha256: hashToken(token), tenant_id: 't', org_id: 'o',
      principal_id: 'p', principal_type: 'user', permissions: [] }]) })).toThrow(/schema/);
    expect(loadApiKeys({})).toEqual([]);
  });

  it('reads the database path from the environment', () => {
    expect(loadConfig({}).dbPath).toBe('data/qshield.db');
    expect(loadConfig({ QSHIELD_DB_PATH: ':memory:' }).dbPath).toBe(':memory:');
  });
});
