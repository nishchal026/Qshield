import { forayDataset } from "../data/forayDataset";
import type { Organization, OrganizationSnapshot } from "../types/domain";
import type { ApiResult, BlastRadiusResult, CriticalPathResult, QshieldApiAdapter, RiskAssessment, SimulationResult, SimulationScenario } from "./types";
import { calculateImpact } from "../simulation/impactEngine";

const receivedAt = () => new Date().toISOString();

export const mockAdapter: QshieldApiAdapter = {
  mode: "mock",
  async getHealth() {
    await Promise.resolve();
    return { data: { status: "healthy" as const }, mode: "mock" as const, stale: false, receivedAt: receivedAt() };
  },
  async getOrganizationSnapshot() {
    await Promise.resolve();
    const data = JSON.parse(JSON.stringify(forayDataset)) as OrganizationSnapshot;
    const savedSnapshot = localStorage.getItem("qshield:snapshot");
    if (savedSnapshot) {
      try { Object.assign(data, JSON.parse(savedSnapshot) as OrganizationSnapshot); } catch { /* keep fixture */ }
    }
    const saved = localStorage.getItem("qshield:onboarding");
    if (saved) data.organization = { ...data.organization, ...JSON.parse(saved) as Organization };
    return { data, mode: "mock", stale: false, receivedAt: receivedAt() };
  },
  async saveOrganizationOnboarding(organization: Organization) {
    await Promise.resolve();
    localStorage.setItem("qshield:onboarding", JSON.stringify(organization));
    return { data: organization, mode: "mock", stale: false, receivedAt: receivedAt() };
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

export const realAdapter: QshieldApiAdapter = {
  mode: "real",
  async getHealth() {
    const response = await fetch("/health", { credentials: "include" });
    if (!response.ok) throw new Error(`Health request failed (${response.status})`);
    const data = await response.json() as { status: "healthy" | "degraded" | "unavailable" };
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async getOrganizationSnapshot() {
    const response = await fetch("/api/v1/organization/snapshot", { credentials: "include" });
    if (!response.ok) throw new Error(`Snapshot request failed (${response.status})`);
    const data = (await response.json()) as OrganizationSnapshot;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async saveOrganizationOnboarding(organization: Organization) {
    const response = await fetch("/api/v1/organization/onboarding", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(organization),
    });
    if (!response.ok) throw new Error(`Onboarding request failed (${response.status})`);
    const data = (await response.json()) as Organization;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async saveOrganizationSnapshot(snapshot: OrganizationSnapshot) {
    const response = await fetch("/api/v1/organization/snapshot", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    });
    if (!response.ok) throw new Error(`Snapshot update failed (${response.status})`);
    const data = (await response.json()) as OrganizationSnapshot;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async assessRisk() {
    const response = await fetch("/api/v1/assessments/risk", { credentials: "include" });
    if (!response.ok) throw new Error(`Risk assessment request failed (${response.status})`);
    const data = await response.json() as RiskAssessment;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async getBlastRadius(scopeId: string) {
    const response = await fetch(`/api/v1/assessments/blast-radius/${encodeURIComponent(scopeId)}`, { credentials: "include" });
    if (!response.ok) throw new Error(`Blast radius request failed (${response.status})`);
    const data = await response.json() as BlastRadiusResult;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async getCriticalPath(scopeId: string) {
    const response = await fetch(`/api/v1/assessments/critical-path/${encodeURIComponent(scopeId)}`, { credentials: "include" });
    if (!response.ok) throw new Error(`Critical path request failed (${response.status})`);
    const data = await response.json() as CriticalPathResult;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
  async simulateImpact(scenario: SimulationScenario) {
    const response = await fetch("/api/v1/simulations/impact", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(scenario),
    });
    if (!response.ok) throw new Error(`Impact simulation request failed (${response.status})`);
    const data = await response.json() as SimulationResult;
    return { data, mode: "real", stale: false, receivedAt: receivedAt() };
  },
};

export function getApiAdapter(): QshieldApiAdapter {
  return import.meta.env.VITE_API_MODE === "real" ? realAdapter : mockAdapter;
}
