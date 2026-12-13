import {
  ActionListSchema, AlertListSchema, MigrationDecisionReportSchema,
  type AccessContext, type Action, type ActionList, type Alert, type AlertList, type DetectedBlocker, type MigrationDecisionReport,
  type Permission, type PlanningPlan,
} from '../../contracts/index.js';
import { ASSESSMENT_RULESET } from '../../rules/crypto/engine.js';
import { can } from '../accessControl.js';
import { assessAssets, loadOrgData, type IntelligenceDeps } from '../intelligence/context.js';
import { riskReport, buildRiskModel } from '../intelligence/riskPropagation.js';
import { readinessFromData } from '../intelligence/supplierReadiness.js';
import type { MigrationEngineService } from '../migration/migrationEngine.js';
import type { PassportService } from '../passport/passportService.js';
import type { ReassessmentService } from '../reassessment/reassessor.js';
import type { TrustNetworkService } from '../trust/trustNetwork.js';

const DAY_MS = 86_400_000;
const has = (ctx: AccessContext, ...perms: Permission[]) => perms.every((p) => can(ctx, p));
const safeId = (s: string) => s.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120);

export const ASSUMPTIONS = [
  'Durations are elapsed calendar days with unlimited parallel resources (critical path method); no business calendar or resource levelling.',
  'Money is integer minor units of the plan currency; no currency conversion is performed.',
  'Supplier commitments and CBOM declarations are claims unless their evidence state says otherwise.',
  'Missing or stale evidence is treated as uncertainty, never as evidence of safety.',
  'Optimization covers only the plan\'s stored alternatives (bounded exhaustive search, disclosed in the result).',
];
export const LIMITATIONS = [
  'Results reflect only the data recorded in this QShield workspace; unrecorded suppliers, assets and dependencies are not assessed.',
  'Blast radius and business impact are modeled from recorded dependency edges, not observed incidents.',
  'No external threat-advisory feed is connected; alerts come from local reassessment and evidence state only.',
  'A valid Quantum Passport proves origin and integrity of a signed document, not that the claims are true or that anything is quantum-safe.',
  'Authentication is development-grade (local API keys); there is no production identity provider.',
];

function activePlan(engine: MigrationEngineService, deps: IntelligenceDeps, ctx: AccessContext): PlanningPlan | undefined {
  const list = deps.migration.listPlans(ctx, { limit: 50, offset: 0 }).data;
  void engine;
  return list.find((p) => p.status === 'active') ?? list[0];
}

const blockerCategory = (b: DetectedBlocker): Action['category'] =>
  b.code.includes('evidence') ? 'evidence' : b.code.includes('commitment') ? 'supplier' : b.code === 'vulnerable_critical_dependency' ? 'dependency' : 'plan';

/**
 * Action Centre, Threat Radar alerts and the migration decision report. All content is derived on demand from the
 * existing engines and stored records of the caller's scope; sections the caller lacks permission for are reported
 * as not_permitted rather than silently omitted.
 */
export class OperationsService {
  constructor(private readonly deps: IntelligenceDeps, private readonly engine: MigrationEngineService, private readonly passports: PassportService,
    private readonly trust: TrustNetworkService, private readonly reassessment: ReassessmentService) {}

  actions(ctx: AccessContext, now = new Date()): ActionList {
    const actions: Action[] = [];
    const sections: Record<string, 'included' | 'not_permitted' | 'no_plan'> = {};
    const plan = has(ctx, 'plan:read') ? activePlan(this.engine, this.deps, ctx) : undefined;
    const blockers = this.engine.blockers(ctx, plan?.id, now);
    sections.blockers = 'included';
    sections.plan = !has(ctx, 'plan:read') ? 'not_permitted' : plan ? 'included' : 'no_plan';
    for (const b of blockers.blockers) {
      actions.push({ id: `act-${safeId(b.id)}`, priority: b.severity === 'critical' || b.severity === 'high' ? 'high' : b.severity, category: blockerCategory(b),
        title: b.recommended_action, reason: b.description, related: b.subject, source: { rule: b.code, endpoint: '/api/v1/intelligence/migration-blockers' } });
    }
    const data = loadOrgData(this.deps, ctx);
    for (const r of readinessFromData(data)) {
      for (const a of r.recommended_actions) {
        actions.push({ id: `act-rd-${safeId(r.supplier_id)}-${safeId(a.code)}`, priority: a.priority, category: 'supplier', title: a.action,
          reason: `${r.alias}: readiness ${r.readiness_class.replace(/_/g, ' ')} (score ${r.readiness_score ?? 'not available'}, evidence confidence ${r.evidence_confidence.level}).`,
          related: { kind: 'supplier', id: r.supplier_id }, source: { rule: a.code, endpoint: '/api/v1/intelligence/supplier-readiness' } });
      }
    }
    if (plan) {
      const ev = this.engine.schedule(ctx, plan.id).evaluation;
      if (ev.feasibility !== 'feasible') {
        actions.push({ id: `act-plan-${safeId(plan.id)}-${ev.feasibility}`, priority: 'high', category: 'plan',
          title: `Review migration plan "${plan.name}": ${ev.feasibility.replace(/_/g, ' ')}`,
          reason: ev.explanation[0] ?? 'The baseline schedule does not meet the configured budget and deadline.',
          related: null, source: { rule: `plan_${ev.feasibility}`, endpoint: `/api/v1/migration/plans/${plan.id}/schedule` } });
        if (has(ctx, 'simulation:run', 'graph:read', 'evidence:read')) {
          const opt = this.engine.optimize(ctx, plan.id);
          if (opt.recommended) {
            actions.push({ id: `act-opt-${safeId(plan.id)}`, priority: 'high', category: 'plan', title: `Consider: ${opt.recommended.labels.join(' + ') || 'base plan'}`,
              reason: `The optimizer found a feasible combination: week ${opt.recommended.completion_week ?? '—'}, total ${opt.recommended.total_cost_minor ?? '—'} minor units ${ev.currency}. ${opt.search.statement}`,
              related: null, source: { rule: 'optimizer_recommendation', endpoint: `/api/v1/migration/plans/${plan.id}/optimize` } });
          }
          sections.optimizer = 'included';
        } else sections.optimizer = 'not_permitted';
      }
    }
    if (has(ctx, 'passport:verify')) {
      sections.passports = 'included';
      for (const p of this.passports.list(ctx, { limit: 100, offset: 0 }).data) {
        const subject = { kind: 'product_version' as const, id: p.data.subject.product_version_id };
        if (p.meta.status === 'revoked') actions.push({ id: `act-pp-rev-${safeId(p.data.id)}`, priority: 'medium', category: 'passport', title: `Review revoked passport for ${p.data.subject.product_alias ?? subject.id}`, reason: `Revoked (${p.meta.revocation?.reason ?? 'unspecified'}); issue a new passport if the product is still in scope.`, related: subject, source: { rule: 'passport_revoked', endpoint: '/api/v1/passports' } });
        else if (p.meta.status === 'expired') actions.push({ id: `act-pp-exp-${safeId(p.data.id)}`, priority: 'medium', category: 'passport', title: `Re-issue expired passport for ${p.data.subject.product_alias ?? subject.id}`, reason: `Expired ${p.data.valid_until}.`, related: subject, source: { rule: 'passport_expired', endpoint: '/api/v1/passports' } });
        else if (p.data.valid_until && Date.parse(p.data.valid_until) - now.getTime() < 14 * DAY_MS) actions.push({ id: `act-pp-soon-${safeId(p.data.id)}`, priority: 'low', category: 'passport', title: `Passport for ${p.data.subject.product_alias ?? subject.id} expires soon`, reason: `Valid until ${p.data.valid_until}.`, related: subject, source: { rule: 'passport_expiring', endpoint: '/api/v1/passports' } });
      }
    } else sections.passports = 'not_permitted';
    if (has(ctx, 'supplier:respond')) {
      sections.trust_inbox = 'included';
      for (const r of this.trust.listInbox(ctx, now).filter((x) => x.status === 'open')) {
        actions.push({ id: `act-req-${safeId(r.id)}`, priority: 'medium', category: 'trust', title: 'Respond to an evidence request',
          reason: `Requested kinds: ${r.requested_kinds.join(', ')} (${r.purpose.replace(/_/g, ' ')})${r.due ? `, due ${r.due}` : ''}.`, related: null,
          source: { rule: 'evidence_request_open', endpoint: '/api/v1/trust/inbox/evidence-requests' } });
      }
    } else sections.trust_inbox = 'not_permitted';
    if (has(ctx, 'evidence:read', 'supplier:invite')) {
      sections.trust_grants = 'included';
      for (const g of this.trust.listReceivedGrants(ctx)) {
        if (g.meta.status === 'active' && g.data.expires_at && Date.parse(g.data.expires_at) - now.getTime() < 7 * DAY_MS) {
          actions.push({ id: `act-grant-${safeId(g.data.id)}`, priority: 'low', category: 'trust', title: 'Shared supplier evidence access expires soon', reason: `Grant expires ${g.data.expires_at}; request renewed access if still needed.`, related: null, source: { rule: 'grant_expiring', endpoint: '/api/v1/trust/grants/received' } });
        }
      }
    } else sections.trust_grants = 'not_permitted';
    const seen = new Set<string>();
    const order = { high: 0, medium: 1, low: 2 };
    const unique = actions.filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true))).sort((a, b) => order[a.priority] - order[b.priority] || a.id.localeCompare(b.id));
    return ActionListSchema.parse({ mode: 'real', generated_at: now.toISOString(), actions: unique.slice(0, 500), sections,
      statement: 'Actions are derived from backend findings (blockers, readiness, plan feasibility, passports, trust requests). Nothing is generated without a source finding.' });
  }

  alerts(ctx: AccessContext, now = new Date()): AlertList {
    const alerts: Alert[] = [];
    for (const run of this.reassessment.list(ctx, 50)) {
      run.changes.forEach((c, i) => alerts.push({ id: `al-${safeId(run.id)}-${i}`, severity: c.severity, title: c.message.slice(0, 200),
        detail: `Detected by reassessment after ${run.trigger.type.replace(/_/g, ' ')}${c.from !== null ? ` (${c.from} → ${c.to})` : ''}.`,
        subject: c.subject, occurred_at: run.completed_at, source: 'reassessment', ref: run.id }));
    }
    const data = loadOrgData(this.deps, ctx);
    for (const e of data.evidence) {
      if (e.data.state === 'stale' || e.meta.expired) {
        alerts.push({ id: `al-ev-${safeId(e.data.id)}`, severity: 'medium', title: `Evidence ${e.data.id} is stale or expired`,
          detail: `${e.data.kind.replace(/_/g, ' ')} on ${e.data.subject.kind} ${e.data.subject.id}${e.data.expires_at ? `, expired ${e.data.expires_at}` : ''}. Stale evidence is uncertainty, not safety.`,
          subject: e.data.subject, occurred_at: e.data.expires_at ?? e.data.collected_at, source: 'evidence_lifecycle', ref: e.data.id });
      }
    }
    if (has(ctx, 'passport:verify')) {
      for (const p of this.passports.list(ctx, { limit: 100, offset: 0 }).data) {
        if (p.meta.revocation) alerts.push({ id: `al-pp-${safeId(p.data.id)}`, severity: 'high', title: `Passport ${p.data.id} revoked`, detail: `Reason: ${p.meta.revocation.reason.replace(/_/g, ' ')}.`, subject: { kind: 'product_version', id: p.data.subject.product_version_id }, occurred_at: p.meta.revocation.revoked_at, source: 'passport', ref: p.data.id });
      }
    }
    alerts.push({ id: 'al-ruleset', severity: 'info', title: `Assessment ruleset ${ASSESSMENT_RULESET.version}`, detail: `Classifications use NIST standards status as of ${ASSESSMENT_RULESET.standards_status_as_of} (static, dated catalogue).`, subject: null, occurred_at: `${ASSESSMENT_RULESET.standards_status_as_of}T00:00:00Z`, source: 'local_ruleset', ref: null });
    const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
    alerts.sort((a, b) => order[a.severity] - order[b.severity] || b.occurred_at.localeCompare(a.occurred_at));
    return AlertListSchema.parse({ mode: 'real', generated_at: now.toISOString(),
      advisory_feed: { connected: false, statement: 'No external threat-advisory feed is connected. QShield does not invent incidents or supplier vulnerabilities; alerts below come from local evidence state and reassessment only.' },
      alerts: alerts.slice(0, 500), statement: 'Evidence-driven local alerts. Not a real-time threat intelligence feed.' });
  }

  report(ctx: AccessContext, now = new Date()): MigrationDecisionReport {
    const data = loadOrgData(this.deps, ctx);
    const org = data.organization;
    const notPermitted = (perm: string) => ({ status: 'not_permitted' as const, reason: `Requires ${perm}.` });
    const assets = assessAssets(data);
    const n = (f: (a: (typeof assets)[number]) => boolean) => assets.filter(f).length;
    const readiness = readinessFromData(data, assets);
    const risk = riskReport(buildRiskModel(data), now);
    const plan = has(ctx, 'plan:read') ? activePlan(this.engine, this.deps, ctx) : undefined;
    const byState: Record<string, number> = {};
    for (const e of data.evidence) byState[e.data.state] = (byState[e.data.state] ?? 0) + 1;
    const report = {
      mode: 'real', report_version: '1.0', generated_at: now.toISOString(), generated_by: ctx.principal_id,
      fictional: !!plan?.fictional || /\(fictional\)/.test(org?.display_name ?? ''),
      organization: org,
      constraints: { budget_minor: org?.migration_budget?.amount_minor ?? null, currency: org?.migration_budget?.currency ?? null, deadline: org?.migration_deadline ?? null },
      inventory: { status: 'included', data: { ruleset_version: ASSESSMENT_RULESET.version, summary: {
        total: assets.length, assessed: n((a) => a.status === 'assessed' && a.classification !== null),
        vulnerable: n((a) => a.status === 'assessed' && a.classification === 'vulnerable'), transitional: n((a) => a.status === 'assessed' && a.classification === 'transitional'),
        post_quantum: n((a) => a.status === 'assessed' && a.classification === 'post_quantum'), hybrid: n((a) => a.hybrid),
        unknown: n((a) => a.status !== 'assessed' || a.classification === null), stale_evidence: n((a) => a.evidence.freshness === 'stale'),
        stale_ruleset: n((a) => a.provenance.ruleset_current === false) } } },
      supplier_readiness: { status: 'included', data: readiness.map((r) => ({ supplier_id: r.supplier_id, alias: r.alias, readiness_class: r.readiness_class, stage: r.stage,
        readiness_score: r.readiness_score, risk: r.quantum_migration_risk, evidence_confidence: r.evidence_confidence.level, stale_evidence: r.counts.stale_evidence,
        commitment_date: r.commitment?.committed_date ?? null, commitment_after_deadline: r.commitment?.after_deadline ?? null })) },
      evidence: { status: 'included', data: { total: data.evidence.length, by_state: byState, expired: data.evidence.filter((e) => e.meta.expired).length } },
      vulnerable_dependencies: { status: 'included', data: risk.nodes.filter((x) => x.node.kind !== 'business_service' && x.node.kind !== 'organization' && ['critical', 'high'].includes(x.propagated_level))
        .slice(0, 100).map((x) => ({ node: x.node, label: x.label, propagated_level: x.propagated_level, uncertain: x.uncertain, explanation: x.explanation })) },
      business_service_impact: { status: 'included', data: risk.nodes.filter((x) => x.node.kind === 'business_service').slice(0, 200)
        .map((x) => ({ service_id: x.node.id, label: x.label, propagated_risk: x.propagated_level, business_impact: x.business_impact, uncertain: x.uncertain })) },
      blockers: { status: 'included', data: this.engine.blockers(ctx, plan?.id, now) },
      plan: !has(ctx, 'plan:read') ? notPermitted('plan:read') : !plan ? { status: 'no_plan', reason: 'No migration plan exists.' }
        : { status: 'included', data: { plan_id: plan.id, name: plan.name, fictional: plan.fictional ?? false, baseline: this.engine.schedule(ctx, plan.id).evaluation } },
      alternatives: !has(ctx, 'plan:read', 'simulation:run') ? notPermitted('plan:read and simulation:run') : !plan ? { status: 'no_plan', reason: 'No migration plan exists.' }
        : { status: 'included', data: this.engine.optimize(ctx, plan.id) },
      passports: !has(ctx, 'passport:verify') ? notPermitted('passport:verify') : { status: 'included', data: this.passports.list(ctx, { limit: 100, offset: 0 }).data.map((p) => ({
        passport_id: p.data.id, supplier_id: p.data.subject.supplier_id, product_version_id: p.data.subject.product_version_id, status: p.meta.status,
        issued_at: p.data.issued_at, valid_until: p.data.valid_until ?? null, alg: p.data.signature?.alg ?? null })) },
      assumptions: ASSUMPTIONS,
      limitations: [...LIMITATIONS, ...(data.truncated ? ['Organization data exceeded engine limits; some records were not considered.'] : [])],
    };
    return MigrationDecisionReportSchema.parse(report);
  }
}
