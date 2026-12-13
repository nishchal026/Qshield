import { Router } from 'express';
import { z } from 'zod';
import { CbomIngestionRequestSchema, IdSchema } from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { CbomIngestionService } from '../../services/cbomIngestion.js';
import { PageQuerySchema, idParam, parse } from './validate.js';

/** Writing creates evidence and supplier-owned crypto assets; reading exposes both. */
const write = [requirePermission('graph:write'), requirePermission('evidence:write')];
const read = [requirePermission('graph:read'), requirePermission('evidence:read')];

const InventoryQuery = z.strictObject({ ingestion_id: IdSchema.optional() });

/** Sanitized CBOM ingestion for an existing supplier in the caller's scope. The raw CBOM is never accepted. */
export function cbomRouter(service: CbomIngestionService): Router {
  const router = Router();

  router.post('/suppliers/:id/cbom-ingestions', ...write, async (req, res) => {
    const body = parse(CbomIngestionRequestSchema, req.body);
    res.status(201).json({ data: await service.ingest(accessOf(res), idParam(req), body) });
  });

  router.get('/suppliers/:id/cbom-ingestions', ...read, (req, res) => {
    res.json(service.listForSupplier(accessOf(res), idParam(req), parse(PageQuerySchema, req.query)));
  });

  router.get('/suppliers/:id/crypto-inventory', ...read, (req, res) => {
    const { ingestion_id } = parse(InventoryQuery, req.query);
    res.json({ data: service.inventory(accessOf(res), idParam(req), ingestion_id) });
  });

  router.get('/cbom-ingestions/:id', ...read, (req, res) => {
    const data = service.get(accessOf(res), idParam(req));
    if (!data) throw new ApiError(404, 'not_found', 'Ingestion not found.');
    res.json({ data });
  });

  return router;
}
