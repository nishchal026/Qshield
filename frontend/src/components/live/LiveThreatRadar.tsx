import { useState } from "react";
import { Activity, RefreshCw, Rss } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { fetchAlerts, fetchRuns, runReassessment } from "../../api/livePhase03Api";
import { severityTone } from "../../api/livePhase03";
import { FEASIBILITY_LABEL } from "../../api/liveIntelligence";
import { InlineAnalyticError, LiveAnalyticError, LiveAnalyticLoading, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, LiveSection, StatusBadge, useLiveAction } from "./Phase03Kit";

/**
 * Live Quantum Threat Radar: alerts from local evidence only (reassessment changes, stale evidence, revoked
 * passports, the local ruleset). No external advisory feed is connected, and the page says so.
 */
export function LiveThreatRadar() {
  const [nonce, setNonce] = useState(0);
  const alerts = useLiveAnalytic(fetchAlerts, `alerts:${nonce}`);
  const runs = useLiveAnalytic(() => fetchRuns(10), `runs:${nonce}`);
  const [stale, setStale] = useState(false);
  const run = useLiveAction();
  const title = "Quantum Threat Radar";
  if (alerts.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (alerts.status === "error") return <LiveAnalyticError title={title} error={alerts.error} onRetry={alerts.reload} />;
  const a = alerts.data;
  async function reassess() {
    const out = await run.run(() => runReassessment(stale), "Reassessment completed from current backend data.");
    if (out) setNonce((n) => n + 1);
  }
  return (
    <div className="page">
      <PageHeader title={title} description="Signals derived from your own evidence and assessments. External threat intelligence is not connected." actions={<><Badge tone="success">Live</Badge><Badge tone="neutral">Advisory feed: not connected</Badge></>} />
      <Card className="state-card"><Rss size={18} /><p>{a.advisory_feed.statement}</p></Card>
      <p className="live-note">{a.statement}</p>
      <LiveSection eyebrow="Alerts" title={`${a.alerts.length} alert(s) from local evidence`} icon={<Activity size={16} />}>
        {a.alerts.length === 0 ? <p className="muted">No alerts. This is not evidence of safety: alerts only cover what has been recorded.</p> : (
          <div className="responsive-table"><table>
            <thead><tr><th>Severity</th><th>Alert</th><th>Detail</th><th>Source</th><th>When</th></tr></thead>
            <tbody>{a.alerts.map((x) => <tr key={x.id}><td><Badge tone={severityTone(x.severity)}>{x.severity}</Badge></td><td><strong>{x.title}</strong>{x.subject && <small>{humanize(x.subject.kind)}: {x.subject.id}</small>}</td><td><small>{x.detail}</small></td><td>{humanize(x.source)}</td><td>{x.occurred_at.slice(0, 10)}</td></tr>)}</tbody>
          </table></div>)}
      </LiveSection>
      <LiveSection eyebrow="Continuous reassessment" title="Recent reassessment runs" actions={
        <div className="live-buttons"><label className="approval-check"><input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} />Mark expired evidence stale first</label><Button size="sm" onClick={reassess} disabled={run.busy}><RefreshCw size={12} />Run reassessment</Button></div>}>
        <ActionMessages error={run.error} notice={run.notice} />
        {runs.status === "loading" && <div className="skeleton" />}
        {runs.status === "error" && <InlineAnalyticError error={runs.error} onRetry={runs.reload} />}
        {runs.status === "ready" && (runs.data.length === 0 ? <p className="muted">No runs yet. Runs start automatically when evidence, registry or plan data changes.</p> : (<>
          <div className="responsive-table"><table>
            <thead><tr><th>Completed</th><th>Trigger</th><th>Status</th><th>Changes</th><th>Blockers (critical)</th><th>Stale evidence</th><th>Plans</th></tr></thead>
            <tbody>{runs.data.map((r) => <tr key={r.id}>
              <td>{r.completed_at.replace("T", " ").slice(0, 19)}</td><td>{humanize(r.trigger.type)}{r.trigger.ref ? <small>{r.trigger.ref}</small> : null}</td><td><StatusBadge status={r.status} /></td>
              <td>{r.changes.length ? <ul className="live-explanation">{r.changes.slice(0, 4).map((c, i) => <li key={i}>{c.message}</li>)}</ul> : <span className="muted">none</span>}</td>
              <td>{r.snapshot.blockers_total} ({r.snapshot.blockers_critical})</td><td>{r.snapshot.stale_evidence}</td>
              <td>{r.snapshot.plans.map((p) => `${p.plan_id}: ${FEASIBILITY_LABEL[p.feasibility]}`).join("; ") || "—"}</td></tr>)}</tbody>
          </table></div>
          <p className="muted">{runs.data[0]!.methodology}</p></>))}
      </LiveSection>
    </div>
  );
}
