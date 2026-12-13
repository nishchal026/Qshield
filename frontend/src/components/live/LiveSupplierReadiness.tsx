import { Fragment, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { fetchSupplierReadiness } from "../../api/liveAnalyticsApi";
import { READINESS_LABEL, levelTone, type WireSupplierReadiness } from "../../api/liveIntelligence";
import { ExplanationList, InlineAnalyticError, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";

const classTone = (c: WireSupplierReadiness["readiness_class"]) => (c === "ready" ? "success" : c === "partially_ready" ? "warning" : c === "not_ready" ? "danger" : "neutral") as "success" | "warning" | "danger" | "neutral";
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

/** Live supplier readiness table (backend engine, documented formula). Separate score, risk, confidence and coverage. */
export function LiveSupplierReadiness({ refreshKey }: { refreshKey: string }) {
  const navigate = useNavigate();
  const report = useLiveAnalytic(fetchSupplierReadiness, `readiness:${refreshKey}`);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <Card className="table-card">
      <div className="card-header live-card-header"><div><span className="eyebrow">Quantum readiness (live calculation)</span><h2>Supplier readiness</h2></div><ShieldCheck size={16} /></div>
      {report.status === "loading" && <div className="skeleton" />}
      {report.status === "error" && <InlineAnalyticError error={report.error} onRetry={report.reload} />}
      {report.status === "ready" && report.data.suppliers.length === 0 && <div className="table-empty"><h3>No suppliers to assess</h3><p>Register suppliers and their cryptography to compute readiness.</p></div>}
      {report.status === "ready" && report.data.suppliers.length > 0 && (
        <div className="responsive-table"><table>
          <thead><tr><th>Supplier</th><th>Readiness</th><th>Score</th><th>Migration risk</th><th>Evidence confidence</th><th>Coverage</th><th>Assets (vuln / unknown / stale)</th><th>Commitment</th></tr></thead>
          <tbody>{report.data.suppliers.map((s) => (<Fragment key={s.supplier_id}>
            <tr className="clickable-row" tabIndex={0} aria-expanded={open === s.supplier_id} onClick={() => setOpen(open === s.supplier_id ? null : s.supplier_id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpen(open === s.supplier_id ? null : s.supplier_id); } }}>
              <td><strong>{s.alias}</strong><small>{s.supplier_id} · stage {humanize(s.stage)}</small></td>
              <td><Badge tone={classTone(s.readiness_class)}>{READINESS_LABEL[s.readiness_class]}</Badge></td>
              <td>{s.readiness_score === null ? "Not scored" : `${s.readiness_score}/100`}</td>
              <td><Badge tone={levelTone(s.quantum_migration_risk)}>{s.quantum_migration_risk}</Badge></td>
              <td>{s.evidence_confidence.level}{s.evidence_confidence.score === null ? "" : ` (${s.evidence_confidence.score})`}</td>
              <td>{pct(s.assessment_coverage)}</td>
              <td>{s.counts.assets} ({s.counts.vulnerable} / {s.counts.unknown} / {s.counts.stale_evidence + s.counts.stale_ruleset})</td>
              <td>{s.commitment ? <><span>{humanize(s.commitment.target_stage)} by {s.commitment.committed_date}</span>{s.commitment.after_deadline && <Badge tone="danger">after deadline</Badge>}<small>{s.commitment.evidence_state}</small></> : <span className="muted">none recorded</span>}</td>
            </tr>
            {open === s.supplier_id && (
              <tr className="live-detail-row"><td colSpan={8}>
                <ExplanationList lines={s.explanation} />
                {s.contributing_assets.length > 0 && <ul className="live-explanation">{s.contributing_assets.map((a) => <li key={a.asset_id}><strong>{a.asset_id}</strong>: {a.reason}{a.points === null ? "" : ` (${a.points} points, weight ${a.weight})`}</li>)}</ul>}
                {s.recommended_actions.length > 0 && <ul className="live-explanation">{s.recommended_actions.map((a) => <li key={a.code}><Badge tone={a.priority === "high" ? "danger" : a.priority === "medium" ? "warning" : "neutral"}>{a.priority}</Badge> {a.action}</li>)}</ul>}
                <div className="form-footer"><Button size="sm" variant="ghost" onClick={() => navigate(`/risk?kind=supplier&id=${encodeURIComponent(s.supplier_id)}`)}>Blast radius</Button><Button size="sm" variant="ghost" onClick={() => navigate(`/simulation?supplier=${encodeURIComponent(s.supplier_id)}`)}>Simulate a delay</Button></div>
              </td></tr>
            )}
          </Fragment>))}</tbody>
        </table></div>
      )}
      {report.status === "ready" && <p className="demo-disclaimer">Methodology {report.data.methodology_version}: score = weighted share of migrated cryptography among assessed assets; "ready" needs every asset assessed as post-quantum with fresh, adequately confident evidence. Missing information lowers coverage and confidence and is never treated as zero risk. Commitments are claims and do not change the score.</p>}
    </Card>
  );
}
