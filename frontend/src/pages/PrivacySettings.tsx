import { useEffect, useState } from "react";
import { Database, KeyRound, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { getApiAdapter } from "../api/adapters";
import { useOrganization } from "../context/OrganizationContext";
import { formatBudget } from "../api/liveMapping";
import { LivePrivacyControls } from "../components/live/LivePrivacyControls";
import { browserStorage, clearLocalMappings } from "../cbom/localMapping";

interface Settings {
  mode: "demo" | "live";
  authorizedDiscovery: boolean;
  sharing: "none" | "summary" | "approved";
  consent: boolean;
  localCbom: boolean;
  retentionDays: number;
  notifications: boolean;
}

const liveModeForced = import.meta.env.VITE_API_MODE === "real";
const isSettingsObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function PrivacySettings() {
  const { snapshot, loading, error } = useOrganization();
  const [settings, setSettings] = useState<Settings>({
    mode: getApiAdapter().mode === "mock" ? "demo" : "live",
    authorizedDiscovery: true,
    sharing: "approved",
    consent: true,
    localCbom: true,
    retentionDays: 365,
    notifications: true,
  });
  const [connectivity, setConnectivity] = useState("Not checked");
  const [resetOpen, setResetOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}");
      if (!isSettingsObject(parsed)) return;
      setSettings((current) => ({
        mode: liveModeForced ? "live" : parsed.mode === "demo" || parsed.mode === "live" ? parsed.mode : current.mode,
        authorizedDiscovery: typeof parsed.authorizedDiscovery === "boolean" ? parsed.authorizedDiscovery : current.authorizedDiscovery,
        sharing: parsed.sharing === "none" || parsed.sharing === "summary" || parsed.sharing === "approved" ? parsed.sharing : current.sharing,
        consent: typeof parsed.consent === "boolean" ? parsed.consent : current.consent,
        localCbom: typeof parsed.localCbom === "boolean" ? parsed.localCbom : current.localCbom,
        retentionDays: typeof parsed.retentionDays === "number" && Number.isFinite(parsed.retentionDays) && parsed.retentionDays >= 1 ? parsed.retentionDays : current.retentionDays,
        notifications: typeof parsed.notifications === "boolean" ? parsed.notifications : current.notifications,
      }));
    } catch { /* retain defaults */ }
  }, []);

  function updateSettings(changes: Partial<Settings>) {
    setSettings((current) => ({ ...current, ...changes }));
    setSaved(false);
  }

  function save() {
    const adapterMode = getApiAdapter().mode === "mock" ? "demo" : "live";
    localStorage.setItem("qshield:settings", JSON.stringify(settings));
    setSaved(true);
    if (settings.mode !== adapterMode) window.location.reload();
  }

  function resetDemo() {
    localStorage.removeItem("qshield:snapshot");
    localStorage.removeItem("qshield:onboarding");
    localStorage.removeItem("qshield:simulation-scenarios");
    localStorage.removeItem("qshield:settings");
    clearLocalMappings(browserStorage()); // saved CBOM source mappings (qshield:cbom-mapping:<sha256>)
    setResetOpen(false);
    window.location.reload();
  }

  async function checkConnectivity() {
    if (settings.mode === "demo") {
      setConnectivity("Demo mode — no live API request");
      return;
    }
    const adapter = getApiAdapter();
    if (adapter.mode !== "real") {
      setConnectivity("Live API unavailable · Live adapter is not configured");
      return;
    }
    if (!adapter.getHealth) {
      setConnectivity("Live API unavailable · Health endpoint pending integration");
      return;
    }
    try {
      const result = await adapter.getHealth();
      setConnectivity(result.data.status === "ok" ? "Live API healthy" : `Live API ${result.data.status}`);
    } catch (cause) {
      setConnectivity(cause instanceof Error ? cause.message : "Live API unavailable");
    }
  }

  if (loading) return <div className="page"><PageHeader title="Privacy & Settings" /><Card className="state-card"><div className="skeleton" /></Card></div>;

  return (
    <div className="page settings-page">
      <PageHeader title="Privacy & Settings" description="Frontend preferences and demo/live separation" actions={<><Badge tone={settings.mode === "demo" ? "warning" : "neutral"}>{settings.mode === "demo" ? "Demo mode" : "Live mode"}</Badge><Button onClick={save}><Save size={14} />Save settings</Button></>} />
      {saved && <div className="apply-banner"><ShieldCheck size={16} /><span>Frontend preferences saved locally. Backend-enforced controls are unchanged.</span></div>}
      <div className="settings-grid">
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Organization</span><h2>Migration constraints</h2></div></div>{error && <p className="scope-note">{error}</p>}<label className="field"><span>Organization</span><input value={snapshot?.organization.name ?? "Unavailable"} readOnly /></label><label className="field"><span>Migration budget</span><input value={snapshot ? snapshot.organization.budget ? formatBudget(snapshot.organization.budget) : "Not configured" : "Unavailable"} readOnly /></label><label className="field"><span>Target deadline</span><input value={snapshot ? snapshot.organization.targetDeadline ?? "Not configured" : "Unavailable"} readOnly /></label><p className="scope-note">Editing constraints remains in Organization Onboarding.</p></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Data mode</span><h2>Demo / Live separation</h2></div><Database size={16} /></div><label className="field"><span>Workspace mode</span><select value={settings.mode} disabled={liveModeForced} onChange={(event) => updateSettings({ mode: event.target.value as Settings["mode"] })}><option value="demo">Demo — fictional deterministic data</option><option value="live">Live — no demo fallback</option></select></label><p className="scope-note">{liveModeForced ? "Live mode is locked by VITE_API_MODE=real." : "Live mode never silently substitutes demo results. Authentication and privileged keys require backend coordination."}</p></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Authorization</span><h2>Discovery and sharing</h2></div><ShieldCheck size={16} /></div><label className="check-field"><input type="checkbox" checked={settings.authorizedDiscovery} onChange={(event) => updateSettings({ authorizedDiscovery: event.target.checked })} /><span><strong>Authorized discovery</strong><small>Permit only explicitly authorized mock/live discovery scope.</small></span></label><label className="field"><span>Data-sharing preference</span><select value={settings.sharing} onChange={(event) => updateSettings({ sharing: event.target.value as Settings["sharing"] })}><option value="none">No sharing</option><option value="summary">Sanitized summaries</option><option value="approved">Approved evidence only</option></select></label><label className="check-field"><input type="checkbox" checked={settings.consent} onChange={(event) => updateSettings({ consent: event.target.checked })} /><span><strong>Explicit consent</strong><small>Require exact-payload approval before sharing.</small></span></label></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Local privacy</span><h2>Processing and retention</h2></div><KeyRound size={16} /></div><label className="check-field"><input type="checkbox" checked={settings.localCbom} onChange={(event) => updateSettings({ localCbom: event.target.checked })} /><span><strong>Local CBOM preview</strong><small>Allow local JSON parsing in Cryptographic Inventory; nothing is uploaded.</small></span></label><label className="field"><span>Retention preference (not enforced)</span><input type="number" min="1" value={settings.retentionDays} onChange={(event) => updateSettings({ retentionDays: Number(event.target.value) })} /></label><label className="check-field"><input type="checkbox" checked={settings.notifications} onChange={(event) => updateSettings({ notifications: event.target.checked })} /><span><strong>Notification preference</strong><small>Saved locally only; notification delivery is not integrated.</small></span></label></Card>
      </div>
      {getApiAdapter().mode === "real" && <LivePrivacyControls />}
      <Card className="connectivity-card"><div className="card-header"><div><span className="eyebrow">API connectivity</span><h2>{connectivity}</h2></div><Button onClick={checkConnectivity}><RefreshCw size={14} />Check status</Button></div><p className="scope-note">No API key is stored in browser local storage or bundled into the frontend. Live mode authenticates through the local dev auth proxy, or a key entered for the current tab only.</p></Card>
      <Card className="reset-card"><div><span className="eyebrow">Demonstration data</span><h2>Reset local demo state</h2><p className="muted">This removes local snapshot, onboarding, scenario and preference overrides. It does not contact or mutate a backend.</p></div><Button variant="secondary" onClick={() => setResetOpen(true)}>Reset demo data</Button></Card>
      {resetOpen && <div className="modal-backdrop" onMouseDown={() => setResetOpen(false)}><Card className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="eyebrow">Explicit confirmation</span><h2>Reset demo data?</h2></div></div><p className="muted">Saved local mock snapshots, scenarios and preferences will be removed.</p><div className="form-footer"><Button variant="ghost" onClick={() => setResetOpen(false)}>Cancel</Button><Button variant="primary" onClick={resetDemo}>Reset demo data</Button></div></Card></div>}
    </div>
  );
}
