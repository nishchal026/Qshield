import { useState } from "react";
import { BadgeCheck, Eye, FileSearch, History, Send, ShieldOff } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError } from "../../api/liveAnalyticsApi";
import {
  approveShare, createEvidenceRequest, declineRequest, fetchEvidenceRequests, fetchHistory, fetchInbox, fetchInvitations, fetchIssuedGrants,
  fetchOwnEvidence, fetchPassports, fetchReceivedGrants, fetchSharedEvidence, previewShare, revokeGrant, verifyPassport, type ApproveBody,
} from "../../api/livePhase03Api";
import { VERIFICATION_LABEL, daysInput, verificationTone, type WireEvidenceRequest, type WireHistoryEntry, type WireSharedPackage, type WireVerification } from "../../api/livePhase03";
import { InlineAnalyticError, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, LiveSection, PanelError, StatusBadge, shortDate, useLiveAction } from "./Phase03Kit";

const KINDS = ["supplier_attestation", "document", "sanitized_cbom", "questionnaire", "passport", "external_discovery", "manual_entry"] as const;
const PURPOSES = ["migration_assessment", "passport_issuance", "due_diligence"] as const;
const DECLINE = ["not_available", "out_of_scope", "confidential", "other"] as const;
const localError = (message: string): Promise<never> => Promise.reject(new LiveAnalyticsError("invalid", message));

/** Live Evidence Requests: enterprise requests, supplier preview/approve/decline, scoped grants and revocation. */
export function LiveEvidenceRequests() {
  const [nonce, setNonce] = useState(0);
  const refresh = () => setNonce((n) => n + 1);
  return (
    <div className="page">
      <PageHeader title="Evidence Requests" description="Enterprises request specific evidence kinds; suppliers preview exactly what would be shared and approve, decline or later revoke it."
        actions={<><Badge tone="success">Live</Badge><Badge tone="neutral">Consent-gated</Badge></>} />
      <EnterpriseSide nonce={nonce} refresh={refresh} />
      <SupplierSide nonce={nonce} refresh={refresh} />
    </div>
  );
}

/* ---------------- enterprise ---------------- */

function EnterpriseSide({ nonce, refresh }: { nonce: number; refresh: () => void }) {
  const { snapshot } = useOrganization();
  const names = new Map((snapshot?.suppliers ?? []).map((s) => [s.id, s.name]));
  const invitations = useLiveAnalytic(fetchInvitations, `e-inv:${nonce}`);
  const requests = useLiveAnalytic(fetchEvidenceRequests, `e-req:${nonce}`);
  const grants = useLiveAnalytic(fetchReceivedGrants, `e-grants:${nonce}`);
  const [invitationId, setInvitationId] = useState("");
  const [kinds, setKinds] = useState<string[]>(["supplier_attestation"]);
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>("migration_assessment");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [pkg, setPkg] = useState<WireSharedPackage | null>(null);
  const [history, setHistory] = useState<{ id: string; rows: WireHistoryEntry[] } | null>(null);
  const create = useLiveAction();
  const view = useLiveAction();
  const accepted = invitations.status === "ready" ? invitations.data.filter((i) => i.status === "accepted") : [];

  async function submit() {
    if (!invitationId || kinds.length === 0 || (due && !/^\d{4}-\d{2}-\d{2}$/.test(due))) { await create.run(() => localError("Choose an accepted supplier relationship and at least one evidence kind.")); return; }
    const out = await create.run(() => createEvidenceRequest({ invitation_id: invitationId, requested_kinds: kinds, purpose, ...(due ? { due } : {}), ...(note.trim() ? { note: note.trim() } : {}) }), "Request sent. The supplier sees it in their inbox.");
    if (out) { setNote(""); refresh(); }
  }

  return (<>
    <div className="live-two">
      <LiveSection eyebrow="Enterprise" title="Request evidence" icon={<Send size={16} />}>
        {invitations.status === "error" ? <PanelError state={invitations} need="supplier:invite (enterprise keys)" /> : <>
          <label className="field"><span>Supplier relationship (accepted invitations)</span>
            <select value={invitationId} onChange={(e) => setInvitationId(e.target.value)}><option value="">Select…</option>{accepted.map((i) => <option key={i.id} value={i.id}>{names.get(i.supplier_id) ?? i.supplier_id}</option>)}</select></label>
          {accepted.length === 0 && invitations.status === "ready" && <p className="muted">No accepted relationship yet. Invite a supplier in the Trust Network first.</p>}
          <span className="eyebrow">Evidence kinds</span>
          <div className="live-checks">{KINDS.map((k) => <label key={k}><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds((cur) => e.target.checked ? [...cur, k] : cur.filter((x) => x !== k))} />{humanize(k)}</label>)}</div>
          <div className="live-form-row">
            <label className="field"><span>Purpose</span><select value={purpose} onChange={(e) => setPurpose(e.target.value as (typeof PURPOSES)[number])}>{PURPOSES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</select></label>
            <label className="field"><span>Due (optional)</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          </div>
          <label className="field"><span>Note (optional)</span><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="live-buttons"><Button variant="primary" onClick={submit} disabled={create.busy}><Send size={14} />Send request</Button></div>
          <ActionMessages error={create.error} notice={create.notice} />
        </>}
      </LiveSection>

      <LiveSection eyebrow="Enterprise" title="Requests sent" icon={<FileSearch size={16} />}>
        {requests.status === "loading" && <div className="skeleton" />}
        {requests.status === "error" && <PanelError state={requests} need="supplier:invite (enterprise keys)" />}
        {requests.status === "ready" && (requests.data.length === 0 ? <p className="muted">No requests yet.</p> : (
          <ul className="live-analytics-list">{requests.data.map((r) => (
            <li key={r.id}><span><strong>{names.get(r.supplier_id) ?? r.supplier_id}</strong> · {r.requested_kinds.map(humanize).join(", ")} · {humanize(r.purpose)}{r.due ? ` · due ${r.due}` : ""}{r.decline_reason ? ` · ${humanize(r.decline_reason)}` : ""}</span>
              <span><StatusBadge status={r.status} /> <Button size="sm" variant="ghost" onClick={async () => { const rows = await view.run(() => fetchHistory("evidence_request", r.id)); if (rows) setHistory({ id: r.id, rows }); }}><History size={12} /></Button></span></li>))}</ul>))}
      </LiveSection>
    </div>

    <LiveSection eyebrow="Enterprise" title="Evidence shared with you" icon={<Eye size={16} />}>
      {grants.status === "loading" && <div className="skeleton" />}
      {grants.status === "error" && <PanelError state={grants} need="evidence:read" />}
      {grants.status === "ready" && (grants.data.length === 0 ? <p className="muted">No grants received. Shared evidence appears here only after a supplier approves a request.</p> : (
        <div className="responsive-table"><table>
          <thead><tr><th>Grant</th><th>Status</th><th>Items</th><th>Granted</th><th>Expires</th><th>Consent purpose</th><th /></tr></thead>
          <tbody>{grants.data.map((g) => (
            <tr key={g.data.id}><td><strong>{g.data.id.slice(0, 12)}…</strong><small>{g.meta.invitation_id}</small></td><td><StatusBadge status={g.meta.status} /></td>
              <td>{g.data.evidence_ids.length} evidence · {g.data.passport_ids?.length ?? 0} passport</td><td>{shortDate(g.data.granted_at)}</td><td>{shortDate(g.data.expires_at)}</td>
              <td>{humanize(g.meta.consent.purpose)}</td>
              <td><Button size="sm" onClick={async () => { setPkg(null); const out = await view.run(() => fetchSharedEvidence(g.data.id)); if (out) setPkg(out); }} disabled={view.busy}>View</Button></td></tr>))}</tbody>
        </table></div>))}
      <ActionMessages error={view.error} notice="" />
      {pkg && <SharedPackage pkg={pkg} />}
      {history && <HistoryList title={`History of request ${history.id.slice(0, 12)}…`} rows={history.rows} />}
    </LiveSection>
  </>);
}

function SharedPackage({ pkg }: { pkg: WireSharedPackage }) {
  const [results, setResults] = useState<Record<string, WireVerification>>({});
  const a = useLiveAction();
  return (
    <div className="privacy-preview">
      <strong>Shared by {pkg.grantor_org_id} · expires {shortDate(pkg.expires_at)}</strong>
      <div className="responsive-table"><table>
        <thead><tr><th>Evidence</th><th>Kind</th><th>State</th><th>Verification</th><th>Confidence</th><th>Collected</th><th>Freshness</th></tr></thead>
        <tbody>{pkg.evidence.map((e) => <tr key={e.evidence_id}><td>{e.evidence_id}</td><td>{humanize(e.kind)}</td><td><StatusBadge status={e.state} /></td><td>{humanize(e.verification_status)}</td><td>{e.confidence_level}</td><td>{shortDate(e.collected_at)}</td><td>{e.stale ? <Badge tone="warning">stale</Badge> : "current"}</td></tr>)}</tbody>
      </table></div>
      {pkg.passports.map((p) => (
        <div key={p.id} className="live-buttons">
          <span>Passport {p.subject.product_alias ?? p.subject.product_version_id} ({p.signature?.alg ?? "unsigned"}, issuer {p.issuer.issuer_id})</span>
          <Button size="sm" onClick={async () => { const v = await a.run(() => verifyPassport(p)); if (v) setResults((r) => ({ ...r, [p.id]: v })); }} disabled={a.busy}><BadgeCheck size={12} />Verify</Button>
          {results[p.id] && <Badge tone={verificationTone(results[p.id]!.status)}>{VERIFICATION_LABEL[results[p.id]!.status]}</Badge>}
        </div>))}
      <ActionMessages error={a.error} notice="" />
      <p>{pkg.statement}</p>
    </div>
  );
}

function HistoryList({ title, rows }: { title: string; rows: WireHistoryEntry[] }) {
  return (
    <div className="privacy-preview"><strong>{title} (append-only)</strong>
      <ul className="live-analytics-list">{rows.map((h, i) => <li key={i}><span>{h.at.replace("T", " ").slice(0, 19)} · {h.from_status ?? "—"} → {h.to_status} · by {h.actor_org_id}</span></li>)}</ul></div>
  );
}

/* ---------------- supplier ---------------- */

function SupplierSide({ nonce, refresh }: { nonce: number; refresh: () => void }) {
  const inbox = useLiveAnalytic(fetchInbox, `s-inbox:${nonce}`);
  const issued = useLiveAnalytic(fetchIssuedGrants, `s-grants:${nonce}`);
  const [openId, setOpenId] = useState("");
  const open = inbox.status === "ready" ? inbox.data.find((r) => r.id === openId) : undefined;
  return (<>
    <LiveSection eyebrow="Supplier" title="Incoming requests" icon={<FileSearch size={16} />}>
      {inbox.status === "loading" && <div className="skeleton" />}
      {inbox.status === "error" && <PanelError state={inbox} need="supplier:respond (supplier keys)" />}
      {inbox.status === "ready" && (inbox.data.length === 0 ? <p className="muted">No requests addressed to your organization.</p> : (
        <ul className="live-analytics-list">{inbox.data.map((r) => (
          <li key={r.id}><span><strong>From {r.org_id as string}</strong> · {r.requested_kinds.map(humanize).join(", ")} · {humanize(r.purpose)}{r.due ? ` · due ${r.due}` : ""}{r.note ? ` · “${r.note}”` : ""}</span>
            <span><StatusBadge status={r.status} /> {r.status === "open" && <Button size="sm" onClick={() => setOpenId(r.id)}>Review</Button>}</span></li>))}</ul>))}
      {open && <ShareForm key={open.id} request={open} onDone={() => { setOpenId(""); refresh(); }} />}
    </LiveSection>

    <LiveSection eyebrow="Supplier" title="Grants you issued" icon={<ShieldOff size={16} />}>
      {issued.status === "loading" && <div className="skeleton" />}
      {issued.status === "error" && <PanelError state={issued} need="evidence:share (supplier keys)" />}
      {issued.status === "ready" && (issued.data.length === 0 ? <p className="muted">You have not shared anything.</p> : (
        <ul className="live-analytics-list">{issued.data.map((g) => (
          <li key={g.data.id}><span>To {g.data.grantee_org_id} · {g.data.evidence_ids.join(", ")}{g.data.passport_ids?.length ? ` + ${g.data.passport_ids.length} passport` : ""} · expires {shortDate(g.data.expires_at)}</span>
            <span><StatusBadge status={g.meta.status} /> {g.meta.status === "active" && <GrantRevoke id={g.data.id} onDone={refresh} />}</span></li>))}</ul>))}
    </LiveSection>
  </>);
}

function ShareForm({ request, onDone }: { request: WireEvidenceRequest; onDone: () => void }) {
  const evidence = useLiveAnalytic(fetchOwnEvidence, `own-ev:${request.id}`);
  const passports = useLiveAnalytic(fetchPassports, `own-pp:${request.id}`);
  const [chosen, setChosen] = useState<string[]>([]);
  const [chosenPassports, setChosenPassports] = useState<string[]>([]);
  const [days, setDays] = useState("30");
  const [preview, setPreview] = useState<{ body: ApproveBody; pkg: WireSharedPackage } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState<(typeof DECLINE)[number]>("not_available");
  const a = useLiveAction();
  const eligible = evidence.status === "ready" ? evidence.data.filter((e) => request.requested_kinds.includes(e.kind)) : [];
  // GET /passports is scoped to the caller's own organization.
  const ownPassports = passports.status === "ready" ? passports.data.filter((p) => p.meta.status === "active") : [];

  async function doPreview() {
    const d = daysInput(days, 1, 90);
    if (chosen.length === 0 || d === null) { await a.run(() => localError("Select at least one evidence record and an access period of 1–90 days.")); return; }
    const body: ApproveBody = { evidence_ids: chosen, expires_in_days: d, ...(chosenPassports.length ? { passport_ids: chosenPassports } : {}) };
    setConfirmed(false);
    const pkg = await a.run(() => previewShare(request.id, body));
    if (pkg) setPreview({ body, pkg });
  }

  return (
    <div className="privacy-preview">
      <strong>Share with {request.org_id as string} — only the kinds requested: {request.requested_kinds.map(humanize).join(", ")}</strong>
      {evidence.status === "error" && <InlineAnalyticError error={evidence.error} onRetry={evidence.reload} />}
      {evidence.status === "ready" && (eligible.length === 0 ? <p>None of your evidence records match the requested kinds. You can decline below.</p> : (
        <div className="live-checks">{eligible.map((e) => <label key={e.id}><input type="checkbox" checked={chosen.includes(e.id)} onChange={(ev) => { setPreview(null); setChosen((c) => ev.target.checked ? [...c, e.id] : c.filter((x) => x !== e.id)); }} />{e.id} ({humanize(e.kind)}, {e.state})</label>)}</div>))}
      {ownPassports.length > 0 && <><span className="eyebrow">Passports (optional)</span>
        <div className="live-checks">{ownPassports.map((p) => <label key={p.data.id}><input type="checkbox" checked={chosenPassports.includes(p.data.id)} onChange={(ev) => { setPreview(null); setChosenPassports((c) => ev.target.checked ? [...c, p.data.id] : c.filter((x) => x !== p.data.id)); }} />{p.data.subject.product_alias ?? p.data.subject.product_version_id}</label>)}</div></>}
      <label className="field live-inline-field"><span>Access period (days, 1–90)</span><input inputMode="numeric" value={days} onChange={(e) => { setPreview(null); setDays(e.target.value); }} /></label>
      <div className="live-buttons"><Button onClick={doPreview} disabled={a.busy}><Eye size={14} />Preview exactly what will be shared</Button></div>
      {preview && <>
        <p>This is the exact package the enterprise will be able to read (record metadata and digests only; content, internal subject ids and your tenant are never included):</p>
        <pre className="live-json">{JSON.stringify(preview.pkg, null, 2)}</pre>
        <label className="approval-check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I approve sharing exactly this package for {preview.body.expires_in_days} day(s). I can revoke it at any time.</label>
        <div className="live-buttons"><Button variant="primary" disabled={!confirmed || a.busy} onClick={async () => { if (await a.run(() => approveShare(request.id, preview.body))) onDone(); }}><BadgeCheck size={14} />Approve and share</Button></div>
      </>}
      <div className="live-buttons">
        <select aria-label="Decline reason" value={reason} onChange={(e) => setReason(e.target.value as (typeof DECLINE)[number])}>{DECLINE.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</select>
        <Button variant="ghost" disabled={a.busy} onClick={async () => { if (await a.run(() => declineRequest(request.id, reason))) onDone(); }}>Decline request</Button>
      </div>
      <ActionMessages error={a.error} notice={a.notice} />
    </div>
  );
}

function GrantRevoke({ id, onDone }: { id: string; onDone: () => void }) {
  const a = useLiveAction();
  return <><Button size="sm" variant="ghost" disabled={a.busy} onClick={async () => { if (await a.run(() => revokeGrant(id))) onDone(); }}><ShieldOff size={12} />Revoke</Button>{a.error && <small className="form-message form-message--error">{a.error}</small>}</>;
}
