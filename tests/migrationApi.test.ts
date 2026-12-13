/** Migration planning API, Impact Simulation, optimization and the flagship Foray scenario (computed from the seed). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OptimizationResultSchema, PlanEvaluationSchema, SimulationResultSchema } from '../src/contracts/index.js';
import { openDatabase } from '../src/db/database.js';
import { DEMO_DECISION_ID, DEMO_PLAN_ID, seedDemo } from '../scripts/seed-demo.js';
import { supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const P = '/api/v1/migration/plans';
const inr = (amount_minor: number) => ({ amount_minor, currency: 'INR' });

async function smallPlan(c: Ctx, planner = c.tokens.plannerA) {
  const as = c.as(planner);
  await as.patch('/api/v1/organization', { migration_budget: inr(10_000), migration_deadline: '2027-03-01' });
  await as.post('/api/v1/suppliers', supplier('s1'));
  expect((await as.post(P, { id: 'p1', name: 'Plan', planning_start: '2027-01-04', currency: 'INR' })).status).toBe(201);
  expect((await as.post(`${P}/p1/tasks`, { id: 'a', title: 'Inventory', duration_days: 14, cost: inr(1000), estimate_source: 'user_estimate' })).status).toBe(201);
  expect((await as.post(`${P}/p1/tasks`, { id: 'b', title: 'Supplier upgrade', duration_days: 21, cost: inr(2000), depends_on: ['a'], target: { kind: 'supplier', id: 's1' }, estimate_source: 'user_estimate' })).status).toBe(201);
  expect((await as.post(`${P}/p1/alternatives`, { id: 'alt-fast', decision_id: 'd1', label: 'Fast', strategy: 'accelerate', adjustments: [{ task_id: 'b', add_duration_days: -7, add_cost_minor: 500 }], estimate_source: 'user_estimate' })).status).toBe(201);
  expect((await as.post(`${P}/p1/alternatives`, { id: 'alt-keep', decision_id: 'd1', label: 'Keep', strategy: 'retain', adjustments: [], estimate_source: 'user_estimate' })).status).toBe(201);
  return as;
}

describe('migration planning API', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('creates plans, tasks and alternatives with revisions and returns the schedule', async () => {
    const as = await smallPlan(c);
    const plan = (await as.get(`${P}/p1`)).body.data;
    expect(plan).toMatchObject({ id: 'p1', status: 'draft', currency: 'INR', revision: 5 });
    expect(plan).not.toHaveProperty('tenant_id', 't-b');
    expect((await as.get(P)).body).toMatchObject({ data: [expect.objectContaining({ id: 'p1' })], page: { limit: expect.any(Number), offset: 0 } });
    expect((await as.get(`${P}/p1/tasks`)).body.data.map((t: { id: string }) => t.id)).toEqual(['a', 'b']);
    const s = await as.get(`${P}/p1/schedule`);
    expect(s.status).toBe(200);
    const ev = PlanEvaluationSchema.parse(s.body.data.evaluation);
    expect(ev).toMatchObject({ feasibility: 'feasible', total_cost_minor: 3000, total_duration_days: 35, completion_date: '2027-02-08', completion_week: 5, critical_path: ['a', 'b'] });
    expect(s.body.data).toMatchObject({ mode: 'real', plan_id: 'p1', plan_revision: 5, fictional: false });
  });

  it('validates references, currencies, cycles, duplicates and revisions', async () => {
    const as = await smallPlan(c);
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', depends_on: ['ghost'], estimate_source: 'user_estimate' })).body.error.code).toBe('invalid_reference');
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', cost: { amount_minor: 1, currency: 'USD' }, estimate_source: 'user_estimate' })).body.error.code).toBe('currency_mismatch');
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', target: { kind: 'supplier', id: 'nope' }, estimate_source: 'user_estimate' })).status).toBe(422);
    expect((await as.post(`${P}/p1/tasks`, { id: 'a', title: 'dup', estimate_source: 'user_estimate' })).status).toBe(409);
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', duration_days: -1, estimate_source: 'user_estimate' })).status).toBe(400);
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', duration_days: 1.5, estimate_source: 'user_estimate' })).status).toBe(400);
    expect((await as.post(`${P}/p1/tasks`, { id: 'c', title: 'X', cost: { amount_minor: 10.5, currency: 'INR' }, estimate_source: 'user_estimate' })).status).toBe(400);
    const cyc = await as.patch('/api/v1/migration/tasks/a', { depends_on: ['b'] });
    expect(cyc.status).toBe(422);
    expect(cyc.body.error.code).toBe('dependency_cycle');
    expect((await as.patch('/api/v1/migration/tasks/a', { depends_on: ['a'] })).status).toBe(400);
    expect((await as.post(`${P}/p1/alternatives`, { id: 'x', decision_id: 'd1', label: 'X', strategy: 'custom', adjustments: [{ task_id: 'ghost', add_cost_minor: 1 }], estimate_source: 'user_estimate' })).status).toBe(422);
    expect((await as.patch(`${P}/p1`, { baseline_selections: { d1: 'nope' } })).status).toBe(422);
    expect((await as.patch(`${P}/p1`, { baseline_selections: { d1: 'alt-fast' }, expected_revision: 1 })).status).toBe(409);
    const ok = await as.patch(`${P}/p1`, { baseline_selections: { d1: 'alt-fast' }, status: 'active' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ baseline_selections: { d1: 'alt-fast' }, status: 'active', revision: 6 });
    expect((await as.patch(`${P}/p1`, {})).status).toBe(400);
    expect((await as.post(P, { id: 'p2', name: 'P', planning_start: '2027-02-30', currency: 'INR' })).status).toBe(400);
    expect((await as.post(P, { id: 'p2', name: 'P', planning_start: '2027-01-04', currency: 'INR', tenant_id: 't-b' })).status).toBe(400);
  });

  it('records supplier commitments only as claims', async () => {
    const as = await smallPlan(c);
    expect((await as.post('/api/v1/migration/commitments', { id: 'cm', supplier_id: 's1', target_stage: 'pqc_ready', committed_date: '2027-02-01', evidence_state: 'verified' })).status).toBe(422);
    expect((await as.post('/api/v1/migration/commitments', { id: 'cm', supplier_id: 'ghost', target_stage: 'pqc_ready', committed_date: '2027-02-01', evidence_state: 'claimed' })).status).toBe(422);
    expect((await as.post('/api/v1/migration/commitments', { id: 'cm', supplier_id: 's1', target_stage: 'pqc_ready', committed_date: '2027-02-01', evidence_state: 'claimed' })).status).toBe(201);
    expect((await as.get('/api/v1/migration/commitments')).body.data).toEqual([expect.objectContaining({ id: 'cm', evidence_state: 'claimed' })]);
  });

  it('simulates without mutating the stored plan, and validates scenario references', async () => {
    const as = await smallPlan(c);
    const before = { plan: (await as.get(`${P}/p1`)).body.data, tasks: (await as.get(`${P}/p1/tasks`)).body.data, alts: (await as.get(`${P}/p1/alternatives`)).body.data };
    const r = await as.post(`${P}/p1/simulate`, { supplier_delays: [{ supplier_id: 's1', delay_days: 28 }], task_overrides: [{ task_id: 'a', cost_minor: 1500 }] });
    expect(r.status).toBe(200);
    const sim = SimulationResultSchema.parse(r.body.data);
    expect(sim.persisted).toBe(false);
    expect(sim.baseline).toMatchObject({ total_duration_days: 35, total_cost_minor: 3000, feasibility: 'feasible' });
    expect(sim.scenario).toMatchObject({ total_duration_days: 63, total_cost_minor: 3500, feasibility: 'deadline_exceeded', completion_date: '2027-03-08' });
    expect(sim.comparison).toMatchObject({ cost_delta_minor: 500, completion_delta_days: 28, feasibility_changed: true });
    expect(sim.affected.supplier_ids).toEqual(['s1']);
    expect(sim.affected.task_ids).toEqual(['a', 'b']);
    expect(sim.recommended).toMatchObject({ selections: { d1: 'alt-fast' } });
    expect(sim.explanation.join(' ')).toMatch(/nothing was saved/);
    const after = { plan: (await as.get(`${P}/p1`)).body.data, tasks: (await as.get(`${P}/p1/tasks`)).body.data, alts: (await as.get(`${P}/p1/alternatives`)).body.data };
    expect(after).toEqual(before);

    expect((await as.post(`${P}/p1/simulate`, { alternative_selections: { d1: 'ghost' } })).status).toBe(422);
    expect((await as.post(`${P}/p1/simulate`, { alternative_selections: { nope: 'alt-fast' } })).status).toBe(422);
    expect((await as.post(`${P}/p1/simulate`, { supplier_delays: [{ supplier_id: 'ghost', delay_days: 1 }] })).status).toBe(422);
    expect((await as.post(`${P}/p1/simulate`, { task_overrides: [{ task_id: 'ghost', duration_days: 1 }] })).status).toBe(422);
    expect((await as.post(`${P}/p1/simulate`, { task_overrides: [{ task_id: 'a', duration_days: 1 }, { task_id: 'a', cost_minor: 1 }] })).status).toBe(400);
    expect((await as.post(`${P}/p1/simulate`, { supplier_delays: [{ supplier_id: 's1', delay_days: 99999 }] })).status).toBe(400);
    expect((await as.post(`${P}/p1/simulate`, { budget: { amount_minor: 1, currency: 'USD' } })).status).toBe(422);
    expect((await as.post(`${P}/p1/simulate`, { extra: true })).status).toBe(400);
    const cyc = await as.post(`${P}/p1/simulate`, { task_overrides: [{ task_id: 'a', depends_on: ['b'] }] });
    expect(cyc.status).toBe(200);
    expect(cyc.body.data.scenario.feasibility).toBe('invalid_plan');
  });

  it('reports insufficient information instead of zero when constraints are missing', async () => {
    const as = c.as(c.tokens.plannerA);
    await as.post(P, { id: 'p1', name: 'Plan', planning_start: '2027-01-04', currency: 'INR' });
    await as.post(`${P}/p1/tasks`, { id: 'a', title: 'Unestimated', estimate_source: 'user_estimate' });
    const s = (await as.get(`${P}/p1/schedule`)).body.data.evaluation;
    expect(s).toMatchObject({ feasibility: 'insufficient_information', total_cost_minor: null, completion_date: null, budget_minor: null, deadline: null });
    const o = OptimizationResultSchema.parse((await as.post(`${P}/p1/optimize`, {})).body.data);
    expect(o).toMatchObject({ outcome: 'insufficient_information', recommended: null });
    const blk = (await as.get(`/api/v1/intelligence/migration-blockers?plan_id=p1`)).body.data.blockers.map((b: { code: string }) => b.code);
    expect(blk).toEqual(expect.arrayContaining(['missing_estimate', 'constraints_not_configured']));
  });

  it('enforces plan, simulation and evidence permissions', async () => {
    await smallPlan(c);
    const bad = c.as('qsk_' + 'x'.repeat(43));
    expect((await bad.get(P)).status).toBe(401);
    expect((await bad.post(`${P}/p1/simulate`, {})).status).toBe(401);
    expect((await c.A.get(P)).status).toBe(403); // graph/evidence only, no plan:read
    const viewer = c.as(c.tokens.planViewer);
    expect((await viewer.get(`${P}/p1/schedule`)).status).toBe(200);
    expect((await viewer.post(P, { id: 'p9', name: 'P', planning_start: '2027-01-04', currency: 'INR' })).status).toBe(403);
    expect((await viewer.patch('/api/v1/migration/tasks/a', { title: 'x' })).status).toBe(403);
    expect((await viewer.post(`${P}/p1/simulate`, {})).status).toBe(403); // no simulation:run
    expect((await viewer.post(`${P}/p1/optimize`, {})).status).toBe(403);
    expect((await c.as(c.tokens.noEvidencePlanner).post(`${P}/p1/simulate`, {})).status).toBe(403); // simulation reads evidence
  });

  it('isolates tenants: foreign plans, tasks and alternatives are indistinguishable from missing ones', async () => {
    await smallPlan(c);
    const b = c.as(c.tokens.plannerB);
    expect((await b.get(`${P}/p1`)).status).toBe(404);
    expect((await b.get(`${P}/p1/tasks`)).status).toBe(404);
    expect((await b.get(`${P}/p1/schedule`)).status).toBe(404);
    expect((await b.post(`${P}/p1/simulate`, {})).status).toBe(404);
    expect((await b.post(`${P}/p1/optimize`, {})).status).toBe(404);
    expect((await b.patch('/api/v1/migration/tasks/a', { title: 'hijack' })).status).toBe(404);
    expect((await b.patch('/api/v1/migration/alternatives/alt-fast', { label: 'hijack' })).status).toBe(404);
    expect((await b.get(P)).body.data).toEqual([]);
    expect((await b.post('/api/v1/migration/commitments', { id: 'cm', supplier_id: 's1', target_stage: 'pqc_ready', committed_date: '2027-02-01', evidence_state: 'claimed' })).status).toBe(422);
    // Same ids may exist independently in another tenant.
    expect((await b.post(P, { id: 'p1', name: 'B plan', planning_start: '2027-01-04', currency: 'INR' })).status).toBe(201);
    expect((await c.as(c.tokens.plannerA).get(`${P}/p1`)).body.data.name).toBe('Plan');
  });

  it('never echoes rejected values or logs bodies', async () => {
    const as = await smallPlan(c);
    const secret = '-----BEGIN PRIVATE KEY----- hunter2';
    const r = await as.post(`${P}/p1/tasks`, { id: 'c', title: secret, estimate_source: 'user_estimate' });
    expect(r.status).toBe(400);
    expect(r.text).not.toContain('hunter2');
    const r2 = await as.post(`${P}/p1/simulate`, { [secret]: 1 });
    expect(r2.status).toBe(400);
    expect(r2.text).not.toContain('hunter2');
    expect(JSON.stringify(c.logger.lines)).not.toContain('hunter2');
  });
});

describe('flagship scenario: fictional Foray National Bank (computed from the seed)', () => {
  let dir: string;
  let c: Ctx;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'qshield-flagship-'));
    const dbPath = join(dir, 'dev.db');
    await seedDemo({ dbPath, tenant: 't-a', org: 'org-a' });
    c = v1App({ db: openDatabase(dbPath) });
  });
  afterAll(() => { c.db.close(); rmSync(dir, { recursive: true, force: true }); });

  const planner = () => c.as(c.tokens.plannerA);
  const simulate = async (body: object) => {
    const r = await planner().post(`${P}/${DEMO_PLAN_ID}/simulate`, body);
    expect(r.status).toBe(200);
    return SimulationResultSchema.parse(r.body.data);
  };
  const LAKH = 10_000_000;

  it('baseline (Helix slip accepted) misses the deadline: week 15, INR 20 lakh', async () => {
    const ev = PlanEvaluationSchema.parse((await planner().get(`${P}/${DEMO_PLAN_ID}/schedule`)).body.data.evaluation);
    expect(ev).toMatchObject({ feasibility: 'deadline_exceeded', completion_week: 15, completion_date: '2027-04-19', total_cost_minor: 20 * LAKH, deadline: '2027-03-29', budget_minor: 30 * LAKH, deadline_variance_days: 21 });
    expect(ev.critical_path).toEqual(['tsk-01', 'tsk-03', 'tsk-06', 'tsk-07', 'tsk-08']);
  });

  it('Scenario A: a 4-week Helix supplier delay gives week 15, INR 20 lakh, deadline exceeded', async () => {
    const a = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: null }, supplier_delays: [{ supplier_id: 'sup-helix', delay_days: 28 }] });
    expect(a.scenario).toMatchObject({ completion_week: 15, total_cost_minor: 20 * LAKH, feasibility: 'deadline_exceeded' });
    expect(a.affected.supplier_ids).toEqual(['sup-helix']);
    expect(a.affected.business_service_ids).toEqual(['svc-payments', 'svc-settlements']);
  });

  it('Scenario B: the Helix upgrade gives week 11, INR 28 lakh, feasible', async () => {
    const b = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' } });
    expect(b.scenario).toMatchObject({ completion_week: 11, completion_date: '2027-03-22', total_cost_minor: 28 * LAKH, feasibility: 'feasible', budget_variance_minor: -2 * LAKH, deadline_variance_days: -7 });
    expect(b.comparison).toMatchObject({ cost_delta_minor: 8 * LAKH, completion_delta_days: -28, feasibility_changed: true });
  });

  it('Scenario C: replacing Helix gives week 10, INR 34 lakh, over budget', async () => {
    const r = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-replace' } });
    expect(r.scenario).toMatchObject({ completion_week: 10, total_cost_minor: 34 * LAKH, feasibility: 'over_budget', budget_variance_minor: 4 * LAKH });
  });

  it('optimization recommends the upgrade and discloses an exhaustive search', async () => {
    const o = OptimizationResultSchema.parse((await planner().post(`${P}/${DEMO_PLAN_ID}/optimize`, {})).body.data);
    expect(o.outcome).toBe('feasible_found');
    expect(o.recommended).toMatchObject({ selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' }, total_cost_minor: 28 * LAKH, completion_week: 11 });
    expect(o.candidates.map((x) => [x.selections[DEMO_DECISION_ID], x.feasibility])).toEqual([
      ['alt-helix-upgrade', 'feasible'], ['alt-helix-replace', 'over_budget'], ['alt-helix-delay', 'deadline_exceeded'],
    ]);
    expect(o.search).toMatchObject({ decisions: 1, combinations_total: 3, evaluated: 3, exhaustive: true });
  });

  it('results move with the inputs: budget, deadline, cost, duration and dependencies', async () => {
    // Higher budget: replacing becomes feasible, but the upgrade stays cheapest.
    const rich = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-replace' }, budget: inr(35 * LAKH) });
    expect(rich.scenario.feasibility).toBe('feasible');
    expect(rich.recommended!.selections[DEMO_DECISION_ID]).toBe('alt-helix-upgrade');
    // Later deadline: accepting the delay becomes feasible and, being cheapest, recommended.
    const late = await simulate({ deadline: '2027-04-19' });
    expect(late.scenario.feasibility).toBe('feasible');
    expect(late.recommended!.selections[DEMO_DECISION_ID]).toBe('alt-helix-delay');
    // Lower budget: nothing is feasible.
    const poor = await simulate({ budget: inr(19 * LAKH) });
    expect(poor.scenario.feasibility).toBe('both_exceeded');
    expect(poor.recommended).toBeNull();
    // Cost and duration overrides.
    const costly = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' }, task_overrides: [{ task_id: 'tsk-02', cost_minor: 7 * LAKH }] });
    expect(costly.scenario).toMatchObject({ total_cost_minor: 31 * LAKH, feasibility: 'over_budget' });
    // HSM work at 49 days ends exactly on the deadline (inclusive => feasible); one more day exceeds it.
    const onDeadline = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' }, task_overrides: [{ task_id: 'tsk-02', duration_days: 49 }] });
    expect(onDeadline.scenario).toMatchObject({ total_duration_days: 84, completion_date: '2027-03-29', feasibility: 'feasible' });
    const slowHsm = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' }, task_overrides: [{ task_id: 'tsk-02', duration_days: 50 }] });
    expect(slowHsm.scenario).toMatchObject({ total_duration_days: 85, feasibility: 'deadline_exceeded', deadline_variance_days: 1 });
    expect(slowHsm.scenario.critical_task_ids).toContain('tsk-02');
    // Dependency change: cutover no longer waits for payments integration.
    const parallel = await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-upgrade' }, task_overrides: [{ task_id: 'tsk-07', depends_on: ['tsk-04', 'tsk-05'] }] });
    expect(parallel.scenario.total_duration_days).toBeLessThan(77);
    expect(parallel.comparison.critical_path_changed).toBe(true);
  });

  it('simulation leaves the baseline unchanged', async () => {
    const before = (await planner().get(`${P}/${DEMO_PLAN_ID}/schedule`)).body.data;
    await simulate({ alternative_selections: { [DEMO_DECISION_ID]: 'alt-helix-replace' }, budget: inr(1), task_overrides: [{ task_id: 'tsk-01', duration_days: 99 }] });
    const after = (await planner().get(`${P}/${DEMO_PLAN_ID}/schedule`)).body.data;
    expect({ ...after, generated_at: null }).toEqual({ ...before, generated_at: null });
  });

  it('flags the Helix commitment after the deadline and its stale evidence as blockers', async () => {
    const r = await planner().get(`/api/v1/intelligence/migration-blockers?plan_id=${DEMO_PLAN_ID}`);
    const helix = r.body.data.blockers.filter((b: { subject?: { id: string } }) => b.subject?.id === 'sup-helix').map((b: { code: string }) => b.code);
    expect(helix).toEqual(expect.arrayContaining(['commitment_after_deadline', 'stale_evidence', 'vulnerable_critical_dependency']));
  });
});
