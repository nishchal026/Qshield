/**
 * Demo-mode helpers. Pure module (no React, DOM or import.meta.env) so it is testable from the backend suite.
 * Nothing here is used in live mode.
 */
import type { AssessmentMode, Organization } from "../types/domain.js";
import { isCalendarDate, isCurrency } from "./liveMapping.js";

const ASSESSMENT_MODES: readonly AssessmentMode[] = ["inventory-only", "authorized-discovery", "full-graph"];

/**
 * Demo-mode organization from locally saved (untrusted) JSON. Only known fields with valid types are taken from it;
 * anything else keeps the fictional dataset value. A legacy `budgetUsd` (saved before contract 1.3) is converted to
 * USD cents. Never used in live mode.
 */
export function normalizeDemoOrganization(saved: unknown, base: Organization): Organization {
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return base;
  const v = saved as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" && x.trim() ? x : undefined);
  let budget = base.budget;
  const b = v.budget;
  if (b === null) budget = null;
  else if (typeof b === "object" && !Array.isArray(b) && "amountMinor" in b && "currency" in b
    && Number.isSafeInteger(b.amountMinor) && typeof b.amountMinor === "number" && b.amountMinor >= 0 && isCurrency(b.currency)) {
    budget = { amountMinor: b.amountMinor, currency: b.currency };
  } else if (typeof v.budgetUsd === "number" && Number.isFinite(v.budgetUsd) && v.budgetUsd >= 0 && Number.isSafeInteger(Math.round(v.budgetUsd * 100))) {
    budget = { amountMinor: Math.round(v.budgetUsd * 100), currency: "USD" };
  }
  const deadline = v.targetDeadline;
  return {
    id: base.id,
    name: str(v.name) ?? base.name,
    domain: v.domain === null ? null : str(v.domain) ?? base.domain,
    industry: v.industry === null ? null : str(v.industry) ?? base.industry,
    authorized: typeof v.authorized === "boolean" ? v.authorized : base.authorized,
    budget,
    targetDeadline: deadline === null ? null : typeof deadline === "string" && isCalendarDate(deadline) ? deadline : base.targetDeadline,
    assessmentMode: ASSESSMENT_MODES.find((m) => m === v.assessmentMode) ?? base.assessmentMode,
  };
}
