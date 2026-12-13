import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Card } from "../ui/Card";
import { fetchAuthorizations, fetchIssuedGrants, fetchReceivedGrants } from "../../api/livePhase03Api";
import { useLiveAnalytic } from "./LiveAnalyticsKit";

function Count({ state, label, to }: { state: { status: string; data: unknown[] | null; error: string | null }; label: string; to: string }) {
  const active = state.status === "ready" ? (state.data as { meta?: { status: string }; status?: string }[]).filter((x) => (x.meta?.status ?? x.status) === "active").length : null;
  return (
    <div className="integration-row"><span><strong>{label}</strong><small>{state.status === "error" ? "Not permitted for this key, or unavailable" : state.status === "loading" ? "Loading…" : `${active} active of ${state.data!.length}`}</small></span><Link to={to}>Manage</Link></div>
  );
}

/** Live mode: the real consent state held by the backend (grants and discovery authorizations), not a local preference. */
export function LivePrivacyControls() {
  const issued = useLiveAnalytic(fetchIssuedGrants, "privacy-issued");
  const received = useLiveAnalytic(fetchReceivedGrants, "privacy-received");
  const auths = useLiveAnalytic(fetchAuthorizations, "privacy-auths");
  return (
    <Card className="connectivity-card">
      <div className="card-header"><div><span className="eyebrow">Live consent state (backend)</span><h2>Sharing and discovery authorizations</h2></div><ShieldCheck size={16} /></div>
      <Count state={issued} label="Evidence grants your organization issued" to="/evidence" />
      <Count state={received} label="Evidence grants shared with your organization" to="/evidence" />
      <Count state={auths} label="Discovery import authorizations" to="/discovery" />
      <p className="scope-note">These are enforced server-side: nothing is shared without a supplier-approved, scoped, expiring grant, and imports require an active authorization. Raw CBOMs and source code never leave this browser.</p>
    </Card>
  );
}
