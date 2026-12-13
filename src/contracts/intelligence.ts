import { z } from 'zod';
import {
  EvidenceAssuranceSchema, EvidenceStateSchema, IdSchema, LabelSchema, LevelSchema, NodeRefSchema, TimestampSchema,
  TokenSchema,
} from './common.js';
import { ReadinessStageSchema } from './domain.js';

/*
 * Quantum intelligence results (contract 1.4, additive). All of these are deterministic, explainable calculations
 * over the caller's persisted data (see docs/QUANTUM_INTELLIGENCE_ENGINE.md). Scores are ordinal indicators built
 * from documented rules, not statistical attack probabilities. Unknown information is reported as unknown and is
 * never treated as zero risk.
 */

export const INTELLIGENCE_LIMITS = {
  /** Entities loaded per kind for one calculation; larger organizations are reported as truncated. */
  max_nodes_per_kind: 2000,
  max_edges: 5000,
  max_depth: 20,
  max_paths_reported: 3,
} as const;

export const INTELLIGENCE_METHODOLOGY_VERSION = '1.0';

const Explanation = z.string().max(400);
const Freshness = z.enum(['fresh', 'stale', 'none']);

/** Per-asset assessment as used by the intelligence engine (Stage A: inventory integration). */
export const AssetAssessmentSchema = z.strictObject({
  asset_id: IdSchema,
  supplier_id: IdSchema.nullable(),
  product_version_id: IdSchema.nullable(),
  component_id: IdSchema.nullable(),
  algorithm: TokenSchema.nullable(),
  status: z.enum(['assessed', 'insufficient_data', 'not_assessed', 'no_algorithm']),
  classification: z.enum(['vulnerable', 'transitional', 'post_quantum']).nullable(),
  security_basis: z.string().max(64).nullable(),
  /** True when the engine identified a hybrid / composite configuration. */
  hybrid: z.boolean(),
  priority: z.enum(['low', 'medium', 'high']).nullable(),
  /** Intrinsic quantum risk of the asset (unknown when it could not be assessed). */
  risk_level: LevelSchema,
  provenance: z.strictObject({
    /** cbom_ingestion: the stored result of the ingestion that created the asset; engine_on_registry_facts: the
     * existing engine applied to the asset's stored facts; none: nothing to assess. */
    source: z.enum(['cbom_ingestion', 'engine_on_registry_facts', 'none']),
    ruleset_version: z.string().max(32).nullable(),
    /** False when the stored assessment was produced by an older ruleset (re-ingest to refresh). */
    ruleset_current: z.boolean().nullable(),
    ingestion_id: IdSchema.nullable(),
  }),
  evidence: z.strictObject({
    state: EvidenceStateSchema,
    assurance: EvidenceAssuranceSchema.nullable(),
    freshness: Freshness,
    linked: z.int().min(0),
    /** 0..1 weight of the evidence behind this asset (see methodology). */
    confidence_points: z.number().min(0).max(1),
  }),
  /** quantum_risk stored on the registry record, if any (informational; never overrides the engine). */
  declared_quantum_risk: LevelSchema.nullable(),
  explanation: Explanation,
});

export const CryptoInventoryReportSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  ruleset: z.strictObject({ id: z.string().max(64), version: z.string().max(32) }),
  assets: z.array(AssetAssessmentSchema).max(INTELLIGENCE_LIMITS.max_nodes_per_kind),
  summary: z.strictObject({
    total: z.int().min(0), assessed: z.int().min(0), vulnerable: z.int().min(0), transitional: z.int().min(0),
    post_quantum: z.int().min(0), hybrid: z.int().min(0), unknown: z.int().min(0), stale_evidence: z.int().min(0),
    stale_ruleset: z.int().min(0),
  }),
  truncated: z.boolean(),
});

export const ReadinessClassSchema = z.enum(['ready', 'partially_ready', 'not_ready', 'insufficiently_assessed']);

export const RecommendedActionSchema = z.strictObject({
  code: TokenSchema,
  priority: z.enum(['high', 'medium', 'low']),
  action: z.string().max(300),
});

export const SupplierReadinessReportSchema = z.strictObject({
  supplier_id: IdSchema,
  alias: LabelSchema,
  readiness_class: ReadinessClassSchema,
  stage: ReadinessStageSchema,
  /** 0..100 weighted share of migrated cryptography among assessed assets; null when nothing is assessed. */
  readiness_score: z.int().min(0).max(100).nullable(),
  quantum_migration_risk: LevelSchema,
  evidence_confidence: z.strictObject({
    level: z.enum(['high', 'medium', 'low', 'unknown']),
    score: z.number().min(0).max(1).nullable(),
  }),
  /** assessed assets / known assets; null when the supplier has no recorded assets. */
  assessment_coverage: z.number().min(0).max(1).nullable(),
  counts: z.strictObject({
    assets: z.int().min(0), assessed: z.int().min(0), vulnerable: z.int().min(0), transitional: z.int().min(0),
    post_quantum: z.int().min(0), hybrid: z.int().min(0), unknown: z.int().min(0), stale_evidence: z.int().min(0),
    stale_ruleset: z.int().min(0),
  }),
  contributing_assets: z.array(z.strictObject({
    asset_id: IdSchema,
    classification: z.enum(['vulnerable', 'transitional', 'post_quantum']).nullable(),
    hybrid: z.boolean(),
    weight: z.number().min(0),
    points: z.int().min(0).max(100).nullable(),
    reason: z.string().max(300),
  })).max(200),
  commitment: z.strictObject({
    id: IdSchema,
    target_stage: ReadinessStageSchema,
    committed_date: z.iso.date(),
    evidence_state: EvidenceStateSchema,
    /** null when the organization deadline is not configured. */
    after_deadline: z.boolean().nullable(),
  }).nullable(),
  recommended_actions: z.array(RecommendedActionSchema).max(20),
  explanation: z.array(Explanation).max(20),
});

export const SupplierReadinessListSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  methodology_version: z.string().max(16),
  deadline: z.iso.date().nullable(),
  suppliers: z.array(SupplierReadinessReportSchema).max(INTELLIGENCE_LIMITS.max_nodes_per_kind),
  truncated: z.boolean(),
});

export const NodeRiskSchema = z.strictObject({
  node: NodeRefSchema,
  label: z.string().max(200).nullable(),
  /** Risk from the node's own cryptography (assets, suppliers); null for nodes without their own crypto facts. */
  intrinsic_level: LevelSchema.nullable(),
  /** Highest risk reachable through the node's recorded dependencies (or its own), see methodology. */
  propagated_level: LevelSchema,
  business_impact: LevelSchema.nullable(),
  /** Unknown dependencies or unknown edges were reached: the level is a lower bound. */
  uncertain: z.boolean(),
  unknown_dependencies: z.int().min(0),
  direct_contributors: z.array(NodeRefSchema).max(50),
  indirect_contributors: z.int().min(0),
  /** Path from this node to the worst contributor (inclusive). */
  top_path: z.array(NodeRefSchema).max(INTELLIGENCE_LIMITS.max_depth + 1),
  explanation: Explanation,
});

export const RiskPropagationReportSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  methodology_version: z.string().max(16),
  nodes: z.array(NodeRiskSchema).max(INTELLIGENCE_LIMITS.max_nodes_per_kind * 5),
  /** Strongly connected components with more than one node (dependency cycles). */
  cycles: z.array(z.array(NodeRefSchema).max(200)).max(50),
  truncated: z.boolean(),
  limits: z.strictObject({ max_depth: z.int(), max_nodes_per_kind: z.int(), max_edges: z.int() }),
});

export const BlastRadiusReportSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  /** Always true: this is modeled dependency impact from recorded relationships, not an observed incident. */
  modeled: z.literal(true),
  statement: z.string().max(300),
  root: NodeRefSchema,
  root_label: z.string().max(200).nullable(),
  root_risk: LevelSchema,
  affected: z.array(z.strictObject({
    node: NodeRefSchema,
    label: z.string().max(200).nullable(),
    depth: z.int().min(1),
    relation: z.enum(['direct', 'indirect']),
    /** Weakest dependency type on the shortest path (mandatory < unknown < optional). */
    via_dependency: z.enum(['mandatory', 'optional', 'unknown']),
    path: z.array(NodeRefSchema).max(INTELLIGENCE_LIMITS.max_depth + 1),
  })).max(10_000),
  business_services: z.array(z.strictObject({
    id: IdSchema,
    label: z.string().max(200).nullable(),
    impact_level: LevelSchema,
    critical: z.boolean(),
    depth: z.int().min(1),
    via_dependency: z.enum(['mandatory', 'optional', 'unknown']),
  })).max(2000),
  summary: z.strictObject({
    direct: z.int().min(0), indirect: z.int().min(0), business_services: z.int().min(0), critical_services: z.int().min(0),
  }),
  contributing_factors: z.array(Explanation).max(20),
  truncated: z.boolean(),
});

export const BlockerCodeSchema = z.enum([
  'vulnerable_critical_dependency', 'missing_critical_evidence', 'stale_evidence', 'commitment_after_deadline',
  'contradictory_commitment', 'missing_estimate', 'unavailable_alternative', 'plan_dependency_cycle',
  'incomplete_prerequisite', 'constraints_not_configured', 'currency_mismatch',
]);

export const DetectedBlockerSchema = z.strictObject({
  id: IdSchema,
  code: BlockerCodeSchema,
  /** Category from the existing MigrationBlocker contract. */
  kind: z.enum(['supplier_not_ready', 'missing_evidence', 'contractual', 'technical', 'budget', 'regulatory', 'unknown']),
  severity: z.enum(['critical', 'high', 'medium', 'low']),
  subject: NodeRefSchema.nullable(),
  task_id: IdSchema.nullable(),
  evidence_state: EvidenceStateSchema,
  description: z.string().max(500),
  recommended_action: z.string().max(300),
  related: z.array(NodeRefSchema).max(20),
});

export const MigrationBlockerReportSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  plan_id: IdSchema.nullable(),
  blockers: z.array(DetectedBlockerSchema).max(2000),
  summary: z.strictObject({
    total: z.int().min(0),
    critical: z.int().min(0), high: z.int().min(0), medium: z.int().min(0), low: z.int().min(0),
  }),
  truncated: z.boolean(),
});

export type AssetAssessment = z.infer<typeof AssetAssessmentSchema>;
export type CryptoInventoryReport = z.infer<typeof CryptoInventoryReportSchema>;
export type ReadinessClass = z.infer<typeof ReadinessClassSchema>;
export type RecommendedAction = z.infer<typeof RecommendedActionSchema>;
export type SupplierReadinessReport = z.infer<typeof SupplierReadinessReportSchema>;
export type SupplierReadinessList = z.infer<typeof SupplierReadinessListSchema>;
export type NodeRisk = z.infer<typeof NodeRiskSchema>;
export type RiskPropagationReport = z.infer<typeof RiskPropagationReportSchema>;
export type BlastRadiusReport = z.infer<typeof BlastRadiusReportSchema>;
export type BlockerCode = z.infer<typeof BlockerCodeSchema>;
export type DetectedBlocker = z.infer<typeof DetectedBlockerSchema>;
export type MigrationBlockerReport = z.infer<typeof MigrationBlockerReportSchema>;
