/** Phase 03 Stage C: supplier trust network (invitations, evidence requests, consent, scoped grants, revocation). */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { EvidenceGrantViewSchema, SharedEvidencePackageSchema, TrustEvidenceRequestSchema, TrustInvitationSchema } from '../src/contracts/index.js';
import { evidence, product, supplier, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const T = '/api/v1/trust';

/** Enterprise A has supplier "sup-1"; supplier org S (own tenant) holds its own evidence. */
async function setup(c: Ctx) {
  const A = c.as(c.tokens.issuerA);
  const S = c.as(c.tokens.supplierS);
  expect((await A.post('/api/v1/suppliers', supplier('sup-1'))).status).toBe(201);
  expect((await A.post('/api/v1/evidence', evidence('ev-a-private', ['supplier', 'sup-1']))).status).toBe(201);
  expect((await S.post('/api/v1/suppliers', supplier('self'))).status).toBe(201);
  expect((await S.post('/api/v1/evidence', evidence('ev-s-attest', ['supplier', 'self'], { content_sha256: 'a'.repeat(64) }))).status).toBe(201);
  expect((await S.post('/api/v1/evidence', evidence('ev-s-doc', ['supplier', 'self'], { kind: 'document' }))).status).toBe(201);
  expect((await S.post('/api/v1/evidence', evidence('ev-s-secret', ['supplier', 'self'], { kind: 'questionnaire' }))).status).toBe(201);
  return { A, S };
}

async function invite(c: Ctx, A: ReturnType<Ctx['as']>, extra = {}) {
  const res = await A.post(`${T}/invitations`, { supplier_id: 'sup-1', ...extra });
  expect(res.status).toBe(201);
  expect(res.body.invitation_code).toMatch(/^qsi_[A-Za-z0-9_-]{43}$/);
  return { invitation: TrustInvitationSchema.parse(res.body.data), code: res.body.invitation_code as string };
}

async function accepted(c: Ctx) {
  const { A, S } = await setup(c);
  const { invitation, code } = await invite(c, A);
  const acc = await S.post(`${T}/invitations/accept`, { code });
  expect(acc.status).toBe(200);
  const req = await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['supplier_attestation', 'document'], purpose: 'migration_assessment' });
  expect(req.status).toBe(201);
  return { A, S, invitation, code, request: TrustEvidenceRequestSchema.parse(req.body.data) };
}

describe('supplier trust network', () => {
  let c: Ctx;
  beforeEach(() => { c = v1App(); });

  it('runs the full workflow: invite, accept, request, preview, approve, retrieve, revoke, deny', async () => {
    const { A, S, invitation, request: r } = await accepted(c);
    expect((await A.get(`${T}/invitations`)).body.data[0]).toMatchObject({ id: invitation.id, status: 'accepted', supplier_org: { tenant_id: 't-s', org_id: 'org-s' } });
    expect((await S.get(`${T}/relationships`)).body.data).toEqual([expect.objectContaining({ id: invitation.id, status: 'accepted' })]);
    const inbox = await S.get(`${T}/inbox/evidence-requests`);
    expect(inbox.body.data).toEqual([expect.objectContaining({ id: r.id, status: 'open', requested_kinds: ['document', 'supplier_attestation'] })]);

    const body = { evidence_ids: ['ev-s-attest', 'ev-s-doc'], expires_in_days: 30 };
    const preview = await S.post(`${T}/inbox/evidence-requests/${r.id}/preview`, body);
    expect(preview.status).toBe(200);
    const pkg = SharedEvidencePackageSchema.parse(preview.body.data);
    expect(pkg).toMatchObject({ grant_id: null, grantor_org_id: 'org-s' });
    expect((await A.get(`${T}/grants/received`)).body.data).toEqual([]); // preview stores nothing

    const approved = await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, body);
    expect(approved.status).toBe(201);
    const grant = EvidenceGrantViewSchema.parse(approved.body);
    expect(grant.data).toMatchObject({ tenant_id: 't-s', org_id: 'org-s', grantee_org_id: 'org-a', grantee_tenant_id: 't-a', request_id: r.id, permissions: ['evidence:read'] });
    expect(grant.meta.consent).toMatchObject({ purpose: 'evidence_sharing', status: 'active', grantee_org_id: 'org-a', data_categories: ['document', 'supplier_attestation'] });
    expect((await A.get(`${T}/evidence-requests`)).body.data[0]).toMatchObject({ id: r.id, status: 'fulfilled', grant_id: grant.data.id });

    const got = await A.get(`${T}/grants/${grant.data.id}/evidence`);
    expect(got.status).toBe(200);
    const shared = SharedEvidencePackageSchema.parse(got.body.data);
    expect(shared.evidence).toEqual(pkg.evidence); // exactly what the supplier previewed
    expect(shared.evidence.map((e) => e.evidence_id).sort()).toEqual(['ev-s-attest', 'ev-s-doc']);
    expect(Object.keys(shared.evidence[0]!).sort()).toEqual(['collected_at', 'confidence_level', 'content_sha256', 'evidence_id', 'kind', 'stale', 'state', 'subject_kind', 'verification_status']);
    const wire = JSON.stringify(got.body);
    expect(wire).not.toContain('ev-s-secret');
    expect(wire).not.toContain('"self"'); // supplier-internal subject ids stay private
    expect(wire).not.toContain('t-s');

    const revoked = await S.post(`${T}/grants/${grant.data.id}/revoke`, {});
    expect(revoked.status).toBe(200);
    expect(revoked.body.meta).toMatchObject({ status: 'revoked', consent: { status: 'revoked' } });
    const denied = await A.get(`${T}/grants/${grant.data.id}/evidence`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('grant_revoked');
    expect((await S.post(`${T}/grants/${grant.data.id}/revoke`, {})).status).toBe(409);

    const hist = await A.get(`${T}/history?entity=evidence_request&id=${r.id}`);
    expect(hist.body.data.map((h: { to_status: string }) => h.to_status)).toEqual(['open', 'fulfilled']);
    const gh = await S.get(`${T}/history?entity=grant&id=${grant.data.id}`);
    expect(gh.body.data.map((h: { to_status: string }) => h.to_status)).toEqual(['active', 'revoked']);
    expect(() => c.db.prepare('UPDATE trust_history SET to_status = ?').run('x')).toThrow(/append-only/);
    expect(() => c.db.prepare('DELETE FROM trust_history').run()).toThrow(/append-only/);
  });

  it('handles invitation decline, reuse, unknown codes and expiry', async () => {
    const { A, S } = await setup(c);
    const one = await invite(c, A);
    const declined = await S.post(`${T}/invitations/decline`, { code: one.code });
    expect(declined.body.data).toMatchObject({ status: 'declined', supplier_org: { org_id: 'org-s' } });
    expect((await S.post(`${T}/invitations/accept`, { code: one.code })).status).toBe(409);
    expect((await A.post(`${T}/evidence-requests`, { invitation_id: one.invitation.id, requested_kinds: ['document'], purpose: 'due_diligence' })).status).toBe(409);
    expect((await S.post(`${T}/invitations/accept`, { code: `qsi_${'x'.repeat(43)}` })).status).toBe(404);
    expect((await S.post(`${T}/invitations/accept`, { code: 'not-a-code' })).status).toBe(400);

    const two = await invite(c, A, { expires_in_days: 1 });
    c.db.prepare("UPDATE supplier_invitations SET doc = json_set(doc, '$.expires_at', '2020-01-01T00:00:00.000Z') WHERE id = ?").run(two.invitation.id);
    expect((await A.get(`${T}/invitations`)).body.data.find((i: { id: string }) => i.id === two.invitation.id).status).toBe('expired');
    const late = await S.post(`${T}/invitations/accept`, { code: two.code });
    expect(late.status).toBe(410);
    expect(late.body.error.code).toBe('invitation_expired');
    expect((c.db.prepare('SELECT status FROM supplier_invitations WHERE id = ?').get(two.invitation.id) as { status: string }).status).toBe('expired');

    const three = await invite(c, A);
    expect((await S.post(`${T}/invitations/accept`, { code: three.code })).status).toBe(200);
    expect((await c.as(c.tokens.supplierS2).post(`${T}/invitations/accept`, { code: three.code })).status).toBe(409);
    expect((await A.post(`${T}/invitations/${three.invitation.id}/revoke`, {})).body.data.status).toBe('revoked');
    expect((await A.post(`${T}/invitations/${three.invitation.id}/revoke`, {})).status).toBe(409);
  });

  it('enforces the requested scope, duplicates and valid transitions', async () => {
    const { A, S, invitation, request: r } = await accepted(c);
    const dup = await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['document', 'supplier_attestation'], purpose: 'due_diligence' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate_request');
    const outOfScope = await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-secret'], expires_in_days: 10 });
    expect(outOfScope.status).toBe(422);
    expect(outOfScope.body.error.code).toBe('out_of_requested_scope');
    expect((await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-a-private'], expires_in_days: 10 })).status).toBe(422);
    expect((await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 91 })).status).toBe(400);
    expect((await S.post(`${T}/inbox/evidence-requests/${r.id}/decline`, { reason: 'confidential' })).body.data).toMatchObject({ status: 'declined', decline_reason: 'confidential' });
    expect((await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 10 })).status).toBe(409);
    expect((await S.post(`${T}/inbox/evidence-requests/${r.id}/decline`, { reason: 'other' })).status).toBe(409);
    // A new request with the same kinds is allowed once the earlier one is closed.
    expect((await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['document', 'supplier_attestation'], purpose: 'due_diligence' })).status).toBe(201);
    const sensitive = await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['questionnaire'], purpose: 'due_diligence', note: 'see C:\\vault\\keys.txt' });
    expect(sensitive.status).toBe(400);
    expect(JSON.stringify(sensitive.body)).not.toContain('vault');
  });

  it('denies expired grants and grants whose relationship was revoked', async () => {
    const { A, S, invitation, request: r } = await accepted(c);
    const g = EvidenceGrantViewSchema.parse((await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 5 })).body);
    expect((await A.get(`${T}/grants/${g.data.id}/evidence`)).status).toBe(200);
    c.db.prepare("UPDATE evidence_grants SET doc = json_set(doc, '$.expires_at', '2020-01-01T00:00:00.000Z') WHERE id = ?").run(g.data.id);
    const expired = await A.get(`${T}/grants/${g.data.id}/evidence`);
    expect(expired.status).toBe(403);
    expect(expired.body.error.code).toBe('grant_expired');
    expect((await A.get(`${T}/grants/received`)).body.data[0].meta.status).toBe('expired');
    expect((await S.post(`${T}/grants/${g.data.id}/revoke`, {})).status).toBe(409);

    const r2 = (await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['supplier_attestation'], purpose: 'passport_issuance' })).body.data;
    const g2 = (await S.post(`${T}/inbox/evidence-requests/${r2.id}/approve`, { evidence_ids: ['ev-s-attest'], expires_in_days: 5 })).body.data;
    expect((await A.post(`${T}/invitations/${invitation.id}/revoke`, {})).status).toBe(200);
    const inactive = await A.get(`${T}/grants/${g2.id}/evidence`);
    expect(inactive.status).toBe(403);
    expect(inactive.body.error.code).toBe('relationship_inactive');
  });

  it('enforces explicit permissions and 401', async () => {
    const { A, S, request: r } = await accepted(c);
    expect((await request(c.app).post(`${T}/invitations`).send({ supplier_id: 'sup-1' })).status).toBe(401);
    expect((await c.A.post(`${T}/invitations`, { supplier_id: 'sup-1' })).status).toBe(403); // no supplier:invite
    expect((await c.A.get(`${T}/evidence-requests`)).status).toBe(403);
    const responder = c.as(c.tokens.respondOnlyS);
    expect((await responder.get(`${T}/inbox/evidence-requests`)).status).toBe(200);
    expect((await responder.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 5 })).status).toBe(403);
    expect((await A.post(`${T}/invitations/accept`, { code: `qsi_${'y'.repeat(43)}` })).status).toBe(403); // enterprise lacks supplier:respond
    const g = (await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 5 })).body.data;
    expect((await c.as(c.tokens.passportViewerA).get(`${T}/grants/${g.id}/evidence`)).status).toBe(403); // no evidence:read
    expect((await c.as(c.tokens.passportViewerA).get(`${T}/history?entity=grant&id=${g.id}`)).status).toBe(403);
  });

  it('isolates other organizations and tenants completely', async () => {
    const { A, S, request: r } = await accepted(c);
    const g = (await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], expires_in_days: 5 })).body.data;
    const S2 = c.as(c.tokens.supplierS2);
    const B = c.as(c.tokens.issuerB);
    expect((await S2.get(`${T}/inbox/evidence-requests`)).body.data).toEqual([]);
    expect((await S2.get(`${T}/relationships`)).body.data).toEqual([]);
    expect((await S2.post(`${T}/inbox/evidence-requests/${r.id}/decline`, { reason: 'other' })).status).toBe(404);
    expect((await S2.post(`${T}/grants/${g.id}/revoke`, {})).status).toBe(404);
    expect((await S2.get(`${T}/grants/issued`)).body.data).toEqual([]);
    expect((await B.get(`${T}/grants/${g.id}/evidence`)).status).toBe(404);
    expect((await B.get(`${T}/grants/received`)).body.data).toEqual([]);
    expect((await B.get(`${T}/invitations`)).body.data).toEqual([]);
    expect((await B.get(`${T}/history?entity=evidence_request&id=${r.id}`)).status).toBe(404);
    expect((await B.post(`${T}/invitations`, { supplier_id: 'sup-1' })).status).toBe(422); // A's supplier is not in B's scope
    // The supplier's ordinary evidence API still never shows enterprise records and vice versa.
    expect((await S.get('/api/v1/evidence/ev-a-private')).status).toBe(404);
    expect((await A.get('/api/v1/evidence/ev-s-doc')).status).toBe(404);
    expect(c.events.length).toBeGreaterThan(0);
  });

  it('shares supplier passports through a grant, enabling revocation checks for the grantee only while active', async () => {
    const { A, S, invitation, request: r } = await accepted(c);
    expect((await S.post('/api/v1/product-versions', product('own-pv', 'self'))).status).toBe(201);
    expect((await S.post('/api/v1/crypto-assets', { id: 'own-ca', owner: { kind: 'product_version', id: 'own-pv' }, algorithm: 'ML-DSA-65', purpose: 'signature', evidence_state: 'claimed' })).status).toBe(201);
    const pp = await S.post('/api/v1/passports', { supplier_id: 'self', product_version_id: 'own-pv' });
    expect(pp.status).toBe(201);
    expect(pp.body.data.issuer.trust).toBe('self_attested');
    const g = (await S.post(`${T}/inbox/evidence-requests/${r.id}/approve`, { evidence_ids: ['ev-s-doc'], passport_ids: [pp.body.data.id], expires_in_days: 5 })).body.data;
    const shared = SharedEvidencePackageSchema.parse((await A.get(`${T}/grants/${g.id}/evidence`)).body.data);
    expect(shared.passports).toHaveLength(1);
    const passport = shared.passports[0]!;
    const check = async () => (await A.post('/api/v1/passports/verify', { passport })).body.data;
    expect(await check()).toMatchObject({ status: 'valid', revocation: { status: 'active' }, evidence_consistency: 'not_checked' });
    expect((await c.as(c.tokens.issuerB).post('/api/v1/passports/verify', { passport })).body.data.status).toBe('revocation_unknown');
    expect((await S.post(`/api/v1/passports/${passport.id}/revoke`, { reason: 'superseded' })).status).toBe(200);
    expect(await check()).toMatchObject({ status: 'revoked', valid: false });
    expect((await S.post(`${T}/grants/${g.id}/revoke`, {})).status).toBe(200);
    expect((await check()).status).toBe('revocation_unknown');
    expect((await A.get(`/api/v1/passports/${passport.id}`)).status).toBe(404);
    // Revoked passports cannot be shared.
    const r2 = (await A.post(`${T}/evidence-requests`, { invitation_id: invitation.id, requested_kinds: ['document'], purpose: 'passport_issuance' })).body.data;
    expect((await S.post(`${T}/inbox/evidence-requests/${r2.id}/approve`, { evidence_ids: ['ev-s-doc'], passport_ids: [passport.id], expires_in_days: 5 })).status).toBe(422);
  });
});
