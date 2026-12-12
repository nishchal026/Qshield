/**
 * Client-side CycloneDX 1.6 JSON CBOM parser (Qshield CbomAdapter).
 *
 * Runs entirely in the browser. The raw CBOM never leaves this machine: the parser validates the file, computes
 * the SHA-256 of the exact bytes, and extracts a sanitized inventory of `cryptographic-asset` components with
 * `assetType: "algorithm"`. Only that sanitized request (see CbomIngestionRequest) is ever sent, after the user
 * has reviewed it. Supported subset and limitations: docs/CBOM_INGESTION.md.
 *
 * Self-contained on purpose (no imports): it is compiled by the frontend and tested by the backend test suite.
 * It never executes, evaluates or fetches anything from the document, and never reads key-material values.
 */

export const CBOM_SUPPORTED_SPEC_VERSIONS = ["1.6"] as const;
export const CBOM_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const CBOM_MAX_ALGORITHM_COMPONENTS = 500;
export const CBOM_MAX_UNPARSED = 1000;
export const CBOM_MAX_TOTAL_COMPONENTS = 20_000;
export const CBOM_MAX_DEPTH = 8;
const ACCEPTED_MEDIA_TYPES = ["", "application/json", "application/vnd.cyclonedx+json", "text/json"];

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const OID = /^[0-2](\.\d{1,20}){1,30}$/;
const SERIAL = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PRIMITIVES = ["drbg", "mac", "block-cipher", "stream-cipher", "signature", "hash", "pke", "xof", "kdf", "key-agree",
  "kem", "ae", "combiner", "other", "unknown"] as const;
const MODES = ["cbc", "ecb", "ccm", "gcm", "cfb", "ofb", "ctr", "other", "unknown"] as const;
const CRYPTO_FUNCTIONS = ["generate", "keygen", "encrypt", "decrypt", "digest", "tag", "keyderive", "sign", "verify",
  "encapsulate", "decapsulate", "other", "unknown"] as const;
const ASSET_TYPES = ["algorithm", "certificate", "protocol", "related-crypto-material"] as const;
/** relatedCryptoMaterialProperties.type values that denote secret material. Their `value` is never read. */
const SECRET_MATERIAL = ["private-key", "secret-key", "key", "seed", "shared-secret", "password", "credential", "token"];

export type CbomPrimitive = (typeof PRIMITIVES)[number];
export type CbomMode = (typeof MODES)[number];
export type CbomCryptoFunction = (typeof CRYPTO_FUNCTIONS)[number];
export type CbomAssetType = (typeof ASSET_TYPES)[number];

export type CbomWarningCode =
  | "name_normalized" | "primitive_invalid" | "parameter_set_invalid" | "curve_invalid" | "mode_invalid"
  | "crypto_functions_invalid" | "quantum_level_invalid" | "classical_level_invalid" | "oid_invalid"
  | "serial_number_invalid" | "bom_version_invalid";

export type CbomUnparsedReason =
  | "missing_crypto_properties" | "missing_asset_type" | "unsupported_asset_type" | "key_material_not_read"
  | "invalid_algorithm_name" | "invalid_algorithm_properties" | "depth_limit";

export interface CbomAlgorithmComponent {
  source_path: string;
  bom_ref_sha256?: string;
  name: string;
  name_normalized?: boolean;
  primitive?: CbomPrimitive;
  parameter_set?: string;
  curve?: string;
  mode?: CbomMode;
  crypto_functions?: CbomCryptoFunction[];
  oid?: string;
  nist_quantum_security_level?: number;
  classical_security_level?: number;
}

export interface CbomUnparsedEntry { source_path: string; asset_type?: CbomAssetType; reason: CbomUnparsedReason }
export interface CbomParserWarning { code: CbomWarningCode; source_path?: string }

/** Exactly what is sent to POST /api/v1/suppliers/:id/cbom-ingestions (mirrors the backend contract). */
export interface CbomIngestionRequest {
  artifact: {
    sha256: string;
    byte_size: number;
    spec_version: (typeof CBOM_SUPPORTED_SPEC_VERSIONS)[number];
    serial_number?: string;
    bom_version?: number;
    file_name?: string;
    component_count: number;
  };
  components: CbomAlgorithmComponent[];
  unparsed: CbomUnparsedEntry[];
  warnings: CbomParserWarning[];
}

/**
 * Local source mapping for one cryptographic-asset component. Browser-only: it is never part of the request and
 * never sent. `local_id` (component-01, component-02, ...) is assigned in the parser's deterministic pre-order
 * traversal, so identical CBOM bytes always produce the identical mapping. It is a display label only: it is not the
 * server's component_id, record_id or asset_id, which the backend generates. Entries are matched to submitted
 * inventory through `source_path`.
 */
export interface LocalComponentView {
  local_id: string;
  source_path: string;
  /** Original bom-ref, when the component has one (only its SHA-256 is sent). */
  bom_ref?: string;
  /** True when another component in the same file declares the same bom-ref (CycloneDX requires uniqueness). */
  bom_ref_duplicate?: boolean;
  /** Original component name (first 200 characters). */
  display_name: string;
  display_name_truncated?: boolean;
  version?: string;
  /** `extracted`: an algorithm entry included in the request; `not_extracted`: reported in `unparsed` instead. */
  disposition: "extracted" | "not_extracted";
  asset_type?: CbomAssetType;
  unparsed_reason?: CbomUnparsedReason;
  /** Sanitized algorithm token and declared parameters, exactly as included in the request (extracted entries only). */
  algorithm?: string;
  primitive?: CbomPrimitive;
  parameter_set?: string;
  curve?: string;
  mode?: CbomMode;
}

/** Local label for the n-th (0-based) mapped component; width grows only when a file has 100 or more. */
export function localComponentId(index: number, total: number): string {
  return `component-${String(index + 1).padStart(Math.max(2, String(total).length), "0")}`;
}

export type CbomRejectCode =
  | "empty_file" | "file_too_large" | "unsupported_extension" | "unsupported_media_type" | "binary_content"
  | "invalid_encoding" | "xml_not_supported" | "not_json_object" | "malformed_json" | "not_cyclonedx"
  | "unsupported_spec_version" | "invalid_structure" | "too_many_components" | "too_many_crypto_components";

export type CbomParseOutcome =
  | { ok: true; request: CbomIngestionRequest; local: LocalComponentView[] }
  | { ok: false; code: CbomRejectCode; message: string };

export interface CbomFileInput {
  /** File name as provided by the browser; only a sanitized basename is ever sent. */
  name: string;
  /** Browser-reported media type (often empty for .json files). */
  type: string;
  bytes: Uint8Array;
}

const reject = (code: CbomRejectCode, message: string): CbomParseOutcome => ({ ok: false, code, message });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (o: Record<string, unknown>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T => typeof v === "string" && (values as readonly string[]).indexOf(v) >= 0;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function looksBinary(b: Uint8Array): boolean {
  const starts = (...sig: number[]) => sig.every((x, i) => b[i] === x);
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0x4d, 0x5a) || starts(0x25, 0x50, 0x44, 0x46) || starts(0x7f, 0x45, 0x4c, 0x46)
    || starts(0x1f, 0x8b) || starts(0xca, 0xfe, 0xba, 0xbe) || starts(0xcf, 0xfa, 0xed, 0xfe) || starts(0xfe, 0xed, 0xfa, 0xcf)) {
    return true;
  }
  return b.indexOf(0) >= 0;
}

/** Basename with only [A-Za-z0-9._-]; words the server's privacy guard treats as raw-CBOM markers are shortened. */
export function sanitizeFileName(name: string): string | undefined {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/cyclonedx/gi, "cdx").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 128);
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(cleaned) ? cleaned : undefined;
}

/** Parses and sanitizes a CycloneDX 1.6 JSON CBOM. Never throws for bad input; returns a typed rejection. */
export async function parseCycloneDxCbom(file: CbomFileInput): Promise<CbomParseOutcome> {
  const bytes = file.bytes;
  if (bytes.length === 0) return reject("empty_file", "The file is empty.");
  if (bytes.length > CBOM_MAX_FILE_BYTES) {
    return reject("file_too_large", `The file exceeds the ${CBOM_MAX_FILE_BYTES / (1024 * 1024)} MB limit.`);
  }
  if (!/\.json$/i.test(file.name)) return reject("unsupported_extension", "Only CycloneDX JSON files (.json, .cdx.json) are supported.");
  if (ACCEPTED_MEDIA_TYPES.indexOf(file.type.toLowerCase()) < 0) {
    return reject("unsupported_media_type", "The file type is not JSON.");
  }
  if (looksBinary(bytes)) return reject("binary_content", "The file contains binary content, not JSON text.");

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return reject("invalid_encoding", "The file is not valid UTF-8 text.");
  }
  const first = text.trimStart().charAt(0);
  if (first === "<") return reject("xml_not_supported", "CycloneDX XML is not supported; use the JSON format.");
  if (first !== "{") return reject("not_json_object", "The file is not a JSON object.");

  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return reject("malformed_json", "The file is not valid JSON.");
  }
  if (!isObject(doc)) return reject("not_json_object", "The file is not a JSON object.");
  if (doc.bomFormat !== "CycloneDX") return reject("not_cyclonedx", "The document is not a CycloneDX BOM (bomFormat must be \"CycloneDX\").");
  if (!oneOf(CBOM_SUPPORTED_SPEC_VERSIONS, doc.specVersion)) {
    const declared = typeof doc.specVersion === "string" && /^\d{1,2}\.\d{1,2}$/.test(doc.specVersion) ? ` (declared ${doc.specVersion})` : "";
    return reject("unsupported_spec_version", `Unsupported CycloneDX version${declared}; supported: ${CBOM_SUPPORTED_SPEC_VERSIONS.join(", ")}.`);
  }
  if (has(doc, "components") && !Array.isArray(doc.components)) {
    return reject("invalid_structure", "components must be an array.");
  }

  const warnings: CbomParserWarning[] = [];
  const components: CbomAlgorithmComponent[] = [];
  const unparsed: CbomUnparsedEntry[] = [];
  const local: LocalComponentView[] = [];
  const pendingRefs: { index: number; ref: string }[] = [];
  let total = 0;
  let structureError: string | undefined;

  const walk = (list: unknown[], prefix: string, depth: number): void => {
    for (let i = 0; i < list.length && structureError === undefined; i += 1) {
      const path = `${prefix}.${i}`;
      const c = list[i];
      total += 1;
      if (total > CBOM_MAX_TOTAL_COMPONENTS) return;
      if (!isObject(c) || typeof c.type !== "string" || typeof c.name !== "string" || c.name.trim() === "") {
        structureError = `${path}: a component must be an object with string "type" and non-empty "name".`;
        return;
      }
      if (c.type === "cryptographic-asset") visitCrypto(c, path, depth);
      if (has(c, "components")) {
        if (!Array.isArray(c.components)) { structureError = `${path}.components must be an array.`; return; }
        if (depth + 1 >= CBOM_MAX_DEPTH) {
          // Nested entries beyond the depth limit are counted and reported, not silently skipped.
          c.components.forEach((_n, j) => {
            total += 1;
            unparsed.push({ source_path: `${path}.components.${j}`, reason: "depth_limit" });
          });
        } else {
          walk(c.components, `${path}.components`, depth + 1);
        }
      }
    }
  };

  const visitCrypto = (c: Record<string, unknown>, path: string, _depth: number): void => {
    const rawName = String(c.name).trim();
    const ref = typeof c["bom-ref"] === "string" && c["bom-ref"] !== "" ? c["bom-ref"] : undefined;
    // Local mapping entry for every cryptographic-asset component, in traversal order. Only values present in the
    // file are recorded; a missing bom-ref or version stays absent. local_id is assigned after the walk.
    const entry: LocalComponentView = {
      local_id: "", source_path: path, disposition: "not_extracted",
      ...(ref === undefined ? {} : { bom_ref: ref }),
      display_name: rawName.slice(0, 200),
      ...(rawName.length > 200 ? { display_name_truncated: true } : {}),
      ...(typeof c.version === "string" ? { version: c.version.slice(0, 64) } : {}),
    };
    local.push(entry);
    const skip = (reason: CbomUnparsedReason, assetType?: CbomAssetType): void => {
      unparsed.push({ source_path: path, ...(assetType === undefined ? {} : { asset_type: assetType }), reason });
      entry.unparsed_reason = reason;
      if (assetType !== undefined) entry.asset_type = assetType;
    };
    const cp = c.cryptoProperties;
    if (!isObject(cp)) { skip("missing_crypto_properties"); return; }
    const assetType = cp.assetType;
    if (assetType === undefined) { skip("missing_asset_type"); return; }
    if (!oneOf(ASSET_TYPES, assetType)) { skip("unsupported_asset_type"); return; }
    if (assetType === "related-crypto-material") {
      const rcm = cp.relatedCryptoMaterialProperties;
      const secret = isObject(rcm) && typeof rcm.type === "string" && SECRET_MATERIAL.indexOf(rcm.type) >= 0;
      skip(secret ? "key_material_not_read" : "unsupported_asset_type", assetType);
      return;
    }
    if (assetType !== "algorithm") { skip("unsupported_asset_type", assetType); return; }

    const name = rawName.replace(/[\s/]+/g, "-");
    if (!TOKEN.test(name)) { skip("invalid_algorithm_name", assetType); return; }
    const ap = cp.algorithmProperties;
    if (ap !== undefined && !isObject(ap)) { skip("invalid_algorithm_properties", assetType); return; }
    const out: CbomAlgorithmComponent = { source_path: path, name };
    if (name !== rawName) { out.name_normalized = true; warnings.push({ code: "name_normalized", source_path: path }); }
    const warn = (code: CbomWarningCode) => warnings.push({ code, source_path: path });
    if (ap) {
      if (has(ap, "primitive")) { if (oneOf(PRIMITIVES, ap.primitive)) out.primitive = ap.primitive; else warn("primitive_invalid"); }
      if (has(ap, "parameterSetIdentifier")) {
        const p = typeof ap.parameterSetIdentifier === "number" && Number.isInteger(ap.parameterSetIdentifier)
          ? String(ap.parameterSetIdentifier) : ap.parameterSetIdentifier;
        if (typeof p === "string" && TOKEN.test(p.trim())) out.parameter_set = p.trim(); else warn("parameter_set_invalid");
      }
      if (has(ap, "curve")) {
        if (typeof ap.curve === "string" && TOKEN.test(ap.curve.trim())) out.curve = ap.curve.trim(); else warn("curve_invalid");
      }
      if (has(ap, "mode")) { if (oneOf(MODES, ap.mode)) out.mode = ap.mode; else warn("mode_invalid"); }
      if (has(ap, "cryptoFunctions")) {
        const fns = Array.isArray(ap.cryptoFunctions) ? ap.cryptoFunctions : [];
        const valid = fns.filter((f): f is CbomCryptoFunction => oneOf(CRYPTO_FUNCTIONS, f));
        const unique = valid.filter((f, k) => valid.indexOf(f) === k);
        if (unique.length) out.crypto_functions = unique;
        if (!Array.isArray(ap.cryptoFunctions) || valid.length !== fns.length) warn("crypto_functions_invalid");
      }
      if (has(ap, "nistQuantumSecurityLevel")) {
        const l = ap.nistQuantumSecurityLevel;
        if (typeof l === "number" && Number.isInteger(l) && l >= 0 && l <= 6) out.nist_quantum_security_level = l; else warn("quantum_level_invalid");
      }
      if (has(ap, "classicalSecurityLevel")) {
        const l = ap.classicalSecurityLevel;
        if (typeof l === "number" && Number.isInteger(l) && l >= 0 && l <= 100_000) out.classical_security_level = l; else warn("classical_level_invalid");
      }
    }
    if (has(cp, "oid")) { if (typeof cp.oid === "string" && OID.test(cp.oid)) out.oid = cp.oid; else warn("oid_invalid"); }
    if (ref !== undefined) pendingRefs.push({ index: components.length, ref });
    components.push(out);
    entry.disposition = "extracted";
    entry.asset_type = assetType;
    entry.algorithm = out.name;
    if (out.primitive !== undefined) entry.primitive = out.primitive;
    if (out.parameter_set !== undefined) entry.parameter_set = out.parameter_set;
    if (out.curve !== undefined) entry.curve = out.curve;
    if (out.mode !== undefined) entry.mode = out.mode;
  };

  if (Array.isArray(doc.components)) walk(doc.components, "components", 0);
  if (structureError !== undefined) return reject("invalid_structure", `Invalid CycloneDX structure at ${structureError}`);
  if (total > CBOM_MAX_TOTAL_COMPONENTS) {
    return reject("too_many_components", `The document has more than ${CBOM_MAX_TOTAL_COMPONENTS} components.`);
  }
  if (components.length > CBOM_MAX_ALGORITHM_COMPONENTS || unparsed.length > CBOM_MAX_UNPARSED) {
    return reject("too_many_crypto_components",
      `The document has more cryptographic entries than one ingestion supports (${CBOM_MAX_ALGORITHM_COMPONENTS} algorithms, ${CBOM_MAX_UNPARSED} other entries).`);
  }

  // Local IDs: sequential in traversal order, so unique within the file and identical for identical bytes.
  // Duplicate bom-refs are flagged, never merged: each component keeps its own local_id and source_path.
  const refCounts = new Map<string, number>();
  for (const e of local) if (e.bom_ref !== undefined) refCounts.set(e.bom_ref, (refCounts.get(e.bom_ref) ?? 0) + 1);
  local.forEach((e, i) => {
    e.local_id = localComponentId(i, local.length);
    if (e.bom_ref !== undefined && (refCounts.get(e.bom_ref) ?? 0) > 1) e.bom_ref_duplicate = true;
  });

  for (const { index, ref } of pendingRefs) {
    const target = components[index];
    if (target) target.bom_ref_sha256 = await sha256Hex(new TextEncoder().encode(ref));
  }

  const artifact: CbomIngestionRequest["artifact"] = {
    sha256: await sha256Hex(bytes),
    byte_size: bytes.length,
    spec_version: doc.specVersion,
    component_count: total,
  };
  if (has(doc, "serialNumber")) {
    if (typeof doc.serialNumber === "string" && SERIAL.test(doc.serialNumber)) artifact.serial_number = doc.serialNumber;
    else warnings.push({ code: "serial_number_invalid" });
  }
  if (has(doc, "version")) {
    if (typeof doc.version === "number" && Number.isInteger(doc.version) && doc.version >= 1) artifact.bom_version = doc.version;
    else warnings.push({ code: "bom_version_invalid" });
  }
  const fileName = sanitizeFileName(file.name);
  if (fileName !== undefined) artifact.file_name = fileName;

  return { ok: true, request: { artifact, components, unparsed, warnings }, local };
}
