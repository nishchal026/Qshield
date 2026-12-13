import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FlaskConical, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError, fetchAlternatives, fetchSchedule, runSimulation } from "../../api/liveAnalyticsApi";
import {
  FEASIBILITY_LABEL, buildSimulationRequest, createLatestGuard, decisionsOf, feasibilityTone, formatMinorUnits, formatMoneyShort,
  type ScenarioForm, type WireEvaluation, type WireSimulation,
} from "../../api/liveIntelligence";
import { ExplanationList, InlineAnalyticError, LiveAnalyticError, LiveAnalyticLoading, LiveEmpty, PlanPicker, humanize, useLiveAnalytic, useLivePlans } from "./LiveAnalyticsKit";

const EMPTY_FORM: ScenarioForm = { selections: {}, delaySupplierId: "", delayWeeks: "", budgetLakh: "", deadline: "", overrides: [] };
const signed = (n: number | null, unit: string) => n === null ? "Not available" : n === 0 ? `No change` : `${n > 0 ? "+" : "−"}${Math.abs(n)} ${unit}`;

function Outcome({ title, ev, currency }: { title: string; ev: WireEvaluation; currency: string }) {
  return (
    <Card className="metric-card live-outcome">
      <div className="metric-label"><span>{title}</span><Badge tone={feasibilityTone(ev.feasibility)}>{FEASIBILITY_LABEL[ev.feasibility]}</Badge></div>
      <div className="metric-value">{ev.completion_week === null ? "—" : <>Week {ev.completion_week}</>}<small>{ev.completion_date ? ` · ${ev.completion_date}` : ""}</small></div>
      <p>{formatMoneyShort(ev.total_cost_minor, currency)} · budget {formatMoneyShort(ev.budget_minor, currency)} · deadline {ev.deadline ?? "not set"}</p>
      <p>{ev.budget_variance_minor === null ? "Budget variance not available" : ev.budget_variance_minor > 0 ? `Over budget by ${formatMinorUnits(ev.budget_variance_minor, currency)}` : `Within budget by ${formatMinorUnits(-ev.budget_variance_minor, currency)}`}
        {" · "}{ev.deadline_variance_days === null ? "deadline variance not available" : ev.deadline_variance_days > 0 ? `${ev.deadline_variance_days} days late` : `${-ev.deadline_variance_days} days early`}</p>
    </Card>
  );
}

/** Live Impact Simulation: every result is recalculated by the backend engine; nothing is saved by simulating. */
export function LiveImpactSimulation() {
  const { snapshot } = useOrganization();
  const [params] = useSearchParams();
  const { plans, list, planId, plan, setPlanId } = useLivePlans();
  const alternatives = useLiveAnalytic(planId ? () => fetchAlternatives(planId) : null, `alts:${planId}`);
  const baseline = useLiveAnalytic(planId ? () => fetchSchedule(planId) : null, `sched:${planId}`);
  const [form, setForm] = useState<ScenarioForm>(() => ({ ...EMPTY_FORM, delaySupplierId: params.get("supplier") ?? "" }));
  const [result, setResult] = useState<WireSimulation | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const guard = useRef(createLatestGuard());
  const inflight = useRef<AbortController | null>(null);
  const [nonce, setNonce] = useState(0);

  const currency = plan?.currency ?? "INR";
  const built = useMemo(() => buildSimulationRequest(form, currency), [form, currency]);
  const bodyKey = built.ok ? JSON.stringify(built.body) : "";

  useEffect(() => { setResult(null); setForm((f) => ({ ...EMPTY_FORM, delaySupplierId: f.delaySupplierId })); }, [planId]);

  // Debounced recalculation; the newest request wins and older in-flight requests are aborted.
  useEffect(() => {
    if (!planId || !built.ok) return;
    const timer = window.setTimeout(() => {
      inflight.current?.abort();
      const controller = new AbortController();
      inflight.current = controller;
      const ticket = guard.current.next();
      setRunning(true);
      runSimulation(planId, built.body, controller.signal).then(
        (data) => { if (guard.current.isCurrent(ticket)) { setResult(data); setError(""); setRunning(false); } },
        (cause) => {
          if (!guard.current.isCurrent(ticket)) return;
          setRunning(false);
          setResult(null);
          setError(cause instanceof LiveAnalyticsError ? cause.message : "The simulation could not be run. No demo result was substituted.");
        },
      );
    }, 350);
    return () => window.clearTimeout(timer);
  }, [planId, bodyKey, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => inflight.current?.abort(), []);

  const title = "Impact Simulation";
  if (plans.status === "loading") return <LiveAnalyticLoading title={title} />;
  if (plans.status === "error") return <LiveAnalyticError title={title} error={plans.error} onRetry={plans.reload} />;
  if (!list.length) return <LiveEmpty title={title} heading="No migration plan yet">Create a migration plan with tasks, estimates and alternatives (POST /api/v1/migration/plans) to simulate scenarios. Nothing is estimated in the browser.</LiveEmpty>;
  if (baseline.status === "error") return <LiveAnalyticError title={title} error={baseline.error} onRetry={baseline.reload} />;
  if (baseline.status === "loading" || alternatives.status === "loading") return <LiveAnalyticLoading title={title} />;

  const decisions = alternatives.status === "ready" ? decisionsOf(alternatives.data) : [];
  const tasks = baseline.data.evaluation.tasks;
  const suppliers = snapshot?.suppliers ?? [];
  const set = (patch: Partial<ScenarioForm>) => setForm((f) => ({ ...f, ...patch }));
  const sim = result;

  return (
    <div className="page">
      <PageHeader title={title} description={`${plan?.name ?? planId} · what-if scenarios recalculated by the backend migration engine; nothing is saved`} actions={<><Badge tone="success">Live calculation</Badge>{plan?.fictional && <Badge tone="warning">Fictional estimates</Badge>}{running && <Badge tone="neutral">Recalculating…</Badge>}</>} />
      <PlanPicker list={list} planId={planId} onChange={setPlanId} />

      <div className="overview-grid">
        <Card className="overview-card">
          <div className="card-header live-card-header"><div><span className="eyebrow">Scenario inputs</span><h2>Change the plan</h2></div><FlaskConical size={16} /></div>
          {decisions.length === 0 && <p className="muted">This plan has no stored alternatives; only delays, overrides and constraints can be varied.</p>}
          {decisions.map((d) => (
            <label className="field" key={d.decisionId}><span>{d.label}</span>
              <select value={form.selections[d.decisionId] ?? ""} onChange={(event) => set({ selections: { ...form.selections, [d.decisionId]: event.target.value } })}>
                <option value="">Plan baseline{baseline.data.evaluation.selections[d.decisionId] ? ` (${d.options.find((o) => o.id === baseline.data.evaluation.selections[d.decisionId])?.label ?? "selected"})` : " (base estimates)"}</option>
                <option value="base">Base estimates (no alternative)</option>
                {d.options.map((o) => <option key={o.id} value={o.id}>{o.label} · {humanize(o.strategy)}</option>)}
              </select>
            </label>
          ))}
          <div className="live-form-row">
            <label className="field"><span>Supplier delay</span>
              <select value={form.delaySupplierId} onChange={(event) => set({ delaySupplierId: event.target.value })}>
                <option value="">No supplier delay</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Delay (weeks)</span><input inputMode="numeric" value={form.delayWeeks} onChange={(event) => set({ delayWeeks: event.target.value })} placeholder="0" disabled={!form.delaySupplierId} /></label>
          </div>
          <div className="live-form-row">
            <label className="field"><span>Budget ({currency === "INR" ? "lakh INR" : `${currency}, in lakh`})</span><input inputMode="decimal" value={form.budgetLakh} onChange={(event) => set({ budgetLakh: event.target.value })} placeholder={`Organization: ${formatMoneyShort(baseline.data.evaluation.budget_minor, currency)}`} /></label>
            <label className="field"><span>Deadline</span><input type="date" value={form.deadline} onChange={(event) => set({ deadline: event.target.value })} /></label>
          </div>
          <div className="live-overrides">
            <span className="eyebrow">Task estimate overrides</span>
            {form.overrides.map((o, i) => (
              <div className="live-form-row" key={i}>
                <label className="field"><span>Task</span><select value={o.taskId} onChange={(event) => set({ overrides: form.overrides.map((x, j) => j === i ? { ...x, taskId: event.target.value } : x) })}><option value="">Choose a task</option>{tasks.map((t) => <option key={t.task_id} value={t.task_id}>{t.title}</option>)}</select></label>
                <label className="field"><span>Duration (days)</span><input inputMode="numeric" value={o.durationDays} onChange={(event) => set({ overrides: form.overrides.map((x, j) => j === i ? { ...x, durationDays: event.target.value } : x) })} /></label>
                <label className="field"><span>Cost (lakh)</span><input inputMode="decimal" value={o.costLakh} onChange={(event) => set({ overrides: form.overrides.map((x, j) => j === i ? { ...x, costLakh: event.target.value } : x) })} /></label>
                <Button variant="ghost" size="sm" aria-label="Remove override" onClick={() => set({ overrides: form.overrides.filter((_, j) => j !== i) })}><Trash2 size={13} /></Button>
              </div>
            ))}
            <div className="form-footer">
              <Button variant="ghost" size="sm" onClick={() => set({ overrides: [...form.overrides, { taskId: "", durationDays: "", costLakh: "" }] })} disabled={form.overrides.length >= 20}><Plus size={13} />Add override</Button>
              <Button variant="secondary" size="sm" onClick={() => { setForm({ ...EMPTY_FORM }); }}>Reset</Button>
              <Button variant="primary" size="sm" onClick={() => setNonce((n) => n + 1)} disabled={!built.ok}><RefreshCw size={13} />Recalculate</Button>
            </div>
          </div>
          {!built.ok && <p className="form-message form-message--error">{built.error}</p>}
          {error && <InlineAnalyticError error={error} />}
        </Card>

        <div className="live-outcome-stack">
          <Outcome title="Baseline (stored plan)" ev={sim?.baseline ?? baseline.data.evaluation} currency={currency} />
          {sim ? <Outcome title="Scenario" ev={sim.scenario} currency={currency} /> : <Card className="metric-card"><p className="muted">{running ? "Calculating the scenario…" : "Change an input to see the recalculated scenario."}</p></Card>}
          {sim && (
            <Card className="metric-card">
              <div className="metric-label"><span>Change versus baseline</span></div>
              <p>Cost: {sim.comparison.cost_delta_minor === null ? "Not available" : sim.comparison.cost_delta_minor === 0 ? "No change" : `${sim.comparison.cost_delta_minor > 0 ? "+" : "−"}${formatMinorUnits(Math.abs(sim.comparison.cost_delta_minor), currency)}`}</p>
              <p>Completion: {signed(sim.comparison.completion_delta_days, "days")}</p>
              <p>Critical path {sim.comparison.critical_path_changed ? `changed: ${sim.scenario.critical_path.join(" → ")}` : "unchanged"}</p>
            </Card>
          )}
        </div>
      </div>

      {sim && (
        <div className="overview-grid">
          <Card className="overview-card">
            <div className="card-header live-card-header"><div><span className="eyebrow">Recommendation</span><h2>{sim.recommended ? sim.recommended.labels.join(" + ") || "Base plan" : "No feasible option"}</h2></div>{sim.recommended && <Badge tone="success">Lowest-cost feasible</Badge>}</div>
            {sim.recommended ? <p>{formatMoneyShort(sim.recommended.total_cost_minor, currency)} · completes {sim.recommended.completion_date} (week {sim.recommended.completion_week}) under these scenario conditions.</p> : <p className="muted">No combination of the stored alternatives meets both the budget and the deadline under these conditions.</p>}
            <ExplanationList lines={sim.explanation} />
          </Card>
          <Card className="overview-card">
            <div className="card-header live-card-header"><div><span className="eyebrow">Affected</span><h2>Dependencies and new blockers</h2></div></div>
            <p><strong>Tasks changed:</strong> {sim.affected.task_ids.length ? sim.affected.task_ids.join(", ") : "none"}</p>
            <p><strong>Suppliers changed:</strong> {sim.affected.supplier_ids.length ? sim.affected.supplier_ids.join(", ") : "none"}</p>
            <p><strong>Business services downstream (modeled):</strong> {sim.affected.business_service_ids.length ? sim.affected.business_service_ids.join(", ") : "none"}</p>
            {sim.new_blockers.length === 0 ? <p className="muted">No new blockers compared with the baseline.</p> : sim.new_blockers.map((b) => <div className="service-row" key={b.id}><div><strong>{humanize(b.code)}</strong><p>{b.description}</p></div><Badge tone={b.severity === "critical" || b.severity === "high" ? "danger" : "warning"}>{b.severity}</Badge></div>)}
          </Card>
        </div>
      )}

      {sim && (
        <Card className="table-card">
          <div className="card-header live-card-header"><div><span className="eyebrow">Scenario schedule</span><h2>Critical path method (unlimited parallel resources)</h2></div></div>
          <div className="responsive-table"><table>
            <thead><tr><th>Task</th><th>Duration</th><th>Cost</th><th>Start</th><th>Finish</th><th>Slack</th><th>Adjustments</th></tr></thead>
            <tbody>{sim.scenario.tasks.map((t) => (
              <tr key={t.task_id}><td><strong>{t.title}</strong><small>{t.task_id}{t.critical ? " · critical" : ""}</small></td><td>{t.duration_days ?? "missing"}{t.duration_days !== null ? " d" : ""}</td><td>{t.cost_minor === null ? "missing" : formatMinorUnits(t.cost_minor, currency)}</td><td>{t.start_date ?? "—"}</td><td>{t.finish_date ?? "—"}</td><td>{t.slack_days ?? "—"}</td><td><small>{t.adjustments.join("; ") || "—"}</small></td></tr>
            ))}</tbody>
          </table></div>
        </Card>
      )}
      <p className="demo-disclaimer">Live backend calculation{plan?.fictional ? " over a plan marked fictional (synthetic estimates)" : " over your stored estimates"}. Simulating never changes the stored plan. Durations are elapsed calendar days; completion week = ⌈days ÷ 7⌉ from {baseline.data.evaluation.planning_start}.</p>
    </div>
  );
}
