import { z } from 'zod';
import {
  BusinessImpactSchema, ConfidenceSchema, DateSchema, EvidenceAssuranceSchema, EvidenceStateSchema, IdSchema,
  LabelSchema, MigrationBudgetSchema, MigrationDeadlineSchema, MoneySchema, NodeRefSchema, QuantumRiskSchema, TenantScopeShape, TimestampSchema,
  TokenSchema,
} from './common.js';

/*
 * Domain entities (v1). Design rules:
 * - Only identity, scope and facts needed for traceability are required; everything else is optional = unknown.
 * - Suppliers, products and services are referenced by aliases; real names are optional and never required.
 * - Quantum risk, business impact and evidence confidence are separate fields.
 */

const EvidenceIds = z.array(IdSchema).max(500);

export const OrganizationSchema = z.strictObject({
  id: IdSchema,
  tenant_id: IdSchema,
  alias: LabelSchema,
  display_name: LabelSchema.optional(),
  sector: LabelSchema.optional(),
  created_at: TimestampSchema.optional(),
  /** Contract 1.3 (additive). Absent = not configured; never defaulted or fabricated. Minor currency units. */
  migration_budget: MigrationBudgetSchema.optional(),
  /** Contract 1.3 (additive). Target date for completing the quantum-safe migration. Absent = not configured. */
  migration_deadline: MigrationDeadlineSchema.optional(),
  /** Contract 1.3 (additive). Set on every profile update. */
  updated_at: TimestampSchema.optional(),
});

export const SupplierSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  /** Anonymous alias shown in shared views. */
  alias: LabelSchema,
  legal_name: LabelSchema.optional(),
  is_anonymous: z.boolean().optional(),
  /** Tier relative to org_id (1 = direct supplier). Unknown when absent. */
  tier: z.int().min(1).max(20).optional(),
  evidence_ids: EvidenceIds.optional(),
});

export const SupplierProductVersionSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  supplier_id: IdSchema,
  product_alias: LabelSchema,
  version: z.string().min(1).max(64).regex(/\S/).optional(),
  release_date: DateSchema.optional(),
  end_of_support: DateSchema.optional(),
});

export const CryptographicAssetSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  owner: NodeRefSchema.optional(),
  component_id: IdSchema.optional(),
  algorithm: TokenSchema.optional(),
  key_size_bits: z.int().positive().optional(),
  curve: TokenSchema.optional(),
  purpose: TokenSchema.optional(),
  evidence_assurance: EvidenceAssuranceSchema.optional(),
  evidence_state: EvidenceStateSchema,
  quantum_risk: QuantumRiskSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  evidence_ids: EvidenceIds.optional(),
});

/**
 * Customer-recorded protection requirement for the data a business service handles (contract 1.2, additive).
 * Used for harvest-now-decrypt-later analysis. Absent means unknown: Qshield never assumes a value.
 */
export const DataProtectionSchema = z.strictObject({
  sensitivity: z.enum(['public', 'internal', 'confidential', 'restricted', 'unknown']),
  /** Years the data must stay confidential after it is captured; absent when not recorded. */
  confidentiality_years: z.int().min(0).max(100).optional(),
  rationale: z.string().max(500).optional(),
});

export const BusinessServiceSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  alias: LabelSchema,
  business_impact: BusinessImpactSchema.optional(),
  data_protection: DataProtectionSchema.optional(),
  value_at_risk: MoneySchema.optional(),
  deadline: DateSchema.optional(),
});

/** Directed edge in a multi-tier graph. Cycles are permitted; algorithms must handle them. */
export const DependencyEdgeSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  from: NodeRefSchema,
  to: NodeRefSchema,
  relation: z.enum(['depends_on', 'supplies', 'embeds', 'hosts', 'uses_crypto']),
  dependency: z.enum(['mandatory', 'optional', 'unknown']),
  tier: z.int().min(1).max(20).optional(),
  evidence_state: EvidenceStateSchema,
  evidence_ids: EvidenceIds.optional(),
  migration_cost: MoneySchema.optional(),
  switch_cost: MoneySchema.optional(),
  deadline: DateSchema.optional(),
  readiness_date: DateSchema.optional(),
});

export const EvidenceKindSchema = z.enum([
  'sanitized_cbom', 'supplier_attestation', 'questionnaire', 'external_discovery', 'document',
  'manual_entry', 'passport', 'qshield_inference',
]);

/** Traceable evidence: source, timestamp, scope, confidence, verification status, optional expiry/review. */
export const EvidenceRecordSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  subject: NodeRefSchema,
  kind: EvidenceKindSchema,
  state: EvidenceStateSchema,
  source: z.strictObject({
    type: z.enum(['customer', 'supplier', 'external_discovery', 'qshield', 'third_party']),
    ref: IdSchema.optional(),
  }),
  collected_at: TimestampSchema,
  assessment_scope_id: IdSchema.optional(),
  confidence: ConfidenceSchema,
  verification: z.strictObject({
    status: z.enum(['unverified', 'pending', 'verified', 'failed', 'not_applicable']),
    verified_at: TimestampSchema.optional(),
    verified_by: IdSchema.optional(),
  }),
  expires_at: TimestampSchema.optional(),
  review_by: DateSchema.optional(),
  /** sha256 of the evidence artifact held by its owner; Qshield need not store the artifact. */
  content_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  supersedes: IdSchema.optional(),
  contradicts: EvidenceIds.optional(),
});

export const AssessmentScopeSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  name: LabelSchema.optional(),
  subjects: z.array(NodeRefSchema).max(1000),
  max_tier: z.int().min(1).max(20).optional(),
  starts_at: TimestampSchema.optional(),
  ends_at: TimestampSchema.optional(),
});

/** Discovery authorization and disclosure authorization are distinct purposes. */
export const ConsentRecordSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  grantor: NodeRefSchema,
  grantee_org_id: IdSchema,
  purpose: z.enum(['assessment', 'evidence_sharing', 'external_discovery', 'passport_publication']),
  data_categories: z.array(TokenSchema).max(50),
  status: z.enum(['active', 'revoked', 'expired']),
  granted_at: TimestampSchema,
  expires_at: TimestampSchema.optional(),
  revoked_at: TimestampSchema.optional(),
  /** Contract 1.5 (additive): tenant of the grantee organization (cross-organization consent, Phase 03). */
  grantee_tenant_id: IdSchema.optional(),
});

export const ReadinessStageSchema = z.enum([
  'unknown', 'not_started', 'planning', 'in_progress', 'hybrid_deployed', 'pqc_ready',
]);

export const SupplierReadinessSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  supplier_id: IdSchema,
  product_version_id: IdSchema.optional(),
  stage: ReadinessStageSchema,
  evidence_state: EvidenceStateSchema,
  confidence: ConfidenceSchema,
  quantum_risk: QuantumRiskSchema.optional(),
  claimed_ready_date: DateSchema.optional(),
  evidence_ids: EvidenceIds.optional(),
  updated_at: TimestampSchema,
});

export const MigrationTaskSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  plan_id: IdSchema.optional(),
  title: LabelSchema,
  target: NodeRefSchema,
  status: z.enum(['todo', 'in_progress', 'blocked', 'done', 'cancelled']),
  depends_on: z.array(IdSchema).max(500).optional(),
  estimated_cost: MoneySchema.optional(),
  effort_days: z.number().nonnegative().optional(),
  earliest_start: DateSchema.optional(),
  deadline: DateSchema.optional(),
});

export const MigrationBlockerSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  task_id: IdSchema.optional(),
  blocking: NodeRefSchema,
  kind: z.enum(['supplier_not_ready', 'missing_evidence', 'contractual', 'technical', 'budget', 'regulatory', 'unknown']),
  evidence_state: EvidenceStateSchema,
  description: z.string().max(500).optional(),
  expected_resolution: DateSchema.optional(),
  resolved_at: TimestampSchema.optional(),
});

const ScenarioParamValue = z.union([z.string().max(200), z.number(), z.boolean()]);

export const ImpactSimulationSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  scenario: z.strictObject({
    name: LabelSchema,
    type: z.enum(['supplier_delay', 'supplier_failure', 'algorithm_break', 'deadline_change', 'custom']),
    targets: z.array(NodeRefSchema).max(100).optional(),
    parameters: z.record(TokenSchema, ScenarioParamValue).optional(),
  }),
  graph_version: IdSchema.optional(),
  status: z.enum(['draft', 'queued', 'running', 'completed', 'failed']),
  requested_at: TimestampSchema,
  completed_at: TimestampSchema.optional(),
  /** Produced by Saibal's simulator; absent until computed. */
  results: z.array(z.strictObject({
    node: NodeRefSchema,
    business_impact: BusinessImpactSchema,
    quantum_risk: QuantumRiskSchema.optional(),
    confidence: ConfidenceSchema,
    delay_days: z.number().optional(),
  })).max(10_000).optional(),
});

export const MigrationPlanSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  revision: z.int().min(1),
  status: z.enum(['draft', 'active', 'superseded']),
  task_ids: z.array(IdSchema).max(10_000),
  critical_path_task_ids: z.array(IdSchema).max(10_000).optional(),
  target_completion: DateSchema.optional(),
  total_estimated_cost: MoneySchema.optional(),
  generated_by: z.enum(['manual', 'optimizer']).optional(),
  created_at: TimestampSchema,
});

export const PASSPORT_SCHEMA_VERSION = '1.0';

/**
 * Contract 1.5 (additive): sanitized assessment summary covered by the passport signature. Counts describe the
 * assessed product version only; they are not a statement that the product or any organization is quantum-safe.
 */
export const PassportAssessmentSchema = z.strictObject({
  ruleset: z.strictObject({ id: TokenSchema, version: TokenSchema }),
  methodology_version: TokenSchema,
  scope: z.literal('product_version'),
  assessed_at: TimestampSchema,
  summary: z.strictObject({
    assets: z.int().min(0),
    assessed: z.int().min(0),
    vulnerable: z.int().min(0),
    transitional: z.int().min(0),
    post_quantum: z.int().min(0),
    hybrid: z.int().min(0),
    unknown: z.int().min(0),
    stale_evidence: z.int().min(0),
    /** Supplier-level readiness from the intelligence engine (the supplier may own other products). */
    supplier_readiness_class: z.enum(['ready', 'partially_ready', 'not_ready', 'insufficiently_assessed']).nullable(),
    supplier_readiness_score: z.number().min(0).max(100).nullable(),
    evidence_confidence: z.enum(['high', 'medium', 'low', 'unknown']),
  }),
  limitations: z.array(z.string().max(300)).max(20),
});

/** Contract 1.5 (additive): digest of an evidence record as it stood at issuance (SHA-256 of its JCS form). */
export const PassportEvidenceDigestSchema = z.strictObject({
  evidence_id: IdSchema,
  kind: EvidenceKindSchema,
  state: EvidenceStateSchema,
  record_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  content_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  expires_at: TimestampSchema.optional(),
});

/**
 * Product/version-specific Quantum Passport. Signing input = canonicalize(passport without `signature`
 * and `revocation`) per RFC 8785 (JCS); see canonical.ts.
 */
export const QuantumPassportSchema = z.strictObject({
  id: IdSchema,
  schema_version: z.literal(PASSPORT_SCHEMA_VERSION),
  ...TenantScopeShape,
  subject: z.strictObject({
    supplier_id: IdSchema,
    product_version_id: IdSchema,
    product_alias: LabelSchema.optional(),
    version: z.string().min(1).max(64).regex(/\S/).optional(),
  }),
  claims: z.strictObject({
    crypto: z.array(z.strictObject({
      algorithm: TokenSchema,
      key_size_bits: z.int().positive().optional(),
      purpose: TokenSchema.optional(),
      evidence_state: EvidenceStateSchema,
    })).max(1000),
    readiness_stage: ReadinessStageSchema.optional(),
    commitment_id: IdSchema.optional(),
  }),
  evidence_ids: EvidenceIds,
  issued_at: TimestampSchema,
  valid_until: TimestampSchema.optional(),
  issuer: z.strictObject({
    issuer_id: IdSchema,
    trust: z.enum(['unknown', 'self_attested', 'customer_verified', 'third_party_audited', 'qshield_verified']),
    key_id: IdSchema.optional(),
  }),
  canonicalization: z.literal('JCS-RFC8785'),
  signature: z.strictObject({
    alg: z.enum(['Ed25519', 'ECDSA-P256-SHA256', 'ML-DSA-65', 'ML-DSA-87']),
    key_id: IdSchema,
    value_b64url: z.string().regex(/^[A-Za-z0-9_-]{16,8192}$/),
    signed_at: TimestampSchema,
  }).optional(),
  revocation: z.strictObject({
    status: z.enum(['active', 'suspended', 'revoked', 'unknown']),
    checked_at: TimestampSchema.optional(),
    revocation_id: IdSchema.optional(),
  }),
  /** Contract 1.5 (additive, signed). */
  assessment: PassportAssessmentSchema.optional(),
  /** Contract 1.5 (additive, signed). */
  evidence_digests: z.array(PassportEvidenceDigestSchema).max(500).optional(),
});

export type Organization = z.infer<typeof OrganizationSchema>;
export type Supplier = z.infer<typeof SupplierSchema>;
export type SupplierProductVersion = z.infer<typeof SupplierProductVersionSchema>;
export type CryptographicAsset = z.infer<typeof CryptographicAssetSchema>;
export type BusinessService = z.infer<typeof BusinessServiceSchema>;
export type DependencyEdge = z.infer<typeof DependencyEdgeSchema>;
export type EvidenceKind = z.infer<typeof EvidenceKindSchema>;
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;
export type AssessmentScope = z.infer<typeof AssessmentScopeSchema>;
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;
export type ReadinessStage = z.infer<typeof ReadinessStageSchema>;
export type SupplierReadiness = z.infer<typeof SupplierReadinessSchema>;
export type MigrationTask = z.infer<typeof MigrationTaskSchema>;
export type MigrationBlocker = z.infer<typeof MigrationBlockerSchema>;
export type ImpactSimulation = z.infer<typeof ImpactSimulationSchema>;
export type MigrationPlan = z.infer<typeof MigrationPlanSchema>;
export type QuantumPassport = z.infer<typeof QuantumPassportSchema>;
export type PassportAssessment = z.infer<typeof PassportAssessmentSchema>;
export type PassportEvidenceDigest = z.infer<typeof PassportEvidenceDigestSchema>;
