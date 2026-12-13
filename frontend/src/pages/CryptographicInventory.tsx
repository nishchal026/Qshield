import { useMemo, useState, type ChangeEvent } from "react";
import { FileJson2, Search, ShieldCheck, Upload, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { LiveLoadError } from "../components/LiveState";
import { LiveInventoryAssessment } from "../components/live/LiveInventoryAssessment";
import type { CryptographicAsset, EvidenceStatus } from "../types/domain";

const toneForStatus = (status: EvidenceStatus) => status === "verified" || status === "confirmed" ? "success" : status === "contradictory" ? "danger" : status === "unknown" ? "neutral" : "warning";
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function CryptographicInventory() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [exposureFilter, setExposureFilter] = useState("all");
  const [selected, setSelected] = useState<CryptographicAsset | null>(null);
  const [importStatus, setImportStatus] = useState<"idle" | "valid" | "invalid" | "empty">("idle");
  const [preview, setPreview] = useState<string[]>([]);
  const [localPreviewEnabled] = useState(() => {
    try {
      const settings: unknown = JSON.parse(localStorage.getItem("qshield:settings") ?? "{}");
      return typeof settings === "object" && settings !== null && !Array.isArray(settings)
        && "localCbom" in settings && typeof settings.localCbom === "boolean"
        ? settings.localCbom
        : true;
    } catch { return false; }
  });

  const assets = useMemo(() => snapshot?.assets ?? [], [snapshot]);
  const suppliers = snapshot?.suppliers ?? [];
  const filtered = assets.filter((asset) => {
    const matchesQuery = `${asset.name} ${asset.algorithm} ${asset.productVersion ?? ""}`.toLowerCase().includes(query.toLowerCase());
    const matchesStatus = statusFilter === "all" || asset.evidenceStatus === statusFilter;
    const matchesExposure = exposureFilter === "all" || asset.exposure === exposureFilter;
    return matchesQuery && matchesStatus && matchesExposure;
  });

  function parseImport(event: ChangeEvent<HTMLInputElement>) {
    if (!localPreviewEnabled) return;
    const file = event.target.files?.[0];
    if (!file) { setImportStatus("empty"); setPreview([]); return; }
    if (file.size > 2_000_000) { setImportStatus("invalid"); setPreview(["File exceeds the 2 MB local validation limit."]); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed: unknown = JSON.parse(String(reader.result));
        if (!isJsonObject(parsed)) throw new Error("CBOM must be a JSON object.");
        const components = Array.isArray(parsed.components) ? parsed.components : [];
        setPreview([
          `Top-level format: ${Array.isArray(parsed.components) ? "components" : "unrecognized object"}`,
          `Components: ${components.length}`,
          "JSON was parsed locally only; schema validation and sharing are unavailable.",
        ]);
        setImportStatus("valid");
      } catch (cause) {
        setImportStatus("invalid");
        setPreview([cause instanceof Error ? cause.message : "Invalid CBOM JSON."]);
      }
    };
    reader.onerror = () => {
      setImportStatus("invalid");
      setPreview(["The selected file could not be read locally."]);
    };
    reader.readAsText(file);
  }

  if (loading) return <div className="page"><PageHeader title="Cryptographic Inventory" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <LiveLoadError title="Cryptographic Inventory" error={error} />;
  if (!snapshot) return <div className="page"><PageHeader title="Cryptographic Inventory" /><Card className="state-card"><h2>No inventory available</h2><p>Complete onboarding or import an approved CBOM.</p></Card></div>;

  return (
    <div className="page">
      <PageHeader title="Cryptographic Inventory" description="CBOM, local scanner and optional CryptoDrishti evidence" actions={<Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Mock Data" : "Live inventory"}</Badge>} />
      {snapshot.source === "live" && <p className="live-note">Live registry of crypto assets, including supplier-declared assets from sanitized CBOM ingestions (declarations, not proof of deployment). The backend assessment of every asset (classification, risk, provenance, evidence freshness) is shown first; the registry table shows stored records, where a recorded quantum-risk level is informational only.{snapshot.live?.collections.cryptoAssets?.truncated ? ` Showing the first ${snapshot.live.maxItemsPerCollection} of ${snapshot.live.collections.cryptoAssets.total} assets.` : ""}</p>}
      {snapshot.source === "live" && <LiveInventoryAssessment refreshKey={snapshot.live?.generatedAt ?? ""} />}
      <div className="inventory-top">
        <Card className="import-card">
          <div className="card-header"><div><span className="eyebrow">CBOM preview</span><h2>Parse locally</h2></div><FileJson2 size={18} /></div>
          <label className="upload-zone">
            <input type="file" accept=".json,application/json" onChange={parseImport} disabled={!localPreviewEnabled} />
            <Upload size={18} /><strong>{localPreviewEnabled ? "Select CBOM JSON" : "Local CBOM preview disabled"}</strong><span>Local JSON parsing only · 2 MB limit</span>
          </label>
          {!localPreviewEnabled && <p className="scope-note">Enable Local CBOM preview in Privacy Settings to parse a file in this browser.</p>}
          {importStatus !== "idle" && (
            <div className={`privacy-preview ${importStatus}`}>
              <strong>{importStatus === "valid" ? "JSON parsed" : importStatus === "invalid" ? "Unable to parse file" : "No file selected"}</strong>
              {preview.map((line) => <p key={line}>{line}</p>)}
            </div>
          )}
        </Card>

        <Card className="scanner-card">
          <div className="card-header"><div><span className="eyebrow">Evidence integrations</span><h2>Existing scanners</h2></div><ShieldCheck size={18} /></div>
          <div className="integration-row"><span><strong>CryptoDrishti</strong><small>Optional local analysis</small></span><Badge tone="neutral">Not connected</Badge></div>
          <div className="integration-row"><span><strong>Existing scanner</strong><small>Import an approved scanner report</small></span><Badge tone="neutral">Unsupported</Badge></div>
          <p className="scope-note">CBOM contents remain local; no scanner or sharing integration is connected.</p>
        </Card>
      </div>

      <Card className="table-card inventory-table-card">
        <div className="table-toolbar">
          <label className="table-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search assets or algorithms..." /></label>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All evidence</option><option>verified</option><option>confirmed</option><option>observed</option><option>claimed</option><option>inferred</option><option>stale</option><option>contradictory</option><option>unknown</option></select>
          <select value={exposureFilter} onChange={(event) => setExposureFilter(event.target.value)}><option value="all">All exposure</option><option value="confirmed">Confirmed</option><option value="potential">Potential</option><option value="unknown">Unknown</option></select>
        </div>
        {assets.length === 0 ? (
          <div className="table-empty"><h3>No cryptographic assets</h3><p>{snapshot.source === "live" ? "No crypto assets are registered for this organization yet. Ingest an approved supplier CBOM or register assets through the API." : "CBOM parsing is preview-only; asset ingestion and scanner connections are not integrated."}</p></div>
        ) : filtered.length === 0 ? (
          <div className="table-empty"><h3>No matching inventory</h3><p>Adjust the search or evidence filters.</p></div>
        ) : (
          <div className="responsive-table">
            <table>
              <thead><tr><th>Asset</th><th>Algorithm</th><th>Purpose</th><th>Key size</th><th>Supplier</th><th>Product version</th><th>Exposure</th><th>Evidence</th></tr></thead>
              <tbody>
                {filtered.map((asset) => {
                  const supplier = suppliers.find((item) => item.id === asset.supplierId);
                  return (
                    <tr key={asset.id} onClick={() => setSelected(asset)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(asset); } }} tabIndex={0} aria-label={`View ${asset.name} details`} className="clickable-row">
                      <td><strong>{asset.name}</strong><small>{asset.assetType}</small></td>
                      <td>{asset.algorithm}</td><td>{asset.purpose ?? "Unknown"}</td><td>{asset.keySize ? `${asset.keySize}-bit` : "Unknown"}</td>
                      <td>{supplier?.name ?? "Unknown"}</td><td>{asset.productVersion ?? "Unknown"}</td>
                      <td><Badge tone={asset.exposure === "confirmed" ? "danger" : asset.exposure === "potential" ? "warning" : "neutral"}>{asset.exposure ?? "unknown"}</Badge></td>
                      <td><Badge tone={toneForStatus(asset.evidenceStatus)}>{asset.evidenceStatus}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected && (
        <aside className="drawer" aria-label="Asset details">
          <div className="drawer-header"><div><span className="eyebrow">Asset details</span><h2>{selected.name}</h2></div><button className="icon-button" aria-label="Close asset details" onClick={() => setSelected(null)}><X size={18} /></button></div>
          <div className="drawer-section"><span>Algorithm</span><strong>{selected.algorithm}</strong></div>
          <div className="drawer-section"><span>Purpose</span><strong>{selected.purpose ?? "Unknown"}</strong></div>
          <div className="drawer-section"><span>Evidence status</span><Badge tone={toneForStatus(selected.evidenceStatus)}>{selected.evidenceStatus}</Badge></div>
          <div className="drawer-section"><span>Exposure</span><strong>{selected.exposure ?? "Unknown"}</strong></div>
          {selected.curve && <div className="drawer-section"><span>Curve / parameter set</span><strong>{selected.curve}</strong></div>}
          {snapshot.source === "live" && <div className="drawer-section"><span>Recorded quantum risk</span><strong>{selected.quantumRiskLevel ?? "Not recorded"}</strong></div>}
          <div className="drawer-section"><span>Expiration</span><strong>{selected.expiresAt ?? "Unknown"}</strong></div>
        </aside>
      )}
      {selected && <button className="drawer-backdrop" aria-label="Close asset details" onClick={() => setSelected(null)} />}
    </div>
  );
}
