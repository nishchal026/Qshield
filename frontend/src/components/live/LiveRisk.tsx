import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Network, Radar } from "lucide-react";
import { Badge } from "../ui/Badge";
import { Card } from "../ui/Card";
import { PageHeader } from "../ui/PageHeader";
import { fetchBlastRadius, fetchRisk } from "../../api/liveAnalyticsApi";
import { levelTone, type NodeRef, type WireNodeRisk } from "../../api/liveIntelligence";
import { ExplanationList, InlineAnalyticError, LiveAnalyticError, LiveAnalyticLoading, LiveEmpty, humanize, useLiveAnalytic } from "./LiveAnalyticsKit";

const ROOT_KINDS = new Set(["supplier", "product_version", "crypto_asset"]);
const keyOf = (n: NodeRef) => `${n.kind}:${n.id}`;

/** Live Quantum Risk: deterministic risk propagation over recorded dependencies plus modeled blast radius. */
export function LiveRisk() {
  const report = useLiveAnalytic(() => fetchRisk(), "risk");
  const [params, setParams] = useSearchParams();
  const rootParam = params.get("kind") && params.get("id") ? `${params.get("kind")}:${params.get("id")}` : "";

  const nodes = report.status === "ready" ? report.data.nodes : [];
  const labels = useMemo(() => new Map(nodes.map((n) => [keyOf(n.node), n.label ?? n.node.id])), [nodes]);
  const roots = nodes.filter((n) => ROOT_KINDS.has(n.node.kind));
  const defaultRoot = roots.find((n) => n.node.kind === "supplier" && (n.propagated_level === "critical" || n.propagated_level === "high")) ?? roots[0];
  const [root, setRoot] = useState("");
  useEffect(() => { if (rootParam) setRoot(rootParam); }, [rootParam]);
  const selected = root || (defaultRoot ? keyOf(defaultRoot.node) : "");
  const [kind, id] = selected ? [selected.slice(0, selected.indexOf(":")), selected.slice(selected.indexOf(":") + 1)] : ["", ""];
  const blast = useLiveAnalytic(selected ? () => fetchBlastRadius(kind, id) : null, `blast:${selected}`);

  if (report.status === "loading") return <LiveAnalyticLoading title="Quantum Risk & Blast Radius" />;
  if (report.status === "error") return <LiveAnalyticError title="Quantum Risk & Blast Radius" error={report.error} onRetry={report.reload} />;
  if (!nodes.length) return <LiveEmpty title="Quantum Risk & Blast Radius" heading="No dependency data yet">Register suppliers, products, crypto assets and dependency edges to compute risk propagation. An empty graph is not evidence of low risk.</LiveEmpty>;

  const order = { business_service: 0, supplier: 1, product_version: 2, crypto_asset: 3 } as Record<string, number>;
  const visible = nodes.filter((n) => n.node.kind in order).sort((a, b) => (order[a.node.kind]! - order[b.node.kind]!) || a.node.id.localeCompare(b.node.id));
  const path = (n: WireNodeRisk) => n.top_path.map((p) => labels.get(keyOf(p)) ?? p.id).join(" → ");

  return (
    <div className="page">
      <PageHeader title="Quantum Risk & Blast Radius" description="Risk propagated through recorded dependencies (deterministic, explainable). Blast radius is modeled impact, not an observed incident." actions={<><Badge tone="success">Live calculation</Badge><Badge tone="neutral">Methodology {report.data.methodology_version}</Badge></>} />
      {report.data.truncated && <p className="live-note">The graph exceeded the analysis limits; results cover the first {report.data.limits.max_nodes_per_kind} nodes per kind and are a lower bound.</p>}
      {report.data.cycles.length > 0 && <p className="live-note">{report.data.cycles.length} dependency cycle(s) detected and handled safely: {report.data.cycles.map((c) => c.map((n) => labels.get(keyOf(n)) ?? n.id).join(" ↔ ")).join("; ")}.</p>}

      <Card className="table-card">
        <div className="card-header live-card-header"><div><span className="eyebrow">Risk propagation</span><h2>Propagated quantum risk</h2></div><Radar size={16} /></div>
        <div className="responsive-table"><table>
          <thead><tr><th>Node</th><th>Own risk</th><th>Propagated</th><th>Business impact</th><th>Worst path</th><th>Uncertainty</th></tr></thead>
          <tbody>{visible.map((n) => (
            <tr key={keyOf(n.node)} className={ROOT_KINDS.has(n.node.kind) ? "clickable-row" : undefined} tabIndex={ROOT_KINDS.has(n.node.kind) ? 0 : undefined}
              onClick={() => { if (ROOT_KINDS.has(n.node.kind)) { setRoot(keyOf(n.node)); setParams({ kind: n.node.kind, id: n.node.id }); } }}>
              <td><strong>{n.label ?? n.node.id}</strong><small>{humanize(n.node.kind)}</small></td>
              <td>{n.intrinsic_level ? <Badge tone={levelTone(n.intrinsic_level)}>{n.intrinsic_level}</Badge> : <span className="muted">—</span>}</td>
              <td><Badge tone={levelTone(n.propagated_level)}>{n.propagated_level}</Badge></td>
              <td>{n.business_impact ?? <span className="muted">—</span>}</td>
              <td title={n.explanation}><small>{n.top_path.length > 1 ? path(n) : n.explanation}</small></td>
              <td>{n.uncertain ? <Badge tone="warning">{n.unknown_dependencies} unknown</Badge> : <span className="muted">none</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>

      <Card className="overview-card">
        <div className="card-header live-card-header"><div><span className="eyebrow">Modeled blast radius</span><h2>{blast.status === "ready" ? blast.data.root_label ?? id : "Select a supplier, product or asset"}</h2></div><Network size={16} /></div>
        <label className="field live-inline-field"><span>Root</span>
          <select value={selected} onChange={(event) => { setRoot(event.target.value); const r = roots.find((x) => keyOf(x.node) === event.target.value); if (r) setParams({ kind: r.node.kind, id: r.node.id }); }}>
            {roots.map((n) => <option key={keyOf(n.node)} value={keyOf(n.node)}>{humanize(n.node.kind)}: {n.label ?? n.node.id}</option>)}
          </select>
        </label>
        {blast.status === "loading" && <div className="skeleton" />}
        {blast.status === "error" && <InlineAnalyticError error={blast.error} onRetry={blast.reload} />}
        {blast.status === "ready" && (<>
          <p className="live-note">{blast.data.statement}</p>
          <div className="metric-grid live-metric-row">
            <div><span>Root risk</span><strong><Badge tone={levelTone(blast.data.root_risk)}>{blast.data.root_risk}</Badge></strong></div>
            <div><span>Direct dependents</span><strong>{blast.data.summary.direct}</strong></div>
            <div><span>Indirect dependents</span><strong>{blast.data.summary.indirect}</strong></div>
            <div><span>Critical services</span><strong>{blast.data.summary.critical_services} of {blast.data.summary.business_services}</strong></div>
          </div>
          {blast.data.business_services.length === 0 ? <p className="muted">No registered business service depends on this node through recorded dependencies.</p> : blast.data.business_services.map((s) => (
            <div className="service-row" key={s.id}><div><strong>{s.label ?? s.id}</strong><p>Depth {s.depth} · via {s.via_dependency} dependency</p></div><Badge tone={s.critical ? "danger" : "warning"}>{s.impact_level} impact</Badge></div>
          ))}
          <ExplanationList lines={blast.data.contributing_factors} />
        </>)}
      </Card>
      <p className="demo-disclaimer">Live calculation from recorded data (generated {report.data.generated_at}). Unknown dependencies are uncertainty, not safety: a level marked uncertain is a lower bound.</p>
    </div>
  );
}
