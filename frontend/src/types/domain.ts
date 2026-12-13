export type EvidenceStatus =
  | "inferred"
  | "confirmed"
  | "claimed"
  | "observed"
  | "verified"
  | "stale"
  | "contradictory"
  | "unknown";

export type AssessmentMode = "inventory-only" | "authorized-discovery" | "full-graph";
export type Readiness = "ready" | "partial" | "blocked" | "unknown";

/** Supported budget currencies (backend contract 1.3). Amounts are integer minor units: paise for INR, cents for USD/EUR, pence for GBP. */
export type CurrencyCode = "INR" | "USD" | "EUR" | "GBP";

export interface MigrationBudget {
  amountMinor: number;
  currency: CurrencyCode;
}

/**
 * Presentation model of the organization. `null` means "not configured / not known": it is never replaced with a
 * default. In live mode domain, authorization and assessment mode are not stored by the backend yet (always null).
 */
export interface Organization {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  authorized: boolean | null;
  budget: MigrationBudget | null;
  /** ISO calendar date (YYYY-MM-DD). */
  targetDeadline: string | null;
  assessmentMode: AssessmentMode | null;
}

export interface Supplier {
  id: string;
  name: string;
  /** Tier relative to the organization (1 = direct); null when unknown. */
  tier: number | null;
  /** True only for the bundled demo dataset. */
  fictional: boolean;
  readiness: Readiness;
  relationshipStatus: "active" | "pilot" | "review" | "unknown";
  domain?: string;
  evidenceStatus: EvidenceStatus;
}

export interface Product {
  id: string;
  name: string;
  supplierId: string;
  category: "application" | "firmware" | "hardware" | "library" | "service" | "unknown";
  pqcCapable: boolean | null;
  targetAvailability?: string;
  version?: string;
}

export interface CryptographicAsset {
  id: string;
  name: string;
  algorithm: string;
  assetType: "tls" | "certificate" | "key" | "library" | "signature" | "protocol" | "unknown";
  evidenceStatus: EvidenceStatus;
  ownerId: string | null;
  expiresAt?: string;
  purpose?: string;
  keySize?: number;
  supplierId?: string;
  productVersion?: string;
  exposure?: "confirmed" | "potential" | "unknown";
  curve?: string;
  /** Recorded quantum-risk level, when one was recorded for these exact facts (live mode). */
  quantumRiskLevel?: "critical" | "high" | "medium" | "low" | "none" | "unknown";
}

export interface DiscoveryFinding {
  id: string;
  name: string;
  type: "domain" | "certificate" | "tls";
  source: "DNS" | "Certificate Transparency" | "authorized TLS";
  timestamp: string;
  confidence: "high" | "medium" | "low";
  status: "inferred" | "confirmed" | "rejected";
  evidenceStatus: EvidenceStatus;
  detail: string;
  fictional: true;
}

export interface Evidence {
  id: string;
  subjectId: string;
  subjectType: "organization" | "supplier" | "product" | "asset" | "service";
  status: EvidenceStatus;
  source: "CBOM" | "CryptoDrishti" | "authorized TLS" | "supplier claim" | "DNST/CT" | "questionnaire" | "document" | "manual entry" | "external discovery" | "passport" | "Qshield inference" | "unknown";
  summary: string;
  observedAt?: string;
  expiresAt?: string;
  fictional: boolean;
  /** Live mode: the record expired or passed its review date. */
  expired?: boolean;
}

export interface BusinessService {
  id: string;
  name: string;
  criticality: "critical" | "high" | "medium" | "low" | "unknown";
  owner: string | null;
  dependencyIds: string[];
  impactIfDelayed: string | null;
}

export interface DependencyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceType: "organization" | "supplier" | "product" | "asset" | "service";
  targetType: "organization" | "supplier" | "product" | "asset" | "service";
  /** "confirmed" only when the edge evidence is confirmed or verified; everything weaker is drawn as inferred. */
  status: "confirmed" | "inferred";
  critical: boolean;
  label: string;
  evidenceStatus?: EvidenceStatus;
}

export interface MigrationTask {
  id: string;
  title: string;
  supplierId?: string;
  productId?: string;
  status: "blocked" | "planned" | "in-progress" | "complete";
  plannedStart: string;
  plannedEnd: string;
  blockerReason?: string;
  evidenceRequired: boolean;
  costUsd: number;
  responsibleTeam: string;
}

export interface QuantumPassport {
  id: string;
  productId: string;
  issuer: string;
  signatureStatus: "valid" | "invalid" | "unverified";
  issuedAt: string;
  expiresAt: string;
  capabilities: string[];
  evidenceIds: string[];
  migrationCommitment: string;
  fictional: true;
  passportId?: string;
  supplierId?: string;
  productVersion?: string;
  assessmentScope?: string;
  pqcReadiness?: "ready" | "partial" | "unknown";
  evidenceConfidence?: "high" | "medium" | "low" | "unknown";
  cbomReferences?: string[];
  revocationStatus?: "active" | "revoked" | "superseded";
  verificationState?: "valid" | "tampered" | "expired" | "untrusted" | "revoked";
  supersededBy?: string;
  versionHistory?: { version: string; issuedAt: string; status: string }[];
}

export type EvidenceRequestStatus = "pending" | "completed" | "rejected" | "expired";

export interface EvidenceRequest {
  id: string;
  supplierId: string;
  enterpriseId: string;
  title: string;
  evidenceType: string;
  status: EvidenceRequestStatus;
  dueAt: string;
  createdAt: string;
  responseSummary?: string;
  approvedSharing: boolean;
  fictional: true;
}

export interface TrustShare {
  id: string;
  supplierId: string;
  enterpriseId: string;
  scope: "CBOM summary" | "PQC capability" | "migration commitment";
  status: "active" | "revoked";
  approvedAt: string;
  revokedAt?: string;
  fictional: true;
}

export interface TrustInvitation {
  id: string;
  supplierId: string;
  enterpriseId: string;
  status: "invited" | "accepted" | "declined";
  sentAt: string;
  fictional: true;
}

export interface OrganizationSnapshot {
  organization: Organization;
  suppliers: Supplier[];
  products: Product[];
  assets: CryptographicAsset[];
  evidence: Evidence[];
  businessServices: BusinessService[];
  dependencies: DependencyEdge[];
  migrationTasks: MigrationTask[];
  passports: QuantumPassport[];
  projectedCompletion: string | null;
  projectedCostUsd: number | null;
  priorityActions: string[];
  dataStatus: "available" | "empty" | "unsupported";
  /** "demo" = bundled fictional dataset (mock mode); "live" = mapped from GET /api/v1/organization/snapshot. */
  source: "demo" | "live";
  /** Live mode only: provenance, limits and analytics availability of the backend snapshot. */
  live?: LiveSnapshotMeta;
  discoveryFindings?: DiscoveryFinding[];
  applications?: Application[];
  evidenceRequests?: EvidenceRequest[];
  trustShares?: TrustShare[];
  trustInvitations?: TrustInvitation[];
  threatEvents?: ThreatEvent[];
  actionTasks?: ActionTask[];
}

export interface Application {
  id: string;
  name: string;
  owner: string;
  criticality: "critical" | "high" | "medium" | "low";
  productIds: string[];
  assetIds: string[];
}

export type ThreatSeverity = "critical" | "high" | "medium" | "low";
export type ActionStatus = "open" | "in-progress" | "resolved" | "dismissed";

export interface ThreatEvent {
  id: string;
  title: string;
  severity: ThreatSeverity;
  category: "supplier-roadmap" | "vulnerability" | "deprecated-crypto" | "pqc-readiness" | "passport" | "evidence" | "blocker";
  scope: "general-advisory" | "organizational-exposure";
  confidence: EvidenceStatus;
  source: string;
  timestamp: string;
  supplierId?: string;
  productId?: string;
  assetId?: string;
  serviceId?: string;
  detail: string;
  recommendedAction: string;
  fictional: true;
}

export interface ActionTask {
  id: string;
  title: string;
  priority: "critical" | "high" | "medium" | "low";
  category: string;
  owner: string;
  dueAt: string;
  status: ActionStatus;
  supplierId?: string;
  assetId?: string;
  evidenceIds: string[];
  link: string;
  sourceEventId?: string;
  fictional: true;
}

export type LiveCollectionName = "suppliers" | "productVersions" | "businessServices" | "cryptoAssets" | "dependencyEdges" | "evidence" | "cbomIngestions";

export interface LiveCollectionInfo {
  returned: number;
  total: number;
  truncated: boolean;
}

/** An analytic the backend does not compute yet; shown as unavailable, never as zero or "ready". */
export interface UnavailableAnalytic {
  key: string;
  label: string;
  plannedPhase: string;
}

export interface LiveCbomIngestion {
  ingestionId: string;
  supplierId: string;
  receivedAt: string;
  rulesetVersion: string;
  assessed: number;
  insufficientData: number;
  notAssessed: number;
  unparsed: number;
}

export interface LiveSnapshotMeta {
  generatedAt: string;
  /** False until the organization profile exists in the backend. */
  organizationProvisioned: boolean;
  /** Optimistic-concurrency revision of the organization profile. */
  revision: number | null;
  evidenceAccess: "granted" | "not_permitted";
  /** null where the caller lacks permission to see the collection (its size is not disclosed). */
  collections: Record<LiveCollectionName, LiveCollectionInfo | null>;
  maxItemsPerCollection: number;
  unavailableAnalytics: UnavailableAnalytic[];
  /** Phase 02: analytics computed on demand by a backend endpoint. */
  availableAnalytics: { key: string; label: string; endpoint: string }[];
  cbomIngestions: LiveCbomIngestion[];
}
