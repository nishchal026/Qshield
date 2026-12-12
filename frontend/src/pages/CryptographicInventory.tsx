import { useMemo, useState, type ChangeEvent } from "react";
import { FileJson2, Search, ShieldCheck, Upload, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import type { CryptographicAsset, EvidenceStatus } from "../types/domain";

const toneForStatus = (status: EvidenceStatus) => status === "verified" || status === "confirmed" ? "success" : status === "contradictory" ? "danger" : status === "unknown" ? "neutral" : "warning";

export function CryptographicInventory() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [exposureFilter, setExposureFilter] = useState("all");
  const [selected, setSelected] = useState<CryptographicAsset | null>(null);
  const [importStatus, setImportStatus] = useState<"idle" | "valid" | "invalid" | "empty">("idle");
  const [preview, setPreview] = useState<string[]>([]);
  const [approved, setApproved] = useState(false);

  const assets = useMemo(() => snapshot?.assets ?? [], [snapshot]);
  const suppliers = snapshot?.suppliers ?? [];
  const filtered = assets.filter((asset) => {
    const matchesQuery = `${asset.name} ${asset.algorithm} ${asset.productVersion ?? ""}`.toLowerCase().includes(query.toLowerCase());
    const matchesStatus = statusFilter === "all" || asset.evidenceStatus === statusFilter;
    const matchesExposure = exposureFilter === "all" || asset.exposure === exposureFilter;
    return matchesQuery && matchesStatus && matchesExposure;
  });

  function validateImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) { setImportStatus("empty"); setPreview([]); return; }
    if (file.size > 2_000_000) { setImportStatus("invalid"); setPreview(["File exceeds the 2 MB local validation limit."]); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== "object") throw new Error("CBOM must be a JSON object.");
        const components = Array.isArray(parsed.components) ? parsed.components : [];
        setPreview([
          `Top-level format: ${Array.isArray(parsed.components) ? "components" : "detected object"}`,
          `Components: ${components.length}`,
          `Raw confidential fields remain in this browser until approval is granted.`,
        ]);
        setImportStatus("valid");
        setApproved(false);
      } catch (cause) {
        setImportStatus("invalid");
        setPreview([cause instanceof Error ? cause.message : "Invalid CBOM JSON."]);
      }
    };
    reader.readAsText(file);
  }

  if (loading) return <div className="page"><PageHeader title="Cryptographic Inventory" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Cryptographic Inventory" /><Card className="state-card"><h2>Unable to load inventory</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Cryptographic Inventory" /><Card className="state-card"><h2>No inventory available</h2><p>Complete onboarding or import an approved CBOM.</p></Card></div>;

  return (
    <div className="page">
      <PageHeader title="Cryptographic Inventory" description="CBOM, local scanner and optional CryptoDrishti evidence" actions={<Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Mock Data" : "Live Data"}</Badge>} />
      <div className="inventory-top">
        <Card className="import-card">
          <div className="card-header"><div><span className="eyebrow">CBOM import</span><h2>Validate locally</h2></div><FileJson2 size={18} /></div>
          <label className="upload-zone">
            <input type="file" accept=".json,application/json" onChange={validateImport} />
            <Upload size={18} /><strong>Select CBOM JSON</strong><span>Local validation only · 2 MB limit</span>
          </label>
          {importStatus !== "idle" && (
            <div className={`privacy-preview ${importStatus}`}>
              <strong>{importStatus === "valid" ? "Validation passed" : importStatus === "invalid" ? "Validation failed" : "No file selected"}</strong>
              {preview.map((line) => <p key={line}>{line}</p>)}
              {importStatus === "valid" && (
                <label className="approval-check"><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} /><span>Approve sanitized summary sharing only</span></label>
              )}
            </div>
          )}
        </Card>

        <Card className="scanner-card">
          <div className="card-header"><div><span className="eyebrow">Evidence integrations</span><h2>Existing scanners</h2></div><ShieldCheck size={18} /></div>
          <div className="integration-row"><span><strong>CryptoDrishti</strong><small>Optional local analysis</small></span><Badge tone="neutral">Not connected</Badge></div>
          <div className="integration-row"><span><strong>Existing scanner</strong><small>Import an approved scanner report</small></span><Badge tone="neutral">Unsupported</Badge></div>
          <p className="scope-note">No raw source or confidential CBOM content is sent until a user approves a sanitized summary.</p>
        </Card>
      </div>

      <Card className="table-card inventory-table-card">
        <div className="table-toolbar">
          <label className="table-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search assets or algorithms..." /></label>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All evidence</option><option>verified</option><option>confirmed</option><option>observed</option><option>inferred</option><option>contradictory</option><option>unknown</option></select>
          <select value={exposureFilter} onChange={(event) => setExposureFilter(event.target.value)}><option value="all">All exposure</option><option value="confirmed">Confirmed</option><option value="potential">Potential</option><option value="unknown">Unknown</option></select>
        </div>
        {assets.length === 0 ? (
          <div className="table-empty"><h3>No cryptographic assets</h3><p>Import an approved CBOM or connect an existing scanner.</p></div>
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
                    <tr key={asset.id} onClick={() => setSelected(asset)} className="clickable-row">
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
          <div className="drawer-header"><div><span className="eyebrow">Asset details</span><h2>{selected.name}</h2></div><button className="icon-button" onClick={() => setSelected(null)}><X size={18} /></button></div>
          <div className="drawer-section"><span>Algorithm</span><strong>{selected.algorithm}</strong></div>
          <div className="drawer-section"><span>Purpose</span><strong>{selected.purpose ?? "Unknown"}</strong></div>
          <div className="drawer-section"><span>Evidence status</span><Badge tone={toneForStatus(selected.evidenceStatus)}>{selected.evidenceStatus}</Badge></div>
          <div className="drawer-section"><span>Exposure</span><strong>{selected.exposure ?? "Unknown"}</strong></div>
          <div className="drawer-section"><span>Expiration</span><strong>{selected.expiresAt ?? "Unknown"}</strong></div>
        </aside>
      )}
      {selected && <button className="drawer-backdrop" aria-label="Close asset details" onClick={() => setSelected(null)} />}
    </div>
  );
}
