import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AssessmentRecord } from '../src/contracts/index.js';
import { assessRecord, type RecordAssessor } from '../src/rules/assessRecord.js';
import { fixture, testApp } from './helpers.js';

const ROUTES = ['/api/v1/assess', '/assess'];
const SECRET = '/fake/CONFIDENTIAL/finance/private.key';

const post = (app: Parameters<typeof request>[0], body: unknown, route = '/api/v1/assess') =>
  request(app).post(route).set('Content-Type', 'application/json').send(JSON.stringify(body));

const rec = (over: Partial<Record<string, unknown>> = {}) =>
  ({ record_id: 'r1', component_id: 'c1', algorithm: 'RSA', ...over });

describe.each(ROUTES)('POST %s', (route) => {
  it('two RSA findings for one component: two assessed results in input order', async () => {
    const { app } = testApp();
    const res = await post(app, fixture('approved-request.json'), route);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(fixture('expected-assessment-response.json'));
  });
});

describe('cryptographic engine over HTTP', () => {
  it('classifies a mixed batch through the default rule, in order, within the v1 contract', async () => {
    const records = [
      rec({ record_id: 'pk', algorithm: 'ECDSA', curve: 'P-256', evidence_assurance: 'observed' }),
      rec({ record_id: 'sym', algorithm: 'AES-256-GCM', evidence_assurance: 'used' }),
      rec({ record_id: 'pqc', algorithm: 'ML-KEM-768', purpose: 'key_encapsulation', evidence_assurance: 'declared' }),
      rec({ record_id: 'hyb', algorithm: 'X25519MLKEM768', evidence_assurance: 'observed' }),
      rec({ record_id: 'aes', algorithm: 'AES' }),
      rec({ record_id: 'unk', algorithm: 'FooCipher' }),
    ];
    const res = await post(testApp().app, { records });
    expect(res.status).toBe(200);
    const view = res.body.results.map((r: { record_id: string; status: string; priority: string | null; reason: string }) =>
      [r.record_id, r.status, r.priority, /(Classified [a-z_]+|Not classified)/.exec(r.reason)?.[1]]);
    expect(view).toEqual([
      ['pk', 'assessed', 'medium', 'Classified vulnerable'],
      ['sym', 'assessed', 'low', 'Classified post_quantum'],
      ['pqc', 'assessed', 'low', 'Classified post_quantum'],
      ['hyb', 'assessed', 'low', 'Classified transitional'],
      ['aes', 'insufficient_data', null, 'Not classified'],
      ['unk', 'not_assessed', null, 'Not classified'],
    ]);
    expect(res.body.results[1].reason).toMatch(/not a post-quantum \(PQC\) algorithm/);
    expect(res.body.results[2].reason).toMatch(/a standardised post-quantum algorithm/);
  });
});

describe('assessment rule integration', () => {
  it('calls the rule once per record, in order, with assurance passed through unchanged', async () => {
    const spy = vi.fn<RecordAssessor>(assessRecord);
    const { app } = testApp({ assessor: spy });
    await post(app, fixture('approved-request.json')).expect(200);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]![0]).toMatchObject({ record_id: 'record-01', evidence_assurance: 'capability' });
    expect(spy.mock.calls[1]![0]).toMatchObject({ record_id: 'record-02', evidence_assurance: 'used', key_size_bits: 2048 });
  });

  it('legacy request without evidence_assurance: accepted, assurance stays unknown (absent)', async () => {
    const spy = vi.fn<RecordAssessor>(assessRecord);
    const { app } = testApp({ assessor: spy });
    const res = await post(app, fixture('legacy-request.json'));
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(1);
    const passed = spy.mock.calls[0]![0] as AssessmentRecord;
    expect('evidence_assurance' in passed).toBe(false);
    expect(passed).toEqual({ record_id: 'legacy-01', component_id: 'component-02', algorithm: 'ECDSA', curve: 'P-256' });
  });

  it('a replacement rule changes output without endpoint changes', async () => {
    const custom: RecordAssessor = (r) => ({
      record_id: r.record_id, component_id: r.component_id, status: 'assessed',
      priority: r.evidence_assurance === 'used' ? 'high' : 'low', reason: 'test rule', recommended_action: 'migrate',
    });
    const { app } = testApp({ assessor: custom });
    const res = await post(app, fixture('approved-request.json'));
    expect(res.body.results.map((r: { priority: string }) => r.priority)).toEqual(['low', 'high']);
  });

  it('rule returning a mismatched id or invalid shape yields a safe 500', async () => {
    const bad: RecordAssessor = (r) => ({ ...assessRecord(r) as object, record_id: 'other' }) as never;
    const { app, logger } = testApp({ assessor: bad });
    const res = await post(app, fixture('approved-request.json'));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('assessment_failed');
    expect(logger.lines.some((l) => l.includes('assessment_rule_failed'))).toBe(true);
  });

  it('rule that throws yields a safe 500 without leaking the error message', async () => {
    const { app } = testApp({ assessor: () => { throw new Error('internal detail xyz'); } });
    const res = await post(app, fixture('approved-request.json'));
    expect(res.status).toBe(500);
    expect(res.text).not.toContain('internal detail xyz');
  });
});

describe('strict validation', () => {
  const invalid: [string, unknown][] = [
    ['empty records', { records: [] }],
    ['missing records', {}],
    ['records not array', { records: {} }],
    ['top-level array', [rec()]],
    ['unknown root field', { records: [rec()], extra: 1 }],
    ['missing record_id', { records: [{ component_id: 'c1', algorithm: 'RSA' }] }],
    ['blank component_id', { records: [rec({ component_id: '   ' })] }],
    ['blank algorithm', { records: [rec({ algorithm: '' })] }],
    ['key size 0', { records: [rec({ key_size_bits: 0 })] }],
    ['key size negative', { records: [rec({ key_size_bits: -2048 })] }],
    ['key size fraction', { records: [rec({ key_size_bits: 2048.5 })] }],
    ['key size string', { records: [rec({ key_size_bits: '2048' })] }],
    ['key size boolean', { records: [rec({ key_size_bits: true })] }],
    ['bad assurance', { records: [rec({ evidence_assurance: 'maybe' })] }],
    ['scanner risk score', { records: [rec({ risk_score: 9.8 })] }],
    ['record_id not string', { records: [rec({ record_id: 1 })] }],
  ];
  it.each(invalid)('rejects %s', async (_name, body) => {
    const res = await post(testApp().app, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_failed');
    expect(res.body.error.issues.length).toBeGreaterThan(0);
    expect(res.body.error.request_id).toBe(res.headers['x-request-id']);
  });

  it('rejects duplicate record_id but allows duplicate component_id', async () => {
    const dup = await post(testApp().app, { records: [rec(), rec()] });
    expect(dup.status).toBe(400);
    expect(dup.body.error.issues).toContainEqual({ path: 'records.1.record_id', reason: 'duplicate record_id' });
    const ok = await post(testApp().app, { records: [rec(), rec({ record_id: 'r2' })] });
    expect(ok.status).toBe(200);
  });

  it('enforces the record-count bound', async () => {
    const many = (n: number) => ({ records: Array.from({ length: n }, (_, i) => rec({ record_id: `r${i}` })) });
    expect((await post(testApp().app, many(1000))).status).toBe(200);
    const over = await post(testApp().app, many(1001));
    expect(over.status).toBe(400);
  });
});

describe('privacy: confidential values are rejected and never echoed or logged', () => {
  const cases: [string, unknown][] = [
    ['extra field (fixture)', fixture('reject-sensitive-extra-field.json')],
    ['path in algorithm', { records: [rec({ algorithm: SECRET })] }],
    ['path in component_id', { records: [rec({ component_id: SECRET })] }],
    ['path as unknown key', { records: [{ ...rec(), [SECRET]: 'x' }] }],
    ['code snippet in purpose', { records: [rec({ purpose: 'KeyPairGenerator.getInstance("RSA");' })] }],
  ];
  it.each(cases)('%s', async (_name, body) => {
    const { app, logger } = testApp();
    const writes: string[] = [];
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((c) => { writes.push(String(c)); return true; });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((c) => { writes.push(String(c)); return true; });
    const res = await post(app, body);
    out.mockRestore(); err.mockRestore();
    expect(res.status).toBe(400);
    for (const text of [res.text, JSON.stringify(res.headers), ...logger.lines, ...writes]) {
      expect(text).not.toContain('CONFIDENTIAL');
      expect(text).not.toContain('getInstance');
    }
  });
});

describe('transport', () => {
  it('rejects raw CycloneDX CBOM', async () => {
    const res = await post(testApp().app, fixture('reject-raw-cbom.json'));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('raw_cbom_not_accepted');
  });

  it('rejects multipart uploads', async () => {
    const res = await request(testApp().app).post('/api/v1/assess')
      .attach('file', Buffer.from('{"bomFormat":"CycloneDX"}'), 'bom.json');
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('unsupported_media_type');
  });

  it('rejects text/plain and missing content type', async () => {
    const app = testApp().app;
    expect((await request(app).post('/api/v1/assess').set('Content-Type', 'text/plain').send('{}')).status).toBe(415);
    expect((await request(app).post('/api/v1/assess')).status).toBe(415);
  });

  it('malformed JSON: safe 400, input not echoed or logged', async () => {
    const { app, logger } = testApp();
    const res = await request(app).post('/api/v1/assess').set('Content-Type', 'application/json')
      .send('{"records": [CONFIDENTIAL-SNIPPET');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_json');
    expect(res.text + logger.lines.join('')).not.toContain('CONFIDENTIAL');
  });

  it('payload over the configured limit: 413', async () => {
    const { app } = testApp({ config: { bodyLimit: '1kb' } });
    const res = await post(app, { records: [rec({ purpose: 'a'.repeat(2048) })] });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('payload_too_large');
  });

  it('logs request metadata only', async () => {
    const { app, logger } = testApp();
    await post(app, fixture('approved-request.json'));
    expect(logger.lines).toHaveLength(1);
    const line = JSON.parse(logger.lines[0]!);
    expect(line.path).toBe('/api/v1/assess');
    expect(Object.keys(line).sort()).toEqual(['duration_ms', 'level', 'method', 'msg', 'path', 'request_id', 'status']);
  });
});

/* ------------------------------------------------------------------ assignment-completion checks (additive) */

describe('default assessor wiring and result validation', () => {
  it('the default app returns exactly assessRecord(record) = toAssessmentResult(assessCryptography(record)) for each record', async () => {
    const { toAssessmentResult } = await import('../src/rules/assessRecord.js');
    const { assessCryptography } = await import('../src/rules/crypto/engine.js');
    const body = fixture('approved-request.json') as { records: AssessmentRecord[] };
    for (const route of ROUTES) {
      const res = await post(testApp().app, body, route);
      expect(res.status).toBe(200);
      expect(res.body.results).toEqual(body.records.map((r) => assessRecord(r)));
      expect(res.body.results).toEqual(body.records.map((r) => toAssessmentResult(assessCryptography(r))));
    }
  });

  it.each([
    ['mismatched component_id', (r: AssessmentRecord) => ({ ...(assessRecord(r) as object), component_id: 'other' })],
    ['unknown status', (r: AssessmentRecord) => ({ ...(assessRecord(r) as object), status: 'safe' })],
    ['unknown priority', (r: AssessmentRecord) => ({ ...(assessRecord(r) as object), priority: 'urgent' })],
    ['reason over 500 characters', (r: AssessmentRecord) => ({ ...(assessRecord(r) as object), reason: 'x'.repeat(501) })],
    ['extra field (e.g. a score)', (r: AssessmentRecord) => ({ ...(assessRecord(r) as object), risk_score: 9.8 })],
    ['missing reason', (r: AssessmentRecord) => { const { reason: _omit, ...rest } = assessRecord(r) as { reason: string }; return rest; }],
  ] as const)('an invalid rule result (%s) is never returned: safe 500', async (_name, make) => {
    const { app } = testApp({ assessor: make as never });
    const res = await post(app, fixture('approved-request.json'));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('assessment_failed');
    expect(res.body).not.toHaveProperty('results');
  });

  it('the /assess alias rejects and does not log confidential values either', async () => {
    const { app, logger } = testApp();
    const res = await post(app, { records: [rec({ algorithm: SECRET })] }, '/assess');
    expect(res.status).toBe(400);
    for (const text of [res.text, ...logger.lines]) expect(text).not.toContain('CONFIDENTIAL');
    const ok = await post(app, fixture('approved-request.json'), '/assess');
    expect(ok.status).toBe(200);
    const line = JSON.parse(logger.lines.at(-1)!);
    expect(Object.keys(line).sort()).toEqual(['duration_ms', 'level', 'method', 'msg', 'path', 'request_id', 'status']);
    expect(line.path).toBe('/assess');
  });
});
