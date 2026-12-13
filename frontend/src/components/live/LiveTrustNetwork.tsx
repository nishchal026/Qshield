import { useState } from "react";
import { Handshake, Inbox, Link2, MailPlus, ShieldOff } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { useOrganization } from "../../context/OrganizationContext";
import { LiveAnalyticsError } from "../../api/liveAnalyticsApi";
import { createInvitation, fetchInvitations, fetchRelationships, respondInvitation, revokeInvitation } from "../../api/livePhase03Api";
import { daysInput, type WireInvitationCreated } from "../../api/livePhase03";
import { useLiveAnalytic } from "./LiveAnalyticsKit";
import { ActionMessages, LiveSection, PanelError, StatusBadge, shortDate, useLiveAction } from "./Phase03Kit";

const CODE = /^qsi_[A-Za-z0-9_-]{43}$/;
const localError = (message: string): Promise<never> => Promise.reject(new LiveAnalyticsError("invalid", message));

/**
 * Live Supplier Quantum Trust Network. Enterprise keys (supplier:invite) invite suppliers; supplier keys
 * (supplier:respond) accept or decline with the one-time code. Each panel loads independently, so a key that
 * lacks one side's permission sees that panel's "not permitted" message, never another organization's data.
 */
export function LiveTrustNetwork() {
  const { snapshot } = useOrganization();
  const [nonce, setNonce] = useState(0);
  const invitations = useLiveAnalytic(fetchInvitations, `inv:${nonce}`);
  const relationships = useLiveAnalytic(fetchRelationships, `rel:${nonce}`);
  const [supplierId, setSupplierId] = useState("");
  const [days, setDays] = useState("14");
  const [note, setNote] = useState("");
  const [created, setCreated] = useState<WireInvitationCreated | null>(null);
  const [code, setCode] = useState("");
  const invite = useLiveAction();
  const respond = useLiveAction();
  const refresh = () => setNonce((n) => n + 1);
  const names = new Map((snapshot?.suppliers ?? []).map((s) => [s.id, s.name]));

  async function sendInvite() {
    const d = daysInput(days, 1, 30);
    if (!supplierId || d === null) { await invite.run(() => localError("Select a supplier and an expiry of 1–30 days.")); return; }
    const out = await invite.run(() => createInvitation({ supplier_id: supplierId, expires_in_days: d, ...(note.trim() ? { note: note.trim() } : {}) }));
    if (out) { setCreated(out); setNote(""); refresh(); }
  }
  async function answer(decision: "accept" | "decline") {
    const c = code.trim();
    if (!CODE.test(c)) { await respond.run(() => localError("Enter the one-time invitation code (qsi_…) exactly as the enterprise shared it.")); return; }
    const out = await respond.run(() => respondInvitation(c, decision), decision === "accept" ? "Invitation accepted. The enterprise can now send evidence requests." : "Invitation declined.");
    if (out) { setCode(""); refresh(); }
  }

  return (
    <div className="page">
      <PageHeader title="Supplier Quantum Trust Network" description="Consent-based relationships between an enterprise and its suppliers. Nothing is shared until the supplier approves a specific request."
        actions={<Badge tone="success">Live</Badge>} />

      <div className="live-two">
        <LiveSection eyebrow="Enterprise" title="Invite a supplier" icon={<MailPlus size={16} />}>
          <div className="live-form-row">
            <label className="field"><span>Supplier (your registry)</span>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Select…</option>{(snapshot?.suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="field"><span>Expires in (days, 1–30)</span><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
          </div>
          <label className="field"><span>Note to the supplier (optional, no confidential data)</span><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="live-buttons"><Button variant="primary" onClick={sendInvite} disabled={invite.busy}><MailPlus size={14} />Create invitation</Button></div>
          <ActionMessages error={invite.error} notice={invite.notice} />
          {created && (
            <div className="privacy-preview valid" role="status">
              <strong>One-time invitation code (shown once, stored only as a hash)</strong>
              <code className="live-code">{created.invitation_code}</code>
              <p>{created.notice}</p>
              <div className="live-buttons">
                <Button size="sm" onClick={() => { void navigator.clipboard?.writeText(created.invitation_code); }}>Copy code</Button>
                <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>I have shared it — hide</Button>
              </div>
            </div>)}
        </LiveSection>

        <LiveSection eyebrow="Supplier" title="Respond to an invitation" icon={<Inbox size={16} />}>
          <label className="field"><span>Invitation code</span><input autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} placeholder="qsi_…" /></label>
          <p className="muted">Accepting links your organization to the inviting enterprise. It shares nothing: each later evidence request needs your explicit approval.</p>
          <div className="live-buttons">
            <Button variant="primary" onClick={() => answer("accept")} disabled={respond.busy}><Handshake size={14} />Accept</Button>
            <Button onClick={() => answer("decline")} disabled={respond.busy}>Decline</Button>
          </div>
          <ActionMessages error={respond.error} notice={respond.notice} />
        </LiveSection>
      </div>

      <LiveSection eyebrow="Enterprise" title="Invitations sent" icon={<Link2 size={16} />}>
        {invitations.status === "loading" && <div className="skeleton" />}
        {invitations.status === "error" && <PanelError state={invitations} need="supplier:invite (enterprise keys)" />}
        {invitations.status === "ready" && (invitations.data.length === 0 ? <p className="muted">No invitations yet.</p> : (
          <div className="responsive-table"><table>
            <thead><tr><th>Supplier</th><th>Status</th><th>Invited</th><th>Expires</th><th>Responded</th><th>Supplier organization</th><th /></tr></thead>
            <tbody>{invitations.data.map((i) => (
              <tr key={i.id}>
                <td><strong>{names.get(i.supplier_id) ?? i.supplier_id}</strong><small>{i.id}</small></td>
                <td><StatusBadge status={i.status} /></td><td>{shortDate(i.invited_at)}</td><td>{shortDate(i.expires_at)}</td>
                <td>{shortDate(i.responded_at)}</td><td>{i.supplier_org ? i.supplier_org.org_id : <span className="muted">—</span>}</td>
                <td>{(i.status === "pending" || i.status === "accepted") && <RevokeButton id={i.id} onDone={refresh} />}</td>
              </tr>))}</tbody>
          </table></div>))}
      </LiveSection>

      <LiveSection eyebrow="Supplier" title="Relationships you accepted" icon={<Handshake size={16} />}>
        {relationships.status === "loading" && <div className="skeleton" />}
        {relationships.status === "error" && <PanelError state={relationships} need="supplier:respond (supplier keys)" />}
        {relationships.status === "ready" && (relationships.data.length === 0 ? <p className="muted">No relationships. Accept an invitation code to create one.</p> : (
          <ul className="live-analytics-list">{relationships.data.map((r) => <li key={r.id}><span>Enterprise {r.org_id} · since {shortDate(r.responded_at)}</span><StatusBadge status={r.status} /></li>)}</ul>))}
      </LiveSection>
    </div>
  );
}

function RevokeButton({ id, onDone }: { id: string; onDone: () => void }) {
  const a = useLiveAction();
  return <>
    <Button size="sm" variant="ghost" disabled={a.busy} onClick={async () => { if (await a.run(() => revokeInvitation(id))) onDone(); }}><ShieldOff size={12} />Revoke</Button>
    {a.error && <small className="form-message form-message--error">{a.error}</small>}
  </>;
}
