/**
 * Pure view-model helpers for the CBOM ingestion page: response shape guards, labels and table rows.
 * No React, no DOM, no network: tested by the backend test suite (tests/cbomIngestion.test.ts).
 */
import type { CbomIngestionRequest, CbomUnparsedReason, LocalComponentView } from "./cyclonedx.js";

export type ResultStatus = "assessed" | "insufficient_data" | "not_assessed";
export type Priority = "low" | "medium" | "high" | null;

export interface AssessmentResultView {
  record_id: string;
  component_id: string;
  status: ResultStatus;
  priority: Priority;
  reason: string;
  recommended_action: string | null;
}

export interface IngestionResultView {
  source_path: string;
  asset_id: string;
  declared: { name: string; primitive?: string; parameter_set?: string; curve?: string; mode?: string };
  result: AssessmentResultView;
  detail: { classification: "vulnerable" | "transitional" | "post_quantum" | null; security_basis: string;
    standard: string | null; standard_status: string | null; missing: string[]; conflicts: string[] };
}

export interface IngestionSummaryView {
  id: string;
  supplier_id: string;
  received_at: string;
  artifact: { sha256: string; byte_size: number; spec_version: string; file_name?: string; component_count: number };
  integrity: { digest_source: "client_computed"; statement: string };
  evidence_id: string;
  evidence_assurance: string;
  ruleset: { id: string; version: string; standards_status_as_of: string };
  summary: { components_in_document: number; cryptographic_entries: number; extracted: number; assessed: number;
    insufficient_data: number; not_assessed: number; unparsed: number };
}

export interface IngestionView extends IngestionSummaryView {
  results: IngestionResultView[];
  unparsed: { source_path: string; asset_type?: string; reason: CbomUnparsedReason }[];
  warnings: { code: string; origin: string; source_path?: string; message: string }[];
}

export interface SupplierInventoryView {
  supplier_id: string;
  ingestion: (IngestionSummaryView & { warning_count: number }) | null;
  results: IngestionResultView[];
  unparsed: IngestionView["unparsed"];
  statement: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isStr = (v: unknown): v is string => typeof v === "string";

function isAssessmentResult(v: unknown): v is AssessmentResultView {
  return isObject(v) && isStr(v.record_id) && isStr(v.component_id)
    && (v.status === "assessed" || v.status === "insufficient_data" || v.status === "not_assessed")
    && (v.priority === null || v.priority === "low" || v.priority === "medium" || v.priority === "high")
    && isStr(v.reason) && (v.recommended_action === null || isStr(v.recommended_action));
}

function isResult(v: unknown): v is IngestionResultView {
  return isObject(v) && isStr(v.source_path) && isStr(v.asset_id) && isObject(v.declared) && isStr(v.declared.name)
    && isAssessmentResult(v.result) && isObject(v.detail) && Array.isArray(v.detail.missing) && Array.isArray(v.detail.conflicts);
}

export function isIngestionSummary(v: unknown): v is IngestionSummaryView {
  if (!isObject(v) || !isStr(v.id) || !isStr(v.supplier_id) || !isStr(v.received_at) || !isStr(v.evidence_id)) return false;
  const a = v.artifact; const s = v.summary; const i = v.integrity; const r = v.ruleset;
  return isObject(a) && isStr(a.sha256) && /^[a-f0-9]{64}$/.test(a.sha256) && isCount(a.byte_size) && isStr(a.spec_version)
    && isObject(i) && i.digest_source === "client_computed" && isStr(i.statement)
    && isObject(r) && isStr(r.version)
    && isObject(s) && ["components_in_document", "cryptographic_entries", "extracted", "assessed", "insufficient_data",
      "not_assessed", "unparsed"].every((k) => isCount(s[k]));
}

export function isIngestion(v: unknown): v is IngestionView {
  return isIngestionSummary(v) && isObject(v) && Array.isArray(v.results) && v.results.every(isResult)
    && Array.isArray(v.unparsed) && Array.isArray(v.warnings);
}

export function isSupplierInventory(v: unknown): v is SupplierInventoryView {
  return isObject(v) && isStr(v.supplier_id) && isStr(v.statement)
    && (v.ingestion === null || isIngestionSummary(v.ingestion))
    && Array.isArray(v.results) && v.results.every(isResult) && Array.isArray(v.unparsed);
}

export const STATUS_LABEL: Record<ResultStatus, string> = {
  assessed: "Assessed",
  insufficient_data: "Insufficient data",
  not_assessed: "Not assessed",
};

export const UNPARSED_REASON_LABEL: Record<CbomUnparsedReason, string> = {
  missing_crypto_properties: "No cryptoProperties: not assessed",
  missing_asset_type: "No assetType: not assessed",
  unsupported_asset_type: "Asset type not supported in this release: not assessed",
  key_material_not_read: "Key material: never read or sent",
  invalid_algorithm_name: "Algorithm name is not a safe token: not assessed",
  invalid_algorithm_properties: "Invalid algorithmProperties: not assessed",
  depth_limit: "Nested deeper than the parser limit: not assessed",
};

export type BadgeTone = "neutral" | "success" | "warning" | "danger";

/** Tone for an assessment row. Missing data is never shown as safe (green). */
export function rowTone(r: IngestionResultView): BadgeTone {
  if (r.result.status !== "assessed") return "neutral";
  if (r.detail.classification === "vulnerable") return "danger";
  if (r.detail.classification === "transitional") return "warning";
  return r.detail.security_basis === "standardised_pqc" ? "success" : "neutral";
}

export function classificationText(r: IngestionResultView): string {
  if (r.result.status !== "assessed" || r.detail.classification === null) return "Not classified";
  if (r.detail.classification === "post_quantum" && r.detail.security_basis !== "standardised_pqc") {
    return "post_quantum (API category; not a PQC algorithm)";
  }
  return r.detail.classification;
}

export interface InventoryRow {
  key: string;
  algorithm: string;
  declared: string;
  status: string;
  statusTone: BadgeTone;
  classification: string;
  priority: string;
  explanation: string;
  action: string;
  source: string;
}

export function inventoryRows(results: readonly IngestionResultView[]): InventoryRow[] {
  return results.map((r) => ({
    key: r.asset_id,
    algorithm: r.declared.name,
    declared: [r.declared.primitive, r.declared.parameter_set && `parameter set ${r.declared.parameter_set}`,
      r.declared.curve && `curve ${r.declared.curve}`, r.declared.mode && `mode ${r.declared.mode}`]
      .filter((x): x is string => typeof x === "string" && x !== "").join(", ") || "No properties declared",
    status: STATUS_LABEL[r.result.status],
    statusTone: rowTone(r),
    classification: classificationText(r),
    priority: r.result.priority ?? "None",
    explanation: r.result.reason,
    action: r.result.recommended_action ?? "No action provided",
    source: `Supplier-declared (CBOM ${r.source_path})`,
  }));
}

/** Counts from the local parse, shown before submission. Assessment counts come only from the backend. */
export function localParseCounts(request: CbomIngestionRequest): { label: string; value: number }[] {
  return [
    { label: "Components in document", value: request.artifact.component_count },
    { label: "Algorithm entries to send", value: request.components.length },
    { label: "Cryptographic entries not assessed", value: request.unparsed.length },
    { label: "Parser warnings", value: request.warnings.length },
  ];
}

export function backendSummaryCounts(s: IngestionSummaryView["summary"]): { label: string; value: number }[] {
  return [
    { label: "Extracted", value: s.extracted },
    { label: "Assessed", value: s.assessed },
    { label: "Insufficient data", value: s.insufficient_data },
    { label: "Not assessed", value: s.not_assessed + s.unparsed },
  ];
}

const ERROR_TEXT: Record<string, string> = {
  unauthenticated: "The API key was rejected. Enter a valid key for this organisation.",
  forbidden: "This API key lacks the graph and evidence permissions needed for CBOM ingestion.",
  not_found: "The supplier was not found in this organisation.",
  duplicate_artifact: "This exact CBOM has already been ingested for this supplier under the current rules.",
  validation_failed: "The sanitized payload failed contract validation.",
  sensitive_content_rejected: "The payload was rejected by the privacy guard.",
  payload_too_large: "The sanitized payload is too large.",
  unsupported_media_type: "The request media type is unsupported.",
  internal_error: "The backend encountered an internal error.",
};

/** Fixed messages only: never echo server-provided text back into the UI. */
export function ingestionErrorText(code: string | undefined, status: number): string {
  return (code !== undefined ? ERROR_TEXT[code] : undefined) ?? `The request was rejected (${status}).`;
}

/* ---------- Local source mapping (browser-only) ---------- */

export interface LocalMappingRow {
  localId: string;
  name: string;
  nameTruncated: boolean;
  sourcePath: string;
  bomRef: string;
  bomRefDuplicate: boolean;
  algorithm: string;
  keyParameters: string;
  assessment: string;
  assessmentTone: BadgeTone;
}

/** An ingestion whose results can be matched to this parse: matched only when its file digest is the same. */
export interface MappingIngestion { sha256: string; results: readonly IngestionResultView[] }

/**
 * Rows for the local source mapping table. Values come only from the parsed file (names, bom-refs, paths) and, when
 * the shown ingestion was made from the same file bytes, from its results matched by source_path. Nothing is
 * inferred: missing values say so, and a mapping is never presented as proof of deployment.
 */
export function localMappingRows(local: readonly LocalComponentView[], fileSha256: string, ingestion: MappingIngestion | null): LocalMappingRow[] {
  const sameFile = ingestion !== null && ingestion.sha256 === fileSha256;
  const bySource = new Map((sameFile ? ingestion.results : []).map((r) => [r.source_path, r]));
  return local.map((e) => {
    const params = [e.primitive, e.parameter_set && `parameter set ${e.parameter_set}`, e.curve && `curve ${e.curve}`, e.mode && `mode ${e.mode}`]
      .filter((x): x is string => typeof x === "string" && x !== "");
    let assessment: string;
    let assessmentTone: BadgeTone = "neutral";
    if (e.disposition === "not_extracted") {
      assessment = `Not sent: ${e.unparsed_reason ? UNPARSED_REASON_LABEL[e.unparsed_reason] : "not an algorithm entry"}`;
      assessmentTone = "warning";
    } else if (ingestion === null) {
      assessment = "Not submitted";
    } else if (!sameFile) {
      assessment = "Not matched: the shown ingestion was made from a different file";
    } else {
      const r = bySource.get(e.source_path);
      if (r === undefined) { assessment = "No result for this source path"; assessmentTone = "warning"; }
      else { assessment = `${STATUS_LABEL[r.result.status]} · ${classificationText(r)}`; assessmentTone = rowTone(r); }
    }
    return {
      localId: e.local_id,
      name: e.display_name,
      nameTruncated: e.display_name_truncated === true,
      sourcePath: e.source_path,
      bomRef: e.bom_ref ?? "Not provided",
      bomRefDuplicate: e.bom_ref_duplicate === true,
      algorithm: e.algorithm ?? (e.asset_type ? `Not extracted (${e.asset_type})` : "Not extracted"),
      keyParameters: params.length ? params.join(", ") : e.disposition === "extracted" ? "None declared" : "Not read",
      assessment,
      assessmentTone,
    };
  });
}
