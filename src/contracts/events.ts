import { z } from 'zod';
import {
  DateSchema, EvidenceStateSchema, IdSchema, LabelSchema, LevelSchema, NodeRefSchema, PermissionSchema,
  TenantScopeShape, TimestampSchema, TokenSchema,
} from './common.js';
import { EvidenceKindSchema, ReadinessStageSchema } from './domain.js';

/* Integration objects. Each is also the payload of a DomainEvent with the matching event_type. */

export const ExternalDiscoveryJobSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  target: NodeRefSchema,
  /** Discovery requires an active consent with purpose external_discovery. */
  consent_id: IdSchema,
  status: z.enum(['requested', 'running', 'completed', 'failed', 'cancelled']),
  requested_at: TimestampSchema,
  completed_at: TimestampSchema.optional(),
  evidence_ids: z.array(IdSchema).max(500).optional(),
});

export const SupplierEvidenceUpdateSchema = z.strictObject({
  ...TenantScopeShape,
  supplier_id: IdSchema,
  product_version_id: IdSchema.optional(),
  evidence_ids: z.array(IdSchema).min(1).max(500),
  change: z.enum(['added', 'updated', 'revoked', 'expired']),
});

export const MigrationReplanRequestedSchema = z.strictObject({
  ...TenantScopeShape,
  plan_id: IdSchema,
  reason: z.enum(['evidence_changed', 'supplier_delay', 'deadline_changed', 'threat_advisory', 'manual']),
  trigger_ref: IdSchema.optional(),
});

export const ActionItemSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  title: LabelSchema,
  related: NodeRefSchema.optional(),
  assignee_id: IdSchema.optional(),
  priority: z.enum(['low', 'medium', 'high']).nullable(),
  status: z.enum(['open', 'done', 'dismissed']),
  due: DateSchema.optional(),
});

export const SupplierInvitationSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  supplier_id: IdSchema,
  /** Contact details are held outside shared contracts; this is an opaque reference. */
  contact_ref: IdSchema.optional(),
  requested_permissions: z.array(PermissionSchema).max(16),
  /** `declined` is contract 1.5 (additive). */
  status: z.enum(['pending', 'accepted', 'declined', 'expired', 'revoked']),
  invited_at: TimestampSchema,
  expires_at: TimestampSchema,
});

export const EvidenceAccessGrantSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  evidence_ids: z.array(IdSchema).min(1).max(500),
  grantee_org_id: IdSchema,
  permissions: z.array(PermissionSchema).min(1).max(16),
  consent_id: IdSchema,
  granted_at: TimestampSchema,
  expires_at: TimestampSchema.optional(),
  revoked_at: TimestampSchema.optional(),
  /** Contract 1.5 (additive): grantee tenant, the evidence request it answers and any shared passports. */
  grantee_tenant_id: IdSchema.optional(),
  request_id: IdSchema.optional(),
  passport_ids: z.array(IdSchema).max(20).optional(),
});

export const EvidenceRequestSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  supplier_id: IdSchema,
  subject: NodeRefSchema.optional(),
  requested_kinds: z.array(EvidenceKindSchema).min(1).max(10),
  status: z.enum(['open', 'fulfilled', 'declined', 'expired']),
  due: DateSchema.optional(),
});

export const SupplierMigrationCommitmentSchema = z.strictObject({
  id: IdSchema,
  ...TenantScopeShape,
  supplier_id: IdSchema,
  product_version_id: IdSchema.optional(),
  target_stage: ReadinessStageSchema,
  committed_date: DateSchema,
  /** Normally `claimed` until verified. */
  evidence_state: EvidenceStateSchema,
  evidence_ids: z.array(IdSchema).max(500).optional(),
});

/** Advisories may be global (no tenant) or tenant-specific. */
export const ThreatAdvisorySchema = z.strictObject({
  id: IdSchema,
  tenant_id: IdSchema.optional(),
  title: LabelSchema,
  affected_algorithms: z.array(TokenSchema).min(1).max(100),
  quantum_risk_level: LevelSchema,
  published_at: TimestampSchema,
  source_ref: IdSchema.optional(),
});

export const PassportRevocationSchema = z.strictObject({
  revocation_id: IdSchema,
  ...TenantScopeShape,
  passport_id: IdSchema,
  reason: z.enum(['key_compromise', 'superseded', 'evidence_invalidated', 'issuer_withdrawn', 'other']),
  revoked_at: TimestampSchema,
});

const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({
    event_id: IdSchema,
    event_type: z.literal(type),
    schema_version: z.literal('1.0'),
    occurred_at: TimestampSchema,
    ...TenantScopeShape,
    actor_id: IdSchema.optional(),
    correlation_id: IdSchema.optional(),
    payload,
  });

export const DomainEventSchema = z.discriminatedUnion('event_type', [
  envelope('external_discovery_job', ExternalDiscoveryJobSchema),
  envelope('supplier_evidence_update', SupplierEvidenceUpdateSchema),
  envelope('migration_replan_requested', MigrationReplanRequestedSchema),
  envelope('action_item', ActionItemSchema),
  envelope('supplier_invitation', SupplierInvitationSchema),
  envelope('evidence_access_grant', EvidenceAccessGrantSchema),
  envelope('evidence_request', EvidenceRequestSchema),
  envelope('supplier_migration_commitment', SupplierMigrationCommitmentSchema),
  envelope('threat_advisory', ThreatAdvisorySchema),
  envelope('passport_revocation', PassportRevocationSchema),
]);

export type ExternalDiscoveryJob = z.infer<typeof ExternalDiscoveryJobSchema>;
export type SupplierEvidenceUpdate = z.infer<typeof SupplierEvidenceUpdateSchema>;
export type MigrationReplanRequested = z.infer<typeof MigrationReplanRequestedSchema>;
export type ActionItem = z.infer<typeof ActionItemSchema>;
export type SupplierInvitation = z.infer<typeof SupplierInvitationSchema>;
export type EvidenceAccessGrant = z.infer<typeof EvidenceAccessGrantSchema>;
export type EvidenceRequest = z.infer<typeof EvidenceRequestSchema>;
export type SupplierMigrationCommitment = z.infer<typeof SupplierMigrationCommitmentSchema>;
export type ThreatAdvisory = z.infer<typeof ThreatAdvisorySchema>;
export type PassportRevocation = z.infer<typeof PassportRevocationSchema>;
export type DomainEvent = z.infer<typeof DomainEventSchema>;
export type DomainEventType = DomainEvent['event_type'];
