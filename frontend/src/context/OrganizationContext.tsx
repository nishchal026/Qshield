import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { getApiAdapter } from "../api/adapters";
import { LiveOperationError } from "../api/liveApi";
import type { LiveErrorKind } from "../api/liveMapping";
import type { Organization, OrganizationSnapshot, Supplier } from "../types/domain";

interface OrganizationContextValue {
  snapshot: OrganizationSnapshot | null;
  loading: boolean;
  error: string | null;
  /** Live mode: why loading failed (e.g. "unauthenticated" lets a page offer in-memory key entry). */
  errorKind: LiveErrorKind | null;
  mode: "mock" | "real";
  /** Re-reads the snapshot from the adapter (live: from the backend). */
  reload: () => Promise<void>;
  /** Saves profile and migration constraints; state changes only after the adapter confirms success. */
  saveOrganization: (organization: Organization) => Promise<void>;
  updateSupplier: (supplier: Supplier) => Promise<void>;
  addSupplier: (supplier: Supplier) => Promise<void>;
  /** Demo mode only: whole-snapshot edits of the fictional dataset. Live mode refuses bulk replacement. */
  updateSnapshot: (updater: (snapshot: OrganizationSnapshot) => OrganizationSnapshot) => Promise<void>;
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<OrganizationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<LiveErrorKind | null>(null);
  const [adapter] = useState(getApiAdapter);

  const load = useCallback(async (isActive: () => boolean = () => true) => {
    setLoading(true);
    try {
      const result = await adapter.getOrganizationSnapshot();
      if (!isActive()) return;
      setSnapshot(result.data);
      setError(null);
      setErrorKind(null);
    } catch (cause) {
      if (!isActive()) return;
      // Live failures never fall back to demo data: the snapshot is cleared and the error is shown.
      setSnapshot(null);
      setError(cause instanceof Error ? cause.message : "Unable to load organization data");
      setErrorKind(cause instanceof LiveOperationError ? cause.kind : null);
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [adapter]);

  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => { active = false; };
  }, [load]);

  const reload = useCallback(() => load(), [load]);

  async function persist(next: OrganizationSnapshot) {
    if (adapter.mode === "real") {
      throw new Error("Live mode does not replace the whole organization snapshot; edit individual records instead.");
    }
    if (adapter.saveOrganizationSnapshot) await adapter.saveOrganizationSnapshot(next);
    setSnapshot(next);
  }

  async function updateSnapshot(updater: (current: OrganizationSnapshot) => OrganizationSnapshot) {
    if (!snapshot) return;
    await persist(updater(snapshot));
  }

  async function saveOrganization(organization: Organization) {
    const result = await adapter.saveOrganizationOnboarding(organization, { expectedRevision: snapshot?.live?.revision ?? null });
    // Live: the PATCH response is the persisted document and its new revision.
    setSnapshot((current) => current ? {
      ...current,
      organization: result.data,
      ...(current.live ? { live: { ...current.live, organizationProvisioned: true, revision: result.revision } } : {}),
    } : current);
  }

  async function updateSupplier(supplier: Supplier) {
    if (adapter.mode === "real") {
      if (!adapter.updateSupplier) throw new Error("Supplier updates are unavailable.");
      const saved = (await adapter.updateSupplier(supplier)).data;
      setSnapshot((current) => current ? { ...current, suppliers: current.suppliers.map((item) => item.id === saved.id ? saved : item) } : current);
      return;
    }
    await updateSnapshot((current) => ({
      ...current,
      suppliers: current.suppliers.map((item) => item.id === supplier.id ? supplier : item),
    }));
  }

  async function addSupplier(supplier: Supplier) {
    if (adapter.mode === "real") {
      if (!adapter.createSupplier) throw new Error("Supplier creation is unavailable.");
      await adapter.createSupplier(supplier);
      // Refresh in place (counts and ordering come from the backend); a failed refresh is reported to the caller.
      setSnapshot((await adapter.getOrganizationSnapshot()).data);
      return;
    }
    await updateSnapshot((current) => ({ ...current, suppliers: [...current.suppliers, supplier] }));
  }

  return (
    <OrganizationContext.Provider value={{ snapshot, loading, error, errorKind, mode: adapter.mode, reload, saveOrganization, updateSupplier, addSupplier, updateSnapshot }}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization() {
  const context = useContext(OrganizationContext);
  if (!context) throw new Error("useOrganization must be used within OrganizationProvider");
  return context;
}
