import { useState, type ChangeEvent } from "react";
import { FileUp, PlugZap, ScanSearch, ShieldCheck, ShieldOff } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError } from "../../api/liveAnalyticsApi";
import { createAuthorization, fetchAdapters, fetchAuthorizations, fetchJobs, importReport, revokeAuthorization } from "../../api/livePhase03Api";
import { daysInput } from "../../api/livePhase03";
import { parseCycloneDxCbom, type CbomIngestionRequest } from "../../cbom/cyclonedx";
import { humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, LiveSection, PanelError, StatusBadge, shortDate, useLiveAction } from "./Phase03Kit";

const localError = (message: string): Promise<never> => Promise.reject(new LiveAnalyticsError("invalid", message));
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Live External Discovery: QShield never scans networks. An administrator records an explicit authorization
 * (scope, source, expiry, attestation), then imports a scanner report that the browser parses and sanitizes
 * locally; only the sanitized payload, shown before submission, is sent.
 */
export function LiveDiscovery() {
  const { snapshot } = useOrganization();
  const [nonce, setNonce] = useState(0);
  const refresh = () => setNonce((n) => n + 1);
  const adapters = useLiveAnalytic(fetchAdapters, "adapters");
  const auths = useLiveAnalytic(fetchAuthorizations, `auths:${nonce}`);
  const jobs = useLiveAnalytic(fetchJobs, `jobs:${nonce}`);
  const suppliers = snapshot?.suppliers ?? [];
  const names = new Map(suppliers.map((s) => [s.id, s.name]));

  const [scope, setScope] = useState<string[]>([]);
  const [days, setDays] = useState("30");
  const [statement, setStatement] = useState("");
  const [attest, setAttest] = useState(false);
  const auth = useLiveAction();

  const [authId, setAuthId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [payload, setPayload] = useState<{ name: string; request: CbomIngestionRequest } | null>(null);
  const [approved, setApproved] = useState(false);
  const imp = useLiveAction();
  const active = auths.status === "ready" ? auths.data.filter((a) => a.status === "active") : [];
  const chosenAuth = active.find((a) => a.id === authId);

  async function authorize() {
    const d = daysInput(days, 1, 365);
    if (scope.length === 0 || d === null || !attest) { await auth.run(() => localError("Select the suppliers in scope, an expiry of 1–365 days, and confirm the attestation.")); return; }
    const out = await auth.run(() => createAuthorization({ id: newId("auth"), supplier_ids: scope, sources: ["cyclonedx_cbom_1_6"], expires_in_days: d, attestation: true, ...(statement.trim() ? { statement: statement.trim() } : {}) }), "Authorization recorded (with a consent record).");
    if (out) { setScope([]); setAttest(false); setStatement(""); refresh(); }
  }
  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setPayload(null); setApproved(false);
    if (!file) return;
    const out = await parseCycloneDxCbom({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }); // parsed locally
    if (!out.ok) { await imp.run(() => localError(`The report was rejected locally (${humanize(out.code)}). Nothing was sent.`)); return; }
    imp.reset();
    setPayload({ name: file.name, request: out.request });
  }
  async function submit() {
    if (!chosenAuth || !supplierId || !payload || !approved) { await imp.run(() => localError("Choose an active authorization, a supplier in its scope, a parsed report, and approve the payload.")); return; }
    const out = await imp.run(() => importReport({ id: newId("job"), authorization_id: chosenAuth.id, supplier_id: supplierId, source: "cyclonedx_cbom_1_6", report: payload.request }), "Imported as declared evidence. Reassessment runs automatically.");
    if (out) { setPayload(null); setApproved(false); }
    refresh();
  }

  return (
    <div className="page">
      <PageHeader title="External Discovery" description="Authorized import of scanner reports. QShield does not scan, probe or connect to any network or organization."
        actions={<><Badge tone="success">Live</Badge><Badge tone="neutral">No network scanning</Badge></>} />

      <LiveSection eyebrow="Scanner adapters" title="Connected sources" icon={<PlugZap size={16} />}>
        {adapters.status === "loading" && <div className="skeleton" />}
        {adapters.status === "error" && <PanelError state={adapters} need="discovery:request" />}
        {adapters.status === "ready" && <ul className="live-analytics-list">{adapters.data.map((a) => <li key={a.id}><span><strong>{a.name}</strong> · {a.input_format}<br /><small className="muted">{a.statement}</small></span><Badge tone={a.status === "available" ? "success" : "neutral"}>{a.status === "available" ? "Available" : "Not connected"}</Badge></li>)}</ul>}
      </LiveSection>

      <div className="live-two">
        <LiveSection eyebrow="Step 1" title="Record an authorization" icon={<ShieldCheck size={16} />}>
          <span className="eyebrow">Suppliers in scope</span>
          <div className="live-checks">{suppliers.map((s) => <label key={s.id}><input type="checkbox" checked={scope.includes(s.id)} onChange={(e) => setScope((c) => e.target.checked ? [...c, s.id] : c.filter((x) => x !== s.id))} />{s.name}</label>)}</div>
          <div className="live-form-row">
            <label className="field"><span>Source</span><select disabled value="cyclonedx_cbom_1_6"><option value="cyclonedx_cbom_1_6">CycloneDX 1.6 CBOM report</option></select></label>
            <label className="field"><span>Expires in (days)</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
          </div>
          <label className="field"><span>Basis (optional, e.g. own estate, signed agreement)</span><input maxLength={200} value={statement} onChange={(e) => setStatement(e.target.value)} /></label>
          <label className="approval-check"><input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} />I confirm we are authorized to analyse these systems' reports, and that the reports come from systems we own or are permitted to assess.</label>
          <div className="live-buttons"><Button variant="primary" onClick={authorize} disabled={auth.busy}><ShieldCheck size={14} />Record authorization</Button></div>
          <ActionMessages error={auth.error} notice={auth.notice} />
        </LiveSection>

        <LiveSection eyebrow="Step 2" title="Import an authorized report" icon={<FileUp size={16} />}>
          {auths.status === "error" ? <PanelError state={auths} need="discovery:request" /> : <>
            <div className="live-form-row">
              <label className="field"><span>Authorization</span><select value={authId} onChange={(e) => { setAuthId(e.target.value); setSupplierId(""); }}><option value="">Select…</option>{active.map((a) => <option key={a.id} value={a.id}>{a.id} (until {shortDate(a.expires_at)})</option>)}</select></label>
              <label className="field"><span>Supplier</span><select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={!chosenAuth}><option value="">Select…</option>{chosenAuth?.supplier_ids.map((id) => <option key={id} value={id}>{names.get(id) ?? id}</option>)}</select></label>
            </div>
            <label className="button button--secondary button--md"><FileUp size={14} />Choose CycloneDX 1.6 file (parsed in this browser)<input type="file" accept="application/json,.json" hidden onChange={pick} /></label>
            {payload && <>
              <p className="muted">Exact outgoing payload ({payload.request.components.length} algorithm components from {payload.name.slice(0, 80)}). The raw file stays in this browser.</p>
              <pre className="live-json">{JSON.stringify(payload.request, null, 2)}</pre>
              <label className="approval-check"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />I approve sending exactly this sanitized payload.</label>
            </>}
            <div className="live-buttons"><Button variant="primary" onClick={submit} disabled={imp.busy || !payload}><ScanSearch size={14} />Import report</Button></div>
            <ActionMessages error={imp.error} notice={imp.notice} />
          </>}
        </LiveSection>
      </div>

      <LiveSection eyebrow="Authorizations" title="Recorded authorizations" icon={<ShieldCheck size={16} />}>
        {auths.status === "loading" && <div className="skeleton" />}
        {auths.status === "ready" && (auths.data.length === 0 ? <p className="muted">No authorizations. Imports are refused without one.</p> : (
          <ul className="live-analytics-list">{auths.data.map((a) => <li key={a.id}><span><strong>{a.id}</strong> · {a.supplier_ids.map((id) => names.get(id) ?? id).join(", ")} · until {shortDate(a.expires_at)}{a.statement ? ` · ${a.statement}` : ""}</span>
            <span><StatusBadge status={a.status} /> {a.status === "active" && <RevokeAuth id={a.id} onDone={refresh} />}</span></li>)}</ul>))}
      </LiveSection>

      <LiveSection eyebrow="Jobs" title="Import history" icon={<ScanSearch size={16} />}>
        {jobs.status === "loading" && <div className="skeleton" />}
        {jobs.status === "error" && <PanelError state={jobs} need="discovery:request" />}
        {jobs.status === "ready" && (jobs.data.length === 0 ? <p className="muted">No imports yet.</p> : (
          <div className="responsive-table"><table>
            <thead><tr><th>Job</th><th>Supplier</th><th>Status</th><th>Requested</th><th>Components</th><th>Assurance</th><th>Failure</th></tr></thead>
            <tbody>{jobs.data.map((j) => <tr key={j.job.id}><td>{j.job.id}</td><td>{names.get(j.job.target.id) ?? j.job.target.id}</td><td><StatusBadge status={j.job.status} /></td><td>{shortDate(j.job.requested_at)}</td><td>{j.summary?.extracted ?? "—"}</td><td>{j.evidence_assurance}</td><td>{j.failure ? humanize(j.failure) : "—"}</td></tr>)}</tbody>
          </table></div>))}
        {jobs.status === "ready" && jobs.data[0] && <p className="live-note">{jobs.data[0].statement}</p>}
      </LiveSection>
    </div>
  );
}

function RevokeAuth({ id, onDone }: { id: string; onDone: () => void }) {
  const a = useLiveAction();
  return <><Button size="sm" variant="ghost" disabled={a.busy} onClick={async () => { if (await a.run(() => revokeAuthorization(id))) onDone(); }}><ShieldOff size={12} />Revoke</Button>{a.error && <small className="form-message form-message--error">{a.error}</small>}</>;
}
