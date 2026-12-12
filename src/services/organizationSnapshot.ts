import {
  SNAPSHOT_LIMITS, type AccessContext, type BusinessService, type CryptographicAsset, type NodeRef,
  type OrganizationSnapshot, type SnapshotAnalytics, type Supplier, type SupplierProductVersion,
} from '../contracts/index.js';
import type { Paged } from '../repositories/common.js';
import type { SqliteEvidenceLifecycle } from '../repositories/sqliteEvidenceLifecycle.js';
import type { SqliteGraphRepository } from '../repositories/sqliteGraphRepository.js';
import type { SqliteOrganizationRepository } from '../repositories/sqliteOrganizationRepository.js';
import { can } from './accessControl.js';
import type { CbomIngestionService } from './cbomIngestion.js';

const notImplemented = (planned_phase: string) => ({ status: 'not_available', reason: 'not_implemented', planned_phase }) as const;

/**
 * Analytics Qshield does not compute yet. Reported explicitly so a client can never read a missing calculation as
 * zero risk, full readiness or a feasible plan. Phases refer to docs/MASTER_ROADMAP.md.
 */
export const UNAVAILABLE_ANALYTICS: SnapshotAnalytics = {
  supplier_readiness: notImplemented('03'),
  risk_propagation: notImplemented('04'),
  blast_radius: notImplemented('04'),
  migration_blockers: notImplemented('04'),
  critical_path: notImplemented('05'),
  impact_simulation: notImplemented('05'),
  migration_optimization: notImplemented('05'),
  continuous_reassessment: notImplemented('07'),
};

const info = <T>(p: Paged<T>, total: number) => ({ returned: p.data.length, total, truncated: p.page.next_offset !== null });

/**
 * Read-only composition of the caller's persisted organization data from the existing repositories. One query per
 * collection plus one COUNT each (no per-entity queries), each bounded by SNAPSHOT_LIMITS and ordered
 * deterministically (by id; CBOM ingestions newest first). Evidence and CBOM assessment provenance follow the
 * existing rule for their endpoints: they need evidence:read in addition to graph:read; without it they are omitted
 * and their counts are not disclosed. No raw CBOM, per-component source paths, file names, keys or credentials are
 * ever part of the stored contract documents this reads.
 */
export class OrganizationSnapshotService {
  constructor(
    private readonly organizations: SqliteOrganizationRepository,
    private readonly graph: SqliteGraphRepository,
    private readonly evidence: SqliteEvidenceLifecycle,
    private readonly cbom: CbomIngestionService,
  ) {}

  snapshot(ctx: AccessContext, now = new Date()): OrganizationSnapshot {
    const page = { limit: SNAPSHOT_LIMITS.per_collection, offset: 0 };
    const list = <T>(kind: NodeRef['kind']) => {
      const p = this.graph.listEntities<T>(ctx, kind, page);
      return { items: p.data, info: info(p, this.graph.countEntities(ctx, kind)) };
    };
    const suppliers = list<Supplier>('supplier');
    const products = list<SupplierProductVersion>('product_version');
    const services = list<BusinessService>('business_service');
    const assets = list<CryptographicAsset>('crypto_asset');
    const edges = this.graph.listEdges(ctx, page);
    const org = this.organizations.get(ctx);

    const evidenceAllowed = can(ctx, 'evidence:read');
    const evidence = evidenceAllowed ? this.evidence.list(ctx, page) : undefined;
    const ingestions = evidenceAllowed ? this.cbom.listAll(ctx, page) : undefined;

    return {
      snapshot_version: '1.0',
      mode: 'real',
      generated_at: now.toISOString(),
      scope: { tenant_id: ctx.tenant_id, org_id: ctx.org_id },
      organization: org?.data ?? null,
      organization_revision: org?.meta.revision ?? null,
      suppliers: suppliers.items,
      product_versions: products.items,
      business_services: services.items,
      crypto_assets: assets.items,
      dependency_edges: edges.data,
      evidence: { access: evidence ? 'granted' : 'not_permitted', items: evidence?.data ?? [] },
      assessments: {
        access: ingestions ? 'granted' : 'not_permitted',
        cbom_ingestions: (ingestions?.data ?? []).map((i) => ({
          ingestion_id: i.id, supplier_id: i.supplier_id, received_at: i.received_at, evidence_id: i.evidence_id,
          ruleset_version: i.ruleset.version, summary: i.summary,
        })),
      },
      collections: {
        suppliers: suppliers.info,
        product_versions: products.info,
        business_services: services.info,
        crypto_assets: assets.info,
        dependency_edges: info(edges, this.graph.countEdges(ctx)),
        evidence: evidence ? info(evidence, this.evidence.count(ctx)) : null,
        cbom_ingestions: ingestions ? info(ingestions, this.cbom.count(ctx)) : null,
      },
      limits: { max_items_per_collection: SNAPSHOT_LIMITS.per_collection },
      analytics: UNAVAILABLE_ANALYTICS,
    };
  }
}
