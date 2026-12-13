import { Link } from "react-router-dom";
import { Download, ListChecks } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { fetchActions } from "../../api/livePhase03Api";
import { actionsCsv, severityTone } from "../../api/livePhase03";
import { LiveAnalyticError, LiveAnalyticLoading, LiveEmpty, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { downloadText } from "./Phase03Kit";

const PAGE: Record<string, string> = { evidence: "/evidence", supplier: "/suppliers", dependency: "/risk", plan: "/command-centre", passport: "/passport", trust: "/evidence" };
const ORDER = { high: 0, medium: 1, low: 2 } as const;

/** Live Action Centre: actions derived by the backend from blockers, readiness, plan feasibility, passports and trust. */
export function LiveActionCentre() {
  const list = useLiveAnalytic(fetchActions, "actions");
  const title = "Action Centre";
  if (list.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (list.status === "error") return <LiveAnalyticError title={title} error={list.error} onRetry={list.reload} />;
  const { actions, sections, statement } = list.data;
  const omitted = Object.entries(sections).filter(([, s]) => s !== "included");
  if (!actions.length) return <LiveEmpty title={title} heading="No derived actions">{statement} No action is not evidence of readiness: check that suppliers, assets, evidence and a plan are recorded.</LiveEmpty>;
  const sorted = [...actions].sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);
  const counts = { high: 0, medium: 0, low: 0 };
  for (const a of actions) counts[a.priority] += 1;
  return (
    <div className="page">
      <PageHeader title={title} description="Every action is derived from a backend finding and names the rule and endpoint that produced it."
        actions={<><Badge tone="success">Live</Badge><Button size="sm" onClick={() => downloadText("qshield-actions.csv", actionsCsv(list.data), "text/csv")}><Download size={12} />CSV</Button></>} />
      <p className="live-note">{statement}</p>
      {omitted.length > 0 && <p className="live-note">Not included for this key: {omitted.map(([k, s]) => `${humanize(k)} (${humanize(s)})`).join(", ")}.</p>}
      <div className="metric-grid live-metric-row">
        <div><span>High</span><strong>{counts.high}</strong></div><div><span>Medium</span><strong>{counts.medium}</strong></div><div><span>Low</span><strong>{counts.low}</strong></div>
      </div>
      <Card className="table-card">
        <div className="card-header live-card-header"><div><span className="eyebrow">Derived actions</span><h2>{actions.length} action(s)</h2></div><ListChecks size={16} /></div>
        <div className="responsive-table"><table>
          <thead><tr><th>Priority</th><th>Action</th><th>Why</th><th>Related</th><th>Source</th></tr></thead>
          <tbody>{sorted.map((a) => (
            <tr key={a.id}>
              <td><Badge tone={severityTone(a.priority)}>{a.priority}</Badge><small>{humanize(a.category)}</small></td>
              <td><strong>{a.title}</strong></td><td><small>{a.reason}</small></td>
              <td>{a.related ? <Link to={PAGE[a.category] ?? "/"}>{humanize(a.related.kind)}: {a.related.id}</Link> : <span className="muted">—</span>}</td>
              <td><small>{a.source.rule}<br />{a.source.endpoint}</small></td>
            </tr>))}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
