import { useMemo, useState, type FormEvent } from "react";
import { Search, UserPlus, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { LiveLoadError } from "../components/LiveState";
import { LiveSupplierReadiness } from "../components/live/LiveSupplierReadiness";
import type { EvidenceStatus, Readiness, Supplier } from "../types/domain";

const readinessTone = (value: Readiness) => value === "ready" ? "success" : value === "blocked" ? "danger" : value === "partial" ? "warning" : "neutral";
const evidenceTone = (value: EvidenceStatus) => value === "verified" || value === "confirmed" ? "success" : value === "contradictory" || value === "stale" ? "danger" : value === "unknown" ? "neutral" : "warning";

export function SupplierIntelligence() {
  const { snapshot, loading, error, mode, updateSupplier, addSupplier } = useOrganization();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"name" | "tier" | "readiness">("tier");
  const [selected, setSelected] = useState<Supplier | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [requestSent, setRequestSent] = useState("");
  const [form, setForm] = useState({ name: "", domain: "", tier: "2" as "1" | "2" | "3" });
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [edit, setEdit] = useState({ name: "", tier: "" });
  const live = mode === "real";

  const suppliers = snapshot?.suppliers ?? [];
  const filtered = useMemo(() => {
    const items = suppliers.filter((supplier) => `${supplier.name} ${supplier.domain ?? ""}`.toLowerCase().includes(query.toLowerCase()));
    return [...items].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "tier") return (a.tier ?? Number.MAX_SAFE_INTEGER) - (b.tier ?? Number.MAX_SAFE_INTEGER);
      const order: Record<Readiness, number> = { blocked: 0, unknown: 1, partial: 2, ready: 3 };
      return order[a.readiness] - order[b.readiness];
    });
  }, [suppliers, query, sort]);

  async function setStatus(supplier: Supplier, status: "active" | "pilot" | "review") {
    const next = { ...supplier, relationshipStatus: status };
    await updateSupplier(next);
    setSelected(next);
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    setSaveError("");
    try {
      await addSupplier({
        id: live ? `sup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` : `sup-manual-${Date.now()}`,
        name: form.name.trim(),
        domain: live ? undefined : form.domain.trim() || undefined,
        tier: Number(form.tier),
        fictional: !live,
        readiness: "unknown",
        relationshipStatus: live ? "unknown" : "review",
        evidenceStatus: "unknown",
      });
      setForm({ name: "", domain: "", tier: "2" });
      setAddOpen(false);
    } catch (cause) {
      // Keep the dialog and its values; nothing is shown as saved.
      setSaveError(cause instanceof Error ? cause.message : "The supplier could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function select(supplier: Supplier | null) {
    setSelected(supplier);
    setSaveError("");
    if (supplier) setEdit({ name: supplier.name, tier: supplier.tier === null ? "" : String(supplier.tier) });
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !edit.name.trim()) return;
    const tier = edit.tier === "" ? null : Number(edit.tier);
    if (tier !== null && (!Number.isInteger(tier) || tier < 1 || tier > 20)) { setSaveError("Tier must be a whole number from 1 to 20, or empty for unknown."); return; }
    setSaving(true);
    setSaveError("");
    try {
      const next = { ...selected, name: edit.name.trim(), tier };
      await updateSupplier(next);
      setSelected(next);
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "The supplier could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="page"><PageHeader title="Supplier Intelligence" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <LiveLoadError title="Supplier Intelligence" error={error} />;
  if (!snapshot) return null;

  return (
    <div className="page">
      <PageHeader
        title="Supplier Intelligence"
        description={live ? "Registered suppliers and their quantum readiness, calculated by the backend from live data" : "Supplier readiness, evidence confidence and Passport status"}
        actions={<><Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Fictional Suppliers" : "Live registry"}</Badge><Button onClick={() => { setSaveError(""); setAddOpen(true); }}><UserPlus size={15} />Add supplier</Button></>}
      />
      {live && <p className="live-note">Live data. Readiness, risk, evidence confidence and coverage below are calculated by the backend engine; the registry table further down shows the stored records. Unknown is not the same as ready.{snapshot.live?.collections.suppliers?.truncated ? ` Showing the first ${snapshot.live.maxItemsPerCollection} suppliers.` : ""}</p>}
      {live && <LiveSupplierReadiness refreshKey={snapshot.live?.generatedAt ?? ""} />}
      <Card className="table-card">
        <div className="table-toolbar">
          <label className="table-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search suppliers..." /></label>
          <select value={sort} onChange={(event) => setSort(event.target.value as "name" | "tier" | "readiness")}><option value="tier">Sort: Tier</option><option value="name">Sort: Name</option><option value="readiness">Sort: Readiness</option></select>
        </div>
        {suppliers.length === 0 ? (
          <div className="table-empty"><h3>No suppliers</h3><p>Add a supplier or import authorized evidence.</p></div>
        ) : filtered.length === 0 ? (
          <div className="table-empty"><h3>No matching suppliers</h3><p>Adjust the search query.</p></div>
        ) : (
          <div className="responsive-table">
            <table>
              <thead><tr><th>Supplier</th><th>Tier</th><th>Product</th><th>Business criticality</th><th>PQC status</th><th>Migration date</th><th>Evidence</th><th>Passport</th></tr></thead>
              <tbody>
                {filtered.map((supplier) => {
                  const product = snapshot.products.find((item) => item.supplierId === supplier.id);
                  const task = snapshot.migrationTasks.find((item) => item.supplierId === supplier.id);
                  const businessService = snapshot.businessServices.find((item) => item.dependencyIds.some((id) => id === product?.id));
                  const passport = snapshot.passports.find((item) => item.productId === product?.id);
                  return (
                    <tr key={supplier.id} className="clickable-row" tabIndex={0} aria-label={`View ${supplier.name} details`} onClick={() => select(supplier)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(supplier); } }}>
                      <td><strong>{supplier.name}</strong><small>{supplier.fictional ? "Fictional supplier" : supplier.id} · {supplier.domain ?? "Domain unknown"}</small></td>
                      <td>{supplier.tier === null ? "Unknown" : `Tier ${supplier.tier}`}</td>
                      <td>{product?.name ?? "Unknown"}</td>
                      <td>{businessService ? <span className="capitalize">{businessService.criticality}</span> : "Unknown"}</td>
                      <td><Badge tone={product?.pqcCapable === true ? "success" : product?.pqcCapable === false ? "danger" : "neutral"}>{product?.pqcCapable === true ? "PQC capable" : product?.pqcCapable === false ? "Not capable" : "Unknown"}</Badge></td>
                      <td>{product?.targetAvailability ?? task?.plannedEnd ?? "Unknown"}</td>
                      <td><Badge tone={evidenceTone(supplier.evidenceStatus)}>{supplier.evidenceStatus}</Badge></td>
                      <td><Badge tone={passport ? passport.signatureStatus === "valid" ? "success" : "warning" : "neutral"}>{passport ? passport.signatureStatus : "None"}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected && (
        <aside className="drawer" aria-label="Supplier details">
          <div className="drawer-header"><div><span className="eyebrow">Supplier details</span><h2>{selected.name}</h2></div><button className="icon-button" aria-label="Close supplier details" onClick={() => select(null)}><X size={18} /></button></div>
          <div className="drawer-section"><span>Tier</span><strong>{selected.tier === null ? "Unknown" : `Tier ${selected.tier}`}</strong></div>
          <div className="drawer-section"><span>Readiness</span><Badge tone={readinessTone(selected.readiness)}>{selected.readiness}</Badge></div>
          <div className="drawer-section"><span>Evidence confidence</span><Badge tone={evidenceTone(selected.evidenceStatus)}>{selected.evidenceStatus}</Badge></div>
          <div className="drawer-section"><span>Relationship</span><strong className="capitalize">{selected.relationshipStatus}</strong></div>
          {live ? (
            <form onSubmit={saveEdit}>
              <span className="eyebrow">Edit registry record</span>
              <label className="field"><span>Supplier alias</span><input value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} required maxLength={200} /></label>
              <label className="field"><span>Tier (1–20, empty = unknown)</span><input type="number" min="1" max="20" step="1" value={edit.tier} onChange={(event) => setEdit({ ...edit, tier: event.target.value })} /></label>
              {saveError && <p className="form-message form-message--error">{saveError}</p>}
              <div className="form-footer"><Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving..." : "Save supplier"}</Button></div>
            </form>
          ) : (<>
          <div className="drawer-actions">
            <Button size="sm" onClick={() => setStatus(selected, "active")}>Confirm</Button>
            <Button size="sm" variant="ghost" onClick={() => setStatus(selected, "review")}>Send to review</Button>
            <Button size="sm" variant="secondary" onClick={() => { window.location.href = `/simulation?supplier=${selected.id}`; }}>Simulate impact</Button>
          </div>
          <div className="evidence-request">
            <span className="eyebrow">Evidence request</span>
            <select defaultValue="PQC capability statement"><option>PQC capability statement</option><option>Firmware migration commitment</option><option>CBOM or inventory evidence</option></select>
            <Button variant="secondary" onClick={() => setRequestSent(`${selected.name} evidence request recorded as mock workflow.`)}>Request evidence</Button>
            {requestSent && <p className="form-message form-message--success">{requestSent}</p>}
          </div>
          </>)}
        </aside>
      )}
      {selected && <button className="drawer-backdrop" aria-label="Close supplier details" onClick={() => select(null)} />}

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setAddOpen(false)}>
          <Card className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="drawer-header"><div><span className="eyebrow">Manual supplier</span><h2>Add supplier</h2></div><button className="icon-button" aria-label="Close add supplier dialog" onClick={() => setAddOpen(false)}><X size={18} /></button></div>
            <form onSubmit={handleAdd}>
              <label className="field"><span>Supplier name</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
              {!live && <label className="field"><span>Domain</span><input value={form.domain} onChange={(event) => setForm({ ...form, domain: event.target.value })} placeholder="supplier.example" /></label>}
              <label className="field"><span>Tier</span><select value={form.tier} onChange={(event) => setForm({ ...form, tier: event.target.value as "1" | "2" | "3" })}><option value="1">Tier 1</option><option value="2">Tier 2</option><option value="3">Tier 3</option></select></label>
              {saveError && <p className="form-message form-message--error">{saveError}</p>}
              <div className="form-footer"><Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving..." : "Add supplier"}</Button></div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
