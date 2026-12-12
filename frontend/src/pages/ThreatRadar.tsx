import { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { ThreatEvent } from "../types/domain";

export function ThreatRadar() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [severity, setSeverity] = useState("all");
  const [scope, setScope] = useState("all");
  const [selectedId, setSelectedId] = useState("");
  const [reassessment, setReassessment] = useState("");

  const events = snapshot?.threatEvents ?? [];
  const visible = useMemo(() => events.filter((event) =>
    (severity === "all" || event.severity === severity) &&
    (scope === "all" || event.scope === scope),
  ), [events, severity, scope]);
  const selected = visible.find((event) => event.id === selectedId) ?? visible[0];

  async function triggerEvidenceUpdate() {
    if (!snapshot) return;
    let alreadyRecorded = false;
    await updateSnapshot((current) => {
      if ((current.threatEvents ?? []).some((item) => item.id === "ev-update-nimbus")) {
        alreadyRecorded = true;
        return current;
      }
      const event: ThreatEvent = {
        id: "ev-update-nimbus",
        title: "Nimbus supplier evidence update received",
        severity: "high",
        category: "evidence",
        scope: "organizational-exposure",
        confidence: "claimed",
        source: "Fictional approved supplier evidence",
        timestamp: "2026-12-12T13:00:00Z",
        supplierId: "sup-nimbus",
        productId: "prd-ledger-02",
        serviceId: "svc-settlements",
        detail: "A fictional updated Passport commitment adds evidence that must be reconciled without changing the 2030 HSM blocker.",
        recommendedAction: "Review the updated Passport and trigger simulated migration replanning.",
        fictional: true,
      };
      return {
        ...current,
        evidence: [...current.evidence, {
          id: "ev-nimbus-update",
          subjectId: "prd-ledger-02",
          subjectType: "product",
          status: "claimed",
          source: "supplier claim",
          summary: "Fictional updated supplier commitment; independent verification is pending.",
          observedAt: "2026-12-12",
          fictional: true,
        }],
        threatEvents: [event, ...current.threatEvents ?? []],
        actionTasks: [
          {
            id: "act-nimbus-replan",
            title: "Reconcile updated Nimbus Passport evidence",
            priority: "high",
            category: "Evidence reassessment",
            owner: "Migration Planning",
            dueAt: "2027-01-15",
            status: "open",
            supplierId: "sup-nimbus",
            evidenceIds: ["ev-nimbus-update"],
            link: "/simulation?supplier=sup-nimbus",
            sourceEventId: "ev-update-nimbus",
            fictional: true,
          },
          ...(current.actionTasks ?? []),
        ],
        priorityActions: [
          "Review the fictional Nimbus evidence update and reassess migration assumptions.",
          ...current.priorityActions,
        ].slice(0, 4),
      };
    });
    setReassessment(alreadyRecorded
      ? "This fictional evidence-update event was already recorded; no duplicate was created."
      : "Evidence update demo completed → Threat Radar event added → Action Centre task created → migration reassessment marked pending.");
  }

  if (loading) return <div className="page"><PageHeader title="Quantum Threat Radar" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Quantum Threat Radar" /><Card className="state-card"><h2>Unable to load threat intelligence</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Quantum Threat Radar" /><Card className="state-card"><h2>No threat feed</h2><p>Live threat intelligence is unavailable until backend integration.</p></Card></div>;

  return (
    <div className="page radar-page">
      <PageHeader title="Quantum Threat Radar" description="Demonstration intelligence feed mapped to Foray National Bank" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Mock Threat Feed" : "Live Integration Pending"}</Badge><Button onClick={triggerEvidenceUpdate}><RefreshCw size={14} />Trigger evidence update</Button></>} />
      {reassessment && <div className="apply-banner"><AlertTriangle size={16} /><span>{reassessment}</span></div>}
      <Card className="evidence-filter radar-filter">
        <select value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">All severity</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <select value={scope} onChange={(event) => setScope(event.target.value)}><option value="all">All scope</option><option value="organizational-exposure">Confirmed organizational exposure</option><option value="general-advisory">General advisory</option></select>
      </Card>
      {visible.length === 0 ? <Card className="state-card"><h2>No matching intelligence events</h2><p>Adjust severity or scope filters.</p></Card> : (
        <div className="radar-layout">
          <Card className="radar-feed">
            {visible.map((event) => {
              const tone = event.severity === "critical" ? "danger" : event.severity === "high" ? "warning" : "neutral";
              return <button className={`radar-event ${selected?.id === event.id ? "radar-event--active" : ""}`} key={event.id} onClick={() => setSelectedId(event.id)}><div><Badge tone={tone}>{event.severity}</Badge><span>{new Date(event.timestamp).toLocaleString()}</span></div><strong>{event.title}</strong><p>{event.detail}</p><small>{event.scope.replace("-", " ")}</small></button>;
            })}
          </Card>
          {selected && <Card className="radar-detail"><div className="card-header"><div><span className="eyebrow">Event details</span><h2>{selected.title}</h2></div><Badge tone={selected.severity === "critical" ? "danger" : "warning"}>{selected.severity}</Badge></div><div className="drawer-section"><span>Scope</span><strong>{selected.scope.replace("-", " ")}</strong></div><div className="drawer-section"><span>Evidence confidence</span><Badge tone={selected.confidence === "confirmed" || selected.confidence === "verified" ? "success" : selected.confidence === "unknown" ? "neutral" : "warning"}>{selected.confidence}</Badge></div><div className="drawer-section"><span>Source</span><strong>{selected.source}</strong></div><div className="drawer-section"><span>Timestamp</span><strong>{new Date(selected.timestamp).toLocaleString()}</strong></div><div className="radar-recommendation"><span className="eyebrow">Recommended action</span><p>{selected.recommendedAction}</p></div><div className="radar-links">{selected.supplierId && <Button size="sm" onClick={() => window.location.href = `/suppliers?supplier=${selected.supplierId}`}>Supplier</Button>}<Button size="sm" onClick={() => window.location.href = "/evidence"}>Evidence</Button>{selected.serviceId && <Button size="sm" onClick={() => window.location.href = "/risk"}>Blast radius</Button>}</div></Card>}
        </div>
      )}
    </div>
  );
}
