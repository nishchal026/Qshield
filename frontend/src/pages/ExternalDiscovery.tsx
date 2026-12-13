import { useMemo, useState } from "react";
import { Check, Globe2, Radar, Search, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { DiscoveryFinding, EvidenceStatus } from "../types/domain";

type Tab = "DNS" | "Certificate Transparency" | "authorized TLS";

export function ExternalDiscovery() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [tab, setTab] = useState<Tab>("DNS");
  const [running, setRunning] = useState(false);
  const [discoveryPreferenceEnabled] = useState(() => {
    try {
      const settings: unknown = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}");
      return typeof settings === "object" && settings !== null && !Array.isArray(settings)
        && "authorizedDiscovery" in settings && typeof settings.authorizedDiscovery === "boolean"
        ? settings.authorizedDiscovery
        : true;
    } catch { return false; }
  });

  const findings = useMemo(() => snapshot?.discoveryFindings ?? [], [snapshot]);
  const visible = findings.filter((finding) => finding.source === tab);

  async function setStatus(finding: DiscoveryFinding, status: DiscoveryFinding["status"]) {
    await updateSnapshot((current) => ({
      ...current,
      discoveryFindings: (current.discoveryFindings ?? []).map((item) => item.id === finding.id ? { ...item, status } : item),
    }));
  }

  function startDiscovery() {
    if (!snapshot?.organization.authorized || !discoveryPreferenceEnabled) return;
    setRunning(true);
    window.setTimeout(() => setRunning(false), 700);
  }

  if (loading) return <div className="page"><PageHeader title="External Discovery" /><Card className="state-card skeleton-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="External Discovery" /><Card className="state-card"><h2>Unable to load discovery</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="External Discovery" /><Card className="state-card"><h2>No discovery scope</h2><p>Configure an organization domain before starting discovery.</p></Card></div>;

  return (
    <div className="page">
      <PageHeader
        title="External Discovery"
        description="Authorized external evidence for supply-chain identification"
        actions={<Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Fictional Mock Results" : "Live Integration Pending"}</Badge>}
      />
      <div className="discovery-grid">
        <Card className="scope-card">
          <div className="card-header"><div><span className="eyebrow">Assessment scope</span><h2>{snapshot.organization.domain ?? "No domain configured"}</h2></div><Globe2 size={18} /></div>
          <div className="scope-details">
            <div><span>Authorization</span><strong>{snapshot.organization.authorized ? "Approved" : "Not approved"}</strong></div>
            <div><span>Mode</span><strong>{(snapshot.organization.assessmentMode ?? "not configured").replace(/-/g, " ")}</strong></div>
          </div>
          <Button variant="primary" onClick={startDiscovery} disabled={running || !snapshot.organization.authorized || !discoveryPreferenceEnabled}>
            <Radar size={15} />{running ? "Preparing mock results..." : "Run mock discovery"}
          </Button>
          {!discoveryPreferenceEnabled && <p className="scope-note">Discovery is disabled by the saved Privacy Settings preference.</p>}
          <p className="scope-note">Browser-only mock preview. No DNS, CT or TLS network requests are performed.</p>
        </Card>
        <Card className="progress-card">
          <span className="eyebrow">Discovery progress</span>
          <div className="progress-head"><strong>{running ? "Collecting" : "Ready"}</strong><span>{running ? "45%" : "100%"}</span></div>
          <div className="progress-track"><span style={{ width: running ? "45%" : "100%" }} /></div>
          <div className="progress-steps"><span className="complete">Scope</span><span className={running ? "active" : "complete"}>Sources</span><span className={running ? "" : "complete"}>Review</span></div>
        </Card>
      </div>

      <Card className="table-card">
        <div className="tab-row" role="tablist">
          {(["DNS", "Certificate Transparency", "authorized TLS"] as Tab[]).map((item) => (
            <button key={item} className={tab === item ? "tab-active" : ""} onClick={() => setTab(item)} role="tab" aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}>{item}</button>
          ))}
        </div>
        {visible.length === 0 ? (
          <div className="table-empty"><Search size={20} /><h3>No results in this source</h3><p>Mock discovery has no findings for this tab.</p></div>
        ) : (
          <div className="responsive-table">
            <table>
              <thead><tr><th>Potential supplier / domain</th><th>Source</th><th>Timestamp</th><th>Confidence</th><th>Status</th><th>Evidence</th><th>Actions</th></tr></thead>
              <tbody>
                {visible.map((finding) => (
                  <tr key={finding.id}>
                    <td><strong>{finding.name}</strong><small>{finding.detail}</small></td>
                    <td>{finding.source}</td>
                    <td>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(finding.timestamp))}</td>
                    <td><Badge tone={finding.confidence === "high" ? "success" : finding.confidence === "low" ? "danger" : "warning"}>{finding.confidence}</Badge></td>
                    <td><Badge tone={finding.status === "confirmed" ? "success" : finding.status === "rejected" ? "danger" : "neutral"}>{finding.status}</Badge></td>
                    <td>{finding.evidenceStatus}</td>
                    <td>
                      {finding.status === "inferred" ? (
                        <div className="table-actions">
                          <button className="icon-button compact" title="Confirm" aria-label="Confirm finding" onClick={() => setStatus(finding, "confirmed")}><Check size={15} /></button>
                          <button className="icon-button compact" title="Reject" aria-label="Reject finding" onClick={() => setStatus(finding, "rejected")}><X size={15} /></button>
                        </div>
                      ) : <span className="muted">Reviewed</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="demo-disclaimer">All discovery findings are fictional mock evidence. Source and confidence do not imply verified supplier claims.</p>
    </div>
  );
}
