/**
 * Development-only seed for the FICTIONAL "Foray National Bank" demo organization.
 *
 *   npm run seed:demo -- --db <path-to-dev.db> [--tenant t-foray] [--org org-foray]
 *
 * Safety:
 * - Requires an explicit --db path (never the default data/qshield.db implicitly) and refuses NODE_ENV=production.
 * - Writes ONLY through the authenticated v1 HTTP API (same validation, privacy guard and tenant scoping as any
 *   client). The app runs in-process on 127.0.0.1 with an ephemeral, in-memory API key that is never printed,
 *   logged or written to disk, and is discarded when the script exits.
 * - Repeatable: existing records are detected (409) and left unchanged; nothing is deleted or reset. The
 *   organization PATCH is skipped when the stored constraints already match, so re-runs do not bump the revision.
 * - Output lists entity ids and created/existing status only (no tokens, no hashes).
 *
 * Scenario: migration budget INR 30 lakh (3,000,000 INR = 300,000,000 paise) and a 12-week deadline. The scenario
 * start date is fixed at 2027-01-04 (a Monday) so that the data is deterministic: 2027-01-04 + 84 days = 2027-03-29.
 * All supplier/product/service names are invented; "(fictional)" is part of every supplier alias.
 */
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { ApiKeyAuthenticator, generateToken, hashToken } from '../src/auth/apiKeys.js';
import { createApp } from '../src/app.js';
import type { Permission } from '../src/contracts/index.js';
import { openDatabase } from '../src/db/database.js';
import type { Logger } from '../src/middleware/logger.js';

export const SCENARIO_START = '2027-01-04';
export const SCENARIO_WEEKS = 12;
export const SEED_ORGANIZATION = {
  display_name: 'Foray National Bank (fictional)',
  sector: 'Banking',
  migration_budget: { amount_minor: 300_000_000, currency: 'INR' as const },
  migration_deadline: '2027-03-29', // SCENARIO_START + 12 weeks; asserted by tests/seedDemo.test.ts
};

const at = '2027-01-04T09:00:00Z';

/*
 * Phase 02 flagship scenario (SYNTHETIC; every estimate is `fictional_demo`). Costs are integer paise:
 * 1 lakh INR = 1,00,000 INR = 10,000,000 paise. Durations are elapsed calendar days from SCENARIO_START.
 * Base schedule: tsk-01 (14d) -> {tsk-02 21d, tsk-03 42d, tsk-04 28d, tsk-05 21d}; tsk-06 (14d) after tsk-02 and
 * tsk-03; tsk-07 (7d) after tsk-04, tsk-05, tsk-06; tsk-08 milestone. Base cost 20 lakh. The decision on the Helix
 * ledger (tsk-03) has three alternatives: delay (+28 days), upgrade (+8 lakh), replace (-7 days, +14 lakh). Results
 * are computed by the engines; nothing below states an outcome.
 */
export const DEMO_PLAN_ID = 'plan-foray-pqc';
export const DEMO_DECISION_ID = 'dec-helix-ledger';
const LAKH = 10_000_000;
const inr = (lakh: number) => ({ amount_minor: Math.round(lakh * LAKH), currency: 'INR' });
const planPath = `/api/v1/migration/plans/${DEMO_PLAN_ID}`;
function PLAN_STEPS(): { path: string; body: Record<string, unknown> }[] {
  const task = (id: string, title: string, duration_days: number, lakh: number, depends_on: string[], target?: [string, string]) => ({
    path: `${planPath}/tasks`,
    body: { id, title, duration_days, cost: inr(lakh), depends_on, estimate_source: 'fictional_demo', ...(target ? { target: ref(...target) } : {}) },
  });
  const alt = (id: string, strategy: string, label: string, adjustments: Record<string, unknown>[], rationale: string) => ({
    path: `${planPath}/alternatives`,
    body: { id, decision_id: DEMO_DECISION_ID, decision_label: 'Helix core ledger: response to the announced 4-week slip', label, strategy, supplier_id: 'sup-helix', adjustments, estimate_source: 'fictional_demo', rationale },
  });
  return [
    { path: '/api/v1/migration/plans', body: { id: DEMO_PLAN_ID, name: 'Foray PQC migration programme (fictional)', planning_start: SCENARIO_START, currency: 'INR', status: 'active', fictional: true, notes: 'Synthetic demonstration plan; all estimates are fictional.' } },
    task('tsk-01', 'Cryptographic inventory and CBOM collection', 14, 2, []),
    task('tsk-02', 'Nimbus HSM PQC firmware upgrade', 21, 4, ['tsk-01'], ['product_version', 'prd-hsm-01']),
    task('tsk-03', 'Helix core ledger PQC migration', 42, 3, ['tsk-01'], ['product_version', 'prd-ledger-02']),
    task('tsk-04', 'Cipherline VPN hybrid key exchange rollout', 28, 3, ['tsk-01'], ['product_version', 'prd-net-03']),
    task('tsk-05', 'Sentinel SSO token-signing migration', 21, 3, ['tsk-01'], ['product_version', 'prd-core-04']),
    task('tsk-06', 'Payments integration and regression testing', 14, 3, ['tsk-02', 'tsk-03'], ['business_service', 'svc-payments']),
    task('tsk-07', 'Cutover and validation', 7, 2, ['tsk-04', 'tsk-05', 'tsk-06'], ['business_service', 'svc-payments']),
    task('tsk-08', 'Quantum-safe migration complete (milestone)', 0, 0, ['tsk-07']),
    alt('alt-helix-delay', 'delay', "Delay: accept Helix's 4-week slip", [{ task_id: 'tsk-03', add_duration_days: 28 }], 'No extra spend; the ledger migration waits for Helix\'s delayed release.'),
    alt('alt-helix-upgrade', 'upgrade', 'Upgrade: Helix priority PQC upgrade package', [{ task_id: 'tsk-03', add_cost_minor: 8 * LAKH }], 'Paid priority upgrade keeps the original schedule.'),
    alt('alt-helix-replace', 'replace', 'Replace: migrate the ledger to an alternative vendor', [{ task_id: 'tsk-03', add_duration_days: -7, add_cost_minor: 14 * LAKH }], 'Alternative vendor with a ready PQC release; higher licence and migration cost.'),
    { path: '/api/v1/migration/commitments', body: { id: 'cmt-helix-ledger', supplier_id: 'sup-helix', product_version_id: 'prd-ledger-02', target_stage: 'pqc_ready', committed_date: '2027-04-19', evidence_state: 'claimed' } },
    { path: '/api/v1/migration/commitments', body: { id: 'cmt-cipher-gateway', supplier_id: 'sup-cipher', product_version_id: 'prd-net-03', target_stage: 'hybrid_deployed', committed_date: '2027-02-15', evidence_state: 'claimed' } },
  ];
}
/** The status quo after Helix announced its slip: the baseline schedule assumes the delay alternative. */
export const DEMO_BASELINE_SELECTIONS = { [DEMO_DECISION_ID]: 'alt-helix-delay' };
const ref = (kind: string, id: string) => ({ kind, id });

/** Fictional registry, in dependency order. Every request body is a plain v1 contract document. */
export const SEED_STEPS: readonly { path: string; body: Record<string, unknown> }[] = [
  ...[
    ['sup-nimbus', 'Nimbus HSM Systems (fictional)', 1],
    ['sup-helix', 'Helix Core Banking (fictional)', 1],
    ['sup-cipher', 'Cipherline Networks (fictional)', 2],
    ['sup-sentinel', 'Sentinel Identity (fictional)', 2],
    ['sup-apex', 'Apex Card Processing (fictional)', 3],
  ].map(([id, alias, tier]) => ({ path: '/api/v1/suppliers', body: { id, alias, is_anonymous: false, tier } })),
  ...[
    ['prd-hsm-01', 'sup-nimbus', 'Nimbus HSM appliance', '7.2'],
    ['prd-ledger-02', 'sup-helix', 'Helix core ledger', '2026.4'],
    ['prd-net-03', 'sup-cipher', 'Cipherline VPN gateway', '5.1'],
    ['prd-core-04', 'sup-sentinel', 'Sentinel SSO broker', '3.8'],
  ].map(([id, supplier_id, product_alias, version]) => ({ path: '/api/v1/product-versions', body: { id, supplier_id, product_alias, version } })),
  { path: '/api/v1/business-services', body: { id: 'svc-payments', alias: 'Retail payments', business_impact: { level: 'critical', rationale: 'Customer payments stop if signing keys are unavailable' }, deadline: '2027-03-29' } },
  { path: '/api/v1/business-services', body: { id: 'svc-portal', alias: 'Customer portal', business_impact: { level: 'high', rationale: 'Online banking sign-in depends on SSO and TLS' } } },
  { path: '/api/v1/business-services', body: { id: 'svc-settlements', alias: 'Interbank settlements', business_impact: { level: 'critical', rationale: 'Regulatory settlement windows' } } },
  { path: '/api/v1/evidence', body: { id: 'ev-nimbus-attest', subject: ref('supplier', 'sup-nimbus'), kind: 'supplier_attestation', state: 'claimed', source: { type: 'supplier' }, collected_at: at, confidence: { level: 'medium' }, verification: { status: 'unverified' } } },
  // Phase 02: release notes collected in March 2026 and expired at the end of September 2026 (stale evidence).
  { path: '/api/v1/evidence', body: { id: 'ev-ledger-doc', subject: ref('product_version', 'prd-ledger-02'), kind: 'document', state: 'claimed', source: { type: 'supplier' }, collected_at: '2026-03-02T09:00:00Z', expires_at: '2026-09-30T00:00:00Z', confidence: { level: 'low' }, verification: { status: 'unverified' } } },
  { path: '/api/v1/evidence', body: { id: 'ev-gateway-observed', subject: ref('product_version', 'prd-net-03'), kind: 'manual_entry', state: 'observed', source: { type: 'customer' }, collected_at: at, confidence: { level: 'medium' }, verification: { status: 'unverified' } } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-hsm-signing', owner: ref('product_version', 'prd-hsm-01'), component_id: 'payment-signing', algorithm: 'RSA', key_size_bits: 2048, purpose: 'signature', evidence_state: 'claimed', evidence_ids: ['ev-nimbus-attest'] } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-ledger-tls', owner: ref('product_version', 'prd-ledger-02'), component_id: 'ledger-tls', algorithm: 'ECDHE', curve: 'secp256r1', purpose: 'key_exchange', evidence_state: 'claimed', evidence_ids: ['ev-ledger-doc'] } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-gateway-ike', owner: ref('product_version', 'prd-net-03'), component_id: 'vpn-ike', algorithm: 'ECDH', curve: 'secp384r1', purpose: 'key_exchange', evidence_state: 'observed', evidence_ids: ['ev-gateway-observed'] } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-sso-tokens', owner: ref('product_version', 'prd-core-04'), component_id: 'sso-token-signing', algorithm: 'ECDSA', curve: 'secp256r1', purpose: 'signature', evidence_state: 'unknown' } },
  // Phase 02: a standardised PQC key transport, a hybrid key exchange and a symmetric cipher (engine-classified).
  { path: '/api/v1/crypto-assets', body: { id: 'ca-hsm-mlkem', owner: ref('product_version', 'prd-hsm-01'), component_id: 'hsm-key-transport', algorithm: 'ML-KEM-768', purpose: 'key_exchange', evidence_state: 'claimed', evidence_ids: ['ev-nimbus-attest'] } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-gateway-hybrid', owner: ref('product_version', 'prd-net-03'), component_id: 'vpn-hybrid-kex', algorithm: 'X25519MLKEM768', purpose: 'key_exchange', evidence_state: 'observed', evidence_ids: ['ev-gateway-observed'] } },
  { path: '/api/v1/crypto-assets', body: { id: 'ca-sso-session', owner: ref('product_version', 'prd-core-04'), component_id: 'sso-session-encryption', algorithm: 'AES-256-GCM', purpose: 'encryption', evidence_state: 'claimed' } },
  ...[
    ['dep-pay-hsm', ['business_service', 'svc-payments'], ['product_version', 'prd-hsm-01'], 'depends_on', 'mandatory', 'claimed'],
    ['dep-pay-ledger', ['business_service', 'svc-payments'], ['product_version', 'prd-ledger-02'], 'depends_on', 'mandatory', 'claimed'],
    ['dep-settle-ledger', ['business_service', 'svc-settlements'], ['product_version', 'prd-ledger-02'], 'depends_on', 'mandatory', 'claimed'],
    ['dep-settle-net', ['business_service', 'svc-settlements'], ['product_version', 'prd-net-03'], 'depends_on', 'mandatory', 'observed'],
    ['dep-portal-sso', ['business_service', 'svc-portal'], ['product_version', 'prd-core-04'], 'depends_on', 'mandatory', 'claimed'],
    ['dep-portal-net', ['business_service', 'svc-portal'], ['product_version', 'prd-net-03'], 'depends_on', 'optional', 'inferred'],
    ['dep-ledger-hsm', ['product_version', 'prd-ledger-02'], ['product_version', 'prd-hsm-01'], 'depends_on', 'mandatory', 'claimed'],
    ['dep-apex-cipher', ['supplier', 'sup-apex'], ['supplier', 'sup-cipher'], 'depends_on', 'unknown', 'inferred'],
  ].map(([id, from, to, relation, dependency, evidence_state]) => ({
    path: '/api/v1/graph/edges',
    body: { id, from: ref(...(from as [string, string])), to: ref(...(to as [string, string])), relation, dependency, evidence_state },
  })),
  ...PLAN_STEPS(),
];

export interface SeedReport {
  tenant_id: string;
  org_id: string;
  created: string[];
  existing: string[];
  organization: 'updated' | 'unchanged';
  revision: number;
  plan_baseline: 'updated' | 'unchanged';
}

const silent: Logger = { info() {}, warn() {}, error() {} };
const PERMISSIONS: Permission[] = ['graph:read', 'graph:write', 'evidence:read', 'evidence:write', 'org:admin', 'plan:read', 'plan:write'];

/** Seeds the fictional organization into the SQLite file at dbPath. Throws (without response bodies) on failure. */
export async function seedDemo(opts: { dbPath: string; tenant: string; org: string }): Promise<SeedReport> {
  if (process.env.NODE_ENV === 'production') throw new Error('seed:demo is a development tool and refuses NODE_ENV=production.');
  const token = generateToken(); // in memory only
  const authenticator = new ApiKeyAuthenticator([{ sha256: hashToken(token), tenant_id: opts.tenant, org_id: opts.org, principal_id: 'demo-seed', principal_type: 'service', permissions: PERMISSIONS }]);
  const db = openDatabase(opts.dbPath);
  const app = createApp({ db, authenticator, logger: silent });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json().catch(() => null)) as { data?: unknown; meta?: { revision?: number }; error?: { code?: string } } | null;
    return { status: res.status, json };
  };

  try {
    const report: SeedReport = { tenant_id: opts.tenant, org_id: opts.org, created: [], existing: [], organization: 'unchanged', revision: 0, plan_baseline: 'unchanged' };
    for (const step of SEED_STEPS) {
      const id = String(step.body.id);
      const { status, json } = await call('POST', step.path, step.body);
      if (status === 201) report.created.push(id);
      else if (status === 409) report.existing.push(id);
      else throw new Error(`Seeding ${id} failed with HTTP ${status} (${json?.error?.code ?? 'no error code'}).`);
    }

    const current = await call('GET', '/api/v1/organization');
    const doc = current.status === 200 ? current.json?.data as Record<string, unknown> : undefined;
    const matches = doc !== undefined && doc.display_name === SEED_ORGANIZATION.display_name && doc.sector === SEED_ORGANIZATION.sector
      && doc.migration_deadline === SEED_ORGANIZATION.migration_deadline
      && JSON.stringify(doc.migration_budget) === JSON.stringify(SEED_ORGANIZATION.migration_budget);
    if (matches) {
      report.revision = current.json?.meta?.revision ?? 0;
    } else {
      const patched = await call('PATCH', '/api/v1/organization', SEED_ORGANIZATION);
      if (patched.status !== 200) throw new Error(`Updating the organization failed with HTTP ${patched.status} (${patched.json?.error?.code ?? 'no error code'}).`);
      report.organization = 'updated';
      report.revision = patched.json?.meta?.revision ?? 0;
    }

    const plan = await call('GET', planPath);
    const stored = (plan.json?.data as { baseline_selections?: Record<string, string> } | undefined)?.baseline_selections;
    if (JSON.stringify(stored ?? {}) !== JSON.stringify(DEMO_BASELINE_SELECTIONS)) {
      const patched = await call('PATCH', planPath, { baseline_selections: DEMO_BASELINE_SELECTIONS });
      if (patched.status !== 200) throw new Error(`Setting the plan baseline failed with HTTP ${patched.status} (${patched.json?.error?.code ?? 'no error code'}).`);
      report.plan_baseline = 'updated';
    }
    return report;
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { db: { type: 'string' }, tenant: { type: 'string', default: 't-foray' }, org: { type: 'string', default: 'org-foray' } } });
  if (!values.db) {
    console.error('Required: --db <path>. Use a development database, e.g. --db data/dev-demo.db (never a production database).');
    process.exit(1);
  }
  const report = await seedDemo({ dbPath: resolve(values.db), tenant: values.tenant, org: values.org });
  console.log(`Seeded FICTIONAL demo organization into ${resolve(values.db)}`);
  console.log(`  scope: tenant ${report.tenant_id} / org ${report.org_id}`);
  console.log(`  created ${report.created.length}, already present ${report.existing.length} (left unchanged)`);
  console.log(`  organization constraints ${report.organization} (revision ${report.revision}): INR 30,00,000 budget, deadline ${SEED_ORGANIZATION.migration_deadline} (${SCENARIO_WEEKS} weeks from ${SCENARIO_START})`);
  console.log(`  migration plan ${DEMO_PLAN_ID} (fictional estimates): baseline ${report.plan_baseline}`);
  console.log(`  To browse it, create a key for this scope with npm run auth:create-key (tenant ${report.tenant_id}, org ${report.org_id}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : 'Seeding failed.');
    process.exit(1);
  });
}
