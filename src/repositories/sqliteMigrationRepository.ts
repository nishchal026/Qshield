import {
  MigrationAlternativeSchema, PLANNING_LIMITS, PlanTaskSchema, PlanningPlanSchema, SupplierMigrationCommitmentSchema,
  type AccessContext, type MigrationAlternative, type MigrationAlternativeCreate, type MigrationAlternativeUpdate,
  type NodeRef, type PlanTask, type PlanTaskCreate, type PlanTaskUpdate, type PlanningPlan, type PlanningPlanCreate,
  type PlanningPlanUpdate, type SupplierCommitmentCreate, type SupplierMigrationCommitment,
} from '../contracts/index.js';
import { transaction, type Db } from '../db/database.js';
import { ApiError } from '../middleware/errors.js';
import { applyPatch, exists, missingIds, nodeExists, nowIso, paged, scope, type Page, type Paged } from './common.js';

const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);
const invalidRef = (message: string) => new ApiError(422, 'invalid_reference', message);

/** Finds a dependency cycle among tasks (by id), or null. Iterative DFS; deterministic order. */
export function findTaskCycle(tasks: readonly { id: string; depends_on: readonly string[] }[]): string[] | null {
  const deps = new Map(tasks.map((t) => [t.id, [...t.depends_on].sort()]));
  const state = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  for (const start of [...deps.keys()].sort()) {
    if (state.has(start)) continue;
    const stack: { id: string; i: number }[] = [{ id: start, i: 0 }];
    const path: string[] = [start];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const next = deps.get(top.id)?.[top.i++];
      if (next === undefined) { state.set(top.id, 2); stack.pop(); path.pop(); continue; }
      if (!deps.has(next)) continue; // missing predecessors are reported separately
      const s = state.get(next);
      if (s === 1) return [...path.slice(path.indexOf(next)), next];
      if (s === undefined) { state.set(next, 1); stack.push({ id: next, i: 0 }); path.push(next); }
    }
  }
  return null;
}

/**
 * Tenant-scoped storage of migration plans, tasks, alternatives and supplier commitments (migration v4). Every
 * statement binds the caller's tenant_id + org_id; ids from other scopes are indistinguishable from missing ones.
 * There is no delete: tasks are cancelled and plans archived. Child changes bump the plan revision so a client can
 * detect that a schedule it holds is outdated.
 */
export class SqliteMigrationRepository {
  constructor(private readonly db: Db) {}

  private planRow(ctx: AccessContext, id: string): { plan: PlanningPlan } | undefined {
    const r = this.db.prepare('SELECT doc FROM migration_plans WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .get(...scope(ctx), id) as { doc: string } | undefined;
    return r ? { plan: JSON.parse(r.doc) as PlanningPlan } : undefined;
  }

  getPlan(ctx: AccessContext, id: string): PlanningPlan | undefined {
    return this.planRow(ctx, id)?.plan;
  }

  requirePlan(ctx: AccessContext, id: string): PlanningPlan {
    const p = this.getPlan(ctx, id);
    if (!p) throw notFound('Plan');
    return p;
  }

  listPlans(ctx: AccessContext, page: Page): Paged<PlanningPlan> {
    const rows = this.db.prepare('SELECT doc FROM migration_plans WHERE tenant_id = ? AND org_id = ? ORDER BY id LIMIT ? OFFSET ?')
      .all(...scope(ctx), page.limit + 1, page.offset) as { doc: string }[];
    return paged(rows.map((r) => JSON.parse(r.doc) as PlanningPlan), page);
  }

  private writePlan(ctx: AccessContext, plan: PlanningPlan, insert: boolean): void {
    if (insert) {
      this.db.prepare('INSERT INTO migration_plans (tenant_id, org_id, id, revision, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(...scope(ctx), plan.id, plan.revision, JSON.stringify(plan), plan.created_at, plan.updated_at);
      return;
    }
    const r = this.db.prepare('UPDATE migration_plans SET doc = ?, revision = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ? AND revision = ?')
      .run(JSON.stringify(plan), plan.revision, plan.updated_at, ...scope(ctx), plan.id, plan.revision - 1);
    if (r.changes !== 1) throw new ApiError(409, 'version_conflict', 'Plan was modified; reload and retry.');
  }

  /** Bumps the plan revision after a task / alternative change (same transaction). */
  private touch(ctx: AccessContext, plan: PlanningPlan): void {
    this.writePlan(ctx, PlanningPlanSchema.parse({ ...plan, revision: plan.revision + 1, updated_at: nowIso() }), false);
  }

  private checkSelections(ctx: AccessContext, planId: string, selections: Record<string, string> | undefined): void {
    for (const [decision, altId] of Object.entries(selections ?? {})) {
      const alt = this.getAlternative(ctx, altId);
      if (!alt || alt.plan_id !== planId || alt.decision_id !== decision) {
        throw invalidRef('baseline_selections must map each decision to one of its alternatives in this plan.');
      }
    }
  }

  createPlan(ctx: AccessContext, input: PlanningPlanCreate): PlanningPlan {
    return transaction(this.db, () => {
      if (exists(this.db, 'migration_plans', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      if (Object.keys(input.baseline_selections ?? {}).length) {
        throw invalidRef('A new plan has no alternatives yet; set baseline_selections after adding them.');
      }
      const now = nowIso();
      const { baseline_selections: _b, ...rest } = input;
      const plan = PlanningPlanSchema.parse({ ...rest, ...{ tenant_id: ctx.tenant_id, org_id: ctx.org_id }, status: input.status ?? 'draft', revision: 1, created_at: now, updated_at: now });
      this.writePlan(ctx, plan, true);
      return plan;
    });
  }

  updatePlan(ctx: AccessContext, id: string, input: PlanningPlanUpdate): PlanningPlan {
    const { expected_revision, ...patch } = input;
    return transaction(this.db, () => {
      const current = this.requirePlan(ctx, id);
      if (expected_revision !== undefined && expected_revision !== current.revision) {
        throw new ApiError(409, 'version_conflict', 'Plan was modified; reload and retry.');
      }
      if (patch.baseline_selections) this.checkSelections(ctx, id, patch.baseline_selections);
      const next = PlanningPlanSchema.parse({
        ...applyPatch(current, patch), id: current.id, tenant_id: current.tenant_id, org_id: current.org_id,
        currency: current.currency, created_at: current.created_at, revision: current.revision + 1, updated_at: nowIso(),
      });
      this.writePlan(ctx, next, false);
      return next;
    });
  }

  listTasks(ctx: AccessContext, planId: string): PlanTask[] {
    const rows = this.db.prepare('SELECT doc FROM migration_tasks WHERE tenant_id = ? AND org_id = ? AND plan_id = ? ORDER BY id LIMIT ?')
      .all(...scope(ctx), planId, PLANNING_LIMITS.tasks_per_plan) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as PlanTask);
  }

  getTask(ctx: AccessContext, id: string): PlanTask | undefined {
    const r = this.db.prepare('SELECT doc FROM migration_tasks WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { doc: string } | undefined;
    return r ? JSON.parse(r.doc) as PlanTask : undefined;
  }

  private validateTask(ctx: AccessContext, plan: PlanningPlan, task: PlanTask, siblings: PlanTask[]): void {
    if (new Set(task.depends_on).size !== task.depends_on.length || task.depends_on.includes(task.id)) {
      throw new ApiError(400, 'validation_failed', 'Request validation failed.', [{ path: 'depends_on', reason: 'must be unique and must not include the task itself' }]);
    }
    const ids = new Set(siblings.map((t) => t.id));
    if (task.depends_on.some((d) => !ids.has(d))) throw invalidRef('Every predecessor must be a task of the same plan.');
    if (task.cost && task.cost.currency !== plan.currency) {
      throw new ApiError(422, 'currency_mismatch', 'Task cost currency must equal the plan currency; no conversion is performed.');
    }
    if (task.target && !nodeExists(this.db, ctx, task.target as NodeRef)) throw invalidRef('Task target was not found.');
    const cycle = findTaskCycle([...siblings.filter((t) => t.id !== task.id), task]);
    if (cycle) throw new ApiError(422, 'dependency_cycle', 'The change would create a dependency cycle between tasks.');
  }

  createTask(ctx: AccessContext, planId: string, input: PlanTaskCreate): PlanTask {
    return transaction(this.db, () => {
      const plan = this.requirePlan(ctx, planId);
      if (exists(this.db, 'migration_tasks', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      const siblings = this.listTasks(ctx, planId);
      if (siblings.length >= PLANNING_LIMITS.tasks_per_plan) throw new ApiError(422, 'limit_exceeded', `A plan holds at most ${PLANNING_LIMITS.tasks_per_plan} tasks.`);
      const task = PlanTaskSchema.parse({ ...input, tenant_id: ctx.tenant_id, org_id: ctx.org_id, plan_id: planId, depends_on: input.depends_on ?? [], status: input.status ?? 'todo' });
      this.validateTask(ctx, plan, task, siblings);
      const now = nowIso();
      this.db.prepare('INSERT INTO migration_tasks (tenant_id, org_id, id, plan_id, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(...scope(ctx), task.id, planId, JSON.stringify(task), now, now);
      this.touch(ctx, plan);
      return task;
    });
  }

  updateTask(ctx: AccessContext, id: string, patch: PlanTaskUpdate): PlanTask {
    return transaction(this.db, () => {
      const current = this.getTask(ctx, id);
      if (!current) throw notFound('Task');
      const plan = this.requirePlan(ctx, current.plan_id);
      const next = PlanTaskSchema.parse({ ...applyPatch(current, patch), id: current.id, tenant_id: current.tenant_id, org_id: current.org_id, plan_id: current.plan_id });
      this.validateTask(ctx, plan, next, this.listTasks(ctx, current.plan_id));
      this.db.prepare('UPDATE migration_tasks SET doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?')
        .run(JSON.stringify(next), nowIso(), ...scope(ctx), id);
      this.touch(ctx, plan);
      return next;
    });
  }

  listAlternatives(ctx: AccessContext, planId: string): MigrationAlternative[] {
    const rows = this.db.prepare('SELECT doc FROM migration_alternatives WHERE tenant_id = ? AND org_id = ? AND plan_id = ? ORDER BY decision_id, id LIMIT ?')
      .all(...scope(ctx), planId, PLANNING_LIMITS.alternatives_per_plan) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as MigrationAlternative);
  }

  getAlternative(ctx: AccessContext, id: string): MigrationAlternative | undefined {
    const r = this.db.prepare('SELECT doc FROM migration_alternatives WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { doc: string } | undefined;
    return r ? JSON.parse(r.doc) as MigrationAlternative : undefined;
  }

  private validateAlternative(ctx: AccessContext, alt: MigrationAlternative): void {
    const taskIds = new Set(this.listTasks(ctx, alt.plan_id).map((t) => t.id));
    if (alt.adjustments.some((a) => !taskIds.has(a.task_id))) throw invalidRef('Every adjustment must reference a task of the same plan.');
    if (new Set(alt.adjustments.map((a) => a.task_id)).size !== alt.adjustments.length) {
      throw new ApiError(400, 'validation_failed', 'Request validation failed.', [{ path: 'adjustments', reason: 'at most one adjustment per task' }]);
    }
    if (alt.supplier_id && !exists(this.db, 'suppliers', ctx, alt.supplier_id)) throw invalidRef('supplier_id was not found.');
  }

  createAlternative(ctx: AccessContext, planId: string, input: MigrationAlternativeCreate): MigrationAlternative {
    return transaction(this.db, () => {
      const plan = this.requirePlan(ctx, planId);
      if (exists(this.db, 'migration_alternatives', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      const siblings = this.listAlternatives(ctx, planId);
      if (siblings.length >= PLANNING_LIMITS.alternatives_per_plan) throw new ApiError(422, 'limit_exceeded', `A plan holds at most ${PLANNING_LIMITS.alternatives_per_plan} alternatives.`);
      const decisions = new Set([...siblings.map((a) => a.decision_id), input.decision_id]);
      if (decisions.size > PLANNING_LIMITS.decisions_per_plan) throw new ApiError(422, 'limit_exceeded', `A plan holds at most ${PLANNING_LIMITS.decisions_per_plan} decisions.`);
      const alt = MigrationAlternativeSchema.parse({ ...input, tenant_id: ctx.tenant_id, org_id: ctx.org_id, plan_id: planId });
      this.validateAlternative(ctx, alt);
      const now = nowIso();
      this.db.prepare('INSERT INTO migration_alternatives (tenant_id, org_id, id, plan_id, decision_id, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(...scope(ctx), alt.id, planId, alt.decision_id, JSON.stringify(alt), now, now);
      this.touch(ctx, plan);
      return alt;
    });
  }

  updateAlternative(ctx: AccessContext, id: string, patch: MigrationAlternativeUpdate): MigrationAlternative {
    return transaction(this.db, () => {
      const current = this.getAlternative(ctx, id);
      if (!current) throw notFound('Alternative');
      const plan = this.requirePlan(ctx, current.plan_id);
      const next = MigrationAlternativeSchema.parse({ ...applyPatch(current, patch), id: current.id, tenant_id: current.tenant_id, org_id: current.org_id, plan_id: current.plan_id, decision_id: current.decision_id, strategy: current.strategy });
      this.validateAlternative(ctx, next);
      this.db.prepare('UPDATE migration_alternatives SET doc = ?, updated_at = ? WHERE tenant_id = ? AND org_id = ? AND id = ?')
        .run(JSON.stringify(next), nowIso(), ...scope(ctx), id);
      this.touch(ctx, plan);
      return next;
    });
  }

  createCommitment(ctx: AccessContext, input: SupplierCommitmentCreate): SupplierMigrationCommitment {
    return transaction(this.db, () => {
      if (exists(this.db, 'supplier_commitments', ctx, input.id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      if (!exists(this.db, 'suppliers', ctx, input.supplier_id)) throw invalidRef('supplier_id was not found.');
      if (input.product_version_id && !exists(this.db, 'product_versions', ctx, input.product_version_id)) throw invalidRef('product_version_id was not found.');
      if (missingIds(this.db, 'evidence', ctx, input.evidence_ids).length) throw invalidRef('evidence_ids were not found.');
      // A commitment is the supplier's declaration; it cannot arrive pre-verified.
      if (!['claimed', 'unknown', 'inferred'].includes(input.evidence_state)) {
        throw new ApiError(422, 'invalid_initial_state', 'A commitment is submitted as claimed, inferred or unknown; it cannot be self-asserted as confirmed or verified.');
      }
      const doc = SupplierMigrationCommitmentSchema.parse({ ...input, tenant_id: ctx.tenant_id, org_id: ctx.org_id });
      const now = nowIso();
      this.db.prepare('INSERT INTO supplier_commitments (tenant_id, org_id, id, supplier_id, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(...scope(ctx), doc.id, doc.supplier_id, JSON.stringify(doc), now, now);
      return doc;
    });
  }

  listCommitments(ctx: AccessContext, limit: number = PLANNING_LIMITS.commitments): SupplierMigrationCommitment[] {
    const rows = this.db.prepare('SELECT doc FROM supplier_commitments WHERE tenant_id = ? AND org_id = ? ORDER BY supplier_id, id LIMIT ?')
      .all(...scope(ctx), limit) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as SupplierMigrationCommitment);
  }
}
