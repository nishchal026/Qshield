/**
 * Live (real-mode) Phase 03 wire types, shape guards and pure helpers: Quantum Readiness Passport, supplier trust
 * network, authorized discovery import, continuous reassessment, actions, alerts and the migration decision report.
 * Every value a live Phase 03 page shows comes from a backend response that passed these guards; nothing here
 * computes readiness, verification, feasibility or risk in the browser, and there is no demo fallback.
 * Pure module (no import.meta, no fetch, no DOM) so it is tested from the root Vitest suite.
 */
import { LiveAnalyticsShapeError, type Feasibility, type Level, type NodeRef, type WireBlockerReport, type WireEvaluation, type WireOptimization } from "./liveIntelligence.js";

/* ---------- Passport ---------- */

export type PassportStatus = "active" | "revoked" | "expired";
export type VerificationStatus = "valid" | "invalid_signature" | "untrusted_issuer" | "expired" | "not_yet_valid" | "revoked"
  | "unsupported_algorithm" | "malformed" | "unsigned" | "revocation_unknown";
export interface WirePassport {
  id: string; schema_version: string; tenant_id: string; org_id: string;
  subject: { supplier_id: string; product_version_id: string; product_alias?: string; version?: string };
  claims: { crypto: { algorithm: string; key_size_bits?: number; purpose?: string; evidence_state: string }[]; readiness_stage?: string; commitment_id?: string };
  evidence_ids: string[]; issued_at: string; valid_until?: string;
  issuer: { issuer_id: string; trust: string; key_id?: string };
  canonicalization: string;
  signature?: { alg: string; key_id: string; value_b64url: string; signed_at: string };
  revocation: { status: string; checked_at?: string; revocation_id?: string };
  assessment?: {
    ruleset: { id: string; version: string }; methodology_version: string; scope: string; assessed_at: string;
    summary: Record<string, unknown> & { assets: number; assessed: number; vulnerable: number; transitional: number; post_quantum: number; hybrid: number; unknown: number };
    limitations: string[];
  };
  evidence_digests?: { evidence_id: string; sha256: string }[];
  [key: string]: unknown;
}
export interface WirePassportRecord { data: WirePassport; meta: { status: PassportStatus; issued_by: string; revocation: { id: string; reason: string; revoked_at: string } | null } }
export interface WireVerificationCheck { check: string; result: "pass" | "fail" | "warn" | "not_checked"; detail: string }
export interface WireVerification {
  mode: "real"; verified_at: string; passport_id: string | null; status: VerificationStatus; valid: boolean;
  signature: { algorithm: string | null; key_id: string | null; valid: boolean | null };
  issuer: { issuer_id: string | null; trusted: boolean | null; key_status: string | null };
  revocation: { status: "active" | "revoked" | "not_checked"; revoked_at: string | null; reason: string | null };
  evidence_consistency: "consistent" | "changed" | "not_checked";
  checks: WireVerificationCheck[]; explanation: string[]; statement: string;
}
export interface WireTrustStore {
  mode: "real"; signing: { available: boolean; issuer_id: string | null; key_id: string | null; alg: string | null };
  supported_algorithms: string[]; trusted_keys: { issuer_id: string; key_id: string; alg: string; status: string }[]; statement: string;
}

/* ---------- Trust network ---------- */

export interface WireInvitation {
  id: string; tenant_id: string; org_id: string; supplier_id: string; requested_permissions: string[];
  status: "pending" | "accepted" | "declined" | "expired" | "revoked"; invited_at: string; invited_by: string; expires_at: string; note?: string;
  supplier_org?: { tenant_id: string; org_id: string }; responded_at?: string; responded_by?: string; revoked_at?: string;
}
export interface WireInvitationCreated { data: WireInvitation; invitation_code: string; notice: string }
export interface WireEvidenceRequest {
  id: string; invitation_id: string; supplier_id: string; requested_kinds: string[]; purpose: string;
  status: "open" | "fulfilled" | "declined" | "expired" | "cancelled"; due?: string; note?: string; requested_at: string; requested_by: string;
  responded_at?: string; decline_reason?: string; grant_id?: string; [key: string]: unknown;
}
export interface WireConsent { id: string; purpose: string; status: string; grantee_org_id: string; data_categories: string[]; granted_at: string; expires_at?: string; [key: string]: unknown }
export interface WireGrantView {
  data: { id: string; evidence_ids: string[]; grantee_org_id: string; permissions: string[]; granted_at: string; expires_at?: string; revoked_at?: string; request_id?: string; passport_ids?: string[]; [key: string]: unknown };
  meta: { status: "active" | "revoked" | "expired"; invitation_id: string; consent: WireConsent };
}
export interface WireSharedEvidence {
  evidence_id: string; kind: string; state: string; subject_kind: string; collected_at: string; confidence_level: string;
  verification_status: string; expires_at?: string; content_sha256?: string; stale: boolean;
}
export interface WireSharedPackage {
  mode: "real"; grant_id: string | null; request_id: string; grantor_org_id: string; generated_at: string; expires_at: string | null;
  evidence: WireSharedEvidence[]; passports: WirePassport[]; statement: string;
}
export interface WireHistoryEntry { entity: string; entity_id: string; from_status: string | null; to_status: string; actor_id: string; actor_org_id: string; at: string; note?: string }

/* ---------- Discovery, reassessment, actions, alerts, report ---------- */

export interface WireAdapter { id: string; name: string; status: "available" | "not_connected"; input_format: string; statement: string }
export interface WireAuthorization {
  id: string; consent_id: string; supplier_ids: string[]; sources: string[]; status: "active" | "revoked" | "expired";
  authorized_by: string; authorized_at: string; expires_at: string; revoked_at?: string; statement?: string; network_scanning: false;
}
export interface WireDiscoveryJob {
  job: { id: string; status: string; target: NodeRef; requested_at: string; consent_id: string; [key: string]: unknown };
  source: string; authorization_id: string; ingestion_id: string | null;
  summary: { extracted: number; [key: string]: unknown } | null; evidence_assurance: "declared"; failure: string | null; statement: string;
}
export interface WireReassessmentChange { kind: string; subject: NodeRef | null; from: string | null; to: string; severity: "critical" | "high" | "medium" | "low" | "info"; message: string }
export interface WireReassessmentRun {
  id: string; trigger: { type: string; event_id: string | null; ref: string | null }; status: "completed" | "failed";
  started_at: string; completed_at: string; affected_supplier_ids: string[];
  snapshot: {
    suppliers: { supplier_id: string; readiness_class: string; stage: string; readiness_score: number | null; risk: Level; confidence: string; stale_evidence: number }[];
    blockers_total: number; blockers_critical: number; stale_evidence: number;
    plans: { plan_id: string; feasibility: Feasibility; completion_week: number | null; total_cost_minor: number | null; currency: string }[];
  };
  changes: WireReassessmentChange[]; methodology: string;
}
export interface WireAction { id: string; priority: "high" | "medium" | "low"; category: string; title: string; reason: string; related: NodeRef | null; source: { rule: string; endpoint: string } }
export interface WireActionList { mode: "real"; generated_at: string; actions: WireAction[]; sections: Record<string, "included" | "not_permitted" | "no_plan">; statement: string }
export interface WireAlert { id: string; severity: "critical" | "high" | "medium" | "low" | "info"; title: string; detail: string; subject: NodeRef | null; occurred_at: string; source: string; ref: string | null }
export interface WireAlertList { mode: "real"; generated_at: string; advisory_feed: { connected: false; statement: string }; alerts: WireAlert[]; statement: string }

export type ReportSection<T> = { status: "included"; data: T } | { status: "not_permitted" | "no_plan" | "not_available"; reason: string };
export interface WireDecisionReport {
  mode: "real"; report_version: "1.0"; generated_at: string; generated_by: string; fictional: boolean;
  organization: { id: string; display_name?: string; [key: string]: unknown } | null;
  constraints: { budget_minor: number | null; currency: string | null; deadline: string | null };
  inventory: ReportSection<{ ruleset_version: string; summary: Record<string, number> }>;
  supplier_readiness: ReportSection<{ supplier_id: string; alias: string; readiness_class: string; stage: string; readiness_score: number | null; risk: Level; evidence_confidence: string; stale_evidence: number; commitment_date: string | null; commitment_after_deadline: boolean | null }[]>;
  evidence: ReportSection<{ total: number; by_state: Record<string, number>; expired: number }>;
  vulnerable_dependencies: ReportSection<{ node: NodeRef; label: string | null; propagated_level: Level; uncertain: boolean; explanation: string }[]>;
  business_service_impact: ReportSection<{ service_id: string; label: string | null; propagated_risk: Level; business_impact: Level | null; uncertain: boolean }[]>;
  blockers: ReportSection<Omit<WireBlockerReport, "mode" | "generated_at"> & Record<string, unknown>>;
  plan: ReportSection<{ plan_id: string; name: string; fictional: boolean; baseline: WireEvaluation }>;
  alternatives: ReportSection<WireOptimization>;
  passports: ReportSection<{ passport_id: string; supplier_id: string; product_version_id: string; status: PassportStatus; issued_at: string; valid_until: string | null; alg: string | null }[]>;
  assumptions: string[]; limitations: string[];
}

/* ---------- guards ---------- */

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isArr = Array.isArray;
const isStr = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isStrOrNull = (v: unknown) => v === null || isStr(v);
const oneOf = (set: readonly string[]) => (v: unknown) => isStr(v) && set.includes(v);
const VERIFICATION = ["valid", "invalid_signature", "untrusted_issuer", "expired", "not_yet_valid", "revoked", "unsupported_algorithm", "malformed", "unsigned", "revocation_unknown"] as const;
const SECTION = ["included", "not_permitted", "no_plan", "not_available"] as const;

const dataOf = (body: unknown) => (isRec(body) ? body.data : undefined);
function fail(what: string): never { throw new LiveAnalyticsShapeError(what); }
const arrayOf = <T>(what: string, ok: (v: unknown) => boolean) => (body: unknown): T[] => {
  const d = dataOf(body);
  if (!isArr(d) || !d.every(ok)) fail(what);
  return d as T[];
};
const one = <T>(what: string, ok: (v: unknown) => boolean) => (body: unknown): T => {
  const d = dataOf(body);
  if (!ok(d)) fail(what);
  return d as T;
};

export const isPassport = (v: unknown): v is WirePassport => isRec(v) && isStr(v.id) && isRec(v.subject) && isStr(v.subject.supplier_id)
  && isStr(v.subject.product_version_id) && isRec(v.claims) && isArr(v.claims.crypto) && isStr(v.issued_at) && isRec(v.issuer)
  && isStr(v.issuer.issuer_id) && isRec(v.revocation) && (v.signature === undefined || (isRec(v.signature) && isStr(v.signature.alg) && isStr(v.signature.value_b64url)))
  && (v.assessment === undefined || (isRec(v.assessment) && isRec(v.assessment.summary) && isArr(v.assessment.limitations)
    && ["assets", "assessed", "vulnerable", "transitional", "post_quantum", "hybrid", "unknown"].every((k) => isInt((v.assessment as { summary: Record<string, unknown> }).summary[k]))));
const isPassportRecord = (v: unknown) => isRec(v) && isPassport(v.data) && isRec(v.meta) && oneOf(["active", "revoked", "expired"])(v.meta.status);
const isVerification = (v: unknown) => isRec(v) && v.mode === "real" && oneOf(VERIFICATION)(v.status) && isBool(v.valid) && isRec(v.signature)
  && isRec(v.issuer) && isRec(v.revocation) && isArr(v.checks) && v.checks.every((c) => isRec(c) && isStr(c.check) && isStr(c.result) && isStr(c.detail))
  && isArr(v.explanation) && isStr(v.statement);
const isInvitation = (v: unknown) => isRec(v) && isStr(v.id) && isStr(v.supplier_id) && oneOf(["pending", "accepted", "declined", "expired", "revoked"])(v.status) && isStr(v.expires_at);
const isRequest = (v: unknown) => isRec(v) && isStr(v.id) && isStr(v.invitation_id) && isArr(v.requested_kinds) && oneOf(["open", "fulfilled", "declined", "expired", "cancelled"])(v.status);
const isGrantView = (v: unknown) => isRec(v) && isRec(v.data) && isStr(v.data.id) && isArr(v.data.evidence_ids) && isRec(v.meta)
  && oneOf(["active", "revoked", "expired"])(v.meta.status) && isRec(v.meta.consent);
const isPackage = (v: unknown) => isRec(v) && v.mode === "real" && isStr(v.request_id) && isArr(v.evidence) && isArr(v.passports)
  && v.evidence.every((e) => isRec(e) && isStr(e.evidence_id) && isStr(e.kind) && isBool(e.stale)) && v.passports.every(isPassport) && isStr(v.statement);
const isHistory = (v: unknown) => isRec(v) && isStr(v.entity_id) && isStr(v.to_status) && isStr(v.at) && isStrOrNull(v.from_status);
const isAdapter = (v: unknown) => isRec(v) && isStr(v.id) && isStr(v.name) && oneOf(["available", "not_connected"])(v.status);
const isAuthorization = (v: unknown) => isRec(v) && isStr(v.id) && isArr(v.supplier_ids) && oneOf(["active", "revoked", "expired"])(v.status) && v.network_scanning === false;
const isJob = (v: unknown) => isRec(v) && isRec(v.job) && isStr(v.job.id) && isStr(v.job.status) && v.evidence_assurance === "declared" && isStrOrNull(v.failure);
const isRun = (v: unknown) => isRec(v) && isStr(v.id) && isRec(v.trigger) && isStr(v.trigger.type) && isRec(v.snapshot) && isArr(v.snapshot.suppliers)
  && isArr(v.snapshot.plans) && isArr(v.changes) && v.changes.every((c) => isRec(c) && isStr(c.kind) && isStr(c.message));
const isAction = (v: unknown) => isRec(v) && isStr(v.id) && oneOf(["high", "medium", "low"])(v.priority) && isStr(v.title) && isRec(v.source) && isStr(v.source.rule);
const isAlert = (v: unknown) => isRec(v) && isStr(v.id) && isStr(v.severity) && isStr(v.title) && isStr(v.occurred_at);
const isSection = (v: unknown) => isRec(v) && oneOf(SECTION)(v.status) && (v.status === "included" ? "data" in v : isStr(v.reason));

/** POST /passports and /passports/:id/revoke return the record ({data, meta}) itself as the body. */
export function parsePassportRecord(body: unknown): WirePassportRecord {
  if (!isPassportRecord(body)) fail("passport");
  return body as WirePassportRecord;
}
export const parsePassportRecords = arrayOf<WirePassportRecord>("passport list", isPassportRecord);
export const parseVerification = one<WireVerification>("passport verification", isVerification);
export const parseTrustStore = one<WireTrustStore>("trust store", (v) => isRec(v) && v.mode === "real" && isRec(v.signing) && isBool(v.signing.available) && isArr(v.trusted_keys));
export const parseInvitations = arrayOf<WireInvitation>("invitation list", isInvitation);
export const parseInvitation = one<WireInvitation>("invitation", isInvitation);
export function parseInvitationCreated(body: unknown): WireInvitationCreated {
  if (!isRec(body) || !isInvitation(body.data) || !isStr(body.invitation_code) || !/^qsi_[A-Za-z0-9_-]{43}$/.test(body.invitation_code) || !isStr(body.notice)) fail("invitation");
  return body as unknown as WireInvitationCreated;
}
export const parseRequests = arrayOf<WireEvidenceRequest>("evidence request list", isRequest);
export const parseRequest = one<WireEvidenceRequest>("evidence request", isRequest);
export const parseGrantViews = arrayOf<WireGrantView>("grant list", isGrantView);
export function parseGrantView(body: unknown): WireGrantView {
  if (!isGrantView(body)) fail("grant");
  return body as WireGrantView;
}
export const parsePackage = one<WireSharedPackage>("shared evidence package", isPackage);
export const parseHistory = arrayOf<WireHistoryEntry>("history", isHistory);
export const parseAdapters = arrayOf<WireAdapter>("scanner adapters", isAdapter);
export const parseAuthorizations = arrayOf<WireAuthorization>("discovery authorizations", isAuthorization);
export const parseAuthorization = one<WireAuthorization>("discovery authorization", isAuthorization);
export const parseJobs = arrayOf<WireDiscoveryJob>("discovery jobs", isJob);
export const parseJob = one<WireDiscoveryJob>("discovery job", isJob);
export const parseRuns = arrayOf<WireReassessmentRun>("reassessment runs", isRun);
export const parseRun = one<WireReassessmentRun>("reassessment run", isRun);
export const parseActions = one<WireActionList>("action list", (v) => isRec(v) && v.mode === "real" && isArr(v.actions) && v.actions.every(isAction) && isRec(v.sections));
export const parseAlerts = one<WireAlertList>("alert list", (v) => isRec(v) && v.mode === "real" && isRec(v.advisory_feed) && v.advisory_feed.connected === false && isArr(v.alerts) && v.alerts.every(isAlert));
export const parseReport = one<WireDecisionReport>("migration decision report", (v) => isRec(v) && v.mode === "real" && v.report_version === "1.0" && isRec(v.constraints)
  && ["inventory", "supplier_readiness", "evidence", "vulnerable_dependencies", "business_service_impact", "blockers", "plan", "alternatives", "passports"].every((k) => isSection(v[k]))
  && isArr(v.assumptions) && isArr(v.limitations));
/** GET /evidence lists items as {data: record, meta: lifecycle}; returns the caller's own records (choice list for sharing). */
export interface WireOwnEvidence { id: string; kind: string; state: string; subject: { kind: string; id: string }; collected_at: string; expires_at?: string }
export function parseOwnEvidence(body: unknown): WireOwnEvidence[] {
  const d = dataOf(body);
  if (!isArr(d) || !d.every((e) => isRec(e) && isRec(e.data) && isStr(e.data.id) && isStr(e.data.kind) && isStr(e.data.state))) fail("evidence list");
  return d.map((e) => (e as { data: WireOwnEvidence }).data);
}
export const parseIntOrNull = (v: unknown) => (v === null || isInt(v) ? v : fail("number"));

/* ---------- presentation helpers (formatting only; no calculation) ---------- */

export const VERIFICATION_LABEL: Record<VerificationStatus, string> = {
  valid: "Valid", invalid_signature: "Invalid signature", untrusted_issuer: "Untrusted issuer", expired: "Expired",
  not_yet_valid: "Not yet valid", revoked: "Revoked", unsupported_algorithm: "Unsupported algorithm", malformed: "Malformed",
  unsigned: "Unsigned", revocation_unknown: "Revocation status unknown",
};
export const verificationTone = (s: VerificationStatus): "success" | "warning" | "danger" | "neutral" =>
  s === "valid" ? "success" : s === "revocation_unknown" || s === "not_yet_valid" || s === "expired" ? "warning" : "danger";
export const statusTone = (s: string): "success" | "warning" | "danger" | "neutral" =>
  s === "active" || s === "accepted" || s === "fulfilled" || s === "completed" || s === "available" ? "success"
    : s === "pending" || s === "open" || s === "expired" ? "warning"
      : s === "revoked" || s === "declined" || s === "failed" ? "danger" : "neutral";
export const severityTone = (s: string): "success" | "warning" | "danger" | "neutral" =>
  s === "critical" || s === "high" ? "danger" : s === "medium" ? "warning" : s === "low" ? "neutral" : "neutral";

/**
 * Demonstration of tamper detection: returns a COPY of the passport with one signed field changed (the first
 * claim's algorithm, or the validity end). The copy is only sent to /passports/verify, which must report it invalid.
 */
export function tamperedCopy(passport: WirePassport): WirePassport {
  const copy = JSON.parse(JSON.stringify(passport)) as WirePassport;
  const first = copy.claims.crypto[0];
  if (first) first.algorithm = first.algorithm === "ML-KEM-768" ? "ML-KEM-1024" : "ML-KEM-768";
  else copy.valid_until = "2099-12-31T00:00:00.000Z";
  return copy;
}

/** Parses a passport JSON file chosen by the user (read locally); returns null if it is not a passport document. */
export function passportFromFile(text: string): WirePassport | null {
  try {
    const v: unknown = JSON.parse(text);
    if (isPassport(v)) return v;
    if (isRec(v) && isPassport(v.data)) return v.data;
    return null;
  } catch { return null; }
}

export const exportFileName = (kind: string, id: string, ext: "json" | "csv") => `qshield-${kind}-${id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60)}.${ext}`;

/** RFC 4180 CSV with spreadsheet formula-injection protection (cells starting with = + - @ are prefixed with '). */
export function toCsv(header: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** CSV of the report's per-entity tables (alternatives, suppliers, blockers); amounts stay integer minor units. */
export function reportCsv(r: WireDecisionReport): string {
  const rows: (string | number | boolean | null)[][] = [];
  if (r.alternatives.status === "included") {
    for (const c of r.alternatives.data.candidates) rows.push(["alternative", c.labels.join(" + "), c.feasibility, c.completion_week, c.completion_date, c.total_cost_minor, r.alternatives.data.constraints.currency, c.rank]);
  }
  if (r.supplier_readiness.status === "included") {
    for (const s of r.supplier_readiness.data) rows.push(["supplier", s.alias, s.readiness_class, s.readiness_score, s.commitment_date, null, null, s.risk]);
  }
  if (r.blockers.status === "included") {
    for (const b of r.blockers.data.blockers) rows.push(["blocker", b.code, b.severity, null, null, null, null, b.subject ? `${b.subject.kind}:${b.subject.id}` : null]);
  }
  return toCsv(["section", "name", "status", "week_or_score", "date", "cost_minor", "currency", "detail"], rows);
}

export function actionsCsv(list: WireActionList): string {
  return toCsv(["priority", "category", "title", "reason", "related", "rule", "source_endpoint"],
    list.actions.map((a) => [a.priority, a.category, a.title, a.reason, a.related ? `${a.related.kind}:${a.related.id}` : null, a.source.rule, a.source.endpoint]));
}

/** Parses a whole number of days within [min, max]; null when invalid (nothing is sent). */
export function daysInput(input: string, min: number, max: number): number | null {
  const t = input.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/* ---------- plan editor money inputs (exact integer minor units; never floats on stored values) ---------- */

// INR inputs are in lakh: 1 lakh rupees = 1,00,000 INR = 10,000,000 paise, so 0.01 lakh = 100,000 paise.
/** Editable text for a stored amount: lakh (≤ 2 decimals) for INR, major units (≤ 2 decimals) otherwise; null if not exactly representable. */
export function minorToInput(amountMinor: number, currency: string): string | null {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  const step = currency === "INR" ? 100_000 : 1; // hundredths of the unit
  if (amountMinor % step !== 0) return null;
  const hundredths = amountMinor / step;
  const whole = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/** Parses user input (lakh for INR, major units otherwise; ≤ 2 decimals) into integer minor units; null when invalid. */
export function inputToMinor(input: string, currency: string): number | null {
  const t = input.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  const hundredths = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  const minor = hundredths * (currency === "INR" ? 100_000 : 1);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Signed variant for alternative cost deltas (e.g. "-2.5" lakh). */
export function signedInputToMinor(input: string, currency: string): number | null {
  const t = input.trim();
  const negative = t.startsWith("-");
  const v = inputToMinor(negative ? t.slice(1) : t, currency);
  return v === null ? null : negative ? -v : v;
}
export function signedMinorToInput(amountMinor: number, currency: string): string | null {
  const v = minorToInput(Math.abs(amountMinor), currency);
  return v === null ? null : amountMinor < 0 ? `-${v}` : v;
}
export const moneyUnitLabel = (currency: string) => currency === "INR" ? "INR lakh" : currency;
