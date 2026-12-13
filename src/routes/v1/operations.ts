import { Router, type Request } from 'express';
import { z } from 'zod';
import { DiscoveryAuthorizationCreateSchema, DiscoveryImportCreateSchema, ReassessmentRunRequestSchema } from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { SqliteEvidenceLifecycle } from '../../repositories/sqliteEvidenceLifecycle.js';
import type { DiscoveryService } from '../../services/discovery/discoveryService.js';
import type { OperationsService } from '../../services/operations/operationsService.js';
import type { ReassessmentService } from '../../services/reassessment/reassessor.js';
import { idParam, parse } from './validate.js';

const read = [requirePermission('graph:read'), requirePermission('evidence:read')];
const noQuery = (req: Request) => {
  if (Object.keys(req.query).length) throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: '(query)', reason: 'no query parameters are accepted' }]);
};
const RunsQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(200).default(50) });

/** Discovery imports, reassessment, Action Centre, alerts and the decision report. */
export function operationsRouter(s: { discovery: DiscoveryService; reassessment: ReassessmentService; operations: OperationsService; evidence: SqliteEvidenceLifecycle }): Router {
  const router = Router();
  const discovery = requirePermission('discovery:request');

  router.get('/discovery/adapters', discovery, (req, res) => { noQuery(req); res.json({ data: s.discovery.adapters() }); });
  router.post('/discovery/authorizations', discovery, requirePermission('graph:read'), (req, res) => {
    res.status(201).json({ data: s.discovery.createAuthorization(accessOf(res), parse(DiscoveryAuthorizationCreateSchema, req.body)) });
  });
  router.get('/discovery/authorizations', discovery, (req, res) => { noQuery(req); res.json({ data: s.discovery.listAuthorizations(accessOf(res)) }); });
  router.post('/discovery/authorizations/:id/revoke', discovery, (req, res) => { res.json({ data: s.discovery.revokeAuthorization(accessOf(res), idParam(req)) }); });
  /** Import writes inventory and evidence, so it needs the CBOM ingestion permissions as well. */
  router.post('/discovery/imports', discovery, requirePermission('graph:write'), requirePermission('evidence:write'), async (req, res) => {
    res.status(201).json({ data: await s.discovery.importReport(accessOf(res), parse(DiscoveryImportCreateSchema, req.body)) });
  });
  router.get('/discovery/jobs', discovery, (req, res) => { noQuery(req); res.json({ data: s.discovery.listJobs(accessOf(res)) }); });

  router.get('/reassessment/runs', ...read, (req, res) => {
    const q = parse(RunsQuery, req.query);
    res.json({ data: s.reassessment.list(accessOf(res), q.limit) });
  });
  router.post('/reassessment/run', ...read, async (req, res) => {
    const ctx = accessOf(res);
    const body = parse(ReassessmentRunRequestSchema, req.body ?? {});
    let stale: string[] = [];
    if (body.stale_check) {
      if (!ctx.permissions.includes('evidence:write')) throw new ApiError(403, 'forbidden', 'Missing permission: evidence:write.');
      stale = await s.evidence.markStale(ctx, new Date()); // emits evidence events, which trigger reassessment themselves
    }
    const run = s.reassessment.trigger(ctx, body.stale_check ? 'stale_check' : 'manual');
    if (!run) throw new ApiError(500, 'reassessment_failed', 'Reassessment could not be completed.');
    res.json({ data: run, meta: { stale_marked: stale.length } });
  });

  router.get('/actions', ...read, (req, res) => { noQuery(req); res.json({ data: s.operations.actions(accessOf(res)) }); });
  router.get('/alerts', ...read, (req, res) => { noQuery(req); res.json({ data: s.operations.alerts(accessOf(res)) }); });
  router.get('/reports/migration-decision', ...read, (req, res) => { noQuery(req); res.json({ data: s.operations.report(accessOf(res)) }); });
  return router;
}
