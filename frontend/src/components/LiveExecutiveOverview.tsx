import { useNavigate } from "react-router-dom";
import { BadgeDollarSign, Boxes, CalendarClock, CircleGauge, Lock } from "lucide-react";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { PageHeader } from "./ui/PageHeader";
import { daysBetween, formatBudget } from "../api/liveMapping";
import type { OrganizationSnapshot } from "../types/domain";

const todayUtc = () => new Date().toISOString().slice(0, 10);

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

/**
 * Executive Overview for live mode. Shows only persisted facts (constraints, registry, evidence) and lists every
 * analytic the backend does not compute yet as unavailable: no feasibility verdict, projected cost or readiness
 * figure is derived in the browser.
 */
export function LiveExecutiveOverview({ snapshot }: { snapshot: OrganizationSnapshot }) {
  const navigate = useNavigate();
  const live = snapshot.live;
  const org = snapshot.organization;
  const count = (name: keyof NonNullable<typeof live>["collections"], fallback: number) => live?.collections[name]?.total ?? fallback;
  const deadlineDays = org.targetDeadline ? daysBetween(todayUtc(), org.targetDeadline) : null;
  const strongEvidence = snapshot.evidence.filter((item) => item.status === "verified" || item.status === "confirmed").length;
  const evidenceAllowed = live?.evidenceAccess !== "not_permitted";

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
          <div className="card-header"><div><span className="eyebrow">Migration feasibility</span><h2>Deadline and budget</h2></div><Badge tone="neutral">Not available</Badge></div>
          <div className="service-row"><div><strong>Deadline feasibility</strong><p>Needs critical-path analysis (roadmap phase 05)</p></div><Badge tone="neutral">Not computed</Badge></div>
          <div className="service-row"><div><strong>Budget feasibility</strong><p>Needs migration cost estimation and optimization (roadmap phase 05)</p></div><Badge tone="neutral">Not computed</Badge></div>
        </Card>

        <Card className="overview-card">
          <div className="card-header"><div><span className="eyebrow">Business impact</span><h2>Registered services</h2></div><Badge tone="neutral">{snapshot.businessServices.length} registered</Badge></div>
          {snapshot.businessServices.length === 0 && <p className="muted">No business services are registered yet.</p>}
          {snapshot.businessServices.slice(0, 4).map((service) => (
            <div className="service-row" key={service.id}>
              <div><strong>{service.name}</strong><p>Business impact: {service.criticality} · {service.dependencyIds.length} recorded dependencies</p></div>
              <Badge tone="neutral">Risk not assessed</Badge>
            </div>
          ))}
        </Card>
      </div>

      <Card className="actions-card">
        <div className="card-header"><div><span className="eyebrow">Not yet available</span><h2>Analytics the backend does not compute yet</h2></div><Lock size={16} /></div>
        <ul className="live-analytics-list">
          {(live?.unavailableAnalytics ?? []).map((item) => (
            <li key={item.key}><span>{item.label}</span><Badge tone="neutral">Planned · phase {item.plannedPhase}</Badge></li>
          ))}
        </ul>
      </Card>
      <p className="demo-disclaimer">
        Live data only{live ? ` (snapshot ${live.generatedAt})` : ""}; no demo data is mixed in. Missing analytics are shown as not available, never as zero risk or full readiness.
      </p>
    </div>
  );
}
