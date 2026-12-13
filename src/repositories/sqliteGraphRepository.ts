import {
  BusinessServiceSchema, CRYPTO_FACT_FIELDS, CryptographicAssetSchema, DependencyEdgeSchema, SupplierProductVersionSchema,
  SupplierSchema,
  type AccessContext, type BusinessService, type BusinessServiceUpdate, type CryptoAssetUpdate, type EvidenceState,
  type CryptographicAsset, type DependencyEdge, type NodeRef, type ProductVersionUpdate, type Supplier,
  type SupplierProductVersion, type SupplierUpdate,
} from '../contracts/index.js';
import { transaction, type Db } from '../db/database.js';
import { ApiError } from '../middleware/errors.js';
import type { GraphRepository } from '../services/boundaries.js';
import {
  NODE_TABLES, applyPatch, countRows, exists, getDoc, listDocs, missingIds, nodeExists, nodeKey, nowIso, paged,
  replaceDoc, scope, type Page, type Paged,
} from './common.js';

export interface NodeSummary { kind: NodeRef['kind']; id: string; alias: string | null }
export interface TraversalOptions {
  direction: 'upstream' | 'downstream';
  maxDepth: number;
  maxNodes: number;
  dependency?: DependencyEdge['dependency'] | undefined;
}
export interface TraversalResult {
  root: NodeRef;
  direction: TraversalOptions['direction'];
  nodes: (NodeRef & { depth: number })[];
  edges: DependencyEdge[];
  truncated: boolean;
  limits: { max_depth: number; max_nodes: number };
}

/** Result of a crypto-asset update: which recorded judgements no longer describe the changed cryptography. */
export interface CryptoAssetUpdateResult {
  data: CryptographicAsset;
  meta: { reassessment_required: boolean; invalidated_fields: ('quantum_risk' | 'confidence')[] };
}

const notFound = () => new ApiError(404, 'not_found', 'Entity not found.');

const invalidRef = (path: string) =>
  new ApiError(422, 'invalid_reference', 'Request references an entity that does not exist in your scope.', [{ path, reason: 'not found in scope' }]);

/**
 * Tenant-scoped SQLite graph store. Edges are only created explicitly by callers; nothing is inferred. Stored
 * evidence states are returned as-is (never promoted).
 */
export class SqliteGraphRepository implements GraphRepository {
  constructor(private readonly db: Db) {}

  /** The caller's own organization node is registered implicitly on first write. */
  ensureOrganization(ctx: AccessContext): void {
    const at = nowIso();
    const doc = { id: ctx.org_id, tenant_id: ctx.tenant_id, alias: ctx.org_id, created_at: at };
    this.db.prepare(`INSERT OR IGNORE INTO organizations (tenant_id, org_id, id, doc, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(...scope(ctx), ctx.org_id, JSON.stringify(doc), at, at);
  }

  private checkEvidenceIds(ctx: AccessContext, ids: readonly string[] | undefined): void {
    if (missingIds(this.db, 'evidence', ctx, ids).length) throw invalidRef('evidence_ids');
  }

  /** A state stronger than "claimed" must be backed by referenced evidence that is itself at least that strong. */
  private checkEvidenceStrength(ctx: AccessContext, state: EvidenceState, ids: readonly string[] = []): void {
    if (state !== 'verified' && state !== 'confirmed') return;
    const ok = state === 'verified' ? ['verified'] : ['verified', 'confirmed'];
    const states = ids.map((id) =>
      (this.db.prepare('SELECT state FROM evidence WHERE tenant_id = ? AND org_id = ? AND id = ?').get(...scope(ctx), id) as { state: string } | undefined)?.state);
    if (!states.some((s) => s && ok.includes(s))) {
      throw new ApiError(422, 'evidence_insufficient', `evidence_state "${state}" requires referenced evidence in state ${ok.join(' or ')}.`,
        [{ path: 'evidence_state', reason: 'not supported by referenced evidence' }]);
    }
  }

  private insert(table: string, ctx: AccessContext, id: string, doc: object, extraCols: Record<string, string | null> = {}): void {
    if (exists(this.db, table, ctx, id)) throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
    const cols = Object.keys(extraCols);
    const at = nowIso();
    this.db.prepare(`INSERT INTO ${table} (tenant_id, org_id, id, ${cols.map((c) => `${c}, `).join('')}doc, created_at, updated_at)
      VALUES (?, ?, ?, ${cols.map(() => '?, ').join('')}?, ?, ?)`)
      .run(...scope(ctx), id, ...Object.values(extraCols), JSON.stringify(doc), at, at);
  }

  /* ---------- nodes ---------- */

  createSupplier(ctx: AccessContext, input: Supplier): Supplier {
    const s = SupplierSchema.parse(input);
    return transaction(this.db, () => {
      this.ensureOrganization(ctx);
      this.checkEvidenceIds(ctx, s.evidence_ids);
      this.insert('suppliers', ctx, s.id, s);
      return s;
    });
  }

  createProductVersion(ctx: AccessContext, input: SupplierProductVersion): SupplierProductVersion {
    const p = SupplierProductVersionSchema.parse(input);
    return transaction(this.db, () => {
      this.ensureOrganization(ctx);
      if (!exists(this.db, 'suppliers', ctx, p.supplier_id)) throw invalidRef('supplier_id');
      this.insert('product_versions', ctx, p.id, p, { supplier_id: p.supplier_id });
      return p;
    });
  }

  createBusinessService(ctx: AccessContext, input: BusinessService): BusinessService {
    const b = BusinessServiceSchema.parse(input);
    return transaction(this.db, () => {
      this.ensureOrganization(ctx);
      this.insert('business_services', ctx, b.id, b);
      return b;
    });
  }

  createCryptoAsset(ctx: AccessContext, input: CryptographicAsset): CryptographicAsset {
    const a = CryptographicAssetSchema.parse(input);
    return transaction(this.db, () => {
      this.ensureOrganization(ctx);
      if (a.owner && (a.owner.kind === 'crypto_asset' || !nodeExists(this.db, ctx, a.owner))) throw invalidRef('owner');
      this.checkEvidenceIds(ctx, a.evidence_ids);
      this.checkEvidenceStrength(ctx, a.evidence_state, a.evidence_ids);
      this.insert('crypto_assets', ctx, a.id, a, { owner_kind: a.owner?.kind ?? null, owner_id: a.owner?.id ?? null });
      return a;
    });
  }

  /* ---------- updates (PATCH) ---------- */
  // ids, tenant/org scope and ownership (product_versions.supplier_id, crypto_assets.owner) are never changed here,
  // so lookup columns, edges, evidence subjects and evidence history stay valid. No delete exists.

  private patchNode<T extends object>(ctx: AccessContext, table: string, id: string, patch: Record<string, unknown>,
    validate: (doc: Record<string, unknown>, current: T) => T): T {
    return transaction(this.db, () => {
      const current = getDoc<T>(this.db, table, ctx, id);
      if (!current) throw notFound();
      const next = validate(applyPatch(current, patch), current);
      replaceDoc(this.db, table, ctx, id, next);
      return next;
    });
  }

  updateSupplier(ctx: AccessContext, id: string, patch: SupplierUpdate): Supplier {
    return this.patchNode<Supplier>(ctx, 'suppliers', id, patch, (doc) => {
      const s = SupplierSchema.parse(doc);
      if (patch.evidence_ids) this.checkEvidenceIds(ctx, s.evidence_ids);
      return s;
    });
  }

  updateProductVersion(ctx: AccessContext, id: string, patch: ProductVersionUpdate): SupplierProductVersion {
    return this.patchNode<SupplierProductVersion>(ctx, 'product_versions', id, patch, (doc) => SupplierProductVersionSchema.parse(doc));
  }

  updateBusinessService(ctx: AccessContext, id: string, patch: BusinessServiceUpdate): BusinessService {
    return this.patchNode<BusinessService>(ctx, 'business_services', id, patch, (doc) => BusinessServiceSchema.parse(doc));
  }

  /** Ids among `ids` that are sanitized-CBOM evidence: the asset's facts then come from an append-only ingestion. */
  private cbomEvidenceIds(ctx: AccessContext, ids: readonly string[] = []): string[] {
    return ids.filter((id) => !!this.db.prepare(`SELECT 1 AS x FROM evidence WHERE tenant_id = ? AND org_id = ? AND id = ?
      AND json_extract(doc, '$.kind') = 'sanitized_cbom'`).get(...scope(ctx), id));
  }

  /**
   * Updates a crypto asset without overwriting assessment provenance:
   * - a `verified` asset's cryptographic facts and evidence state are locked (409 verified_record_locked);
   * - an asset created from a sanitized CBOM ingestion keeps its declared facts, evidence state and ingestion evidence
   *   link (409 provenance_locked), because the append-only ingestion record describes exactly those facts;
   * - when the cryptographic facts of any other asset change, the recorded quantum_risk and confidence described the
   *   old facts, so they are removed (back to unknown) unless supplied in the same request, and the response says a
   *   reassessment is required. No reassessment runs automatically (see docs/IMPLEMENTATION_STATUS.md).
   */
  updateCryptoAsset(ctx: AccessContext, id: string, patch: CryptoAssetUpdate): CryptoAssetUpdateResult {
    return transaction(this.db, () => {
      const current = getDoc<CryptographicAsset>(this.db, 'crypto_assets', ctx, id);
      if (!current) throw notFound();
      const changedFacts = CRYPTO_FACT_FIELDS.filter((f) => patch[f] !== undefined && (patch[f] ?? undefined) !== current[f]);
      const stateChanged = patch.evidence_state !== undefined && patch.evidence_state !== current.evidence_state;
      if (current.evidence_state === 'verified' && (changedFacts.length || stateChanged)) {
        throw new ApiError(409, 'verified_record_locked', 'A verified asset\'s cryptographic facts and evidence state cannot be changed by a registry update; submit new evidence instead.');
      }
      const provenance = this.cbomEvidenceIds(ctx, current.evidence_ids);
      if (provenance.length) {
        const keepsLink = patch.evidence_ids === undefined || provenance.every((e) => (patch.evidence_ids ?? []).includes(e));
        if (changedFacts.length || stateChanged || !keepsLink) {
          throw new ApiError(409, 'provenance_locked', 'This asset was created from a sanitized CBOM ingestion; its declared facts, evidence state and ingestion evidence link cannot be changed. Ingest a new CBOM instead.');
        }
      }
      const next = applyPatch(current, patch);
      const invalidated: CryptoAssetUpdateResult['meta']['invalidated_fields'] = [];
      if (changedFacts.length) {
        for (const f of ['quantum_risk', 'confidence'] as const) {
          if (f in next && patch[f] === undefined) { delete next[f]; invalidated.push(f); }
        }
      }
      const a = CryptographicAssetSchema.parse(next);
      if (patch.evidence_ids !== undefined) this.checkEvidenceIds(ctx, a.evidence_ids);
      if (stateChanged || patch.evidence_ids !== undefined) this.checkEvidenceStrength(ctx, a.evidence_state, a.evidence_ids);
      replaceDoc(this.db, 'crypto_assets', ctx, id, a);
      return { data: a, meta: { reassessment_required: changedFacts.length > 0, invalidated_fields: invalidated } };
    });
  }

  countEntities(ctx: AccessContext, kind: NodeRef['kind']): number {
    return countRows(this.db, NODE_TABLES[kind], ctx);
  }

  countEdges(ctx: AccessContext): number {
    return countRows(this.db, 'dependency_edges', ctx);
  }

  getNode<T>(ctx: AccessContext, ref: NodeRef): T | undefined {
    return getDoc<T>(this.db, NODE_TABLES[ref.kind], ctx, ref.id);
  }

  listEntities<T>(ctx: AccessContext, kind: NodeRef['kind'], page: Page): Paged<T> {
    return listDocs<T>(this.db, NODE_TABLES[kind], ctx, page);
  }

  /** All nodes in scope, including disconnected ones. */
  listNodes(ctx: AccessContext, page: Page, kind?: NodeRef['kind']): Paged<NodeSummary> {
    const parts: [NodeRef['kind'], string][] = [
      ['organization', `json_extract(doc, '$.alias')`], ['supplier', `json_extract(doc, '$.alias')`],
      ['product_version', `json_extract(doc, '$.product_alias')`], ['crypto_asset', 'NULL'],
      ['business_service', `json_extract(doc, '$.alias')`],
    ];
    const selected = parts.filter(([k]) => !kind || k === kind);
    const sql = selected.map(([k, alias]) =>
      `SELECT '${k}' AS kind, id, ${alias} AS alias FROM ${NODE_TABLES[k]} WHERE tenant_id = ? AND org_id = ?`).join(' UNION ALL ');
    const rows = this.db.prepare(`SELECT kind, id, alias FROM (${sql}) ORDER BY kind, id LIMIT ? OFFSET ?`)
      .all(...selected.flatMap(() => scope(ctx)), page.limit + 1, page.offset) as unknown as NodeSummary[];
    return paged(rows.map((r) => ({ kind: r.kind, id: r.id, alias: r.alias ?? null })), page);
  }

  /* ---------- edges ---------- */

  private validateEdge(ctx: AccessContext, e: DependencyEdge): void {
    if (e.from.kind === e.to.kind && e.from.id === e.to.id) {
      throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: 'to', reason: 'self-dependency not allowed' }]);
    }
    if (e.relation === 'uses_crypto' && e.to.kind !== 'crypto_asset') {
      throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: 'to.kind', reason: 'uses_crypto must target a crypto_asset' }]);
    }
    if (!nodeExists(this.db, ctx, e.from)) throw invalidRef('from');
    if (!nodeExists(this.db, ctx, e.to)) throw invalidRef('to');
    this.checkEvidenceIds(ctx, e.evidence_ids);
    this.checkEvidenceStrength(ctx, e.evidence_state, e.evidence_ids);
    const dup = this.db.prepare(`SELECT id FROM dependency_edges WHERE tenant_id = ? AND org_id = ? AND from_kind = ? AND from_id = ?
      AND to_kind = ? AND to_id = ? AND relation = ? AND id <> ?`)
      .get(...scope(ctx), e.from.kind, e.from.id, e.to.kind, e.to.id, e.relation, e.id);
    if (dup) throw new ApiError(409, 'duplicate_edge', 'An edge with the same endpoints and relation already exists.');
  }

  private writeEdge(ctx: AccessContext, e: DependencyEdge, mode: 'create' | 'upsert'): void {
    transaction(this.db, () => {
      this.validateEdge(ctx, e);
      const at = nowIso();
      const existing = exists(this.db, 'dependency_edges', ctx, e.id);
      if (existing && mode === 'create') throw new ApiError(409, 'conflict', 'An entity with this id already exists.');
      if (existing) {
        this.db.prepare(`UPDATE dependency_edges SET from_kind = ?, from_id = ?, to_kind = ?, to_id = ?, relation = ?, doc = ?, updated_at = ?
          WHERE tenant_id = ? AND org_id = ? AND id = ?`)
          .run(e.from.kind, e.from.id, e.to.kind, e.to.id, e.relation, JSON.stringify(e), at, ...scope(ctx), e.id);
      } else {
        this.db.prepare(`INSERT INTO dependency_edges (tenant_id, org_id, id, from_kind, from_id, to_kind, to_id, relation, doc, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(...scope(ctx), e.id, e.from.kind, e.from.id, e.to.kind, e.to.id, e.relation, JSON.stringify(e), at, at);
      }
    });
  }

  private scoped(ctx: AccessContext, edge: DependencyEdge): DependencyEdge {
    const e = DependencyEdgeSchema.parse(edge);
    if (e.tenant_id !== ctx.tenant_id || e.org_id !== ctx.org_id) {
      throw new ApiError(403, 'forbidden', 'Entity scope does not match the authenticated scope.');
    }
    return e;
  }

  createEdge(ctx: AccessContext, edge: DependencyEdge): DependencyEdge {
    const e = this.scoped(ctx, edge);
    this.writeEdge(ctx, e, 'create');
    return e;
  }

  async upsertEdge(ctx: AccessContext, edge: DependencyEdge): Promise<void> {
    this.writeEdge(ctx, this.scoped(ctx, edge), 'upsert');
  }

  edgesOf(ctx: AccessContext, node: NodeRef, direction: 'in' | 'out' | 'both'): DependencyEdge[] {
    const clauses: string[] = [];
    if (direction !== 'in') clauses.push('(from_kind = ? AND from_id = ?)');
    if (direction !== 'out') clauses.push('(to_kind = ? AND to_id = ?)');
    const params = clauses.flatMap(() => [node.kind, node.id]);
    const rows = this.db.prepare(`SELECT doc FROM dependency_edges WHERE tenant_id = ? AND org_id = ? AND (${clauses.join(' OR ')}) ORDER BY id`)
      .all(...scope(ctx), ...params) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as DependencyEdge);
  }

  async getEdges(ctx: AccessContext, node: NodeRef, direction: 'in' | 'out' | 'both'): Promise<DependencyEdge[]> {
    return this.edgesOf(ctx, node, direction);
  }

  listEdges(ctx: AccessContext, page: Page): Paged<DependencyEdge> {
    return listDocs<DependencyEdge>(this.db, 'dependency_edges', ctx, page);
  }

  async getCryptoAssets(ctx: AccessContext, owner: NodeRef): Promise<CryptographicAsset[]> {
    const rows = this.db.prepare(`SELECT doc FROM crypto_assets WHERE tenant_id = ? AND org_id = ? AND owner_kind = ? AND owner_id = ? ORDER BY id`)
      .all(...scope(ctx), owner.kind, owner.id) as { doc: string }[];
    return rows.map((r) => JSON.parse(r.doc) as CryptographicAsset);
  }

  /**
   * Bounded BFS. Edges are oriented dependent -> dependency: `upstream` follows from->to (what the root depends
   * on), `downstream` follows to->from (what depends on the root). Each node is visited once, so cycles terminate.
   */
  traverse(ctx: AccessContext, root: NodeRef, opts: TraversalOptions): TraversalResult {
    if (!nodeExists(this.db, ctx, root)) throw new ApiError(404, 'not_found', 'Node not found.');
    const visited = new Map<string, NodeRef & { depth: number }>([[nodeKey(root), { ...root, depth: 0 }]]);
    const edges = new Map<string, DependencyEdge>();
    const queue: (NodeRef & { depth: number })[] = [{ ...root, depth: 0 }];
    const dir = opts.direction === 'upstream' ? 'out' : 'in';
    const next = (e: DependencyEdge): NodeRef => (opts.direction === 'upstream' ? e.to : e.from);
    let truncated = false;
    while (queue.length) {
      const node = queue.shift()!;
      const out = this.edgesOf(ctx, node, dir).filter((e) => !opts.dependency || e.dependency === opts.dependency);
      if (node.depth >= opts.maxDepth) {
        if (out.some((e) => !visited.has(nodeKey(next(e))))) truncated = true;
        continue;
      }
      for (const e of out) {
        const nextRef = next(e);
        const key = nodeKey(nextRef);
        if (!visited.has(key)) {
          if (visited.size >= opts.maxNodes) { truncated = true; continue; }
          const n = { ...nextRef, depth: node.depth + 1 };
          visited.set(key, n);
          queue.push(n);
        }
        edges.set(e.id, e);
      }
    }
    return {
      root,
      direction: opts.direction,
      nodes: [...visited.values()],
      edges: [...edges.values()],
      truncated,
      limits: { max_depth: opts.maxDepth, max_nodes: opts.maxNodes },
    };
  }
}
