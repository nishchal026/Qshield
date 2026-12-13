/**
 * Live (real-mode) Phase 02 analytics: wire types, shape guards and pure helpers for the quantum intelligence and
 * migration engine endpoints. Every value shown on a live analytics page comes from a backend calculation that
 * passed these guards; nothing here computes readiness, risk, schedules or costs in the browser, and there is no
 * demo fallback. Pure module (no import.meta, no fetch) so it is tested from the root Vitest suite.
 */

export type Level = "critical" | "high" | "medium" | "low" | "none" | "unknown";
export type Feasibility = "feasible" | "over_budget" | "deadline_exceeded" | "both_exceeded" | "insufficient_information" | "invalid_plan";
export interface NodeRef { kind: string; id: string }

export interface WireAssetAssessment {
  asset_id: string; supplier_id: string | null; product_version_id: string | null; component_id: string | null; algorithm: string | null;
  status: "assessed" | "insufficient_data" | "not_assessed" | "no_algorithm";
  classification: "vulnerable" | "transitional" | "post_quantum" | null; security_basis: string | null; hybrid: boolean;
  priority: string | null; risk_level: Level;
  provenance: { source: "cbom_ingestion" | "engine_on_registry_facts" | "none"; ruleset_version: string | null; ruleset_current: boolean | null; ingestion_id: string | null };
  evidence: { state: string; assurance: string | null; freshness: "fresh" | "stale" | "none"; linked: number; confidence_points: number };
  declared_quantum_risk: Level | null; explanation: string;
}
export interface WireCryptoInventory {
  mode: "real"; generated_at: string; ruleset: { id: string; version: string }; assets: WireAssetAssessment[];
  summary: Record<"total" | "assessed" | "vulnerable" | "transitional" | "post_quantum" | "hybrid" | "unknown" | "stale_evidence" | "stale_ruleset", number>;
  truncated: boolean;
}
export interface WireRecommendedAction { code: string; priority: "high" | "medium" | "low"; action: string }
export interface WireSupplierReadiness {
  supplier_id: string; alias: string; readiness_class: "ready" | "partially_ready" | "not_ready" | "insufficiently_assessed";
  stage: string; readiness_score: number | null; quantum_migration_risk: Level;
  evidence_confidence: { level: "high" | "medium" | "low" | "unknown"; score: number | null };
  assessment_coverage: number | null; counts: WireCryptoInventory["summary"] & { assets: number };
  contributing_assets: { asset_id: string; classification: string | null; hybrid: boolean; weight: number; points: number | null; reason: string }[];
  commitment: { id: string; target_stage: string; committed_date: string; evidence_state: string; after_deadline: boolean | null } | null;
  recommended_actions: WireRecommendedAction[]; explanation: string[];
}
export interface WireReadinessList { mode: "real"; generated_at: string; methodology_version: string; deadline: string | null; suppliers: WireSupplierReadiness[]; truncated: boolean }
export interface WireNodeRisk {
  node: NodeRef; label: string | null; intrinsic_level: Level | null; propagated_level: Level; business_impact: Level | null;
  uncertain: boolean; unknown_dependencies: number; direct_contributors: NodeRef[]; indirect_contributors: number; top_path: NodeRef[]; explanation: string;
}
export interface WireRiskReport { mode: "real"; generated_at: string; methodology_version: string; nodes: WireNodeRisk[]; cycles: NodeRef[][]; truncated: boolean; limits: { max_depth: number; max_nodes_per_kind: number; max_edges: number } }
export interface WireBlastRadius {
  mode: "real"; generated_at: string; modeled: true; statement: string; root: NodeRef; root_label: string | null; root_risk: Level;
  affected: { node: NodeRef; label: string | null; depth: number; relation: "direct" | "indirect"; via_dependency: "mandatory" | "optional" | "unknown"; path: NodeRef[] }[];
  business_services: { id: string; label: string | null; impact_level: Level; critical: boolean; depth: number; via_dependency: string }[];
  summary: { direct: number; indirect: number; business_services: number; critical_services: number };
  contributing_factors: string[]; truncated: boolean;
}
export interface WireBlocker {
  id: string; code: string; kind: string; severity: "critical" | "high" | "medium" | "low"; subject: NodeRef | null; task_id: string | null;
  evidence_state: string; description: string; recommended_action: string; related: NodeRef[];
}
export interface WireBlockerReport { mode: "real"; generated_at: string; plan_id: string | null; blockers: WireBlocker[]; summary: { total: number; critical: number; high: number; medium: number; low: number }; truncated: boolean }

export interface WirePlan { id: string; name: string; planning_start: string; currency: string; status: "draft" | "active" | "archived"; baseline_selections?: Record<string, string>; fictional?: boolean; notes?: string; revision: number }
export interface WireAlternative { id: string; plan_id: string; decision_id: string; decision_label?: string; label: string; strategy: string; supplier_id?: string; adjustments: { task_id: string; add_duration_days?: number; add_cost_minor?: number }[]; estimate_source: string; rationale?: string }
export interface WireScheduledTask {
  task_id: string; title: string; duration_days: number | null; cost_minor: number | null; depends_on: string[];
  earliest_start: number | null; earliest_finish: number | null; latest_start: number | null; latest_finish: number | null; slack_days: number | null;
  critical: boolean; start_date: string | null; finish_date: string | null; adjustments: string[];
}
export interface WireEvaluation {
  feasibility: Feasibility; currency: string; planning_start: string; budget_minor: number | null; deadline: string | null;
  total_cost_minor: number | null; total_duration_days: number | null; completion_date: string | null; completion_week: number | null;
  budget_variance_minor: number | null; deadline_variance_days: number | null; critical_path: string[]; critical_task_ids: string[];
  selections: Record<string, string>; tasks: WireScheduledTask[]; issues: { code: string; task_id: string | null; message: string }[]; explanation: string[];
}
export interface WireSchedule { mode: "real"; plan_id: string; plan_revision: number; fictional: boolean; generated_at: string; evaluation: WireEvaluation }
export interface WireCandidate {
  rank: number | null; selections: Record<string, string>; labels: string[]; feasibility: Feasibility; total_cost_minor: number | null; total_duration_days: number | null;
  completion_date: string | null; completion_week: number | null; budget_variance_minor: number | null; deadline_variance_days: number | null; critical_path: string[]; rejected_reason: string | null;
}
export interface WireOptimization {
  mode: "real"; plan_id: string; generated_at: string; objective: string; outcome: "feasible_found" | "no_feasible_plan" | "insufficient_information" | "invalid_plan";
  constraints: { budget_minor: number | null; currency: string; deadline: string | null };
  search: { decisions: number; combinations_total: number; evaluated: number; limit: number; exhaustive: boolean; statement: string };
  recommended: WireCandidate | null; candidates: WireCandidate[]; explanation: string[];
}
export interface WireSimulation {
  mode: "real"; plan_id: string; generated_at: string; persisted: false; baseline: WireEvaluation; scenario: WireEvaluation;
  comparison: { cost_delta_minor: number | null; completion_delta_days: number | null; critical_path_changed: boolean; critical_path_added: string[]; critical_path_removed: string[]; feasibility_changed: boolean };
  affected: { task_ids: string[]; supplier_ids: string[]; dependencies: NodeRef[]; business_service_ids: string[] };
  new_blockers: WireBlocker[]; recommended: WireCandidate | null; explanation: string[];
}

/* ---------- shape guards (fail closed: an unexpected shape is an error, never a partial render) ---------- */

export class LiveAnalyticsShapeError extends Error {
  constructor(what: string) { super(`The live API returned an unexpected ${what} response. Nothing is shown rather than a guess.`); this.name = "LiveAnalyticsShapeError"; }
}
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isArr = Array.isArray;
const isStr = (v: unknown): v is string => typeof v === "string";
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isIntOrNull = (v: unknown) => v === null || isInt(v);
const isDateOrNull = (v: unknown) => v === null || (isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v));
const FEASIBILITY = new Set(["feasible", "over_budget", "deadline_exceeded", "both_exceeded", "insufficient_information", "invalid_plan"]);
const LEVELS = new Set(["critical", "high", "medium", "low", "none", "unknown"]);
const isNodeRef = (v: unknown) => isRec(v) && isStr(v.kind) && isStr(v.id);
const realEnvelope = (v: unknown): v is Record<string, unknown> => isRec(v) && v.mode === "real" && isStr(v.generated_at);

const isEvaluation = (v: unknown): v is WireEvaluation => isRec(v) && FEASIBILITY.has(v.feasibility as string) && isStr(v.currency)
  && isIntOrNull(v.total_cost_minor) && isIntOrNull(v.total_duration_days) && isIntOrNull(v.budget_minor) && isDateOrNull(v.deadline)
  && isDateOrNull(v.completion_date) && isIntOrNull(v.completion_week) && isArr(v.critical_path) && isArr(v.tasks) && isArr(v.issues) && isArr(v.explanation)
  && v.tasks.every((t) => isRec(t) && isStr(t.task_id) && typeof t.critical === "boolean" && isIntOrNull(t.earliest_start) && isIntOrNull(t.earliest_finish));
const isCandidate = (v: unknown): v is WireCandidate => isRec(v) && isRec(v.selections) && isArr(v.labels) && FEASIBILITY.has(v.feasibility as string) && isIntOrNull(v.total_cost_minor);
const isBlocker = (v: unknown): v is WireBlocker => isRec(v) && isStr(v.id) && isStr(v.code) && isStr(v.severity) && isStr(v.description) && (v.subject === null || isNodeRef(v.subject));

function guard<T>(what: string, ok: (v: Record<string, unknown>) => boolean): (body: unknown) => T {
  return (body) => {
    const data = isRec(body) ? body.data : undefined;
    if (!realEnvelope(data) || !ok(data)) throw new LiveAnalyticsShapeError(what);
    return data as T;
  };
}

export const parseCryptoInventory = guard<WireCryptoInventory>("crypto inventory", (d) => isArr(d.assets) && isRec(d.summary)
  && d.assets.every((a) => isRec(a) && isStr(a.asset_id) && LEVELS.has(a.risk_level as string) && isRec(a.provenance) && isRec(a.evidence)));
export const parseReadinessList = guard<WireReadinessList>("supplier readiness", (d) => isArr(d.suppliers)
  && d.suppliers.every((s) => isRec(s) && isStr(s.supplier_id) && isStr(s.readiness_class) && (s.readiness_score === null || isInt(s.readiness_score)) && LEVELS.has(s.quantum_migration_risk as string) && isRec(s.evidence_confidence) && isArr(s.recommended_actions)));
export const parseRiskReport = guard<WireRiskReport>("risk propagation", (d) => isArr(d.nodes) && isArr(d.cycles)
  && d.nodes.every((n) => isRec(n) && isNodeRef(n.node) && LEVELS.has(n.propagated_level as string) && isArr(n.top_path) && typeof n.uncertain === "boolean"));
export const parseBlastRadius = guard<WireBlastRadius>("blast radius", (d) => d.modeled === true && isStr(d.statement) && isNodeRef(d.root) && isArr(d.affected) && isArr(d.business_services) && isRec(d.summary));
export const parseBlockerReport = guard<WireBlockerReport>("migration blockers", (d) => isArr(d.blockers) && d.blockers.every(isBlocker) && isRec(d.summary));
export const parseSchedule = guard<WireSchedule>("schedule", (d) => isStr(d.plan_id) && isInt(d.plan_revision) && isEvaluation(d.evaluation));
export const parseOptimization = guard<WireOptimization>("optimization", (d) => isStr(d.plan_id) && isStr(d.outcome) && isRec(d.search) && typeof d.search.exhaustive === "boolean"
  && (d.recommended === null || isCandidate(d.recommended)) && isArr(d.candidates) && d.candidates.every(isCandidate));
export const parseSimulation = guard<WireSimulation>("simulation", (d) => d.persisted === false && isEvaluation(d.baseline) && isEvaluation(d.scenario)
  && isRec(d.comparison) && isRec(d.affected) && isArr(d.new_blockers) && d.new_blockers.every(isBlocker) && (d.recommended === null || isCandidate(d.recommended)));

export function parsePlanList(body: unknown): WirePlan[] {
  const data = isRec(body) ? body.data : undefined;
  if (!isArr(data) || !data.every((p) => isRec(p) && isStr(p.id) && isStr(p.name) && isStr(p.planning_start) && isStr(p.currency) && isInt(p.revision))) throw new LiveAnalyticsShapeError("plan list");
  return data as unknown as WirePlan[];
}
export function parseAlternatives(body: unknown): WireAlternative[] {
  const data = isRec(body) ? body.data : undefined;
  if (!isArr(data) || !data.every((a) => isRec(a) && isStr(a.id) && isStr(a.decision_id) && isStr(a.label) && isArr(a.adjustments))) throw new LiveAnalyticsShapeError("alternatives");
  return data as unknown as WireAlternative[];
}

/* ---------- presentation helpers (formatting only; no calculation) ---------- */

/** Formats integer minor units exactly (no float rounding of the stored value); INR uses lakh/crore grouping. */
export function formatMinorUnits(amountMinor: number, currency: string): string {
  const negative = amountMinor < 0;
  const abs = BigInt(Math.abs(amountMinor));
  const major = abs / 100n;
  const minor = Number(abs % 100n);
  const grouped = currency === "INR" ? groupIndian(major.toString()) : major.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${currency} ${grouped}${minor ? `.${String(minor).padStart(2, "0")}` : ""}`;
}
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`;
}
/** "INR 28 lakh" style summary for INR amounts that are whole lakhs; otherwise the exact amount. */
export function formatMoneyShort(amountMinor: number | null, currency: string): string {
  if (amountMinor === null) return "Not available";
  const lakhMinor = 10_000_000; // 1 lakh rupees = 1,00,000 INR = 10,000,000 paise
  if (currency === "INR" && amountMinor % lakhMinor === 0 && amountMinor !== 0) return `INR ${amountMinor / lakhMinor} lakh`;
  return formatMinorUnits(amountMinor, currency);
}
/** Converts a whole-lakh user input into paise; rejects anything that is not a non-negative number with ≤ 2 decimals. */
export function lakhToMinor(input: string): number | null {
  const t = input.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 10_000_000 + Number(frac.padEnd(2, "0")) * 100_000;
}

export const FEASIBILITY_LABEL: Record<Feasibility, string> = {
  feasible: "Feasible", over_budget: "Over budget", deadline_exceeded: "Deadline exceeded", both_exceeded: "Over budget and late",
  insufficient_information: "Insufficient information", invalid_plan: "Invalid plan",
};
export const feasibilityTone = (f: Feasibility): "success" | "warning" | "danger" | "neutral" =>
  f === "feasible" ? "success" : f === "insufficient_information" ? "neutral" : f === "invalid_plan" || f === "both_exceeded" ? "danger" : "warning";
export const levelTone = (l: Level | null): "success" | "warning" | "danger" | "neutral" =>
  l === "critical" || l === "high" ? "danger" : l === "medium" ? "warning" : l === "low" || l === "none" ? "success" : "neutral";
export const READINESS_LABEL: Record<WireSupplierReadiness["readiness_class"], string> = {
  ready: "Ready", partially_ready: "Partially ready", not_ready: "Not ready", insufficiently_assessed: "Insufficiently assessed",
};

/* ---------- scenario request building (validated before sending; the backend validates again) ---------- */

export type SupplierAction = "none" | "delay" | "alternative";
export interface ScenarioForm {
  /** decision_id -> alternative id, "" = keep the plan's baseline, "base" = base estimates without any alternative. */
  selections: Record<string, string>;
  delaySupplierId: string;
  delayWeeks: string;
  budgetLakh: string;
  deadline: string;
  overrides: { taskId: string; durationDays: string; costLakh: string }[];
}
export type ScenarioBuild = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

export function buildSimulationRequest(form: ScenarioForm, currency: string): ScenarioBuild {
  const body: Record<string, unknown> = {};
  const selections: Record<string, string | null> = {};
  for (const [decision, choice] of Object.entries(form.selections)) {
    if (choice === "") continue;
    selections[decision] = choice === "base" ? null : choice;
  }
  if (Object.keys(selections).length) body.alternative_selections = selections;
  if (form.delaySupplierId && form.delayWeeks.trim() !== "") {
    if (!/^\d{1,3}$/.test(form.delayWeeks.trim()) || Number(form.delayWeeks) > 520) return { ok: false, error: "Delay must be a whole number of weeks (0–520)." };
    if (Number(form.delayWeeks) > 0) body.supplier_delays = [{ supplier_id: form.delaySupplierId, delay_days: Number(form.delayWeeks) * 7 }];
  }
  if (form.budgetLakh.trim() !== "") {
    const minor = lakhToMinor(form.budgetLakh);
    if (minor === null) return { ok: false, error: "Budget must be a non-negative amount in lakh with at most two decimals." };
    body.budget = { amount_minor: minor, currency };
  }
  if (form.deadline !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.deadline)) return { ok: false, error: "Deadline must be a date." };
    body.deadline = form.deadline;
  }
  const overrides: Record<string, unknown>[] = [];
  for (const o of form.overrides) {
    if (!o.taskId) continue;
    const entry: Record<string, unknown> = { task_id: o.taskId };
    if (o.durationDays.trim() !== "") {
      if (!/^\d{1,4}$/.test(o.durationDays.trim()) || Number(o.durationDays) > 3650) return { ok: false, error: "Task duration must be whole days (0–3650)." };
      entry.duration_days = Number(o.durationDays);
    }
    if (o.costLakh.trim() !== "") {
      const minor = lakhToMinor(o.costLakh);
      if (minor === null) return { ok: false, error: "Task cost must be a non-negative amount in lakh." };
      entry.cost_minor = minor;
    }
    if (Object.keys(entry).length > 1) overrides.push(entry);
  }
  if (new Set(overrides.map((o) => o.task_id)).size !== overrides.length) return { ok: false, error: "Each task can be overridden once." };
  if (overrides.length) body.task_overrides = overrides;
  return { ok: true, body };
}

/** Groups stored alternatives by decision, in id order (labels only; the backend evaluates them). */
export function decisionsOf(alternatives: WireAlternative[]): { decisionId: string; label: string; options: WireAlternative[] }[] {
  const by = new Map<string, WireAlternative[]>();
  for (const a of [...alternatives].sort((x, y) => x.id.localeCompare(y.id))) by.set(a.decision_id, [...(by.get(a.decision_id) ?? []), a]);
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([decisionId, options]) => ({ decisionId, label: options.find((o) => o.decision_label)?.decision_label ?? decisionId, options }));
}

/**
 * Latest-request-wins guard: each request takes a ticket; only the newest ticket may publish its response, so a slow
 * earlier response can never overwrite a newer result.
 */
export function createLatestGuard() {
  let latest = 0;
  return {
    next(): number { latest += 1; return latest; },
    isCurrent(ticket: number): boolean { return ticket === latest; },
  };
}
