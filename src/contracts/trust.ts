import { z } from 'zod';
import { CbomIngestionRequestSchema, CbomIngestionSummarySchema } from './cbom.js';
import { DateSchema, IdSchema, LabelSchema, TimestampSchema, TokenSchema } from './common.js';
import { ConsentRecordSchema, EvidenceKindSchema, QuantumPassportSchema } from './domain.js';
import {
  EvidenceAccessGrantSchema, EvidenceRequestSchema, ExternalDiscoveryJobSchema, PassportRevocationSchema, SupplierInvitationSchema,
} from './events.js';

/*
 * Phase 03 (contract 1.5, additive): signed Quantum Readiness Passports, the supplier trust network (invitations,
 * evidence requests, consent and scoped access grants) and authorized discovery imports.
 *
 * Trust model: an enterprise organization and a supplier organization are separate (tenant_id, org_id) scopes.
 * A relationship exists only after a supplier principal presents a one-time invitation code; every cross-organization
 * read is then bound to the caller's own scope on one side of that relationship plus an active, unexpired,
 * unrevoked grant. Nothing here widens tenant isolation for ordinary records.
 */

export const TRUST_LIMITS = {
  invitation_max_days: 30,
  invitation_default_days: 14,
  grant_max_days: 90,
  evidence_per_grant: 100,
  passports_per_grant: 20,
  passport_max_validity_days: 365,
  passport_default_validity_days: 90,
} as const;

const Note = z.string().max(300).regex(/\S/);
export const OrgRefSchema = z.strictObject({ tenant_id: IdSchema, org_id: IdSchema });

/* ---------- Quantum Readiness Passport ---------- */

/** Algorithms this build can sign or verify. ML-DSA-65 needs a runtime whose OpenSSL provides it. */
export const PASSPORT_SIGNATURE_ALGS = ['Ed25519', 'ML-DSA-65'] as const;
export const PassportSignatureAlgSchema = z.enum(PASSPORT_SIGNATURE_ALGS);

export const PassportIssueRequestSchema = z.strictObject({
  supplier_id: IdSchema,
  product_version_id: IdSchema,
  validity_days: z.int().min(1).max(TRUST_LIMITS.passport_max_validity_days).optional(),
});

export const PassportRevokeRequestSchema = z.strictObject({ reason: PassportRevocationSchema.shape.reason });

/** The document to verify is checked by the verifier, so it is accepted as unknown JSON and reported, not rejected. */
export const PassportVerifyRequestSchema = z.strictObject({ passport: z.unknown() });

export const PassportStatusSchema = z.enum(['active', 'revoked', 'expired']);

export const PassportRecordSchema = z.strictObject({
  /** Signed passport; `revocation` reflects the server-side status at read time and is not signed. */
  data: QuantumPassportSchema,
  meta: z.strictObject({
    status: PassportStatusSchema,
    issued_by: IdSchema,
    revocation: PassportRevocationSchema.nullable(),
  }),
});

export const VerificationStatusSchema = z.enum([
  'valid', 'invalid_signature', 'untrusted_issuer', 'expired', 'not_yet_valid', 'revoked', 'unsupported_algorithm',
  'malformed', 'unsigned', 'revocation_unknown',
]);
export const VerificationCheckSchema = z.strictObject({
  check: z.enum(['schema', 'algorithm', 'issuer_trust', 'signature', 'issued_at', 'expiry', 'revocation', 'evidence_consistency']),
  result: z.enum(['pass', 'fail', 'warn', 'not_checked']),
  detail: z.string().max(300),
});

export const PassportVerificationResultSchema = z.strictObject({
  mode: z.literal('real'),
  verified_at: TimestampSchema,
  passport_id: IdSchema.nullable(),
  status: VerificationStatusSchema,
  /** True only when every mandatory check passed (status `valid`). */
  valid: z.boolean(),
  signature: z.strictObject({ algorithm: TokenSchema.nullable(), key_id: IdSchema.nullable(), valid: z.boolean().nullable() }),
  issuer: z.strictObject({ issuer_id: IdSchema.nullable(), trusted: z.boolean().nullable(), key_status: z.enum(['active', 'retired', 'compromised']).nullable() }),
  revocation: z.strictObject({ status: z.enum(['active', 'revoked', 'not_checked']), revoked_at: TimestampSchema.nullable(), reason: PassportRevocationSchema.shape.reason.nullable() }),
  evidence_consistency: z.enum(['consistent', 'changed', 'not_checked']),
  checks: z.array(VerificationCheckSchema).max(20),
  explanation: z.array(z.string().max(400)).max(20),
  statement: z.string().max(600),
});

export const TrustedPassportKeySchema = z.strictObject({
  issuer_id: IdSchema,
  key_id: IdSchema,
  alg: PassportSignatureAlgSchema,
  /** DER SubjectPublicKeyInfo, base64url. Public material only. */
  public_key_spki_b64url: z.string().regex(/^[A-Za-z0-9_-]{16,4096}$/),
  status: z.enum(['active', 'retired', 'compromised']),
});

export const PassportTrustStoreSchema = z.strictObject({
  mode: z.literal('real'),
  signing: z.strictObject({ available: z.boolean(), issuer_id: IdSchema.nullable(), key_id: IdSchema.nullable(), alg: PassportSignatureAlgSchema.nullable() }),
  supported_algorithms: z.array(PassportSignatureAlgSchema),
  trusted_keys: z.array(TrustedPassportKeySchema).max(100),
  statement: z.string().max(600),
});

/* ---------- Supplier trust network ---------- */

export const TrustInvitationSchema = z.strictObject({
  id: IdSchema,
  /** Inviting (enterprise) scope. */
  tenant_id: IdSchema,
  org_id: IdSchema,
  supplier_id: IdSchema,
  requested_permissions: SupplierInvitationSchema.shape.requested_permissions,
  status: SupplierInvitationSchema.shape.status,
  invited_at: TimestampSchema,
  invited_by: IdSchema,
  expires_at: TimestampSchema,
  note: Note.optional(),
  /** Supplier organization bound by accepting the invitation code; absent until a response. */
  supplier_org: OrgRefSchema.optional(),
  responded_at: TimestampSchema.optional(),
  responded_by: IdSchema.optional(),
  revoked_at: TimestampSchema.optional(),
});

/** Ids of invitations and requests are server-generated (UUID-based): a supplier answers many enterprises. */
export const TrustInvitationCreateSchema = z.strictObject({
  supplier_id: IdSchema,
  requested_permissions: z.array(z.enum(['evidence:share', 'supplier:respond', 'passport:verify'])).max(3).optional(),
  expires_in_days: z.int().min(1).max(TRUST_LIMITS.invitation_max_days).optional(),
  note: Note.optional(),
});

/** One-time invitation code (shown once at creation; only its SHA-256 is stored). */
export const INVITATION_CODE_PATTERN = /^qsi_[A-Za-z0-9_-]{43}$/;
export const InvitationResponseSchema = z.strictObject({ code: z.string().regex(INVITATION_CODE_PATTERN) });

export const EvidenceRequestPurposeSchema = z.enum(['migration_assessment', 'passport_issuance', 'due_diligence']);
export const TrustEvidenceRequestSchema = z.strictObject({
  id: IdSchema,
  /** Requesting (enterprise) scope. */
  tenant_id: IdSchema,
  org_id: IdSchema,
  invitation_id: IdSchema,
  supplier_id: IdSchema,
  requested_kinds: EvidenceRequestSchema.shape.requested_kinds,
  purpose: EvidenceRequestPurposeSchema,
  status: EvidenceRequestSchema.shape.status,
  due: DateSchema.optional(),
  note: Note.optional(),
  requested_at: TimestampSchema,
  requested_by: IdSchema,
  responded_at: TimestampSchema.optional(),
  responded_by: IdSchema.optional(),
  decline_reason: z.enum(['not_available', 'out_of_scope', 'confidential', 'other']).optional(),
  grant_id: IdSchema.optional(),
});

export const TrustEvidenceRequestCreateSchema = z.strictObject({
  invitation_id: IdSchema,
  requested_kinds: z.array(EvidenceKindSchema).min(1).max(10),
  purpose: EvidenceRequestPurposeSchema,
  due: DateSchema.optional(),
  note: Note.optional(),
});

export const EvidenceRequestApproveSchema = z.strictObject({
  evidence_ids: z.array(IdSchema).min(1).max(TRUST_LIMITS.evidence_per_grant),
  passport_ids: z.array(IdSchema).max(TRUST_LIMITS.passports_per_grant).optional(),
  expires_in_days: z.int().min(1).max(TRUST_LIMITS.grant_max_days),
});
export const EvidenceRequestDeclineSchema = z.strictObject({ reason: TrustEvidenceRequestSchema.shape.decline_reason.unwrap() });

export const GrantStatusSchema = z.enum(['active', 'revoked', 'expired']);
export const EvidenceGrantViewSchema = z.strictObject({
  data: EvidenceAccessGrantSchema,
  meta: z.strictObject({ status: GrantStatusSchema, invitation_id: IdSchema, consent: ConsentRecordSchema }),
});

/** Exactly what leaves the supplier's trust boundary for one evidence record (approved fields only). */
export const SharedEvidenceItemSchema = z.strictObject({
  evidence_id: IdSchema,
  kind: EvidenceKindSchema,
  state: z.string().max(32),
  subject_kind: z.string().max(32),
  collected_at: TimestampSchema,
  confidence_level: z.enum(['high', 'medium', 'low', 'unknown']),
  verification_status: z.enum(['unverified', 'pending', 'verified', 'failed', 'not_applicable']),
  expires_at: TimestampSchema.optional(),
  content_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  stale: z.boolean(),
});

export const SharedEvidencePackageSchema = z.strictObject({
  mode: z.literal('real'),
  grant_id: IdSchema.nullable(),
  request_id: IdSchema,
  grantor_org_id: IdSchema,
  generated_at: TimestampSchema,
  expires_at: TimestampSchema.nullable(),
  evidence: z.array(SharedEvidenceItemSchema).max(TRUST_LIMITS.evidence_per_grant),
  passports: z.array(QuantumPassportSchema).max(TRUST_LIMITS.passports_per_grant),
  statement: z.string().max(600),
});

export const TrustHistoryEntrySchema = z.strictObject({
  entity: z.enum(['invitation', 'evidence_request', 'grant', 'consent']),
  entity_id: IdSchema,
  from_status: z.string().max(32).nullable(),
  to_status: z.string().max(32),
  actor_id: IdSchema,
  actor_org_id: IdSchema,
  at: TimestampSchema,
});

/* ---------- Authorized discovery (report import only; no network scanning) ---------- */

export const DISCOVERY_SOURCES = ['cyclonedx_cbom_1_6'] as const;
export const DiscoverySourceSchema = z.enum(DISCOVERY_SOURCES);

export const DiscoveryAuthorizationCreateSchema = z.strictObject({
  id: IdSchema,
  supplier_ids: z.array(IdSchema).min(1).max(50),
  sources: z.array(DiscoverySourceSchema).min(1).max(DISCOVERY_SOURCES.length),
  expires_in_days: z.int().min(1).max(365),
  /** The caller attests that the organization is authorized to collect this inventory (e.g. its own deployments). */
  attestation: z.literal(true),
  statement: LabelSchema.optional(),
});

export const DiscoveryAuthorizationSchema = z.strictObject({
  id: IdSchema,
  tenant_id: IdSchema,
  org_id: IdSchema,
  consent_id: IdSchema,
  supplier_ids: z.array(IdSchema).max(50),
  sources: z.array(DiscoverySourceSchema),
  status: z.enum(['active', 'revoked', 'expired']),
  authorized_by: IdSchema,
  authorized_at: TimestampSchema,
  expires_at: TimestampSchema,
  revoked_at: TimestampSchema.optional(),
  statement: LabelSchema.optional(),
  /** QShield never scans networks; imports only. */
  network_scanning: z.literal(false),
});

export const DiscoveryImportCreateSchema = z.strictObject({
  id: IdSchema,
  authorization_id: IdSchema,
  supplier_id: IdSchema,
  source: DiscoverySourceSchema,
  /** Sanitized report: the same browser-produced CycloneDX 1.6 payload as CBOM ingestion (raw report stays local). */
  report: CbomIngestionRequestSchema,
});

export const DiscoveryJobViewSchema = z.strictObject({
  job: ExternalDiscoveryJobSchema,
  source: DiscoverySourceSchema,
  authorization_id: IdSchema,
  ingestion_id: IdSchema.nullable(),
  summary: CbomIngestionSummarySchema.nullable(),
  evidence_assurance: z.literal('declared'),
  failure: z.string().max(200).nullable(),
  statement: z.string().max(600),
});

export const ScannerAdapterSchema = z.strictObject({
  id: TokenSchema,
  name: LabelSchema,
  status: z.enum(['available', 'not_connected']),
  input_format: z.string().max(120),
  statement: z.string().max(400),
});

export type PassportIssueRequest = z.infer<typeof PassportIssueRequestSchema>;
export type PassportRecord = z.infer<typeof PassportRecordSchema>;
export type PassportVerificationResult = z.infer<typeof PassportVerificationResultSchema>;
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>;
export type TrustedPassportKey = z.infer<typeof TrustedPassportKeySchema>;
export type PassportSignatureAlg = z.infer<typeof PassportSignatureAlgSchema>;
export type PassportTrustStore = z.infer<typeof PassportTrustStoreSchema>;
export type TrustInvitation = z.infer<typeof TrustInvitationSchema>;
export type TrustInvitationCreate = z.infer<typeof TrustInvitationCreateSchema>;
export type TrustEvidenceRequest = z.infer<typeof TrustEvidenceRequestSchema>;
export type TrustEvidenceRequestCreate = z.infer<typeof TrustEvidenceRequestCreateSchema>;
export type EvidenceRequestApprove = z.infer<typeof EvidenceRequestApproveSchema>;
export type EvidenceGrantView = z.infer<typeof EvidenceGrantViewSchema>;
export type SharedEvidenceItem = z.infer<typeof SharedEvidenceItemSchema>;
export type SharedEvidencePackage = z.infer<typeof SharedEvidencePackageSchema>;
export type TrustHistoryEntry = z.infer<typeof TrustHistoryEntrySchema>;
export type OrgRef = z.infer<typeof OrgRefSchema>;
export type DiscoveryAuthorization = z.infer<typeof DiscoveryAuthorizationSchema>;
export type DiscoveryAuthorizationCreate = z.infer<typeof DiscoveryAuthorizationCreateSchema>;
export type DiscoveryImportCreate = z.infer<typeof DiscoveryImportCreateSchema>;
export type DiscoveryJobView = z.infer<typeof DiscoveryJobViewSchema>;
export type ScannerAdapter = z.infer<typeof ScannerAdapterSchema>;
