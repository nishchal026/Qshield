/**
 * Browser-side mirror of the backend v1 wire contracts used by live mode (src/contracts, contract 1.3), plus runtime
 * shape guards. The frontend has no Zod dependency, so the shapes are restated here and checked at runtime; the
 * backend suite (tests/liveMapping.test.ts) feeds real API responses through these guards to catch drift.
 *
 * Pure module: no React, DOM, fetch or import.meta.env, so it is testable from Node.
 */
import type { CurrencyCode, EvidenceStatus } from "../types/domain.js";

export const CURRENCIES: readonly CurrencyCode[] = ["INR", "USD", "EUR", "GBP"];
const EVIDENCE_STATES: readonly EvidenceStatus[] = ["inferred", "confirmed", "claimed", "observed", "verified", "contradictory", "stale", "unknown"];
const NODE_KINDS = ["organization", "supplier", "product_version", "crypto_asset", "business_service"] as const;
const LEVELS = ["critical", "high", "medium", "low", "none", "unknown"] as const;

export type WireNodeKind = (typeof NODE_KINDS)[number];
export type WireLevel = (typeof LEVELS)[number];
export interface WireNodeRef { kind: WireNodeKind; id: string }
export interface WireBudget { amount_minor: number; currency: CurrencyCode }

export interface WireOrganization {
  id: string;
  tenant_id: string;
  alias: string;
  display_name?: string;
  sector?: string;
  created_at?: string;
  updated_at?: string;
  migration_budget?: WireBudget;
  migration_deadline?: string;
}

export interface WireOrganizationView { data: WireOrganization; meta: { revision: number } }

export interface WireSupplier { id: string; alias: string; legal_name?: string; is_anonymous?: boolean; tier?: number; evidence_ids?: string[] }
export interface WireProductVersion { id: string; supplier_id: string; product_alias: string; version?: string; release_date?: string; end_of_support?: string }
export interface WireBusinessService {
  id: string;
  alias: string;
  business_impact?: { level: WireLevel; rationale?: string };
  deadline?: string;
}
export interface WireCryptoAsset {
  id: string;
  owner?: WireNodeRef;
  component_id?: string;
  algorithm?: string;
  key_size_bits?: number;
  curve?: string;
  purpose?: string;
  evidence_state: EvidenceStatus;
  quantum_risk?: { level: WireLevel; rationale?: string };
  evidence_ids?: string[];
}
export interface WireEdge {
  id: string;
  from: WireNodeRef;
  to: WireNodeRef;
  relation: string;
  dependency: "mandatory" | "optional" | "unknown";
  tier?: number;
  evidence_state: EvidenceStatus;
}
export interface WireEvidenceView {
  data: { id: string; subject: WireNodeRef; kind: string; state: EvidenceStatus; collected_at: string; expires_at?: string; review_by?: string };
  meta: { version: number; expired: boolean };
}
export interface WireCollectionInfo { returned: number; total: number; truncated: boolean }
export interface WireUnavailableAnalytic { status: "not_available"; reason: "not_implemented"; planned_phase: string }
/** Contract 1.4: computed on demand by the named endpoint. */
export interface WireAvailableAnalytic { status: "available"; endpoint: string }
export type WireAnalytic = WireUnavailableAnalytic | WireAvailableAnalytic;
export interface WireCbomAssessment {
  ingestion_id: string;
  supplier_id: string;
  received_at: string;
  evidence_id: string;
  ruleset_version: string;
  summary: { assessed: number; insufficient_data: number; not_assessed: number; unparsed: number };
}

export const SNAPSHOT_COLLECTIONS = ["suppliers", "product_versions", "business_services", "crypto_assets", "dependency_edges", "evidence", "cbom_ingestions"] as const;
export type WireCollectionName = (typeof SNAPSHOT_COLLECTIONS)[number];

export interface WireSnapshot {
  snapshot_version: "1.0";
  mode: "real";
  generated_at: string;
  scope: { tenant_id: string; org_id: string };
  organization: WireOrganization | null;
  organization_revision: number | null;
  suppliers: WireSupplier[];
  product_versions: WireProductVersion[];
  business_services: WireBusinessService[];
  crypto_assets: WireCryptoAsset[];
  dependency_edges: WireEdge[];
  evidence: { access: "granted" | "not_permitted"; items: WireEvidenceView[] };
  assessments: { access: "granted" | "not_permitted"; cbom_ingestions: WireCbomAssessment[] };
  collections: Record<WireCollectionName, WireCollectionInfo | null>;
  limits: { max_items_per_collection: number };
  analytics: Record<string, WireAnalytic>;
}

/** Thrown when a live response does not have the expected shape; the message never contains response data. */
export class LiveDataError extends Error {
  constructor(what: string) {
    super(`The ${what} response from the live API has an unexpected shape. No demo data was substituted.`);
    this.name = "LiveDataError";
  }
}

/* ---------- guards ---------- */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T => typeof v === "string" && (values as readonly string[]).includes(v);
const optional = (v: unknown, guard: (x: unknown) => boolean) => v === undefined || guard(v);
const isStrArray = (v: unknown) => Array.isArray(v) && v.every(isStr);
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const isNodeRef = (v: unknown): v is WireNodeRef => isRec(v) && oneOf(NODE_KINDS, v.kind) && isStr(v.id);
export const isBudget = (v: unknown): v is WireBudget => isRec(v) && isCount(v.amount_minor) && oneOf(CURRENCIES, v.currency);
const isLevelObj = (v: unknown) => isRec(v) && oneOf(LEVELS, v.level) && optional(v.rationale, (x) => typeof x === "string");

export const isOrganization = (v: unknown): v is WireOrganization => isRec(v) && isStr(v.id) && isStr(v.tenant_id) && isStr(v.alias)
  && optional(v.display_name, isStr) && optional(v.sector, isStr) && optional(v.migration_budget, isBudget)
  && optional(v.migration_deadline, isDate);

export const isOrganizationView = (v: unknown): v is WireOrganizationView => isRec(v) && isOrganization(v.data)
  && isRec(v.meta) && isCount(v.meta.revision) && v.meta.revision >= 1;

export const isSupplier = (v: unknown): v is WireSupplier => isRec(v) && isStr(v.id) && isStr(v.alias)
  && optional(v.tier, isCount) && optional(v.evidence_ids, isStrArray);
const isProductVersion = (v: unknown): v is WireProductVersion => isRec(v) && isStr(v.id) && isStr(v.supplier_id) && isStr(v.product_alias)
  && optional(v.version, isStr) && optional(v.end_of_support, isDate);
const isBusinessService = (v: unknown): v is WireBusinessService => isRec(v) && isStr(v.id) && isStr(v.alias)
  && optional(v.business_impact, isLevelObj) && optional(v.deadline, isDate);
const isCryptoAsset = (v: unknown): v is WireCryptoAsset => isRec(v) && isStr(v.id) && optional(v.owner, isNodeRef)
  && optional(v.algorithm, isStr) && optional(v.key_size_bits, isCount) && optional(v.component_id, isStr)
  && optional(v.curve, isStr) && optional(v.purpose, isStr) && oneOf(EVIDENCE_STATES, v.evidence_state)
  && optional(v.quantum_risk, isLevelObj) && optional(v.evidence_ids, isStrArray);
const isEdge = (v: unknown): v is WireEdge => isRec(v) && isStr(v.id) && isNodeRef(v.from) && isNodeRef(v.to) && isStr(v.relation)
  && oneOf(["mandatory", "optional", "unknown"] as const, v.dependency) && oneOf(EVIDENCE_STATES, v.evidence_state);
const isEvidenceView = (v: unknown): v is WireEvidenceView => isRec(v) && isRec(v.data) && isStr(v.data.id) && isNodeRef(v.data.subject)
  && isStr(v.data.kind) && oneOf(EVIDENCE_STATES, v.data.state) && isStr(v.data.collected_at)
  && isRec(v.meta) && isCount(v.meta.version) && typeof v.meta.expired === "boolean";
const isCollectionInfo = (v: unknown): v is WireCollectionInfo => isRec(v) && isCount(v.returned) && isCount(v.total) && typeof v.truncated === "boolean";
const isUnavailable = (v: unknown): v is WireUnavailableAnalytic => isRec(v) && v.status === "not_available" && v.reason === "not_implemented"
  && typeof v.planned_phase === "string" && /^\d{2}$/.test(v.planned_phase);
const isAvailable = (v: unknown): v is WireAvailableAnalytic => isRec(v) && v.status === "available"
  && typeof v.endpoint === "string" && /^\/[a-z0-9/{}_-]+$/.test(v.endpoint) && Object.keys(v).length === 2;
const isCbomAssessment = (v: unknown): v is WireCbomAssessment => isRec(v) && isStr(v.ingestion_id) && isStr(v.supplier_id)
  && isStr(v.received_at) && isStr(v.ruleset_version) && isRec(v.summary) && isCount(v.summary.assessed)
  && isCount(v.summary.insufficient_data) && isCount(v.summary.not_assessed) && isCount(v.summary.unparsed);
const isAccess = (v: unknown) => v === "granted" || v === "not_permitted";

export function isSnapshot(v: unknown): v is WireSnapshot {
  if (!isRec(v) || v.snapshot_version !== "1.0" || v.mode !== "real" || !isStr(v.generated_at)) return false;
  if (!isRec(v.scope) || !isStr(v.scope.tenant_id) || !isStr(v.scope.org_id)) return false;
  if (!(v.organization === null || isOrganization(v.organization))) return false;
  if (!(v.organization_revision === null || isCount(v.organization_revision))) return false;
  const lists: [unknown, (x: unknown) => boolean][] = [
    [v.suppliers, isSupplier], [v.product_versions, isProductVersion], [v.business_services, isBusinessService],
    [v.crypto_assets, isCryptoAsset], [v.dependency_edges, isEdge],
  ];
  if (!lists.every(([list, guard]) => Array.isArray(list) && list.every(guard))) return false;
  if (!isRec(v.evidence) || !isAccess(v.evidence.access) || !Array.isArray(v.evidence.items) || !v.evidence.items.every(isEvidenceView)) return false;
  if (!isRec(v.assessments) || !isAccess(v.assessments.access) || !Array.isArray(v.assessments.cbom_ingestions)
    || !v.assessments.cbom_ingestions.every(isCbomAssessment)) return false;
  const collections = v.collections;
  if (!isRec(collections) || !SNAPSHOT_COLLECTIONS.every((k) => collections[k] === null || isCollectionInfo(collections[k]))) return false;
  if (!isRec(v.limits) || !isCount(v.limits.max_items_per_collection)) return false;
  return isRec(v.analytics) && Object.values(v.analytics).every((a) => isUnavailable(a) || isAvailable(a));
}

/** Response body of GET /organization/snapshot is `{ data: snapshot }`. */
export function parseSnapshotBody(body: unknown): WireSnapshot {
  const data = isRec(body) ? body.data : undefined;
  if (!isSnapshot(data)) throw new LiveDataError("organization snapshot");
  return data;
}

/** Response body of GET/PATCH /organization is `{ data, meta: { revision } }`. */
export function parseOrganizationBody(body: unknown): WireOrganizationView {
  if (!isOrganizationView(body)) throw new LiveDataError("organization");
  return body;
}

export function parseSupplierBody(body: unknown): WireSupplier {
  const data = isRec(body) ? body.data : undefined;
  if (!isSupplier(data)) throw new LiveDataError("supplier");
  return data;
}

/* ---------- request bodies ---------- */

/** PATCH /api/v1/organization body. Absent keys are left unchanged; null clears a field to "not configured". */
export interface OrganizationPatchBody {
  display_name?: string | null;
  sector?: string | null;
  migration_budget?: WireBudget | null;
  migration_deadline?: string | null;
  expected_revision?: number;
}

export interface SupplierPatchBody { alias?: string; tier?: number | null }
export interface SupplierCreateBody { id: string; alias: string; tier?: number }
