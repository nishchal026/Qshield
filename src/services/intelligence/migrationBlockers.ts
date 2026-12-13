import { createHash } from 'node:crypto';
import type {
  DetectedBlocker, MigrationBlockerReport, NodeRef, PlanEvaluation, SupplierMigrationCommitment,
} from '../../contracts/index.js';
import { nodeKey } from '../../repositories/common.js';
import type { PlanInput } from '../migration/planEvaluation.js';
import { assessAssets, levelRank } from './context.js';
import { propagateFrom, type RiskModel } from './riskPropagation.js';

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;

const blockerId = (...parts: string[]) => `blk-${createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16)}`;

function reachable(model: RiskModel, start: string): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const k = queue.shift()!;
    for (const e of model.graph.out.get(k) ?? []) if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
  }
  seen.delete(start);
  return seen;
}

export interface PlanContext { input: PlanInput; evaluation: PlanEvaluation }

/**
 * Deterministic migration blocker detection over the risk model and (optionally) a migration plan evaluation.
 * Every blocker has a stable id (hash of its code and subjects), a category from the MigrationBlocker contract, a
 * severity and an actionable recommendation. Nothing is invented: commitments are used only when recorded.
 */
export function detectBlockers(model: RiskModel, opts: { deadline: string | null; budgetConfigured: boolean; today: string; plan?: PlanContext | undefined }): DetectedBlocker[] {
  const out = new Map<string, DetectedBlocker>();
  const add = (b: Omit<DetectedBlocker, 'id'>, ...key: string[]) => {
    const id = blockerId(b.code, ...key);
    if (!out.has(id)) out.set(id, { id, ...b, description: b.description.slice(0, 500), recommended_action: b.recommended_action.slice(0, 300), related: b.related.slice(0, 20) });
  };
  const g = model.graph;
  const label = (k: string) => g.nodes.get(k)?.label ?? k;
  const assessments = new Map(assessAssets(model.data).map((a) => [nodeKey({ kind: 'crypto_asset', id: a.asset_id }), a]));
  const criticalServices = model.data.services.filter((s) => s.business_impact?.level === 'critical' || s.business_impact?.level === 'high')
    .sort((a, b) => a.id.localeCompare(b.id));
  const servicesReaching = new Map<string, string[]>();

  for (const s of criticalServices) {
    const key = nodeKey({ kind: 'business_service', id: s.id });
    const isCritical = s.business_impact?.level === 'critical';
    const reach = reachable(model, key);
    for (const k of reach) servicesReaching.set(k, [...(servicesReaching.get(k) ?? []), s.id]);
    const risk = propagateFrom(model, key);
    if (levelRank(risk.propagated_level) >= levelRank('high')) {
      const contributor = risk.top_path.at(-1)!;
      add({
        code: 'vulnerable_critical_dependency', kind: 'technical', severity: isCritical ? 'critical' : 'high',
        subject: contributor, task_id: null, evidence_state: 'inferred',
        description: `${s.alias} (${s.business_impact?.level} impact) depends on quantum-vulnerable cryptography: ${risk.explanation}`,
        recommended_action: `Prioritise migrating ${label(nodeKey(contributor))} or add an upgrade / replacement alternative to the plan.`,
        related: [{ kind: 'business_service', id: s.id }, ...risk.top_path],
      }, s.id, nodeKey(contributor));
    }
    const missing = [...reach].filter((k) => {
      const lvl = model.intrinsic.get(k);
      if (lvl === 'unknown') return true;
      const a = assessments.get(k);
      return a !== undefined && a.evidence.linked === 0 && (a.evidence.state === 'unknown' || a.evidence.state === 'inferred');
    }).sort();
    if (missing.length) {
      add({
        code: 'missing_critical_evidence', kind: 'missing_evidence', severity: isCritical ? 'high' : 'medium',
        subject: { kind: 'business_service', id: s.id }, task_id: null, evidence_state: 'unknown',
        description: `${s.alias} depends on ${missing.length} node(s) without assessment or supporting evidence; their quantum risk is unknown.`,
        recommended_action: 'Request sanitized CBOMs or evidence for the listed dependencies before committing to a schedule.',
        related: missing.map((k) => g.nodes.get(k)!.ref),
      }, s.id);
    }
  }

  for (const r of model.readiness) {
    const key = nodeKey({ kind: 'supplier', id: r.supplier_id });
    const reachedBy = servicesReaching.get(key) ?? [];
    if (r.counts.stale_evidence > 0) {
      add({
        code: 'stale_evidence', kind: 'missing_evidence', severity: reachedBy.length ? 'high' : 'medium',
        subject: { kind: 'supplier', id: r.supplier_id }, task_id: null, evidence_state: 'stale',
        description: `${r.alias}: ${r.counts.stale_evidence} asset(s) rely on stale, expired or contradictory evidence${reachedBy.length ? ` (used by ${reachedBy.join(', ')})` : ''}.`,
        recommended_action: 'Request refreshed evidence from the supplier and re-assess.',
        related: reachedBy.map((id) => ({ kind: 'business_service' as const, id })),
      }, r.supplier_id);
    }
  }

  const latest = new Map<string, SupplierMigrationCommitment>();
  for (const c of [...model.data.commitments].sort((a, b) => b.committed_date.localeCompare(a.committed_date) || a.id.localeCompare(b.id))) {
    if (!latest.has(c.supplier_id)) latest.set(c.supplier_id, c);
  }
  for (const [supplierId, c] of [...latest].sort(([a], [b]) => a.localeCompare(b))) {
    const r = model.readiness.find((x) => x.supplier_id === supplierId);
    if (opts.deadline && c.committed_date > opts.deadline) {
      add({
        code: 'commitment_after_deadline', kind: 'supplier_not_ready', severity: 'high',
        subject: { kind: 'supplier', id: supplierId }, task_id: null, evidence_state: c.evidence_state,
        description: `${r?.alias ?? supplierId} commits (${c.evidence_state}) to ${c.target_stage.replace(/_/g, ' ')} by ${c.committed_date}, after the migration deadline ${opts.deadline}.`,
        recommended_action: 'Negotiate an earlier date, or evaluate upgrade or replacement alternatives in Impact Simulation.',
        related: [],
      }, supplierId, c.id, opts.deadline);
    }
    if (c.target_stage === 'pqc_ready' && c.committed_date <= opts.today && r && r.counts.vulnerable > 0) {
      add({
        code: 'contradictory_commitment', kind: 'supplier_not_ready', severity: 'medium',
        subject: { kind: 'supplier', id: supplierId }, task_id: null, evidence_state: 'contradictory',
        description: `${r.alias} committed to be post-quantum ready by ${c.committed_date}, but ${r.counts.vulnerable} of its recorded assets are still quantum-vulnerable.`,
        recommended_action: 'Ask the supplier to reconcile the commitment with its current cryptographic inventory.',
        related: [],
      }, supplierId, c.id);
    }
  }

  if (!opts.deadline || !opts.budgetConfigured) {
    add({
      code: 'constraints_not_configured', kind: 'budget', severity: 'medium', subject: null, task_id: null, evidence_state: 'unknown',
      description: `The organization has no ${[!opts.budgetConfigured && 'migration budget', !opts.deadline && 'migration deadline'].filter(Boolean).join(' and ')}; feasibility cannot be determined.`,
      recommended_action: 'Set the migration budget and deadline in Organization Setup.',
      related: [],
    });
  }

  const plan = opts.plan;
  if (plan) {
    const ev = plan.evaluation;
    for (const i of ev.issues) {
      if (i.code === 'missing_duration' || i.code === 'missing_cost') {
        add({ code: 'missing_estimate', kind: 'budget', severity: ev.critical_task_ids.includes(i.task_id ?? '') ? 'high' : 'medium', subject: null, task_id: i.task_id, evidence_state: 'unknown', description: i.message, recommended_action: 'Record a duration and cost estimate (with its source) for this task.', related: [] }, i.code, i.task_id ?? '');
      } else if (i.code === 'dependency_cycle') {
        add({ code: 'plan_dependency_cycle', kind: 'technical', severity: 'critical', subject: null, task_id: i.task_id, evidence_state: 'inferred', description: i.message, recommended_action: 'Remove one predecessor link so the task graph is acyclic.', related: [] }, i.message);
      } else if (i.code === 'currency_mismatch') {
        add({ code: 'currency_mismatch', kind: 'budget', severity: 'high', subject: null, task_id: i.task_id, evidence_state: 'inferred', description: i.message, recommended_action: 'Express all estimates and the budget in the plan currency; no conversion is performed.', related: [] }, i.message);
      }
    }
    const tasks = new Map(plan.input.tasks.map((t) => [t.id, t]));
    for (const t of plan.input.tasks) {
      if (t.status !== 'in_progress' && t.status !== 'done') continue;
      const open = t.depends_on.filter((d) => { const p = tasks.get(d); return p && p.status !== 'done' && p.status !== 'cancelled'; });
      if (open.length) {
        add({ code: 'incomplete_prerequisite', kind: 'technical', severity: 'medium', subject: null, task_id: t.id, evidence_state: 'claimed', description: `Task ${t.id} is ${t.status.replace('_', ' ')} although its prerequisite(s) ${open.join(', ')} are not done.`, recommended_action: 'Confirm the prerequisite status or correct the task dependencies.', related: [] }, t.id);
      }
    }
    const covered = new Set<string>();
    for (const a of plan.input.alternatives) if (a.supplier_id) covered.add(a.supplier_id);
    for (const t of plan.input.tasks) { const s = plan.input.supplierOfTask(t); if (s && t.status !== 'cancelled') covered.add(s); }
    for (const r of model.readiness) {
      const reached = servicesReaching.get(nodeKey({ kind: 'supplier', id: r.supplier_id })) ?? [];
      if (r.counts.vulnerable > 0 && reached.length && !covered.has(r.supplier_id)) {
        add({ code: 'unavailable_alternative', kind: 'technical', severity: 'high', subject: { kind: 'supplier', id: r.supplier_id }, task_id: null, evidence_state: 'inferred', description: `${r.alias} has ${r.counts.vulnerable} vulnerable asset(s) used by critical services, but the plan has no task or alternative for it.`, recommended_action: 'Add a migration task or an upgrade / replacement alternative for this supplier.', related: reached.map((id) => ({ kind: 'business_service' as const, id })) }, r.supplier_id);
      }
    }
  }

  return [...out.values()].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
}

export function blockerReport(blockers: DetectedBlocker[], planId: string | null, truncated: boolean, now = new Date()): MigrationBlockerReport {
  const n = (s: DetectedBlocker['severity']) => blockers.filter((b) => b.severity === s).length;
  return {
    mode: 'real', generated_at: now.toISOString(), plan_id: planId, blockers: blockers.slice(0, 2000),
    summary: { total: blockers.length, critical: n('critical'), high: n('high'), medium: n('medium'), low: n('low') },
    truncated,
  };
}

export type { NodeRef };
