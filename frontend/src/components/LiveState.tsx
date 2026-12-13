import { useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, KeyRound, Lock, RefreshCw } from "lucide-react";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";
import { PageHeader } from "./ui/PageHeader";
import { clearSessionApiKey, devAuthProxy, setSessionApiKey } from "../api/liveClient";
import { useOrganization } from "../context/OrganizationContext";

/**
 * Shown in live mode for features whose backend engine does not exist yet. It states the gap plainly instead of
 * showing fictional calculations as enterprise results; demo mode still renders the illustrative page.
 */
export function LiveUnavailable({ title, feature, phase }: { title: string; feature: string; phase: string }) {
  return (
    <div className="page">
      <PageHeader title={title} actions={<Badge tone="neutral">Live · not yet available</Badge>} />
      <Card className="state-card">
        <Lock size={22} />
        <h2>{feature} is not available in live mode yet</h2>
        <p>
          The backend does not compute this yet (planned for roadmap phase {phase}). No result is shown, and a missing
          result is not evidence of low risk or readiness. Switch to demo mode in Privacy &amp; Settings to see a
          clearly labelled fictional illustration.
        </p>
      </Card>
    </div>
  );
}

/** Route wrapper: demo mode renders the page unchanged; live mode renders LiveUnavailable. */
export function LiveGate({ title, feature, phase, children }: { title: string; feature: string; phase: string; children: ReactNode }) {
  const { mode } = useOrganization();
  return mode === "real" ? <LiveUnavailable title={title} feature={feature} phase={phase} /> : <>{children}</>;
}

/**
 * Route wrapper for pages with a Phase 02 backend engine: live mode renders the live page (backend calculations
 * only), demo mode renders the original illustrative page unchanged.
 */
export function LiveSwitch({ live, children }: { live: ReactNode; children: ReactNode }) {
  const { mode } = useOrganization();
  return mode === "real" ? <>{live}</> : <>{children}</>;
}

/**
 * Load-failure state for live pages. On 401 without the dev auth proxy it offers key entry: the key is held in
 * memory for this tab only (never stored), then the snapshot is re-read. Messages are fixed texts, never echoed data.
 */
export function LiveLoadError({ title, error }: { title: string; error: string }) {
  const { errorKind, reload, mode } = useOrganization();
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState("");

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!setSessionApiKey(key)) { setKeyError("Enter a Qshield API key (qsk_…)."); return; }
    setKey("");
    setKeyError("");
    await reload();
  }

  return (
    <div className="page">
      <PageHeader title={title} actions={<Badge tone={mode === "real" ? "danger" : "warning"}>{mode === "real" ? "Live · no demo fallback" : "Demo"}</Badge>} />
      <Card className="state-card">
        <AlertTriangle size={22} />
        <h2>Unable to load organization data</h2>
        <p>{error}</p>
        {mode === "real" && errorKind === "unauthenticated" && !devAuthProxy && (
          <form className="live-key-form" onSubmit={connect}>
            <label className="field"><span>API key (kept in memory for this tab only)</span>
              <input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder="qsk_…" />
            </label>
            {keyError && <p className="form-message form-message--error">{keyError}</p>}
            <div className="form-footer"><Button type="submit" variant="primary"><KeyRound size={14} />Connect</Button></div>
          </form>
        )}
        {mode === "real" && (
          <div className="form-footer">
            <Button variant="secondary" onClick={() => void reload()}><RefreshCw size={14} />Retry</Button>
            {errorKind === "forbidden" && !devAuthProxy && <Button variant="ghost" onClick={() => { clearSessionApiKey(); void reload(); }}>Use a different key</Button>}
          </div>
        )}
      </Card>
    </div>
  );
}
