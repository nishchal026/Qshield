import { AlertTriangle, ArrowRight, CalendarClock, Wrench } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

export function MigrationBlockers() {
  const { snapshot, loading, error, mode } = useOrganization();
  if (loading) return <div className="page"><PageHeader title="Migration Blockers" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Migration Blockers" /><Card className="state-card"><h2>Unable to load blockers</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Migration Blockers" /><Card className="state-card"><h2>No blocker data</h2><p>Complete organization onboarding.</p></Card></div>;
  const blockers = snapshot.migrationTasks.filter((task) => task.status === "blocked");
  return (
    <div className="page">
      <PageHeader title="Migration Blockers" description="Critical dependencies that prevent the target migration deadline" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Mock blocker data" : "Live integration pending"}</Badge><Button onClick={() => { window.location.href = "/simulation?supplier=sup-helix"; }}>Impact Simulation</Button></>} />
      {blockers.length === 0 ? <Card className="state-card"><h2>No known blockers</h2><p>No migration task is marked blocked. Unknown dependencies remain possible.</p></Card> : blockers.map((task) => {
        const supplier = snapshot.suppliers.find((item) => item.id === task.supplierId);
        const product = snapshot.products.find((item) => item.id === task.productId);
        const affectedServices = snapshot.businessServices.filter((service) => service.dependencyIds.some((id) => id === task.productId || id === product?.id));
        const evidence = snapshot.evidence.filter((item) => item.subjectId === task.productId || item.subjectId === task.supplierId);
        const target = snapshot.organization.targetDeadline;
        const projectedDelay = target === null ? "No target deadline configured" : task.plannedEnd > target ? `${Math.max(1, Math.round((new Date(task.plannedEnd).getTime() - new Date(target).getTime()) / 86400000 / 30))} months beyond target` : "Target remains reachable";
        return (
          <div className="blocker-layout" key={task.id}>
            <Card className="blocker-primary"><div className="card-header"><div><span className="eyebrow">Blocking dependency</span><h2>{task.title}</h2></div><Badge tone="danger">Blocked</Badge></div>
              <div className="blocker-meta-grid"><div><span>Supplier</span><strong>{supplier?.name ?? "Unknown"}</strong></div><div><span>Product</span><strong>{product?.name ?? "Unknown"}</strong></div><div><span><CalendarClock size={13} />Available</span><strong>{product?.targetAvailability ? formatDate(product.targetAvailability) : "Unknown"}</strong></div><div><span>Expected delay</span><strong>{projectedDelay}</strong></div></div>
              <div className="blocker-explanation"><AlertTriangle size={16} /><p>{task.blockerReason ?? "A blocking dependency is unresolved."}</p></div>
            </Card>
            <Card className="blocker-side"><div className="card-header"><div><span className="eyebrow">Affected services</span><h2>Downstream impact</h2></div></div>{affectedServices.length ? affectedServices.map((service) => <div className="affected-service" key={service.id}><strong>{service.name}</strong><Badge tone={service.criticality === "critical" ? "danger" : "warning"}>{service.criticality}</Badge><p>{service.impactIfDelayed}</p></div>) : <p className="muted">Unknown affected services.</p>}</Card>
            <Card className="blocker-evidence"><div className="card-header"><div><span className="eyebrow">Supporting evidence</span><h2>Evidence context</h2></div></div>{evidence.length ? evidence.map((item) => <div className="evidence-row" key={item.id}><div><strong>{item.source}</strong><p>{item.summary}</p></div><Badge tone={item.status === "contradictory" ? "danger" : item.status === "unknown" ? "neutral" : "warning"}>{item.status}</Badge></div>) : <p className="muted">No evidence is attached to this blocker.</p>}</Card>
            <Card className="blocker-remediation"><div className="card-header"><div><span className="eyebrow">Remediation</span><h2>Possible options</h2></div><Wrench size={16} /></div><div className="remediation-row"><span>1</span><p>Request an accelerated supplier firmware release and compatibility evidence.</p></div><div className="remediation-row"><span>2</span><p>Qualify an alternative HSM supplier and preserve the key-management boundary.</p></div><div className="remediation-row"><span>3</span><p>Sequence lower-risk migrations while the firmware blocker remains unresolved.</p></div><Button variant="secondary" onClick={() => { window.location.href = `/simulation?supplier=${task.supplierId ?? "sup-helix"}`; }}>Open Impact Simulation <ArrowRight size={14} /></Button></Card>
          </div>
        );
      })}
      <p className="demo-disclaimer">Fictional migration data. Remediation options are illustrative and do not represent a backend optimization result.</p>
    </div>
  );
}
