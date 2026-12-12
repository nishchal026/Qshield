import type { Organization, OrganizationSnapshot } from "../types/domain";

export type ApiMode = "mock" | "real";

export interface ApiResult<T> {
  data: T;
  mode: ApiMode;
  stale: boolean;
  receivedAt: string;
}

export interface QshieldApiAdapter extends FutureAssessmentApi {
  mode: ApiMode;
  getOrganizationSnapshot(): Promise<ApiResult<OrganizationSnapshot>>;
  saveOrganizationOnboarding(organization: Organization): Promise<ApiResult<Organization>>;
  saveOrganizationSnapshot?(snapshot: OrganizationSnapshot): Promise<ApiResult<OrganizationSnapshot>>;
}

export interface FutureAssessmentApi {
  getHealth?(): Promise<ApiResult<HealthResponse>>;
  assess?(): Promise<ApiResult<AssessmentResponse>>;
  assessRecords?(request: AssessmentRequest): Promise<ApiResult<AssessmentResponse>>;
  assessRisk?(): Promise<ApiResult<RiskAssessment>>;
  getBlastRadius?(scopeId: string): Promise<ApiResult<BlastRadiusResult>>;
  getCriticalPath?(scopeId: string): Promise<ApiResult<CriticalPathResult>>;
  simulateImpact?(scenario: SimulationScenario): Promise<ApiResult<SimulationResult>>;
  optimizeMigration?(constraints: unknown): Promise<unknown>;
}

export type EvidenceAssurance = "capability" | "declared" | "used" | "observed";

export interface AssessmentRecord {
  record_id: string;
  component_id: string;
  algorithm: string;
  key_size_bits?: number;
  curve?: string;
  purpose?: string;
  evidence_assurance?: EvidenceAssurance;
}

export interface AssessmentRequest {
  records: AssessmentRecord[];
}

export interface AssessmentResult {
  record_id: string;
  component_id: string;
  status: "not_assessed" | "assessed" | "insufficient_data";
  priority: "low" | "medium" | "high" | null;
  reason: string;
  recommended_action: string | null;
}

export interface AssessmentResponse {
  results: AssessmentResult[];
}

export interface HealthResponse {
  status: "ok";
  service: string;
  contract_version: string;
}

export interface SimulationScenario {
  id: string;
  name: string;
  supplierId: string;
  action: "retain" | "upgrade" | "replace" | "accelerate";
  delayMonths: number;
  replacementSupplier?: string;
  budgetUsd: number;
  deadline: string;
  assumptions: string[];
}

export interface SimulationResult {
  scenarioId: string;
  baselineCompletion: string;
  simulatedCompletion: string;
  additionalDelayMonths: number;
  estimatedCostUsd: number;
  affectedSuppliers: string[];
  affectedApplications: string[];
  affectedServices: string[];
  residualExposure: "confirmed" | "potential" | "reduced" | "unknown";
  budgetFeasible: boolean;
  deadlineFeasible: boolean;
  criticalPath: string[];
  evidenceConfidence: "high" | "medium" | "low" | "unknown";
  limitations: string[];
  fictional: true;
}

export interface RiskFactor {
  factor: string;
  contribution: "high" | "medium" | "low";
  evidenceStatus: "verified" | "confirmed" | "observed" | "contradictory" | "inferred" | "unknown";
  summary: string;
}

export interface RiskAssessment {
  scopeId: string;
  exposure: "confirmed" | "potential" | "unknown";
  businessCriticality: "critical" | "high" | "medium" | "low";
  informationLifetime: "long-term" | "medium-term" | "short-term" | "unknown";
  hndlRelevance: "high" | "medium" | "low" | "unknown";
  evidenceConfidence: "high" | "medium" | "low" | "unknown";
  evidenceFreshness: "fresh" | "aging" | "stale" | "unknown";
  factors: RiskFactor[];
  evidenceGaps: string[];
  conditionalImpacts: string[];
  affectedSuppliers: string[];
  affectedApplications: string[];
  affectedServices: string[];
  knownPaths: string[][];
  fictional: true;
}

export interface BlastRadiusResult {
  scopeId: string;
  exposure: RiskAssessment["exposure"];
  affectedSupplierIds: string[];
  affectedApplicationIds: string[];
  affectedServiceIds: string[];
  knownPaths: string[][];
  evidenceGaps: string[];
  conditionalImpacts: string[];
  fictional: true;
}

export interface CriticalPathResult {
  scopeId: string;
  nodeIds: string[];
  edgeIds: string[];
  targetDate: string;
  projectedDate: string;
  bottleneck: string;
  fictional: true;
}
