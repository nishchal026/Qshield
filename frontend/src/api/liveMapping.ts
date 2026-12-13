/**
 * Typed mapping between backend wire contracts (snake_case, src/contracts) and the existing frontend presentation
 * models (types/domain.ts). Rules:
 * - identifiers are preserved exactly; relationships come only from stored ownership and dependency edges;
 * - nothing is invented: a value the backend does not hold becomes null / "unknown", never a demo default;
 * - analytics the backend does not compute yet (readiness, risk, critical path, simulation…) stay unavailable:
 *   projected cost/completion are null, migration tasks, passports and priority actions are empty;
 * - money stays in integer minor units end to end; conversion to/from a decimal string is exact (no floats).
 *
 * Pure module: no React, DOM, fetch or import.meta.env, so it is tested from the backend suite.
 */
import type {
  BusinessService, CryptographicAsset, CurrencyCode, DependencyEdge, Evidence, EvidenceStatus, LiveCollectionName,
  LiveSnapshotMeta, MigrationBudget, Organization, OrganizationSnapshot, Product, Supplier,
} from "../types/domain.js";
import {
  CURRENCIES, type OrganizationPatchBody, type SupplierCreateBody, type SupplierPatchBody, type WireCollectionName,
  type WireEdge, type WireNodeKind, type WireOrganization, type WireSnapshot, type WireSupplier, type WireUnavailableAnalytic,
} from "./liveContracts.js";

/* ---------- money (integer minor units) ---------- */

/** Minor-unit digits per supported currency: INR paise, USD/EUR cents, GBP pence. */
export const MINOR_DIGITS: Readonly<Record<CurrencyCode, number>> = { INR: 2, USD: 2, EUR: 2, GBP: 2 };

export const isCurrency = (value: unknown): value is CurrencyCode => typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);

export type AmountParse = { ok: true; amountMinor: number } | { ok: false; error: string };

/**
 * Parses a user-entered major-unit amount ("3000000", "30,00,000", "1250.5") into exact integer minor units without
 * floating-point arithmetic. Rejects negatives, more decimals than the currency has, and unsafe integers.
 */
export function parseMajorAmount(input: string, currency: CurrencyCode): AmountParse {
  const digits = MINOR_DIGITS[currency];
  const cleaned = input.trim().replace(/[,\s_]/g, "");
  if (!cleaned) return { ok: false, error: "Enter a budget amount, or clear the budget to leave it not configured." };
  if (cleaned.startsWith("-")) return { ok: false, error: "Budget must not be negative." };
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return { ok: false, error: "Budget must be a plain number such as 3000000 or 3000000.50." };
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  if (fraction.length > digits) return { ok: false, error: `${currency} amounts allow at most ${digits} decimal places.` };
  const minorText = `${whole}${fraction.padEnd(digits, "0")}`.replace(/^0+(?=\d)/, "");
  const amountMinor = Number(minorText);
  if (!Number.isSafeInteger(amountMinor) || String(amountMinor) !== minorText) {
    return { ok: false, error: "Budget is too large to store exactly." };
  }
  return { ok: true, amountMinor };
}

/** Exact major-unit text for an input field ("3000000", "3000000.50"). */
export function minorToMajorText(amountMinor: number, currency: CurrencyCode): string {
  const scale = 10 ** MINOR_DIGITS[currency];
  const whole = Math.floor(amountMinor / scale);
  const fraction = amountMinor % scale;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(MINOR_DIGITS[currency], "0")}`;
}

/** Display text such as "₹30,00,000" (INR uses Indian digit grouping). */
export function formatBudget(budget: MigrationBudget): string {
  const scale = 10 ** MINOR_DIGITS[budget.currency];
  const hasFraction = budget.amountMinor % scale !== 0;
  return new Intl.NumberFormat(budget.currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency: budget.currency,
    minimumFractionDigits: hasFraction ? MINOR_DIGITS[budget.currency] : 0,
    maximumFractionDigits: MINOR_DIGITS[budget.currency],
  }).format(budget.amountMinor / scale);
}

/** Budget in major units of `currency`, or null when absent or in another currency (no FX conversion is ever done). */
export function budgetInMajorUnits(budget: MigrationBudget | null, currency: CurrencyCode): number | null {
  return budget && budget.currency === currency ? budget.amountMinor / 10 ** MINOR_DIGITS[currency] : null;
}

/* ---------- dates ---------- */

/** True for a real ISO calendar date (YYYY-MM-DD); rejects 2027-02-29, 2026-04-31, time suffixes and local formats. */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Same window the backend enforces for migration deadlines. */
export const isDeadlineInWindow = (value: string): boolean => isCalendarDate(value) && value >= "2000-01-01" && value <= "2100-12-31";

/** Calendar arithmetic in UTC, so the result never shifts with the browser's time zone. */
export function addDays(date: string, days: number): string {
  if (!isCalendarDate(date)) throw new RangeError("not a calendar date");
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both calendar dates). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/* ---------- wire -> presentation ---------- */

const SUBJECT_TYPES: Readonly<Record<WireNodeKind, Evidence["subjectType"]>> = {
  organization: "organization", supplier: "supplier", product_version: "product", crypto_asset: "asset", business_service: "service",
};
const EVIDENCE_SOURCES: Readonly<Record<string, Evidence["source"]>> = {
  sanitized_cbom: "CBOM", supplier_attestation: "supplier claim", questionnaire: "questionnaire", document: "document",
  manual_entry: "manual entry", external_discovery: "external discovery", passport: "passport", qshield_inference: "Qshield inference",
};
const EVIDENCE_KIND_LABELS: Readonly<Record<string, string>> = {
  sanitized_cbom: "Sanitized supplier CBOM (a declaration, not proof of deployment)",
  supplier_attestation: "Supplier attestation", questionnaire: "Questionnaire response", document: "Document",
  manual_entry: "Manual entry", external_discovery: "External discovery finding", passport: "Quantum Passport",
  qshield_inference: "Qshield inference",
};

export const ANALYTIC_LABELS: Readonly<Record<string, string>> = {
  supplier_readiness: "Supplier readiness",
  risk_propagation: "Risk propagation",
  blast_radius: "Blast radius",
  migration_blockers: "Migration blockers",
  critical_path: "Critical path / projected completion",
  impact_simulation: "Impact Simulation",
  migration_optimization: "Migration optimization / cost estimate",
  continuous_reassessment: "Continuous reassessment",
};

const COLLECTION_NAMES: Readonly<Record<WireCollectionName, LiveCollectionName>> = {
  suppliers: "suppliers", product_versions: "productVersions", business_services: "businessServices",
  crypto_assets: "cryptoAssets", dependency_edges: "dependencyEdges", evidence: "evidence", cbom_ingestions: "cbomIngestions",
};

export function mapOrganization(org: WireOrganization | null, orgId: string): Organization {
  return {
    id: org?.id ?? orgId,
    // Before provisioning the only known name is the organization id itself (what the backend will store as alias).
    name: org ? org.display_name ?? org.alias : orgId,
    domain: null,
    industry: org?.sector ?? null,
    authorized: null,
    budget: org?.migration_budget ? { amountMinor: org.migration_budget.amount_minor, currency: org.migration_budget.currency } : null,
    targetDeadline: org?.migration_deadline ?? null,
    assessmentMode: null,
  };
}

export function mapSupplier(s: WireSupplier): Supplier {
  return {
    id: s.id,
    name: s.alias,
    tier: s.tier ?? null,
    fictional: false,
    // Readiness and supplier-level evidence confidence are not computed yet (Phase 03): unknown, never "ready".
    readiness: "unknown",
    relationshipStatus: "unknown",
    evidenceStatus: "unknown",
  };
}

const CRITICALITY = ["critical", "high", "medium", "low"] as const;
const edgeLabel = (e: WireEdge) => e.relation.replace(/_/g, " ");
const isConfirmed = (s: EvidenceStatus) => s === "confirmed" || s === "verified";

export function mapLiveSnapshot(wire: WireSnapshot): OrganizationSnapshot {
  const productsById = new Map(wire.product_versions.map((p) => [p.id, p]));
  const products: Product[] = wire.product_versions.map((p) => ({
    id: p.id,
    name: p.version ? `${p.product_alias} ${p.version}` : p.product_alias,
    supplierId: p.supplier_id,
    category: "unknown",
    pqcCapable: null,
    ...(p.version ? { version: p.version } : {}),
  }));
  const productName = new Map(products.map((p) => [p.id, p.name]));

  const assets: CryptographicAsset[] = wire.crypto_assets.map((a) => {
    // Supplier ownership comes only from explicit owner links (asset -> supplier, or asset -> product -> supplier).
    const owner = a.owner;
    const supplierId = owner?.kind === "supplier" ? owner.id
      : owner?.kind === "product_version" ? productsById.get(owner.id)?.supplier_id : undefined;
    const productVersion = owner?.kind === "product_version" ? productName.get(owner.id) : undefined;
    return {
      id: a.id,
      name: a.component_id ?? a.id,
      algorithm: a.algorithm ?? "unknown",
      assetType: "unknown",
      evidenceStatus: a.evidence_state,
      ownerId: owner?.id ?? null,
      ...(a.purpose ? { purpose: a.purpose } : {}),
      ...(a.key_size_bits !== undefined ? { keySize: a.key_size_bits } : {}),
      ...(a.curve ? { curve: a.curve } : {}),
      ...(supplierId ? { supplierId } : {}),
      ...(productVersion ? { productVersion } : {}),
      // Exposure analysis is not computed yet; a recorded quantum_risk is shown separately, never converted.
      exposure: "unknown",
      ...(a.quantum_risk ? { quantumRiskLevel: a.quantum_risk.level } : {}),
    };
  });

  const evidence: Evidence[] = wire.evidence.items.map(({ data, meta }) => ({
    id: data.id,
    subjectId: data.subject.id,
    subjectType: SUBJECT_TYPES[data.subject.kind],
    status: data.state,
    source: EVIDENCE_SOURCES[data.kind] ?? "unknown",
    summary: `${EVIDENCE_KIND_LABELS[data.kind] ?? "Evidence"} · state ${data.state} · version ${meta.version}`,
    observedAt: data.collected_at.slice(0, 10),
    ...(data.expires_at ? { expiresAt: data.expires_at.slice(0, 10) } : data.review_by ? { expiresAt: data.review_by } : {}),
    fictional: false,
    expired: meta.expired,
  }));

  const businessServices: BusinessService[] = wire.business_services.map((s) => {
    const level = s.business_impact?.level;
    return {
      id: s.id,
      name: s.alias,
      criticality: CRITICALITY.find((c) => c === level) ?? "unknown",
      owner: null,
      dependencyIds: wire.dependency_edges.filter((e) => e.from.kind === "business_service" && e.from.id === s.id).map((e) => e.to.id),
      impactIfDelayed: s.business_impact?.rationale ?? null,
    };
  });

  const nodeType = (kind: WireNodeKind): DependencyEdge["sourceType"] => SUBJECT_TYPES[kind];
  const dependencies: DependencyEdge[] = wire.dependency_edges.map((e) => ({
    id: e.id,
    sourceId: e.from.id,
    targetId: e.to.id,
    sourceType: nodeType(e.from.kind),
    targetType: nodeType(e.to.kind),
    status: isConfirmed(e.evidence_state) ? "confirmed" : "inferred",
    critical: e.dependency === "mandatory",
    label: edgeLabel(e),
    evidenceStatus: e.evidence_state,
  }));

  const collections = Object.fromEntries(Object.entries(COLLECTION_NAMES).map(([wireName, name]) =>
    [name, wire.collections[wireName as WireCollectionName]])) as LiveSnapshotMeta["collections"];

  const live: LiveSnapshotMeta = {
    generatedAt: wire.generated_at,
    organizationProvisioned: wire.organization !== null,
    revision: wire.organization_revision,
    evidenceAccess: wire.evidence.access,
    collections,
    maxItemsPerCollection: wire.limits.max_items_per_collection,
    unavailableAnalytics: Object.entries(wire.analytics)
      .filter((entry): entry is [string, WireUnavailableAnalytic] => entry[1].status === "not_available")
      .map(([key, a]) => ({ key, label: ANALYTIC_LABELS[key] ?? key.replace(/_/g, " "), plannedPhase: a.planned_phase }))
      .sort((a, b) => a.plannedPhase.localeCompare(b.plannedPhase) || a.key.localeCompare(b.key)),
    availableAnalytics: Object.entries(wire.analytics)
      .flatMap(([key, a]) => a.status === "available" ? [{ key, label: ANALYTIC_LABELS[key] ?? key.replace(/_/g, " "), endpoint: a.endpoint }] : [])
      .sort((a, b) => a.key.localeCompare(b.key)),
    cbomIngestions: wire.assessments.cbom_ingestions.map((i) => ({
      ingestionId: i.ingestion_id, supplierId: i.supplier_id, receivedAt: i.received_at, rulesetVersion: i.ruleset_version,
      assessed: i.summary.assessed, insufficientData: i.summary.insufficient_data, notAssessed: i.summary.not_assessed,
      unparsed: i.summary.unparsed,
    })),
  };

  const suppliers = wire.suppliers.map(mapSupplier);
  const hasData = suppliers.length + products.length + assets.length + businessServices.length + dependencies.length + evidence.length > 0;
  return {
    organization: mapOrganization(wire.organization, wire.scope.org_id),
    suppliers,
    products,
    assets,
    evidence,
    businessServices,
    dependencies,
    // Not computed by the backend yet: empty / null, never demo values.
    migrationTasks: [],
    passports: [],
    projectedCompletion: null,
    projectedCostUsd: null,
    priorityActions: [],
    dataStatus: hasData ? "available" : "empty",
    source: "live",
    live,
  };
}

/* ---------- presentation -> wire ---------- */

/**
 * PATCH body for the fields the backend stores. Every supported field is sent explicitly, so clearing a field in the
 * form clears it in the backend (null = not configured), and nothing else is touched.
 */
export function toOrganizationPatch(org: Organization, expectedRevision: number | null): OrganizationPatchBody {
  return {
    display_name: org.name.trim() ? org.name.trim() : null,
    sector: org.industry?.trim() ? org.industry.trim() : null,
    migration_budget: org.budget ? { amount_minor: org.budget.amountMinor, currency: org.budget.currency } : null,
    migration_deadline: org.targetDeadline ?? null,
    ...(expectedRevision !== null ? { expected_revision: expectedRevision } : {}),
  };
}

export const toSupplierPatch = (s: Supplier): SupplierPatchBody => ({ alias: s.name.trim(), tier: s.tier });

export const toSupplierCreate = (s: Supplier): SupplierCreateBody =>
  ({ id: s.id, alias: s.name.trim(), ...(s.tier !== null ? { tier: s.tier } : {}) });

/* ---------- errors ---------- */

export type LiveErrorKind = "unauthenticated" | "forbidden" | "not_found" | "conflict" | "invalid" | "unavailable" | "unexpected_shape";

/** Fixed, non-echoing user messages for live organization and registry calls. */
export function liveErrorText(status: number, code: string | undefined): { kind: LiveErrorKind; message: string } {
  if (status === 401) return { kind: "unauthenticated", message: "Live API authentication is required. Use the local dev auth proxy or enter an API key for this session." };
  if (status === 403) return { kind: "forbidden", message: "Your API key does not have the permission this action needs (reading needs graph:read; changing the organization needs org:admin; registry changes need graph:write)." };
  if (status === 404) return { kind: "not_found", message: "The requested record was not found in your organization." };
  if (status === 409 && code === "version_conflict") return { kind: "conflict", message: "The organization was changed elsewhere. Reload to see the latest values, then save again." };
  if (status === 409) return { kind: "conflict", message: "The change conflicts with an existing record or locked provenance and was not applied." };
  if (code === "sensitive_content_rejected") return { kind: "invalid", message: "The privacy guard rejected the request: remove anything that looks like a path, code, credential or key." };
  if (status === 400 || status === 422) return { kind: "invalid", message: "The backend rejected the values as invalid. Nothing was saved." };
  if (status === 0) return { kind: "unavailable", message: "The live API could not be reached. Nothing was saved and no demo data was substituted." };
  return { kind: "unavailable", message: `The live API returned an error (${status}). No demo data was substituted.` };
}
