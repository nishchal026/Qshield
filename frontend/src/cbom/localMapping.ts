/**
 * Optional on-device persistence of the local CBOM source mapping (Member 3).
 *
 * What is stored, and where: browser localStorage, one entry per CBOM file under
 * `qshield:cbom-mapping:<file SHA-256>`. Each entry holds the file's SHA-256, its sanitized file name, the time it was
 * saved and the LocalComponentView list (local ID, source path, original name, bom-ref, sanitized algorithm token and
 * declared parameters, disposition). It never holds the raw CBOM bytes, key material, certificate contents or API
 * keys: the parser never reads those. Nothing here is sent to the backend.
 *
 * Saving is an explicit user action on the CBOM page. Entries are cleared from that page or by "Reset demo data" in
 * Privacy Settings. Storage failures (disabled storage, quota) are reported, never thrown.
 */
import type { CbomAssetType, CbomMode, CbomPrimitive, CbomUnparsedReason, LocalComponentView } from "./cyclonedx.js";

/** Minimal Storage surface, so tests can pass an in-memory implementation. */
export interface KeyValueStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LOCAL_MAPPING_PREFIX = "qshield:cbom-mapping:";
/** At most this many files are kept; the oldest saved mapping is evicted first. */
export const LOCAL_MAPPING_MAX_FILES = 20;
const FORMAT_VERSION = 1;
const SHA256 = /^[0-9a-f]{64}$/;

export interface SavedLocalMapping {
  format_version: typeof FORMAT_VERSION;
  sha256: string;
  file_name?: string;
  saved_at: string;
  entries: LocalComponentView[];
}

export type SaveResult = { ok: true; evicted: string[] } | { ok: false; reason: "invalid_digest" | "storage_unavailable" | "quota_exceeded" };

const keyOf = (sha256: string) => `${LOCAL_MAPPING_PREFIX}${sha256}`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || typeof v === "string";

/** Stored data is untrusted input: validate every field before use. */
function isEntry(v: unknown): v is LocalComponentView {
  return isObj(v) && typeof v.local_id === "string" && /^component-\d{2,}$/.test(v.local_id) && typeof v.source_path === "string"
    && typeof v.display_name === "string" && (v.disposition === "extracted" || v.disposition === "not_extracted")
    && optStr(v.bom_ref) && optStr(v.version) && optStr(v.algorithm) && optStr(v.parameter_set) && optStr(v.curve)
    && optStr(v.primitive) && optStr(v.mode) && optStr(v.asset_type) && optStr(v.unparsed_reason)
    && (v.bom_ref_duplicate === undefined || typeof v.bom_ref_duplicate === "boolean")
    && (v.display_name_truncated === undefined || typeof v.display_name_truncated === "boolean");
}

function isSaved(v: unknown, sha256: string): v is SavedLocalMapping {
  return isObj(v) && v.format_version === FORMAT_VERSION && v.sha256 === sha256 && typeof v.saved_at === "string"
    && optStr(v.file_name) && Array.isArray(v.entries) && v.entries.every(isEntry);
}

/** Copies only the known mapping fields, so nothing else can be persisted by accident. */
function pick(e: LocalComponentView): LocalComponentView {
  const out: LocalComponentView = { local_id: e.local_id, source_path: e.source_path, display_name: e.display_name, disposition: e.disposition };
  if (e.bom_ref !== undefined) out.bom_ref = e.bom_ref;
  if (e.bom_ref_duplicate) out.bom_ref_duplicate = true;
  if (e.display_name_truncated) out.display_name_truncated = true;
  if (e.version !== undefined) out.version = e.version;
  if (e.asset_type !== undefined) out.asset_type = e.asset_type as CbomAssetType;
  if (e.unparsed_reason !== undefined) out.unparsed_reason = e.unparsed_reason as CbomUnparsedReason;
  if (e.algorithm !== undefined) out.algorithm = e.algorithm;
  if (e.primitive !== undefined) out.primitive = e.primitive as CbomPrimitive;
  if (e.parameter_set !== undefined) out.parameter_set = e.parameter_set;
  if (e.curve !== undefined) out.curve = e.curve;
  if (e.mode !== undefined) out.mode = e.mode as CbomMode;
  return out;
}

/** Lists saved mappings (valid entries only), newest first. */
export function listLocalMappings(storage: KeyValueStorage | null): SavedLocalMapping[] {
  if (!storage) return [];
  const out: SavedLocalMapping[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key?.startsWith(LOCAL_MAPPING_PREFIX)) continue;
      const m = loadLocalMapping(storage, key.slice(LOCAL_MAPPING_PREFIX.length));
      if (m) out.push(m);
    }
  } catch { return []; }
  return out.sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

/** The saved mapping for exactly this file digest, or null (missing, unreadable or invalid). */
export function loadLocalMapping(storage: KeyValueStorage | null, sha256: string): SavedLocalMapping | null {
  if (!storage || !SHA256.test(sha256)) return null;
  try {
    const raw = storage.getItem(keyOf(sha256));
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    return isSaved(v, sha256) ? v : null;
  } catch { return null; }
}

/** Saves (or replaces) the mapping for one file digest. Evicts the oldest mappings beyond the file limit. */
export function saveLocalMapping(storage: KeyValueStorage | null, sha256: string, entries: readonly LocalComponentView[],
  opts: { fileName?: string; now?: Date } = {}): SaveResult {
  if (!SHA256.test(sha256)) return { ok: false, reason: "invalid_digest" };
  if (!storage) return { ok: false, reason: "storage_unavailable" };
  const doc: SavedLocalMapping = {
    format_version: FORMAT_VERSION, sha256, saved_at: (opts.now ?? new Date()).toISOString(),
    ...(opts.fileName === undefined ? {} : { file_name: opts.fileName }), entries: entries.map(pick),
  };
  try {
    storage.setItem(keyOf(sha256), JSON.stringify(doc));
  } catch (err) {
    const quota = err instanceof Error && /quota/i.test(err.name + err.message);
    return { ok: false, reason: quota ? "quota_exceeded" : "storage_unavailable" };
  }
  const evicted = listLocalMappings(storage).slice(LOCAL_MAPPING_MAX_FILES).map((m) => m.sha256);
  for (const sha of evicted) { try { storage.removeItem(keyOf(sha)); } catch { /* best effort */ } }
  return { ok: true, evicted };
}

/** Removes every saved mapping (including unreadable ones under the prefix). Returns how many keys were removed. */
export function clearLocalMappings(storage: KeyValueStorage | null): number {
  if (!storage) return 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(LOCAL_MAPPING_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    return keys.length;
  } catch { return 0; }
}

/** window.localStorage when it is usable, otherwise null (private mode, disabled storage, non-browser). */
export function browserStorage(): KeyValueStorage | null {
  try {
    const s = globalThis.localStorage;
    return s ?? null;
  } catch { return null; }
}
