/**
 * Live (real-mode) organization and registry calls. Authentication goes through the shared live client: the local
 * dev auth proxy (key held by the Vite dev server) or a key held in memory for this tab only. There is no demo
 * fallback anywhere in this module, and there is deliberately no bulk "replace the whole snapshot" operation:
 * every write is one individually validated resource update.
 */
import type { Organization, OrganizationSnapshot, Supplier } from "../types/domain";
import { LiveApiError, liveRequest } from "./liveClient";
import { parseOrganizationBody, parseSnapshotBody, parseSupplierBody, LiveDataError } from "./liveContracts";
import {
  liveErrorText, mapLiveSnapshot, mapOrganization, mapSupplier, toOrganizationPatch, toSupplierCreate, toSupplierPatch,
  type LiveErrorKind,
} from "./liveMapping";

/** Error with a fixed user message and a kind the UI can branch on (e.g. offer key entry on "unauthenticated"). */
export class LiveOperationError extends Error {
  constructor(readonly kind: LiveErrorKind, message: string, readonly status: number) {
    super(message);
    this.name = "LiveOperationError";
  }
}

async function call(path: string, init?: RequestInit): Promise<unknown> {
  try {
    return await liveRequest(path, init);
  } catch (cause) {
    if (cause instanceof LiveApiError) {
      const { kind, message } = liveErrorText(cause.status, cause.code);
      throw new LiveOperationError(kind, message, cause.status);
    }
    const { kind, message } = liveErrorText(0, undefined);
    throw new LiveOperationError(kind, message, 0);
  }
}

const json = (method: "POST" | "PATCH", body: unknown): RequestInit =>
  ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function shapeChecked<T>(parse: () => T): T {
  try {
    return parse();
  } catch (cause) {
    if (cause instanceof LiveDataError) throw new LiveOperationError("unexpected_shape", cause.message, 200);
    throw cause;
  }
}

export async function fetchLiveSnapshot(): Promise<OrganizationSnapshot> {
  const body = await call("/api/v1/organization/snapshot");
  return shapeChecked(() => mapLiveSnapshot(parseSnapshotBody(body)));
}

export interface SavedOrganization { organization: Organization; revision: number }

export async function saveLiveOrganization(organization: Organization, expectedRevision: number | null): Promise<SavedOrganization> {
  const body = await call("/api/v1/organization", json("PATCH", toOrganizationPatch(organization, expectedRevision)));
  return shapeChecked(() => {
    const view = parseOrganizationBody(body);
    return { organization: mapOrganization(view.data, view.data.id), revision: view.meta.revision };
  });
}

export async function updateLiveSupplier(supplier: Supplier): Promise<Supplier> {
  const body = await call(`/api/v1/suppliers/${encodeURIComponent(supplier.id)}`, json("PATCH", toSupplierPatch(supplier)));
  return shapeChecked(() => mapSupplier(parseSupplierBody(body)));
}

export async function createLiveSupplier(supplier: Supplier): Promise<Supplier> {
  const body = await call("/api/v1/suppliers", json("POST", toSupplierCreate(supplier)));
  return shapeChecked(() => mapSupplier(parseSupplierBody(body)));
}
