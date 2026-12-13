import {
  INTELLIGENCE_LIMITS, INTELLIGENCE_METHODOLOGY_VERSION, type AccessContext, type BlastRadiusReport, type NodeRef,
  type NodeRisk, type RiskPropagationReport, type SupplierReadinessReport,
} from '../../contracts/index.js';
import { ApiError } from '../../middleware/errors.js';
import { nodeKey } from '../../repositories/common.js';
import type { RiskPropagation } from '../boundaries.js';
import {
  assessAssets, buildGraph, levelOf, levelRank, loadOrgData, type DependencyGraph, type DependencyKind,
  type GraphEdge, type IntelligenceDeps, type OrgData,
} from './context.js';
import { readinessFromData } from './supplierReadiness.js';

/*
 * Risk propagation methodology v1.0 (docs/QUANTUM_INTELLIGENCE_ENGINE.md).
 * - Intrinsic risk: crypto assets from their engine assessment; suppliers from their readiness risk. Other nodes
 *   have no cryptography of their own (intrinsic null).
 * - A node's propagated risk is the MAXIMUM intrinsic risk reachable through its dependencies (dependent ->
 *   dependency), with one level of attenuation when the path contains an optional dependency. Using the maximum
 *   (not a sum or product) means repeated paths and cycles cannot inflate the result; each (node, attenuated) state
 *   is visited once, so traversal is cycle-safe and bounded by max_depth.
 * - Unknown dependencies (unassessed assets, insufficiently assessed suppliers, edges of unknown dependency type)
 *   make the result uncertain; a node reaching only unknowns is "unknown", never "none".
 */

export interface RiskModel {
  data: OrgData;
  graph: DependencyGraph;
  intrinsic: Map<string, string | null>; // key -> level ('unknown' allowed) or null (no own crypto)
  impact: Map<string, string>;
  readiness: SupplierReadinessReport[];
}

export function buildRiskModel(data: OrgData): RiskModel {
  const graph = buildGraph(data);
  const assessments = assessAssets(data);
  const readiness = readinessFromData(data, assessments);
  const intrinsic = new Map<string, string | null>();
  for (const key of graph.nodes.keys()) intrinsic.set(key, null);
  for (const a of assessments) intrinsic.set(nodeKey({ kind: 'crypto_asset', id: a.asset_id }), a.risk_level);
  for (const r of readiness) intrinsic.set(nodeKey({ kind: 'supplier', id: r.supplier_id }), r.quantum_migration_risk);
  const impact = new Map(data.services.map((s) => [nodeKey({ kind: 'business_service', id: s.id }), s.business_impact?.level ?? 'unknown']));
  return { data, graph, intrinsic, impact, readiness };
}

interface State { key: string; degraded: boolean; depth: number; parent: State | null }

/** Propagated risk of one node (exported for tests). */
export function propagateFrom(model: RiskModel, start: string, maxDepth: number = INTELLIGENCE_LIMITS.max_depth): NodeRisk {
  const g = model.graph;
  const node = g.nodes.get(start);
  if (!node) throw new Error(`unknown node ${start}`);
  const visited = new Map<string, State>(); // `${key}|${degraded}`
  const root: State = { key: start, degraded: false, depth: 0, parent: null };
  visited.set(`${start}|false`, root);
  const queue: State[] = [root];
  let uncertainEdge = false;
  while (queue.length) {
    const s = queue.shift()!;
    if (s.depth >= maxDepth) continue;
    for (const e of g.out.get(s.key) ?? []) {
      if (e.dependency === 'unknown') uncertainEdge = true;
      const degraded = s.degraded || e.dependency === 'optional';
      if (visited.has(`${e.to}|false`) || visited.has(`${e.to}|${degraded}`)) continue;
      const next: State = { key: e.to, degraded, depth: s.depth + 1, parent: s };
      visited.set(`${e.to}|${degraded}`, next);
      queue.push(next);
    }
  }
  let best: { rank: number; state: State } | null = null;
  let unknown = 0;
  let indirect = 0;
  const seenUnknown = new Set<string>();
  for (const s of visited.values()) {
    const level = model.intrinsic.get(s.key) ?? null;
    if (level === null) continue;
    if (level === 'unknown') { if (!seenUnknown.has(s.key)) { seenUnknown.add(s.key); unknown++; } continue; }
    const rank = Math.max(0, levelRank(level) - (s.degraded ? 1 : 0));
    if (s.depth >= 2 && rank > 0) indirect++;
    if (!best || rank > best.rank || (rank === best.rank && (s.depth < best.state.depth || (s.depth === best.state.depth && s.key < best.state.key)))) {
      best = { rank, state: s };
    }
  }
  const path: NodeRef[] = [];
  for (let s: State | null = best?.state ?? null; s; s = s.parent) path.unshift(g.nodes.get(s.key)!.ref);
  const propagated = best ? levelOf(best.rank) : 'unknown';
  const direct = (g.out.get(start) ?? []).map((e) => g.nodes.get(e.to)!.ref);
  const own = model.intrinsic.get(start) ?? null;
  const label = (r: NodeRef) => g.nodes.get(nodeKey(r))?.label ?? r.id;
  const uncertain = unknown > 0 || uncertainEdge;
  const explanation = !best
    ? (unknown ? `No assessed dependency was reached; ${unknown} dependency node(s) are unknown, so the risk is unknown (not low).`
      : 'No cryptographic dependency is recorded for this node, so its risk is unknown.')
    : best.state.depth === 0
      ? `Own cryptography: ${propagated}.${uncertain ? ' Some dependencies are unknown, so this is a lower bound.' : ''}`
      : `${propagated} via ${path.map(label).join(' -> ')}${best.state.degraded ? ' (attenuated one level by an optional dependency)' : ''}.${uncertain ? ' Unknown dependencies make this a lower bound.' : ''}`;
  return {
    node: node.ref, label: node.label, intrinsic_level: own as NodeRisk['intrinsic_level'],
    propagated_level: propagated,
    business_impact: (model.impact.get(start) ?? null) as NodeRisk['business_impact'],
    uncertain, unknown_dependencies: unknown,
    direct_contributors: direct.slice(0, 50), indirect_contributors: indirect,
    top_path: path.slice(0, INTELLIGENCE_LIMITS.max_depth + 1),
    explanation: explanation.slice(0, 400),
  };
}

/** Strongly connected components with more than one node (iterative Tarjan; deterministic). */
export function findCycles(g: DependencyGraph): NodeRef[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  for (const start of [...g.nodes.keys()].sort()) {
    if (idx.has(start)) continue;
    const work: { key: string; i: number }[] = [{ key: start, i: 0 }];
    idx.set(start, index); low.set(start, index); index++; stack.push(start); onStack.add(start);
    while (work.length) {
      const top = work[work.length - 1]!;
      const edges = g.out.get(top.key) ?? [];
      if (top.i < edges.length) {
        const to = edges[top.i++]!.to;
        if (!idx.has(to)) {
          idx.set(to, index); low.set(to, index); index++; stack.push(to); onStack.add(to);
          work.push({ key: to, i: 0 });
        } else if (onStack.has(to)) low.set(top.key, Math.min(low.get(top.key)!, idx.get(to)!));
        continue;
      }
      work.pop();
      if (work.length) { const parent = work[work.length - 1]!.key; low.set(parent, Math.min(low.get(parent)!, low.get(top.key)!)); }
      if (low.get(top.key) === idx.get(top.key)) {
        const comp: string[] = [];
        let k: string;
        do { k = stack.pop()!; onStack.delete(k); comp.push(k); } while (k !== top.key);
        if (comp.length > 1) out.push(comp.sort());
      }
    }
  }
  return out.sort((a, b) => a[0]!.localeCompare(b[0]!)).slice(0, 50).map((c) => c.slice(0, 200).map((k) => g.nodes.get(k)!.ref));
}

const DEP_ORDER: Record<DependencyKind, number> = { mandatory: 0, unknown: 1, optional: 2 };

/** Downstream (who depends on root) impact analysis: modeled, not an observed incident. */
export function blastRadius(model: RiskModel, root: NodeRef, maxDepth: number = INTELLIGENCE_LIMITS.max_depth): BlastRadiusReport {
  const g = model.graph;
  const rootKey = nodeKey(root);
  if (!g.nodes.has(rootKey)) throw new ApiError(404, 'not_found', 'Node not found.');
  interface Visit { key: string; depth: number; weakest: DependencyKind; parent: Visit | null }
  const visited = new Map<string, Visit>([[rootKey, { key: rootKey, depth: 0, weakest: 'mandatory', parent: null }]]);
  const queue = [visited.get(rootKey)!];
  let truncated = false;
  while (queue.length) {
    const v = queue.shift()!;
    const incoming = g.in.get(v.key) ?? [];
    if (v.depth >= maxDepth) { if (incoming.some((e) => !visited.has(e.from))) truncated = true; continue; }
    for (const e of incoming as GraphEdge[]) {
      if (visited.has(e.from)) continue;
      const weakest = DEP_ORDER[e.dependency] > DEP_ORDER[v.weakest] ? e.dependency : v.weakest;
      const next = { key: e.from, depth: v.depth + 1, weakest, parent: v };
      visited.set(e.from, next);
      queue.push(next);
    }
  }
  const pathOf = (v: Visit): NodeRef[] => { const p: NodeRef[] = []; for (let s: Visit | null = v; s; s = s.parent) p.push(g.nodes.get(s.key)!.ref); return p; };
  const affectedVisits = [...visited.values()].filter((v) => v.depth > 0).sort((a, b) => a.depth - b.depth || a.key.localeCompare(b.key));
  const affected = affectedVisits.map((v) => ({
    node: g.nodes.get(v.key)!.ref, label: g.nodes.get(v.key)!.label, depth: v.depth,
    relation: v.depth === 1 ? 'direct' as const : 'indirect' as const, via_dependency: v.weakest, path: pathOf(v).slice(0, INTELLIGENCE_LIMITS.max_depth + 1),
  }));
  const services = affectedVisits.filter((v) => v.key.startsWith('business_service:')).map((v) => {
    const level = (model.impact.get(v.key) ?? 'unknown') as BlastRadiusReport['business_services'][number]['impact_level'];
    return { id: g.nodes.get(v.key)!.ref.id, label: g.nodes.get(v.key)!.label, impact_level: level, critical: level === 'critical' || level === 'high', depth: v.depth, via_dependency: v.weakest };
  });
  const rootRisk = propagateFrom(model, rootKey);
  const factors = [`Root risk: ${rootRisk.propagated_level}. ${rootRisk.explanation}`.slice(0, 400)];
  if (root.kind === 'supplier') {
    const r = model.readiness.find((x) => x.supplier_id === root.id);
    if (r) factors.push(`Supplier readiness: ${r.readiness_class.replace(/_/g, ' ')} (score ${r.readiness_score ?? 'n/a'}, ${r.counts.vulnerable} vulnerable, ${r.counts.unknown} unknown asset(s)).`);
  }
  const optional = affected.filter((a) => a.via_dependency === 'optional').length;
  if (optional) factors.push(`${optional} affected node(s) depend on the root only through optional dependencies.`);
  const unknownDeps = affected.filter((a) => a.via_dependency === 'unknown').length;
  if (unknownDeps) factors.push(`${unknownDeps} affected node(s) are linked through dependencies of unknown type.`);
  if (!affected.length) factors.push('No recorded node depends on the root. Unrecorded dependencies are not visible to this model.');
  return {
    mode: 'real', generated_at: new Date().toISOString(), modeled: true,
    statement: 'Modeled dependency impact derived from recorded relationships. It is not an observed security incident or a measured outage.',
    root, root_label: g.nodes.get(rootKey)!.label, root_risk: rootRisk.propagated_level,
    affected, business_services: services,
    summary: { direct: affected.filter((a) => a.relation === 'direct').length, indirect: affected.filter((a) => a.relation === 'indirect').length, business_services: services.length, critical_services: services.filter((s) => s.critical).length },
    contributing_factors: factors.slice(0, 20), truncated,
  };
}

export function riskReport(model: RiskModel, now = new Date()): RiskPropagationReport {
  const keys = [...model.graph.nodes.keys()].sort();
  return {
    mode: 'real', generated_at: now.toISOString(), methodology_version: INTELLIGENCE_METHODOLOGY_VERSION,
    nodes: keys.map((k) => propagateFrom(model, k)),
    cycles: findCycles(model.graph),
    truncated: model.data.truncated,
    limits: { max_depth: INTELLIGENCE_LIMITS.max_depth, max_nodes_per_kind: INTELLIGENCE_LIMITS.max_nodes_per_kind, max_edges: INTELLIGENCE_LIMITS.max_edges },
  };
}

/** Risk propagation / blast radius service; also implements the RiskPropagation boundary. */
export class RiskPropagationService implements RiskPropagation {
  constructor(private readonly deps: IntelligenceDeps) {}

  model(ctx: AccessContext): RiskModel { return buildRiskModel(loadOrgData(this.deps, ctx)); }

  report(ctx: AccessContext, filter?: NodeRef['kind']): RiskPropagationReport {
    const r = riskReport(this.model(ctx));
    return filter ? { ...r, nodes: r.nodes.filter((n) => n.node.kind === filter) } : r;
  }

  blastRadius(ctx: AccessContext, root: NodeRef): BlastRadiusReport {
    if (!['supplier', 'product_version', 'crypto_asset'].includes(root.kind)) {
      throw new ApiError(400, 'validation_failed', 'Request validation failed.', [{ path: 'kind', reason: 'must be supplier, product_version or crypto_asset' }]);
    }
    return blastRadius(this.model(ctx), root);
  }

  async propagate(ctx: AccessContext, roots: NodeRef[]): Promise<Map<string, { level: NodeRisk['propagated_level'] }>> {
    const model = this.model(ctx);
    return new Map(roots.filter((r) => model.graph.nodes.has(nodeKey(r))).map((r) => [nodeKey(r), { level: propagateFrom(model, nodeKey(r)).propagated_level }]));
  }
}
