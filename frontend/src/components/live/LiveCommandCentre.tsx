import { useNavigate } from "react-router-dom";
import { Route, Trophy } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { fetchSchedule, runOptimization } from "../../api/liveAnalyticsApi";
import { FEASIBILITY_LABEL, feasibilityTone, formatMinorUnits, formatMoneyShort } from "../../api/liveIntelligence";
import { LivePlanEditor } from "./LivePlanEditor";
import { ExplanationList, InlineAnalyticError, LiveAnalyticError, LiveAnalyticLoading, LiveEmpty, PlanPicker, useLiveAnalytic, useLivePlans } from "./LiveAnalyticsKit";

/** Live Migration Command Centre: stored plan schedule (CPM) and the backend optimizer's ranking. */
export function LiveCommandCentre() {
  const navigate = useNavigate();
  const { plans, list, planId, plan, setPlanId } = useLivePlans();
  const schedule = useLiveAnalytic(planId ? () => fetchSchedule(planId) : null, `sched:${planId}`);
  const optimization = useLiveAnalytic(planId ? () => runOptimization(planId) : null, `opt:${planId}`);
  const title = "Migration Command Centre";

  if (plans.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (plans.status === "error") return <LiveAnalyticError title={title} error={plans.error} onRetry={plans.reload} />;
  if (!list.length) return <LiveEmpty title={title} heading="No migration plan yet">Create a migration plan with tasks and estimates through the API to see its critical path and optimization. Nothing is estimated in the browser.</LiveEmpty>;
  if (schedule.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (schedule.status === "error") return <LiveAnalyticError title={title} error={schedule.error} onRetry={schedule.reload} />;

  const ev = schedule.data.evaluation;
  const currency = ev.currency;
  const total = ev.total_duration_days ?? 0;
  const pct = (n: number | null) => (total > 0 && n !== null ? `${(n / total) * 100}%` : "0%");

  return (
    <div className="page">
      <PageHeader title={title} description={`${plan?.name ?? planId} · critical path and optimization computed by the backend migration engine`} actions={<><Badge tone="success">Live calculation</Badge>{schedule.data.fictional && <Badge tone="warning">Fictional estimates</Badge>}<Button onClick={() => navigate("/simulation")}>Impact Simulation</Button></>} />
      <PlanPicker list={list} planId={planId} onChange={setPlanId} />
      <div className="metric-grid">
        <Card className="metric-card"><div className="metric-label"><span>Feasibility</span></div><div className="metric-value"><Badge tone={feasibilityTone(ev.feasibility)}>{FEASIBILITY_LABEL[ev.feasibility]}</Badge></div><p>Stored baseline selections</p></Card>
        <Card className="metric-card"><div className="metric-label"><span>Projected completion</span></div><div className="metric-value">{ev.completion_week === null ? "Not available" : `Week ${ev.completion_week}`}</div><p>{ev.completion_date ?? "Missing estimates"} · deadline {ev.deadline ?? "not configured"}</p></Card>
        <Card className="metric-card"><div className="metric-label"><span>Total cost</span></div><div className="metric-value">{formatMoneyShort(ev.total_cost_minor, currency)}</div><p>Budget {formatMoneyShort(ev.budget_minor, currency)}</p></Card>
        <Card className="metric-card"><div className="metric-label"><span>Critical path</span></div><div className="metric-value">{ev.critical_path.length}<small> tasks</small></div><p>{ev.total_duration_days ?? "—"} elapsed days · plan revision {schedule.data.plan_revision}</p></Card>
      </div>

      {ev.issues.length > 0 && <Card className="overview-card"><div className="card-header live-card-header"><div><span className="eyebrow">Plan issues</span><h2>Why some results are not available</h2></div></div>{ev.issues.map((i, n) => <div className="service-row" key={n}><div><strong>{i.code.replace(/_/g, " ")}</strong><p>{i.message}</p></div></div>)}</Card>}

      <Card className="table-card">
        <div className="card-header live-card-header"><div><span className="eyebrow">Schedule</span><h2>Critical path method</h2></div><Route size={16} /></div>
        <div className="responsive-table"><table>
          <thead><tr><th>Task</th><th>Timeline</th><th>Duration</th><th>Cost</th><th>ES / EF</th><th>LS / LF</th><th>Slack</th></tr></thead>
          <tbody>{ev.tasks.map((t) => (
            <tr key={t.task_id}>
              <td><strong>{t.title}</strong><small>{t.depends_on.length ? `after ${t.depends_on.join(", ")}` : "no predecessors"}</small></td>
              <td><div className="live-gantt"><span className={t.critical ? "live-gantt-bar live-gantt-bar--critical" : "live-gantt-bar"} style={{ marginLeft: pct(t.earliest_start), width: t.duration_days === 0 ? "3px" : pct(t.duration_days) }} /></div></td>
              <td>{t.duration_days === null ? "missing" : `${t.duration_days} d`}</td>
              <td>{t.cost_minor === null ? "missing" : formatMinorUnits(t.cost_minor, currency)}</td>
              <td>{t.earliest_start ?? "—"} / {t.earliest_finish ?? "—"}</td>
              <td>{t.latest_start ?? "—"} / {t.latest_finish ?? "—"}</td>
              <td>{t.critical ? <Badge tone="danger">critical</Badge> : t.slack_days ?? "—"}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>

      <Card className="overview-card">
        <div className="card-header live-card-header"><div><span className="eyebrow">Optimization</span><h2>Lowest-cost feasible combination of alternatives</h2></div><Trophy size={16} /></div>
        {optimization.status === "loading" && <div className="skeleton" />}
        {optimization.status === "error" && <InlineAnalyticError error={optimization.error} onRetry={optimization.reload} />}
        {optimization.status === "ready" && (<>
          <p className="live-note">{optimization.data.search.statement}</p>
          {optimization.data.outcome !== "feasible_found" && <p><Badge tone="warning">{optimization.data.outcome.replace(/_/g, " ")}</Badge></p>}
          <div className="responsive-table"><table>
            <thead><tr><th>Rank</th><th>Option</th><th>Outcome</th><th>Completion</th><th>Cost</th><th>Why not recommended</th></tr></thead>
            <tbody>{optimization.data.candidates.map((c, i) => (
              <tr key={i}><td>{c.rank ?? "—"}</td><td><strong>{c.labels.join(" + ") || "Base plan"}</strong></td><td><Badge tone={feasibilityTone(c.feasibility)}>{FEASIBILITY_LABEL[c.feasibility]}</Badge></td><td>{c.completion_week === null ? "—" : `Week ${c.completion_week} (${c.completion_date})`}</td><td>{formatMoneyShort(c.total_cost_minor, currency)}</td><td><small>{c.rejected_reason ?? "Recommended"}</small></td></tr>
            ))}</tbody>
          </table></div>
          <ExplanationList lines={optimization.data.explanation} />
        </>)}
      </Card>
      <ExplanationList lines={ev.explanation} />
      <LivePlanEditor planId={planId} currency={currency} onSaved={() => { schedule.reload(); optimization.reload(); }} />
      <p className="demo-disclaimer">Live backend calculation (schedule {schedule.data.generated_at}). Optimization evaluates only the plan's stored alternatives and is optimal only within that disclosed search space; it does not save a selection.</p>
    </div>
  );
}
