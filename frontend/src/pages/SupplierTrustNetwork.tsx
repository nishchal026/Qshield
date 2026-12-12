import { useState } from "react";
import { Building2, Link2, ShieldCheck, UserPlus, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { TrustInvitation, TrustShare } from "../types/domain";

export function SupplierTrustNetwork() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [workspace, setWorkspace] = useState<"supplier" | "enterprise">("supplier");
  const [message, setMessage] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);

  if (loading) return <div className="page"><PageHeader title="Supplier Quantum Trust Network" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Supplier Quantum Trust Network" /><Card className="state-card"><h2>Unable to load trust network</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Supplier Quantum Trust Network" /><Card className="state-card"><h2>No trust network data</h2><p>Complete organization onboarding.</p></Card></div>;

  const invitations = snapshot.trustInvitations ?? [];
  const shares = snapshot.trustShares ?? [];
  const nimbus = snapshot.suppliers.find((item) => item.id === "sup-nimbus");

  async function revokeShare(share: TrustShare) {
    await updateSnapshot((current) => ({
      ...current,
      trustShares: (current.trustShares ?? []).map((item) => item.id === share.id ? { ...item, status: "revoked", revokedAt: "2026-12-12" } : item),
    }));
    setMessage(`Access revoked for ${share.enterpriseId} in the mock workspace. Backend permissions were not changed.`);
  }

  async function inviteSupplier() {
    const invitation: TrustInvitation = {
      id: `invite-new-${Date.now()}`,
      supplierId: "sup-sentinel",
      enterpriseId: "org-foray",
      status: "invited",
      sentAt: "2026-12-12",
      fictional: true,
    };
    await updateSnapshot((current) => ({ ...current, trustInvitations: [...(current.trustInvitations ?? []), invitation] }));
    setInviteOpen(false);
    setMessage("Fictional supplier invitation recorded.");
  }

  return (
    <div className="page trust-page">
      <PageHeader title="Supplier Quantum Trust Network" description="Scoped evidence sharing and supplier participation" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Demo Network" : "Live Integration Pending"}</Badge><Button onClick={() => setInviteOpen(true)}><UserPlus size={14} />Invite supplier</Button></>} />
      {message && <div className="apply-banner"><ShieldCheck size={16} /><span>{message}</span></div>}
      <div className="trust-workspace">
        <button className={workspace === "supplier" ? "workspace-active" : ""} onClick={() => setWorkspace("supplier")}><Building2 size={15} />Supplier workspace</button>
        <button className={workspace === "enterprise" ? "workspace-active" : ""} onClick={() => setWorkspace("enterprise")}><ShieldCheck size={15} />Enterprise workspace</button>
      </div>

      {workspace === "supplier" ? (
        <div className="trust-grid">
          <Card className="trust-card">
            <div className="card-header"><div><span className="eyebrow">Participation</span><h2>{nimbus?.name ?? "Fictional supplier"}</h2></div><Badge tone="success">Active</Badge></div>
            <div className="trust-stat-grid"><div><span>Enterprise customers</span><strong>2</strong></div><div><span>Active shares</span><strong>{shares.filter((item) => item.status === "active").length}</strong></div><div><span>Migration commitments</span><strong>1</strong></div></div>
            <p className="scope-note">Customer-specific isolation is a fictional mock model. Frontend restrictions do not replace backend enforcement.</p>
          </Card>
          <Card className="trust-card">
            <div className="card-header"><div><span className="eyebrow">Shared evidence</span><h2>Customer-approved shares</h2></div><Link2 size={16} /></div>
            {shares.filter((item) => item.supplierId === "sup-nimbus").map((share) => (
              <div className="share-row" key={share.id}>
                <div><strong>{share.enterpriseId === "org-foray" ? "Foray National Bank" : "Fictional Meridian Bank"}</strong><p>{share.scope} · approved {share.approvedAt}</p></div>
                <Badge tone={share.status === "active" ? "success" : "neutral"}>{share.status}</Badge>
              </div>
            ))}
          </Card>
        </div>
      ) : (
        <div className="trust-grid">
          <Card className="trust-card">
            <div className="card-header"><div><span className="eyebrow">Enterprise workspace</span><h2>Foray National Bank</h2></div><Badge tone="success">Customer isolated</Badge></div>
            {shares.filter((item) => item.enterpriseId === "org-foray").map((share) => (
              <div className="share-row" key={share.id}>
                <div><strong>{snapshot.suppliers.find((item) => item.id === share.supplierId)?.name ?? share.supplierId}</strong><p>{share.scope} · {share.approvedAt}</p></div>
                {share.status === "active" ? <Button size="sm" variant="ghost" onClick={() => revokeShare(share)}>Revoke</Button> : <Badge tone="neutral">Revoked</Badge>}
              </div>
            ))}
          </Card>
          <Card className="trust-card">
            <div className="card-header"><div><span className="eyebrow">Supplier participation</span><h2>Invitations</h2></div></div>
            {invitations.map((invite) => <div className="share-row" key={invite.id}><div><strong>{snapshot.suppliers.find((item) => item.id === invite.supplierId)?.name ?? invite.supplierId}</strong><p>Sent {invite.sentAt}</p></div><Badge tone={invite.status === "accepted" ? "success" : invite.status === "declined" ? "danger" : "warning"}>{invite.status}</Badge></div>)}
          </Card>
        </div>
      )}
      <Card className="sharing-history"><div className="card-header"><div><span className="eyebrow">Sharing history</span><h2>Permission lifecycle</h2></div></div>{shares.map((share) => <div className="history-row" key={share.id}><strong>{share.scope}</strong><span>{share.enterpriseId}</span><Badge tone={share.status === "active" ? "success" : "neutral"}>{share.status === "active" ? `Approved ${share.approvedAt}` : `Revoked ${share.revokedAt ?? "unknown"}`}</Badge></div>)}</Card>
      {inviteOpen && <div className="modal-backdrop" onMouseDown={() => setInviteOpen(false)}><Card className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="eyebrow">Supplier invitation</span><h2>Invite SentinelSecure Components</h2></div><button className="icon-button" onClick={() => setInviteOpen(false)}><X size={18} /></button></div><p className="muted">Create a fictional participation request. No backend invitation or permission is issued.</p><div className="form-footer"><Button variant="ghost" onClick={() => setInviteOpen(false)}>Cancel</Button><Button variant="primary" onClick={inviteSupplier}>Send mock invitation</Button></div></Card></div>}
    </div>
  );
}
