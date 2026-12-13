import { Router, type Request } from 'express';
import { z } from 'zod';
import { IdSchema, NodeKindSchema, type AccessContext } from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { assessAssets, loadOrgData, type IntelligenceDeps } from '../../services/intelligence/context.js';
import type { RiskPropagationService } from '../../services/intelligence/riskPropagation.js';
import type { SupplierReadinessService } from '../../services/intelligence/supplierReadiness.js';
import type { MigrationEngineService } from '../../services/migration/migrationEngine.js';
import { ASSESSMENT_RULESET } from '../../rules/crypto/engine.js';
import { parse } from './validate.js';

/** Intelligence reads cryptography, assessments and evidence: graph:read + evidence:read. */
const read = [requirePermission('graph:read'), requirePermission('evidence:read')];
const noQuery = (req: Request) => {
  if (Object.keys(req.query).length) throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: '(query)', reason: 'no query parameters are accepted' }]);
};
const RiskQuery = z.strictObject({ kind: NodeKindSchema.optional() });
const BlastQuery = z.strictObject({ kind: z.enum(['supplier', 'product_version', 'crypto_asset']), id: IdSchema });
const BlockerQuery = z.strictObject({ plan_id: IdSchema.optional() });

export interface IntelligenceServices {
  deps: IntelligenceDeps;
  readiness: SupplierReadinessService;
  risk: RiskPropagationService;
  engine: MigrationEngineService;
}

/** Deterministic, explainable quantum intelligence over the caller's persisted data (read-only). */
export function intelligenceRouter(s: IntelligenceServices): Router {
  const router = Router();
  const ctx = (res: Parameters<typeof accessOf>[0]): AccessContext => accessOf(res);

  router.get('/intelligence/crypto-inventory', ...read, (req, res) => {
    noQuery(req);
    const data = loadOrgData(s.deps, ctx(res));
    const assets = assessAssets(data);
    const n = (f: (a: (typeof assets)[number]) => boolean) => assets.filter(f).length;
    res.json({ data: {
      mode: 'real', generated_at: new Date().toISOString(), ruleset: { id: ASSESSMENT_RULESET.id, version: ASSESSMENT_RULESET.version },
      assets,
      summary: {
        total: assets.length, assessed: n((a) => a.status === 'assessed' && a.classification !== null),
        vulnerable: n((a) => a.status === 'assessed' && a.classification === 'vulnerable'),
        transitional: n((a) => a.status === 'assessed' && a.classification === 'transitional'),
        post_quantum: n((a) => a.status === 'assessed' && a.classification === 'post_quantum'),
        hybrid: n((a) => a.hybrid), unknown: n((a) => a.status !== 'assessed' || a.classification === null),
        stale_evidence: n((a) => a.evidence.freshness === 'stale'), stale_ruleset: n((a) => a.provenance.ruleset_current === false),
      },
      truncated: data.truncated,
    } });
  });

  router.get('/intelligence/supplier-readiness', ...read, (req, res) => {
    noQuery(req);
    res.json({ data: s.readiness.list(ctx(res)) });
  });

  router.get('/intelligence/supplier-readiness/:id', ...read, (req, res) => {
    noQuery(req);
    res.json({ data: s.readiness.report(ctx(res), parse(IdSchema, req.params.id)) });
  });

  router.get('/intelligence/risk', ...read, (req, res) => {
    const q = parse(RiskQuery, req.query);
    res.json({ data: s.risk.report(ctx(res), q.kind) });
  });

  router.get('/intelligence/blast-radius', ...read, (req, res) => {
    const q = parse(BlastQuery, req.query);
    res.json({ data: s.risk.blastRadius(ctx(res), { kind: q.kind, id: q.id }) });
  });

  /** Blockers; with plan_id the plan's schedule-related blockers are included (also needs plan:read). */
  router.get('/intelligence/migration-blockers', ...read, (req, res) => {
    const q = parse(BlockerQuery, req.query);
    if (q.plan_id && !accessOf(res).permissions.includes('plan:read')) throw new ApiError(403, 'forbidden', 'Missing permission: plan:read.');
    res.json({ data: s.engine.blockers(ctx(res), q.plan_id) });
  });

  return router;
}
