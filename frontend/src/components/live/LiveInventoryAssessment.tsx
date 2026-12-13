import { Badge } from "../ui/Badge";
import { Card } from "../ui/Card";
import { fetchCryptoInventory } from "../../api/liveAnalyticsApi";
import { levelTone } from "../../api/liveIntelligence";
import { InlineAnalyticError, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";

const SOURCE: Record<string, string> = { cbom_ingestion: "CBOM ingestion (stored result)", engine_on_registry_facts: "Assessment engine on registry facts", none: "Not assessable" };

/** Live engine assessment of every registered crypto asset, with provenance and evidence freshness. */
export function LiveInventoryAssessment({ refreshKey }: { refreshKey: string }) {
  const report = useLiveAnalytic(fetchCryptoInventory, `inventory:${refreshKey}`);
  return (
    <Card className="table-card">
      <div className="card-header live-card-header"><div><span className="eyebrow">Quantum assessment (live calculation)</span><h2>Assessed cryptography</h2></div>{report.status === "ready" && <Badge tone="neutral">Ruleset {report.data.ruleset.version}</Badge>}</div>
      {report.status === "loading" && <div className="skeleton" />}
      {report.status === "error" && <InlineAnalyticError error={report.error} onRetry={report.reload} />}
      {report.status === "ready" && (<>
        <div className="metric-grid live-metric-row">
          <div><span>Assets</span><strong>{report.data.summary.total}</strong></div>
          <div><span>Quantum-vulnerable</span><strong>{report.data.summary.vulnerable}</strong></div>
          <div><span>Transitional / hybrid</span><strong>{report.data.summary.transitional} / {report.data.summary.hybrid}</strong></div>
          <div><span>Post-quantum</span><strong>{report.data.summary.post_quantum}</strong></div>
          <div><span>Unknown</span><strong>{report.data.summary.unknown}</strong></div>
          <div><span>Stale evidence / ruleset</span><strong>{report.data.summary.stale_evidence} / {report.data.summary.stale_ruleset}</strong></div>
        </div>
        {report.data.assets.length === 0 ? <div className="table-empty"><h3>No crypto assets</h3><p>Nothing to assess yet. An empty inventory is not evidence of safety.</p></div> : (
          <div className="responsive-table"><table>
            <thead><tr><th>Asset</th><th>Algorithm</th><th>Classification</th><th>Risk</th><th>Evidence</th><th>Provenance</th></tr></thead>
            <tbody>{report.data.assets.map((a) => (
              <tr key={a.asset_id} title={a.explanation}>
                <td><strong>{a.asset_id}</strong><small>{a.supplier_id ?? "no supplier"}{a.component_id ? ` · ${a.component_id}` : ""}</small></td>
                <td>{a.algorithm ?? <span className="muted">not recorded</span>}{a.hybrid && <small>hybrid</small>}</td>
                <td>{a.classification ? <Badge tone={a.classification === "vulnerable" ? "danger" : a.classification === "transitional" ? "warning" : "success"}>{humanize(a.classification)}</Badge> : <Badge tone="neutral">{humanize(a.status)}</Badge>}</td>
                <td><Badge tone={levelTone(a.risk_level)}>{a.risk_level}</Badge></td>
                <td>{a.evidence.state}{a.evidence.freshness === "stale" && <Badge tone="warning">stale</Badge>}</td>
                <td><small>{SOURCE[a.provenance.source] ?? a.provenance.source}{a.provenance.ruleset_current === false ? " · older ruleset" : ""}</small></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="demo-disclaimer">Classifications come from the existing assessment engine (stored CBOM results or the engine run on registry facts). A supplier CBOM is a declaration, not proof of deployment.</p>
      </>)}
    </Card>
  );
}
