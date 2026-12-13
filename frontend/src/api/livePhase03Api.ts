/**
 * Live calls for Phase 03 (passport, trust network, discovery import, reassessment, actions, alerts, reports, plan
 * editing). Authentication goes through the shared live client (dev auth proxy or an in-memory session key);
 * responses must pass the shape guards in livePhase03. Fixed error texts only; no demo fallback.
 */
import { LiveApiError, liveRequest } from "./liveClient";
import { LiveAnalyticsError } from "./liveAnalyticsApi";
import { LiveAnalyticsShapeError } from "./liveIntelligence";
import {
  parseActions, parseAdapters, parseAlerts, parseAuthorization, parseAuthorizations, parseGrantView, parseGrantViews, parseHistory,
  parseInvitation, parseInvitationCreated, parseInvitations, parseJob, parseJobs, parsePackage, parsePassportRecord, parsePassportRecords,
  parseOwnEvidence, parseReport, parseRequest, parseRequests, parseRun, parseRuns, parseTrustStore, parseVerification,
} from "./livePhase03";

const CODE_TEXT: Record<string, string> = {
  invitation_expired: "This invitation has expired. Ask the enterprise for a new one.",
  invalid_transition: "That action is no longer possible: the item's status has already changed. Reload to see its current state.",
  relationship_inactive: "The trust relationship is not active (pending, declined or revoked).",
  duplicate_request: "An open request for the same evidence kinds already exists for this supplier.",
  out_of_requested_scope: "The selected evidence is outside the kinds the enterprise requested. Nothing was shared.",
  passport_not_active: "Only active passports can be shared.",
  grant_revoked: "The supplier revoked this grant. The evidence is no longer available.",
  grant_expired: "This grant has expired. The evidence is no longer available.",
  self_invitation: "An organization cannot accept its own invitation.",
  passport_signing_unavailable: "Passport signing is not configured on this server (no signing key). Nothing was issued.",
  insufficient_information: "The product version has no cryptographic algorithm claims to sign. Record its crypto assets first.",
  discovery_not_authorized: "There is no active authorization covering this supplier and source. Nothing was imported.",
  active_discovery_unavailable: "Active discovery is not available: QShield only imports authorized reports and never scans networks.",
  duplicate_artifact: "This report was already imported (same sanitized content).",
  already_revoked: "This item is already revoked.",
  currency_mismatch: "The amount's currency differs from the plan currency. Amounts are never converted.",
  conflict: "The record was changed or already exists. Reload and try again.",
  version_conflict: "The record was changed by someone else. Reload and try again.",
  dependency_cycle: "That dependency would create a cycle in the plan. Nothing was saved.",
  invalid_reference: "A referenced task, supplier or record does not exist in your organization. Nothing was saved.",
};

function errorFor(status: number, code: string | undefined): LiveAnalyticsError {
  if (status === 401) return new LiveAnalyticsError("unauthenticated", "Live API authentication is required. Use the local dev auth proxy or enter an API key for this session.");
  if (code && CODE_TEXT[code]) return new LiveAnalyticsError(status === 403 ? "forbidden" : "invalid", CODE_TEXT[code]);
  if (status === 403) return new LiveAnalyticsError("forbidden", "Your API key lacks the permission this action needs. Nothing was changed.");
  if (status === 404) return new LiveAnalyticsError("not_found", "Not found in your organization (or not shared with it).");
  if (status === 409) return new LiveAnalyticsError("invalid", "The request conflicts with the current state (already exists or already changed).");
  if (status === 410) return new LiveAnalyticsError("invalid", "This item has expired.");
  if (status === 400 || status === 422) return new LiveAnalyticsError("invalid", "The backend rejected the values as invalid. Nothing was saved.");
  if (status === 501) return new LiveAnalyticsError("unavailable", "This capability is not available on this server.");
  if (status === 503) return new LiveAnalyticsError("unavailable", "This capability is not configured on this server.");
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
const send = (method: "POST" | "PATCH", body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const post = (body: unknown = {}) => send("POST", body);
const enc = encodeURIComponent;
const any = (body: unknown) => body;

/* Passport */
export const fetchTrustStore = () => call("/api/v1/passports/trust-store", parseTrustStore);
export const fetchPassports = () => call("/api/v1/passports?limit=100", parsePassportRecords);
export const issuePassport = (body: { supplier_id: string; product_version_id: string; validity_days?: number }) => call("/api/v1/passports", parsePassportRecord, post(body));
export const verifyPassport = (passport: unknown) => call("/api/v1/passports/verify", parseVerification, post({ passport }));
export const revokePassport = (id: string, reason: string) => call(`/api/v1/passports/${enc(id)}/revoke`, parsePassportRecord, post({ reason }));

/* Trust network: enterprise side */
export const createInvitation = (body: { supplier_id: string; expires_in_days?: number; note?: string }) => call("/api/v1/trust/invitations", parseInvitationCreated, post(body));
export const fetchInvitations = () => call("/api/v1/trust/invitations", parseInvitations);
export const revokeInvitation = (id: string) => call(`/api/v1/trust/invitations/${enc(id)}/revoke`, parseInvitation, post());
export const createEvidenceRequest = (body: { invitation_id: string; requested_kinds: string[]; purpose: string; due?: string; note?: string }) => call("/api/v1/trust/evidence-requests", parseRequest, post(body));
export const fetchEvidenceRequests = () => call("/api/v1/trust/evidence-requests", parseRequests);
export const fetchReceivedGrants = () => call("/api/v1/trust/grants/received", parseGrantViews);
export const fetchSharedEvidence = (grantId: string) => call(`/api/v1/trust/grants/${enc(grantId)}/evidence`, parsePackage);
export const fetchHistory = (entity: string, id: string) => call(`/api/v1/trust/history?entity=${enc(entity)}&id=${enc(id)}`, parseHistory);

/* Trust network: supplier side */
export const respondInvitation = (code: string, decision: "accept" | "decline") => call(`/api/v1/trust/invitations/${decision}`, parseInvitation, post({ code }));
export const fetchRelationships = () => call("/api/v1/trust/relationships", parseInvitations);
export const fetchInbox = () => call("/api/v1/trust/inbox/evidence-requests", parseRequests);
export type ApproveBody = { evidence_ids: string[]; passport_ids?: string[]; expires_in_days: number };
export const previewShare = (id: string, body: ApproveBody) => call(`/api/v1/trust/inbox/evidence-requests/${enc(id)}/preview`, parsePackage, post(body));
export const approveShare = (id: string, body: ApproveBody) => call(`/api/v1/trust/inbox/evidence-requests/${enc(id)}/approve`, parseGrantView, post(body));
export const declineRequest = (id: string, reason: string) => call(`/api/v1/trust/inbox/evidence-requests/${enc(id)}/decline`, parseRequest, post({ reason }));
export const fetchIssuedGrants = () => call("/api/v1/trust/grants/issued", parseGrantViews);
export const revokeGrant = (id: string) => call(`/api/v1/trust/grants/${enc(id)}/revoke`, parseGrantView, post());

/* Discovery (authorized imports only) */
export const fetchAdapters = () => call("/api/v1/discovery/adapters", parseAdapters);
export const fetchAuthorizations = () => call("/api/v1/discovery/authorizations", parseAuthorizations);
export const createAuthorization = (body: { id: string; supplier_ids: string[]; sources: string[]; expires_in_days: number; attestation: true; statement?: string }) => call("/api/v1/discovery/authorizations", parseAuthorization, post(body));
export const revokeAuthorization = (id: string) => call(`/api/v1/discovery/authorizations/${enc(id)}/revoke`, parseAuthorization, post());
export const importReport = (body: { id: string; authorization_id: string; supplier_id: string; source: string; report: unknown }) => call("/api/v1/discovery/imports", parseJob, post(body));
export const fetchJobs = () => call("/api/v1/discovery/jobs", parseJobs);

/* Reassessment, actions, alerts, reports */
export const fetchRuns = (limit = 20) => call(`/api/v1/reassessment/runs?limit=${limit}`, parseRuns);
export const runReassessment = (staleCheck: boolean) => call("/api/v1/reassessment/run", parseRun, post(staleCheck ? { stale_check: true } : {}));
export const fetchActions = () => call("/api/v1/actions", parseActions);
export const fetchAlerts = () => call("/api/v1/alerts", parseAlerts);
export const fetchDecisionReport = () => call("/api/v1/reports/migration-decision", parseReport);

/* Plan editing (integer minor units; the backend validates and the schedule is recomputed by the engine) */
export interface WirePlanTask { id: string; plan_id: string; title: string; duration_days?: number; cost?: { amount_minor: number; currency: string }; depends_on: string[]; estimate_source: string; status: string; target?: { kind: string; id: string } }
const parseTasks = (body: unknown): WirePlanTask[] => {
  const d = (body as { data?: unknown })?.data;
  if (!Array.isArray(d) || !d.every((t) => typeof t === "object" && t !== null && typeof (t as WirePlanTask).id === "string" && Array.isArray((t as WirePlanTask).depends_on))) throw new LiveAnalyticsShapeError("task list");
  return d as WirePlanTask[];
};
export const fetchTasks = (planId: string) => call(`/api/v1/migration/plans/${enc(planId)}/tasks`, parseTasks);
export const patchTask = (taskId: string, body: Record<string, unknown>) => call(`/api/v1/migration/tasks/${enc(taskId)}`, any, send("PATCH", body));
export const patchAlternative = (id: string, body: Record<string, unknown>) => call(`/api/v1/migration/alternatives/${enc(id)}`, any, send("PATCH", body));
export interface WireCommitment { id: string; supplier_id: string; target_stage: string; committed_date: string; evidence_state: string; product_version_id?: string }
const parseCommitments = (body: unknown): WireCommitment[] => {
  const d = (body as { data?: unknown })?.data;
  if (!Array.isArray(d)) throw new LiveAnalyticsShapeError("commitment list");
  return d as WireCommitment[];
};
export const fetchCommitments = () => call("/api/v1/migration/commitments", parseCommitments);
export const createCommitment = (body: { id: string; supplier_id: string; target_stage: string; committed_date: string; evidence_state: "claimed" }) => call("/api/v1/migration/commitments", any, post(body));

/* The caller's own evidence registry (for choosing what to share; never another organization's records). */
export const fetchOwnEvidence = () => call("/api/v1/evidence?limit=100", parseOwnEvidence);
