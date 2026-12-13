import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { FileJson2, KeyRound, Send, ShieldCheck, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { getApiAdapter } from "../api/adapters";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import {
  CbomApiError, canAuthenticate, clearSessionApiKey, devAuthProxy, getSupplierInventory, listSuppliers, setSessionApiKey,
  submitCbomIngestion, type SupplierOption,
} from "../cbom/api";
import { CBOM_MAX_FILE_BYTES, parseCycloneDxCbom, type CbomParseOutcome } from "../cbom/cyclonedx";
import { browserStorage, clearLocalMappings, listLocalMappings, loadLocalMapping, saveLocalMapping } from "../cbom/localMapping";
import {
  UNPARSED_REASON_LABEL, backendSummaryCounts, inventoryRows, localMappingRows, localParseCounts,
  type IngestionView, type LocalMappingRow, type SupplierInventoryView,
} from "../cbom/viewModel";

type SubmitState = { kind: "idle" } | { kind: "submitting" } | { kind: "done"; ingestion: IngestionView } | { kind: "error"; message: string };

function localCbomEnabled(): boolean {
  try {
    const settings: unknown = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}");
    return typeof settings === "object" && settings !== null && !Array.isArray(settings)
      && "localCbom" in settings && typeof settings.localCbom === "boolean" ? settings.localCbom : true;
  } catch { return false; }
}

const errorText = (err: unknown, fallback: string) => err instanceof CbomApiError || err instanceof Error ? err.message : fallback;

export function CbomIngestion() {
  const live = getApiAdapter().mode === "real";
  const [parsingEnabled] = useState(localCbomEnabled);
  const [keyInput, setKeyInput] = useState("");
  const [connected, setConnected] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [parse, setParse] = useState<CbomParseOutcome | null>(null);
  const [parsing, setParsing] = useState(false);
  const [approved, setApproved] = useState(false);
  const [submit, setSubmit] = useState<SubmitState>({ kind: "idle" });
  const [inventory, setInventory] = useState<SupplierInventoryView | null>(null);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  // Bumped after any save/clear so saved-mapping lookups re-read localStorage.
  const [storageVersion, setStorageVersion] = useState(0);
  const [storageMessage, setStorageMessage] = useState<string | null>(null);

  const loadSuppliers = async () => {
    try {
      setSuppliers(await listSuppliers());
      setConnected(true);
      setConnectError(null);
    } catch (err) {
      if (!devAuthProxy) clearSessionApiKey();
      setConnected(false);
      setSuppliers([]);
      setConnectError(errorText(err, "Unable to load suppliers."));
    }
  };

  useEffect(() => { if (live && canAuthenticate()) void loadSuppliers(); }, [live]);

  useEffect(() => {
    setInventory(null);
    setInventoryError(null);
    if (!live || !connected || !supplierId) return;
    let cancelled = false;
    getSupplierInventory(supplierId)
      .then((inv) => { if (!cancelled) setInventory(inv); })
      .catch((err: unknown) => { if (!cancelled) setInventoryError(errorText(err, "Unable to load the inventory.")); });
    return () => { cancelled = true; };
  }, [live, connected, supplierId, submit.kind]);

  const connect = (event: FormEvent) => {
    event.preventDefault();
    if (!setSessionApiKey(keyInput)) { setConnectError("Enter a Qshield API key (qsk_...)."); return; }
    setKeyInput("");
    void loadSuppliers();
  };

  const disconnect = () => {
    clearSessionApiKey();
    setConnected(false);
    setSuppliers([]);
    setSupplierId("");
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setApproved(false);
    setSubmit({ kind: "idle" });
    if (!file) { setParse(null); return; }
    if (file.size > CBOM_MAX_FILE_BYTES) {
      setParse({ ok: false, code: "file_too_large", message: `The file exceeds the ${CBOM_MAX_FILE_BYTES / (1024 * 1024)} MB limit.` });
      return;
    }
    setParsing(true);
    try {
      setParse(await parseCycloneDxCbom({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }));
    } catch {
      setParse({ ok: false, code: "invalid_structure", message: "The file could not be read." });
    } finally {
      setParsing(false);
    }
  };

  const submitApproved = async () => {
    if (!parse?.ok || !approved || !supplierId) return;
    setSubmit({ kind: "submitting" });
    try {
      setSubmit({ kind: "done", ingestion: await submitCbomIngestion(supplierId, parse.request) });
    } catch (err) {
      setSubmit({ kind: "error", message: errorText(err, "Submission failed.") });
    }
  };

  const request = parse?.ok ? parse.request : null;
  const canSubmit = live && connected && supplierId !== "" && request !== null && approved && submit.kind !== "submitting";
  const results = submit.kind === "done" ? submit.ingestion.results : inventory?.results ?? [];
  const shownIngestion = submit.kind === "done" ? submit.ingestion : inventory?.ingestion ?? null;
  const matchTo = shownIngestion ? { sha256: shownIngestion.artifact.sha256, results } : null;
  void storageVersion;
  const storage = browserStorage();
  const savedForParsed = parse?.ok ? loadLocalMapping(storage, parse.request.artifact.sha256) : null;
  // Without a parsed file, a mapping saved earlier for the shown ingestion's file is used (same digest only).
  const savedForIngestion = !parse?.ok && shownIngestion ? loadLocalMapping(storage, shownIngestion.artifact.sha256) : null;
  const mapping = parse?.ok
    ? localMappingRows(parse.local, parse.request.artifact.sha256, matchTo)
    : savedForIngestion ? localMappingRows(savedForIngestion.entries, savedForIngestion.sha256, matchTo) : [];
  const savedCount = listLocalMappings(storage).length;

  const saveMapping = () => {
    if (!parse?.ok) return;
    const r = saveLocalMapping(storage, parse.request.artifact.sha256, parse.local,
      parse.request.artifact.file_name === undefined ? {} : { fileName: parse.request.artifact.file_name });
    setStorageMessage(r.ok ? `Mapping saved in this browser${r.evicted.length ? ` (${r.evicted.length} older mapping removed)` : ""}.`
      : r.reason === "quota_exceeded" ? "Browser storage is full; the mapping was not saved." : "Browser storage is unavailable; the mapping was not saved.");
    setStorageVersion((v) => v + 1);
  };
  const clearMappings = () => {
    const n = clearLocalMappings(storage);
    setStorageMessage(`${n} saved mapping${n === 1 ? "" : "s"} removed from this browser.`);
    setStorageVersion((v) => v + 1);
  };

  return (
    <div className="page">
      <PageHeader
        title="Supplier CBOM Ingestion"
        description="Parse a supplier's CycloneDX 1.6 JSON CBOM in this browser, approve the sanitized payload, and assess the declared algorithms."
        actions={<Badge tone={live ? "neutral" : "warning"}>{live ? "Live API" : "Demo mode: nothing is submitted"}</Badge>}
      />

      {!live && (
        <Card className="settings-card">
          <p className="scope-note">
            Demo mode: you can parse a CBOM locally and inspect the exact sanitized payload, but nothing is submitted,
            assessed or stored, and no results are simulated. Switch to Live in <Link to="/privacy">Privacy Settings</Link> to submit to a Qshield API.
          </p>
        </Card>
      )}

      <div className="settings-grid">
        <Card className="settings-card">
          <div className="card-header"><div><span className="eyebrow">Step 1</span><h2>Connect and select supplier</h2></div><KeyRound size={16} /></div>
          {!live ? <p className="scope-note">Available in Live mode only.</p> : connected ? (
            <>
              <label className="field"><span>Supplier</span>
                <select value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setSubmit({ kind: "idle" }); }}>
                  <option value="">Select a supplier</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.alias} ({s.id})</option>)}
                </select>
              </label>
              {suppliers.length === 0 && <p className="scope-note">No suppliers exist in this organisation. Create the supplier through the API first; Qshield does not create suppliers from a CBOM.</p>}
              {devAuthProxy
                ? <p className="scope-note">Authenticated by the local development server, which holds the API key; the key is not available to this page.</p>
                : <Button variant="ghost" size="sm" onClick={disconnect}>Forget API key</Button>}
            </>
          ) : devAuthProxy ? (
            <p className="scope-note">Connecting through the local development server...</p>
          ) : (
            <form onSubmit={connect}>
              <label className="field"><span>Qshield API key</span>
                <input type="password" autoComplete="off" value={keyInput} onChange={(event) => setKeyInput(event.target.value)} placeholder="qsk_..." />
              </label>
              <p className="scope-note">Kept in memory for this tab only; never stored. Needs graph and evidence read/write permissions.</p>
              <Button type="submit" variant="secondary" size="sm">Connect</Button>
            </form>
          )}
          {connectError && <p className="form-message form-message--error">{connectError}</p>}
        </Card>

        <Card className="import-card">
          <div className="card-header"><div><span className="eyebrow">Step 2</span><h2>Parse CBOM locally</h2></div><FileJson2 size={18} /></div>
          <label className="upload-zone">
            <input type="file" accept=".json,.cdx.json,application/json,application/vnd.cyclonedx+json" onChange={(event) => void onFile(event)} disabled={!parsingEnabled || parsing} />
            <Upload size={18} /><strong>{parsingEnabled ? parsing ? "Parsing..." : "Select CycloneDX 1.6 JSON" : "Local CBOM parsing disabled"}</strong>
            <span>Parsed in this browser · {CBOM_MAX_FILE_BYTES / (1024 * 1024)} MB limit · XML not supported</span>
          </label>
          {!parsingEnabled && <p className="scope-note">Enable Local CBOM preview in Privacy Settings to parse a file in this browser.</p>}
          {parse && !parse.ok && <div className="privacy-preview invalid"><strong>File rejected</strong><p>{parse.message}</p></div>}
          {request && (
            <div className="privacy-preview valid">
              <strong>Parsed locally (not yet assessed)</strong>
              {localParseCounts(request).map((c) => <p key={c.label}>{c.label}: {c.value}</p>)}
              <p>File SHA-256 (computed in this browser): <code>{request.artifact.sha256}</code></p>
            </div>
          )}
        </Card>
      </div>

      {request && (
        <Card className="passport-share">
          <div className="card-header"><div><span className="eyebrow">Step 3</span><h2>Approve the exact payload</h2></div><ShieldCheck size={16} /></div>
          <p className="scope-note">
            Only this sanitized payload would be sent. The raw CBOM, component names other than algorithm identifiers,
            bom-refs (sent as SHA-256 hashes), certificates, protocol details and key material stay in this browser.
          </p>
          {request.unparsed.length > 0 && (
            <ul>{request.unparsed.map((u) => <li key={u.source_path}><code>{u.source_path}</code>: {UNPARSED_REASON_LABEL[u.reason]}</li>)}</ul>
          )}
          <pre>{JSON.stringify(request, null, 2)}</pre>
          <label className="approval-check">
            <input type="checkbox" checked={approved} disabled={!live} onChange={(event) => { setApproved(event.target.checked); setSubmit({ kind: "idle" }); }} />
            <span>Approve sending this exact sanitized payload{supplierId ? ` for supplier ${supplierId}` : ""}</span>
          </label>
          <Button variant="primary" disabled={!canSubmit} onClick={() => void submitApproved()}>
            <Send size={14} />{submit.kind === "submitting" ? "Submitting..." : "Submit for assessment"}
          </Button>
          {live && !supplierId && <p className="scope-note">Select a supplier before submitting.</p>}
          {submit.kind === "error" && <p className="form-message form-message--error">{submit.message}</p>}
          {submit.kind === "done" && <p className="form-message form-message--success">Stored as ingestion {submit.ingestion.id}; evidence {submit.ingestion.evidence_id} (claimed, unverified).</p>}
        </Card>
      )}

      {(request || savedForIngestion || savedCount > 0) && (
        <Card className="table-card local-mapping-card">
          <div className="card-header"><div><span className="eyebrow">Local source mapping</span><h2>Component mapping (this browser only)</h2></div></div>
          <p className="scope-note">
            Local IDs (component-01, ...) are assigned in this browser in the file's order and are never sent. They are not the
            server's asset or component IDs. Names and bom-refs come from the file as declared by the supplier; a mapping does
            not prove that an algorithm is deployed or correctly implemented. Results are matched by source path, and only
            when the shown ingestion was made from this exact file (same SHA-256). Selecting the same file again reproduces the same IDs.
          </p>
          <p className="scope-note">
            {parse?.ok
              ? savedForParsed ? `Saved in this browser on ${savedForParsed.saved_at} for this file's SHA-256.` : "Not saved: this mapping is in memory only and is lost on reload."
              : savedForIngestion ? `Showing the mapping saved in this browser on ${savedForIngestion.saved_at} for the shown ingestion's file.` : "Select a CBOM file to build its mapping."}
            {" "}Saving stores only this table (IDs, paths, names, bom-refs, algorithm tokens and declared parameters) in this
            browser's local storage, keyed by the file's SHA-256; never the file itself or any key material.
          </p>
          <div className="form-footer">
            {parse?.ok && <Button variant="secondary" size="sm" onClick={saveMapping}>{savedForParsed ? "Save again" : "Save mapping in this browser"}</Button>}
            {savedCount > 0 && <Button variant="ghost" size="sm" onClick={clearMappings}>Clear saved mappings ({savedCount})</Button>}
          </div>
          {storageMessage && <p className="form-message">{storageMessage}</p>}
          {(request || savedForIngestion) && <MappingTable rows={mapping} />}
        </Card>
      )}

      {live && connected && supplierId && (
        <Card className="table-card inventory-table-card">
          <div className="card-header"><div><span className="eyebrow">Step 4</span><h2>Supplier cryptographic inventory</h2></div></div>
          {inventoryError && <p className="form-message form-message--error">{inventoryError}</p>}
          {shownIngestion ? (
            <>
              <p className="scope-note">
                {inventory?.statement ?? "Supplier-declared inventory: not proof of deployment, observed use or a verified implementation."}
                {" "}Ingestion {shownIngestion.id}, received {shownIngestion.received_at}, ruleset {shownIngestion.ruleset.version}
                {" "}(standards status as of {shownIngestion.ruleset.standards_status_as_of}). {shownIngestion.integrity.statement}
              </p>
              <div className="metric-grid">
                {backendSummaryCounts(shownIngestion.summary).map((c) => (
                  <div className="metric-card card" key={c.label}><span className="metric-label">{c.label}</span><div className="metric-value">{c.value}</div></div>
                ))}
              </div>
              <table>
                <thead><tr><th>Algorithm</th><th>Declared</th><th>Status</th><th>Classification</th><th>Priority</th><th>Explanation</th><th>Recommended action</th><th>Source</th></tr></thead>
                <tbody>
                  {inventoryRows(results).map((row) => (
                    <tr key={row.key}>
                      <td><strong>{row.algorithm}</strong></td><td>{row.declared}</td>
                      <td><Badge tone={row.statusTone}>{row.status}</Badge></td><td>{row.classification}</td><td>{row.priority}</td>
                      <td>{row.explanation}</td><td>{row.action}</td><td>{row.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : !inventoryError && (
            <div className="table-empty"><h3>No CBOM ingested for this supplier</h3><p>No inventory is not evidence of safety: it means no declaration has been received.</p></div>
          )}
        </Card>
      )}
    </div>
  );
}

function MappingTable({ rows }: { rows: LocalMappingRow[] }) {
  if (rows.length === 0) return <p className="scope-note">This file contains no cryptographic-asset components.</p>;
  return (
    <div className="responsive-table">
      <table className="local-mapping-table">
        <thead><tr><th>Local ID</th><th>Original name</th><th>Source path</th><th>BOM reference</th><th>Algorithm</th><th>Key parameters</th><th>Assessment</th></tr></thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.localId}>
              <td><code>{m.localId}</code></td>
              <td className="mapping-wrap">{m.name}{m.nameTruncated && <small> (first 200 characters)</small>}</td>
              <td className="mapping-wrap"><code>{m.sourcePath}</code></td>
              <td className="mapping-wrap">{m.bomRef === "Not provided" ? <span className="live-muted">Not provided</span> : <code>{m.bomRef}</code>}
                {m.bomRefDuplicate && <small className="form-message--error"> Duplicate bom-ref in this file</small>}</td>
              <td>{m.algorithm}</td>
              <td>{m.keyParameters}</td>
              <td><Badge tone={m.assessmentTone}>{m.assessment}</Badge></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
