import {
  AssessmentRecordSchema, INTELLIGENCE_LIMITS, type AccessContext, type AssetAssessment, type BusinessService,
  type CryptographicAsset, type DependencyEdge, type EvidenceState, type NodeRef, type Organization, type Supplier,
  type SupplierMigrationCommitment, type SupplierProductVersion,
} from '../../contracts/index.js';
import { nodeKey } from '../../repositories/common.js';
import type { EvidenceView, SqliteEvidenceLifecycle } from '../../repositories/sqliteEvidenceLifecycle.js';
import type { SqliteGraphRepository } from '../../repositories/sqliteGraphRepository.js';
import type { SqliteMigrationRepository } from '../../repositories/sqliteMigrationRepository.js';
import type { SqliteOrganizationRepository } from '../../repositories/sqliteOrganizationRepository.js';
import { ASSESSMENT_RULESET, assessCryptography } from '../../rules/crypto/engine.js';
import type { CbomIngestionService, StoredAssetAssessment } from '../cbomIngestion.js';

/** Everything one intelligence calculation reads, loaded once per request with bounded queries. */
export interface OrgData {
  organization: Organization | null;
  suppliers: Supplier[];
  products: SupplierProductVersion[];
  services: BusinessService[];
  assets: CryptographicAsset[];
  edges: DependencyEdge[];
  evidence: EvidenceView[];
  cbom: Map<string, StoredAssetAssessment>;
  commitments: SupplierMigrationCommitment[];
  truncated: boolean;
}

export interface IntelligenceDeps {
  organizations: SqliteOrganizationRepository;
  graph: SqliteGraphRepository;
  evidence: SqliteEvidenceLifecycle;
  cbom: CbomIngestionService;
  migration: SqliteMigrationRepository;
}

/** Loads the caller's organization data (tenant-scoped repositories; bounded by INTELLIGENCE_LIMITS). */
export function loadOrgData(deps: IntelligenceDeps, ctx: AccessContext): OrgData {
  const page = { limit: INTELLIGENCE_LIMITS.max_nodes_per_kind, offset: 0 };
  let truncated = false;
  const list = <T>(kind: NodeRef['kind']): T[] => {
    const p = deps.graph.listEntities<T>(ctx, kind, page);
    if (p.page.next_offset !== null) truncated = true;
    return p.data;
  };
  const suppliers = list<Supplier>('supplier');
  const products = list<SupplierProductVersion>('product_version');
  const services = list<BusinessService>('business_service');
  const assets = list<CryptographicAsset>('crypto_asset');
  const edgePage = deps.graph.listEdges(ctx, { limit: INTELLIGENCE_LIMITS.max_edges, offset: 0 });
  if (edgePage.page.next_offset !== null) truncated = true;
  const ev = deps.evidence.list(ctx, { limit: INTELLIGENCE_LIMITS.max_edges, offset: 0 });
  if (ev.page.next_offset !== null) truncated = true;
  return {
    organization: deps.organizations.get(ctx)?.data ?? null,
    suppliers, products, services, assets,
    edges: edgePage.data,
    evidence: ev.data,
    cbom: deps.cbom.assetAssessments(ctx),
    commitments: deps.migration.listCommitments(ctx),
    truncated,
  };
}

/* ---------- Dependency graph (explicit edges + structural ownership edges) ---------- */

export type DependencyKind = 'mandatory' | 'optional' | 'unknown';
export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  dependency: DependencyKind;
  relation: string;
  /** True for edges implied by ownership (product -> its supplier, owner -> crypto asset). */
  implicit: boolean;
}
export interface GraphNode { ref: NodeRef; key: string; label: string | null }

/**
 * In-memory dependency graph. Edge direction follows the API convention: dependent -> dependency. Besides stored
 * edges it contains the structural dependencies already recorded on entities: a product version depends on its
 * supplier (`supplier_id`), and an asset owner depends on the crypto asset it owns (`owner`). A structural edge is
 * omitted when a stored edge between the same two nodes exists (the stored one carries the evidence).
 */
export class DependencyGraph {
  readonly nodes = new Map<string, GraphNode>();
  readonly out = new Map<string, GraphEdge[]>();
  readonly in = new Map<string, GraphEdge[]>();

  addNode(ref: NodeRef, label: string | null): void {
    const key = nodeKey(ref);
    if (this.nodes.has(key)) return;
    this.nodes.set(key, { ref, key, label });
    this.out.set(key, []);
    this.in.set(key, []);
  }

  addEdge(e: GraphEdge): void {
    if (!this.nodes.has(e.from) || !this.nodes.has(e.to)) return; // endpoints outside the loaded (bounded) set
    this.out.get(e.from)!.push(e);
    this.in.get(e.to)!.push(e);
  }

  sort(): void {
    const cmp = (a: GraphEdge, b: GraphEdge) => (a.to + a.from + a.id).localeCompare(b.to + b.from + b.id);
    for (const list of this.out.values()) list.sort(cmp);
    for (const list of this.in.values()) list.sort((a, b) => (a.from + a.id).localeCompare(b.from + b.id));
  }
}

export function buildGraph(data: OrgData): DependencyGraph {
  const g = new DependencyGraph();
  if (data.organization) g.addNode({ kind: 'organization', id: data.organization.id }, data.organization.display_name ?? data.organization.alias);
  for (const s of data.suppliers) g.addNode({ kind: 'supplier', id: s.id }, s.alias);
  for (const p of data.products) g.addNode({ kind: 'product_version', id: p.id }, p.version ? `${p.product_alias} ${p.version}` : p.product_alias);
  for (const s of data.services) g.addNode({ kind: 'business_service', id: s.id }, s.alias);
  for (const a of data.assets) g.addNode({ kind: 'crypto_asset', id: a.id }, a.component_id ?? a.id);
  const pairs = new Set<string>();
  for (const e of data.edges) {
    const edge = { id: e.id, from: nodeKey(e.from), to: nodeKey(e.to), dependency: e.dependency, relation: e.relation, implicit: false };
    g.addEdge(edge);
    pairs.add(`${edge.from}>${edge.to}`);
  }
  const implicit = (from: NodeRef, to: NodeRef, relation: string) => {
    const key = `${nodeKey(from)}>${nodeKey(to)}`;
    if (pairs.has(key)) return;
    pairs.add(key);
    g.addEdge({ id: `implicit:${relation}:${from.id}:${to.id}`, from: nodeKey(from), to: nodeKey(to), dependency: 'mandatory', relation, implicit: true });
  };
  for (const p of data.products) implicit({ kind: 'product_version', id: p.id }, { kind: 'supplier', id: p.supplier_id }, 'supplied_by');
  for (const a of data.assets) if (a.owner) implicit(a.owner, { kind: 'crypto_asset', id: a.id }, 'uses_crypto');
  g.sort();
  return g;
}

/* ---------- Stage A: per-asset assessment with provenance ---------- */

const CONFIDENCE_POINTS: Record<EvidenceState, number> = {
  verified: 1, confirmed: 0.8, observed: 0.8, claimed: 0.5, inferred: 0.3, unknown: 0.1, contradictory: 0, stale: 0,
};

type Classification = AssetAssessment['classification'];
type Priority = AssetAssessment['priority'];

/** Ordinal quantum-risk level of one assessed asset (documented in QUANTUM_INTELLIGENCE_ENGINE.md). */
export function assetRiskLevel(status: AssetAssessment['status'], classification: Classification, securityBasis: string | null, priority: Priority): AssetAssessment['risk_level'] {
  if (status !== 'assessed' || classification === null) return 'unknown';
  if (classification === 'vulnerable') return securityBasis === 'classically_weak' ? 'critical' : priority === 'high' ? 'high' : 'medium';
  if (classification === 'transitional') return priority === 'medium' || priority === 'high' ? 'medium' : 'low';
  return 'none';
}

/** Resolves each asset's supplier (owner supplier, or the supplier of the owning product version). */
export function supplierOfAsset(asset: CryptographicAsset, productSupplier: Map<string, string>): { supplier: string | null; product: string | null } {
  if (asset.owner?.kind === 'supplier') return { supplier: asset.owner.id, product: null };
  if (asset.owner?.kind === 'product_version') return { supplier: productSupplier.get(asset.owner.id) ?? null, product: asset.owner.id };
  return { supplier: null, product: null };
}

/**
 * Stage A. Every asset is assessed with the existing crypto engine and ruleset (no second catalogue):
 * - assets created by a sanitized CBOM ingestion use the result stored with that ingestion (provenance kept; flagged
 *   when an older ruleset produced it);
 * - other registry assets are assessed by running the engine on their stored, sanitized facts.
 * Assets without an algorithm are "no_algorithm" (unknown), never safe. Evidence freshness comes from the linked
 * evidence records (expired / stale / contradictory -> stale).
 */
export function assessAssets(data: OrgData): AssetAssessment[] {
  const productSupplier = new Map(data.products.map((p) => [p.id, p.supplier_id]));
  const evidence = new Map(data.evidence.map((v) => [v.data.id, v]));
  return data.assets.map((asset): AssetAssessment => {
    const { supplier, product } = supplierOfAsset(asset, productSupplier);
    const linked = (asset.evidence_ids ?? []).map((id) => evidence.get(id)).filter((v): v is EvidenceView => v !== undefined);
    const staleLinked = linked.some((v) => v.meta.expired || v.data.state === 'stale' || v.data.state === 'contradictory');
    const freshness = asset.evidence_state === 'stale' || staleLinked ? 'stale' : linked.length ? 'fresh' : 'none';
    const points = freshness === 'stale' ? 0 : CONFIDENCE_POINTS[asset.evidence_state];

    let status: AssetAssessment['status'] = 'no_algorithm';
    let classification: Classification = null;
    let securityBasis: string | null = null;
    let priority: Priority = null;
    let provenance: AssetAssessment['provenance'] = { source: 'none', ruleset_version: null, ruleset_current: null, ingestion_id: null };
    let explanation = 'No algorithm is recorded for this asset, so it cannot be assessed (unknown, not safe).';

    const stored = data.cbom.get(asset.id);
    if (stored) {
      status = stored.status;
      classification = stored.classification;
      securityBasis = stored.security_basis;
      priority = stored.priority;
      provenance = { source: 'cbom_ingestion', ruleset_version: stored.ruleset_version, ruleset_current: stored.ruleset_version === ASSESSMENT_RULESET.version, ingestion_id: stored.ingestion_id };
      explanation = stored.explanation || 'Stored CBOM ingestion assessment.';
    } else if (asset.algorithm) {
      const record = AssessmentRecordSchema.safeParse({
        record_id: asset.id, component_id: asset.component_id ?? asset.id, algorithm: asset.algorithm,
        ...(asset.key_size_bits === undefined ? {} : { key_size_bits: asset.key_size_bits }),
        ...(asset.curve === undefined ? {} : { curve: asset.curve }),
        ...(asset.purpose === undefined ? {} : { purpose: asset.purpose }),
        ...(asset.evidence_assurance === undefined ? {} : { evidence_assurance: asset.evidence_assurance }),
      });
      if (record.success) {
        const a = assessCryptography(record.data);
        status = a.status;
        classification = a.classification;
        securityBasis = a.security_basis;
        priority = a.priority;
        provenance = { source: 'engine_on_registry_facts', ruleset_version: ASSESSMENT_RULESET.version, ruleset_current: true, ingestion_id: null };
        explanation = `${a.explanation.identification} ${a.explanation.classification}`.trim().slice(0, 400);
      } else {
        status = 'not_assessed';
        explanation = 'The stored facts could not be turned into an assessment record.';
      }
    }
    return {
      asset_id: asset.id, supplier_id: supplier, product_version_id: product, component_id: asset.component_id ?? null,
      algorithm: asset.algorithm ?? null, status, classification, security_basis: securityBasis,
      hybrid: securityBasis === 'composite', priority,
      risk_level: assetRiskLevel(status, classification, securityBasis, priority),
      provenance,
      evidence: { state: asset.evidence_state, assurance: asset.evidence_assurance ?? null, freshness, linked: linked.length, confidence_points: points },
      declared_quantum_risk: asset.quantum_risk?.level ?? null,
      explanation: explanation.slice(0, 400),
    };
  });
}

export const LEVEL_ORDER = ['none', 'low', 'medium', 'high', 'critical'] as const;
export type KnownLevel = (typeof LEVEL_ORDER)[number];
export const levelRank = (l: string): number => LEVEL_ORDER.indexOf(l as KnownLevel);
export const levelOf = (rank: number): KnownLevel => LEVEL_ORDER[Math.max(0, Math.min(4, rank))]!;
