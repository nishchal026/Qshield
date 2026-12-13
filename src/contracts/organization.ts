import { z } from 'zod';
import { CbomIngestionSummarySchema } from './cbom.js';
import {
  BusinessImpactSchema, DateSchema, IdSchema, LabelSchema, MigrationBudgetSchema, MigrationDeadlineSchema, MoneySchema, TimestampSchema, TokenSchema,
} from './common.js';
import {
  BusinessServiceSchema, CryptographicAssetSchema, DataProtectionSchema, DependencyEdgeSchema,
  EvidenceRecordSchema, OrganizationSchema, SupplierProductVersionSchema, SupplierSchema,
} from './domain.js';

/*
 * Organization profile, migration constraints, live snapshot and registry update contracts (contract 1.3, additive).
 *
 * Money: migration budgets are integer MINOR units of a supported ISO 4217 currency (INR -> paise, USD -> cents,
 * EUR -> cents, GBP -> pence), so no floating-point rounding is ever stored. Missing constraints are absent (never
 * 0): a budget of 0 is a configured zero budget, an absent budget is "not configured".
 * Deadline: an ISO 8601 calendar date (YYYY-MM-DD, no time or zone), validated as a real calendar day.
 */

/**
 * Partial update of the caller's own organization. id, tenant_id and created_at are immutable and rejected as
 * unknown fields; scope always comes from the authenticated AccessContext. `null` clears an optional field (a cleared
 * constraint becomes "not configured", never 0). `expected_revision` enables optimistic concurrency.
 */
export const OrganizationUpdateSchema = z.strictObject({
  alias: LabelSchema.optional(),
  display_name: LabelSchema.nullable().optional(),
  sector: LabelSchema.nullable().optional(),
  migration_budget: MigrationBudgetSchema.nullable().optional(),
  migration_deadline: MigrationDeadlineSchema.nullable().optional(),
  expected_revision: z.int().min(1).optional(),
}).refine((u) => Object.keys(u).some((k) => k !== 'expected_revision'), {
  message: 'at least one field to update is required', path: ['(root)'],
});

/* ---------- Registry updates (PATCH). Immutable: id, scope, ownership (supplier_id, owner). null clears. ---------- */

const EvidenceIdList = z.array(IdSchema).max(500);
const optionalNullable = <T extends z.ZodType>(s: T) => s.nullable().optional();
const atLeastOne = { message: 'at least one field to update is required', path: ['(root)'] };
const nonEmpty = (u: object) => Object.keys(u).length > 0;

export const SupplierUpdateSchema = z.strictObject({
  alias: LabelSchema.optional(),
  legal_name: optionalNullable(LabelSchema),
  is_anonymous: optionalNullable(z.boolean()),
  tier: optionalNullable(SupplierSchema.shape.tier.unwrap()),
  evidence_ids: optionalNullable(EvidenceIdList),
}).refine(nonEmpty, atLeastOne);

export const ProductVersionUpdateSchema = z.strictObject({
  product_alias: LabelSchema.optional(),
  version: optionalNullable(SupplierProductVersionSchema.shape.version.unwrap()),
  release_date: optionalNullable(DateSchema),
  end_of_support: optionalNullable(DateSchema),
}).refine(nonEmpty, atLeastOne);

export const BusinessServiceUpdateSchema = z.strictObject({
  alias: LabelSchema.optional(),
  business_impact: optionalNullable(BusinessImpactSchema),
  data_protection: optionalNullable(DataProtectionSchema),
  value_at_risk: optionalNullable(MoneySchema),
  deadline: optionalNullable(DateSchema),
}).refine(nonEmpty, atLeastOne);

const asset = CryptographicAssetSchema.shape;
export const CryptoAssetUpdateSchema = z.strictObject({
  component_id: optionalNullable(asset.component_id.unwrap()),
  algorithm: optionalNullable(asset.algorithm.unwrap()),
  key_size_bits: optionalNullable(asset.key_size_bits.unwrap()),
  curve: optionalNullable(asset.curve.unwrap()),
  purpose: optionalNullable(asset.purpose.unwrap()),
  evidence_assurance: optionalNullable(asset.evidence_assurance.unwrap()),
  evidence_state: asset.evidence_state.optional(),
  quantum_risk: optionalNullable(asset.quantum_risk.unwrap()),
  confidence: optionalNullable(asset.confidence.unwrap()),
  evidence_ids: optionalNullable(EvidenceIdList),
}).refine(nonEmpty, atLeastOne);

/** Crypto-asset fields that describe the cryptography itself; changing them invalidates any recorded quantum_risk. */
export const CRYPTO_FACT_FIELDS = ['component_id', 'algorithm', 'key_size_bits', 'curve', 'purpose', 'evidence_assurance'] as const;

/* ---------- Live organization snapshot ---------- */

/** Maximum items returned per collection in one snapshot; use the paged list endpoints for more. */
export const SNAPSHOT_LIMITS = { per_collection: 500 } as const;

const CollectionInfoSchema = z.strictObject({
  returned: z.int().min(0),
  total: z.int().min(0),
  truncated: z.boolean(),
});

/** An analytic that Qshield does not compute yet. Never a score of zero, never "no risk". */
export const UnavailableAnalyticSchema = z.strictObject({
  status: z.literal('not_available'),
  reason: z.literal('not_implemented'),
  /** Roadmap phase (docs/MASTER_ROADMAP.md) expected to provide it. */
  planned_phase: z.string().regex(/^\d{2}$/),
});

/** Contract 1.4 (additive): an analytic computed by a backend engine, with the endpoint that serves it. */
export const AvailableAnalyticSchema = z.strictObject({
  status: z.literal('available'),
  /** API path relative to /api/v1 (may contain a `{plan_id}` / `{id}` placeholder). */
  endpoint: z.string().max(120).regex(/^\/[a-z0-9/{}_-]+$/),
});

const Analytic = z.union([AvailableAnalyticSchema, UnavailableAnalyticSchema]);

export const SnapshotAnalyticsSchema = z.strictObject({
  supplier_readiness: Analytic,
  risk_propagation: Analytic,
  blast_radius: Analytic,
  migration_blockers: Analytic,
  critical_path: Analytic,
  impact_simulation: Analytic,
  migration_optimization: Analytic,
  continuous_reassessment: Analytic,
});

export const EvidenceViewSchema = z.strictObject({
  data: EvidenceRecordSchema,
  meta: z.strictObject({ version: z.int().min(1), expired: z.boolean() }),
});

/** Minimal provenance of one sanitized CBOM ingestion (no per-component results, file name or source paths). */
export const SnapshotCbomAssessmentSchema = z.strictObject({
  ingestion_id: IdSchema,
  supplier_id: IdSchema,
  received_at: TimestampSchema,
  evidence_id: IdSchema,
  ruleset_version: TokenSchema,
  summary: CbomIngestionSummarySchema,
});

const AccessSchema = z.enum(['granted', 'not_permitted']);
const max = SNAPSHOT_LIMITS.per_collection;

export const OrganizationSnapshotSchema = z.strictObject({
  snapshot_version: z.literal('1.0'),
  /** Always "real": computed from persisted data only. Demo data never comes from the API. */
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  /** The caller's own, authenticated scope. */
  scope: z.strictObject({ tenant_id: IdSchema, org_id: IdSchema }),
  /** null until the organization profile is provisioned (first registry write or PATCH /organization). */
  organization: OrganizationSchema.nullable(),
  organization_revision: z.int().min(1).nullable(),
  suppliers: z.array(SupplierSchema).max(max),
  product_versions: z.array(SupplierProductVersionSchema).max(max),
  business_services: z.array(BusinessServiceSchema).max(max),
  crypto_assets: z.array(CryptographicAssetSchema).max(max),
  dependency_edges: z.array(DependencyEdgeSchema).max(max),
  evidence: z.strictObject({ access: AccessSchema, items: z.array(EvidenceViewSchema).max(max) }),
  assessments: z.strictObject({ access: AccessSchema, cbom_ingestions: z.array(SnapshotCbomAssessmentSchema).max(max) }),
  /** Per-collection counts; null where the caller lacks the permission (counts are not disclosed either). */
  collections: z.strictObject({
    suppliers: CollectionInfoSchema,
    product_versions: CollectionInfoSchema,
    business_services: CollectionInfoSchema,
    crypto_assets: CollectionInfoSchema,
    dependency_edges: CollectionInfoSchema,
    evidence: CollectionInfoSchema.nullable(),
    cbom_ingestions: CollectionInfoSchema.nullable(),
  }),
  limits: z.strictObject({ max_items_per_collection: z.int().min(1) }),
  analytics: SnapshotAnalyticsSchema,
});

export type OrganizationUpdate = z.infer<typeof OrganizationUpdateSchema>;
export type SupplierUpdate = z.infer<typeof SupplierUpdateSchema>;
export type ProductVersionUpdate = z.infer<typeof ProductVersionUpdateSchema>;
export type BusinessServiceUpdate = z.infer<typeof BusinessServiceUpdateSchema>;
export type CryptoAssetUpdate = z.infer<typeof CryptoAssetUpdateSchema>;
export type SnapshotAnalytics = z.infer<typeof SnapshotAnalyticsSchema>;
export type EvidenceView = z.infer<typeof EvidenceViewSchema>;
export type SnapshotCbomAssessment = z.infer<typeof SnapshotCbomAssessmentSchema>;
export type OrganizationSnapshot = z.infer<typeof OrganizationSnapshotSchema>;
