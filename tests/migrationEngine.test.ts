/** Pure migration engine: CPM scheduling, plan evaluation (feasibility, boundaries, currency) and optimization. */
import { describe, expect, it } from 'vitest';
import type { MigrationAlternative, PlanTask, PlanningPlan } from '../src/contracts/index.js';
import { criticalPath } from '../src/services/migration/criticalPath.js';
import { decisionsOf, optimizePlan } from '../src/services/migration/migrationEngine.js';
import { addDays, evaluatePlan, type PlanInput } from '../src/services/migration/planEvaluation.js';

const t = (id: string, duration: number, depends_on: string[] = []) => ({ id, duration, depends_on });

describe('critical path (CPM)', () => {
  it('schedules a linear chain', () => {
    const r = criticalPath([t('a', 3), t('b', 4, ['a']), t('c', 2, ['b'])]);
    expect(r.ok && r.duration).toBe(9);
    if (!r.ok) throw new Error();
    expect(r.critical_path).toEqual(['a', 'b', 'c']);
    expect(r.tasks.get('b')).toEqual({ id: 'b', earliest_start: 3, earliest_finish: 7, latest_start: 3, latest_finish: 7, slack: 0, critical: true });
  });

  it('computes slack for parallel branches and picks the longest path', () => {
    const r = criticalPath([t('start', 2), t('long', 10, ['start']), t('short', 3, ['start']), t('end', 1, ['long', 'short'])]);
    if (!r.ok) throw new Error();
    expect(r.duration).toBe(13);
    expect(r.critical_path).toEqual(['start', 'long', 'end']);
    expect(r.tasks.get('short')).toMatchObject({ earliest_start: 2, earliest_finish: 5, latest_start: 9, latest_finish: 12, slack: 7, critical: false });
    expect(r.critical_task_ids).toEqual(['end', 'long', 'start']);
  });

  it('reports every task of multiple critical paths and chooses one path deterministically', () => {
    const r = criticalPath([t('a', 5), t('b', 5), t('join', 2, ['a', 'b'])]);
    if (!r.ok) throw new Error();
    expect(r.critical_task_ids).toEqual(['a', 'b', 'join']);
    expect(r.critical_path).toEqual(['a', 'join']);
    const again = criticalPath([t('join', 2, ['b', 'a']), t('b', 5), t('a', 5)]);
    expect(again.ok && again.critical_path).toEqual(['a', 'join']);
  });

  it('handles independent tasks, zero-duration milestones and empty plans', () => {
    const r = criticalPath([t('x', 4), t('y', 7), t('m', 0, ['x', 'y'])]);
    if (!r.ok) throw new Error();
    expect(r.duration).toBe(7);
    expect(r.tasks.get('m')).toMatchObject({ earliest_start: 7, earliest_finish: 7, critical: true });
    expect(r.tasks.get('x')!.slack).toBe(3);
    const empty = criticalPath([]);
    expect(empty.ok && empty.duration).toBe(0);
  });

  it('rejects cycles, missing predecessors and invalid durations explicitly', () => {
    expect(criticalPath([t('a', 1, ['c']), t('b', 1, ['a']), t('c', 1, ['b']), t('d', 1)])).toEqual({ ok: false, reason: 'dependency_cycle', task_ids: ['a', 'b', 'c'] });
    expect(criticalPath([t('a', 1, ['ghost'])])).toEqual({ ok: false, reason: 'missing_predecessor', task_ids: ['a'] });
    expect(criticalPath([t('a', -1)])).toMatchObject({ ok: false, reason: 'invalid_duration' });
    expect(criticalPath([t('a', 1.5)])).toMatchObject({ ok: false, reason: 'invalid_duration' });
  });

  it('is bounded and deterministic on a wide plan (200 tasks)', () => {
    const tasks = Array.from({ length: 200 }, (_, i) => t(`t${String(i).padStart(3, '0')}`, (i % 7) + 1, i ? [`t${String(Math.floor((i - 1) / 2)).padStart(3, '0')}`] : []));
    const a = criticalPath(tasks);
    const b = criticalPath([...tasks].reverse());
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) throw new Error();
    expect(a.critical_path).toEqual(b.critical_path);
    expect(a.duration).toBe(b.duration);
  });
});

const plan = (over: Partial<PlanningPlan> = {}): PlanningPlan => ({
  id: 'p', tenant_id: 't', org_id: 'o', name: 'P', planning_start: '2027-01-04', currency: 'INR', status: 'active',
  revision: 1, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z', ...over,
});
const task = (id: string, duration: number | undefined, cost: number | undefined, depends_on: string[] = [], over: Partial<PlanTask> = {}): PlanTask => ({
  id, tenant_id: 't', org_id: 'o', plan_id: 'p', title: `Task ${id}`, depends_on, estimate_source: 'user_estimate', status: 'todo',
  ...(duration === undefined ? {} : { duration_days: duration }), ...(cost === undefined ? {} : { cost: { amount_minor: cost, currency: 'INR' } }), ...over,
});
const alt = (id: string, decision: string, adjustments: MigrationAlternative['adjustments'], label = id): MigrationAlternative => ({
  id, tenant_id: 't', org_id: 'o', plan_id: 'p', decision_id: decision, label, strategy: 'custom', adjustments, estimate_source: 'user_estimate',
});
const input = (tasks: PlanTask[], alternatives: MigrationAlternative[] = [], p = plan()): PlanInput => ({
  plan: p, tasks, alternatives, supplierOfTask: (x) => (x.target?.kind === 'supplier' ? x.target.id : null),
});
const inr = (amount_minor: number) => ({ amount_minor, currency: 'INR' as const });

describe('plan evaluation', () => {
  const base = [task('a', 14, 1000), task('b', 28, 2000, ['a'])]; // 42 days, cost 3000

  it('reports completion date, week and variances', () => {
    const ev = evaluatePlan(input(base), { budget: inr(5000), deadline: '2027-03-01' });
    expect(ev).toMatchObject({ feasibility: 'feasible', total_cost_minor: 3000, total_duration_days: 42, completion_date: '2027-02-15', completion_week: 6, budget_variance_minor: -2000, deadline_variance_days: -14, critical_path: ['a', 'b'] });
    expect(ev.tasks.map((x) => [x.task_id, x.start_date, x.finish_date])).toEqual([['a', '2027-01-04', '2027-01-18'], ['b', '2027-01-18', '2027-02-15']]);
  });

  it('treats the budget boundary as inclusive (equal = feasible, one minor unit less = over budget)', () => {
    expect(evaluatePlan(input(base), { budget: inr(3000), deadline: '2027-12-31' }).feasibility).toBe('feasible');
    const over = evaluatePlan(input(base), { budget: inr(2999), deadline: '2027-12-31' });
    expect(over).toMatchObject({ feasibility: 'over_budget', budget_variance_minor: 1 });
  });

  it('treats the deadline boundary as inclusive (completion on the deadline = feasible, one day later = exceeded)', () => {
    expect(evaluatePlan(input(base), { budget: inr(9999), deadline: '2027-02-15' }).feasibility).toBe('feasible');
    expect(evaluatePlan(input(base), { budget: inr(9999), deadline: '2027-02-14' })).toMatchObject({ feasibility: 'deadline_exceeded', deadline_variance_days: 1 });
    expect(evaluatePlan(input(base), { budget: inr(1), deadline: '2027-02-14' }).feasibility).toBe('both_exceeded');
  });

  it('returns insufficient information for missing estimates or constraints (never zero)', () => {
    const missing = evaluatePlan(input([task('a', 14, undefined), task('b', undefined, 2000, ['a'])]), { budget: inr(9999), deadline: '2027-12-31' });
    expect(missing).toMatchObject({ feasibility: 'insufficient_information', total_cost_minor: null, total_duration_days: null, completion_date: null });
    expect(missing.issues.map((i) => i.code).sort()).toEqual(['missing_cost', 'missing_duration']);
    expect(evaluatePlan(input(base), { budget: null, deadline: '2027-12-31' })).toMatchObject({ feasibility: 'insufficient_information', total_cost_minor: 3000 });
    expect(evaluatePlan(input(base), { budget: inr(1), deadline: null }).feasibility).toBe('insufficient_information');
    expect(evaluatePlan(input([]), { budget: inr(1), deadline: '2027-12-31' }).issues.map((i) => i.code)).toContain('empty_plan');
  });

  it('never compares money across currencies', () => {
    const ev = evaluatePlan(input(base), { budget: { amount_minor: 999_999, currency: 'USD' }, deadline: '2027-12-31' });
    expect(ev).toMatchObject({ feasibility: 'insufficient_information', budget_minor: null, budget_variance_minor: null });
    expect(ev.issues.map((i) => i.code)).toContain('currency_mismatch');
    const taskInUsd = evaluatePlan(input([task('a', 1, 10, [], { cost: { amount_minor: 10, currency: 'USD' } })]), { budget: inr(100), deadline: '2027-12-31' });
    expect(taskInUsd.feasibility).toBe('invalid_plan');
  });

  it('applies alternatives, supplier delays and overrides to copies only', () => {
    const tasks = [task('a', 10, 100), task('s', 20, 200, ['a'], { target: { kind: 'supplier', id: 'sup-x' } })];
    const alts = [alt('fast', 'd1', [{ task_id: 's', add_duration_days: -5, add_cost_minor: 50 }])];
    const frozen = JSON.stringify(tasks);
    const ev = evaluatePlan(input(tasks, alts), { selections: { d1: 'fast' }, supplierDelays: [{ supplier_id: 'sup-x', delay_days: 7 }], taskOverrides: [{ task_id: 'a', cost_minor: 1 }], budget: inr(1000), deadline: '2027-12-31' });
    expect(ev).toMatchObject({ total_duration_days: 32, total_cost_minor: 251, selections: { d1: 'fast' } });
    expect(ev.tasks.find((x) => x.task_id === 's')!.adjustments).toEqual(['fast: -5 days', 'fast: cost +INR 0.5', 'Supplier sup-x delay: +7 days']);
    expect(JSON.stringify(tasks)).toBe(frozen);
  });

  it('flags invalid plans: adjustments below zero, override cycles, cancelled predecessors dropped', () => {
    const tasks = [task('a', 5, 10), task('b', 5, 10, ['a'])];
    expect(evaluatePlan(input(tasks, [alt('neg', 'd', [{ task_id: 'a', add_duration_days: -6 }])]), { selections: { d: 'neg' }, budget: inr(99), deadline: '2027-12-31' }).feasibility).toBe('invalid_plan');
    const cyc = evaluatePlan(input(tasks), { taskOverrides: [{ task_id: 'a', depends_on: ['b'] }], budget: inr(99), deadline: '2027-12-31' });
    expect(cyc.feasibility).toBe('invalid_plan');
    expect(cyc.issues.map((i) => i.code)).toContain('dependency_cycle');
    const withCancelled = evaluatePlan(input([task('a', 5, 10, [], { status: 'cancelled' }), task('b', 5, 10, ['a'])]), { budget: inr(99), deadline: '2027-12-31' });
    expect(withCancelled).toMatchObject({ feasibility: 'feasible', total_duration_days: 5, total_cost_minor: 10 });
  });

  it('changing a predecessor duration moves the completion date', () => {
    const a = evaluatePlan(input(base), { budget: inr(9999), deadline: '2027-12-31' });
    const b = evaluatePlan(input(base), { taskOverrides: [{ task_id: 'a', duration_days: 21 }], budget: inr(9999), deadline: '2027-12-31' });
    expect(b.completion_date).toBe(addDays(a.completion_date!, 7));
  });
});

describe('optimization (bounded enumeration)', () => {
  const tasks = [task('a', 10, 100), task('b', 20, 100, ['a'])];
  const alts = [
    alt('cheap-slow', 'd1', [{ task_id: 'b', add_duration_days: 30 }], 'Cheap slow'),
    alt('mid', 'd1', [{ task_id: 'b', add_cost_minor: 50 }], 'Mid'),
    alt('pricey-fast', 'd1', [{ task_id: 'b', add_duration_days: -10, add_cost_minor: 200 }], 'Pricey fast'),
  ];
  const constraints = { budget: inr(300), deadline: addDays('2027-01-04', 40) };

  it('ranks feasible candidates by cost then completion and explains rejections', () => {
    const r = optimizePlan(input(tasks, alts), constraints, 'p');
    expect(r.outcome).toBe('feasible_found');
    expect(r.recommended!.selections).toEqual({ d1: 'mid' });
    expect(r.candidates.map((c) => [c.selections.d1, c.rank, c.feasibility])).toEqual([
      ['mid', 1, 'feasible'], ['pricey-fast', null, 'over_budget'], ['cheap-slow', null, 'deadline_exceeded'],
    ]);
    expect(r.candidates[1]!.rejected_reason).toMatch(/Over budget by INR 1/);
    expect(r.search).toMatchObject({ decisions: 1, combinations_total: 3, evaluated: 3, exhaustive: true });
  });

  it('uses completion as the tie-breaker for equal cost', () => {
    const tie = [alt('x-slow', 'd1', [{ task_id: 'b', add_duration_days: 5 }]), alt('y-fast', 'd1', [])];
    expect(optimizePlan(input(tasks, tie), constraints, 'p').recommended!.selections).toEqual({ d1: 'y-fast' });
  });

  it('returns an explicit no-feasible-plan result', () => {
    const r = optimizePlan(input(tasks, alts), { budget: inr(1), deadline: '2027-01-05' }, 'p');
    expect(r).toMatchObject({ outcome: 'no_feasible_plan', recommended: null });
    expect(r.candidates.every((c) => c.rank === null && c.rejected_reason)).toBe(true);
  });

  it('returns insufficient information when estimates are missing', () => {
    const r = optimizePlan(input([task('a', 10, undefined)], [alt('only', 'd1', [])]), constraints, 'p');
    expect(r.outcome).toBe('insufficient_information');
  });

  it('enumerates the cartesian product of decisions and discloses the search limit', () => {
    const many = [...alts, alt('d2-a', 'd2', []), alt('d2-b', 'd2', [{ task_id: 'a', add_cost_minor: 10 }])];
    expect(decisionsOf(many).map((d) => [d.decision, d.options.length])).toEqual([['d1', 3], ['d2', 2]]);
    const full = optimizePlan(input(tasks, many), constraints, 'p');
    expect(full.search).toMatchObject({ combinations_total: 6, evaluated: 6, exhaustive: true });
    expect(full.recommended!.selections).toEqual({ d1: 'mid', d2: 'd2-a' });
    const limited = optimizePlan(input(tasks, many), constraints, 'p', 2);
    expect(limited.search).toMatchObject({ combinations_total: 6, evaluated: 2, limit: 2, exhaustive: false });
    expect(limited.search.statement).toMatch(/limit 2 reached/);
    expect(limited.candidates).toHaveLength(2);
  });

  it('evaluates only the base schedule when there are no alternatives', () => {
    const r = optimizePlan(input(tasks), constraints, 'p');
    expect(r.search).toMatchObject({ decisions: 0, combinations_total: 1, evaluated: 1 });
    expect(r.recommended!.selections).toEqual({});
  });
});
