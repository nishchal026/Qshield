/**
 * Live calls for Phase 02 analytics (read-only engines plus non-persisting simulation/optimization). Authentication
 * goes through the shared live client; responses must pass the shape guards in liveIntelligence. No demo fallback.
 */
import { LiveApiError, liveRequest } from "./liveClient";
import {
  LiveAnalyticsShapeError, parseAlternatives, parseBlastRadius, parseBlockerReport, parseCryptoInventory, parseOptimization,
  parsePlanList, parseReadinessList, parseRiskReport, parseSchedule, parseSimulation,
} from "./liveIntelligence";

export type AnalyticsErrorKind = "unauthenticated" | "forbidden" | "not_found" | "invalid" | "unavailable" | "unexpected_shape";
export class LiveAnalyticsError extends Error {
  constructor(readonly kind: AnalyticsErrorKind, message: string) { super(message); this.name = "LiveAnalyticsError"; }
}

/** Fixed messages only: response bodies and submitted values are never echoed. */
function errorFor(status: number, code: string | undefined): LiveAnalyticsError {
  if (status === 401) return new LiveAnalyticsError("unauthenticated", "Live API authentication is required. Use the local dev auth proxy or enter an API key for this session.");
  if (status === 403) return new LiveAnalyticsError("forbidden", "Your API key lacks a permission this analysis needs (intelligence: graph:read + evidence:read; plans: plan:read; simulation and optimization: simulation:run).");
  if (status === 404) return new LiveAnalyticsError("not_found", "The requested plan or record was not found in your organization.");
  if (code === "currency_mismatch") return new LiveAnalyticsError("invalid", "The budget currency differs from the plan currency. Amounts are never converted.");
  if (status === 400 || status === 422) return new LiveAnalyticsError("invalid", "The backend rejected the scenario values as invalid. Nothing was calculated or saved.");
  if (status === 0) return new LiveAnalyticsError("unavailable", "The live API could not be reached. No demo data was substituted.");
  return new LiveAnalyticsError("unavailable", `The live API returned an error (${status}). No demo data was substituted.`);
}

async function call<T>(path: string, parse: (body: unknown) => T, init?: RequestInit): Promise<T> {
  let body: unknown;
  try {
    body = await liveRequest(path, init);
  } catch (cause) {
    throw cause instanceof LiveApiError ? errorFor(cause.status, cause.code) : errorFor(0, undefined);
  }
  try {
    return parse(body);
  } catch (cause) {
    if (cause instanceof LiveAnalyticsShapeError) throw new LiveAnalyticsError("unexpected_shape", cause.message);
    throw cause;
  }
}
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const enc = encodeURIComponent;

export const fetchCryptoInventory = () => call("/api/v1/intelligence/crypto-inventory", parseCryptoInventory);
export const fetchSupplierReadiness = () => call("/api/v1/intelligence/supplier-readiness", parseReadinessList);
export const fetchRisk = (kind?: string) => call(`/api/v1/intelligence/risk${kind ? `?kind=${enc(kind)}` : ""}`, parseRiskReport);
export const fetchBlastRadius = (kind: string, id: string) => call(`/api/v1/intelligence/blast-radius?kind=${enc(kind)}&id=${enc(id)}`, parseBlastRadius);
export const fetchBlockers = (planId?: string) => call(`/api/v1/intelligence/migration-blockers${planId ? `?plan_id=${enc(planId)}` : ""}`, parseBlockerReport);
export const fetchPlans = () => call("/api/v1/migration/plans?limit=100", parsePlanList);
export const fetchAlternatives = (planId: string) => call(`/api/v1/migration/plans/${enc(planId)}/alternatives`, parseAlternatives);
export const fetchSchedule = (planId: string) => call(`/api/v1/migration/plans/${enc(planId)}/schedule`, parseSchedule);
export const runSimulation = (planId: string, body: Record<string, unknown>, signal?: AbortSignal) =>
  call(`/api/v1/migration/plans/${enc(planId)}/simulate`, parseSimulation, { ...post(body), signal });
export const runOptimization = (planId: string, body: Record<string, unknown> = {}) =>
  call(`/api/v1/migration/plans/${enc(planId)}/optimize`, parseOptimization, post(body));
