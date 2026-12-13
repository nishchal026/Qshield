import { Router } from 'express';
import { z } from 'zod';
import {
  BusinessServiceSchema, BusinessServiceUpdateSchema, CryptoAssetUpdateSchema, CryptographicAssetSchema,
  DependencyEdgeSchema, IdSchema, NodeKindSchema, ProductVersionUpdateSchema, SupplierProductVersionSchema,
  SupplierSchema, SupplierUpdateSchema, type AccessContext, type NodeRef,
} from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { paged } from '../../repositories/common.js';
import type { SqliteGraphRepository } from '../../repositories/sqliteGraphRepository.js';
import { PageQuerySchema, PageShape, idParam, parse, scopeOf, withoutScope } from './validate.js';

const read = requirePermission('graph:read');
const write = requirePermission('graph:write');

/** Registration + retrieval for suppliers, product versions, business services and crypto assets; edges; traversal. */
export function graphRouter(repo: SqliteGraphRepository): Router {
  const router = Router();

  const entity = <S extends z.ZodObject>(path: string, kind: NodeRef['kind'], schema: S,
    create: (ctx: AccessContext, v: z.infer<S>) => unknown) => {
    const input = withoutScope(schema);
    router.post(path, write, (req, res) => {
      const ctx = accessOf(res);
      const body = parse(input, req.body);
      res.status(201).json({ data: create(ctx, parse(schema, { ...body, ...scopeOf(ctx) })) });
    });
    router.get(path, read, (req, res) => {
      res.json(repo.listEntities(accessOf(res), kind, parse(PageQuerySchema, req.query)));
    });
    router.get(`${path}/:id`, read, (req, res) => {
      const data = repo.getNode(accessOf(res), { kind, id: idParam(req) });
      if (!data) throw new ApiError(404, 'not_found', 'Entity not found.');
      res.json({ data });
    });
  };

  /** PATCH: validated partial update. ids, scope and ownership are immutable (unknown-field 400); null clears. */
  const update = <S extends z.ZodType>(path: string, schema: S, apply: (ctx: AccessContext, id: string, v: z.infer<S>) => object) => {
    router.patch(`${path}/:id`, write, (req, res) => {
      const ctx = accessOf(res);
      const id = idParam(req);
      res.json(apply(ctx, id, parse(schema, req.body)));
    });
  };
  update('/suppliers', SupplierUpdateSchema, (c, id, v) => ({ data: repo.updateSupplier(c, id, v) }));
  update('/product-versions', ProductVersionUpdateSchema, (c, id, v) => ({ data: repo.updateProductVersion(c, id, v) }));
  update('/business-services', BusinessServiceUpdateSchema, (c, id, v) => ({ data: repo.updateBusinessService(c, id, v) }));
  update('/crypto-assets', CryptoAssetUpdateSchema, (c, id, v) => repo.updateCryptoAsset(c, id, v));

  entity('/suppliers', 'supplier', SupplierSchema, (c, v) => repo.createSupplier(c, v));
  entity('/product-versions', 'product_version', SupplierProductVersionSchema, (c, v) => repo.createProductVersion(c, v));
  entity('/business-services', 'business_service', BusinessServiceSchema, (c, v) => repo.createBusinessService(c, v));
  entity('/crypto-assets', 'crypto_asset', CryptographicAssetSchema, (c, v) => repo.createCryptoAsset(c, v));

  const edgeInput = withoutScope(DependencyEdgeSchema);
  router.post('/graph/edges', write, (req, res) => {
    const ctx = accessOf(res);
    const body = parse(edgeInput, req.body);
    res.status(201).json({ data: repo.createEdge(ctx, parse(DependencyEdgeSchema, { ...body, ...scopeOf(ctx) })) });
  });

  const EdgeQuery = z.strictObject({
    ...PageShape,
    node_kind: NodeKindSchema.optional(),
    node_id: IdSchema.optional(),
    direction: z.enum(['in', 'out', 'both']).default('both'),
  }).refine((q) => !q.node_kind === !q.node_id, { message: 'node_kind and node_id go together', path: ['node_id'] });
  router.get('/graph/edges', read, (req, res) => {
    const ctx = accessOf(res);
    const q = parse(EdgeQuery, req.query);
    if (!q.node_kind || !q.node_id) return void res.json(repo.listEdges(ctx, q));
    const all = repo.edgesOf(ctx, { kind: q.node_kind, id: q.node_id }, q.direction);
    res.json(paged(all.slice(q.offset, q.offset + q.limit + 1), q));
  });

  const NodeQuery = z.strictObject({ ...PageShape, kind: NodeKindSchema.optional() });
  router.get('/graph/nodes', read, (req, res) => {
    const q = parse(NodeQuery, req.query);
    res.json(repo.listNodes(accessOf(res), q, q.kind));
  });

  router.get('/graph/nodes/:kind/:id', read, (req, res) => {
    const ctx = accessOf(res);
    const ref = { kind: parse(NodeKindSchema, req.params.kind), id: idParam(req) };
    const data = repo.getNode(ctx, ref);
    if (!data) throw new ApiError(404, 'not_found', 'Node not found.');
    const edges = repo.edgesOf(ctx, ref, 'both');
    res.json({ data, edges: { outgoing: edges.filter((e) => e.from.kind === ref.kind && e.from.id === ref.id),
      incoming: edges.filter((e) => e.to.kind === ref.kind && e.to.id === ref.id) } });
  });

  const TraverseQuery = z.strictObject({
    kind: NodeKindSchema,
    id: IdSchema,
    direction: z.enum(['upstream', 'downstream']),
    max_depth: z.coerce.number().int().min(1).max(20).default(5),
    max_nodes: z.coerce.number().int().min(1).max(1000).default(200),
    dependency: z.enum(['mandatory', 'optional', 'unknown']).optional(),
  });
  router.get('/graph/traverse', read, (req, res) => {
    const q = parse(TraverseQuery, req.query);
    res.json(repo.traverse(accessOf(res), { kind: q.kind, id: q.id },
      { direction: q.direction, maxDepth: q.max_depth, maxNodes: q.max_nodes, dependency: q.dependency }));
  });

  return router;
}
