import { useMemo, useState } from "react";
import { CalendarDays, CheckCircle2, CircleAlert, GitBranch } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);
}
function monthPosition(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return ((year - 2026) * 12 + month - 1) / 60 * 100;
}
function spanPosition(start: string, end: string) {
  const left = monthPosition(start);
  const right = monthPosition(end);
  return { left: `${Math.max(0, left)}%`, width: `${Math.max(1.5, right - left)}%` };
}

export function MigrationCommandCentre() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [strategy, setStrategy] = useState("replacement");
  const taskFilter = useState("all")[0];
  const visibleTasks = useMemo(() => snapshot?.migrationTasks ?? [], [snapshot]);

  if (loading) return <div className="page"><PageHeader title="Migration Command Centre" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Migration Command Centre" /><Card className="state-card"><h2>Unable to load migration plan</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Migration Command Centre" /><Card className="state-card"><h2>No migration plan</h2><p>Complete organization onboarding.</p></Card></div>;

  const totalCost = visibleTasks.reduce((sum, task) => sum + task.costUsd, 0);
  const projectedEnd = snapshot.projectedCompletion ?? "2030-06-30";
  const deadline = snapshot.organization.targetDeadline;
  const budgetFeasible = totalCost <= snapshot.organization.budgetUsd;
  const deadlineFeasible = projectedEnd <= deadline;

  const strategies = {
    retain: { name: "Retain supplier", cost: totalCost, date: "2030-06-30", feasibility: "Infeasible" },
    upgrade: { name: "Upgrade firmware", cost: totalCost + 1_350_000, date: "2029-06-30", feasibility: "Infeasible" },
    replacement: { name: "Replace supplier", cost: totalCost + 2_400_000, date: "2028-10-31", feasibility: "Conditional" },
    redesign: { name: "Redesign boundary", cost: totalCost + 3_200_000, date: "2028-09-30", feasibility: "Feasible" },
  } as const;

  return (
    <div className="page command-page">
      <PageHeader title="Migration Command Centre" description="Tasks, dependencies, milestones and strategy feasibility" actions={<><Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Mock migration plan" : "Live migration plan"}</Badge><Badge tone={deadlineFeasible && budgetFeasible ? "success" : "danger"}>{deadlineFeasible && budgetFeasible ? "Plan feasible" : "Plan infeasible"}</Badge></>} />
      {(!deadlineFeasible || !budgetFeasible) && <Card className="infeasible-banner"><CircleAlert size={18} /><div><strong>Explicit infeasible-plan state</strong><p>The illustrative 2030 HSM dependency misses the December 2028 target. The current projected cost also requires comparison with the organization budget.</p></div></Card>}

      <div className="command-metrics">
        <Card><span>Target deadline</span><strong>{deadline}</strong><Badge tone="warning">December 2028</Badge></Card>
        <Card><span>Projected completion</span><strong>{projectedEnd}</strong><Badge tone={deadlineFeasible ? "success" : "danger"}>{deadlineFeasible ? "On target" : "Late"}</Badge></Card>
        <Card><span>Planned cost</span><strong>{formatUsd(totalCost)}</strong><Badge tone={budgetFeasible ? "success" : "danger"}>{budgetFeasible ? "Within budget" : "Over budget"}</Badge></Card>
      </div>

      <Card className="task-table-card">
        <div className="card-header"><div><span className="eyebrow">Migration tasks</span><h2>Delivery workstream</h2></div><GitBranch size={16} /></div>
        <div className="responsive-table">
          <table>
            <thead><tr><th>Task</th><th>Status</th><th>Dependencies</th><th>Team</th><th>Cost</th><th>Evidence</th><th>Milestone</th></tr></thead>
            <tbody>{visibleTasks.map((task) => {
              const supplier = snapshot.suppliers.find((item) => item.id === task.supplierId);
              const critical = task.status === "blocked";
              return <tr key={task.id} className={critical ? "critical-task" : ""}><td><strong>{task.title}</strong><small>{task.plannedStart} → {task.plannedEnd}</small></td><td><Badge tone={task.status === "complete" ? "success" : task.status === "blocked" ? "danger" : task.status === "in-progress" ? "warning" : "neutral"}>{task.status}</Badge></td><td>{critical ? "Supplier firmware availability" : task.productId ? "Cryptographic migration dependencies" : "Core assessment evidence"}</td><td>{task.responsibleTeam}</td><td>{formatUsd(task.costUsd)}</td><td><Badge tone={task.evidenceRequired ? "warning" : "success"}>{task.evidenceRequired ? "Required" : "Not required"}</Badge></td><td>{task.plannedEnd}</td></tr>;
            })}</tbody>
          </table>
        </div>
      </Card>

      <Card className="timeline-card">
        <div className="card-header"><div><span className="eyebrow">Gantt timeline</span><h2>2026–2030 roadmap</h2></div><CalendarDays size={16} /></div>
        <div className="timeline-years"><span>2026</span><span>2027</span><span>2028</span><span>2029</span><span>2030</span></div>
        <div className="timeline-body">{visibleTasks.map((task) => <div className="timeline-row" key={task.id}><strong>{task.title}</strong><div className="timeline-track"><span className={`timeline-bar ${task.status === "blocked" ? "timeline-bar--critical" : ""}`} style={spanPosition(task.plannedStart, task.plannedEnd)} /></div></div>)}</div>
        <div className="deadline-marker" style={{ left: `${monthPosition(deadline)}%` }}><span>Target · 2028</span></div>
      </Card>

      <Card className="strategy-card">
        <div className="card-header"><div><span className="eyebrow">Strategy comparison</span><h2>Retain, upgrade, replace or redesign</h2></div></div>
        <div className="strategy-grid">{Object.entries(strategies).map(([key, item]) => <button key={key} className={`strategy-option ${strategy === key ? "strategy-option--active" : ""}`} onClick={() => setStrategy(key)}><strong>{item.name}</strong><span>{formatUsd(item.cost)}</span><small>Projected {item.date}</small><Badge tone={item.feasibility === "Feasible" ? "success" : item.feasibility === "Conditional" ? "warning" : "danger"}>{item.feasibility}</Badge></button>)}</div>
        <div className="selected-strategy"><CheckCircle2 size={16} /><p><strong>{strategies[strategy as keyof typeof strategies].name}</strong> selected for planning comparison. This selection does not modify the actual organization plan.</p></div>
      </Card>
    </div>
  );
}
