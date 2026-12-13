import { AlertTriangle, ArrowRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { fetchBlockers } from "../../api/liveAnalyticsApi";
import { ExplanationList, LiveAnalyticError, LiveAnalyticLoading, PlanPicker, humanize, useLiveAnalytic, useLivePlans } from "./LiveAnalyticsKit";

const tone = (s: string) => (s === "critical" || s === "high" ? "danger" : s === "medium" ? "warning" : "neutral") as "danger" | "warning" | "neutral";

/** Live Migration Blockers: detected by the backend from readiness, evidence, commitments and the plan. */
export function LiveBlockers() {
  const navigate = useNavigate();
  const { plans, list, planId, setPlanId } = useLivePlans();
  const plansKnown = plans.status !== "loading";
  // Plans are optional (plan:read may be missing): blockers are still computed without plan-specific checks.
  const report = useLiveAnalytic(plansKnown ? () => fetchBlockers(planId || undefined) : null, `blockers:${plansKnown}:${planId}`);

  if (report.status === "loading") return <LiveAnalyticLoading title="Migration Blockers" />;
  if (report.status === "error") return <LiveAnalyticError title="Migration Blockers" error={report.error} onRetry={report.reload} />;
  const { blockers, summary } = report.data;

  return (
    <div className="page">
      <PageHeader title="Migration Blockers" description="Conditions that prevent or put at risk a quantum-safe migration by the deadline, detected from live data" actions={<><Badge tone="success">Live detection</Badge><Button onClick={() => navigate("/simulation")}>Impact Simulation</Button></>} />
      <PlanPicker list={list} planId={planId} onChange={setPlanId} />
      {plans.status === "error" && <p className="live-note">Plan-specific checks (estimates, plan cycles, prerequisites) are not included: {plans.error}</p>}
      <div className="metric-grid">
        {(["critical", "high", "medium", "low"] as const).map((s) => <Card className="metric-card" key={s}><div className="metric-label"><AlertTriangle size={16} /><span>{s}</span></div><div className="metric-value">{summary[s]}</div></Card>)}
      </div>
      {blockers.length === 0 ? (
        <Card className="state-card"><h2>No blockers detected</h2><p>None of the documented blocker rules fired on the recorded data. Unrecorded dependencies or evidence can still block the migration; this is not a readiness verdict.</p></Card>
      ) : blockers.map((b) => (
        <Card className="live-blocker" key={b.id}>
          <div className="card-header live-card-header">
            <div><span className="eyebrow">{humanize(b.code)} · {humanize(b.kind)}</span><h2>{b.description}</h2></div>
            <Badge tone={tone(b.severity)}>{b.severity}</Badge>
          </div>
          <div className="blocker-meta-grid">
            <div><span>Subject</span><strong>{b.subject ? `${humanize(b.subject.kind)} ${b.subject.id}` : b.task_id ? `task ${b.task_id}` : "Organization"}</strong></div>
            <div><span>Evidence</span><strong>{b.evidence_state}</strong></div>
            <div><span>Related</span><strong>{b.related.length ? b.related.map((r) => r.id).join(", ") : "—"}</strong></div>
          </div>
          <ExplanationList lines={[`Recommended: ${b.recommended_action}`]} />
          {b.subject && b.subject.kind === "supplier" && <Button variant="ghost" size="sm" onClick={() => navigate(`/risk?kind=supplier&id=${encodeURIComponent(b.subject!.id)}`)}>Blast radius <ArrowRight size={12} /></Button>}
        </Card>
      ))}
      <p className="demo-disclaimer">Live detection (generated {report.data.generated_at}{report.data.plan_id ? `, plan ${report.data.plan_id}` : ", no plan selected"}). Blocker ids are stable for the same data.</p>
    </div>
  );
}
