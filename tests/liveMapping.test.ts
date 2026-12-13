/**
 * Frontend live-mode mapping layer (frontend/src/api/liveContracts.ts, liveMapping.ts, demoOrganization.ts), tested
 * from the backend suite because the frontend has no test runner. Snapshot inputs come from the real API (supertest),
 * so drift between backend contracts and the browser guards fails here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { LiveDataError, parseOrganizationBody, parseSnapshotBody, parseSupplierBody } from '../frontend/src/api/liveContracts.js';
import {
  addDays, budgetInMajorUnits, daysBetween, formatBudget, isCalendarDate, isDeadlineInWindow, liveErrorText,
  mapLiveSnapshot, mapOrganization, minorToMajorText, parseMajorAmount, toOrganizationPatch, toSupplierCreate, toSupplierPatch,
} from '../frontend/src/api/liveMapping.js';
import { normalizeDemoOrganization } from '../frontend/src/api/demoOrganization.js';
import type { Organization } from '../frontend/src/types/domain.js';
import { edge, evidence, product, service, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const SNAP = '/api/v1/organization/snapshot';

async function populate(c: Ctx) {
  const { A } = c;
  await A.post('/api/v1/suppliers', supplier('s1', { tier: 1 }));
  await A.post('/api/v1/suppliers', supplier('s2'));
  await A.post('/api/v1/product-versions', product('p1', 's1'));
  await A.post('/api/v1/business-services', { id: 'svc', alias: 'Payments', business_impact: { level: 'critical', rationale: 'Settlement window' } });
  await A.post('/api/v1/business-services', service('svc2'));
  await A.post('/api/v1/evidence', evidence('ev1', ['product_version', 'p1'], { expires_at: '2020-01-01T00:00:00Z' }));
  await A.post('/api/v1/crypto-assets', { id: 'ca-prod', owner: { kind: 'product_version', id: 'p1' }, component_id: 'gateway-signing', algorithm: 'RSA', key_size_bits: 2048, evidence_state: 'claimed', quantum_risk: { level: 'high' } });
  await A.post('/api/v1/crypto-assets', { id: 'ca-sup', owner: { kind: 'supplier', id: 's2' }, algorithm: 'ECDSA', curve: 'secp256r1', evidence_state: 'observed' });
  await A.post('/api/v1/crypto-assets', { id: 'ca-free', evidence_state: 'unknown' });
  for (const e of [
    edge('e1', ['business_service', 'svc'], ['product_version', 'p1']),
    edge('e2', ['product_version', 'p1'], ['supplier', 's1'], { relation: 'supplies' }),
    edge('e3', ['product_version', 'p1'], ['crypto_asset', 'ca-prod'], { relation: 'uses_crypto', dependency: 'optional', evidence_state: 'inferred' }),
  ]) expect((await A.post('/api/v1/graph/edges', e)).status).toBe(201);
}

describe('live snapshot mapping (real API responses)', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('maps an empty organization without inventing anything', async () => {
    const live = mapLiveSnapshot(parseSnapshotBody((await c.A.get(SNAP)).body));
    expect(live.source).toBe('live');
    expect(live.dataStatus).toBe('empty');
    expect(live.organization).toEqual({ id: 'org-a', name: 'org-a', domain: null, industry: null, authorized: null, budget: null, targetDeadline: null, assessmentMode: null });
    expect([live.suppliers, live.products, live.assets, live.evidence, live.businessServices, live.dependencies]).toEqual([[], [], [], [], [], []]);
    expect([live.migrationTasks, live.passports, live.priorityActions]).toEqual([[], [], []]);
    expect(live.projectedCompletion).toBeNull();
    expect(live.projectedCostUsd).toBeNull();
    expect(live.live).toMatchObject({ organizationProvisioned: false, revision: null, evidenceAccess: 'granted' });
    // Phase 02: seven analytics are computed on demand by backend endpoints; continuous reassessment is not built.
    expect(live.live!.unavailableAnalytics).toEqual([{ key: 'continuous_reassessment', label: expect.any(String), plannedPhase: '03' }]);
    expect(live.live!.availableAnalytics.map((a) => a.key)).toEqual(['blast_radius', 'critical_path', 'impact_simulation', 'migration_blockers', 'migration_optimization', 'risk_propagation', 'supplier_readiness']);
    expect(live.live!.availableAnalytics.every((a) => /^\/(intelligence|migration)\//.test(a.endpoint))).toBe(true);
    expect(live.discoveryFindings).toBeUndefined();
  });

  it('maps a populated organization, preserving ids, ownership and relationships', async () => {
    await populate(c);
    await c.as(c.tokens.adminA).patch('/api/v1/organization', { display_name: 'Org A', sector: 'Banking', migration_budget: { amount_minor: 300_000_000, currency: 'INR' }, migration_deadline: '2027-03-29' });
    const live = mapLiveSnapshot(parseSnapshotBody((await c.A.get(SNAP)).body));
    expect(live.dataStatus).toBe('available');
    expect(live.organization).toEqual({ id: 'org-a', name: 'Org A', domain: null, industry: 'Banking', authorized: null,
      budget: { amountMinor: 300_000_000, currency: 'INR' }, targetDeadline: '2027-03-29', assessmentMode: null });
    expect(live.live).toMatchObject({ organizationProvisioned: true, revision: 2 });
    expect(live.suppliers).toEqual([
      { id: 's1', name: 'Supplier s1', tier: 1, fictional: false, readiness: 'unknown', relationshipStatus: 'unknown', evidenceStatus: 'unknown' },
      { id: 's2', name: 'Supplier s2', tier: null, fictional: false, readiness: 'unknown', relationshipStatus: 'unknown', evidenceStatus: 'unknown' },
    ]);
    expect(live.products).toEqual([{ id: 'p1', name: 'Product p1 1.0', supplierId: 's1', category: 'unknown', pqcCapable: null, version: '1.0' }]);
    const byId = Object.fromEntries(live.assets.map((a) => [a.id, a]));
    // Product-owned asset: supplier resolved through the product's stored supplier_id.
    expect(byId['ca-prod']).toEqual({ id: 'ca-prod', name: 'gateway-signing', algorithm: 'RSA', assetType: 'unknown', evidenceStatus: 'claimed',
      ownerId: 'p1', keySize: 2048, supplierId: 's1', productVersion: 'Product p1 1.0', exposure: 'unknown', quantumRiskLevel: 'high' });
    expect(byId['ca-sup']).toMatchObject({ ownerId: 's2', supplierId: 's2', curve: 'secp256r1', exposure: 'unknown' });
    expect(byId['ca-sup']).not.toHaveProperty('productVersion');
    expect(byId['ca-free']).toMatchObject({ ownerId: null, algorithm: 'unknown', name: 'ca-free' });
    expect(byId['ca-free']).not.toHaveProperty('supplierId');
    expect(live.businessServices).toEqual([
      { id: 'svc', name: 'Payments', criticality: 'critical', owner: null, dependencyIds: ['p1'], impactIfDelayed: 'Settlement window' },
      { id: 'svc2', name: 'Service svc2', criticality: 'high', owner: null, dependencyIds: [], impactIfDelayed: null },
    ]);
    expect(live.dependencies).toEqual([
      { id: 'e1', sourceId: 'svc', targetId: 'p1', sourceType: 'service', targetType: 'product', status: 'inferred', critical: true, label: 'depends on', evidenceStatus: 'claimed' },
      { id: 'e2', sourceId: 'p1', targetId: 's1', sourceType: 'product', targetType: 'supplier', status: 'inferred', critical: true, label: 'supplies', evidenceStatus: 'claimed' },
      { id: 'e3', sourceId: 'p1', targetId: 'ca-prod', sourceType: 'product', targetType: 'asset', status: 'inferred', critical: false, label: 'uses crypto', evidenceStatus: 'inferred' },
    ]);
    expect(live.evidence).toEqual([expect.objectContaining({ id: 'ev1', subjectId: 'p1', subjectType: 'product', status: 'claimed',
      source: 'supplier claim', observedAt: '2026-11-01', expiresAt: '2020-01-01', expired: true, fictional: false })]);
    expect(live.live!.collections.suppliers).toEqual({ returned: 2, total: 2, truncated: false });
  });

  it('reports withheld evidence as not permitted rather than empty', async () => {
    await populate(c);
    const live = mapLiveSnapshot(parseSnapshotBody((await c.as(c.tokens.graphOnly).get(SNAP)).body));
    expect(live.live!.evidenceAccess).toBe('not_permitted');
    expect(live.live!.collections.evidence).toBeNull();
    expect(live.evidence).toEqual([]);
  });

  it('accepts real organization and supplier responses', async () => {
    const org = await c.as(c.tokens.adminA).patch('/api/v1/organization', { migration_deadline: '2027-03-29' });
    const view = parseOrganizationBody(org.body);
    expect(view.meta.revision).toBe(2);
    expect(mapOrganization(view.data, 'x')).toMatchObject({ id: 'org-a', budget: null, targetDeadline: '2027-03-29' });
    const s = await c.A.post('/api/v1/suppliers', supplier('s9', { tier: 3 }));
    expect(parseSupplierBody(s.body)).toMatchObject({ id: 's9', tier: 3 });
  });

  it('rejects invalid or unexpected responses without echoing them and never substitutes demo data', async () => {
    await populate(c);
    const good = (await c.A.get(SNAP)).body as { data: Record<string, unknown> };
    const bad: unknown[] = [
      null, {}, { data: null }, 'secret-text', { error: { code: 'forbidden' } },
      { data: { ...good.data, mode: 'mock' } },
      { data: { ...good.data, snapshot_version: '2.0' } },
      { data: { ...good.data, suppliers: [{ id: 's1' }] } },
      { data: { ...good.data, organization: { id: 'org-a', tenant_id: 't-a', alias: 'A', migration_budget: { amount_minor: -5, currency: 'INR' } } } },
      { data: { ...good.data, organization: { id: 'org-a', tenant_id: 't-a', alias: 'A', migration_budget: { amount_minor: 1.5, currency: 'INR' } } } },
      { data: { ...good.data, organization: { id: 'org-a', tenant_id: 't-a', alias: 'A', migration_budget: { amount_minor: 10, currency: 'XYZ' } } } },
      { data: { ...good.data, analytics: { supplier_readiness: { status: 'available', score: 0.9 } } } },
      { data: { ...good.data, collections: { ...(good.data.collections as object), suppliers: { returned: -1, total: 0, truncated: false } } } },
    ];
    for (const body of bad) {
      let caught: unknown;
      try { parseSnapshotBody(body); } catch (err) { caught = err; }
      expect(caught, JSON.stringify(body)?.slice(0, 80)).toBeInstanceOf(LiveDataError);
      expect((caught as Error).message).not.toContain('secret-text');
      expect((caught as Error).message).toMatch(/No demo data was substituted/);
    }
    expect(() => parseOrganizationBody({ data: { id: 'o' } })).toThrow(LiveDataError);
    expect(() => parseOrganizationBody({ data: { id: 'o', tenant_id: 't', alias: 'A' }, meta: { revision: 0 } })).toThrow(LiveDataError);
  });

  it('maps errors to fixed messages that never echo server text', () => {
    expect(liveErrorText(401, 'unauthenticated').kind).toBe('unauthenticated');
    expect(liveErrorText(403, 'forbidden')).toMatchObject({ kind: 'forbidden', message: expect.stringContaining('org:admin') });
    expect(liveErrorText(409, 'version_conflict').kind).toBe('conflict');
    expect(liveErrorText(400, 'sensitive_content_rejected').message).toMatch(/privacy guard/);
    expect(liveErrorText(422, 'invalid_reference').message).toMatch(/Nothing was saved/);
    expect(liveErrorText(0, undefined).kind).toBe('unavailable');
    expect(liveErrorText(500, 'internal_error').message).toMatch(/No demo data was substituted/);
  });
});

describe('budget conversion (exact integer minor units)', () => {
  it.each([
    ['3000000', 'INR', 300_000_000], ['30,00,000', 'INR', 300_000_000], ['30 00 000', 'INR', 300_000_000],
    ['1250.5', 'USD', 125_050], ['1250.05', 'USD', 125_005], ['0', 'EUR', 0], ['0.00', 'GBP', 0], ['007', 'INR', 700],
    ['90071992547409.91', 'INR', Number.MAX_SAFE_INTEGER],
  ] as const)('parses %s %s as %d minor units', (input, currency, minor) => {
    expect(parseMajorAmount(input, currency)).toEqual({ ok: true, amountMinor: minor });
  });

  it.each([
    ['', /Enter a budget/], ['-1', /negative/], ['1.234', /2 decimal places/], ['1e6', /plain number/], ['abc', /plain number/],
    ['12.3.4', /plain number/], ['90071992547409.92', /too large/], ['99999999999999999999', /too large/],
  ])('rejects %j', (input, error) => {
    const r = parseMajorAmount(input, 'INR');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });

  it('round-trips minor units to input text exactly and formats for display', () => {
    for (const minor of [0, 1, 99, 100, 125_050, 300_000_000, Number.MAX_SAFE_INTEGER]) {
      const text = minorToMajorText(minor, 'INR');
      expect(parseMajorAmount(text, 'INR')).toEqual({ ok: true, amountMinor: minor });
    }
    expect(minorToMajorText(300_000_000, 'INR')).toBe('3000000');
    expect(minorToMajorText(125_005, 'USD')).toBe('1250.05');
    expect(formatBudget({ amountMinor: 300_000_000, currency: 'INR' })).toBe('₹30,00,000');
    expect(formatBudget({ amountMinor: 125_050, currency: 'USD' })).toBe('$1,250.50');
    expect(formatBudget({ amountMinor: 0, currency: 'GBP' })).toBe('£0');
  });

  it('never converts between currencies', () => {
    expect(budgetInMajorUnits({ amountMinor: 1_850_000_000, currency: 'USD' }, 'USD')).toBe(18_500_000);
    expect(budgetInMajorUnits({ amountMinor: 300_000_000, currency: 'INR' }, 'USD')).toBeNull();
    expect(budgetInMajorUnits(null, 'USD')).toBeNull();
  });
});

describe('deadline handling', () => {
  it('accepts only real ISO calendar dates', () => {
    for (const ok of ['2027-03-29', '2028-02-29', '2000-02-29']) expect(isCalendarDate(ok), ok).toBe(true);
    for (const bad of ['2027-02-29', '2026-04-31', '2100-02-29', '2027-13-01', '2027-3-29', '29/03/2027', '2027-03-29T00:00:00Z', '']) {
      expect(isCalendarDate(bad), bad).toBe(false);
    }
    expect(isDeadlineInWindow('1999-12-31')).toBe(false);
    expect(isDeadlineInWindow('2101-01-01')).toBe(false);
  });

  it('does calendar arithmetic in UTC (12 weeks from the demo scenario start)', () => {
    expect(addDays('2027-01-04', 84)).toBe('2027-03-29');
    expect(daysBetween('2027-01-04', '2027-03-29')).toBe(84);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(() => addDays('2027-02-30', 1)).toThrow(RangeError);
  });
});

describe('presentation -> request bodies', () => {
  const org: Organization = { id: 'org-a', name: '  Org A ', domain: 'demo.example', industry: 'Banking', authorized: true,
    budget: { amountMinor: 300_000_000, currency: 'INR' }, targetDeadline: '2027-03-29', assessmentMode: 'full-graph' };

  it('sends only backend-stored fields, with null meaning "not configured"', () => {
    expect(toOrganizationPatch(org, 3)).toEqual({ display_name: 'Org A', sector: 'Banking',
      migration_budget: { amount_minor: 300_000_000, currency: 'INR' }, migration_deadline: '2027-03-29', expected_revision: 3 });
    expect(toOrganizationPatch({ ...org, budget: null, targetDeadline: null, industry: null }, null))
      .toEqual({ display_name: 'Org A', sector: null, migration_budget: null, migration_deadline: null });
    const body = JSON.stringify(toOrganizationPatch(org, 1));
    for (const demoOnly of ['domain', 'authorized', 'assessment', 'demo.example']) expect(body).not.toContain(demoOnly);
  });

  it('builds supplier bodies without demo-only fields', () => {
    const s = { id: 'sup-x', name: ' New ', tier: null, fictional: false, readiness: 'unknown', relationshipStatus: 'unknown', evidenceStatus: 'unknown', domain: 'x.example' } as const;
    expect(toSupplierCreate(s)).toEqual({ id: 'sup-x', alias: 'New' });
    expect(toSupplierPatch({ ...s, tier: 2 })).toEqual({ alias: 'New', tier: 2 });
    expect(toSupplierPatch(s)).toEqual({ alias: 'New', tier: null });
  });
});

describe('mock / live separation', () => {
  const base: Organization = { id: 'org-foray', name: 'Foray National Bank', domain: 'foray.example', industry: 'Banking', authorized: true,
    budget: { amountMinor: 1_850_000_000, currency: 'USD' }, targetDeadline: '2028-12-31', assessmentMode: 'full-graph' };

  it('normalizes saved demo state, converting the legacy budgetUsd shape and ignoring junk', () => {
    expect(normalizeDemoOrganization({ budgetUsd: 12_000_000, targetDeadline: '2029-06-30', name: 'Renamed' }, base))
      .toMatchObject({ name: 'Renamed', budget: { amountMinor: 1_200_000_000, currency: 'USD' }, targetDeadline: '2029-06-30', id: 'org-foray' });
    expect(normalizeDemoOrganization({ budget: { amountMinor: 300_000_000, currency: 'INR' } }, base).budget).toEqual({ amountMinor: 300_000_000, currency: 'INR' });
    expect(normalizeDemoOrganization({ budget: { amountMinor: -1, currency: 'INR' }, targetDeadline: '2027-02-30', id: 'evil' }, base)).toEqual(base);
    expect(normalizeDemoOrganization({ budget: null, targetDeadline: null }, base)).toMatchObject({ budget: null, targetDeadline: null });
    expect(normalizeDemoOrganization('junk', base)).toBe(base);
  });

  it('keeps live modules free of demo data and bulk replacement', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'frontend', 'src', f), 'utf8');
    for (const f of ['api/liveContracts.ts', 'api/liveMapping.ts', 'api/liveApi.ts', 'components/LiveExecutiveOverview.tsx']) {
      expect(src(f), f).not.toMatch(/forayDataset|mockAdapter|impactEngine|localStorage/);
    }
    const adapters = src('api/adapters.ts');
    const real = adapters.slice(adapters.indexOf('export const realAdapter'), adapters.indexOf('export function getApiAdapter'));
    expect(real.length).toBeGreaterThan(200);
    expect(real).not.toMatch(/forayDataset|localStorage|calculateImpact|async saveOrganizationSnapshot/);
    // No API credential ever reaches browser storage.
    for (const f of ['api/liveClient.ts', 'api/liveApi.ts', 'components/LiveState.tsx', 'context/OrganizationContext.tsx']) {
      expect(src(f), f).not.toMatch(/localStorage\.setItem|sessionStorage\.setItem|document\.cookie/);
    }
  });

  it('labels mapped live data as live, never fictional', async () => {
    const c = v1App();
    await populate(c);
    const live = mapLiveSnapshot(parseSnapshotBody((await c.A.get(SNAP)).body));
    expect(live.source).toBe('live');
    expect([...live.suppliers, ...live.evidence].every((x) => x.fictional === false)).toBe(true);
  });
});
