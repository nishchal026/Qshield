/** Frontend live-analytics module: guards accept real backend responses, reject wrong shapes; formatting; requests. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LiveAnalyticsShapeError, buildSimulationRequest, createLatestGuard, decisionsOf, formatMinorUnits, formatMoneyShort, lakhToMinor,
  parseAlternatives, parseBlastRadius, parseBlockerReport, parseCryptoInventory, parseOptimization, parsePlanList, parseReadinessList,
  parseRiskReport, parseSchedule, parseSimulation, type ScenarioForm,
} from '../frontend/src/api/liveIntelligence.js';
import { openDatabase } from '../src/db/database.js';
import { seedDemo } from '../scripts/seed-demo.js';
import { v1App } from './v1helpers.js';

describe('live analytics guards against real backend responses', () => {
  let dir: string;
  let c: ReturnType<typeof v1App>;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'qshield-fe-'));
    await seedDemo({ dbPath: join(dir, 'dev.db'), tenant: 't-a', org: 'org-a' });
    c = v1App({ db: openDatabase(join(dir, 'dev.db')) });
  });
  afterAll(() => { c.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const as = () => c.as(c.tokens.plannerA);
  const P = '/api/v1/migration/plans/plan-foray-pqc';

  it('accepts every Phase 02 response as served', async () => {
    expect(parseCryptoInventory((await as().get('/api/v1/intelligence/crypto-inventory')).body).summary.total).toBe(7);
    expect(parseReadinessList((await as().get('/api/v1/intelligence/supplier-readiness')).body).suppliers).toHaveLength(5);
    expect(parseRiskReport((await as().get('/api/v1/intelligence/risk')).body).nodes.length).toBeGreaterThan(0);
    expect(parseBlastRadius((await as().get('/api/v1/intelligence/blast-radius?kind=supplier&id=sup-helix')).body).modeled).toBe(true);
    expect(parseBlockerReport((await as().get(`/api/v1/intelligence/migration-blockers?plan_id=plan-foray-pqc`)).body).plan_id).toBe('plan-foray-pqc');
    expect(parsePlanList((await as().get('/api/v1/migration/plans')).body).map((p) => p.id)).toEqual(['plan-foray-pqc']);
    const alts = parseAlternatives((await as().get(`${P}/alternatives`)).body);
    expect(decisionsOf(alts)).toEqual([{ decisionId: 'dec-helix-ledger', label: 'Helix core ledger: response to the announced 4-week slip', options: [expect.objectContaining({ id: 'alt-helix-delay' }), expect.objectContaining({ id: 'alt-helix-replace' }), expect.objectContaining({ id: 'alt-helix-upgrade' })] }]);
    expect(parseSchedule((await as().get(`${P}/schedule`)).body).evaluation.completion_week).toBe(15);
    expect(parseOptimization((await as().post(`${P}/optimize`, {})).body).recommended?.selections).toEqual({ 'dec-helix-ledger': 'alt-helix-upgrade' });
  });

  it('round-trips a form-built scenario through the backend', async () => {
    const form: ScenarioForm = { selections: { 'dec-helix-ledger': 'base' }, delaySupplierId: 'sup-helix', delayWeeks: '4', budgetLakh: '', deadline: '', overrides: [] };
    const built = buildSimulationRequest(form, 'INR');
    if (!built.ok) throw new Error(built.error);
    const sim = parseSimulation((await as().post(`${P}/simulate`, built.body)).body);
    expect(sim.scenario).toMatchObject({ completion_week: 15, total_cost_minor: 200_000_000, feasibility: 'deadline_exceeded' });
    const upgrade = buildSimulationRequest({ ...form, selections: { 'dec-helix-ledger': 'alt-helix-upgrade' }, delaySupplierId: '', budgetLakh: '30' }, 'INR');
    if (!upgrade.ok) throw new Error();
    expect(parseSimulation((await as().post(`${P}/simulate`, upgrade.body)).body).scenario).toMatchObject({ completion_week: 11, total_cost_minor: 280_000_000, feasibility: 'feasible' });
  });

  it('rejects mock, partial or wrong-shaped payloads instead of rendering them', () => {
    const cases: [(b: unknown) => unknown, unknown][] = [
      [parseReadinessList, { data: { mode: 'mock', generated_at: 'x', suppliers: [] } }],
      [parseReadinessList, { data: { mode: 'real', generated_at: 'x', suppliers: [{ supplier_id: 's', readiness_class: 'ready', readiness_score: '90' }] } }],
      [parseSchedule, { data: { mode: 'real', generated_at: 'x', plan_id: 'p', plan_revision: 1, evaluation: { feasibility: 'probably_fine' } } }],
      [parseSimulation, { data: { mode: 'real', generated_at: 'x', persisted: true } }],
      [parseBlastRadius, { data: { mode: 'real', generated_at: 'x', modeled: false } }],
      [parseRiskReport, { data: null }],
      [parsePlanList, { data: [{ id: 'p' }] }],
      [parseCryptoInventory, 'not json'],
    ];
    for (const [parse, body] of cases) expect(() => parse(body)).toThrow(LiveAnalyticsShapeError);
  });
});

describe('money and scenario helpers', () => {
  it('formats integer minor units exactly, INR with lakh grouping', () => {
    expect(formatMinorUnits(280_000_000, 'INR')).toBe('INR 28,00,000');
    expect(formatMinorUnits(1_234_567_89, 'INR')).toBe('INR 12,34,567.89');
    expect(formatMinorUnits(-40_000_000, 'INR')).toBe('-INR 4,00,000');
    expect(formatMinorUnits(123_456_700, 'USD')).toBe('USD 1,234,567');
    expect(formatMinorUnits(5, 'INR')).toBe('INR 0.05');
    expect(formatMoneyShort(340_000_000, 'INR')).toBe('INR 34 lakh');
    expect(formatMoneyShort(340_000_001, 'INR')).toBe('INR 34,00,000.01');
    expect(formatMoneyShort(null, 'INR')).toBe('Not available');
  });

  it('parses lakh inputs to paise without floating-point drift', () => {
    expect(lakhToMinor('30')).toBe(300_000_000);
    expect(lakhToMinor('0.07')).toBe(700_000);
    expect(lakhToMinor('12.5')).toBe(125_000_000);
    for (const bad of ['-1', '1e3', '1.234', '', 'abc', '1,00']) expect(lakhToMinor(bad)).toBeNull();
  });

  it('builds strict simulation requests and rejects invalid inputs locally', () => {
    const base: ScenarioForm = { selections: {}, delaySupplierId: '', delayWeeks: '', budgetLakh: '', deadline: '', overrides: [] };
    expect(buildSimulationRequest(base, 'INR')).toEqual({ ok: true, body: {} });
    expect(buildSimulationRequest({ ...base, selections: { d: '', e: 'base', f: 'alt' }, budgetLakh: '35', deadline: '2027-04-19', overrides: [{ taskId: 't1', durationDays: '49', costLakh: '' }, { taskId: '', durationDays: '5', costLakh: '' }] }, 'INR')).toEqual({
      ok: true, body: { alternative_selections: { e: null, f: 'alt' }, budget: { amount_minor: 350_000_000, currency: 'INR' }, deadline: '2027-04-19', task_overrides: [{ task_id: 't1', duration_days: 49 }] },
    });
    expect(buildSimulationRequest({ ...base, delaySupplierId: 's', delayWeeks: '0' }, 'INR')).toEqual({ ok: true, body: {} });
    expect(buildSimulationRequest({ ...base, delaySupplierId: 's', delayWeeks: '2.5' }, 'INR').ok).toBe(false);
    expect(buildSimulationRequest({ ...base, budgetLakh: '-3' }, 'INR').ok).toBe(false);
    expect(buildSimulationRequest({ ...base, overrides: [{ taskId: 't', durationDays: '1', costLakh: '' }, { taskId: 't', durationDays: '', costLakh: '2' }] }, 'INR').ok).toBe(false);
  });

  it('latest-request guard lets only the newest response publish', () => {
    const g = createLatestGuard();
    const first = g.next();
    const second = g.next();
    expect(g.isCurrent(first)).toBe(false);
    expect(g.isCurrent(second)).toBe(true);
  });
});
