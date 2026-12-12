import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Clock3, Database, ShieldAlert } from "lucide-react";
import { getApiAdapter } from "../api/adapters";
import type { RiskAssessment } from "../api/types";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";

export function QuantumRisk() {
  const { mode } = useOrganization();
  const [assessment, setAssessment] = useState<RiskAssessment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const adapter = getApiAdapter();
    if (!adapter.assessRisk) { setLoading(false); setError("Risk assessment API is unsupported."); return; }
    adapter.assessRisk().then((result) => active && setAssessment(result.data)).catch((cause) => active && setError(cause instanceof Error ? cause.message : "Unable to load risk assessment")).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  if (loading) return <div className="page"><PageHeader title="Quantum Risk & Blast Radius" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Quantum Risk & Blast Radius" /><Card className="state-card"><h2>Risk result unavailable</h2><p>{error}</p></Card></div>;
  if (!assessment) return <div className="page"><PageHeader title="Quantum Risk & Blast Radius" /><Card className="state-card"><h2>No risk evidence</h2><p>The assessment has not returned a usable result.</p></Card></div>;

  return (
    <div className="page">
      <PageHeader title="Quantum Risk & Blast Radius" description="Quantum risk context and blast-radius integration status" actions={<Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Mock Risk API" : "Live integration pending"}</Badge>} />
      <div className="risk-summary-grid">
        <Card className="risk-summary"><span><ShieldAlert size={16} />Cryptographic exposure</span><strong>{assessment.exposure}</strong><Badge tone={assessment.exposure === "confirmed" ? "danger" : assessment.exposure === "potential" ? "warning" : "neutral"}>{assessment.exposure}</Badge></Card>
        <Card className="risk-summary"><span><AlertTriangle size={16} />Business criticality</span><strong>{assessment.businessCriticality}</strong><Badge tone={assessment.businessCriticality === "critical" ? "danger" : "warning"}>{assessment.businessCriticality}</Badge></Card>
        <Card className="risk-summary"><span><Clock3 size={16} />Information lifetime</span><strong>{assessment.informationLifetime}</strong><Badge tone="warning">HNDL {assessment.hndlRelevance}</Badge></Card>
        <Card className="risk-summary"><span><Database size={16} />Evidence</span><strong>{assessment.evidenceConfidence} confidence</strong><Badge tone={assessment.evidenceFreshness === "stale" ? "danger" : assessment.evidenceFreshness === "fresh" ? "success" : "warning"}>{assessment.evidenceFreshness}</Badge></Card>
      </div>
      <div className="risk-grid">
        <Card className="risk-card"><div className="card-header"><div><span className="eyebrow">Contributions</span><h2>Risk factor breakdown</h2></div></div>{assessment.factors.map((factor) => <div className="factor-row" key={factor.factor}><div><strong>{factor.factor}</strong><p>{factor.summary}</p></div><div><Badge tone={factor.contribution === "high" ? "danger" : factor.contribution === "medium" ? "warning" : "neutral"}>{factor.contribution}</Badge><small>{factor.evidenceStatus}</small></div></div>)}</Card>
        <Card className="risk-card"><div className="card-header"><div><span className="eyebrow">Blast radius</span><h2>Affected dependencies</h2></div></div>
          <div className="impact-section"><span>Suppliers</span>{assessment.affectedSuppliers.map((item) => <Badge key={item} tone="danger">{item}</Badge>)}</div>
          <div className="impact-section"><span>Applications</span>{assessment.affectedApplications.map((item) => <Badge key={item} tone="warning">{item}</Badge>)}</div>
          <div className="impact-section"><span>Business services</span>{assessment.affectedServices.map((item) => <Badge key={item} tone="danger">{item}</Badge>)}</div>
          <div className="known-paths"><span className="eyebrow">Known dependency paths</span>{assessment.knownPaths.map((path, index) => <div key={index}>{path.map((node, nodeIndex) => <span key={node}>{nodeIndex > 0 && <ArrowRight size={12} />}{node}</span>)}</div>)}</div>
        </Card>
      </div>
      <div className="risk-grid risk-grid--lower">
        <Card className="risk-card"><div className="card-header"><div><span className="eyebrow">Evidence gaps</span><h2>Unknown conditions</h2></div></div>{assessment.evidenceGaps.map((gap) => <div className="gap-row" key={gap}><span>Unknown</span><p>{gap}</p></div>)}</Card>
        <Card className="risk-card"><div className="card-header"><div><span className="eyebrow">Conditional impacts</span><h2>What could change</h2></div></div>{assessment.conditionalImpacts.map((impact) => <div className="gap-row" key={impact}><span>Conditional</span><p>{impact}</p></div>)}</Card>
      </div>
      <p className="demo-disclaimer">{mode === "mock" ? "Fictional mock response. Risk factors and blast-radius conclusions are displayed for demonstration only." : "Live risk and blast-radius integration is unavailable."}</p>
    </div>
  );
}
