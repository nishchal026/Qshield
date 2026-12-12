import { useEffect, useState } from "react";
import { Database, KeyRound, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { getApiAdapter } from "../api/adapters";
import { useOrganization } from "../context/OrganizationContext";

interface Settings {
  mode: "demo" | "live";
  authorizedDiscovery: boolean;
  sharing: "none" | "summary" | "approved";
  consent: boolean;
  localCbom: boolean;
  retentionDays: number;
  notifications: boolean;
}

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
  const [connectivity, setConnectivity] = useState("Pending integration");
  const [resetOpen, setResetOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}") as Partial<Settings>;
      setSettings((current) => ({ ...current, ...stored }));
    } catch { /* retain defaults */ }
  }, []);

  function save() {
    localStorage.setItem("qshield:settings", JSON.stringify(settings));
    setSaved(true);
    window.location.reload();
  }

  function resetDemo() {
    localStorage.removeItem("qshield:snapshot");
    localStorage.removeItem("qshield:onboarding");
    localStorage.removeItem("qshield:simulation-scenarios");
    localStorage.removeItem("qshield:settings");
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
  if (error) return <div className="page"><PageHeader title="Privacy & Settings" /><Card className="state-card"><h2>Unable to load settings</h2><p>{error}</p></Card></div>;

  return (
    <div className="page settings-page">
      <PageHeader title="Privacy & Settings" description="Frontend preferences and demo/live separation" actions={<><Badge tone={settings.mode === "demo" ? "warning" : "neutral"}>{settings.mode === "demo" ? "Demo mode" : "Live mode"}</Badge><Button onClick={save}><Save size={14} />Save settings</Button></>} />
      {saved && <div className="apply-banner"><ShieldCheck size={16} /><span>Frontend preferences saved locally. Backend-enforced controls are unchanged.</span></div>}
      <div className="settings-grid">
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Organization</span><h2>Migration constraints</h2></div></div><label className="field"><span>Organization</span><input value={snapshot?.organization.name ?? "Unknown"} readOnly /></label><label className="field"><span>Budget (USD)</span><input type="number" value={snapshot?.organization.budgetUsd ?? 0} readOnly /></label><label className="field"><span>Target deadline</span><input type="date" value={snapshot?.organization.targetDeadline ?? ""} readOnly /></label><p className="scope-note">Editing constraints remains in Organization Onboarding.</p></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Data mode</span><h2>Demo / Live separation</h2></div><Database size={16} /></div><label className="field"><span>Workspace mode</span><select value={settings.mode} onChange={(event) => setSettings({ ...settings, mode: event.target.value as Settings["mode"] })}><option value="demo">Demo — fictional deterministic data</option><option value="live">Live — no demo fallback</option></select></label><p className="scope-note">Live mode never silently substitutes demo results. Authentication and privileged keys require backend coordination.</p></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Authorization</span><h2>Discovery and sharing</h2></div><ShieldCheck size={16} /></div><label className="check-field"><input type="checkbox" checked={settings.authorizedDiscovery} onChange={(event) => setSettings({ ...settings, authorizedDiscovery: event.target.checked })} /><span><strong>Authorized discovery</strong><small>Permit only explicitly authorized mock/live discovery scope.</small></span></label><label className="field"><span>Data-sharing preference</span><select value={settings.sharing} onChange={(event) => setSettings({ ...settings, sharing: event.target.value as Settings["sharing"] })}><option value="none">No sharing</option><option value="summary">Sanitized summaries</option><option value="approved">Approved evidence only</option></select></label><label className="check-field"><input type="checkbox" checked={settings.consent} onChange={(event) => setSettings({ ...settings, consent: event.target.checked })} /><span><strong>Explicit consent</strong><small>Require exact-payload approval before sharing.</small></span></label></Card>
        <Card className="settings-card"><div className="card-header"><div><span className="eyebrow">Local privacy</span><h2>Processing and retention</h2></div><KeyRound size={16} /></div><label className="check-field"><input type="checkbox" checked={settings.localCbom} onChange={(event) => setSettings({ ...settings, localCbom: event.target.checked })} /><span><strong>Local CBOM preview</strong><small>Validate and preview CBOM JSON locally before approval.</small></span></label><label className="field"><span>Evidence retention (days)</span><input type="number" min="1" value={settings.retentionDays} onChange={(event) => setSettings({ ...settings, retentionDays: Number(event.target.value) })} /></label><label className="check-field"><input type="checkbox" checked={settings.notifications} onChange={(event) => setSettings({ ...settings, notifications: event.target.checked })} /><span><strong>Notification preferences</strong><small>Show mock action and evidence notifications.</small></span></label></Card>
      </div>
      <Card className="connectivity-card"><div className="card-header"><div><span className="eyebrow">API connectivity</span><h2>{connectivity}</h2></div><Button onClick={checkConnectivity}><RefreshCw size={14} />Check status</Button></div><p className="scope-note">No privileged API key is stored in browser JavaScript or local storage. Protected endpoints require backend-approved authentication coordinated with Nishchal.</p></Card>
      <Card className="reset-card"><div><span className="eyebrow">Demonstration data</span><h2>Reset local demo state</h2><p className="muted">This removes local snapshot, onboarding, scenario and preference overrides. It does not contact or mutate a backend.</p></div><Button variant="secondary" onClick={() => setResetOpen(true)}>Reset demo data</Button></Card>
      {resetOpen && <div className="modal-backdrop" onMouseDown={() => setResetOpen(false)}><Card className="modal" onMouseDown={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="eyebrow">Explicit confirmation</span><h2>Reset demo data?</h2></div></div><p className="muted">Saved local mock snapshots, scenarios and preferences will be removed.</p><div className="form-footer"><Button variant="ghost" onClick={() => setResetOpen(false)}>Cancel</Button><Button variant="primary" onClick={resetDemo}>Reset demo data</Button></div></Card></div>}
    </div>
  );
}
