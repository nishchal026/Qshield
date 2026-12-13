import { z } from 'zod';
import { CurrencyCodeSchema, IdSchema, LevelSchema, NodeRefSchema, TimestampSchema, TokenSchema } from './common.js';
import { OrganizationSchema } from './domain.js';
import {
  CryptoInventoryReportSchema, MigrationBlockerReportSchema, ReadinessClassSchema,
} from './intelligence.js';
import { FeasibilitySchema, OptimizationResultSchema, PlanEvaluationSchema } from './migration.js';

/*
 * Phase 03 (contract 1.5, additive): continuous reassessment runs, derived actions, evidence-driven alerts and the
 * migration decision report. Everything is computed from the caller's persisted data by the existing engines; no
 * external threat feed is connected and nothing here is fabricated.
 */

export const REASSESSMENT_LIMITS = { runs_kept_per_org: 200, plans_per_run: 5, changes_per_run: 100 } as const;

export const ReassessmentTriggerTypeSchema = z.enum([
  'supplier_evidence_update', 'supplier_invitation', 'evidence_request', 'evidence_access_grant',
  'supplier_migration_commitment', 'passport_revocation', 'registry_update', 'cbom_ingestion', 'discovery_import',
  'stale_check', 'manual',
]);

const SupplierSnapshot = z.strictObject({
  supplier_id: IdSchema,
  readiness_class: ReadinessClassSchema,
  stage: TokenSchema,
  readiness_score: z.int().min(0).max(100).nullable(),
  risk: LevelSchema,
  confidence: z.enum(['high', 'medium', 'low', 'unknown']),
  stale_evidence: z.int().min(0),
});
const PlanSnapshot = z.strictObject({
  plan_id: IdSchema,
  feasibility: FeasibilitySchema,
  completion_week: z.int().min(0).nullable(),
  total_cost_minor: z.int().min(0).nullable(),
  currency: CurrencyCodeSchema,
});

export const ReassessmentChangeSchema = z.strictObject({
  kind: z.enum(['supplier_readiness', 'supplier_risk', 'evidence_freshness', 'blockers', 'plan_feasibility', 'supplier_added']),
  subject: NodeRefSchema.nullable(),
  from: z.string().max(60).nullable(),
  to: z.string().max(60),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
  message: z.string().max(300),
});

export const ReassessmentRunSchema = z.strictObject({
  id: IdSchema,
  tenant_id: IdSchema,
  org_id: IdSchema,
  trigger: z.strictObject({ type: ReassessmentTriggerTypeSchema, event_id: IdSchema.nullable(), ref: IdSchema.nullable() }),
  status: z.enum(['completed', 'failed']),
  started_at: TimestampSchema,
  completed_at: TimestampSchema,
  /** Suppliers named by the trigger (all suppliers are recomputed; these are the ones the change concerned). */
  affected_supplier_ids: z.array(IdSchema).max(500),
  snapshot: z.strictObject({
    suppliers: z.array(SupplierSnapshot).max(500),
    blockers_total: z.int().min(0),
    blockers_critical: z.int().min(0),
    stale_evidence: z.int().min(0),
    plans: z.array(PlanSnapshot).max(REASSESSMENT_LIMITS.plans_per_run),
  }),
  /** Differences from the previous completed run (empty for the first run). */
  changes: z.array(ReassessmentChangeSchema).max(REASSESSMENT_LIMITS.changes_per_run),
  methodology: z.string().max(400),
});

export const ReassessmentRunRequestSchema = z.strictObject({
  /** Also mark expired evidence stale first (needs evidence:write). */
  stale_check: z.boolean().optional(),
});

export const ActionSchema = z.strictObject({
  /** Stable for the same finding, so actions can be tracked across reloads. */
  id: IdSchema,
  priority: z.enum(['high', 'medium', 'low']),
  category: z.enum(['evidence', 'supplier', 'dependency', 'plan', 'passport', 'trust']),
  title: z.string().max(200),
  reason: z.string().max(500),
  related: NodeRefSchema.nullable(),
  source: z.strictObject({ rule: TokenSchema, endpoint: z.string().max(120) }),
});
export const ActionListSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  actions: z.array(ActionSchema).max(500),
  sections: z.record(z.string(), z.enum(['included', 'not_permitted', 'no_plan'])),
  statement: z.string().max(400),
});

export const AlertSchema = z.strictObject({
  id: IdSchema,
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
  title: z.string().max(200),
  detail: z.string().max(400),
  subject: NodeRefSchema.nullable(),
  occurred_at: TimestampSchema,
  source: z.enum(['reassessment', 'evidence_lifecycle', 'passport', 'local_ruleset']),
  ref: IdSchema.nullable(),
});
export const AlertListSchema = z.strictObject({
  mode: z.literal('real'),
  generated_at: TimestampSchema,
  advisory_feed: z.strictObject({ connected: z.literal(false), statement: z.string().max(400) }),
  alerts: z.array(AlertSchema).max(500),
  statement: z.string().max(400),
});

const Section = <T extends z.ZodType>(s: T) => z.union([
  z.strictObject({ status: z.literal('included'), data: s }),
  z.strictObject({ status: z.enum(['not_permitted', 'no_plan', 'not_available']), reason: z.string().max(300) }),
]);

export const MigrationDecisionReportSchema = z.strictObject({
  mode: z.literal('real'),
  report_version: z.literal('1.0'),
  generated_at: TimestampSchema,
  generated_by: IdSchema,
  fictional: z.boolean(),
  organization: OrganizationSchema.nullable(),
  constraints: z.strictObject({
    budget_minor: z.int().min(0).nullable(),
    currency: CurrencyCodeSchema.nullable(),
    deadline: z.iso.date().nullable(),
  }),
  inventory: Section(z.strictObject({ ruleset_version: TokenSchema, summary: CryptoInventoryReportSchema.shape.summary })),
  supplier_readiness: Section(z.array(z.strictObject({
    supplier_id: IdSchema, alias: z.string().max(200), readiness_class: ReadinessClassSchema, stage: TokenSchema,
    readiness_score: z.int().min(0).max(100).nullable(), risk: LevelSchema, evidence_confidence: z.enum(['high', 'medium', 'low', 'unknown']),
    stale_evidence: z.int().min(0), commitment_date: z.iso.date().nullable(), commitment_after_deadline: z.boolean().nullable(),
  })).max(500)),
  evidence: Section(z.strictObject({ total: z.int().min(0), by_state: z.record(z.string(), z.int().min(0)), expired: z.int().min(0) })),
  vulnerable_dependencies: Section(z.array(z.strictObject({
    node: NodeRefSchema, label: z.string().max(200).nullable(), propagated_level: LevelSchema, uncertain: z.boolean(), explanation: z.string().max(500),
  })).max(100)),
  business_service_impact: Section(z.array(z.strictObject({
    service_id: IdSchema, label: z.string().max(200).nullable(), propagated_risk: LevelSchema, business_impact: LevelSchema.nullable(), uncertain: z.boolean(),
  })).max(200)),
  blockers: Section(MigrationBlockerReportSchema),
  plan: Section(z.strictObject({
    plan_id: IdSchema, name: z.string().max(200), fictional: z.boolean(), baseline: PlanEvaluationSchema,
  })),
  alternatives: Section(OptimizationResultSchema),
  passports: Section(z.array(z.strictObject({
    passport_id: IdSchema, supplier_id: IdSchema, product_version_id: IdSchema, status: z.enum(['active', 'revoked', 'expired']),
    issued_at: TimestampSchema, valid_until: TimestampSchema.nullable(), alg: TokenSchema.nullable(),
  })).max(200)),
  assumptions: z.array(z.string().max(400)).max(30),
  limitations: z.array(z.string().max(400)).max(30),
});

export type ReassessmentRun = z.infer<typeof ReassessmentRunSchema>;
export type ReassessmentChange = z.infer<typeof ReassessmentChangeSchema>;
export type ReassessmentTriggerType = z.infer<typeof ReassessmentTriggerTypeSchema>;
export type Action = z.infer<typeof ActionSchema>;
export type ActionList = z.infer<typeof ActionListSchema>;
export type Alert = z.infer<typeof AlertSchema>;
export type AlertList = z.infer<typeof AlertListSchema>;
export type MigrationDecisionReport = z.infer<typeof MigrationDecisionReportSchema>;
