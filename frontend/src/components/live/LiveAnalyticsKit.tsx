import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Info, RefreshCw } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { LiveAnalyticsError, fetchPlans, type AnalyticsErrorKind } from "../../api/liveAnalyticsApi";
import { createLatestGuard, type WirePlan } from "../../api/liveIntelligence";

export type AnalyticState<T> =
  | { status: "loading"; data: null; error: null }
  | { status: "error"; data: null; error: string; errorKind?: AnalyticsErrorKind | null }
  | { status: "ready"; data: T; error: null };

const messageOf = (cause: unknown) => cause instanceof LiveAnalyticsError ? cause.message : "The live analysis could not be loaded. No demo data was substituted.";

/**
 * Loads one backend analysis. Re-runs when `key` changes; a response from an older request is discarded (latest
 * request wins), so a slow earlier response can never overwrite a newer one. Errors never fall back to demo data.
 */
export function useLiveAnalytic<T>(load: (() => Promise<T>) | null, key: string): AnalyticState<T> & { reload: () => void } {
  const guard = useRef(createLatestGuard());
  const [state, setState] = useState<AnalyticState<T>>({ status: "loading", data: null, error: null });
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const fn = loadRef.current;
    if (!fn) return;
    const ticket = guard.current.next();
    setState({ status: "loading", data: null, error: null });
    fn().then(
      (data) => { if (guard.current.isCurrent(ticket)) setState({ status: "ready", data, error: null }); },
      (cause) => { if (guard.current.isCurrent(ticket)) setState({ status: "error", data: null, error: messageOf(cause), errorKind: cause instanceof LiveAnalyticsError ? cause.kind : null }); },
    );
  }, [key, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}

/** Plans of the organization; selects the first active plan (else the first plan) by default. */
export function useLivePlans() {
  const plans = useLiveAnalytic(fetchPlans, "plans");
  const [chosen, setChosen] = useState<string>("");
  const list = plans.status === "ready" ? plans.data : [];
  const fallback = list.find((p) => p.status === "active")?.id ?? list[0]?.id ?? "";
  const planId = list.some((p) => p.id === chosen) ? chosen : fallback;
  const plan: WirePlan | undefined = list.find((p) => p.id === planId);
  return { plans, list, planId, plan, setPlanId: setChosen };
}

export function PlanPicker({ list, planId, onChange }: { list: WirePlan[]; planId: string; onChange: (id: string) => void }) {
  if (list.length <= 1) return null;
  return (
    <label className="field live-inline-field"><span>Migration plan</span>
      <select value={planId} onChange={(event) => onChange(event.target.value)}>
        {list.map((p) => <option key={p.id} value={p.id}>{p.name}{p.fictional ? " (fictional)" : ""}</option>)}
      </select>
    </label>
  );
}

export function LiveAnalyticLoading({ title }: { title: string }) {
  return <div className="page"><PageHeader title={title} actions={<Badge tone="success">Live</Badge>} /><Card className="state-card"><div className="skeleton" /><p>Calculating from live backend data…</p></Card></div>;
}

export function LiveAnalyticError({ title, error, onRetry }: { title: string; error: string; onRetry: () => void }) {
  return (
    <div className="page">
      <PageHeader title={title} actions={<Badge tone="danger">Live · no demo fallback</Badge>} />
      <Card className="state-card">
        <AlertTriangle size={22} />
        <h2>Unable to load this analysis</h2>
        <p>{error}</p>
        <div className="form-footer"><Button variant="secondary" onClick={onRetry}><RefreshCw size={14} />Retry</Button></div>
      </Card>
    </div>
  );
}

export function LiveEmpty({ title, heading, children }: { title: string; heading: string; children: ReactNode }) {
  return (
    <div className="page">
      <PageHeader title={title} actions={<Badge tone="success">Live</Badge>} />
      <Card className="state-card"><Info size={22} /><h2>{heading}</h2><p>{children}</p></Card>
    </div>
  );
}

/** Inline (in-page) error for a secondary panel; fixed text, never echoed data. */
export function InlineAnalyticError({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="live-inline-error"><AlertTriangle size={14} /><span>{error}</span>{onRetry && <Button size="sm" variant="ghost" onClick={onRetry}><RefreshCw size={12} />Retry</Button>}</div>
  );
}

export function ExplanationList({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return <ul className="live-explanation">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>;
}

export const humanize = (value: string) => value.replace(/_/g, " ");
