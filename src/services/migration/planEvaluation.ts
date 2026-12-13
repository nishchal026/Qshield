import type {
  MigrationAlternative, MigrationBudget, PlanEvaluation, PlanIssue, PlanTask, PlanningPlan, ScheduledTask,
  SimulationRequest,
} from '../../contracts/index.js';
import { criticalPath } from './criticalPath.js';

/** Calendar helpers on ISO dates (UTC, elapsed days). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function formatMinor(amount: number, currency: string): string {
  const major = amount / 100;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return `${currency} ${new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(major)}`;
}

export interface PlanInput {
  plan: PlanningPlan;
  tasks: PlanTask[];
  alternatives: MigrationAlternative[];
  /** Resolves a task target to the supplier responsible for it (or null). */
  supplierOfTask: (task: PlanTask) => string | null;
}

/** Scenario modifications (already validated against the plan by the caller). */
export interface Scenario {
  /** decision_id -> alternative_id (null = base estimates). Applied on top of the plan's baseline selections. */
  selections?: Record<string, string | null> | undefined;
  supplierDelays?: SimulationRequest['supplier_delays'];
  taskOverrides?: SimulationRequest['task_overrides'];
  budget: MigrationBudget | null;
  deadline: string | null;
}

interface WorkTask { task: PlanTask; duration: number | null; cost: number | null; depends_on: string[]; notes: string[] }

export function resolveSelections(input: PlanInput, requested?: Record<string, string | null>): Record<string, string> {
  const merged: Record<string, string | null> = { ...(input.plan.baseline_selections ?? {}), ...(requested ?? {}) };
  const out: Record<string, string> = {};
  for (const k of Object.keys(merged).sort()) { const v = merged[k]; if (v) out[k] = v; }
  return out;
}

/**
 * Evaluates one plan variant: applies alternatives, supplier delays and task overrides to copies of the tasks
 * (nothing is persisted), schedules them with CPM, totals cost and classifies feasibility. Deterministic.
 */
export function evaluatePlan(input: PlanInput, scenario: Scenario): PlanEvaluation {
  const { plan } = input;
  const issues: PlanIssue[] = [];
  const issue = (code: PlanIssue['code'], message: string, taskId: string | null = null) => issues.push({ code, task_id: taskId, message: message.slice(0, 300) });

  const active = input.tasks.filter((t) => t.status !== 'cancelled').sort((a, b) => a.id.localeCompare(b.id));
  const cancelled = new Set(input.tasks.filter((t) => t.status === 'cancelled').map((t) => t.id));
  const work = new Map<string, WorkTask>(active.map((t) => [t.id, {
    task: t, duration: t.duration_days ?? null, cost: t.cost ? t.cost.amount_minor : null,
    depends_on: t.depends_on.filter((d) => !cancelled.has(d)), notes: [],
  }]));
  for (const t of active) if (t.cost && t.cost.currency !== plan.currency) issue('currency_mismatch', `Task ${t.id} cost is in ${t.cost.currency}; the plan currency is ${plan.currency}.`, t.id);

  // 1. Alternatives (deltas on base estimates).
  const selections = resolveSelections(input, scenario.selections);
  const altById = new Map(input.alternatives.map((a) => [a.id, a]));
  for (const [decision, altId] of Object.entries(selections)) {
    const alt = altById.get(altId);
    if (!alt || alt.decision_id !== decision) { issue('unknown_alternative', `Selection for decision ${decision} does not name one of its alternatives.`); continue; }
    for (const adj of alt.adjustments) {
      const w = work.get(adj.task_id);
      if (!w) { issue('unknown_task', `Alternative ${alt.id} adjusts task ${adj.task_id}, which is not an active task of the plan.`, adj.task_id); continue; }
      if (adj.add_duration_days) {
        if (w.duration === null) w.notes.push(`${alt.label}: duration change not applied (no base estimate)`);
        else { w.duration += adj.add_duration_days; w.notes.push(`${alt.label}: ${adj.add_duration_days > 0 ? '+' : ''}${adj.add_duration_days} days`); }
      }
      if (adj.add_cost_minor) {
        if (w.cost === null) w.notes.push(`${alt.label}: cost change not applied (no base estimate)`);
        else { w.cost += adj.add_cost_minor; w.notes.push(`${alt.label}: cost ${adj.add_cost_minor > 0 ? '+' : ''}${formatMinor(adj.add_cost_minor, plan.currency)}`); }
      }
    }
  }
  // 2. Supplier delays.
  for (const d of scenario.supplierDelays ?? []) {
    for (const w of work.values()) {
      if (input.supplierOfTask(w.task) !== d.supplier_id || d.delay_days === 0) continue;
      if (w.duration === null) { w.notes.push(`Supplier delay not applied (no base estimate)`); continue; }
      w.duration += d.delay_days;
      w.notes.push(`Supplier ${d.supplier_id} delay: +${d.delay_days} days`);
    }
  }
  // 3. Task overrides (absolute values).
  for (const o of scenario.taskOverrides ?? []) {
    const w = work.get(o.task_id);
    if (!w) { issue('unknown_task', `Override references task ${o.task_id}, which is not an active task of the plan.`, o.task_id); continue; }
    if (o.duration_days !== undefined) { w.duration = o.duration_days; w.notes.push(`Duration override: ${o.duration_days} days`); }
    if (o.cost_minor !== undefined) { w.cost = o.cost_minor; w.notes.push(`Cost override: ${formatMinor(o.cost_minor, plan.currency)}`); }
    if (o.depends_on !== undefined) { w.depends_on = o.depends_on.filter((d) => !cancelled.has(d)); w.notes.push(`Predecessors override: ${o.depends_on.join(', ') || 'none'}`); }
  }

  for (const w of work.values()) {
    if (w.duration !== null && w.duration < 0) issue('negative_estimate', `Task ${w.task.id} duration becomes negative after adjustments.`, w.task.id);
    if (w.cost !== null && w.cost < 0) issue('negative_estimate', `Task ${w.task.id} cost becomes negative after adjustments.`, w.task.id);
    if (w.duration === null) issue('missing_duration', `Task ${w.task.id} has no duration estimate.`, w.task.id);
    if (w.cost === null) issue('missing_cost', `Task ${w.task.id} has no cost estimate.`, w.task.id);
    for (const d of w.depends_on) if (!work.has(d)) issue('missing_predecessor', `Task ${w.task.id} depends on ${d}, which is not an active task of the plan.`, w.task.id);
    if (w.depends_on.includes(w.task.id)) issue('dependency_cycle', `Task ${w.task.id} depends on itself.`, w.task.id);
  }
  if (!work.size) issue('empty_plan', 'The plan has no active tasks.');

  const budget = scenario.budget;
  const deadline = scenario.deadline;
  if (!budget) issue('budget_not_configured', 'No migration budget is configured.');
  else if (budget.currency !== plan.currency) issue('currency_mismatch', `The budget is in ${budget.currency}; the plan is in ${plan.currency}. No currency conversion is performed.`);
  if (!deadline) issue('deadline_not_configured', 'No migration deadline is configured.');

  // Schedule (only when every duration is known and non-negative).
  const durationsKnown = [...work.values()].every((w) => w.duration !== null && w.duration >= 0);
  const structural = issues.some((i) => ['missing_predecessor', 'dependency_cycle', 'unknown_alternative', 'unknown_task', 'negative_estimate'].includes(i.code)
    || (i.code === 'currency_mismatch' && i.task_id !== null));
  let cpm: ReturnType<typeof criticalPath> | null = null;
  if (durationsKnown && !structural && work.size) {
    cpm = criticalPath([...work.values()].map((w) => ({ id: w.task.id, duration: w.duration!, depends_on: w.depends_on })));
    if (!cpm.ok) issue(cpm.reason === 'dependency_cycle' ? 'dependency_cycle' : 'missing_predecessor', `Tasks ${cpm.task_ids.join(', ')} form a dependency cycle; the plan cannot be scheduled.`);
  }
  const scheduled = cpm?.ok ? cpm : null;
  const costsKnown = [...work.values()].every((w) => w.cost !== null && w.cost >= 0);
  const totalCost = costsKnown && work.size ? [...work.values()].reduce((s, w) => s + w.cost!, 0) : null;
  const totalDuration = scheduled ? scheduled.duration : null;
  const completion = totalDuration === null ? null : addDays(plan.planning_start, totalDuration);
  const budgetComparable = budget && budget.currency === plan.currency;
  const budgetVariance = totalCost !== null && budgetComparable ? totalCost - budget.amount_minor : null;
  const deadlineVariance = completion !== null && deadline ? daysBetween(deadline, completion) : null;

  const invalid = structural || (cpm !== null && !cpm.ok);
  let feasibility: PlanEvaluation['feasibility'];
  if (invalid) feasibility = 'invalid_plan';
  else if (budgetVariance === null || deadlineVariance === null) feasibility = 'insufficient_information';
  else if (budgetVariance > 0 && deadlineVariance > 0) feasibility = 'both_exceeded';
  else if (budgetVariance > 0) feasibility = 'over_budget';
  else if (deadlineVariance > 0) feasibility = 'deadline_exceeded';
  else feasibility = 'feasible';

  const tasks: ScheduledTask[] = [...work.values()].map((w) => {
    const r = scheduled?.tasks.get(w.task.id);
    return {
      task_id: w.task.id, title: w.task.title, duration_days: w.duration !== null && w.duration >= 0 ? w.duration : null,
      cost_minor: w.cost !== null && w.cost >= 0 ? w.cost : null, depends_on: [...w.depends_on].sort(),
      earliest_start: r?.earliest_start ?? null, earliest_finish: r?.earliest_finish ?? null,
      latest_start: r?.latest_start ?? null, latest_finish: r?.latest_finish ?? null, slack_days: r?.slack ?? null,
      critical: r?.critical ?? false,
      start_date: r ? addDays(plan.planning_start, r.earliest_start) : null,
      finish_date: r ? addDays(plan.planning_start, r.earliest_finish) : null,
      adjustments: w.notes.slice(0, 20),
    };
  });
  const order = scheduled ? new Map(scheduled.order.map((id, i) => [id, i])) : null;
  if (order) tasks.sort((a, b) => order.get(a.task_id)! - order.get(b.task_id)!);

  const fmt = (n: number) => formatMinor(n, plan.currency);
  const explanation: string[] = [];
  if (scheduled) {
    explanation.push(`Critical path ${scheduled.critical_path.join(' -> ')}: ${totalDuration} elapsed days from ${plan.planning_start} (unlimited parallel resources assumed).`);
    explanation.push(`Projected completion ${completion} (week ${Math.ceil(totalDuration! / 7)})${deadline ? `; deadline ${deadline}: ${deadlineVariance! > 0 ? `${deadlineVariance} days late` : `${-deadlineVariance!} days to spare`}` : '; no deadline configured'}.`);
  }
  if (totalCost !== null) {
    explanation.push(`Total estimated cost ${fmt(totalCost)}${budgetComparable ? `; budget ${fmt(budget.amount_minor)}: ${budgetVariance! > 0 ? `over by ${fmt(budgetVariance!)}` : `within budget by ${fmt(-budgetVariance!)}`}` : ''}.`);
  }
  const outcome: Record<PlanEvaluation['feasibility'], string> = {
    feasible: 'Feasible: within both budget and deadline.',
    over_budget: 'Over budget: the deadline is met but the cost exceeds the budget.',
    deadline_exceeded: 'Deadline exceeded: the cost is within budget but completion is after the deadline.',
    both_exceeded: 'Both constraints exceeded.',
    insufficient_information: 'Insufficient information: missing estimates or constraints prevent a feasibility verdict.',
    invalid_plan: 'Invalid plan: the task graph cannot be scheduled as given.',
  };
  explanation.push(outcome[feasibility]);
  for (const i of issues.slice(0, 10)) explanation.push(i.message);

  return {
    feasibility, currency: plan.currency, planning_start: plan.planning_start,
    budget_minor: budget && budgetComparable ? budget.amount_minor : null, deadline,
    total_cost_minor: totalCost, total_duration_days: totalDuration, completion_date: completion,
    completion_week: totalDuration === null ? null : Math.ceil(totalDuration / 7),
    budget_variance_minor: budgetVariance, deadline_variance_days: deadlineVariance,
    critical_path: scheduled?.critical_path ?? [], critical_task_ids: scheduled?.critical_task_ids ?? [],
    selections, tasks, issues, explanation: explanation.slice(0, 30).map((e) => e.slice(0, 400)),
  };
}
