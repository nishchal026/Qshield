import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getApiAdapter } from "../api/adapters";
import type { OrganizationSnapshot, Supplier } from "../types/domain";

interface OrganizationContextValue {
  snapshot: OrganizationSnapshot | null;
  loading: boolean;
  error: string | null;
  mode: "mock" | "real";
  updateSupplier: (supplier: Supplier) => Promise<void>;
  addSupplier: (supplier: Supplier) => Promise<void>;
  updateSnapshot: (updater: (snapshot: OrganizationSnapshot) => OrganizationSnapshot) => Promise<void>;
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<OrganizationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const adapter = getApiAdapter();

  useEffect(() => {
    let active = true;
    adapter.getOrganizationSnapshot()
      .then((result) => active && setSnapshot(result.data))
      .catch((cause) => active && setError(cause instanceof Error ? cause.message : "Unable to load organization data"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  async function persist(next: OrganizationSnapshot) {
    setSnapshot(next);
    if (adapter.saveOrganizationSnapshot) await adapter.saveOrganizationSnapshot(next);
  }

  async function updateSnapshot(updater: (current: OrganizationSnapshot) => OrganizationSnapshot) {
    if (!snapshot) return;
    await persist(updater(snapshot));
  }

  async function updateSupplier(supplier: Supplier) {
    await updateSnapshot((current) => ({
      ...current,
      suppliers: current.suppliers.map((item) => item.id === supplier.id ? supplier : item),
    }));
  }

  async function addSupplier(supplier: Supplier) {
    await updateSnapshot((current) => ({ ...current, suppliers: [...current.suppliers, supplier] }));
  }

  return (
    <OrganizationContext.Provider value={{ snapshot, loading, error, mode: adapter.mode, updateSupplier, addSupplier, updateSnapshot }}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization() {
  const context = useContext(OrganizationContext);
  if (!context) throw new Error("useOrganization must be used within OrganizationProvider");
  return context;
}
