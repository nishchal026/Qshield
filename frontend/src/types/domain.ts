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

export interface Organization {
  id: string;
  name: string;
  domain: string;
  industry: string;
  authorized: boolean;
  budgetUsd: number;
  targetDeadline: string;
  assessmentMode: AssessmentMode;
}

export interface Supplier {
  id: string;
  name: string;
  tier: 1 | 2 | 3;
  fictional: true;
  readiness: Readiness;
  relationshipStatus: "active" | "pilot" | "review";
  domain?: string;
  evidenceStatus: EvidenceStatus;
}

export interface Product {
  id: string;
  name: string;
  supplierId: string;
  category: "application" | "firmware" | "hardware" | "library" | "service";
  pqcCapable: boolean | null;
  targetAvailability?: string;
}

export interface CryptographicAsset {
  id: string;
  name: string;
  algorithm: string;
  assetType: "tls" | "certificate" | "key" | "library" | "signature" | "protocol";
  evidenceStatus: EvidenceStatus;
  ownerId: string;
  expiresAt?: string;
  purpose?: string;
  keySize?: number;
  supplierId?: string;
  productVersion?: string;
  exposure?: "confirmed" | "potential" | "unknown";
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
  source: "CBOM" | "CryptoDrishti" | "authorized TLS" | "supplier claim" | "DNST/CT" | "unknown";
  summary: string;
  observedAt?: string;
  expiresAt?: string;
  fictional: true;
}

export interface BusinessService {
  id: string;
  name: string;
  criticality: "critical" | "high" | "medium" | "low";
  owner: string;
  dependencyIds: string[];
  impactIfDelayed: string;
}

export interface DependencyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceType: "supplier" | "product" | "asset" | "service";
  targetType: "supplier" | "product" | "asset" | "service";
  status: "confirmed" | "inferred";
  critical: boolean;
  label: string;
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
