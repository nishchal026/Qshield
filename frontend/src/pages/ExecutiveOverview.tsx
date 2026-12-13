import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, BadgeDollarSign, CalendarClock, CircleGauge, ShieldCheck } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganizationSnapshot } from "../hooks/useOrganizationSnapshot";
import { LiveExecutiveOverview } from "../components/LiveExecutiveOverview";
import { LiveLoadError } from "../components/LiveState";
import { budgetInMajorUnits } from "../api/liveMapping";

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

export function ExecutiveOverview() {
  const state = useOrganizationSnapshot();
  const navigate = useNavigate();

  if (state.status === "loading") {
    return (
      <div className="page">
        <PageHeader title="Executive Overview" description="Loading organization posture and migration readiness..." />
        <div className="metric-grid" aria-busy="true">
          {[1, 2, 3, 4].map((item) => <Card key={item} className="metric-card skeleton-card"><div className="skeleton" /></Card>)}
        </div>
      </div>
    );
  }

  if (state.status === "error") return <LiveLoadError title="Executive Overview" error={state.error} />;

  const snapshot = state.data.data;
  if (snapshot.source === "live") return <LiveExecutiveOverview snapshot={snapshot} />;
  if (snapshot.dataStatus === "unsupported") {
    return <div className="page"><PageHeader title="Executive Overview" /><Card className="state-card"><h2>Unsupported assessment</h2><p>This organization data format is not supported by the current frontend.</p></Card></div>;
  }
  if (snapshot.dataStatus === "empty" || snapshot.suppliers.length === 0) {
    return (
      <div className="page">
        <PageHeader title="Executive Overview" actions={<Button onClick={() => navigate("/onboarding")}>Start onboarding</Button>} />
        <Card className="state-card"><CircleGauge size={22} /><h2>No assessment data</h2><p>Complete organization onboarding to begin a fictional or authorized assessment.</p></Card>
      </div>
    );
  }

  const verifiedEvidence = snapshot.evidence.filter((item) => item.status === "verified" || item.status === "confirmed").length;
  const evidenceCoverage = snapshot.evidence.length ? Math.round((verifiedEvidence / snapshot.evidence.length) * 100) : null;
  const readySuppliers = snapshot.suppliers.filter((item) => item.readiness === "ready").length;
  const blockedTasks = snapshot.migrationTasks.filter((item) => item.status === "blocked");
  const impactedServices = snapshot.businessServices.filter((service) =>
    service.dependencyIds.some((id) => snapshot.migrationTasks.some((task) => task.status === "blocked" && (task.productId === id || task.supplierId && snapshot.dependencies.some((edge) => edge.sourceId === task.supplierId && edge.targetId === id)))));
  const projectedCost = snapshot.projectedCostUsd ?? null;
  // Demo heuristic compares USD only; any other currency or a missing constraint leaves feasibility unknown.
  const budgetUsd = budgetInMajorUnits(snapshot.organization.budget, "USD");
  const targetDeadline = snapshot.organization.targetDeadline;
  const budgetFeasible = projectedCost !== null && budgetUsd !== null ? projectedCost <= budgetUsd : null;
  const deadlineFeasible = snapshot.projectedCompletion && targetDeadline ? snapshot.projectedCompletion <= targetDeadline : null;

  return (
    <div className="page executive-page">
      <PageHeader
        title="Executive Overview"
        description={`${snapshot.organization.name} · Target migration ${targetDeadline ? formatDate(targetDeadline) : "not configured"} · ${(snapshot.organization.assessmentMode ?? "assessment mode not set").replace(/-/g, " ")}`}
        actions={<><Badge tone={snapshot.organization.authorized ? "success" : "warning"}>{snapshot.organization.authorized ? "Authorized" : "Authorization needed"}</Badge><Button onClick={() => navigate("/onboarding")} variant="secondary">Edit organization</Button></>}
      />

      <div className="metric-grid">
        <Card className="metric-card">
          <div className="metric-label"><ShieldCheck size={16} /><span>Supplier readiness</span></div>
          <div className="metric-value">{readySuppliers}<small> / {snapshot.suppliers.length}</small></div>
          <p>{snapshot.suppliers.filter((item) => item.readiness === "blocked").length} supplier dependency is blocked</p>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><CircleGauge size={16} /><span>Evidence coverage</span></div>
          <div className="metric-value">{evidenceCoverage === null ? "Unknown" : `${evidenceCoverage}%`}</div>
          <p>{verifiedEvidence} of {snapshot.evidence.length} records confirmed or verified</p>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><CalendarClock size={16} /><span>Projected completion</span></div>
          <div className="metric-value">{snapshot.projectedCompletion ? formatDate(snapshot.projectedCompletion) : "Unknown"}</div>
          <Badge tone={deadlineFeasible ? "success" : deadlineFeasible === false ? "danger" : "neutral"}>{deadlineFeasible ? "On deadline" : deadlineFeasible === false ? "Misses deadline" : "Unknown"}</Badge>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><BadgeDollarSign size={16} /><span>Budget feasibility</span></div>
          <div className="metric-value">{projectedCost === null ? "Unknown" : formatUsd(projectedCost)}</div>
          <Badge tone={budgetFeasible ? "success" : budgetFeasible === false ? "danger" : "neutral"}>{budgetFeasible ? "Within budget" : budgetFeasible === false ? "Over budget" : "Unknown"}</Badge>
        </Card>
      </div>

      <div className="overview-grid">
        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Migration posture</span><h2>Critical blocker</h2></div><Badge tone="danger">{blockedTasks.length} blocked</Badge></div>
          {blockedTasks.map((task) => (
            <div className="blocker-row" key={task.id}>
              <div className="blocker-icon"><AlertTriangle size={17} /></div>
              <div className="blocker-copy"><strong>{task.title}</strong><p>{task.blockerReason}</p><span>Illustrative supplier evidence · {formatDate(task.plannedEnd)}</span></div>
            </div>
          ))}
        </Card>

        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Business impact</span><h2>At-risk services</h2></div><Badge tone={impactedServices.length ? "danger" : "neutral"}>{impactedServices.length} identified</Badge></div>
          {snapshot.businessServices.slice(0, 4).map((service) => {
            const atRisk = impactedServices.some((item) => item.id === service.id);
            return (
              <div className="service-row" key={service.id}>
                <div><strong>{service.name}</strong><p>{service.owner} · {service.criticality}</p></div>
                <Badge tone={atRisk ? "danger" : "neutral"}>{atRisk ? "At risk" : "Unknown"}</Badge>
              </div>
            );
          })}
        </Card>
      </div>

      <Card className="actions-card">
        <div className="card-header"><div><span className="eyebrow">Priority actions</span><h2>Recommended next steps</h2></div></div>
        {snapshot.priorityActions.map((action, index) => (
          <div className="action-row" key={action}><span>{String(index + 1).padStart(2, "0")}</span><p>{action}</p><ArrowRight size={15} /></div>
        ))}
      </Card>
      <p className="demo-disclaimer">Fictional demonstration data. Projected values are illustrative and were not generated by a frontend risk engine.</p>
    </div>
  );
}
