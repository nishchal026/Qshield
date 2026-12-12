import { useEffect, useState } from "react";
import { getApiAdapter } from "../api/adapters";
import type { ApiResult } from "../api/types";
import type { OrganizationSnapshot } from "../types/domain";

export type SnapshotState =
  | { status: "loading"; data: null; error: null }
  | { status: "error"; data: null; error: string }
  | { status: "ready"; data: ApiResult<OrganizationSnapshot>; error: null };

export function useOrganizationSnapshot() {
  const [state, setState] = useState<SnapshotState>({ status: "loading", data: null, error: null });

  useEffect(() => {
    let active = true;
    getApiAdapter().getOrganizationSnapshot()
      .then((data) => active && setState({ status: "ready", data, error: null }))
      .catch((error: unknown) => active && setState({
        status: "error",
        data: null,
        error: error instanceof Error ? error.message : "Unable to load organization data.",
      }));
    return () => { active = false; };
  }, []);

  return state;
}
