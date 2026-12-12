import { useMemo, useState, type ChangeEvent } from "react";
import { Download, FileCheck2, RefreshCw, Share2, ShieldCheck, Upload } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { getApiAdapter } from "../api/adapters";
import type { AssessmentRecord, AssessmentResult } from "../api/types";
import type { Evidence, QuantumPassport as Passport } from "../types/domain";

type DemoState = "valid" | "tampered" | "expired" | "untrusted" | "revoked";

function getSharingAllowed() {
  try {
    const saved = localStorage.getItem("qshield:settings");
    if (!saved) return true;
    const settings: unknown = JSON.parse(saved);
    if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return false;
    const consent = !("consent" in settings) || settings.consent === true;
    const sharing = !("sharing" in settings) || settings.sharing === "summary" || settings.sharing === "approved";
    return consent && sharing;
  } catch { return false; }
}

export function QuantumPassport() {
  const { snapshot, loading, error, mode, updateSnapshot } = useOrganization();
  const [selectedId, setSelectedId] = useState("");
  const [demoState, setDemoState] = useState<DemoState>("valid");
  const [importStatus, setImportStatus] = useState<"idle" | "valid" | "invalid">("idle");
  const [importPreview, setImportPreview] = useState("");
  const [sharingApproved, setSharingApproved] = useState(false);
  const [replanMessage, setReplanMessage] = useState("");
  const [assessmentStatus, setAssessmentStatus] = useState<"idle" | "submitting" | "submitted" | "error">("idle");
  const [assessmentMessage, setAssessmentMessage] = useState("");
  const [assessmentResults, setAssessmentResults] = useState<AssessmentResult[]>([]);
  const [sharingAllowed] = useState(getSharingAllowed);

  const passports = snapshot?.passports ?? [];
  const selected = useMemo(() => passports.find((item) => item.id === (selectedId || passports[0]?.id)) ?? passports[0], [passports, selectedId]);

  if (loading) return <div className="page"><PageHeader title="Quantum Readiness Passport" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <div className="page"><PageHeader title="Quantum Readiness Passport" /><Card className="state-card"><h2>Unable to load Passports</h2><p>{error}</p></Card></div>;
  if (!snapshot) return <div className="page"><PageHeader title="Quantum Readiness Passport" /><Card className="state-card"><h2>No Passport data</h2><p>Complete organization onboarding or import an approved Passport.</p></Card></div>;

  const supplier = snapshot.suppliers.find((item) => item.id === (selected?.supplierId ?? snapshot.products.find((candidate) => candidate.id === selected?.productId)?.supplierId));
  const product = snapshot.products.find((item) => item.id === selected?.productId);
  const evidence = snapshot.evidence.filter((item) => selected?.evidenceIds.includes(item.id));

  async function updatePassport() {
    if (!selected) return;
    const evidenceId = `ev-passport-${Date.now()}`;
    const updated: Passport = {
      ...selected,
      issuedAt: "2026-12-12",
      expiresAt: "2029-12-12",
      migrationCommitment: "Updated fictional commitment: accelerate PQC gateway migration for 2028.",
      evidenceConfidence: "unknown",
      evidenceIds: [...new Set([...selected.evidenceIds, evidenceId])],
      versionHistory: [
        ...(selected.versionHistory ?? []),
        { version: "1.2", issuedAt: "2026-12-12", status: "Draft" },
      ],
    };
    await updateSnapshot((current) => {
      const evidenceUpdate: Evidence = {
        id: evidenceId,
        subjectId: updated.productId,
        subjectType: "product",
        status: "claimed",
        source: "supplier claim",
        summary: "Fictional approved Passport update recorded; migration evidence requires independent verification.",
        observedAt: "2026-12-12",
        fictional: true,
      };
      return {
        ...current,
        passports: current.passports.map((item) => item.id === updated.id ? updated : item),
        evidence: [...current.evidence, evidenceUpdate],
        priorityActions: [
          "Passport update: reconcile the supplier commitment in the migration plan.",
          ...current.priorityActions.filter((item) => !item.startsWith("Passport update")),
        ].slice(0, 4),
      };
    });
    setReplanMessage("Simulated Passport update and supplier claim recorded. A priority review action was added; migration tasks and timelines were not recalculated.");
  }

  async function createPassport() {
    if (!snapshot) return;
    const product = snapshot.products.find((item) => item.supplierId === "sup-nimbus") ?? snapshot.products[0];
    if (!product) return;
    const created: Passport = {
      id: `passport-${Date.now()}`,
      passportId: `QRP-FNB-${new Date().getUTCFullYear()}-${String(snapshot.passports.length + 43).padStart(4, "0")}`,
      supplierId: product.supplierId,
      productId: product.id,
      productVersion: product.category === "firmware" ? "7.4" : "2.6",
      issuer: "Foray National Bank · Fictional Demo Issuer",
      signatureStatus: "unverified",
      issuedAt: "2026-12-12",
      expiresAt: "2028-12-12",
      capabilities: ["Capability details pending"],
      evidenceIds: [],
      migrationCommitment: "Migration commitment pending supplier approval.",
      assessmentScope: "Draft: explicitly approved assessment scope",
      pqcReadiness: "unknown",
      evidenceConfidence: "unknown",
      cbomReferences: [],
      revocationStatus: "active",
      verificationState: "untrusted",
      versionHistory: [{ version: "1.0", issuedAt: "2026-12-12", status: "Draft" }],
      fictional: true,
    };
    await updateSnapshot((current) => ({ ...current, passports: [...current.passports, created] }));
    setSharingApproved(false);
    setAssessmentStatus("idle");
    setAssessmentMessage("");
    setAssessmentResults([]);
    setSelectedId(created.id);
  }

  function importPassport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) { setImportStatus("idle"); setImportPreview(""); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed: unknown = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !("passportId" in parsed) || typeof parsed.passportId !== "string" || !parsed.passportId.trim()) {
          throw new Error("This is not a supported Passport JSON object.");
        }
        setImportStatus("valid");
        setImportPreview(`Found product Passport ID ${parsed.passportId}. This preview does not import or verify it.`);
      } catch (cause) {
        setImportStatus("invalid");
        setImportPreview(cause instanceof Error ? cause.message : "Invalid Passport JSON.");
      }
    };
    reader.onerror = () => {
      setImportStatus("invalid");
      setImportPreview("The selected Passport file could not be read locally.");
    };
    reader.readAsText(file);
  }

  function exportPassport() {
    if (!selected) return;
    const blob = new Blob([JSON.stringify(selected, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selected.passportId ?? selected.id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!selected) return <div className="page"><PageHeader title="Quantum Readiness Passport" /><Card className="state-card"><h2>No Passports available</h2><p>Create or import a product Passport.</p></Card></div>;

  const verificationTone = demoState === "valid" ? "success" : demoState === "tampered" || demoState === "revoked" ? "danger" : "warning";
  const algorithm = selected.capabilities.find((capability) => /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(capability));
  const payload: AssessmentRecord | null = algorithm ? {
    record_id: `assessment-${selected.id}`,
    component_id: selected.productId,
    algorithm,
  } : null;

  async function submitApprovedAssessment() {
    if (!sharingAllowed || !sharingApproved || !payload) return;
    setAssessmentStatus("submitting");
    setAssessmentMessage("");
    try {
      const adapter = getApiAdapter();
      if (!adapter.assessRecords) {
        setAssessmentStatus("error");
        setAssessmentMessage("Assessment integration is unavailable.");
        return;
      }
      const response = await adapter.assessRecords({ records: [payload] });
      setAssessmentResults(response.data.results);
      setAssessmentStatus("submitted");
      setAssessmentMessage(response.mode === "mock"
        ? "Demo assessment completed: result is not_assessed."
        : "Approved assessment submitted. Backend results are displayed below.");
    } catch (cause) {
      setAssessmentStatus("error");
      setAssessmentMessage(cause instanceof Error ? cause.message : "Assessment request failed.");
    }
  }

  return (
    <div className="page passport-page">
      <PageHeader title="Quantum Readiness Passport" description="Product-specific PQC evidence and simulated verification" actions={<><Badge tone={mode === "mock" ? "warning" : "neutral"}>{mode === "mock" ? "Demo Passport" : "Live Integration Pending"}</Badge><Button onClick={exportPassport}><Download size={14} />Export</Button></>} />
      {replanMessage && <div className="apply-banner"><RefreshCw size={16} /><span>{replanMessage}</span></div>}
      <div className="passport-layout">
        <div className="passport-main">
          <Card className="passport-identity">
            <div className="passport-identity-head"><div><span className="eyebrow">Quantum Readiness Passport</span><h2>{selected.passportId ?? selected.id}</h2></div><ShieldCheck size={28} /></div>
            <div className="passport-meta">
              <div><span>Supplier</span><strong>{supplier?.name ?? "Unknown supplier"}</strong></div>
              <div><span>Product</span><strong>{product?.name ?? "Unknown product"}</strong></div>
              <div><span>Version</span><strong>{selected.productVersion ?? "Unknown"}</strong></div>
              <div><span>Assessment scope</span><strong>{selected.assessmentScope ?? "Not specified"}</strong></div>
            </div>
          </Card>
          <div className="passport-grid">
            <Card className="passport-section"><div className="card-header"><div><span className="eyebrow">Cryptographic capabilities</span><h2>PQC posture</h2></div></div><div className="capability-list">{selected.capabilities.map((item) => <Badge key={item} tone="success">{item}</Badge>)}</div><div className="passport-data-row"><span>PQC readiness</span><Badge tone={selected.pqcReadiness === "ready" ? "success" : selected.pqcReadiness === "partial" ? "warning" : "neutral"}>{selected.pqcReadiness ?? "unknown"}</Badge></div><div className="passport-data-row"><span>Migration commitment</span><strong>{selected.migrationCommitment}</strong></div></Card>
            <Card className="passport-section"><div className="card-header"><div><span className="eyebrow">Evidence</span><h2>Supporting references</h2></div></div><div className="passport-data-row"><span>Evidence confidence</span><Badge tone={selected.evidenceConfidence === "high" ? "success" : selected.evidenceConfidence === "medium" ? "warning" : "neutral"}>{selected.evidenceConfidence ?? "unknown"}</Badge></div><div className="passport-data-row"><span>CBOM references</span><strong>{selected.cbomReferences?.join(", ") ?? "None"}</strong></div>{evidence.map((item) => <div className="passport-evidence" key={item.id}><strong>{item.status}</strong><p>{item.summary}</p></div>)}</Card>
          </div>
          <Card className="passport-section passport-history"><div className="card-header"><div><span className="eyebrow">Version history</span><h2>Issuance record</h2></div></div>{(selected.versionHistory ?? [{ version: "1.0", issuedAt: selected.issuedAt, status: "Active" }]).map((item) => <div className="history-row" key={`${item.version}-${item.issuedAt}`}><strong>{item.version}</strong><span>{item.issuedAt}</span><Badge tone={item.status === "Active" ? "success" : "neutral"}>{item.status}</Badge></div>)}</Card>
        </div>
        <aside className="passport-side">
          <Card className="passport-verification"><div className="card-header"><div><span className="eyebrow">Signature verification</span><h2>Simulated status</h2></div><FileCheck2 size={18} /></div><label className="field"><span>Demonstration state</span><select value={demoState} onChange={(event) => setDemoState(event.target.value as DemoState)}><option value="valid">Valid</option><option value="tampered">Tampered</option><option value="expired">Expired</option><option value="untrusted">Untrusted issuer</option><option value="revoked">Revoked</option></select></label><Badge tone={verificationTone}>{demoState}</Badge><p className="muted">Simulated verification only. A valid signature authenticates signed content; it does not prove supplier claims are true.</p></Card>
          <Card className="passport-status"><div className="passport-data-row"><span>Issuer</span><strong>{selected.issuer}</strong></div><div className="passport-data-row"><span>Issued</span><strong>{selected.issuedAt}</strong></div><div className="passport-data-row"><span>Expires</span><strong>{selected.expiresAt}</strong></div><div className="passport-data-row"><span>Revocation</span><Badge tone={selected.revocationStatus === "active" ? "success" : "danger"}>{selected.revocationStatus ?? "active"}</Badge></div>{selected.supersededBy && <div className="passport-data-row"><span>Superseded by</span><strong>{selected.supersededBy}</strong></div>}</Card>
          <Card className="passport-actions"><div className="card-header"><div><span className="eyebrow">Workflow</span><h2>Create / preview / share</h2></div></div><Button variant="secondary" onClick={createPassport}>Create demo Passport</Button><label className="upload-zone small-upload"><input type="file" accept="application/json,.json" onChange={importPassport} /><Upload size={16} /><strong>Preview Passport JSON</strong></label>{importPreview && <p className={importStatus === "valid" ? "form-message form-message--success" : "form-message form-message--error"}>{importPreview}</p>}<Button onClick={updatePassport}>Record simulated update</Button></Card>
          <Card className="passport-share"><div className="card-header"><div><span className="eyebrow">Selective sharing</span><h2>Sanitized payload</h2></div><Share2 size={16} /></div>{payload ? <pre>{JSON.stringify(payload, null, 2)}</pre> : <p className="scope-note">No supported algorithm token is available; evidence remains unknown and cannot be submitted.</p>}{!sharingAllowed && <p className="scope-note">Sharing is disabled by the saved Privacy Settings preferences.</p>}<label className="approval-check"><input type="checkbox" checked={sharingApproved} disabled={!payload || !sharingAllowed} onChange={(event) => { setSharingApproved(event.target.checked); setAssessmentStatus("idle"); setAssessmentResults([]); }} /><span>Approve this exact sanitized assessment payload</span></label><Button variant="secondary" disabled={!payload || !sharingAllowed || !sharingApproved || assessmentStatus === "submitting"} onClick={submitApprovedAssessment}><Share2 size={14} />{assessmentStatus === "submitting" ? "Submitting..." : mode === "mock" ? "Run demo assessment" : "Submit approved assessment"}</Button>{assessmentMessage && <p className={assessmentStatus === "error" ? "form-message form-message--error" : "form-message form-message--success"}>{assessmentMessage}</p>}{assessmentResults.map((result) => <div className="passport-evidence" key={result.record_id}><strong>{result.status}</strong><p>{result.reason}</p>{result.recommended_action && <p>{result.recommended_action}</p>}</div>)}</Card>
        </aside>
      </div>
    </div>
  );
}
