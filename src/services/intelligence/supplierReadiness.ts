import {
  INTELLIGENCE_METHODOLOGY_VERSION, type AccessContext, type AssetAssessment, type RecommendedAction, type ReadinessClass,
  type SupplierReadiness, type SupplierReadinessList, type SupplierReadinessReport,
} from '../../contracts/index.js';
import { ApiError } from '../../middleware/errors.js';
import type { SupplierIntelligence } from '../boundaries.js';
import { assessAssets, levelOf, levelRank, loadOrgData, type IntelligenceDeps, type OrgData } from './context.js';

/*
 * Supplier readiness methodology v1.0 (docs/QUANTUM_INTELLIGENCE_ENGINE.md). Deterministic and explainable:
 *   points:   post_quantum 100 · transitional hybrid (composite) 70 · other transitional 60 · vulnerable 0
 *   weight:   engine priority (high 3, medium 2, low/none 1) x exposure (capability-only assurance 0.5, else 1)
 *   score:    round(sum(weight * points) / sum(weight)) over ASSESSED assets only; null if none is assessed
 *   coverage: assessed assets / recorded assets
 *   evidence confidence: mean per-asset confidence points (verified 1, confirmed/observed 0.8, claimed 0.5,
 *             inferred 0.3, unknown 0.1, stale/contradictory/expired 0) -> high >= 0.75, medium >= 0.45, else low
 * Unassessed assets never raise the score; they lower coverage and confidence and keep the risk at least medium.
 */

export const READINESS_POINTS = { post_quantum: 100, hybrid: 70, transitional: 60, vulnerable: 0 } as const;
const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 } as const;

const points = (a: AssetAssessment): number | null => {
  if (a.status !== 'assessed' || a.classification === null) return null;
  if (a.classification === 'vulnerable') return READINESS_POINTS.vulnerable;
  if (a.classification === 'post_quantum') return READINESS_POINTS.post_quantum;
  return a.hybrid ? READINESS_POINTS.hybrid : READINESS_POINTS.transitional;
};
const weight = (a: AssetAssessment): number => (a.priority ? PRIORITY_WEIGHT[a.priority] : 1) * (a.evidence.assurance === 'capability' ? 0.5 : 1);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function confidenceLevel(score: number | null): SupplierReadinessReport['evidence_confidence']['level'] {
  if (score === null) return 'unknown';
  return score >= 0.75 ? 'high' : score >= 0.45 ? 'medium' : 'low';
}

/** Readiness of one supplier from its assessed assets (pure; exported for tests). */
export function computeReadiness(supplier: { id: string; alias: string }, assets: AssetAssessment[], data: Pick<OrgData, 'commitments' | 'organization'>): SupplierReadinessReport {
  const sorted = [...assets].sort((a, b) => a.asset_id.localeCompare(b.asset_id));
  const assessed = sorted.filter((a) => points(a) !== null);
  const count = (f: (a: AssetAssessment) => boolean) => sorted.filter(f).length;
  const counts = {
    assets: sorted.length,
    assessed: assessed.length,
    vulnerable: count((a) => a.status === 'assessed' && a.classification === 'vulnerable'),
    transitional: count((a) => a.status === 'assessed' && a.classification === 'transitional'),
    post_quantum: count((a) => a.status === 'assessed' && a.classification === 'post_quantum'),
    hybrid: count((a) => a.status === 'assessed' && a.hybrid),
    unknown: sorted.length - assessed.length,
    stale_evidence: count((a) => a.evidence.freshness === 'stale'),
    stale_ruleset: count((a) => a.provenance.ruleset_current === false),
  };
  const wSum = assessed.reduce((s, a) => s + weight(a), 0);
  const score = assessed.length ? Math.round(assessed.reduce((s, a) => s + weight(a) * points(a)!, 0) / wSum) : null;
  const coverage = sorted.length ? round2(assessed.length / sorted.length) : null;
  const confidenceScore = sorted.length ? round2(sorted.reduce((s, a) => s + a.evidence.confidence_points, 0) / sorted.length) : null;
  const confidence = confidenceLevel(confidenceScore);

  let cls: ReadinessClass;
  if (score === null || coverage === null || coverage < 0.5) cls = 'insufficiently_assessed';
  else if (counts.vulnerable > 0) cls = score < 40 ? 'not_ready' : 'partially_ready';
  // "ready" needs every recorded asset assessed as post-quantum: a hybrid or transitional asset still depends on
  // classical cryptography, so it limits the claim (partially ready, stage hybrid_deployed / in_progress).
  else if (coverage === 1 && counts.post_quantum === sorted.length && counts.stale_evidence === 0 && counts.stale_ruleset === 0 && (confidenceScore ?? 0) >= 0.45) cls = 'ready';
  else cls = 'partially_ready';

  const stage = cls === 'insufficiently_assessed' ? 'unknown'
    : cls === 'ready' ? 'pqc_ready'
      : cls === 'not_ready' ? (counts.hybrid ? 'in_progress' : 'not_started')
        : counts.hybrid ? 'hybrid_deployed' : 'in_progress';

  // Risk: worst assessed asset; critical when vulnerable assets carry most of the weight; at least medium when
  // anything is unknown or stale (uncertainty is not safety).
  let risk: SupplierReadinessReport['quantum_migration_risk'] = 'unknown';
  if (assessed.length) {
    let rank = Math.max(...assessed.map((a) => levelRank(a.risk_level)));
    const vulnShare = assessed.filter((a) => a.classification === 'vulnerable').reduce((s, a) => s + weight(a), 0) / wSum;
    if (vulnShare >= 0.5 && rank === levelRank('high')) rank = levelRank('critical');
    if ((counts.unknown > 0 || counts.stale_evidence > 0) && rank < levelRank('medium')) rank = levelRank('medium');
    risk = levelOf(rank);
  }

  const deadline = data.organization?.migration_deadline ?? null;
  const commitments = data.commitments.filter((c) => c.supplier_id === supplier.id)
    .sort((a, b) => b.committed_date.localeCompare(a.committed_date) || a.id.localeCompare(b.id));
  const c = commitments[0];
  const commitment = c ? { id: c.id, target_stage: c.target_stage, committed_date: c.committed_date, evidence_state: c.evidence_state, after_deadline: deadline ? c.committed_date > deadline : null } : null;

  const actions: RecommendedAction[] = [];
  if (!sorted.length) actions.push({ code: 'request_inventory', priority: 'high', action: 'No cryptographic inventory is recorded for this supplier: request a sanitized CBOM.' });
  if (counts.vulnerable) actions.push({ code: 'plan_vulnerable_migration', priority: 'high', action: `Plan migration of ${counts.vulnerable} quantum-vulnerable asset(s) to standardised post-quantum or hybrid cryptography.` });
  if (counts.unknown) actions.push({ code: 'complete_assessment', priority: 'high', action: `Obtain algorithm details for ${counts.unknown} unassessed asset(s); they are treated as unknown, not safe.` });
  if (counts.stale_evidence) actions.push({ code: 'refresh_evidence', priority: 'medium', action: `Refresh ${counts.stale_evidence} asset(s) whose evidence is stale, expired or contradictory.` });
  if (counts.stale_ruleset) actions.push({ code: 'reingest_cbom', priority: 'medium', action: `Re-ingest the CBOM: ${counts.stale_ruleset} asset(s) were assessed with an older ruleset.` });
  if (counts.vulnerable && !commitment) actions.push({ code: 'request_commitment', priority: 'medium', action: 'Request a dated migration commitment from the supplier.' });
  if (commitment?.after_deadline) actions.push({ code: 'commitment_after_deadline', priority: 'high', action: `The supplier's commitment (${commitment.committed_date}) is after the migration deadline (${deadline}); evaluate upgrade or replacement alternatives.` });
  if (sorted.length && confidence === 'low') actions.push({ code: 'verify_evidence', priority: 'medium', action: 'Evidence confidence is low: seek observed or independently verified evidence.' });
  if (counts.transitional) actions.push({ code: 'complete_hybrid_transition', priority: 'low', action: 'Hybrid deployments are transitional: plan the move to standardised post-quantum algorithms.' });

  const explanation = [
    score === null ? 'No asset could be assessed, so no readiness score is given (insufficient assessment, not zero risk).'
      : `Readiness score ${score}/100: weighted average of ${assessed.length} assessed asset(s) (post-quantum 100, hybrid 70, transitional 60, vulnerable 0; weight = priority x exposure).`,
    coverage === null ? 'Assessment coverage: no assets recorded.' : `Assessment coverage ${Math.round(coverage * 100)}% (${assessed.length} of ${sorted.length} assets).`,
    `Evidence confidence ${confidence}${confidenceScore === null ? '' : ` (${confidenceScore})`}: mean confidence of the evidence behind each asset.`,
    `Classification ${cls.replace(/_/g, ' ')}; quantum migration risk ${risk}.`,
    ...(cls !== 'ready' && counts.post_quantum > 0 && counts.post_quantum < sorted.length ? ['Some assets are post-quantum, but readiness requires every recorded asset to be assessed as post-quantum (hybrid and transitional assets limit the claim).'] : []),
    ...(commitment ? [`Supplier commitment (${commitment.evidence_state}): ${commitment.target_stage} by ${commitment.committed_date}; a commitment is a claim and does not change the score.`] : []),
  ];

  return {
    supplier_id: supplier.id, alias: supplier.alias, readiness_class: cls, stage, readiness_score: score,
    quantum_migration_risk: risk,
    evidence_confidence: { level: confidence, score: confidenceScore },
    assessment_coverage: coverage, counts,
    contributing_assets: sorted.map((a) => ({
      asset_id: a.asset_id, classification: a.classification, hybrid: a.hybrid, weight: weight(a), points: points(a),
      reason: points(a) === null ? `Not assessed (${a.status.replace(/_/g, ' ')}).`
        : `${a.classification}${a.hybrid ? ' (hybrid)' : ''}, priority ${a.priority ?? 'none'}, evidence ${a.evidence.state}${a.evidence.freshness === 'stale' ? ' (stale)' : ''}.`,
    })).sort((x, y) => y.weight - x.weight || (x.points ?? 101) - (y.points ?? 101) || x.asset_id.localeCompare(y.asset_id)).slice(0, 200),
    commitment,
    recommended_actions: actions,
    explanation,
  };
}

export function readinessFromData(data: OrgData, assessments = assessAssets(data)): SupplierReadinessReport[] {
  const bySupplier = new Map<string, AssetAssessment[]>();
  for (const a of assessments) if (a.supplier_id) bySupplier.set(a.supplier_id, [...(bySupplier.get(a.supplier_id) ?? []), a]);
  return [...data.suppliers].sort((a, b) => a.id.localeCompare(b.id))
    .map((s) => computeReadiness(s, bySupplier.get(s.id) ?? [], data));
}

/** Supplier readiness service; also implements the SupplierIntelligence module boundary. */
export class SupplierReadinessService implements SupplierIntelligence {
  constructor(private readonly deps: IntelligenceDeps) {}

  list(ctx: AccessContext, now = new Date()): SupplierReadinessList {
    const data = loadOrgData(this.deps, ctx);
    return {
      mode: 'real', generated_at: now.toISOString(), methodology_version: INTELLIGENCE_METHODOLOGY_VERSION,
      deadline: data.organization?.migration_deadline ?? null, suppliers: readinessFromData(data), truncated: data.truncated,
    };
  }

  report(ctx: AccessContext, supplierId: string): SupplierReadinessReport {
    const r = this.list(ctx).suppliers.find((s) => s.supplier_id === supplierId);
    if (!r) throw new ApiError(404, 'not_found', 'Supplier not found.');
    return r;
  }

  /** Boundary adapter: the report expressed as the SupplierReadiness contract (computed, never stored). */
  async readiness(ctx: AccessContext, supplierId: string): Promise<SupplierReadiness> {
    const r = this.report(ctx, supplierId);
    return {
      id: `readiness:${supplierId}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, supplier_id: supplierId, stage: r.stage,
      evidence_state: 'inferred',
      confidence: { level: r.evidence_confidence.level, ...(r.evidence_confidence.score === null ? {} : { score: r.evidence_confidence.score }) },
      quantum_risk: { level: r.quantum_migration_risk, rationale: r.explanation[0]?.slice(0, 500) ?? '' },
      ...(r.commitment ? { claimed_ready_date: r.commitment.committed_date } : {}),
      updated_at: new Date().toISOString(),
    };
  }
}
