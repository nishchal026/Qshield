import { z } from 'zod';
import {
  CurrencyCodeSchema, IdSchema, LabelSchema, MigrationBudgetSchema, MigrationDeadlineSchema, NodeRefSchema,
  TenantScopeShape, TimestampSchema,
} from './common.js';
import { SupplierMigrationCommitmentSchema } from './events.js';
import { DetectedBlockerSchema } from './intelligence.js';

/*
 * Migration planning model (contract 1.4, additive). The older `MigrationTask` / `MigrationPlan` schemas express
 * money as a float `Money` and effort as fractional days; changing them would be breaking, so planning uses these
 * schemas instead and the old ones remain unchanged.
 *
 * Units: durations are whole elapsed calendar days (no business calendar, no holidays); money is integer MINOR units
 * of the plan currency (INR paise, …). A missing duration or cost is "not estimated", never 0.
 * Every estimate carries its provenance: user_estimate, fictional_demo (synthetic demonstration data) or
 * documented_assumption. Qshield never invents vendor costs or timelines.
 */

export const PLANNING_LIMITS = {
  tasks_per_plan: 200,
  predecessors_per_task: 50,
  alternatives_per_plan: 100,
  adjustments_per_alternative: 50,
  decisions_per_plan: 20,
  max_duration_days: 3650,
  /** Upper bound on alternative combinations the optimizer evaluates (bounded enumeration). */
  optimizer_max_combinations: 1000,
  simulation_max_overrides: 100,
  commitments: 500,
} as const;

export const EstimateSourceSchema = z.enum(['user_estimate', 'fictional_demo', 'documented_assumption']);
export const DurationDaysSchema = z.int().min(0).max(PLANNING_LIMITS.max_duration_days);
const MinorDelta = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const Notes = z.string().max(500);
const Selections = z.record(IdSchema, IdSchema).refine((r) => Object.keys(r).length <= PLANNING_LIMITS.decisions_per_plan, {
  message: `at most ${PLANNING_LIMITS.decisions_per_plan} decisions`,
});

export const PlanStatusSchema = z.enum(['draft', 'active', 'archived']);
export const PlanTaskStatusSchema = z.enum(['todo', 'in_progress', 'blocked', 'done', 'cancelled']);

/** A migration plan: planning start date, plan currency and the baseline choice for each decision. */
export const PlanningPlanSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  name: LabelSchema,
  /** Day 0 of the schedule. */
  planning_start: MigrationDeadlineSchema,
  /** Every task cost and alternative adjustment is in this currency; no conversion exists. */
  currency: CurrencyCodeSchema,
  status: PlanStatusSchema,
  /** decision_id -> alternative_id assumed by the baseline schedule. Decisions not listed use base estimates. */
  baseline_selections: Selections.optional(),
  /** True for synthetic demonstration plans (seed:demo). */
  fictional: z.boolean().optional(),
  notes: Notes.optional(),
  revision: z.int().min(1),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});

export const PlanningPlanCreateSchema = z.strictObject({
  id: IdSchema,
  name: LabelSchema,
  planning_start: MigrationDeadlineSchema,
  currency: CurrencyCodeSchema,
  status: PlanStatusSchema.optional(),
  baseline_selections: Selections.optional(),
  fictional: z.boolean().optional(),
  notes: Notes.optional(),
});

export const PlanningPlanUpdateSchema = z.strictObject({
  name: LabelSchema.optional(),
  planning_start: MigrationDeadlineSchema.optional(),
  status: PlanStatusSchema.optional(),
  baseline_selections: Selections.nullable().optional(),
  notes: Notes.nullable().optional(),
  expected_revision: z.int().min(1).optional(),
}).refine((b) => Object.keys(b).some((k) => k !== 'expected_revision'), { message: 'at least one field is required', path: ['(root)'] });

/** One schedulable unit of migration work. Predecessors must belong to the same plan. */
export const PlanTaskSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  plan_id: IdSchema,
  title: LabelSchema,
  /** What the task migrates (supplier, product version, crypto asset, business service). Used for supplier delays. */
  target: NodeRefSchema.optional(),
  /** Elapsed calendar days. 0 = milestone. Absent = not estimated. */
  duration_days: DurationDaysSchema.optional(),
  /** Absent = not estimated (never 0). Currency must equal the plan currency. */
  cost: MigrationBudgetSchema.optional(),
  depends_on: z.array(IdSchema).max(PLANNING_LIMITS.predecessors_per_task),
  estimate_source: EstimateSourceSchema,
  status: PlanTaskStatusSchema,
  notes: Notes.optional(),
});

export const PlanTaskCreateSchema = z.strictObject({
  id: IdSchema,
  title: LabelSchema,
  target: NodeRefSchema.optional(),
  duration_days: DurationDaysSchema.optional(),
  cost: MigrationBudgetSchema.optional(),
  depends_on: z.array(IdSchema).max(PLANNING_LIMITS.predecessors_per_task).optional(),
  estimate_source: EstimateSourceSchema,
  status: PlanTaskStatusSchema.optional(),
  notes: Notes.optional(),
});

export const PlanTaskUpdateSchema = z.strictObject({
  title: LabelSchema.optional(),
  target: NodeRefSchema.nullable().optional(),
  duration_days: DurationDaysSchema.nullable().optional(),
  cost: MigrationBudgetSchema.nullable().optional(),
  depends_on: z.array(IdSchema).max(PLANNING_LIMITS.predecessors_per_task).optional(),
  estimate_source: EstimateSourceSchema.optional(),
  status: PlanTaskStatusSchema.optional(),
  notes: Notes.nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required', path: ['(root)'] });

/** Change an alternative makes to one task's base estimates (deltas; the result must stay >= 0). */
export const AlternativeAdjustmentSchema = z.strictObject({
  task_id: IdSchema,
  add_duration_days: z.int().min(-PLANNING_LIMITS.max_duration_days).max(PLANNING_LIMITS.max_duration_days).optional(),
  add_cost_minor: MinorDelta.optional(),
});

export const AlternativeStrategySchema = z.enum(['delay', 'upgrade', 'replace', 'retain', 'accelerate', 'custom']);

/**
 * One option of a migration decision (e.g. how to handle a supplier). Alternatives sharing a `decision_id` are
 * mutually exclusive; the optimizer chooses exactly one per decision.
 */
export const MigrationAlternativeSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  plan_id: IdSchema,
  decision_id: IdSchema,
  decision_label: LabelSchema.optional(),
  label: LabelSchema,
  strategy: AlternativeStrategySchema,
  supplier_id: IdSchema.optional(),
  adjustments: z.array(AlternativeAdjustmentSchema).max(PLANNING_LIMITS.adjustments_per_alternative),
  estimate_source: EstimateSourceSchema,
  rationale: Notes.optional(),
});

export const MigrationAlternativeCreateSchema = MigrationAlternativeSchema.omit({ tenant_id: true, org_id: true, plan_id: true });

export const MigrationAlternativeUpdateSchema = z.strictObject({
  decision_label: LabelSchema.nullable().optional(),
  label: LabelSchema.optional(),
  adjustments: z.array(AlternativeAdjustmentSchema).max(PLANNING_LIMITS.adjustments_per_alternative).optional(),
  estimate_source: EstimateSourceSchema.optional(),
  rationale: Notes.nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required', path: ['(root)'] });

/** Supplier commitments reuse the existing integration contract. Submitted as claims (never self-verified). */
export const SupplierCommitmentCreateSchema = SupplierMigrationCommitmentSchema.omit({ tenant_id: true, org_id: true });

/* ---------- Scheduling, simulation and optimization results ---------- */

export const FeasibilitySchema = z.enum([
  'feasible', 'over_budget', 'deadline_exceeded', 'both_exceeded', 'insufficient_information', 'invalid_plan',
]);

export const PlanIssueSchema = z.strictObject({
  code: z.enum([
    'dependency_cycle', 'missing_predecessor', 'missing_duration', 'missing_cost', 'currency_mismatch',
    'negative_estimate', 'budget_not_configured', 'deadline_not_configured', 'unknown_alternative', 'empty_plan',
    'unknown_task', 'unknown_supplier',
  ]),
  task_id: IdSchema.nullable(),
  message: z.string().max(300),
});

export const ScheduledTaskSchema = z.strictObject({
  task_id: IdSchema,
  title: LabelSchema,
  duration_days: z.int().min(0).nullable(),
  cost_minor: z.int().min(0).nullable(),
  depends_on: z.array(IdSchema),
  /** Offsets in elapsed days from planning_start (null when the plan cannot be scheduled). */
  earliest_start: z.int().min(0).nullable(),
  earliest_finish: z.int().min(0).nullable(),
  latest_start: z.int().min(0).nullable(),
  latest_finish: z.int().min(0).nullable(),
  slack_days: z.int().min(0).nullable(),
  critical: z.boolean(),
  start_date: z.iso.date().nullable(),
  finish_date: z.iso.date().nullable(),
  /** Human-readable notes on applied alternatives, delays and overrides. */
  adjustments: z.array(z.string().max(200)).max(20),
});

export const PlanEvaluationSchema = z.strictObject({
  feasibility: FeasibilitySchema,
  currency: CurrencyCodeSchema,
  planning_start: z.iso.date(),
  budget_minor: z.int().min(0).nullable(),
  deadline: z.iso.date().nullable(),
  total_cost_minor: z.int().min(0).nullable(),
  total_duration_days: z.int().min(0).nullable(),
  completion_date: z.iso.date().nullable(),
  /** ceil(total_duration_days / 7); week 1 = days 1-7 after planning_start. */
  completion_week: z.int().min(0).nullable(),
  /** total cost - budget (positive = over budget). */
  budget_variance_minor: z.int().nullable(),
  /** completion date - deadline in days (positive = late). */
  deadline_variance_days: z.int().nullable(),
  /** One critical path in schedule order (ties broken by task id). */
  critical_path: z.array(IdSchema),
  /** Every zero-slack task (covers multiple critical paths). */
  critical_task_ids: z.array(IdSchema),
  selections: z.record(IdSchema, IdSchema),
  tasks: z.array(ScheduledTaskSchema),
  issues: z.array(PlanIssueSchema),
  explanation: z.array(z.string().max(400)).max(30),
});

export const SimulationRequestSchema = z.strictObject({
  /** decision_id -> alternative_id, or null to use the base estimates for that decision. Overrides the baseline. */
  alternative_selections: z.record(IdSchema, IdSchema.nullable()).optional(),
  /** Supplier slips: added to the duration of every task whose target resolves to the supplier. */
  supplier_delays: z.array(z.strictObject({ supplier_id: IdSchema, delay_days: DurationDaysSchema }))
    .max(PLANNING_LIMITS.simulation_max_overrides).optional(),
  task_overrides: z.array(z.strictObject({
    task_id: IdSchema,
    duration_days: DurationDaysSchema.optional(),
    cost_minor: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    depends_on: z.array(IdSchema).max(PLANNING_LIMITS.predecessors_per_task).optional(),
  })).max(PLANNING_LIMITS.simulation_max_overrides).optional(),
  /** Scenario budget; currency must equal the plan currency. */
  budget: MigrationBudgetSchema.optional(),
  deadline: MigrationDeadlineSchema.optional(),
});

export const OptimizationRequestSchema = z.strictObject({
  budget: MigrationBudgetSchema.optional(),
  deadline: MigrationDeadlineSchema.optional(),
});

export const OptimizationCandidateSchema = z.strictObject({
  rank: z.int().min(1).nullable(),
  selections: z.record(IdSchema, IdSchema),
  labels: z.array(LabelSchema),
  feasibility: FeasibilitySchema,
  total_cost_minor: z.int().min(0).nullable(),
  total_duration_days: z.int().min(0).nullable(),
  completion_date: z.iso.date().nullable(),
  completion_week: z.int().min(0).nullable(),
  budget_variance_minor: z.int().nullable(),
  deadline_variance_days: z.int().nullable(),
  critical_path: z.array(IdSchema),
  /** Why the candidate is not recommended (null for feasible candidates). */
  rejected_reason: z.string().max(300).nullable(),
});

export const OptimizationResultSchema = z.strictObject({
  mode: z.literal('real'),
  plan_id: IdSchema,
  generated_at: TimestampSchema,
  objective: z.literal('minimize_total_cost_then_completion'),
  outcome: z.enum(['feasible_found', 'no_feasible_plan', 'insufficient_information', 'invalid_plan']),
  constraints: z.strictObject({ budget_minor: z.int().min(0).nullable(), currency: CurrencyCodeSchema, deadline: z.iso.date().nullable() }),
  search: z.strictObject({
    decisions: z.int().min(0),
    combinations_total: z.int().min(0),
    evaluated: z.int().min(0),
    limit: z.int().min(1),
    /** True when every combination of the stored alternatives was evaluated. */
    exhaustive: z.boolean(),
    statement: z.string().max(400),
  }),
  recommended: OptimizationCandidateSchema.nullable(),
  candidates: z.array(OptimizationCandidateSchema).max(50),
  explanation: z.array(z.string().max(400)).max(30),
});

export const SimulationResultSchema = z.strictObject({
  mode: z.literal('real'),
  plan_id: IdSchema,
  generated_at: TimestampSchema,
  /** Simulation never writes: the stored plan, tasks and alternatives are unchanged. */
  persisted: z.literal(false),
  baseline: PlanEvaluationSchema,
  scenario: PlanEvaluationSchema,
  comparison: z.strictObject({
    cost_delta_minor: z.int().nullable(),
    completion_delta_days: z.int().nullable(),
    critical_path_changed: z.boolean(),
    critical_path_added: z.array(IdSchema),
    critical_path_removed: z.array(IdSchema),
    feasibility_changed: z.boolean(),
  }),
  affected: z.strictObject({
    task_ids: z.array(IdSchema),
    supplier_ids: z.array(IdSchema),
    /** Modeled downstream dependencies of the changed suppliers (from the dependency graph). */
    dependencies: z.array(NodeRefSchema).max(500),
    business_service_ids: z.array(IdSchema).max(500),
  }),
  /** Blockers present in the scenario but not in the baseline (e.g. a commitment now after the deadline). */
  new_blockers: z.array(DetectedBlockerSchema).max(50),
  recommended: OptimizationCandidateSchema.nullable(),
  explanation: z.array(z.string().max(400)).max(30),
});

export type PlanningPlan = z.infer<typeof PlanningPlanSchema>;
export type PlanningPlanCreate = z.infer<typeof PlanningPlanCreateSchema>;
export type PlanningPlanUpdate = z.infer<typeof PlanningPlanUpdateSchema>;
export type PlanTask = z.infer<typeof PlanTaskSchema>;
export type PlanTaskCreate = z.infer<typeof PlanTaskCreateSchema>;
export type PlanTaskUpdate = z.infer<typeof PlanTaskUpdateSchema>;
export type MigrationAlternative = z.infer<typeof MigrationAlternativeSchema>;
export type MigrationAlternativeCreate = z.infer<typeof MigrationAlternativeCreateSchema>;
export type MigrationAlternativeUpdate = z.infer<typeof MigrationAlternativeUpdateSchema>;
export type SupplierCommitmentCreate = z.infer<typeof SupplierCommitmentCreateSchema>;
export type Feasibility = z.infer<typeof FeasibilitySchema>;
export type PlanIssue = z.infer<typeof PlanIssueSchema>;
export type ScheduledTask = z.infer<typeof ScheduledTaskSchema>;
export type PlanEvaluation = z.infer<typeof PlanEvaluationSchema>;
export type SimulationRequest = z.infer<typeof SimulationRequestSchema>;
export type OptimizationRequest = z.infer<typeof OptimizationRequestSchema>;
export type OptimizationCandidate = z.infer<typeof OptimizationCandidateSchema>;
export type OptimizationResult = z.infer<typeof OptimizationResultSchema>;
export type SimulationResult = z.infer<typeof SimulationResultSchema>;
