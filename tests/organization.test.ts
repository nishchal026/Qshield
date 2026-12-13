import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrganizationSchema } from '../src/contracts/index.js';
import { migrate, openDatabase, type Db } from '../src/db/database.js';
import { SqliteGraphRepository } from '../src/repositories/sqliteGraphRepository.js';
import { testApp } from './helpers.js';
import { supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;

const ORG = '/api/v1/organization';
const INR_30_LAKH = { amount_minor: 300_000_000, currency: 'INR' }; // INR 30,00,000.00 in paise

const dirs: string[] = [];
const tempDb = () => {
  const dir = mkdtempSync(join(tmpdir(), 'qshield-org-'));
  dirs.push(dir);
  return join(dir, 'org.db');
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const orgRow = (db: Db, tenant = 't-a', org = 'org-a') => db.prepare(`SELECT doc, revision, migration_budget_minor AS minor,
  migration_budget_currency AS currency, migration_deadline AS deadline FROM organizations WHERE tenant_id = ? AND org_id = ? AND id = ?`)
  .get(tenant, org, org) as { doc: string; revision: number; minor: number | null; currency: string | null; deadline: string | null } | undefined;

describe('GET /api/v1/organization', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('rejects unauthenticated, invalid and expired credentials', async () => {
    expect((await request(c.app).get(ORG)).status).toBe(401);
    expect((await request(c.app).get(ORG).set('Authorization', 'Bearer qsk_nope')).status).toBe(401);
    expect((await c.as(c.tokens.expired).get(ORG)).status).toBe(401);
    expect((await request(c.app).patch(ORG).send({ sector: 'Banking' })).status).toBe(401);
  });

  it('requires graph:read', async () => {
    const r = await c.as(c.tokens.none).get(ORG);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('forbidden');
  });

  it('reports an unprovisioned organization as 404 without creating it', async () => {
    const r = await c.A.get(ORG);
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('organization_not_provisioned');
    expect(orgRow(c.db)).toBeUndefined();
  });

  it('returns the implicitly provisioned organization without fabricated constraints', async () => {
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    const r = await c.A.get(ORG);
    expect(r.status).toBe(200);
    expect(r.body.meta).toEqual({ revision: 1 });
    expect(r.body.data).toMatchObject({ id: 'org-a', tenant_id: 't-a', alias: 'org-a' });
    expect(r.body.data).not.toHaveProperty('migration_budget');
    expect(r.body.data).not.toHaveProperty('migration_deadline');
    expect(OrganizationSchema.safeParse(r.body.data).success).toBe(true);
    // Read-only principals can read it too.
    expect((await c.as(c.tokens.readonly).get(ORG)).status).toBe(200);
  });
});

describe('PATCH /api/v1/organization', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });
  const admin = (ctx: Ctx) => ctx.as(ctx.tokens.adminA);

  it('requires org:admin (graph:write alone is not enough)', async () => {
    for (const token of [c.tokens.a, c.tokens.readonly, c.tokens.none, c.tokens.graphOnly]) {
      const r = await c.as(token).patch(ORG, { migration_deadline: '2027-03-29' });
      expect(r.status).toBe(403);
      expect(r.body.error.message).toContain('org:admin');
    }
    expect(orgRow(c.db)).toBeUndefined();
  });

  it('applies a full update, persists it and bumps the revision', async () => {
    const r = await admin(c).patch(ORG, {
      alias: 'Foray', display_name: 'Foray National Bank (fictional)', sector: 'Banking',
      migration_budget: INR_30_LAKH, migration_deadline: '2027-03-29',
    });
    expect(r.status).toBe(200);
    expect(r.body.meta).toEqual({ revision: 2 });
    expect(r.body.data).toMatchObject({
      id: 'org-a', tenant_id: 't-a', alias: 'Foray', display_name: 'Foray National Bank (fictional)', sector: 'Banking',
      migration_budget: INR_30_LAKH, migration_deadline: '2027-03-29',
    });
    expect(r.body.data.created_at).toMatch(/Z$/);
    expect(r.body.data.updated_at).toMatch(/Z$/);
    expect((await c.A.get(ORG)).body).toEqual(r.body);
    // Mirror columns agree with the document.
    expect(orgRow(c.db)).toMatchObject({ revision: 2, minor: 300_000_000, currency: 'INR', deadline: '2027-03-29' });
  });

  it('partial updates preserve unspecified fields; null clears a constraint back to "not configured"', async () => {
    await admin(c).patch(ORG, { sector: 'Banking', migration_budget: INR_30_LAKH, migration_deadline: '2027-03-29' });
    const p = await admin(c).patch(ORG, { migration_deadline: '2027-06-30' });
    expect(p.body.data).toMatchObject({ sector: 'Banking', migration_budget: INR_30_LAKH, migration_deadline: '2027-06-30' });
    const cleared = await admin(c).patch(ORG, { migration_budget: null, sector: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).not.toHaveProperty('migration_budget');
    expect(cleared.body.data).not.toHaveProperty('sector');
    expect(cleared.body.data.migration_deadline).toBe('2027-06-30');
    expect(orgRow(c.db)).toMatchObject({ minor: null, currency: null });
  });

  it('keeps a zero budget distinct from a missing one', async () => {
    const r = await admin(c).patch(ORG, { migration_budget: { amount_minor: 0, currency: 'USD' } });
    expect(r.status).toBe(200);
    expect(r.body.data.migration_budget).toEqual({ amount_minor: 0, currency: 'USD' });
    expect(orgRow(c.db)).toMatchObject({ minor: 0, currency: 'USD' });
  });

  it('accepts the largest safe integer amount', async () => {
    const r = await admin(c).patch(ORG, { migration_budget: { amount_minor: Number.MAX_SAFE_INTEGER, currency: 'EUR' } });
    expect(r.status).toBe(200);
    expect(r.body.data.migration_budget.amount_minor).toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each([
    ['negative budget', { migration_budget: { amount_minor: -1, currency: 'INR' } }, 'migration_budget.amount_minor'],
    ['fractional minor units', { migration_budget: { amount_minor: 10.5, currency: 'INR' } }, 'migration_budget.amount_minor'],
    ['string amount', { migration_budget: { amount_minor: '300000000', currency: 'INR' } }, 'migration_budget.amount_minor'],
    ['amount without currency', { migration_budget: { amount_minor: 100 } }, 'migration_budget.currency'],
    ['unsupported currency', { migration_budget: { amount_minor: 100, currency: 'XYZ' } }, 'migration_budget.currency'],
    ['lower-case currency', { migration_budget: { amount_minor: 100, currency: 'inr' } }, 'migration_budget.currency'],
    ['major-unit field name', { migration_budget: { amount: 100, currency: 'INR' } }, 'migration_budget'],
    ['impossible date', { migration_deadline: '2026-02-30' }, 'migration_deadline'],
    ['non-leap 29 Feb', { migration_deadline: '2027-02-29' }, 'migration_deadline'],
    ['month 13', { migration_deadline: '2027-13-01' }, 'migration_deadline'],
    ['unpadded date', { migration_deadline: '2027-3-29' }, 'migration_deadline'],
    ['date-time instead of date', { migration_deadline: '2027-03-29T00:00:00Z' }, 'migration_deadline'],
    ['ambiguous local format', { migration_deadline: '29/03/2027' }, 'migration_deadline'],
    ['before the planning window', { migration_deadline: '1999-12-31' }, 'migration_deadline'],
    ['blank label', { display_name: '   ' }, 'display_name'],
    ['empty body', {}, '(root)'],
    ['only expected_revision', { expected_revision: 1 }, '(root)'],
  ])('rejects %s with 400 and changes nothing', async (_name, body, path) => {
    await admin(c).patch(ORG, { migration_deadline: '2027-03-29' });
    const before = orgRow(c.db);
    const r = await admin(c).patch(ORG, body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('validation_failed');
    expect(r.body.error.issues.map((i: { path: string }) => i.path)).toContain(path);
    expect(orgRow(c.db)).toEqual(before);
  });

  it('rejects an unsafe integer budget sent as raw JSON', async () => {
    const r = await request(c.app).patch(ORG).set('Authorization', `Bearer ${c.tokens.adminA}`)
      .set('Content-Type', 'application/json')
      .send('{"migration_budget":{"amount_minor":9007199254740993,"currency":"INR"}}');
    expect(r.status).toBe(400);
    expect(r.body.error.issues[0].path).toBe('migration_budget.amount_minor');
  });

  it.each([
    ['id', { id: 'org-b' }], ['tenant_id', { tenant_id: 't-b' }], ['org_id', { org_id: 'org-b' }],
    ['created_at', { created_at: '2020-01-01T00:00:00Z' }], ['updated_at', { updated_at: '2020-01-01T00:00:00Z' }],
    ['revision', { revision: 99 }],
  ])('treats %s as immutable (400, nothing changed, key not echoed)', async (key, extra) => {
    await admin(c).patch(ORG, { sector: 'Banking' });
    const before = orgRow(c.db);
    const r = await admin(c).patch(ORG, { sector: 'Energy', ...extra });
    expect(r.status).toBe(400);
    expect(r.body.error.issues[0].reason).toMatch(/unknown field/);
    expect(JSON.stringify(r.body)).not.toContain(`"${key}"`);
    expect(orgRow(c.db)).toEqual(before);
    expect((await c.A.get(ORG)).body.data).toMatchObject({ id: 'org-a', tenant_id: 't-a', sector: 'Banking' });
  });

  it('detects concurrent edits with expected_revision', async () => {
    const first = await admin(c).patch(ORG, { sector: 'Banking' });
    const rev = first.body.meta.revision;
    expect((await admin(c).patch(ORG, { sector: 'Energy', expected_revision: rev })).status).toBe(200);
    const stale = await admin(c).patch(ORG, { sector: 'Health', expected_revision: rev });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('version_conflict');
    expect((await c.A.get(ORG)).body.data.sector).toBe('Energy');
  });

  it('rejects non-JSON bodies and sensitive content without echoing it', async () => {
    const text = await request(c.app).patch(ORG).set('Authorization', `Bearer ${c.tokens.adminA}`)
      .set('Content-Type', 'text/plain').send('sector=Banking');
    expect(text.status).toBe(415);
    const secret = await admin(c).patch(ORG, { display_name: 'password=hunter2-secret' });
    expect(secret.status).toBe(400);
    expect(secret.body.error.code).toBe('sensitive_content_rejected');
    expect(JSON.stringify(secret.body)).not.toContain('hunter2');
    expect(c.logger.lines.join('\n')).not.toContain('hunter2');
  });

  it('isolates tenants: each admin changes only their own organization', async () => {
    await admin(c).patch(ORG, { sector: 'Banking', migration_budget: INR_30_LAKH });
    const b = await c.as(c.tokens.adminB).patch(ORG, { sector: 'Energy', migration_deadline: '2028-01-31' });
    expect(b.status).toBe(200);
    expect(b.body.data).toMatchObject({ id: 'org-b', tenant_id: 't-b', sector: 'Energy' });
    expect(b.body.data).not.toHaveProperty('migration_budget');
    expect((await c.A.get(ORG)).body.data).toMatchObject({ id: 'org-a', sector: 'Banking', migration_budget: INR_30_LAKH });
    expect((await c.A.get(ORG)).body.data).not.toHaveProperty('migration_deadline');
    expect((await c.B.get(ORG)).body.data.id).toBe('org-b');
    // A key bound to org-a can never name another organization: there is no id in the path or body.
    expect((await admin(c).get('/api/v1/organization/org-b')).status).toBe(404);
    expect((await admin(c).get('/api/v1/organizations')).status).toBe(404);
  });

  it('allows PATCH in CORS preflight for configured origins', async () => {
    const { app } = testApp({ config: { corsOrigins: ['http://localhost:5173'] } });
    const r = await request(app).options(ORG).set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'PATCH');
    expect(r.headers['access-control-allow-methods']).toContain('PATCH');
  });
});

describe('organization persistence and migration v3', () => {
  const columns = (db: Db) => (db.prepare('PRAGMA table_info(organizations)').all() as { name: string }[]).map((r) => r.name);

  it('creates the v3 columns on a fresh database and is repeatable', () => {
    const db = openDatabase(':memory:');
    expect(columns(db)).toEqual(expect.arrayContaining(['revision', 'migration_budget_minor', 'migration_budget_currency', 'migration_deadline']));
    migrate(db);
    migrate(db);
    expect((db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[]).map((r) => r.version)).toEqual([1, 2, 3, 4, 5]); // v4 (Phase 02) and v5 (Phase 03) are applied after v3
    db.close();
  });

  it('migrates an existing v2 database without losing or fabricating data, and persists across reopen', async () => {
    const file = tempDb();
    // Build the database exactly as the previous release left it (migrations 1-2 only) and populate it.
    const old = new DatabaseSync(file, { enableForeignKeyConstraints: true });
    migrate(old, 2);
    expect(columns(old)).not.toContain('migration_budget_minor');
    const ctx = { tenant_id: 't-a', org_id: 'org-a', principal_id: 'u', principal_type: 'user' as const, permissions: [] };
    new SqliteGraphRepository(old).createSupplier(ctx, { ...supplier('s-old'), tenant_id: 't-a', org_id: 'org-a' });
    const oldOrgDoc = (old.prepare('SELECT doc FROM organizations').get() as { doc: string }).doc;
    old.close();

    const upgraded = openDatabase(file);
    expect(columns(upgraded)).toContain('migration_budget_minor');
    expect(orgRow(upgraded)).toEqual({ doc: oldOrgDoc, revision: 1, minor: null, currency: null, deadline: null });
    const c = v1App({ db: upgraded });
    expect((await c.A.get('/api/v1/suppliers')).body.data.map((s: { id: string }) => s.id)).toEqual(['s-old']);
    const before = await c.A.get(ORG);
    expect(before.body.data).not.toHaveProperty('migration_budget');
    expect(before.body.data).not.toHaveProperty('migration_deadline');
    const patched = await c.as(c.tokens.adminA).patch(ORG, { migration_budget: INR_30_LAKH, migration_deadline: '2027-03-29' });
    expect(patched.status).toBe(200);
    expect(patched.body.data.created_at).toBe(JSON.parse(oldOrgDoc).created_at);
    upgraded.close();

    const reopened = openDatabase(file);
    const again = v1App({ db: reopened });
    const after = await again.A.get(ORG);
    expect(after.body.data).toMatchObject({ migration_budget: INR_30_LAKH, migration_deadline: '2027-03-29' });
    expect(after.body.meta.revision).toBe(2);
    expect((await again.A.get('/api/v1/suppliers/s-old')).status).toBe(200);
    expect((reopened.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n).toBe(5); // v3, v4 and v5 applied on upgrade
    reopened.close();
  });

  it('enforces budget invariants at the storage layer', async () => {
    const c = v1App();
    await c.as(c.tokens.adminA).patch(ORG, { migration_budget: INR_30_LAKH });
    const where = `WHERE tenant_id = 't-a' AND org_id = 'org-a' AND id = 'org-a'`;
    expect(() => c.db.exec(`UPDATE organizations SET migration_budget_minor = -1 ${where}`)).toThrow(/CHECK/);
    expect(() => c.db.exec(`UPDATE organizations SET migration_budget_minor = 1.5 ${where}`)).toThrow(/CHECK/);
    expect(() => c.db.exec(`UPDATE organizations SET migration_budget_currency = 'XYZ' ${where}`)).toThrow(/CHECK/);
    expect(() => c.db.exec(`UPDATE organizations SET migration_budget_currency = NULL ${where}`)).toThrow(/set together/);
    expect(() => c.db.exec(`UPDATE organizations SET migration_deadline = '29/03/2027' ${where}`)).toThrow(/CHECK/);
    expect(() => c.db.exec(`UPDATE organizations SET revision = 0 ${where}`)).toThrow(/CHECK/);
    expect(orgRow(c.db)).toMatchObject({ minor: 300_000_000, currency: 'INR' });
  });

  it('rolls back the whole update, including implicit provisioning, when the write fails', async () => {
    const c = v1App();
    c.db.exec(`CREATE TRIGGER test_fail_org_update BEFORE UPDATE ON organizations BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    const r = await c.as(c.tokens.adminA).patch(ORG, { migration_budget: INR_30_LAKH });
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe('internal_error');
    expect(JSON.stringify(r.body)).not.toContain('boom');
    expect(orgRow(c.db)).toBeUndefined();
    c.db.exec('DROP TRIGGER test_fail_org_update');
    expect((await c.as(c.tokens.adminA).patch(ORG, { migration_budget: INR_30_LAKH })).status).toBe(200);
    c.db.exec(`CREATE TRIGGER test_fail_org_update BEFORE UPDATE ON organizations BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect((await c.as(c.tokens.adminA).patch(ORG, { migration_deadline: '2027-03-29' })).status).toBe(500);
    expect(orgRow(c.db)).toMatchObject({ revision: 2, deadline: null });
    expect(JSON.parse(orgRow(c.db)!.doc)).not.toHaveProperty('migration_deadline');
  });
});
