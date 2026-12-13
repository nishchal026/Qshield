import { Router } from 'express';
import {
  MigrationAlternativeCreateSchema, MigrationAlternativeUpdateSchema, OptimizationRequestSchema, PlanTaskCreateSchema,
  PlanTaskUpdateSchema, PlanningPlanCreateSchema, PlanningPlanUpdateSchema, SimulationRequestSchema,
  SupplierCommitmentCreateSchema,
} from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { SqliteMigrationRepository } from '../../repositories/sqliteMigrationRepository.js';
import type { MigrationEngineService } from '../../services/migration/migrationEngine.js';
import { PageQuerySchema, idParam, parse } from './validate.js';

const planRead = requirePermission('plan:read');
const planWrite = requirePermission('plan:write');
/** Scenario evaluation reads the plan and the dependency graph (blast radius, blockers). */
const simulate = [requirePermission('simulation:run'), planRead, requirePermission('graph:read'), requirePermission('evidence:read')];

/**
 * Migration planning (plans, tasks, alternatives, supplier commitments) plus read-only scheduling, simulation and
 * optimization. No DELETE: tasks are cancelled, plans archived. Simulation and optimization never write.
 */
export function migrationRouter(repo: SqliteMigrationRepository, engine: MigrationEngineService): Router {
  const router = Router();
  const ctx = accessOf;

  router.post('/migration/plans', planWrite, (req, res) => {
    res.status(201).json({ data: repo.createPlan(ctx(res), parse(PlanningPlanCreateSchema, req.body)) });
  });
  router.get('/migration/plans', planRead, (req, res) => {
    res.json(repo.listPlans(ctx(res), parse(PageQuerySchema, req.query)));
  });
  router.get('/migration/plans/:id', planRead, (req, res) => {
    const plan = repo.getPlan(ctx(res), idParam(req));
    if (!plan) throw new ApiError(404, 'not_found', 'Plan not found.');
    res.json({ data: plan });
  });
  router.patch('/migration/plans/:id', planWrite, (req, res) => {
    res.json({ data: repo.updatePlan(ctx(res), idParam(req), parse(PlanningPlanUpdateSchema, req.body)) });
  });

  router.post('/migration/plans/:id/tasks', planWrite, (req, res) => {
    res.status(201).json({ data: repo.createTask(ctx(res), idParam(req), parse(PlanTaskCreateSchema, req.body)) });
  });
  router.get('/migration/plans/:id/tasks', planRead, (req, res) => {
    const id = idParam(req);
    repo.requirePlan(ctx(res), id);
    res.json({ data: repo.listTasks(ctx(res), id) });
  });
  router.patch('/migration/tasks/:id', planWrite, (req, res) => {
    res.json({ data: repo.updateTask(ctx(res), idParam(req), parse(PlanTaskUpdateSchema, req.body)) });
  });

  router.post('/migration/plans/:id/alternatives', planWrite, (req, res) => {
    res.status(201).json({ data: repo.createAlternative(ctx(res), idParam(req), parse(MigrationAlternativeCreateSchema, req.body)) });
  });
  router.get('/migration/plans/:id/alternatives', planRead, (req, res) => {
    const id = idParam(req);
    repo.requirePlan(ctx(res), id);
    res.json({ data: repo.listAlternatives(ctx(res), id) });
  });
  router.patch('/migration/alternatives/:id', planWrite, (req, res) => {
    res.json({ data: repo.updateAlternative(ctx(res), idParam(req), parse(MigrationAlternativeUpdateSchema, req.body)) });
  });

  router.post('/migration/commitments', planWrite, (req, res) => {
    res.status(201).json({ data: repo.createCommitment(ctx(res), parse(SupplierCommitmentCreateSchema, req.body)) });
  });
  router.get('/migration/commitments', planRead, (req, res) => {
    if (Object.keys(req.query).length) throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: '(query)', reason: 'no query parameters are accepted' }]);
    res.json({ data: repo.listCommitments(ctx(res)) });
  });

  /** Baseline schedule with critical path, constraints from the organization profile. */
  router.get('/migration/plans/:id/schedule', planRead, (req, res) => {
    const { plan, evaluation } = engine.schedule(ctx(res), idParam(req));
    res.json({ data: { mode: 'real', plan_id: plan.id, plan_revision: plan.revision, fictional: plan.fictional ?? false, generated_at: new Date().toISOString(), evaluation } });
  });

  router.post('/migration/plans/:id/simulate', ...simulate, (req, res) => {
    res.json({ data: engine.simulate(ctx(res), idParam(req), parse(SimulationRequestSchema, req.body)) });
  });

  router.post('/migration/plans/:id/optimize', ...simulate, (req, res) => {
    res.json({ data: engine.optimize(ctx(res), idParam(req), parse(OptimizationRequestSchema, req.body ?? {})) });
  });

  return router;
}
