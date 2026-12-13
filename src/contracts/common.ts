import { z } from 'zod';

/** Version of the shared contract package. Bump MINOR for additive changes, MAJOR for breaking ones. */
export const CONTRACT_VERSION = '1.4.0';

/** Opaque, sanitized identifier/alias. No slashes, spaces or path characters. */
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** Short technical token (algorithm, curve, purpose). No path separators or snippet characters. */
export const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

export const IdSchema = z.string().regex(ID_PATTERN);
export const TokenSchema = z.string().regex(TOKEN_PATTERN);
/** Human-readable label. Bounded; must not be blank. */
export const LabelSchema = z.string().min(1).max(200).regex(/\S/);
export const TimestampSchema = z.iso.datetime({ offset: true });
export const DateSchema = z.iso.date();

/** Tenant/org scope carried by every persistable entity. */
export const TenantScopeShape = { tenant_id: IdSchema, org_id: IdSchema } as const;

/**
 * Epistemic state of a fact. Kept separate from risk and impact.
 * inferred: derived by Qshield; claimed: asserted by a party without proof; confirmed: acknowledged by the
 * responsible party; observed: seen in sanitized scan/discovery data; verified: independently checked;
 * contradictory: conflicting evidence exists; stale: past review/expiry; unknown: no information.
 */
export const EvidenceStateSchema = z.enum([
  'inferred', 'confirmed', 'claimed', 'observed', 'verified', 'contradictory', 'stale', 'unknown',
]);

/** Record-level assurance of a sanitized crypto finding (from CBOM/scan). Absent = unknown. */
export const EvidenceAssuranceSchema = z.enum(['capability', 'declared', 'used', 'observed']);

export const LevelSchema = z.enum(['critical', 'high', 'medium', 'low', 'none', 'unknown']);

/** Quantum risk: cryptographic exposure. Independent of business impact and confidence. */
export const QuantumRiskSchema = z.strictObject({
  level: LevelSchema,
  rationale: z.string().max(500).optional(),
  assessed_at: TimestampSchema.optional(),
});

/** Business impact: consequence to the organization. Independent of quantum risk. */
export const BusinessImpactSchema = z.strictObject({
  level: LevelSchema,
  rationale: z.string().max(500).optional(),
});

/** Confidence in the evidence behind a fact. */
export const ConfidenceSchema = z.strictObject({
  level: z.enum(['high', 'medium', 'low', 'unknown']),
  score: z.number().min(0).max(1).optional(),
});

export const MoneySchema = z.strictObject({
  amount: z.number().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

/*
 * Migration constraints (contract 1.3, additive). Budgets are integer MINOR units of a supported ISO 4217 currency
 * (INR -> paise, USD/EUR -> cents, GBP -> pence), so no floating-point value is ever stored. An absent budget means
 * "not configured" and is never the same as 0. Deadlines are ISO 8601 calendar dates validated as real days.
 */
/** Supported budget currencies and their minor-unit exponent (number of decimal places). */
export const CURRENCY_MINOR_UNITS = { INR: 2, USD: 2, EUR: 2, GBP: 2 } as const;
export const CurrencyCodeSchema = z.enum(['INR', 'USD', 'EUR', 'GBP']);

export const MigrationBudgetSchema = z.strictObject({
  /** Integer amount in minor units (e.g. paise for INR). 0 is a real, configured value. */
  amount_minor: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  currency: CurrencyCodeSchema,
});

/** Calendar date bounded to a plausible planning window; impossible dates (2026-02-30) are rejected. */
export const MigrationDeadlineSchema = DateSchema.refine((d) => d >= '2000-01-01' && d <= '2100-12-31', {
  message: 'must be between 2000-01-01 and 2100-12-31',
});

export const NodeKindSchema = z.enum([
  'organization', 'supplier', 'product_version', 'crypto_asset', 'business_service',
]);
export const NodeRefSchema = z.strictObject({ kind: NodeKindSchema, id: IdSchema });

/** Explicit permissions for future authorization. Nothing is implied by role names. */
export const PermissionSchema = z.enum([
  'assessment:run',
  'graph:read', 'graph:write',
  'evidence:read', 'evidence:write', 'evidence:share',
  'supplier:invite', 'supplier:respond',
  'discovery:request',
  'simulation:run',
  'plan:read', 'plan:write',
  'passport:issue', 'passport:verify', 'passport:revoke',
  'org:admin',
]);

export const AccessContextSchema = z.strictObject({
  ...TenantScopeShape,
  principal_id: IdSchema,
  principal_type: z.enum(['user', 'service', 'supplier']),
  permissions: z.array(PermissionSchema).max(64),
});

export type EvidenceState = z.infer<typeof EvidenceStateSchema>;
export type EvidenceAssurance = z.infer<typeof EvidenceAssuranceSchema>;
export type Level = z.infer<typeof LevelSchema>;
export type QuantumRisk = z.infer<typeof QuantumRiskSchema>;
export type BusinessImpact = z.infer<typeof BusinessImpactSchema>;
export type Confidence = z.infer<typeof ConfidenceSchema>;
export type Money = z.infer<typeof MoneySchema>;
export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;
export type MigrationBudget = z.infer<typeof MigrationBudgetSchema>;
export type NodeRef = z.infer<typeof NodeRefSchema>;
export type Permission = z.infer<typeof PermissionSchema>;
export type AccessContext = z.infer<typeof AccessContextSchema>;
