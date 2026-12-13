import { useMemo, useState, type ChangeEvent } from "react";
import { BadgeCheck, Download, FileCheck2, KeyRound, ShieldAlert, ShieldX, Upload } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError } from "../../api/liveAnalyticsApi";
import { fetchPassports, fetchTrustStore, issuePassport, revokePassport, verifyPassport } from "../../api/livePhase03Api";
import {
  VERIFICATION_LABEL, exportFileName, passportFromFile, tamperedCopy, verificationTone,
  type WirePassport, type WirePassportRecord, type WireVerification,
} from "../../api/livePhase03";
import { ExplanationList, InlineAnalyticError, LiveAnalyticError, LiveAnalyticLoading, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, LiveSection, StatusBadge, downloadText, shortDate, useLiveAction } from "./Phase03Kit";

const localError = (message: string): Promise<never> => Promise.reject(new LiveAnalyticsError("invalid", message));
const REASONS = ["superseded", "evidence_invalidated", "key_compromise", "issuer_withdrawn", "other"] as const;

/** Live Quantum Readiness Passport: server-side signing, explicit trust store, verification and revocation. */
export function LivePassport() {
  const { snapshot } = useOrganization();
  const store = useLiveAnalytic(fetchTrustStore, "trust-store");
  const [nonce, setNonce] = useState(0);
  const list = useLiveAnalytic(fetchPassports, `passports:${nonce}`);
  const [selectedId, setSelectedId] = useState("");
  const [result, setResult] = useState<{ label: string; data: WireVerification } | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [validity, setValidity] = useState("90");
  const [reason, setReason] = useState<(typeof REASONS)[number]>("superseded");
  const action = useLiveAction();

  const suppliers = snapshot?.suppliers ?? [];
  const products = useMemo(() => (snapshot?.products ?? []).filter((p) => p.supplierId === supplierId), [snapshot, supplierId]);
  const records = list.status === "ready" ? list.data : [];
  const selected = records.find((r) => r.data.id === selectedId) ?? records[0];

  if (store.status === "loading" || list.status === "loading") return <LiveAnalyticLoading title="Quantum Readiness Passport" />;
  if (store.status === "error") return <LiveAnalyticError title="Quantum Readiness Passport" error={store.error} onRetry={store.reload} />;

  const refresh = () => setNonce((n) => n + 1);
  async function issue() {
    const days = Number(validity);
    if (!supplierId || !productId || !Number.isInteger(days) || days < 1 || days > 365) { await action.run(() => localError("Select a supplier and product version, and a validity of 1–365 whole days.")); return; }
    const rec = await action.run(() => issuePassport({ supplier_id: supplierId, product_version_id: productId, validity_days: days }), "Passport signed and stored. Verify it below.");
    if (rec) { setSelectedId(rec.data.id); setResult(null); refresh(); }
  }
  async function verify(label: string, passport: unknown) {
    const out = await action.run(() => verifyPassport(passport));
    if (out) setResult({ label, data: out });
  }
  async function revoke(rec: WirePassportRecord) {
    const out = await action.run(() => revokePassport(rec.data.id, reason), "Passport revoked. Verification now reports it as revoked.");
    if (out) { setResult(null); refresh(); }
  }
  async function verifyFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setResult(null);
    if (file.size > 1_000_000) { await action.run(() => localError("That file is too large to be a passport (limit 1 MB). Nothing was sent.")); return; }
    const passport = passportFromFile(await file.text()); // read locally; only a recognised passport document is sent
    if (!passport) { await action.run(() => localError("That file is not a QShield passport JSON document. Nothing was sent.")); return; }
    await verify(`File: ${file.name.slice(0, 80)}`, passport);
  }

  return (
    <div className="page">
      <PageHeader title="Quantum Readiness Passport" description="Signed, verifiable summaries of a supplier product's cryptographic posture. A valid signature proves origin and integrity, not quantum safety."
        actions={<><Badge tone="success">Live</Badge><Badge tone={store.data.signing.available ? "success" : "warning"}>{store.data.signing.available ? `Signing: ${store.data.signing.alg}` : "Signing not configured"}</Badge></>} />
      <p className="live-note">{store.data.statement}</p>

      <div className="live-two">
        <LiveSection eyebrow="Trust store" title="Issuer keys" icon={<KeyRound size={16} />}>
          <div className="metric-grid live-metric-row">
            <div><span>Issuer</span><strong>{store.data.signing.issuer_id ?? "—"}</strong></div>
            <div><span>Signing key</span><strong>{store.data.signing.key_id ?? "none"}</strong></div>
            <div><span>Trusted keys</span><strong>{store.data.trusted_keys.length}</strong></div>
          </div>
          <ul className="live-analytics-list">{store.data.trusted_keys.map((k) => <li key={`${k.issuer_id}:${k.key_id}`}><span>{k.issuer_id} · {k.key_id} · {k.alg}</span><StatusBadge status={k.status} /></li>)}</ul>
          <p className="muted">Private keys stay on the server. Supported here: {store.data.supported_algorithms.join(", ")}.</p>
        </LiveSection>

        <LiveSection eyebrow="Issue" title="Issue a passport" icon={<FileCheck2 size={16} />}>
          <div className="live-form-row">
            <label className="field"><span>Supplier</span>
              <select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setProductId(""); }}>
                <option value="">Select…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
            <label className="field"><span>Product version</span>
              <select value={productId} onChange={(e) => setProductId(e.target.value)} disabled={!supplierId}>
                <option value="">Select…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.version ? ` ${p.version}` : ""}</option>)}
              </select></label>
            <label className="field"><span>Validity (days, 1–365)</span><input inputMode="numeric" value={validity} onChange={(e) => setValidity(e.target.value)} /></label>
          </div>
          <p className="muted">Claims are taken from the backend assessment of the product's recorded crypto assets; the server signs them. Unverified claims keep their evidence state.</p>
          <div className="live-buttons">
            <Button variant="primary" onClick={issue} disabled={action.busy || !store.data.signing.available || !productId}><BadgeCheck size={14} />Sign passport</Button>
            <label className="button button--secondary button--md"><Upload size={14} />Verify a passport file<input type="file" accept="application/json,.json" hidden onChange={verifyFile} /></label>
          </div>
          <ActionMessages error={action.error} notice={action.notice} />
        </LiveSection>
      </div>

      {list.status === "error" ? <Card className="overview-card"><InlineAnalyticError error={list.error} onRetry={list.reload} /></Card> : (
        <Card className="table-card">
          <div className="card-header live-card-header"><div><span className="eyebrow">Issued and visible passports</span><h2>{records.length} passport(s)</h2></div></div>
          {records.length === 0 ? <p className="muted">No passports yet. Issue one above. No passport is not evidence of readiness or of risk.</p> : (
            <div className="responsive-table"><table>
              <thead><tr><th>Passport</th><th>Subject</th><th>Status</th><th>Issued</th><th>Valid until</th><th>Signature</th><th>Issuer trust</th></tr></thead>
              <tbody>{records.map((r) => (
                <tr key={r.data.id} className="clickable-row" tabIndex={0} onClick={() => { setSelectedId(r.data.id); setResult(null); }} aria-selected={selected?.data.id === r.data.id}>
                  <td><strong>{r.data.id.slice(0, 13)}…</strong></td>
                  <td>{r.data.subject.product_alias ?? r.data.subject.product_version_id}<small>{r.data.subject.supplier_id}</small></td>
                  <td><StatusBadge status={r.meta.status} /></td>
                  <td>{shortDate(r.data.issued_at)}</td><td>{shortDate(r.data.valid_until)}</td>
                  <td>{r.data.signature?.alg ?? <span className="muted">unsigned</span>}</td>
                  <td>{humanize(r.data.issuer.trust)}</td>
                </tr>))}</tbody>
            </table></div>)}
        </Card>)}

      {selected && <PassportDetail rec={selected} busy={action.busy} reason={reason} setReason={setReason}
        onVerify={() => verify("Stored passport", selected.data)}
        onTamper={() => verify("Tampered copy (one signed claim changed locally)", tamperedCopy(selected.data))}
        onExport={() => downloadText(exportFileName("passport", selected.data.id, "json"), `${JSON.stringify(selected.data, null, 2)}\n`, "application/json")}
        onRevoke={() => revoke(selected)} />}

      {result && <VerificationPanel label={result.label} v={result.data} />}
    </div>
  );
}

function PassportDetail({ rec, busy, reason, setReason, onVerify, onTamper, onExport, onRevoke }: {
  rec: WirePassportRecord; busy: boolean; reason: (typeof REASONS)[number]; setReason: (r: (typeof REASONS)[number]) => void;
  onVerify: () => void; onTamper: () => void; onExport: () => void; onRevoke: () => void;
}) {
  const p: WirePassport = rec.data;
  const s = p.assessment?.summary;
  return (
    <LiveSection eyebrow="Passport" title={`${p.subject.product_alias ?? p.subject.product_version_id}${p.subject.version ? ` ${p.subject.version}` : ""}`} icon={<BadgeCheck size={16} />}>
      {s && <div className="metric-grid live-metric-row">
        <div><span>Assets (assessed)</span><strong>{s.assets} ({s.assessed})</strong></div><div><span>Vulnerable</span><strong>{s.vulnerable}</strong></div>
        <div><span>Transitional / hybrid</span><strong>{s.transitional} / {s.hybrid}</strong></div><div><span>Post-quantum</span><strong>{s.post_quantum}</strong></div>
        <div><span>Unknown</span><strong>{s.unknown}</strong></div>
      </div>}
      <div className="responsive-table"><table>
        <thead><tr><th>Algorithm</th><th>Key size</th><th>Purpose</th><th>Evidence state</th></tr></thead>
        <tbody>{p.claims.crypto.map((c, i) => <tr key={i}><td>{c.algorithm}</td><td>{c.key_size_bits ?? "—"}</td><td>{c.purpose ? humanize(c.purpose) : "—"}</td><td><StatusBadge status={c.evidence_state} /></td></tr>)}</tbody>
      </table></div>
      <p className="muted">Signed by {p.issuer.issuer_id} ({humanize(p.issuer.trust)}) with {p.signature?.alg ?? "no signature"} · key {p.signature?.key_id ?? "—"} · {p.evidence_digests?.length ?? 0} evidence digest(s) · ruleset {p.assessment?.ruleset.version ?? "—"}</p>
      {p.assessment && <ExplanationList lines={p.assessment.limitations} />}
      {rec.meta.revocation && <p className="live-note">Revoked {shortDate(rec.meta.revocation.revoked_at)} ({humanize(rec.meta.revocation.reason)}).</p>}
      <div className="live-buttons">
        <Button variant="primary" onClick={onVerify} disabled={busy}><BadgeCheck size={14} />Verify</Button>
        <Button onClick={onTamper} disabled={busy}><ShieldAlert size={14} />Verify a tampered copy</Button>
        <Button onClick={onExport}><Download size={14} />Export JSON</Button>
        {rec.meta.status === "active" && <>
          <select aria-label="Revocation reason" value={reason} onChange={(e) => setReason(e.target.value as (typeof REASONS)[number])}>{REASONS.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</select>
          <Button variant="ghost" onClick={onRevoke} disabled={busy}><ShieldX size={14} />Revoke</Button>
        </>}
      </div>
    </LiveSection>
  );
}

function VerificationPanel({ label, v }: { label: string; v: WireVerification }) {
  return (
    <LiveSection eyebrow={`Verification · ${label}`} title={VERIFICATION_LABEL[v.status]} actions={<Badge tone={verificationTone(v.status)}>{v.valid ? "Valid" : "Not valid"}</Badge>}>
      <div className="responsive-table"><table>
        <thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead>
        <tbody>{v.checks.map((c) => <tr key={c.check}><td>{humanize(c.check)}</td><td><Badge tone={c.result === "pass" ? "success" : c.result === "fail" ? "danger" : c.result === "warn" ? "warning" : "neutral"}>{humanize(c.result)}</Badge></td><td><small>{c.detail}</small></td></tr>)}</tbody>
      </table></div>
      <ExplanationList lines={v.explanation} />
      <p className="live-note">{v.statement}</p>
    </LiveSection>
  );
}
