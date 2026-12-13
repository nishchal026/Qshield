import { useNavigate } from "react-router-dom";
import { BadgeDollarSign, Boxes, CalendarClock, CircleGauge, Lock } from "lucide-react";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { PageHeader } from "./ui/PageHeader";
import { daysBetween, formatBudget } from "../api/liveMapping";
import type { OrganizationSnapshot } from "../types/domain";
import { fetchBlockers, fetchSchedule, fetchSupplierReadiness } from "../api/liveAnalyticsApi";
import { FEASIBILITY_LABEL, READINESS_LABEL, feasibilityTone, formatMoneyShort } from "../api/liveIntelligence";
import { InlineAnalyticError, useLiveAnalytic, useLivePlans } from "./live/LiveAnalyticsKit";

const todayUtc = () => new Date().toISOString().slice(0, 10);

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

/**
 * Executive Overview for live mode. Shows persisted facts (constraints, registry, evidence) and the results of the
 * backend engines (feasibility from the plan schedule, supplier readiness, blockers). Nothing is derived in the
 * browser; an analysis that fails or lacks permission is shown as not available, never as zero risk or "ready".
 */
export function LiveExecutiveOverview({ snapshot }: { snapshot: OrganizationSnapshot }) {
  const navigate = useNavigate();
  const live = snapshot.live;
  const org = snapshot.organization;
  const count = (name: keyof NonNullable<typeof live>["collections"], fallback: number) => live?.collections[name]?.total ?? fallback;
  const deadlineDays = org.targetDeadline ? daysBetween(todayUtc(), org.targetDeadline) : null;
  const strongEvidence = snapshot.evidence.filter((item) => item.status === "verified" || item.status === "confirmed").length;
  const evidenceAllowed = live?.evidenceAccess !== "not_permitted";
  const refresh = live?.generatedAt ?? "";
  const { plans, plan, planId } = useLivePlans();
  const schedule = useLiveAnalytic(planId ? () => fetchSchedule(planId) : null, `ov-sched:${planId}:${refresh}`);
  const readiness = useLiveAnalytic(fetchSupplierReadiness, `ov-ready:${refresh}`);
  const blockers = useLiveAnalytic(plans.status !== "loading" ? () => fetchBlockers(planId || undefined) : null, `ov-blk:${plans.status}:${planId}:${refresh}`);
  const ev = schedule.status === "ready" ? schedule.data.evaluation : null;
  const readinessCounts = readiness.status === "ready"
    ? (Object.keys(READINESS_LABEL) as (keyof typeof READINESS_LABEL)[]).map((k) => [k, readiness.data.suppliers.filter((s) => s.readiness_class === k).length] as const)
    : [];

  return (
    <div className="page executive-page">
      <PageHeader
        title="Executive Overview"
        description={`${org.name} · live data from the Qshield backend`}
        actions={<><Badge tone="success">Live data</Badge><Button onClick={() => navigate("/onboarding")} variant="secondary">Edit organization</Button></>}
      />
      {live && !live.organizationProvisioned && (
        <p className="live-note">The organization profile has not been set up yet. Use Organization Setup to record the migration budget and deadline.</p>
      )}

      <div className="metric-grid">
        <Card className="metric-card">
          <div className="metric-label"><BadgeDollarSign size={16} /><span>Migration budget</span></div>
          <div className="metric-value">{org.budget ? formatBudget(org.budget) : "Not configured"}</div>
          <p>{org.budget ? `${org.budget.currency} · stored as ${org.budget.amountMinor.toLocaleString("en-US")} minor units` : "No budget constraint recorded"}</p>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><CalendarClock size={16} /><span>Migration deadline</span></div>
          <div className="metric-value">{org.targetDeadline ? formatDate(org.targetDeadline) : "Not configured"}</div>
          <p>{deadlineDays === null ? "No deadline constraint recorded" : deadlineDays >= 0 ? `${deadlineDays} calendar days from today` : `${-deadlineDays} calendar days ago`}</p>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><Boxes size={16} /><span>Registered supply chain</span></div>
          <div className="metric-value">{count("suppliers", snapshot.suppliers.length)}<small> suppliers</small></div>
          <p>{count("productVersions", snapshot.products.length)} product versions · {count("businessServices", snapshot.businessServices.length)} services · {count("cryptoAssets", snapshot.assets.length)} crypto assets · {count("dependencyEdges", snapshot.dependencies.length)} dependencies</p>
        </Card>
        <Card className="metric-card">
          <div className="metric-label"><CircleGauge size={16} /><span>Evidence records</span></div>
          <div className="metric-value">{evidenceAllowed ? count("evidence", snapshot.evidence.length) : "Not permitted"}</div>
          <p>{evidenceAllowed ? `${strongEvidence} confirmed or verified · ${live?.cbomIngestions.length ?? 0} sanitized CBOM ingestions` : "Your API key lacks evidence:read"}</p>
        </Card>
      </div>

      <div className="overview-grid">
        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Migration feasibility{plan ? ` · ${plan.name}` : ""}</span><h2>Deadline and budget</h2></div>{ev ? <Badge tone={feasibilityTone(ev.feasibility)}>{FEASIBILITY_LABEL[ev.feasibility]}</Badge> : <Badge tone="neutral">Not available</Badge>}</div>
          {plans.status === "error" && <InlineAnalyticError error={plans.error} onRetry={plans.reload} />}
          {plans.status === "ready" && !planId && <p className="muted">No migration plan is recorded, so deadline and budget feasibility cannot be calculated.</p>}
          {schedule.status === "error" && <InlineAnalyticError error={schedule.error} onRetry={schedule.reload} />}
          {ev && (<>
            <div className="service-row"><div><strong>Deadline feasibility</strong><p>{ev.completion_date ? `Projected completion ${formatDate(ev.completion_date)} (week ${ev.completion_week})` : "Completion cannot be projected: estimates are missing"}{ev.deadline ? ` · deadline ${formatDate(ev.deadline)}` : " · no deadline configured"}</p></div><Badge tone={ev.deadline_variance_days === null ? "neutral" : ev.deadline_variance_days > 0 ? "danger" : "success"}>{ev.deadline_variance_days === null ? "Not available" : ev.deadline_variance_days > 0 ? `${ev.deadline_variance_days} days late` : "On time"}</Badge></div>
            <div className="service-row"><div><strong>Budget feasibility</strong><p>Estimated {formatMoneyShort(ev.total_cost_minor, ev.currency)} · budget {formatMoneyShort(ev.budget_minor, ev.currency)}</p></div><Badge tone={ev.budget_variance_minor === null ? "neutral" : ev.budget_variance_minor > 0 ? "danger" : "success"}>{ev.budget_variance_minor === null ? "Not available" : ev.budget_variance_minor > 0 ? "Over budget" : "Within budget"}</Badge></div>
            <div className="form-footer"><Button variant="secondary" size="sm" onClick={() => navigate("/simulation")}>Impact Simulation</Button><Button variant="ghost" size="sm" onClick={() => navigate("/command-centre")}>Command Centre</Button></div>
            {schedule.status === "ready" && schedule.data.fictional && <p className="muted">This plan is marked fictional: its estimates are synthetic.</p>}
          </>)}
        </Card>

        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Business impact</span><h2>Registered services</h2></div><Badge tone="neutral">{snapshot.businessServices.length} registered</Badge></div>
          {snapshot.businessServices.length === 0 && <p className="muted">No business services are registered yet.</p>}
          {snapshot.businessServices.slice(0, 4).map((service) => (
            <div className="service-row" key={service.id}>
              <div><strong>{service.name}</strong><p>Business impact: {service.criticality} · {service.dependencyIds.length} recorded dependencies</p></div>
              <Badge tone="neutral">See Quantum Risk</Badge>
            </div>
          ))}
        </Card>
      </div>

      <div className="overview-grid">
        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Supplier readiness (live calculation)</span><h2>Quantum readiness</h2></div><Button variant="ghost" size="sm" onClick={() => navigate("/suppliers")}>Suppliers</Button></div>
          {readiness.status === "loading" && <div className="skeleton" />}
          {readiness.status === "error" && <InlineAnalyticError error={readiness.error} onRetry={readiness.reload} />}
          {readiness.status === "ready" && (readiness.data.suppliers.length === 0 ? <p className="muted">No suppliers registered.</p> : readinessCounts.map(([k, n]) => (
            <div className="service-row" key={k}><div><strong>{READINESS_LABEL[k]}</strong></div><Badge tone={k === "ready" ? "success" : k === "not_ready" ? "danger" : k === "partially_ready" ? "warning" : "neutral"}>{n}</Badge></div>
          )))}
        </Card>
        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Migration blockers (live detection)</span><h2>What stands in the way</h2></div><Button variant="ghost" size="sm" onClick={() => navigate("/blockers")}>Blockers</Button></div>
          {blockers.status === "loading" && <div className="skeleton" />}
          {blockers.status === "error" && <InlineAnalyticError error={blockers.error} onRetry={blockers.reload} />}
          {blockers.status === "ready" && (blockers.data.blockers.length === 0 ? <p className="muted">No blocker rule fired on the recorded data (not a readiness verdict).</p> : blockers.data.blockers.slice(0, 4).map((b) => (
            <div className="service-row" key={b.id}><div><strong>{b.code.replace(/_/g, " ")}</strong><p>{b.description}</p></div><Badge tone={b.severity === "critical" || b.severity === "high" ? "danger" : "warning"}>{b.severity}</Badge></div>
          )))}
        </Card>
      </div>

      <Card className="actions-card">
        <div className="card-header"><div><span className="eyebrow">Analytics status</span><h2>Backend analytics</h2></div><Lock size={16} /></div>
        <ul className="live-analytics-list">
          {(live?.availableAnalytics ?? []).map((item) => (
            <li key={item.key}><span>{item.label}</span><Badge tone="success">Available · calculated on demand</Badge></li>
          ))}
        </ul>
        <ul className="live-analytics-list">
          {(live?.unavailableAnalytics ?? []).map((item) => (
            <li key={item.key}><span>{item.label}</span><Badge tone="neutral">Planned · phase {item.plannedPhase}</Badge></li>
          ))}
        </ul>
      </Card>
      <p className="demo-disclaimer">
        Live data only{live ? ` (snapshot ${live.generatedAt})` : ""}; no demo data is mixed in. Results come from the backend engines; missing analytics are shown as not available, never as zero risk or full readiness.
      </p>
    </div>
  );
}
