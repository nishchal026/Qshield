import { useCallback, useState, type ReactNode } from "react";
import { Badge } from "../ui/Badge";
import { Card } from "../ui/Card";
import { LiveAnalyticsError } from "../../api/liveAnalyticsApi";
import { statusTone } from "../../api/livePhase03";
import { InlineAnalyticError, humanize } from "./LiveAnalyticsKit";
import type { AnalyticsErrorKind } from "../../api/liveAnalyticsApi";

const messageOf = (cause: unknown) => cause instanceof LiveAnalyticsError ? cause.message : "The action failed. Nothing was changed.";

/** One user action against the live API: busy flag, fixed-text error, and an optional success message. */
export function useLiveAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | null> => {
    setBusy(true); setError(""); setNotice("");
    try {
      const out = await fn();
      if (success) setNotice(success);
      return out;
    } catch (cause) {
      setError(messageOf(cause));
      return null;
    } finally { setBusy(false); }
  }, []);
  const reset = useCallback(() => { setError(""); setNotice(""); }, []);
  return { busy, error, notice, run, reset };
}

export function ActionMessages({ error, notice }: { error: string; notice: string }) {
  return <>{error && <p className="form-message form-message--error" role="alert">{error}</p>}{notice && <p className="form-message form-message--success" role="status">{notice}</p>}</>;
}

/** Saves text the user chose to export as a local file (never uploaded anywhere). */
export function downloadText(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone(status)}>{humanize(status)}</Badge>;
}

export function LiveSection({ eyebrow, title, icon, children, actions }: { eyebrow: string; title: string; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <Card className="overview-card">
      <div className="card-header live-card-header"><div><span className="eyebrow">{eyebrow}</span><h2>{title}</h2></div>{actions ?? icon}</div>
      {children}
    </Card>
  );
}

export const shortDate = (iso: string | null | undefined) => iso ? iso.slice(0, 10) : "—";

/**
 * Error for one panel of a two-sided page. A 403 here is expected (e.g. an enterprise key on a supplier panel), so it
 * is shown as a neutral note naming the permission instead of an alarm; any other failure is shown as an error.
 */
export function PanelError({ state, need }: { state: { error: string | null; errorKind?: AnalyticsErrorKind | null; reload: () => void }; need: string }) {
  if (state.errorKind === "forbidden") return <p className="muted">Not available for this API key (needs {need}).</p>;
  return <InlineAnalyticError error={state.error ?? ""} onRetry={state.reload} />;
}
