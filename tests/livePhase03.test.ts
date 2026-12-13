/** Phase 03 frontend pure module (frontend/src/api/livePhase03.ts): guards against real API output, exports, money inputs. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as p3 from '../frontend/src/api/livePhase03.js';
import { LiveAnalyticsShapeError } from '../frontend/src/api/liveIntelligence.js';
import { openDatabase } from '../src/db/database.js';
import { seedDemo } from '../scripts/seed-demo.js';
import { evidence, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;

describe('livePhase03 guards accept real backend responses', () => {
  let c: Ctx;
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'qshield-p3fe-'));
    const dbPath = join(dir, 'dev.db');
    await seedDemo({ dbPath, tenant: 't-a', org: 'org-a' });
    c = v1App({ db: openDatabase(dbPath) });
  }, 60_000);
  afterAll(() => { c.db.close(); rmSync(dir, { recursive: true, force: true }); });

  it('passport issue, list, verify, tamper and trust store', async () => {
    const A = c.as(c.tokens.issuerA);
    const rec = p3.parsePassportRecord((await A.post('/api/v1/passports', { supplier_id: 'sup-helix', product_version_id: 'prd-ledger-02' })).body);
    expect(rec.meta.status).toBe('active');
    expect(rec.data.assessment?.summary).toMatchObject({ assets: 1, assessed: 1, vulnerable: 1 }); // the fields the passport page renders
    const renamed = JSON.parse(JSON.stringify(rec));
    delete renamed.data.assessment.summary.assets;
    expect(() => p3.parsePassportRecord(renamed)).toThrow(LiveAnalyticsShapeError);
    expect(p3.parsePassportRecords((await A.get('/api/v1/passports')).body)).toHaveLength(1);
    expect(p3.parseTrustStore((await A.get('/api/v1/passports/trust-store')).body).signing.available).toBe(true);
    const ok = p3.parseVerification((await A.post('/api/v1/passports/verify', { passport: rec.data })).body);
    expect(ok).toMatchObject({ status: 'valid', valid: true });
    const tampered = p3.tamperedCopy(rec.data);
    expect(tampered).not.toEqual(rec.data);
    expect(rec.data.claims.crypto[0]!.algorithm).not.toBe(tampered.claims.crypto[0]!.algorithm); // original untouched
    const bad = p3.parseVerification((await A.post('/api/v1/passports/verify', { passport: tampered })).body);
    expect(bad).toMatchObject({ status: 'invalid_signature', valid: false });
    expect(p3.VERIFICATION_LABEL[bad.status]).toBe('Invalid signature');
    expect(p3.passportFromFile(JSON.stringify(rec))).toEqual(rec.data);
    expect(p3.passportFromFile(JSON.stringify(rec.data))).toEqual(rec.data);
    expect(p3.passportFromFile('{"bomFormat":"CycloneDX"}')).toBeNull();
    expect(p3.passportFromFile('not json')).toBeNull();
  });

  it('trust network, actions, alerts, runs and report', async () => {
    const A = c.as(c.tokens.issuerA);
    const S = c.as(c.tokens.supplierS);
    await S.post('/api/v1/suppliers', supplier('self'));
    await S.post('/api/v1/evidence', evidence('ev-s', ['supplier', 'self'], { kind: 'document' }));
    const own = p3.parseOwnEvidence((await S.get('/api/v1/evidence?limit=100')).body); // the supplier's choice list in the share form
    expect(own.map((e) => [e.id, e.kind])).toEqual([['ev-s', 'document']]);
    const created = p3.parseInvitationCreated((await A.post('/api/v1/trust/invitations', { supplier_id: 'sup-nimbus' })).body);
    const inv = p3.parseInvitation((await S.post('/api/v1/trust/invitations/accept', { code: created.invitation_code })).body);
    expect(p3.parseInvitations((await A.get('/api/v1/trust/invitations')).body)[0]!.status).toBe('accepted');
    const req = p3.parseRequest((await A.post('/api/v1/trust/evidence-requests', { invitation_id: inv.id, requested_kinds: ['document'], purpose: 'due_diligence' })).body);
    expect(p3.parseRequests((await S.get('/api/v1/trust/inbox/evidence-requests')).body)).toHaveLength(1);
    const preview = p3.parsePackage((await S.post(`/api/v1/trust/inbox/evidence-requests/${req.id}/preview`, { evidence_ids: ['ev-s'], expires_in_days: 7 })).body);
    expect(preview.grant_id).toBeNull();
    const grant = p3.parseGrantView((await S.post(`/api/v1/trust/inbox/evidence-requests/${req.id}/approve`, { evidence_ids: ['ev-s'], expires_in_days: 7 })).body);
    expect(p3.parseGrantViews((await A.get('/api/v1/trust/grants/received')).body)[0]!.data.id).toBe(grant.data.id);
    expect(p3.parsePackage((await A.get(`/api/v1/trust/grants/${grant.data.id}/evidence`)).body).evidence).toEqual(preview.evidence);
    expect(p3.parseHistory((await A.get(`/api/v1/trust/history?entity=evidence_request&id=${req.id}`)).body).map((h) => h.to_status)).toEqual(['open', 'fulfilled']);

    const actions = p3.parseActions((await A.get('/api/v1/actions')).body);
    expect(actions.actions.length).toBeGreaterThan(0);
    const csv = p3.actionsCsv(actions);
    expect(csv.split('\r\n')[0]).toBe('priority,category,title,reason,related,rule,source_endpoint');
    expect(csv.split('\r\n').length).toBe(actions.actions.length + 2);
    expect(p3.parseAlerts((await A.get('/api/v1/alerts')).body).advisory_feed.connected).toBe(false);
    expect(p3.parseRuns((await A.get('/api/v1/reassessment/runs')).body).length).toBeGreaterThan(0);
    expect(p3.parseRun((await A.post('/api/v1/reassessment/run', {})).body).trigger.type).toBe('manual');

    const report = p3.parseReport((await A.get('/api/v1/reports/migration-decision')).body);
    const lines = p3.reportCsv(report).trim().split('\r\n');
    expect(lines[0]).toBe('section,name,status,week_or_score,date,cost_minor,currency,detail');
    expect(lines).toContain('alternative,Upgrade: Helix priority PQC upgrade package,feasible,11,2027-03-22,280000000,INR,1');
    expect(lines.some((l) => l.startsWith('alternative,Delay') && l.includes(',deadline_exceeded,15,2027-04-19,200000000,INR,'))).toBe(true);
    expect(lines.some((l) => l.startsWith('alternative,Replace') && l.includes(',over_budget,10,2027-03-15,340000000,INR,'))).toBe(true);
    expect(lines.filter((l) => l.startsWith('supplier,'))).toHaveLength(5);
    expect(lines.filter((l) => l.startsWith('alternative,'))).toHaveLength(3);
  });

  it('discovery adapters, authorizations and jobs', async () => {
    const D = c.as(c.tokens.discoveryA);
    expect(p3.parseAdapters((await D.get('/api/v1/discovery/adapters')).body).map((a) => a.status)).toEqual(['available', 'not_connected', 'not_connected']);
    const auth = p3.parseAuthorization((await D.post('/api/v1/discovery/authorizations', { id: 'auth-fe', supplier_ids: ['sup-nimbus'], sources: ['cyclonedx_cbom_1_6'], expires_in_days: 5, attestation: true })).body);
    expect(auth.network_scanning).toBe(false);
    expect(p3.parseAuthorizations((await D.get('/api/v1/discovery/authorizations')).body)).toHaveLength(1);
    expect(p3.parseJobs((await D.get('/api/v1/discovery/jobs')).body)).toEqual([]);
  });
});

describe('livePhase03 guards fail closed', () => {
  it('rejects unexpected shapes instead of rendering a guess', () => {
    const bad: unknown[] = [undefined, null, {}, { data: null }, { data: 'x' }, { data: [{}] }];
    for (const b of bad) {
      expect(() => p3.parsePassportRecords(b)).toThrow(LiveAnalyticsShapeError);
      expect(() => p3.parseInvitations(b)).toThrow(LiveAnalyticsShapeError);
      expect(() => p3.parseRuns(b)).toThrow(LiveAnalyticsShapeError);
    }
    expect(() => p3.parseVerification({ data: { mode: 'real', status: 'probably_fine', valid: true, signature: {}, issuer: {}, revocation: {}, checks: [], explanation: [], statement: '' } })).toThrow(LiveAnalyticsShapeError);
    expect(() => p3.parseAlerts({ data: { mode: 'real', advisory_feed: { connected: true, statement: '' }, alerts: [] } })).toThrow(LiveAnalyticsShapeError); // a "connected" feed is never accepted
    expect(() => p3.parseAuthorization({ data: { id: 'a', supplier_ids: [], status: 'active', network_scanning: true } })).toThrow(LiveAnalyticsShapeError);
    expect(() => p3.parseInvitationCreated({ data: { id: 'i', supplier_id: 's', status: 'pending', expires_at: 'x' }, invitation_code: 'qsk_secret', notice: '' })).toThrow(LiveAnalyticsShapeError);
    expect(() => p3.parseReport({ data: { mode: 'mock' } })).toThrow(LiveAnalyticsShapeError);
  });
});

describe('livePhase03 exports and inputs', () => {
  it('writes CSV safely (quoting and spreadsheet formula injection)', () => {
    const csv = p3.toCsv(['a', 'b'], [['=HYPERLINK("x")', 'plain'], ['+1', '-2'], ['@sum', 'x,y'], ['line\nbreak', null], [3, true]]);
    expect(csv).toBe('a,b\r\n"\'=HYPERLINK(""x"")",plain\r\n\'+1,\'-2\r\n\'@sum,"x,y"\r\n"line\nbreak",\r\n3,true\r\n');
    expect(p3.exportFileName('passport', 'pp/../x y', 'json')).toBe('qshield-passport-pp____x_y.json');
  });

  it('converts plan money inputs exactly to integer minor units', () => {
    expect(p3.inputToMinor('28', 'INR')).toBe(280_000_000);
    expect(p3.inputToMinor('2.5', 'INR')).toBe(25_000_000);
    expect(p3.inputToMinor('0.01', 'INR')).toBe(100_000);
    expect(p3.inputToMinor('19.99', 'USD')).toBe(1999);
    for (const bad of ['', '-1', '1.234', '1e3', '0x10', ' 1 2', 'abc', '1,5']) expect(p3.inputToMinor(bad, 'INR')).toBeNull();
    expect(p3.minorToInput(280_000_000, 'INR')).toBe('28');
    expect(p3.minorToInput(25_000_000, 'INR')).toBe('2.5');
    expect(p3.minorToInput(100_000, 'INR')).toBe('0.01');
    expect(p3.minorToInput(123, 'INR')).toBeNull(); // not representable in hundredths of a lakh: not editable, never rounded
    expect(p3.minorToInput(1999, 'USD')).toBe('19.99');
    expect(p3.signedInputToMinor('-6', 'INR')).toBe(-60_000_000);
    expect(p3.signedMinorToInput(-60_000_000, 'INR')).toBe('-6');
    for (const v of [0, 100_000, 10_000_000, 340_000_000, 999_900_000]) expect(p3.inputToMinor(p3.minorToInput(v, 'INR')!, 'INR')).toBe(v);
    expect(p3.daysInput('30', 1, 90)).toBe(30);
    for (const bad of ['0', '91', '1.5', '-3', '', 'x']) expect(p3.daysInput(bad, 1, 90)).toBeNull();
  });
});
