/**
 * Live client for the sanitized CBOM ingestion endpoints. There is deliberately no demo/mock variant: in demo
 * mode the page parses locally and states that nothing was submitted or assessed, rather than simulating success.
 */
import { dataOf, liveRequest as call, LiveApiError } from "../api/liveClient";
import type { CbomIngestionRequest } from "./cyclonedx";
import { isIngestion, isSupplierInventory, type IngestionView, type SupplierInventoryView } from "./viewModel";

export {
  canAuthenticate, clearSessionApiKey, devAuthProxy, hasSessionApiKey, setSessionApiKey,
} from "../api/liveClient";
/** Kept for existing callers; the shared client's error type. */
export const CbomApiError = LiveApiError;

export interface SupplierOption { id: string; alias: string }

export async function listSuppliers(): Promise<SupplierOption[]> {
  const data = dataOf(await call("/api/v1/suppliers?limit=100"));
  if (!Array.isArray(data)) throw new Error("Supplier list has an invalid shape.");
  return data.flatMap((s: unknown) => typeof s === "object" && s !== null && "id" in s && typeof s.id === "string"
    && "alias" in s && typeof s.alias === "string" ? [{ id: s.id, alias: s.alias }] : []);
}

export async function submitCbomIngestion(supplierId: string, request: CbomIngestionRequest): Promise<IngestionView> {
  const data = dataOf(await call(`/api/v1/suppliers/${encodeURIComponent(supplierId)}/cbom-ingestions`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  }));
  if (!isIngestion(data) || data.supplier_id !== supplierId || data.artifact.sha256 !== request.artifact.sha256) {
    throw new Error("Ingestion response has an invalid shape.");
  }
  return data;
}

export async function getSupplierInventory(supplierId: string, ingestionId?: string): Promise<SupplierInventoryView> {
  const query = ingestionId === undefined ? "" : `?ingestion_id=${encodeURIComponent(ingestionId)}`;
  const data = dataOf(await call(`/api/v1/suppliers/${encodeURIComponent(supplierId)}/crypto-inventory${query}`));
  if (!isSupplierInventory(data) || data.supplier_id !== supplierId
    || (ingestionId !== undefined && data.ingestion?.id !== ingestionId)) throw new Error("Inventory response has an invalid shape.");
  return data;
}
