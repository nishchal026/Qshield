import { forayDataset } from "../data/forayDataset";
import type { Organization, OrganizationSnapshot } from "../types/domain";
import type { ApiResult, AssessmentRequest, AssessmentResponse, BlastRadiusResult, CriticalPathResult, QshieldApiAdapter, RiskAssessment, SimulationResult, SimulationScenario } from "./types";
import { calculateImpact } from "../simulation/impactEngine";
import { createLiveSupplier, fetchLiveSnapshot, saveLiveOrganization, updateLiveSupplier } from "./liveApi";
import { normalizeDemoOrganization } from "./demoOrganization";
import { API_BASE_URL } from "./config";

const receivedAt = () => new Date().toISOString();

/**
 * Demo mode is an offline simulation: it never calls the backend assessment engine and never invents a
 * classification, so it cannot contradict (or be mistaken for) a live backend finding. Results carry
 * mode "mock"; only mode "real" results come from POST /api/v1/assess.
 */
export const DEMO_ASSESSMENT_REASON =
  "Demo mode (offline simulation): not assessed. The live Qshield assessment engine was not called, so no classification is given and this is not a verified finding.";
export const DEMO_ASSESSMENT_ACTION =
  "Switch to live mode to assess this record with the backend cryptographic assessment engine.";

export const mockAdapter: QshieldApiAdapter = {
  mode: "mock",
  async getHealth() {
    await Promise.resolve();
    return { data: { status: "ok" as const, service: "qshield-demo", contract_version: "1.4.0" }, mode: "mock" as const, stale: false, receivedAt: receivedAt() };
  },
  async getOrganizationSnapshot() {
    await Promise.resolve();
    const data = JSON.parse(JSON.stringify(forayDataset)) as OrganizationSnapshot;
    const savedSnapshot = localStorage.getItem("qshield:snapshot");
    if (savedSnapshot) {
      try { Object.assign(data, JSON.parse(savedSnapshot) as OrganizationSnapshot); } catch { /* keep fixture */ }
    }
    // A locally saved snapshot may predate contract 1.3; re-normalize the organization and keep the demo marker.
    data.organization = normalizeDemoOrganization(data.organization, forayDataset.organization);
    const saved = localStorage.getItem("qshield:onboarding");
    if (saved) {
      try { data.organization = normalizeDemoOrganization(JSON.parse(saved), data.organization); } catch { /* keep fixture */ }
    }
    data.source = "demo";
    delete data.live;
    return { data, mode: "mock", stale: false, receivedAt: receivedAt() };
  },
  async saveOrganizationOnboarding(organization: Organization) {
    await Promise.resolve();
    localStorage.setItem("qshield:onboarding", JSON.stringify(organization));
    return { data: organization, mode: "mock", stale: false, receivedAt: receivedAt(), revision: null };
  },
  async saveOrganizationSnapshot(snapshot: OrganizationSnapshot) {
    await Promise.resolve();
    localStorage.setItem("qshield:snapshot", JSON.stringify(snapshot));
    return { data: snapshot, mode: "mock", stale: false, receivedAt: receivedAt() };
  },
  async assessRisk(): Promise<ApiResult<RiskAssessment>> {
    await Promise.resolve();
    return { mode: "mock", stale: false, receivedAt: receivedAt(), data: {
      scopeId: "prd-hsm-01", exposure: "confirmed", businessCriticality: "critical",
      informationLifetime: "long-term", hndlRelevance: "high", evidenceConfidence: "medium", evidenceFreshness: "fresh",
      factors: [
        { factor: "Cryptographic exposure", contribution: "high", evidenceStatus: "confirmed", summary: "Fictional firmware estate uses RSA-3072 in the HSM root-key path." },
        { factor: "Information lifetime", contribution: "high", evidenceStatus: "inferred", summary: "Long-lived transaction and settlement records increase HNDL relevance." },
        { factor: "Dependency availability", contribution: "high", evidenceStatus: "verified", summary: "PQC-capable firmware is illustratively unavailable until June 2030." },
        { factor: "Evidence consistency", contribution: "medium", evidenceStatus: "contradictory", summary: "Supplier capability claim conflicts with fictional firmware evidence." },
      ],
      evidenceGaps: ["Verified PQC firmware CBOM", "Supplier replacement qualification", "Application compatibility test evidence"],
      conditionalImpacts: ["Service impact is conditional on continued use of the affected firmware.", "A replacement supplier may reduce the projected delay if qualified."],
      affectedSuppliers: ["Helix HSM Works"], affectedApplications: ["Payments Authorization API"], affectedServices: ["Real-Time Payments"],
      knownPaths: [["Helix HSM Works", "Helix HSM Firmware 7.4", "Payments Authorization API", "Real-Time Payments"]], fictional: true,
    } };
  },
  async assessRecords(request: AssessmentRequest): Promise<ApiResult<AssessmentResponse>> {
    await Promise.resolve();
    // Same payload validation as live mode, so demo mode accepts nothing the backend would reject.
    const sanitized = sanitizeAssessmentRequest(request);
    return {
      mode: "mock",
      stale: false,
      receivedAt: receivedAt(),
      data: {
        results: sanitized.records.map((record) => ({
          record_id: record.record_id,
          component_id: record.component_id,
          status: "not_assessed",
          priority: null,
          reason: DEMO_ASSESSMENT_REASON,
          recommended_action: DEMO_ASSESSMENT_ACTION,
        })),
      },
    };
  },
  async getBlastRadius(scopeId: string): Promise<ApiResult<BlastRadiusResult>> {
    await Promise.resolve();
    return { mode: "mock", stale: false, receivedAt: receivedAt(), data: {
      scopeId, exposure: "confirmed", affectedSupplierIds: ["sup-helix"], affectedApplicationIds: ["app-payments"],
      affectedServiceIds: ["svc-payments"], knownPaths: [["sup-helix", "prd-hsm-01", "app-payments", "svc-payments"]],
      evidenceGaps: ["Verified downstream compatibility evidence", "Supplier replacement validation"],
      conditionalImpacts: ["Delayed firmware availability may block critical payment authorization migration."], fictional: true,
    } };
  },
  async getCriticalPath(scopeId: string): Promise<ApiResult<CriticalPathResult>> {
    await Promise.resolve();
    return { mode: "mock", stale: false, receivedAt: receivedAt(), data: {
      scopeId, nodeIds: ["sup-helix", "prd-hsm-01", "asset-hsm", "app-payments", "svc-payments"], edgeIds: ["dep-3", "dep-4"],
      targetDate: "2028-12-31", projectedDate: "2030-06-30", bottleneck: "Helix HSM Firmware 7.4", fictional: true,
    } };
  },
  async simulateImpact(scenario: SimulationScenario): Promise<ApiResult<SimulationResult>> {
    await Promise.resolve();
    const snapshot = JSON.parse(JSON.stringify(forayDataset)) as OrganizationSnapshot;
    return { mode: "mock", stale: false, receivedAt: receivedAt(), data: calculateImpact(snapshot, scenario) };
  },
};

export { API_BASE_URL } from "./config";
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const ASSURANCE_VALUES = new Set(["capability", "declared", "used", "observed"]);

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function isHealthResponse(value: unknown): value is { status: "ok"; service: string; contract_version: string } {
  return isObjectRecord(value)
    && hasExactKeys(value, ["status", "service", "contract_version"])
    && value.status === "ok"
    && typeof value.service === "string"
    && typeof value.contract_version === "string";
}

function isAssessmentResponse(value: unknown): value is AssessmentResponse {
  return isObjectRecord(value)
    && hasExactKeys(value, ["results"])
    && Array.isArray(value.results)
    && value.results.every((result: unknown) => isObjectRecord(result)
      && hasExactKeys(result, ["record_id", "component_id", "status", "priority", "reason", "recommended_action"])
      && typeof result.record_id === "string"
      && typeof result.component_id === "string"
      && (result.status === "not_assessed" || result.status === "assessed" || result.status === "insufficient_data")
      && (result.priority === null || result.priority === "low" || result.priority === "medium" || result.priority === "high")
      && typeof result.reason === "string"
      && result.reason.length >= 1
      && result.reason.length <= 500
      && (result.recommended_action === null || typeof result.recommended_action === "string"
        && result.recommended_action.length >= 1
        && result.recommended_action.length <= 500));
}

function sanitizeAssessmentRequest(request: AssessmentRequest): AssessmentRequest {
  if (!request.records.length || request.records.length > 1000) {
    throw new Error("Assessment requests must contain between 1 and 1000 records.");
  }
  const recordIds = new Set<string>();
  const records = request.records.map((record) => {
    if (!ID_PATTERN.test(record.record_id) || !ID_PATTERN.test(record.component_id) || !TOKEN_PATTERN.test(record.algorithm)) {
      throw new Error("Assessment payload contains invalid identifier or algorithm values.");
    }
    if (recordIds.has(record.record_id)) throw new Error("Assessment payload contains duplicate record identifiers.");
    recordIds.add(record.record_id);
    if (record.key_size_bits !== undefined && (!Number.isInteger(record.key_size_bits) || record.key_size_bits <= 0 || record.key_size_bits > 1_000_000)) {
      throw new Error("Assessment key size is outside the supported range.");
    }
    if (record.curve !== undefined && !TOKEN_PATTERN.test(record.curve)) throw new Error("Assessment payload contains an invalid curve.");
    if (record.purpose !== undefined && !TOKEN_PATTERN.test(record.purpose)) throw new Error("Assessment payload contains an invalid purpose.");
    if (record.evidence_assurance !== undefined && !ASSURANCE_VALUES.has(record.evidence_assurance)) {
      throw new Error("Assessment payload contains an invalid evidence assurance.");
    }
    const sanitized: AssessmentRequest["records"][number] = {
      record_id: record.record_id,
      component_id: record.component_id,
      algorithm: record.algorithm,
    };
    if (record.key_size_bits !== undefined) sanitized.key_size_bits = record.key_size_bits;
    if (record.curve !== undefined) sanitized.curve = record.curve;
    if (record.purpose !== undefined) sanitized.purpose = record.purpose;
    if (record.evidence_assurance !== undefined) sanitized.evidence_assurance = record.evidence_assurance;
    return sanitized;
  });
  return { records };
}

function requestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `qshield-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function apiFetch(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Request-Id", requestId());
  return fetch(`${API_BASE_URL}${path}`, { ...init, headers, credentials: "omit" });
}

async function apiError(response: Response, fallback: string): Promise<Error> {
  try {
    const body: unknown = await response.json();
    const code = isObjectRecord(body) && isObjectRecord(body.error) && typeof body.error.code === "string"
      ? body.error.code
      : undefined;
    if (code) {
      const safeMessages: Record<string, string> = {
        validation_failed: "The assessment payload failed contract validation.",
        invalid_json: "The request was not valid JSON.",
        raw_cbom_not_accepted: "Raw CBOM data is not accepted.",
        not_found: "The requested endpoint was not found.",
        payload_too_large: "The assessment payload is too large.",
        unsupported_media_type: "The assessment request media type is unsupported.",
        assessment_failed: "The backend could not assess the request.",
        internal_error: "The backend encountered an internal error.",
      };
      return new Error(`${fallback}: ${safeMessages[code] ?? "The request was rejected."}`);
    }
  } catch { /* return a non-echoing fallback */ }
  return new Error(`${fallback} (${response.status})`);
}

export const realAdapter: QshieldApiAdapter = {
  mode: "real",
  async getHealth() {
    const response = await apiFetch("/health", { method: "GET" });
    if (!response.ok) throw await apiError(response, "Health request failed");
    const data: unknown = await response.json();
    if (!isHealthResponse(data)) throw new Error("Health response has an invalid shape.");
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  // Live organization data: GET /api/v1/organization/snapshot, mapped by api/liveMapping. No demo fallback.
  async getOrganizationSnapshot() {
    return { data: await fetchLiveSnapshot(), mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async saveOrganizationOnboarding(organization: Organization, options = {}) {
    const saved = await saveLiveOrganization(organization, options.expectedRevision ?? null);
    return { data: saved.organization, mode: "real", stale: false, receivedAt: receivedAt(), revision: saved.revision };
  },
  // No saveOrganizationSnapshot: the backend deliberately has no unrestricted bulk replacement. Live edits go through
  // individually validated resource operations (organization PATCH, supplier PATCH/POST).
  async updateSupplier(supplier) {
    return { data: await updateLiveSupplier(supplier), mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async createSupplier(supplier) {
    return { data: await createLiveSupplier(supplier), mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async assessRecords(request: AssessmentRequest) {
    const sanitized = sanitizeAssessmentRequest(request);
    const response = await apiFetch("/api/v1/assess", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sanitized),
    });
    if (!response.ok) throw await apiError(response, "Assessment request failed");
    const data: unknown = await response.json();
    if (!isAssessmentResponse(data)
      || data.results.length !== sanitized.records.length
      || data.results.some((result, index) => result.record_id !== sanitized.records[index].record_id || result.component_id !== sanitized.records[index].component_id)) {
      throw new Error("Assessment response has an invalid shape.");
    }
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
};

export function getApiAdapter(): QshieldApiAdapter {
  let settingsMode = "";
  try {
    const settings: unknown = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}");
    if (typeof settings === "object" && settings !== null && !Array.isArray(settings) && "mode" in settings && settings.mode === "live") {
      settingsMode = "live";
    }
  } catch { /* retain default */ }
  return import.meta.env.VITE_API_MODE === "real" || settingsMode === "live" ? realAdapter : mockAdapter;
}
