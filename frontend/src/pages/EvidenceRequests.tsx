import { useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Plus, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { EvidenceRequest, EvidenceRequestStatus } from "../types/domain";

export function EvidenceRequests() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [filter, setFilter] = useState<EvidenceRequestStatus | "all">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState({ title: "", evidenceType: "CBOM summary", dueAt: "2027-01-31" });

  const requests = snapshot?.evidenceRequests ?? [];
  const visible = useMemo(() => filter === "all" ? requests : requests.filter((item) => item.status === filter), [requests, filter]);
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0];

  if (loading) return <div className="page"><PageHeader title="Evidence Requests" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Evidence Requests" /><Card className="state-card"><h2>Unable to load evidence requests</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Evidence Requests" /><Card className="state-card"><h2>No evidence requests</h2><p>Complete organization onboarding.</p></Card></div>;

  async function createRequest(event: FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) return;
    const request: EvidenceRequest = {
      id: `req-${Date.now()}`,
      supplierId: "sup-helix",
      enterpriseId: "org-foray",
      title: form.title.trim(),
      evidenceType: form.evidenceType,
      status: "pending",
      dueAt: form.dueAt,
      createdAt: "2026-12-12",
      approvedSharing: false,
      fictional: true,
    };
    await updateSnapshot((current) => ({ ...current, evidenceRequests: [...(current.evidenceRequests ?? []), request] }));
    setCreateOpen(false);
    setForm({ title: "", evidenceType: "CBOM summary", dueAt: "2027-01-31" });
  }

  async function updateRequest(request: EvidenceRequest, status: EvidenceRequestStatus, approve = false) {
    await updateSnapshot((current) => ({
      ...current,
      evidenceRequests: (current.evidenceRequests ?? []).map((item) => item.id === request.id ? {
        ...item,
        status,
        approvedSharing: approve ? true : item.approvedSharing,
        responseSummary: status === "completed" ? "Fictional supplier response received; evidence is pending independent review." : item.responseSummary,
      } : item),
    }));
  }

  const tone = (status: EvidenceRequestStatus) => status === "completed" ? "success" : status === "rejected" || status === "expired" ? "danger" : "warning";

  return (
    <div className="page evidence-page">
      <PageHeader title="Evidence Requests" description="Supplier evidence workflow and scoped sharing approval" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Demo Evidence" : "Live Integration Pending"}</Badge><Button onClick={() => setCreateOpen(true)}><Plus size={14} />Create request</Button></>} />
      <Card className="evidence-filter"><select value={filter} onChange={(event) => setFilter(event.target.value as EvidenceRequestStatus | "all")}><option value="all">All requests</option><option value="pending">Pending</option><option value="completed">Completed</option><option value="rejected">Rejected</option><option value="expired">Expired</option></select></Card>
      {visible.length === 0 ? <Card className="state-card"><h2>No evidence requests</h2><p>No requests match this status.</p></Card> : (
        <div className="evidence-layout">
          <Card className="evidence-table-card">
            <div className="responsive-table"><table><thead><tr><th>Request</th><th>Supplier</th><th>Due date</th><th>Status</th><th>Sharing</th></tr></thead><tbody>{visible.map((request) => <tr key={request.id} className="clickable-row" tabIndex={0} aria-label={`View ${request.title} details`} onClick={() => setSelectedId(request.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedId(request.id); } }}><td><strong>{request.title}</strong><small>{request.evidenceType}</small></td><td>{snapshot.suppliers.find((item) => item.id === request.supplierId)?.name ?? request.supplierId}</td><td>{request.dueAt}</td><td><Badge tone={tone(request.status)}>{request.status}</Badge></td><td><Badge tone={request.approvedSharing ? "success" : "neutral"}>{request.approvedSharing ? "Approved" : "Not approved"}</Badge></td></tr>)}</tbody></table></div>
          </Card>
          {selected && <Card className="evidence-detail"><div className="card-header"><div><span className="eyebrow">Request review</span><h2>{selected.title}</h2></div><Badge tone={tone(selected.status)}>{selected.status}</Badge></div><div className="drawer-section"><span>Supplier</span><strong>{snapshot.suppliers.find((item) => item.id === selected.supplierId)?.name ?? selected.supplierId}</strong></div><div className="drawer-section"><span>Evidence type</span><strong>{selected.evidenceType}</strong></div><div className="drawer-section"><span>Due date</span><strong>{selected.dueAt}</strong></div><div className="evidence-classification"><span>Supplier claim</span><p>Supplier-provided assertions require source and verification context.</p></div><div className="evidence-classification"><span>Observed / confirmed</span><p>Observed evidence records what was collected; confirmed evidence has controlled linkage or repeated evidence.</p></div><div className="evidence-classification"><span>Independently verified</span><p>Verification status is unknown unless a trusted independent process provides evidence.</p></div>{selected.responseSummary && <div className="approval-preview"><strong>Supplier response</strong><p>{selected.responseSummary}</p></div>}<div className="evidence-detail-actions">{selected.status === "pending" && <><Button onClick={() => updateRequest(selected, "completed", true)}><CheckCircle2 size={14} />Approve response</Button><Button variant="ghost" onClick={() => updateRequest(selected, "rejected")}>Reject</Button></>}<Button variant="secondary" onClick={() => updateRequest(selected, "expired")}>Mark expired</Button></div></Card>}
        </div>
      )}
      {createOpen && <div className="modal-backdrop" onMouseDown={() => setCreateOpen(false)}><Card className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="eyebrow">Evidence request</span><h2>Create request</h2></div><button className="icon-button" onClick={() => setCreateOpen(false)}><X size={18} /></button></div><form onSubmit={createRequest}><label className="field"><span>Request title</span><input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required /></label><label className="field"><span>Evidence type</span><select value={form.evidenceType} onChange={(event) => setForm({ ...form, evidenceType: event.target.value })}><option>CBOM summary</option><option>PQC capability statement</option><option>Firmware migration commitment</option><option>Compatibility test evidence</option></select></label><label className="field"><span>Due date</span><input type="date" value={form.dueAt} onChange={(event) => setForm({ ...form, dueAt: event.target.value })} required /></label><div className="form-footer"><Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button type="submit" variant="primary">Create mock request</Button></div></form></Card></div>}
    </div>
  );
}
