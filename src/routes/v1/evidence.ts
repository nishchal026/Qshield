import { Router } from 'express';
import { z } from 'zod';
import {
  EvidenceRecordSchema, EvidenceStateSchema, IdSchema, NodeKindSchema, TimestampSchema,
} from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { SqliteEvidenceLifecycle } from '../../repositories/sqliteEvidenceLifecycle.js';
import { PageShape, idParam, parse, scopeOf, withoutScope } from './validate.js';

const read = requirePermission('evidence:read');
const write = requirePermission('evidence:write');

const TransitionSchema = z.strictObject({
  to: EvidenceStateSchema,
  reason: z.string().min(1).max(200).regex(/\S/),
  expected_version: z.int().min(1).optional(),
});
const StaleCheckSchema = z.strictObject({ as_of: TimestampSchema.optional() });
const ListQuery = z.strictObject({
  ...PageShape,
  subject_kind: NodeKindSchema.optional(),
  subject_id: IdSchema.optional(),
  state: EvidenceStateSchema.optional(),
}).refine((q) => !q.subject_kind === !q.subject_id, { message: 'subject_kind and subject_id go together', path: ['subject_id'] });

export function evidenceRouter(lifecycle: SqliteEvidenceLifecycle): Router {
  const router = Router();
  const input = withoutScope(EvidenceRecordSchema);

  router.post('/evidence', write, async (req, res) => {
    const ctx = accessOf(res);
    const body = parse(input, req.body);
    res.status(201).json(await lifecycle.submit(ctx, parse(EvidenceRecordSchema, { ...body, ...scopeOf(ctx) })));
  });

  router.get('/evidence', read, (req, res) => {
    const q = parse(ListQuery, req.query);
    res.json(lifecycle.list(accessOf(res), q, {
      subject: q.subject_kind && q.subject_id ? { kind: q.subject_kind, id: q.subject_id } : undefined, state: q.state,
    }));
  });

  router.post('/evidence/stale-check', write, async (req, res) => {
    const { as_of } = parse(StaleCheckSchema, req.body ?? {});
    res.json({ stale_ids: await lifecycle.markStale(accessOf(res), as_of ? new Date(as_of) : new Date()) });
  });

  router.get('/evidence/:id', read, (req, res) => {
    const view = lifecycle.view(accessOf(res), idParam(req));
    if (!view) throw new ApiError(404, 'not_found', 'Evidence not found.');
    res.json(view);
  });

  router.get('/evidence/:id/history', read, (req, res) => {
    const data = lifecycle.history(accessOf(res), idParam(req));
    if (!data) throw new ApiError(404, 'not_found', 'Evidence not found.');
    res.json({ data });
  });

  router.post('/evidence/:id/transitions', write, async (req, res) => {
    const ctx = accessOf(res);
    const id = idParam(req);
    const t = parse(TransitionSchema, req.body);
    res.json(await lifecycle.transitionVersioned(ctx, id, t.to, t.reason, t.expected_version));
  });

  return router;
}
