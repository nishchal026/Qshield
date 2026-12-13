import {
  PLANNING_LIMITS, type AccessContext, type MigrationAlternative, type MigrationBlockerReport, type MigrationBudget,
  type NodeRef, type OptimizationCandidate, type OptimizationRequest, type OptimizationResult, type PlanEvaluation,
  type PlanTask, type PlanningPlan, type SimulationRequest, type SimulationResult,
} from '../../contracts/index.js';
import { ApiError } from '../../middleware/errors.js';
import type { CriticalPathAnalyzer } from '../boundaries.js';
import { loadOrgData, supplierOfAsset, type IntelligenceDeps, type OrgData } from '../intelligence/context.js';
import { blockerReport, detectBlockers } from '../intelligence/migrationBlockers.js';
import { blastRadius, buildRiskModel, type RiskModel } from '../intelligence/riskPropagation.js';
import { evaluatePlan, formatMinor, type PlanInput, type Scenario } from './planEvaluation.js';

const FEAS_ORDER: Record<PlanEvaluation['feasibility'], number> = {
  feasible: 0, over_budget: 1, deadline_exceeded: 2, both_exceeded: 3, insufficient_information: 4, invalid_plan: 5,
};

export function decisionsOf(alternatives: MigrationAlternative[]): { decision: string; options: MigrationAlternative[] }[] {
  const map = new Map<string, MigrationAlternative[]>();
  for (const a of alternatives) map.set(a.decision_id, [...(map.get(a.decision_id) ?? []), a]);
  return [...map.keys()].sort().map((decision) => ({ decision, options: map.get(decision)!.sort((a, b) => a.id.localeCompare(b.id)) }));
}

function rejectedReason(ev: PlanEvaluation): string | null {
  const fmt = (n: number) => formatMinor(n, ev.currency);
  switch (ev.feasibility) {
    case 'feasible': return null;
    case 'over_budget': return `Over budget by ${fmt(ev.budget_variance_minor!)}.`;
    case 'deadline_exceeded': return `Completes ${ev.deadline_variance_days} days after the deadline.`;
    case 'both_exceeded': return `Over budget by ${fmt(ev.budget_variance_minor!)} and ${ev.deadline_variance_days} days late.`;
    default: return (ev.issues.find((i) => i.code !== 'budget_not_configured' && i.code !== 'deadline_not_configured') ?? ev.issues[0])?.message ?? ev.feasibility;
  }
}

function candidate(ev: PlanEvaluation, labels: string[]): OptimizationCandidate {
  return {
    rank: null, selections: ev.selections, labels, feasibility: ev.feasibility, total_cost_minor: ev.total_cost_minor,
    total_duration_days: ev.total_duration_days, completion_date: ev.completion_date, completion_week: ev.completion_week,
    budget_variance_minor: ev.budget_variance_minor, deadline_variance_days: ev.deadline_variance_days,
    critical_path: ev.critical_path, rejected_reason: rejectedReason(ev),
  };
}

/**
 * Bounded deterministic enumeration: every combination of one alternative per decision, in lexicographic order of
 * (decision id, alternative id), up to `limit`. Objective: minimise total cost among feasible candidates; ties by
 * completion (fewer days), then by selection key. Optimal only within the evaluated search space.
 */
export function optimizePlan(input: PlanInput, base: Omit<Scenario, 'selections'>, planId: string, limit: number = PLANNING_LIMITS.optimizer_max_combinations, now = new Date()): OptimizationResult {
  const decisions = decisionsOf(input.alternatives);
  let total = 1;
  for (const d of decisions) total = Math.min(Number.MAX_SAFE_INTEGER, total * d.options.length);
  const evaluated: { ev: PlanEvaluation; labels: string[]; key: string }[] = [];
  const counter = decisions.map(() => 0);
  const count = Math.min(total, limit);
  for (let n = 0; n < count; n++) {
    const selections: Record<string, string> = {};
    const labels: string[] = [];
    decisions.forEach((d, i) => { const alt = d.options[counter[i]!]!; selections[d.decision] = alt.id; labels.push(alt.label); });
    // Each decision is resolved explicitly, so a candidate never inherits the baseline selection.
    const ev = evaluatePlan({ ...input, plan: { ...input.plan, baseline_selections: {} } }, { ...base, selections });
    evaluated.push({ ev, labels, key: JSON.stringify(selections) });
    for (let i = decisions.length - 1; i >= 0; i--) { counter[i]!++; if (counter[i]! < decisions[i]!.options.length) break; counter[i] = 0; }
  }
  const sorted = evaluated.sort((a, b) => FEAS_ORDER[a.ev.feasibility] - FEAS_ORDER[b.ev.feasibility]
    || (a.ev.total_cost_minor ?? Number.MAX_SAFE_INTEGER) - (b.ev.total_cost_minor ?? Number.MAX_SAFE_INTEGER)
    || (a.ev.total_duration_days ?? Number.MAX_SAFE_INTEGER) - (b.ev.total_duration_days ?? Number.MAX_SAFE_INTEGER)
    || a.key.localeCompare(b.key));
  let rank = 0;
  const candidates = sorted.map((e) => ({ ...candidate(e.ev, e.labels), rank: e.ev.feasibility === 'feasible' ? ++rank : null }));
  const feasible = candidates.filter((c) => c.feasibility === 'feasible');
  const outcome: OptimizationResult['outcome'] = feasible.length ? 'feasible_found'
    : candidates.every((c) => c.feasibility === 'invalid_plan') ? 'invalid_plan'
      : candidates.some((c) => c.feasibility === 'insufficient_information') ? 'insufficient_information' : 'no_feasible_plan';
  const exhaustive = count === total;
  const statement = decisions.length
    ? `Evaluated ${count} of ${total} combination(s) of ${decisions.length} decision(s) built from the plan's stored alternatives${exhaustive ? ' (exhaustive within this search space)' : ` (limit ${limit} reached; the remaining combinations were not evaluated)`}. Results are optimal only within this search space.`
    : 'The plan has no alternatives; only the base schedule was evaluated.';
  const recommended = feasible[0] ?? null;
  const currency = input.plan.currency;
  const explanation = [
    'Objective: minimise total migration cost among feasible plans; ties broken by earlier completion.',
    statement,
    recommended
      ? `Recommended: ${recommended.labels.join(' + ') || 'base plan'} at ${formatMinor(recommended.total_cost_minor!, currency)}, completing ${recommended.completion_date} (week ${recommended.completion_week}).`
      : outcome === 'no_feasible_plan' ? 'No evaluated combination meets both the budget and the deadline.'
        : outcome === 'insufficient_information' ? 'No feasible plan was found and some combinations lack estimates or constraints, so feasibility cannot be concluded.'
          : 'Every evaluated combination is an invalid plan.',
    ...candidates.filter((c) => c.rejected_reason).slice(0, 10).map((c) => `${c.labels.join(' + ') || 'Base plan'}: ${c.rejected_reason}`),
  ];
  return {
    mode: 'real', plan_id: planId, generated_at: now.toISOString(), objective: 'minimize_total_cost_then_completion', outcome,
    constraints: { budget_minor: base.budget && base.budget.currency === currency ? base.budget.amount_minor : null, currency, deadline: base.deadline },
    search: { decisions: decisions.length, combinations_total: total, evaluated: count, limit, exhaustive, statement },
    recommended, candidates: candidates.slice(0, 50), explanation: explanation.map((e) => e.slice(0, 400)).slice(0, 30),
  };
}

export interface LoadedPlan { plan: PlanningPlan; input: PlanInput; data: OrgData; model: RiskModel }

/**
 * Migration engine: schedules (CPM), simulates scenarios and optimizes alternatives for a stored plan. Reads only;
 * simulation and optimization never write. Implements CriticalPathAnalyzer. The older ImpactSimulator /
 * MigrationOptimizer boundary signatures use the float-money MigrationPlan / ImpactSimulation contracts; this
 * service provides their capability over the integer planning model instead (docs/MIGRATION_ENGINE.md).
 */
export class MigrationEngineService implements CriticalPathAnalyzer {
  constructor(private readonly deps: IntelligenceDeps) {}

  load(ctx: AccessContext, planId: string): LoadedPlan {
    const plan = this.deps.migration.requirePlan(ctx, planId);
    const data = loadOrgData(this.deps, ctx);
    const productSupplier = new Map(data.products.map((p) => [p.id, p.supplier_id]));
    const assets = new Map(data.assets.map((a) => [a.id, a]));
    const supplierOfTask = (t: PlanTask): string | null => {
      const target = t.target;
      if (!target) return null;
      if (target.kind === 'supplier') return target.id;
      if (target.kind === 'product_version') return productSupplier.get(target.id) ?? null;
      if (target.kind === 'crypto_asset') { const a = assets.get(target.id); return a ? supplierOfAsset(a, productSupplier).supplier : null; }
      return null;
    };
    const input: PlanInput = { plan, tasks: this.deps.migration.listTasks(ctx, planId), alternatives: this.deps.migration.listAlternatives(ctx, planId), supplierOfTask };
    return { plan, input, data, model: buildRiskModel(data) };
  }

  private orgConstraints(data: OrgData): { budget: MigrationBudget | null; deadline: string | null } {
    return { budget: data.organization?.migration_budget ?? null, deadline: data.organization?.migration_deadline ?? null };
  }

  schedule(ctx: AccessContext, planId: string): { plan: PlanningPlan; evaluation: PlanEvaluation } {
    const l = this.load(ctx, planId);
    return { plan: l.plan, evaluation: evaluatePlan(l.input, this.orgConstraints(l.data)) };
  }

  async criticalPath(ctx: AccessContext, planId: string): Promise<string[]> {
    return this.schedule(ctx, planId).evaluation.critical_path;
  }

  private checkBudget(plan: PlanningPlan, budget: MigrationBudget | undefined): void {
    if (budget && budget.currency !== plan.currency) {
      throw new ApiError(422, 'currency_mismatch', 'The scenario budget currency must equal the plan currency; no currency conversion is performed.');
    }
  }

  optimize(ctx: AccessContext, planId: string, req: OptimizationRequest = {}): OptimizationResult {
    const l = this.load(ctx, planId);
    this.checkBudget(l.plan, req.budget);
    const org = this.orgConstraints(l.data);
    return optimizePlan(l.input, { budget: req.budget ?? org.budget, deadline: req.deadline ?? org.deadline }, planId);
  }

  /** Validates scenario references against the plan; errors never echo submitted values. */
  private validateScenario(l: LoadedPlan, req: SimulationRequest): void {
    this.checkBudget(l.plan, req.budget);
    const decisions = new Map(decisionsOf(l.input.alternatives).map((d) => [d.decision, new Set(d.options.map((o) => o.id))]));
    for (const [decision, alt] of Object.entries(req.alternative_selections ?? {})) {
      if (!decisions.has(decision) || (alt !== null && !decisions.get(decision)!.has(alt))) {
        throw new ApiError(422, 'invalid_reference', 'alternative_selections must map decisions of this plan to their own alternatives (or null).');
      }
    }
    const suppliers = new Set(l.data.suppliers.map((s) => s.id));
    if ((req.supplier_delays ?? []).some((d) => !suppliers.has(d.supplier_id))) throw new ApiError(422, 'invalid_reference', 'supplier_delays reference a supplier that was not found.');
    if (new Set((req.supplier_delays ?? []).map((d) => d.supplier_id)).size !== (req.supplier_delays ?? []).length) {
      throw new ApiError(400, 'validation_failed', 'Request validation failed.', [{ path: 'supplier_delays', reason: 'at most one delay per supplier' }]);
    }
    const tasks = new Set(l.input.tasks.filter((t) => t.status !== 'cancelled').map((t) => t.id));
    const overrides = req.task_overrides ?? [];
    if (overrides.some((o) => !tasks.has(o.task_id) || (o.depends_on ?? []).some((d) => !tasks.has(d)))) {
      throw new ApiError(422, 'invalid_reference', 'task_overrides reference a task that is not an active task of this plan.');
    }
    if (new Set(overrides.map((o) => o.task_id)).size !== overrides.length) {
      throw new ApiError(400, 'validation_failed', 'Request validation failed.', [{ path: 'task_overrides', reason: 'at most one override per task' }]);
    }
  }

  simulate(ctx: AccessContext, planId: string, req: SimulationRequest, now = new Date()): SimulationResult {
    const l = this.load(ctx, planId);
    this.validateScenario(l, req);
    const org = this.orgConstraints(l.data);
    const baseline = evaluatePlan(l.input, org);
    const scenarioBase = { budget: req.budget ?? org.budget, deadline: req.deadline ?? org.deadline, supplierDelays: req.supplier_delays, taskOverrides: req.task_overrides };
    const scenario = evaluatePlan(l.input, { ...scenarioBase, selections: req.alternative_selections });

    const baseTasks = new Map(baseline.tasks.map((t) => [t.task_id, t]));
    const changedTasks = scenario.tasks.filter((t) => {
      const b = baseTasks.get(t.task_id);
      return !b || b.duration_days !== t.duration_days || b.cost_minor !== t.cost_minor || b.depends_on.join() !== t.depends_on.join();
    }).map((t) => t.task_id).sort();
    const altById = new Map(l.input.alternatives.map((a) => [a.id, a]));
    const suppliers = new Set<string>((req.supplier_delays ?? []).filter((d) => d.delay_days > 0).map((d) => d.supplier_id));
    for (const [decision, altId] of Object.entries({ ...baseline.selections, ...scenario.selections })) {
      if (baseline.selections[decision] === scenario.selections[decision]) continue;
      for (const id of [baseline.selections[decision], scenario.selections[decision]]) { const s = id ? altById.get(id)?.supplier_id : undefined; if (s) suppliers.add(s); }
    }
    const taskById = new Map(l.input.tasks.map((t) => [t.id, t]));
    for (const id of changedTasks) { const s = taskById.get(id) ? l.input.supplierOfTask(taskById.get(id)!) : null; if (s) suppliers.add(s); }
    const deps = new Map<string, NodeRef>();
    const services = new Set<string>();
    for (const s of [...suppliers].sort()) {
      if (!l.model.graph.nodes.has(`supplier:${s}`)) continue;
      const br = blastRadius(l.model, { kind: 'supplier', id: s });
      for (const a of br.affected) deps.set(`${a.node.kind}:${a.node.id}`, a.node);
      for (const svc of br.business_services) services.add(svc.id);
    }

    const today = now.toISOString().slice(0, 10);
    const blockersFor = (ev: PlanEvaluation, deadline: string | null, budget: MigrationBudget | null) =>
      detectBlockers(l.model, { deadline, budgetConfigured: budget !== null, today, plan: { input: l.input, evaluation: ev } });
    const baseIds = new Set(blockersFor(baseline, org.deadline, org.budget).map((b) => b.id));
    const newBlockers = blockersFor(scenario, scenarioBase.deadline, scenarioBase.budget).filter((b) => !baseIds.has(b.id)).slice(0, 50);

    const recommended = optimizePlan(l.input, scenarioBase, planId, PLANNING_LIMITS.optimizer_max_combinations, now).recommended;
    const cp = (ev: PlanEvaluation) => new Set(ev.critical_path);
    const added = scenario.critical_path.filter((id) => !cp(baseline).has(id));
    const removed = baseline.critical_path.filter((id) => !cp(scenario).has(id));
    const costDelta = scenario.total_cost_minor !== null && baseline.total_cost_minor !== null ? scenario.total_cost_minor - baseline.total_cost_minor : null;
    const timeDelta = scenario.total_duration_days !== null && baseline.total_duration_days !== null ? scenario.total_duration_days - baseline.total_duration_days : null;
    const fmt = (n: number) => formatMinor(Math.abs(n), l.plan.currency);
    const explanation = [
      `Scenario result: ${scenario.feasibility.replace(/_/g, ' ')} (baseline: ${baseline.feasibility.replace(/_/g, ' ')}).`,
      ...(costDelta === null ? [] : [`Cost ${costDelta === 0 ? 'unchanged' : `${costDelta > 0 ? 'increases' : 'decreases'} by ${fmt(costDelta)}`} versus baseline.`]),
      ...(timeDelta === null ? [] : [`Completion ${timeDelta === 0 ? 'unchanged' : `${Math.abs(timeDelta)} days ${timeDelta > 0 ? 'later' : 'earlier'}`} versus baseline.`]),
      ...(added.length || removed.length ? [`Critical path changed: ${scenario.critical_path.join(' -> ')}.`] : []),
      ...(newBlockers.length ? [`${newBlockers.length} new blocker(s): ${newBlockers.map((b) => b.code).join(', ')}.`] : []),
      ...(recommended ? [`Recommended under these conditions: ${recommended.labels.join(' + ') || 'base plan'}.`] : ['No feasible alternative exists under these conditions.']),
      ...scenario.explanation,
      'This is a modeled what-if projection from the stored estimates; nothing was saved and the stored plan is unchanged.',
    ];
    return {
      mode: 'real', plan_id: planId, generated_at: now.toISOString(), persisted: false, baseline, scenario,
      comparison: {
        cost_delta_minor: costDelta, completion_delta_days: timeDelta,
        critical_path_changed: added.length > 0 || removed.length > 0 || scenario.critical_path.join() !== baseline.critical_path.join(),
        critical_path_added: added, critical_path_removed: removed, feasibility_changed: scenario.feasibility !== baseline.feasibility,
      },
      affected: { task_ids: changedTasks, supplier_ids: [...suppliers].sort(), dependencies: [...deps.values()].slice(0, 500), business_service_ids: [...services].sort().slice(0, 500) },
      new_blockers: newBlockers, recommended, explanation: explanation.map((e) => e.slice(0, 400)).slice(0, 30),
    };
  }

  blockers(ctx: AccessContext, planId: string | undefined, now = new Date()): MigrationBlockerReport {
    const data = planId ? undefined : loadOrgData(this.deps, ctx);
    const l = planId ? this.load(ctx, planId) : undefined;
    const d = l?.data ?? data!;
    const model = l?.model ?? buildRiskModel(d);
    const org = this.orgConstraints(d);
    const evaluation = l ? evaluatePlan(l.input, org) : undefined;
    const list = detectBlockers(model, { deadline: org.deadline, budgetConfigured: org.budget !== null, today: now.toISOString().slice(0, 10), plan: l && evaluation ? { input: l.input, evaluation } : undefined });
    return blockerReport(list, planId ?? null, d.truncated, now);
  }
}
