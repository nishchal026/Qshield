# Migration Engine (Phase 02): planning, critical path, Impact Simulation, optimization

Source: `src/contracts/migration.ts`, migration **v4** in `src/db/database.ts`,
`src/repositories/sqliteMigrationRepository.ts`, `src/services/migration/{criticalPath,planEvaluation,migrationEngine}.ts`,
`src/routes/v1/migration.ts`.

## Data model (Stage D)

Tables (each keyed `(tenant_id, org_id, id)`, validated contract document in `doc`, composite FKs within scope):
`migration_plans` (with `revision`), `migration_tasks`, `migration_alternatives`, `supplier_commitments`.
Manual rollback is documented in the migration comment. No DELETE: tasks are `cancelled`, plans `archived`.

- **Plan**: name, `planning_start` (date), currency (INR/USD/EUR/GBP), status, `baseline_selections`
  (decision → alternative used by the stored baseline), `fictional`, notes, revision (optimistic `expected_revision` → 409).
- **Task**: title, optional target (any node), `duration_days` (integer elapsed days), `cost` (integer minor units +
  currency), `depends_on` (predecessors in the same plan), `estimate_source` (`user_estimate` · `fictional_demo` ·
  `documented_assumption`), status.
- **Alternative**: `decision_id`, label, strategy (delay/upgrade/replace/retain/accelerate/custom), optional supplier,
  `adjustments` = per-task deltas (`add_duration_days`, `add_cost_minor`), estimate source, rationale. Alternatives of
  the same decision are mutually exclusive.
- **Supplier commitment**: reuses `SupplierMigrationCommitmentSchema`; may only be submitted as `claimed`, `unknown`
  or `inferred` (422 `invalid_initial_state` otherwise).

Validation: cost currency must equal the plan currency (422 `currency_mismatch`; **no FX**); predecessors must exist
in the same plan (422 `invalid_reference`); self-dependencies and duplicates → 400; cycles → 422 `dependency_cycle`;
limits (`PLANNING_LIMITS`: 200 tasks, 50 predecessors, 100 alternatives, 20 decisions…) → 422 `limit_exceeded`.
Money is never a float and missing estimates stay absent (never 0).

## Critical path (Stage E)

`criticalPath()` is a pure CPM: Kahn topological order (ties by id), forward pass ES/EF, backward pass LS/LF,
slack = LS − ES, critical = zero slack. `critical_task_ids` covers every critical task (multiple critical paths);
`critical_path` is one path, walked back from the id-smallest critical end task, so trailing milestones are included.
Cycles, missing predecessors and invalid durations return an explicit failure (→ feasibility `invalid_plan`).

**Assumptions** (also stated in every explanation):
- Durations are **elapsed calendar days** from `planning_start`; no working-day calendar, holidays or time zones.
- `completion_date = planning_start + total_days`; `completion_week = ceil(total_days / 7)` (week 1 = days 1–7).
- **Unlimited parallel resources**: tasks run as soon as predecessors finish; no resource levelling.
- Cancelled tasks are excluded, and links to them are dropped.

## Plan evaluation and feasibility

`evaluatePlan(input, scenario)`: resolve selections (baseline merged with the request; `null` = base estimates) →
apply alternative deltas → supplier delays (added to every task whose target resolves to the supplier) → task
overrides → issue detection → CPM → totals → feasibility:

| Class | Rule |
|---|---|
| `invalid_plan` | cycle, missing predecessor, negative duration/cost after adjustments, task currency ≠ plan currency |
| `insufficient_information` | any missing duration or cost, no budget, no deadline, budget currency ≠ plan currency, empty plan |
| `both_exceeded` / `over_budget` / `deadline_exceeded` | cost > budget and/or completion > deadline |
| `feasible` | cost ≤ budget **and** completion ≤ deadline (both inclusive) |

Variances: `budget_variance_minor = cost − budget`, `deadline_variance_days = completion − deadline` (positive = bad).

## Impact Simulation (Stage F)

`POST /api/v1/migration/plans/:id/simulate` (`simulation:run` + `plan:read` + `graph:read` + `evidence:read`).
Request (`SimulationRequest`, strict): `alternative_selections`, `supplier_delays` (0–3650 days), `task_overrides`
(duration, cost, predecessors), `budget`, `deadline` (default: organization constraints). Unknown decisions,
alternatives, suppliers or tasks → 422; duplicates → 400; foreign currency budget → 422.

Response (`SimulationResult`): baseline and scenario evaluations, comparison (cost and completion deltas, critical
path changes, feasibility change), affected tasks/suppliers plus the **modeled** downstream dependencies and business
services of changed suppliers (blast radius), blockers new in the scenario, the optimizer's recommendation under the
scenario conditions, and an explanation. `persisted: false` — the stored plan is never modified (tested).

## Optimization (Stage G)

`POST /api/v1/migration/plans/:id/optimize` (same permissions). Deterministic bounded enumeration of the cartesian
product of the plan's stored alternatives per decision (mixed radix, id order), each candidate evaluated with only
those selections. Objective `minimize_total_cost_then_completion`: among feasible candidates, lowest cost, then
earliest completion, then key. Default limit 1000 combinations; the `search` object discloses decisions, total,
evaluated, limit, `exhaustive` and a plain statement ("optimal only within this search space"). Outcomes:
`feasible_found`, `no_feasible_plan` (every candidate with its rejection reason), `insufficient_information`,
`invalid_plan`. It recommends only; it saves nothing.

## Flagship demo (Stage H, fictional)

`npm run seed:demo` creates plan `plan-foray-pqc` (`fictional: true`, all estimates `fictional_demo`): planning start
2027-01-04, organization deadline 2027-03-29, budget INR 30 lakh. Eight tasks (base 77 days, INR 20 lakh) and one
decision on the Helix ledger task with three alternatives (deltas on `tsk-03`): delay +28 days; upgrade +INR 8 lakh;
replace −7 days and +INR 14 lakh. The baseline selects *delay* (Helix's announced slip). The outcomes below are
**computed by the engine** (asserted in `tests/migrationApi.test.ts` and in the smoke test), not stored:

| Scenario | Completion | Cost | Classification |
|---|---|---|---|
| A: 4-week Helix delay | week 15 (2027-04-19) | INR 20 lakh | deadline exceeded |
| B: upgrade | week 11 (2027-03-22) | INR 28 lakh | feasible |
| C: replace | week 10 (2027-03-15) | INR 34 lakh | over budget |

Optimizer recommendation: **Upgrade**. Changing inputs changes results (tested): a 35 lakh budget makes Replace
feasible; a 2027-04-19 deadline makes Delay feasible and recommended; 19 lakh makes nothing feasible; cost, duration
and dependency overrides move cost, completion and the critical path.

## Boundaries and limitations

- `MigrationEngineService` implements `CriticalPathAnalyzer`. The Phase 00 `ImpactSimulator.simulate(ImpactSimulation)`
  and `MigrationOptimizer.plan` signatures use float-based legacy types and are left untouched rather than broken;
  the new endpoints are the supported interface.
- No resource constraints, calendars or probabilistic durations; estimates are only as good as their recorded source.
- No real vendor costs or timelines exist in this repository; the demo plan is synthetic.
