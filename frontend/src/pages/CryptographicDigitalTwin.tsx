import { useMemo, useState, type PointerEvent, type WheelEvent } from "react";
import { Crosshair, Link2, Maximize2, Minus, Plus, X } from "lucide-react";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { PageHeader } from "../components/ui/PageHeader";
import { useOrganization } from "../context/OrganizationContext";
import { LiveLoadError } from "../components/LiveState";
import { useNavigate } from "react-router-dom";
import { fetchRisk } from "../api/liveAnalyticsApi";
import { levelTone, type Level } from "../api/liveIntelligence";
import { InlineAnalyticError, useLiveAnalytic } from "../components/live/LiveAnalyticsKit";

const KIND_OF_TYPE: Record<string, string> = { supplier: "supplier", product: "product_version", asset: "crypto_asset", service: "business_service" };

type Node = { id: string; name: string; type: string; x: number; y: number; detail: string; tier?: number; risk?: string; confidence?: string };
type Edge = { id: string; source: string; target: string; status: "confirmed" | "inferred"; critical?: boolean };

export function CryptographicDigitalTwin() {
  const { snapshot, loading, error, mode } = useOrganization();
  const [selected, setSelected] = useState<string | null>(null);
  const [tier, setTier] = useState("all");
  const [risk, setRisk] = useState("all");
  const [confidence, setConfidence] = useState("all");
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ px: number; py: number; x: number; y: number } | null>(null);
  const navigate = useNavigate();
  const isLive = snapshot?.source === "live";
  // Live mode: node risk is the backend's propagated risk (deterministic, explainable); never computed here.
  const riskReport = useLiveAnalytic(isLive ? () => fetchRisk() : null, `twin-risk:${snapshot?.live?.generatedAt ?? ""}`);
  const liveRisk = useMemo(() => new Map(riskReport.status === "ready" ? riskReport.data.nodes.map((n) => [`${n.node.kind}:${n.node.id}`, n] as const) : []), [riskReport]);
  const liveLevel = (type: string, id: string): Level => liveRisk.get(`${KIND_OF_TYPE[type] ?? type}:${id}`)?.propagated_level ?? "unknown";

  const graph = useMemo(() => {
    if (!snapshot) return { nodes: [] as Node[], edges: [] as Edge[] };
    // Live mode: stored edges and explicit ownership links only (no synthetic organization -> supplier links, no
    // heuristic criticality); node risk is the backend's propagated level, "unknown" until it has loaded.
    const live = snapshot.source === "live";
    const tierOf = (tier: number | null | undefined) => tier ?? undefined;
    const nodes: Node[] = [{ id: snapshot.organization.id, name: snapshot.organization.name, type: "organization", x: 40, y: 210, detail: snapshot.organization.industry ?? "Sector not configured" }];
    snapshot.suppliers.forEach((supplier, index) => nodes.push({ id: supplier.id, name: supplier.name, type: "supplier", x: 220, y: 38 + index * 88, detail: supplier.tier === null ? "Tier unknown" : `Tier ${supplier.tier} supplier`, tier: tierOf(supplier.tier), risk: live ? liveLevel("supplier", supplier.id) : supplier.readiness, confidence: supplier.evidenceStatus }));
    snapshot.products.forEach((product, index) => {
      const supplier = snapshot.suppliers.find((item) => item.id === product.supplierId);
      nodes.push({ id: product.id, name: product.name, type: "product", x: 430, y: 38 + index * 112, detail: `${product.category} · PQC ${product.pqcCapable === null ? "unknown" : product.pqcCapable ? "capable" : "not capable"}`, tier: tierOf(supplier?.tier), risk: live ? liveLevel("product", product.id) : supplier?.readiness, confidence: supplier?.evidenceStatus });
    });
    snapshot.assets.forEach((asset, index) => {
      const supplier = snapshot.suppliers.find((item) => item.id === asset.supplierId);
      nodes.push({ id: asset.id, name: asset.name, type: "asset", x: 640, y: 70 + index * 140, detail: `${asset.algorithm} · ${asset.evidenceStatus}`, tier: tierOf(supplier?.tier), risk: live ? liveLevel("asset", asset.id) : asset.exposure === "confirmed" ? "blocked" : asset.exposure === "potential" ? "partial" : "unknown", confidence: asset.evidenceStatus });
    });
    (snapshot.applications ?? []).forEach((application, index) => nodes.push({ id: application.id, name: application.name, type: "application", x: 850, y: 50 + index * 150, detail: `${application.owner} · ${application.criticality}`, risk: application.criticality === "critical" ? "blocked" : "partial", confidence: "observed" }));
    snapshot.businessServices.forEach((service, index) => nodes.push({ id: service.id, name: service.name, type: "service", x: 1040, y: 70 + index * 150, detail: `${service.criticality} · ${service.owner ?? "owner unknown"}`, risk: live ? liveLevel("service", service.id) : service.criticality === "critical" ? "blocked" : "partial", confidence: live ? "unknown" : "inferred" }));
    const edges: Edge[] = live ? [] : snapshot.suppliers.map((supplier) => ({ id: `org-${supplier.id}`, source: snapshot.organization.id, target: supplier.id, status: "confirmed" }));
    edges.push(...snapshot.dependencies.map((dependency) => ({ id: dependency.id, source: dependency.sourceId, target: dependency.targetId, status: dependency.status, critical: dependency.critical })));
    if (live) snapshot.assets.forEach((asset) => { if (asset.ownerId) edges.push({ id: `owner-${asset.id}`, source: asset.ownerId, target: asset.id, status: "confirmed" }); });
    else snapshot.assets.forEach((asset) => { if (asset.supplierId) edges.push({ id: `asset-${asset.id}`, source: asset.id, target: asset.supplierId, status: asset.evidenceStatus === "inferred" ? "inferred" : "confirmed", critical: asset.exposure === "confirmed" }); });
    (snapshot.applications ?? []).forEach((application) => {
      application.productIds.forEach((id) => edges.push({ id: `app-product-${id}-${application.id}`, source: application.id, target: id, status: "confirmed", critical: application.criticality === "critical" }));
      application.assetIds.forEach((id) => edges.push({ id: `app-asset-${id}-${application.id}`, source: application.id, target: id, status: "inferred", critical: application.criticality === "critical" }));
    });
    snapshot.businessServices.forEach((service) => service.dependencyIds.forEach((id) => { if (nodes.some((node) => node.id === id)) edges.push({ id: `service-${id}-${service.id}`, source: service.id, target: id, status: "confirmed", critical: service.criticality === "critical" }); }));
    return { nodes, edges };
  }, [snapshot, liveRisk]); // eslint-disable-line react-hooks/exhaustive-deps

  const nodes = useMemo(() => graph.nodes.filter((node) => {
    if (node.type === "supplier" || node.type === "product" || node.type === "asset") {
      if (tier !== "all" && String(node.tier) !== tier) return false;
      if (risk !== "all" && node.risk !== risk) return false;
      if (confidence !== "all" && node.confidence !== confidence) return false;
    }
    return true;
  }), [graph.nodes, tier, risk, confidence]);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const visibleEdges = graph.edges.filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target));
  const highlighted = useMemo(() => {
    if (!selected) return { upstream: new Set<string>(), downstream: new Set<string>() };
    const upstream = new Set<string>([selected]); const downstream = new Set<string>([selected]); let changed = true;
    while (changed) {
      changed = false;
      graph.edges.forEach((edge) => { if (upstream.has(edge.source) && !upstream.has(edge.target)) { upstream.add(edge.target); changed = true; } if (downstream.has(edge.target) && !downstream.has(edge.source)) { downstream.add(edge.source); changed = true; } });
    }
    return { upstream, downstream };
  }, [selected, graph.edges]);

  function pointerDown(event: PointerEvent<HTMLDivElement>) { if ((event.target as HTMLElement).closest(".graph-node")) return; setDrag({ px: event.clientX, py: event.clientY, x: pan.x, y: pan.y }); }
  function pointerMove(event: PointerEvent<HTMLDivElement>) { if (drag) setPan({ x: drag.x + event.clientX - drag.px, y: drag.y + event.clientY - drag.py }); }
  function wheel(event: WheelEvent<HTMLDivElement>) { event.preventDefault(); setScale((value) => Math.min(1.8, Math.max(.55, value - event.deltaY * .001))); }
  function resetView() { setScale(1); setPan({ x: 0, y: 0 }); setSelected(null); }
  if (loading) return <div className="page"><PageHeader title="Cryptographic Digital Twin" /><Card className="state-card"><div className="skeleton" /></Card></div>;
  if (error) return <LiveLoadError title="Cryptographic Digital Twin" error={error} />;
  if (!snapshot) return <div className="page"><PageHeader title="Cryptographic Digital Twin" /><Card className="state-card"><h2>No graph data</h2><p>Complete organization onboarding to build the digital twin.</p></Card></div>;
  const selectedNode = selected ? graph.nodes.find((node) => node.id === selected) : null;
  const live = snapshot.source === "live";

  return (
    <div className="page graph-page">
      <PageHeader title="Cryptographic Digital Twin" description={live ? "Live dependency graph from registered records, coloured by backend-propagated quantum risk" : "Fictional multi-tier supply-chain dependency graph"} actions={<><Badge tone={mode === "mock" ? "warning" : "success"}>{mode === "mock" ? "Mock graph" : "Live graph"}</Badge>{!live && <Button onClick={() => { window.location.href = `/simulation?supplier=${selectedNode?.type === "supplier" ? selectedNode.id : "sup-helix"}`; }}>Impact Simulation</Button>}</>} />
      {live && <p className="live-note">Edges are the stored dependency edges plus explicit crypto-asset ownership. Edges whose evidence is weaker than confirmed are drawn dashed. Node risk is the propagated level from the backend risk engine; select a supplier, product or asset to open its modeled blast radius.{snapshot.dependencies.length === 0 ? " No dependency edges are registered yet." : ""}</p>}
      {live && riskReport.status === "error" && <InlineAnalyticError error={riskReport.error} onRetry={riskReport.reload} />}
      <div className="graph-toolbar">
        <select value={tier} onChange={(event) => setTier(event.target.value)}><option value="all">All tiers</option><option value="1">Tier 1</option><option value="2">Tier 2</option><option value="3">Tier 3</option></select>
        {live
          ? <select value={risk} onChange={(event) => setRisk(event.target.value)}><option value="all">All risk</option>{["critical", "high", "medium", "low", "none", "unknown"].map((l) => <option key={l} value={l}>{l}</option>)}</select>
          : <select value={risk} onChange={(event) => setRisk(event.target.value)}><option value="all">All risk</option><option value="blocked">Blocked</option><option value="partial">Partial</option><option value="unknown">Unknown</option><option value="ready">Ready</option></select>}
        <select value={confidence} onChange={(event) => setConfidence(event.target.value)}><option value="all">All confidence</option><option>verified</option><option>confirmed</option><option>observed</option><option>claimed</option><option>inferred</option><option>stale</option><option>contradictory</option><option>unknown</option></select>
        <div className="graph-zoom"><button className="icon-button" onClick={() => setScale((value) => Math.max(.55, value - .1))}><Minus size={15} /></button><span>{Math.round(scale * 100)}%</span><button className="icon-button" onClick={() => setScale((value) => Math.min(1.8, value + .1))}><Plus size={15} /></button><button className="icon-button" onClick={resetView}><Maximize2 size={15} /></button></div>
      </div>
      <div className="graph-layout">
        <div className="graph-canvas" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} onWheel={wheel}>
          <div className="graph-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}>
            <svg className="graph-lines" width="1160" height="600" viewBox="0 0 1160 600">
              {visibleEdges.map((edge) => { const source = graph.nodes.find((node) => node.id === edge.source); const target = graph.nodes.find((node) => node.id === edge.target); if (!source || !target) return null; const critical = edge.critical || (!live && (edge.id === "dep-3" || edge.id === "dep-4")); const dimmed = selected && !highlighted.upstream.has(source.id) && !highlighted.downstream.has(target.id); return <line key={edge.id} x1={source.x + 132} y1={source.y + 32} x2={target.x} y2={target.y + 32} className={`${edge.status === "inferred" ? "edge-inferred" : "edge-confirmed"} ${critical ? "edge-critical" : ""} ${dimmed ? "edge-dimmed" : ""}`} />; })}
            </svg>
            {nodes.map((node) => <button key={node.id} className={`graph-node graph-node--${node.type} ${selected === node.id ? "graph-node--selected" : ""} ${selected && highlighted.upstream.has(node.id) ? "graph-node--upstream" : ""} ${selected && highlighted.downstream.has(node.id) ? "graph-node--downstream" : ""}`} style={{ left: node.x, top: node.y }} onClick={() => setSelected(node.id)}><span>{node.type}</span><strong>{node.name}</strong><small>{node.detail}</small></button>)}
          </div>
        </div>
        {selectedNode && <aside className="graph-drawer"><div className="drawer-header"><div><span className="eyebrow">{selectedNode.type}</span><h2>{selectedNode.name}</h2></div><button className="icon-button" onClick={() => setSelected(null)}><X size={18} /></button></div><div className="drawer-section"><span>Details</span><strong>{selectedNode.detail}</strong></div><div className="drawer-section"><span>{live ? "Propagated risk (backend)" : "Risk"}</span><Badge tone={live ? levelTone((selectedNode.risk ?? "unknown") as Level) : selectedNode.risk === "blocked" ? "danger" : selectedNode.risk === "unknown" ? "neutral" : "warning"}>{selectedNode.risk ?? "unknown"}</Badge></div>{live && liveRisk.get(`${KIND_OF_TYPE[selectedNode.type] ?? selectedNode.type}:${selectedNode.id}`) && <div className="drawer-section"><span>Explanation</span><small>{liveRisk.get(`${KIND_OF_TYPE[selectedNode.type] ?? selectedNode.type}:${selectedNode.id}`)!.explanation}</small></div>}{live && (selectedNode.type === "supplier" || selectedNode.type === "product" || selectedNode.type === "asset") && <div className="drawer-actions"><Button size="sm" variant="secondary" onClick={() => navigate(`/risk?kind=${KIND_OF_TYPE[selectedNode.type]}&id=${encodeURIComponent(selectedNode.id)}`)}>Blast radius</Button>{selectedNode.type === "supplier" && <Button size="sm" variant="ghost" onClick={() => navigate(`/simulation?supplier=${encodeURIComponent(selectedNode.id)}`)}>Simulate a delay</Button>}</div>}<div className="drawer-section"><span>Evidence confidence</span><strong>{selectedNode.confidence ?? "unknown"}</strong></div><div className="graph-highlight-summary"><Crosshair size={15} /><span>{highlighted.upstream.size - 1} upstream · {highlighted.downstream.size - 1} downstream</span></div></aside>}
      </div>
      <div className="graph-footer"><div className="graph-legend"><span><i className="legend-solid" />Confirmed</span><span><i className="legend-dashed" />Inferred</span><span><i className="legend-critical" />Critical blocker</span></div><div className="graph-controls"><Link2 size={14} />Drag to pan · Scroll to zoom</div></div>
    </div>
  );
}
