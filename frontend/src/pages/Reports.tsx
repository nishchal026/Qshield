import { useState } from "react";
import { Download, FileJson, Printer } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { budgetInMajorUnits } from "../api/liveMapping";

const reportOptions = [
  "Executive quantum readiness",
  "Supplier risk and evidence coverage",
  "Cryptographic inventory",
  "Business blast radius",
  "Migration blockers",
  "Impact Simulation comparison",
  "Migration budget and deadline feasibility",
  "Passport and evidence status",
];

export function Reports() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [selected, setSelected] = useState(reportOptions[0]);

  function download(format: "json" | "csv") {
    if (!snapshot) return;
    const target = snapshot.organization.targetDeadline;
    const budgetUsd = budgetInMajorUnits(snapshot.organization.budget, "USD");
    const deadlineFeasibility = snapshot.projectedCompletion === null || target === null
      ? "unknown"
      : snapshot.projectedCompletion <= target ? "feasible" : "infeasible";
    const budgetFeasibility = snapshot.projectedCostUsd === null || budgetUsd === null
      ? "unknown"
      : snapshot.projectedCostUsd <= budgetUsd ? "feasible" : "infeasible";
    const content = format === "json"
      ? JSON.stringify({ report: selected, demonstration: true, assumptions: ["Fictional Foray National Bank data", "December 2028 target", "June 2030 HSM blocker"], snapshot }, null, 2)
      : [
          ["report", "demonstration", "organization", "suppliers", "assets", "dependency_edges", "blocked_tasks", "projected_completion", "projected_cost_usd", "deadline_feasibility", "budget_feasibility"],
          [selected, "true", snapshot.organization.name, snapshot.suppliers.length, snapshot.assets.length, snapshot.dependencies.length, snapshot.migrationTasks.filter((task) => task.status === "blocked").length, snapshot.projectedCompletion ?? "unknown", snapshot.projectedCostUsd ?? "unknown", deadlineFeasibility, budgetFeasibility],
        ].map((row) => row.map((field) => `"${String(field).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([content], { type: format === "json" ? "application/json" : "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `qshield-${selected.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (loading) return <div className="page"><PageHeader title="Reports & Audit History" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Reports & Audit History" /><Card className="state-card"><h2>Unable to prepare reports</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Reports & Audit History" /><Card className="state-card"><h2>No report data</h2><p>Organization assessment data is unavailable.</p></Card></div>;

  const targetDeadline = snapshot.organization.targetDeadline;
  const budgetUsd = budgetInMajorUnits(snapshot.organization.budget, "USD");
  const deadlineFeasible = snapshot.projectedCompletion === null || targetDeadline === null
    ? null
    : snapshot.projectedCompletion <= targetDeadline;
  const budgetFeasible = snapshot.projectedCostUsd === null || budgetUsd === null
    ? null
    : snapshot.projectedCostUsd <= budgetUsd;

  return (
    <div className="page reports-page">
      <PageHeader title="Reports & Audit History" description="Demonstration report previews and browser-native export" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Demo Report" : "Live Integration Pending"}</Badge><Button onClick={() => window.print()}><Printer size={14} />Print / PDF</Button></>} />
      <div className="report-layout">
        <Card className="report-list">
          <div className="card-header">
            <div><span className="eyebrow">Report library</span><h2>Available reports</h2></div>
          </div>
          {reportOptions.map((report) => (
            <button
              key={report}
              className={`report-option ${selected === report ? "report-option--active" : ""}`}
              onClick={() => setSelected(report)}
            >
              <strong>{report}</strong>
              <span>Fictional demonstration</span>
            </button>
          ))}
        </Card>
        <Card className="report-preview">
          <div className="report-paper">
            <div className="report-brand">
              <div><span>QSHIELD</span><strong>{snapshot.organization.name}</strong></div>
              <Badge tone="warning">Demonstration report</Badge>
            </div>
            <h1>{selected}</h1>
            <p className="report-meta">Prepared 12 December 2026 · Target migration 31 December 2028 · Fictional data</p>
            <div className="report-summary-grid">
              <div><span>Deadline feasibility</span><strong>{deadlineFeasible === null ? "Unknown" : deadlineFeasible ? "Feasible" : "Infeasible"}</strong></div>
              <div><span>Budget feasibility</span><strong>{budgetFeasible === null ? "Unknown" : budgetFeasible ? "Feasible" : "Infeasible"}</strong></div>
              <div><span>Projected completion</span><strong>{snapshot.projectedCompletion ?? "Unknown"}</strong></div>
              <div><span>Evidence coverage</span><strong>{snapshot.evidence.length} records</strong></div>
            </div>
            <section>
              <h2>Executive summary</h2>
              <p>This demonstration report summarizes the existing Foray National Bank mock snapshot. The 2030 Helix HSM firmware dependency remains the explicit migration blocker. No live assessment or verified intelligence result is claimed.</p>
            </section>
            <section>
              <h2>Supplier and dependency context</h2>
              <p>{snapshot.suppliers.length} fictional suppliers, {snapshot.dependencies.length} dependency edges and {snapshot.migrationTasks.filter((task) => task.status === "blocked").length} blocked migration task are represented in this report.</p>
            </section>
            <section>
              <h2>Assumptions and limitations</h2>
              <ul>
                <li>December 2028 remains the target deadline.</li>
                <li>June 2030 is the illustrative firmware availability date.</li>
                <li>Mock Passport signatures are not cryptographically verified.</li>
                <li>Unknown evidence is not classified as safe or vulnerable.</li>
              </ul>
            </section>
          </div>
          <div className="report-actions">
            <Button onClick={() => download("csv")}><Download size={14} />CSV</Button>
            <Button onClick={() => download("json")}><FileJson size={14} />JSON</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
