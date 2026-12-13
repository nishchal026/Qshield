import { useState } from "react";
import { CalendarClock, PencilRuler, Save } from "lucide-react";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError, fetchAlternatives } from "../../api/liveAnalyticsApi";
import { createCommitment, fetchCommitments, fetchTasks, patchAlternative, patchTask, type WirePlanTask } from "../../api/livePhase03Api";
import { daysInput, inputToMinor, minorToInput, moneyUnitLabel, signedInputToMinor, signedMinorToInput } from "../../api/livePhase03";
import { formatMinorUnits, type WireAlternative } from "../../api/liveIntelligence";
import { InlineAnalyticError, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, StatusBadge, useLiveAction } from "./Phase03Kit";

const STAGES = ["planning", "in_progress", "hybrid_deployed", "pqc_ready"] as const;
const localError = (message: string): Promise<never> => Promise.reject(new LiveAnalyticsError("invalid", message));

/**
 * Minimal live plan editor (Phase 03 Stage F): edits task duration, cost and dependencies, alternative adjustments
 * and supplier commitments through the existing PATCH/POST endpoints. Amounts are entered in lakh (INR) and sent as
 * exact integer minor units; the backend validates everything and the engine recomputes the schedule.
 */
export function LivePlanEditor({ planId, currency, onSaved }: { planId: string; currency: string; onSaved: () => void }) {
  const [nonce, setNonce] = useState(0);
  const tasks = useLiveAnalytic(() => fetchTasks(planId), `edit-tasks:${planId}:${nonce}`);
  const alternatives = useLiveAnalytic(() => fetchAlternatives(planId), `edit-alts:${planId}:${nonce}`);
  const saved = () => { setNonce((n) => n + 1); onSaved(); };
  const unit = moneyUnitLabel(currency);
  return (
    <Card className="table-card">
      <div className="card-header live-card-header"><div><span className="eyebrow">Plan editor</span><h2>Edit estimates, dependencies and alternatives</h2></div><PencilRuler size={16} /></div>
      <p className="muted">Changes are saved to the plan and the schedule, feasibility and optimization above are recomputed by the backend. Amounts in {unit}, stored as exact integer minor units.</p>
      {tasks.status === "loading" && <div className="skeleton" />}
      {tasks.status === "error" && <InlineAnalyticError error={tasks.error} onRetry={tasks.reload} />}
      {tasks.status === "ready" && (
        <div className="responsive-table"><table>
          <thead><tr><th>Task</th><th>Duration (days)</th><th>Cost ({unit})</th><th>Depends on</th><th>Status</th><th /></tr></thead>
          <tbody>{tasks.data.map((t) => <TaskRow key={`${t.id}:${nonce}`} task={t} all={tasks.data} currency={currency} onSaved={saved} />)}</tbody>
        </table></div>)}
      {alternatives.status === "error" && <InlineAnalyticError error={alternatives.error} onRetry={alternatives.reload} />}
      {alternatives.status === "ready" && tasks.status === "ready" && alternatives.data.length > 0 && (<>
        <span className="eyebrow">Alternatives (adjustments to base estimates)</span>
        <div className="responsive-table"><table>
          <thead><tr><th>Alternative</th><th>Task</th><th>Extra days</th><th>Extra cost ({unit})</th><th /></tr></thead>
          <tbody>{alternatives.data.flatMap((a) => a.adjustments.map((adj, i) => <AdjustmentRow key={`${a.id}:${i}:${nonce}`} alt={a} index={i} title={tasks.data.find((t) => t.id === adj.task_id)?.title ?? adj.task_id} currency={currency} onSaved={saved} />))}</tbody>
        </table></div></>)}
      <Commitments />
    </Card>
  );
}

function TaskRow({ task, all, currency, onSaved }: { task: WirePlanTask; all: WirePlanTask[]; currency: string; onSaved: () => void }) {
  const [days, setDays] = useState(task.duration_days === undefined ? "" : String(task.duration_days));
  const initialCost = task.cost ? minorToInput(task.cost.amount_minor, task.cost.currency) : "";
  const [cost, setCost] = useState(initialCost ?? "");
  const [deps, setDeps] = useState<string[]>(task.depends_on);
  const a = useLiveAction();
  async function save() {
    const body: Record<string, unknown> = {};
    if (days.trim() === "") { if (task.duration_days !== undefined) body.duration_days = null; }
    else { const d = daysInput(days, 0, 3650); if (d === null) return void a.run(() => localError("Duration must be a whole number of days (0–3650).")); if (d !== task.duration_days) body.duration_days = d; }
    if (initialCost !== null) {
      if (cost.trim() === "") { if (task.cost) body.cost = null; }
      else { const m = inputToMinor(cost, currency); if (m === null) return void a.run(() => localError(`Cost must be a non-negative amount in ${moneyUnitLabel(currency)} with at most 2 decimals.`)); if (m !== task.cost?.amount_minor) body.cost = { amount_minor: m, currency }; }
    }
    if (deps.join(",") !== task.depends_on.join(",")) body.depends_on = deps;
    if (Object.keys(body).length === 0) return void a.run(() => localError("Nothing changed."));
    if (await a.run(() => patchTask(task.id, body), "Saved.")) onSaved();
  }
  return (
    <tr>
      <td><strong>{task.title}</strong><small>{task.id} · {humanize(task.estimate_source)}</small></td>
      <td><input aria-label={`Duration of ${task.title}`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} style={{ width: 70 }} /></td>
      <td>{initialCost === null ? <small>{formatMinorUnits(task.cost!.amount_minor, task.cost!.currency)} (edit via API)</small>
        : <><input aria-label={`Cost of ${task.title}`} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} style={{ width: 80 }} />{inputToMinor(cost, currency) !== null && <small>{formatMinorUnits(inputToMinor(cost, currency)!, currency)}</small>}</>}</td>
      <td><select multiple aria-label={`Dependencies of ${task.title}`} value={deps} onChange={(e) => setDeps(Array.from(e.target.selectedOptions, (o) => o.value))} size={Math.min(4, Math.max(2, all.length - 1))}>
        {all.filter((t) => t.id !== task.id).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></td>
      <td><StatusBadge status={task.status} /></td>
      <td><Button size="sm" onClick={save} disabled={a.busy}><Save size={12} />Save</Button><ActionMessages error={a.error} notice={a.notice} /></td>
    </tr>
  );
}

function AdjustmentRow({ alt, index, title, currency, onSaved }: { alt: WireAlternative; index: number; title: string; currency: string; onSaved: () => void }) {
  const adj = alt.adjustments[index]!;
  const [days, setDays] = useState(String(adj.add_duration_days ?? 0));
  const initialCost = signedMinorToInput(adj.add_cost_minor ?? 0, currency);
  const [cost, setCost] = useState(initialCost ?? "");
  const a = useLiveAction();
  async function save() {
    const d = /^-?\d{1,4}$/.test(days.trim()) ? Number(days.trim()) : null;
    const m = signedInputToMinor(cost, currency);
    if (d === null || m === null) return void a.run(() => localError(`Enter whole days and an amount in ${moneyUnitLabel(currency)} (negative values reduce the base estimate).`));
    const adjustments = alt.adjustments.map((x, i) => i === index ? { task_id: x.task_id, ...(d !== 0 ? { add_duration_days: d } : {}), ...(m !== 0 ? { add_cost_minor: m } : {}) } : x);
    if (await a.run(() => patchAlternative(alt.id, { adjustments }), "Saved.")) onSaved();
  }
  return (
    <tr>
      <td><strong>{alt.label}</strong><small>{alt.decision_label ?? alt.decision_id}</small></td><td>{title}</td>
      <td><input aria-label={`Extra days for ${alt.label}`} value={days} onChange={(e) => setDays(e.target.value)} style={{ width: 70 }} /></td>
      <td>{initialCost === null ? <small>{formatMinorUnits(adj.add_cost_minor ?? 0, currency)} (edit via API)</small> : <input aria-label={`Extra cost for ${alt.label}`} value={cost} onChange={(e) => setCost(e.target.value)} style={{ width: 80 }} />}</td>
      <td><Button size="sm" onClick={save} disabled={a.busy || initialCost === null}><Save size={12} />Save</Button><ActionMessages error={a.error} notice={a.notice} /></td>
    </tr>
  );
}

function Commitments() {
  const { snapshot } = useOrganization();
  const [nonce, setNonce] = useState(0);
  const list = useLiveAnalytic(fetchCommitments, `commitments:${nonce}`);
  const [supplierId, setSupplierId] = useState("");
  const [stage, setStage] = useState<(typeof STAGES)[number]>("pqc_ready");
  const [date, setDate] = useState("");
  const a = useLiveAction();
  const names = new Map((snapshot?.suppliers ?? []).map((s) => [s.id, s.name]));
  async function add() {
    if (!supplierId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return void a.run(() => localError("Choose a supplier and a committed date."));
    const id = `cm-${supplierId}-${date.replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6)}`.slice(0, 64);
    if (await a.run(() => createCommitment({ id, supplier_id: supplierId, target_stage: stage, committed_date: date, evidence_state: "claimed" }), "Commitment recorded as a supplier claim.")) setNonce((n) => n + 1);
  }
  return (<>
    <span className="eyebrow">Supplier migration commitments (claims, never self-verified)</span>
    {list.status === "error" && <InlineAnalyticError error={list.error} onRetry={list.reload} />}
    {list.status === "ready" && (list.data.length === 0 ? <p className="muted">No commitments recorded.</p> :
      <ul className="live-analytics-list">{list.data.map((c) => <li key={c.id}><span>{names.get(c.supplier_id) ?? c.supplier_id} · {humanize(c.target_stage)} by {c.committed_date}</span><StatusBadge status={c.evidence_state} /></li>)}</ul>)}
    <div className="live-form-row">
      <label className="field"><span>Supplier</span><select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Select…</option>{(snapshot?.suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="field"><span>Target stage</span><select value={stage} onChange={(e) => setStage(e.target.value as (typeof STAGES)[number])}>{STAGES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</select></label>
      <label className="field"><span>Committed date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <Button onClick={add} disabled={a.busy}><CalendarClock size={14} />Record commitment</Button>
    </div>
    <ActionMessages error={a.error} notice={a.notice} />
  </>);
}
