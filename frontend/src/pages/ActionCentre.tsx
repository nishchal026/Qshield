import { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { ActionStatus, ActionTask } from "../types/domain";

export function ActionCentre() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [status, setStatus] = useState<ActionStatus | "all">("all");
  const [selectedId, setSelectedId] = useState("");

  const tasks = snapshot?.actionTasks ?? [];
  const visible = useMemo(() => status === "all" ? tasks : tasks.filter((task) => task.status === status), [tasks, status]);
  const selected = visible.find((task) => task.id === selectedId) ?? visible[0];

  async function updateTask(task: ActionTask, changes: Partial<ActionTask>) {
    await updateSnapshot((current) => ({
      ...current,
      actionTasks: (current.actionTasks ?? []).map((item) => item.id === task.id ? { ...item, ...changes } : item),
    }));
  }

  if (loading) return <div className="page"><PageHeader title="Action Centre" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Action Centre" /><Card className="state-card"><h2>Unable to load actions</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Action Centre" /><Card className="state-card"><h2>No actionable tasks</h2><p>Organization assessment data is unavailable.</p></Card></div>;

  return (
    <div className="page action-page">
      <PageHeader title="Action Centre" description="Prioritized tasks derived from risk, supplier, evidence and migration events" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Mock Actions" : "Live Integration Pending"}</Badge><Badge tone="danger">{visible.filter((task) => task.status === "open").length} open</Badge></>} />
      <Card className="evidence-filter radar-filter"><select value={status} onChange={(event) => setStatus(event.target.value as ActionStatus | "all")}><option value="all">All statuses</option><option value="open">Open</option><option value="in-progress">In progress</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option></select></Card>
      {visible.length === 0 ? <Card className="state-card"><h2>No matching actions</h2><p>No tasks match this status.</p></Card> : (
        <div className="action-layout">
          <Card className="action-table-card"><div className="responsive-table"><table><thead><tr><th>Task</th><th>Priority</th><th>Owner</th><th>Due date</th><th>Status</th></tr></thead><tbody>{visible.map((task) => <tr key={task.id} className="clickable-row" tabIndex={0} aria-label={`View ${task.title} details`} onClick={() => setSelectedId(task.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedId(task.id); } }}><td><strong>{task.title}</strong><small>{task.category}</small></td><td><Badge tone={task.priority === "critical" ? "danger" : task.priority === "high" ? "warning" : "neutral"}>{task.priority}</Badge></td><td>{task.owner}</td><td>{task.dueAt}</td><td><Badge tone={task.status === "resolved" ? "success" : task.status === "dismissed" ? "neutral" : task.status === "in-progress" ? "warning" : "danger"}>{task.status}</Badge></td></tr>)}</tbody></table></div></Card>
          {selected && <Card className="action-detail"><div className="card-header"><div><span className="eyebrow">Task details</span><h2>{selected.title}</h2></div><Badge tone={selected.priority === "critical" ? "danger" : "warning"}>{selected.priority}</Badge></div><div className="drawer-section"><span>Responsible owner</span><strong>{selected.owner}</strong></div><div className="drawer-section"><span>Related supplier</span><strong>{snapshot.suppliers.find((item) => item.id === selected.supplierId)?.name ?? "None"}</strong></div><div className="drawer-section"><span>Related asset</span><strong>{snapshot.assets.find((item) => item.id === selected.assetId)?.name ?? "None"}</strong></div><div className="drawer-section"><span>Supporting evidence</span><strong>{selected.evidenceIds.length ? selected.evidenceIds.join(", ") : "None"}</strong></div><label className="field"><span>Assignment</span><select value={selected.owner} onChange={(event) => updateTask(selected, { owner: event.target.value })}><option>Cryptographic Infrastructure</option><option>Supplier Risk</option><option>Migration Planning</option><option>Digital Channels</option></select></label><label className="field"><span>Status</span><select value={selected.status} onChange={(event) => updateTask(selected, { status: event.target.value as ActionStatus })}><option value="open">Open</option><option value="in-progress">In progress</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option></select></label><Button variant="secondary" onClick={() => window.location.href = selected.link}><Link2 size={14} />Open linked module</Button><p className="muted">Duplicate prevention: tasks with the same source event are not created again.</p></Card>}
        </div>
      )}
    </div>
  );
}
