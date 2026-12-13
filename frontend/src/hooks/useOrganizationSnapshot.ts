import { useOrganization } from "../context/OrganizationContext";
import type { ApiResult } from "../api/types";
import type { OrganizationSnapshot } from "../types/domain";

export type SnapshotState =
  | { status: "loading"; data: null; error: null }
  | { status: "error"; data: null; error: string }
  | { status: "ready"; data: ApiResult<OrganizationSnapshot>; error: null };

/**
 * Snapshot state from the shared OrganizationContext (one load per app, shared by every page, so a live save is
 * reflected everywhere without a second request).
 */
export function useOrganizationSnapshot(): SnapshotState {
  const { snapshot, loading, error, mode } = useOrganization();
  if (loading) return { status: "loading", data: null, error: null };
  if (error !== null || snapshot === null) return { status: "error", data: null, error: error ?? "Unable to load organization data." };
  const receivedAt = snapshot.live?.generatedAt ?? new Date().toISOString();
  return { status: "ready", data: { data: snapshot, mode, stale: false, receivedAt }, error: null };
}
