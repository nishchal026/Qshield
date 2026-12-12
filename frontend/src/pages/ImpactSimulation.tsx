import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, GitCompareArrows, RotateCcw, Save, Trash2 } from "lucide-react";
import { getApiAdapter } from "../api/adapters";
import type { SimulationResult, SimulationScenario } from "../api/types";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { budgetInMajorUnits } from "../api/liveMapping";

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(value);
}
function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

function isDateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSimulationScenario(value: unknown): value is SimulationScenario {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return "id" in value && typeof value.id === "string"
    && "name" in value && typeof value.name === "string"
    && "supplierId" in value && typeof value.supplierId === "string"
    && "action" in value && (value.action === "retain" || value.action === "upgrade" || value.action === "replace" || value.action === "accelerate")
    && "delayMonths" in value && typeof value.delayMonths === "number" && Number.isFinite(value.delayMonths) && value.delayMonths >= -36 && value.delayMonths <= 36
    && "budgetUsd" in value && typeof value.budgetUsd === "number" && Number.isFinite(value.budgetUsd) && value.budgetUsd >= 0
    && "deadline" in value && typeof value.deadline === "string" && isDateOnly(value.deadline)
    && "assumptions" in value && Array.isArray(value.assumptions) && value.assumptions.every((item: unknown) => typeof item === "string")
    && (!("replacementSupplier" in value) || typeof value.replacementSupplier === "string");
}

export function ImpactSimulation() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [params] = useSearchParams();
  const [form, setForm] = useState<SimulationScenario>({
    id: "scenario-current",
    name: "Helix accelerated upgrade",
    supplierId: params.get("supplier") ?? "sup-helix",
    action: "accelerate",
    delayMonths: 0,
    budgetUsd: 18_500_000,
    deadline: "2028-12-31",
    assumptions: ["Supplier availability remains conditional.", "No application compatibility rework is assumed.", "Replacement qualification is not confirmed."],
  });
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [running, setRunning] = useState(false);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  const [applied, setApplied] = useState(false);
  const [saved, setSaved] = useState<SimulationScenario[]>([]);
  const simulationRunId = useRef(0);

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem("qshield:simulation-scenarios") ?? "[]");
      setSaved(Array.isArray(stored) ? stored.filter(isSimulationScenario) : []);
    } catch { setSaved([]); }
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    simulationRunId.current += 1;
    setResult(null);
    setApplied(false);
    setRunning(false);
    setSimulationError(null);
    setForm((current) => ({
      ...current,
      // Demo heuristic works in USD only; no currency conversion is attempted.
      budgetUsd: budgetInMajorUnits(snapshot.organization.budget, "USD") ?? current.budgetUsd,
      deadline: snapshot.organization.targetDeadline ?? current.deadline,
      supplierId: params.get("supplier") && snapshot.suppliers.some((supplier) => supplier.id === params.get("supplier")) ? params.get("supplier")! : "sup-helix",
    }));
  }, [snapshot, params]);

  async function runSimulation() {
    if (!isSimulationScenario(form) || !form.name.trim()) {
      setSimulationError("Enter a scenario name, a non-negative budget, and a valid target deadline.");
      return;
    }
    const runId = ++simulationRunId.current;
    setRunning(true);
    setApplied(false);
    setSimulationError(null);
    try {
      const adapter = getApiAdapter();
      if (mode === "mock" && adapter.simulateImpact) {
        const response = await adapter.simulateImpact({ ...form, id: `scenario-${Date.now()}` });
        if (simulationRunId.current === runId) setResult(response.data);
      } else {
        setResult(null);
        return;
      }
    } catch (cause) {
      if (simulationRunId.current === runId) {
        setResult(null);
        setSimulationError(cause instanceof Error ? cause.message : "The simulation could not be completed.");
      }
    } finally {
      if (simulationRunId.current === runId) setRunning(false);
    }
  }

  function updateScenario(changes: Partial<SimulationScenario>) {
    simulationRunId.current += 1;
    setForm((current) => ({ ...current, ...changes }));
    setResult(null);
    setRunning(false);
    setApplied(false);
    setSimulationError(null);
  }

  function saveScenario() {
    if (!isSimulationScenario(form) || !form.name.trim()) return;
    const next = [...saved.filter((item) => item.id !== form.id), form];
    setSaved(next);
    localStorage.setItem("qshield:simulation-scenarios", JSON.stringify(next));
  }
  function resetScenario() {
    simulationRunId.current += 1;
    setForm({ id: "scenario-current", name: "Helix accelerated upgrade", supplierId: "sup-helix", action: "accelerate", delayMonths: 0, budgetUsd: budgetInMajorUnits(snapshot?.organization.budget ?? null, "USD") ?? 18_500_000, deadline: snapshot?.organization.targetDeadline ?? "2028-12-31", assumptions: ["Supplier availability remains conditional.", "No application compatibility rework is assumed.", "Replacement qualification is not confirmed."] });
    setResult(null); setRunning(false); setApplied(false); setSimulationError(null);
  }
  function loadScenario(scenario: SimulationScenario) { simulationRunId.current += 1; setForm(scenario); setResult(null); setRunning(false); setApplied(false); setSimulationError(null); }
  function deleteScenario(id: string) {
    const next = saved.filter((item) => item.id !== id);
    setSaved(next); localStorage.setItem("qshield:simulation-scenarios", JSON.stringify(next));
  }

  const compared = useMemo(() => saved.slice(0, 3), [saved]);
  if (loading) return <div className="page"><PageHeader title="Impact Simulation" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Impact Simulation" /><Card className="state-card"><h2>Unable to load simulation inputs</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Impact Simulation" /><Card className="state-card"><h2>No simulation state</h2><p>Complete organization onboarding first.</p></Card></div>;
  const supplier = snapshot.suppliers.find((item) => item.id === form.supplierId);

  return (
    <div className="page simulation-page">
      <PageHeader title="Impact Simulation" description="Compare migration strategies without changing organization state" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Mock Simulation Engine" : "Live integration pending"}</Badge><Button variant="ghost" onClick={resetScenario}><RotateCcw size={14} />Reset</Button></>} />
      {applied && <div className="apply-banner"><CheckCircle2 size={16} /><span>Strategy confirmation recorded for this workspace session. Actual organization state was not changed.</span></div>}
      <div className="simulation-layout">
        <Card className="scenario-panel">
          <div className="card-header"><div><span className="eyebrow">Scenario parameters</span><h2>{form.name}</h2></div></div>
          <label className="field"><span>Scenario name</span><input value={form.name} onChange={(event) => updateScenario({ name: event.target.value })} required /></label>
          <label className="field"><span>Supplier</span><select value={form.supplierId} onChange={(event) => updateScenario({ supplierId: event.target.value })}>{snapshot.suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Strategy</span><select value={form.action} onChange={(event) => updateScenario({ action: event.target.value as SimulationScenario["action"] })}><option value="retain">Retain supplier</option><option value="accelerate">Accelerate migration</option><option value="upgrade">Product / firmware upgrade</option><option value="replace">Replace supplier</option></select></label>
          {form.action === "retain" && <label className="field"><span>Supplier delay (months)</span><input type="number" min="-36" max="36" value={form.delayMonths} onChange={(event) => updateScenario({ delayMonths: Number(event.target.value) })} /></label>}
          {form.action === "replace" && <label className="field"><span>Replacement supplier</span><select value={form.replacementSupplier ?? "alternative-hsm"} onChange={(event) => updateScenario({ replacementSupplier: event.target.value })}><option value="alternative-hsm">Fictional Aurora HSM Group</option><option value="own-migration">In-house redesign option</option></select></label>}
          <label className="field"><span>Budget (USD)</span><input type="number" min="0" value={form.budgetUsd} onChange={(event) => updateScenario({ budgetUsd: Number(event.target.value) })} required /></label>
          <label className="field"><span>Target deadline</span><input type="date" value={form.deadline} onChange={(event) => updateScenario({ deadline: event.target.value })} required /></label>
          <div className="assumption-box"><span className="eyebrow">Assumptions</span>{form.assumptions.map((item) => <p key={item}>{item}</p>)}</div>
          <div className="scenario-actions"><Button variant="primary" onClick={runSimulation} disabled={running || mode === "real"}>{running ? "Calculating..." : mode === "mock" ? "Run simulation" : "Unavailable in live mode"}</Button><Button onClick={saveScenario} disabled={!isSimulationScenario(form) || !form.name.trim()}><Save size={14} />Save</Button></div>
        </Card>

        <div className="simulation-results">
          <div className="baseline-comparison">
            <Card className="comparison-card"><span>Baseline</span><strong>{snapshot.projectedCompletion ? formatDate(snapshot.projectedCompletion) : "Unknown"}</strong><small>{snapshot.projectedCostUsd === null ? "Unknown estimate" : `${formatUsd(snapshot.projectedCostUsd)} estimate`}</small></Card>
            <GitCompareArrows size={18} />
            <Card className="comparison-card comparison-card--simulated"><span>Simulated</span><strong>{result ? formatDate(result.simulatedCompletion) : "Not calculated"}</strong><small>{result ? formatUsd(result.estimatedCostUsd) : "Pending"}</small></Card>
          </div>

          {result ? (
            <>
              <div className="simulation-metrics">
                <Card><span>Additional delay</span><strong>{result.additionalDelayMonths} months</strong></Card>
                <Card><span>Residual exposure</span><Badge tone={result.residualExposure === "reduced" ? "success" : result.residualExposure === "confirmed" ? "danger" : "warning"}>{result.residualExposure}</Badge></Card>
                <Card><span>Deadline</span><Badge tone={result.deadlineFeasible ? "success" : "danger"}>{result.deadlineFeasible ? "Feasible" : "Infeasible"}</Badge></Card>
                <Card><span>Budget</span><Badge tone={result.budgetFeasible ? "success" : "danger"}>{result.budgetFeasible ? "Feasible" : "Infeasible"}</Badge></Card>
              </div>
              <div className="simulation-detail-grid">
                <Card className="simulation-detail"><div className="card-header"><div><span className="eyebrow">Impact scope</span><h2>Affected dependencies</h2></div></div><div className="impact-section"><span>Suppliers</span>{result.affectedSuppliers.map((item) => <Badge key={item} tone="danger">{item}</Badge>)}</div><div className="impact-section"><span>Applications</span>{result.affectedApplications.map((item) => <Badge key={item} tone="warning">{item}</Badge>)}</div><div className="impact-section"><span>Services</span>{result.affectedServices.map((item) => <Badge key={item} tone="danger">{item}</Badge>)}</div></Card>
                <Card className="simulation-detail"><div className="card-header"><div><span className="eyebrow">Critical path</span><h2>Changed dependency path</h2></div></div><div className="critical-path">{result.criticalPath.map((item, index) => <div key={item}><span>{String(index + 1).padStart(2, "0")}</span><strong>{item}</strong></div>)}</div></Card>
              </div>
              <Card className="limitations-card"><div><span className="eyebrow">Evidence confidence</span><Badge tone={result.evidenceConfidence === "medium" ? "warning" : result.evidenceConfidence === "high" ? "success" : "neutral"}>{result.evidenceConfidence}</Badge></div><div>{result.limitations.map((item) => <p key={item}>{item}</p>)}</div></Card>
              <div className="simulation-footer"><span className="demo-disclaimer">Fictional deterministic result · No actual organization state will be changed.</span><Button variant="primary" onClick={() => setConfirmApply(true)} disabled={!result.budgetFeasible && !result.deadlineFeasible}>Apply strategy</Button></div>
            </>
          ) : <Card className="state-card simulation-empty"><h2>{mode === "mock" ? "Run a scenario" : "Impact Simulation unavailable"}</h2><p>{simulationError ?? (mode === "mock" ? "Choose a supplier and strategy, then calculate the deterministic mock impact." : "Live Impact Simulation is pending backend-approved Phase 2 integration.")}</p></Card>}
        </div>
      </div>

      {saved.length > 0 && <Card className="saved-scenarios"><div className="card-header"><div><span className="eyebrow">Saved comparisons</span><h2>Local scenarios</h2></div></div><div className="saved-grid">{compared.map((item) => <div className="saved-row" key={item.id}><div><strong>{item.name}</strong><p>{supplier?.name} · {item.action} · {formatUsd(item.budgetUsd)} budget</p></div><Button size="sm" onClick={() => loadScenario(item)}>Load</Button><button className="icon-button" onClick={() => deleteScenario(item.id)}><Trash2 size={15} /></button></div>)}</div></Card>}
      {confirmApply && <div className="modal-backdrop" onMouseDown={() => setConfirmApply(false)}><Card className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="eyebrow">Explicit confirmation</span><h2>Apply strategy?</h2></div></div><p className="muted">This records confirmation for the simulated strategy only. It will not modify suppliers, migration tasks or the organization deadline.</p><div className="form-footer"><Button variant="ghost" onClick={() => setConfirmApply(false)}>Cancel</Button><Button variant="primary" onClick={() => { setConfirmApply(false); setApplied(true); }}>Confirm strategy</Button></div></Card></div>}
    </div>
  );
}
