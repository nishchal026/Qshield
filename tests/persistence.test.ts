import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DependencyEdgeSchema, EvidenceRecordSchema, type DomainEvent } from '../src/contracts/index.js';
import { SqliteEvidenceLifecycle } from '../src/repositories/sqliteEvidenceLifecycle.js';
import { migrate, openDatabase } from '../src/db/database.js';
import { SqliteGraphRepository } from '../src/repositories/sqliteGraphRepository.js';
import { InMemoryEventBus } from '../src/services/eventBus.js';
import { captureLogger } from './helpers.js';
import { edge, evidence, supplier, v1App } from './v1helpers.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('SQLite persistence', () => {
  it('survives a restart (close + reopen the file)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qshield-test-'));
    dirs.push(dir);
    const file = join(dir, 'nested', 'test.db');
    const first = v1App({ db: openDatabase(file) });
    await first.A.post('/api/v1/suppliers', supplier('s1'));
    await first.A.post('/api/v1/suppliers', supplier('s2'));
    await first.A.post('/api/v1/graph/edges', edge('e1', ['supplier', 's1'], ['supplier', 's2']));
    await first.A.post('/api/v1/evidence', evidence('ev1', ['supplier', 's1']));
    await first.A.post('/api/v1/evidence/ev1/transitions', { to: 'observed', reason: 'scan' });
    first.db.close();

    const db = openDatabase(file);
    migrate(db); // idempotent
    // One row per migration (v1 base schema, v2 cbom_ingestions, v3 organization constraints); re-running applies nothing new.
    expect((db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n).toBe(5); // v4: Phase 02 planning tables; v5: Phase 03 passports, trust, discovery, reassessment
    const second = v1App({ db });
    expect((await second.A.get('/api/v1/suppliers')).body.data.map((s: { id: string }) => s.id)).toEqual(['s1', 's2']);
    expect((await second.A.get('/api/v1/graph/edges')).body.data[0].id).toBe('e1');
    expect((await second.A.get('/api/v1/evidence/ev1')).body.meta.version).toBe(2);
    expect((await second.A.get('/api/v1/evidence/ev1/history')).body.data).toHaveLength(2);
    expect((await second.B.get('/api/v1/suppliers')).body.data).toEqual([]);
    db.close();

    const newer = openDatabase(file);
    newer.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (999, ?)').run(new Date().toISOString());
    newer.close();
    expect(() => openDatabase(file)).toThrow(/newer than this build/);
  });

  it('enforces constraints and scope at the storage layer', async () => {
    const db = openDatabase(':memory:');
    expect(() => db.prepare(`INSERT INTO product_versions (tenant_id, org_id, id, supplier_id, doc, created_at, updated_at)
      VALUES ('t', 'o', 'p', 'missing', '{}', 'x', 'x')`).run()).toThrow(/FOREIGN KEY/);
    expect(() => db.prepare(`INSERT INTO suppliers (tenant_id, org_id, id, doc, created_at, updated_at)
      VALUES ('t', 'o', 's', 'not json', 'x', 'x')`).run()).toThrow(/CHECK/);
    const repo = new SqliteGraphRepository(db);
    const ctx = { tenant_id: 't-a', org_id: 'org-a', principal_id: 'u', principal_type: 'user' as const, permissions: [] };
    repo.createSupplier(ctx, { ...supplier('s1'), tenant_id: 't-a', org_id: 'org-a' });
    repo.createSupplier(ctx, { ...supplier('s2'), tenant_id: 't-a', org_id: 'org-a' });
    const e = DependencyEdgeSchema.parse({ ...edge('e1', ['supplier', 's1'], ['supplier', 's2']), tenant_id: 't-a', org_id: 'org-a' });
    await repo.upsertEdge(ctx, e);
    await repo.upsertEdge(ctx, { ...e, dependency: 'optional' }); // upsert by id
    expect((await repo.getEdges(ctx, { kind: 'supplier', id: 's1' }, 'out'))[0]!.dependency).toBe('optional');
    await expect(repo.upsertEdge({ ...ctx, tenant_id: 't-b' }, e)).rejects.toThrow(/scope/);
    expect(await repo.getEdges({ ...ctx, tenant_id: 't-b' }, { kind: 'supplier', id: 's1' }, 'both')).toEqual([]);
    expect(await repo.getCryptoAssets(ctx, { kind: 'supplier', id: 's1' })).toEqual([]);
  });

  it('stores no credentials, tokens or raw input outside contract documents', async () => {
    const c = v1App();
    await c.A.post('/api/v1/suppliers', supplier('s1'));
    const dump = JSON.stringify(c.db.prepare("SELECT name, sql FROM sqlite_master").all())
      + JSON.stringify(c.db.prepare('SELECT * FROM suppliers').all()) + JSON.stringify(c.db.prepare('SELECT * FROM organizations').all());
    expect(dump).not.toContain(c.tokens.a);
    expect(dump).not.toMatch(/password|secret|private_key|token/i);
  });
});

describe('InMemoryEventBus', () => {
  const ev = (over: Partial<DomainEvent> = {}): DomainEvent => ({
    event_id: 'evt-1', event_type: 'supplier_evidence_update', schema_version: '1.0', occurred_at: '2026-12-01T00:00:00Z',
    tenant_id: 't', org_id: 'o', payload: { tenant_id: 't', org_id: 'o', supplier_id: 's1', evidence_ids: ['e1'], change: 'added' },
    ...over,
  } as DomainEvent);

  it('a failing publisher does not fail a committed evidence write', async () => {
    const logger = captureLogger();
    const db = openDatabase(':memory:');
    const failing = { publish: async () => { throw new Error('down'); }, subscribe: () => () => undefined };
    const repo = new SqliteGraphRepository(db);
    const ctx = { tenant_id: 't', org_id: 'o', principal_id: 'u', principal_type: 'user' as const, permissions: [] };
    repo.createSupplier(ctx, { ...supplier('s1'), tenant_id: 't', org_id: 'o' });
    const lc = new SqliteEvidenceLifecycle(db, failing, logger);
    const v = await lc.submit(ctx, EvidenceRecordSchema.parse({ ...evidence('ev1', ['supplier', 's1']), tenant_id: 't', org_id: 'o' }));
    expect(v.meta.version).toBe(1);
    expect(logger.lines.join()).toContain('event_publish_failed');
  });

  it('validates events, delivers by type, supports unsubscribe and isolates handler failures', async () => {
    const logger = captureLogger();
    const bus = new InMemoryEventBus(logger);
    const got: string[] = [];
    const off = bus.subscribe('supplier_evidence_update', async (e) => { got.push(e.payload.supplier_id); });
    bus.subscribe('supplier_evidence_update', async () => { throw new Error('boom secret'); });
    bus.subscribe('threat_advisory', async () => { got.push('wrong'); });
    await bus.publish(ev());
    expect(got).toEqual(['s1']);
    expect(logger.lines.join()).toContain('event_handler_failed');
    expect(logger.lines.join()).not.toContain('boom secret');
    await expect(bus.publish(ev({ schema_version: '2.0' } as never))).rejects.toThrow(/Invalid domain event/);
    off();
    await bus.publish(ev());
    expect(got).toEqual(['s1']);
  });
});
