import { useMemo, useState, type FormEvent } from "react";
import { Search, UserPlus, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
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

  const suppliers = snapshot?.suppliers ?? [];
  const filtered = useMemo(() => {
    const items = suppliers.filter((supplier) => `${supplier.name} ${supplier.domain ?? ""}`.toLowerCase().includes(query.toLowerCase()));
    return [...items].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "tier") return a.tier - b.tier;
      const order: Record<Readiness, number> = { blocked: 0, unknown: 1, partial: 2, ready: 3 };
      return order[a.readiness] - order[b.readiness];
    });
  }, [suppliers, query, sort]);

  async function setStatus(supplier: Supplier, status: "active" | "pilot" | "review") {
    const next = {
      ...supplier,
      relationshipStatus: status,
      readiness: status === "active" ? "partial" as Readiness : status === "review" ? "unknown" as Readiness : supplier.readiness,
      evidenceStatus: status === "active" ? "confirmed" as EvidenceStatus : status === "review" ? "unknown" as EvidenceStatus : supplier.evidenceStatus,
    };
    await updateSupplier(next);
    setSelected(next);
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) return;
    await addSupplier({
      id: `sup-manual-${Date.now()}`,
      name: form.name.trim(),
      domain: form.domain.trim() || undefined,
      tier: Number(form.tier) as 1 | 2 | 3,
      fictional: true,
      readiness: "unknown",
      relationshipStatus: "review",
      evidenceStatus: "unknown",
    });
    setForm({ name: "", domain: "", tier: "2" });
    setAddOpen(false);
  }

  if (loading) return <div className="page"><PageHeader title="Supplier Intelligence" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Supplier Intelligence" /><Card className="state-card"><h2>Unable to load suppliers</h2><p>{error}</p></Card></div>;
  if (!snapshot) return null;

  return (
    <div className="page">
      <PageHeader
        title="Supplier Intelligence"
        description="Supplier readiness, evidence confidence and Passport status"
        actions={<><Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Fictional Suppliers" : "Live Suppliers"}</Badge><Button onClick={() => setAddOpen(true)}><UserPlus size={15} />Add supplier</Button></>}
      />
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
                    <tr key={supplier.id} className="clickable-row" onClick={() => setSelected(supplier)}>
                      <td><strong>{supplier.name}</strong><small>{supplier.fictional ? "Fictional supplier" : "Supplier"} · {supplier.domain ?? "Domain unknown"}</small></td>
                      <td>Tier {supplier.tier}</td>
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
          <div className="drawer-header"><div><span className="eyebrow">Supplier details</span><h2>{selected.name}</h2></div><button className="icon-button" onClick={() => setSelected(null)}><X size={18} /></button></div>
          <div className="drawer-section"><span>Tier</span><strong>Tier {selected.tier}</strong></div>
          <div className="drawer-section"><span>Readiness</span><Badge tone={readinessTone(selected.readiness)}>{selected.readiness}</Badge></div>
          <div className="drawer-section"><span>Evidence confidence</span><Badge tone={evidenceTone(selected.evidenceStatus)}>{selected.evidenceStatus}</Badge></div>
          <div className="drawer-section"><span>Relationship</span><strong className="capitalize">{selected.relationshipStatus}</strong></div>
          <div className="drawer-actions">
            <Button size="sm" onClick={() => setStatus(selected, "active")}>Confirm</Button>
            <Button size="sm" variant="ghost" onClick={() => setStatus(selected, "review")}>Reject</Button>
            <Button size="sm" variant="secondary" onClick={() => { window.location.href = `/simulation?supplier=${selected.id}`; }}>Simulate impact</Button>
          </div>
          <div className="evidence-request">
            <span className="eyebrow">Evidence request</span>
            <select defaultValue="PQC capability statement"><option>PQC capability statement</option><option>Firmware migration commitment</option><option>CBOM or inventory evidence</option></select>
            <Button variant="secondary" onClick={() => setRequestSent(`${selected.name} evidence request recorded as mock workflow.`)}>Request evidence</Button>
            {requestSent && <p className="form-message form-message--success">{requestSent}</p>}
          </div>
        </aside>
      )}
      {selected && <button className="drawer-backdrop" aria-label="Close supplier details" onClick={() => setSelected(null)} />}

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setAddOpen(false)}>
          <Card className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="drawer-header"><div><span className="eyebrow">Manual supplier</span><h2>Add supplier</h2></div><button className="icon-button" onClick={() => setAddOpen(false)}><X size={18} /></button></div>
            <form onSubmit={handleAdd}>
              <label className="field"><span>Supplier name</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></label>
              <label className="field"><span>Domain</span><input value={form.domain} onChange={(event) => setForm({ ...form, domain: event.target.value })} placeholder="supplier.example" /></label>
              <label className="field"><span>Tier</span><select value={form.tier} onChange={(event) => setForm({ ...form, tier: event.target.value as "1" | "2" | "3" })}><option value="1">Tier 1</option><option value="2">Tier 2</option><option value="3">Tier 3</option></select></label>
              <div className="form-footer"><Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button><Button type="submit" variant="primary">Add supplier</Button></div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
