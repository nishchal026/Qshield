import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { addDays } from '../frontend/src/api/liveMapping.js';
import { SCENARIO_START, SCENARIO_WEEKS, SEED_ORGANIZATION, SEED_STEPS, SUPPLIER_STEPS, SUPPLIER_WORKSPACE, seedDemo } from '../scripts/seed-demo.js';

/** File-database integration tests make dozens of real HTTP round-trips; allow for a loaded machine (no assertion change). */
const SLOW = 30_000;

const dirs: string[] = [];
const tempDb = () => { const d = mkdtempSync(join(tmpdir(), 'qshield-seed-')); dirs.push(d); return join(d, 'dev.db'); };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('seed:demo (fictional Foray National Bank)', () => {
  it('uses the documented 12-week deadline and INR 30 lakh budget', () => {
    expect(addDays(SCENARIO_START, SCENARIO_WEEKS * 7)).toBe(SEED_ORGANIZATION.migration_deadline);
    expect(SEED_ORGANIZATION.migration_budget).toEqual({ amount_minor: 3_000_000 * 100, currency: 'INR' });
    const suppliers = SEED_STEPS.filter((s) => s.path === '/api/v1/suppliers');
    expect(suppliers.every((s) => String(s.body.alias).endsWith('(fictional)'))).toBe(true);
  });

  it('seeds an isolated database and is repeatable without duplicates or revision churn', async () => {
    const dbPath = tempDb();
    const first = await seedDemo({ dbPath, tenant: 't-foray', org: 'org-foray' });
    expect(first.created).toHaveLength(SEED_STEPS.length);
    expect(first.existing).toEqual([]);
    expect(first).toMatchObject({ organization: 'updated', revision: 2 });
    expect(first.supplier).toBeUndefined();

    const second = await seedDemo({ dbPath, tenant: 't-foray', org: 'org-foray' });
    expect(second.created).toEqual([]);
    expect(second.existing).toHaveLength(SEED_STEPS.length);
    expect(second).toMatchObject({ organization: 'unchanged', revision: 2 });

    const db = openDatabase(dbPath);
    try {
      const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ? AND org_id = ?`).get('t-foray', 'org-foray') as { n: number }).n;
      expect(count('suppliers')).toBe(5);
      expect(count('dependency_edges')).toBe(8);
      const org = db.prepare('SELECT doc, revision, migration_budget_minor, migration_budget_currency, migration_deadline FROM organizations WHERE tenant_id = ? AND id = ?').get('t-foray', 'org-foray') as Record<string, unknown>;
      expect(org).toMatchObject({ revision: 2, migration_budget_minor: 300_000_000, migration_budget_currency: 'INR', migration_deadline: '2027-03-29' });
      // Nothing secret is persisted: no token or key material in any stored document.
      const all = db.prepare("SELECT group_concat(doc, '') AS d FROM (SELECT doc FROM suppliers UNION ALL SELECT doc FROM organizations UNION ALL SELECT doc FROM evidence)").get() as { d: string };
      expect(all.d).not.toMatch(/qsk_|sha256/);
    } finally { db.close(); }
  }, SLOW);

  it('keeps other scopes untouched', async () => {
    const dbPath = tempDb();
    await seedDemo({ dbPath, tenant: 't-foray', org: 'org-foray' });
    await seedDemo({ dbPath, tenant: 't-other', org: 'org-other' });
    const db = openDatabase(dbPath);
    try {
      const rows = db.prepare('SELECT tenant_id, COUNT(*) AS n FROM suppliers GROUP BY tenant_id ORDER BY tenant_id').all();
      expect(rows).toEqual([{ tenant_id: 't-foray', n: 5 }, { tenant_id: 't-other', n: 5 }]);
    } finally { db.close(); }
  }, SLOW);

  it('optionally seeds a separate fictional supplier workspace with a real, repeatable trust relationship', async () => {
    const dbPath = tempDb();
    const first = await seedDemo({ dbPath, tenant: 't-foray', org: 'org-foray', withSupplier: true });
    expect(first.supplier).toMatchObject({ tenant_id: SUPPLIER_WORKSPACE.tenant, relationship: 'created', evidence_request: 'created' });
    expect(first.supplier!.created).toHaveLength(SUPPLIER_STEPS.length);
    const second = await seedDemo({ dbPath, tenant: 't-foray', org: 'org-foray', withSupplier: true });
    expect(second.supplier).toMatchObject({ relationship: 'existing', evidence_request: 'existing', created: [] });
    const db = openDatabase(dbPath);
    try {
      const inv = db.prepare('SELECT status, counterpart_tenant_id, counterpart_org_id, doc FROM supplier_invitations WHERE tenant_id = ?').all('t-foray') as Record<string, string>[];
      expect(inv).toHaveLength(1);
      expect(inv[0]).toMatchObject({ status: 'accepted', counterpart_tenant_id: SUPPLIER_WORKSPACE.tenant, counterpart_org_id: SUPPLIER_WORKSPACE.org });
      expect((db.prepare('SELECT status FROM evidence_requests WHERE tenant_id = ?').all('t-foray') as { status: string }[]).map((r) => r.status)).toEqual(['open']);
      expect((db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE tenant_id = ?').get(SUPPLIER_WORKSPACE.tenant) as { n: number }).n).toBe(3);
      expect((db.prepare('SELECT COUNT(*) AS n FROM evidence_grants').get() as { n: number }).n).toBe(0); // approval is the supplier's decision
      const all = db.prepare("SELECT group_concat(doc, '') AS d FROM (SELECT doc FROM supplier_invitations UNION ALL SELECT doc FROM evidence_requests)").get() as { d: string };
      expect(all.d).not.toMatch(/qsi_|qsk_/); // invitation codes are never stored (only their hash, in its own column)
    } finally { db.close(); }
  }, SLOW);

  it('refuses to run with NODE_ENV=production', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seedDemo({ dbPath: tempDb(), tenant: 't-foray', org: 'org-foray' })).rejects.toThrow(/refuses NODE_ENV=production/);
    } finally { process.env.NODE_ENV = prev; }
  });
});
