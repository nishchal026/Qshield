/** Phase 03 Stage B: signed Quantum Readiness Passports (issue, verify, revoke, trust, isolation, key handling). */
import { beforeEach, describe, expect, it } from 'vitest';
import { PassportRecordSchema, PassportVerificationResultSchema, QuantumPassportSchema, type QuantumPassport } from '../src/contracts/index.js';
import { PassportKeyring, generateSigningKey, runtimeSupports, signingKeyFrom } from '../src/services/passport/keys.js';
import { KeyringPassportSigner, KeyringPassportVerifier, verifyPassportDocument } from '../src/services/passport/passportService.js';
import { TEST_SIGNING, evidence, product, supplier, testKeyring, v1App } from './v1helpers.js';

type Ctx = ReturnType<typeof v1App>;
const PP = '/api/v1/passports';

async function registry(c: Ctx, token = c.tokens.issuerA) {
  const as = c.as(token);
  expect((await as.post('/api/v1/suppliers', supplier('sp1'))).status).toBe(201);
  expect((await as.post('/api/v1/product-versions', product('pv1', 'sp1'))).status).toBe(201);
  expect((await as.post('/api/v1/product-versions', product('pv-empty', 'sp1'))).status).toBe(201);
  expect((await as.post('/api/v1/evidence', evidence('ev1', ['product_version', 'pv1']))).status).toBe(201);
  expect((await as.post('/api/v1/crypto-assets', { id: 'ca1', owner: { kind: 'product_version', id: 'pv1' }, algorithm: 'RSA', key_size_bits: 2048, purpose: 'signature', evidence_state: 'claimed', evidence_ids: ['ev1'] })).status).toBe(201);
  expect((await as.post('/api/v1/crypto-assets', { id: 'ca2', owner: { kind: 'product_version', id: 'pv1' }, algorithm: 'ML-KEM-768', purpose: 'key_exchange', evidence_state: 'claimed' })).status).toBe(201);
  return as;
}

async function issue(c: Ctx, token = c.tokens.issuerA): Promise<QuantumPassport> {
  const res = await c.as(token).post(PP, { supplier_id: 'sp1', product_version_id: 'pv1', validity_days: 30 });
  expect(res.status).toBe(201);
  return PassportRecordSchema.parse(res.body).data;
}

const verify = async (c: Ctx, passport: unknown, token = c.tokens.issuerA) => {
  const res = await c.as(token).post(`${PP}/verify`, { passport });
  expect(res.status).toBe(200);
  return PassportVerificationResultSchema.parse(res.body.data);
};

describe('Quantum Passport issuance and verification', () => {
  let c: Ctx;
  beforeEach(async () => { c = v1App(); await registry(c); });

  it('issues a signed passport from the live assessment, covering claims, summary and evidence digests', async () => {
    const p = await issue(c);
    expect(p.signature).toMatchObject({ alg: 'Ed25519', key_id: 'test-key-1', signed_at: p.issued_at });
    expect(p.issuer).toMatchObject({ issuer_id: 'qshield-test-issuer', key_id: 'test-key-1', trust: 'unknown' });
    expect(p.subject).toMatchObject({ supplier_id: 'sp1', product_version_id: 'pv1' });
    expect(p.claims.crypto.map((x) => x.algorithm).sort()).toEqual(['ML-KEM-768', 'RSA']);
    expect(p.assessment?.summary).toMatchObject({ assets: 2, vulnerable: 1, post_quantum: 1 });
    expect(p.assessment?.ruleset.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(p.assessment?.limitations.join(' ')).toMatch(/does not prove/);
    expect(p.evidence_digests).toEqual([expect.objectContaining({ evidence_id: 'ev1', record_sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })]);
    expect(Date.parse(p.valid_until!) - Date.parse(p.issued_at)).toBe(30 * 86_400_000);
    const r = await verify(c, p);
    expect(r).toMatchObject({ status: 'valid', valid: true, signature: { valid: true, algorithm: 'Ed25519' }, issuer: { trusted: true }, revocation: { status: 'active' }, evidence_consistency: 'consistent' });
    expect(r.statement).toMatch(/does not prove/);
    const got = await c.as(c.tokens.passportViewerA).get(`${PP}/${p.id}`);
    expect(got.status).toBe(200);
    expect(got.body.meta).toMatchObject({ status: 'active', issued_by: 'issuer-a', revocation: null });
    const list = await c.as(c.tokens.passportViewerA).get(`${PP}?supplier_id=sp1`);
    expect(list.body.data.map((x: { data: { id: string } }) => x.data.id)).toEqual([p.id]);
  });

  it('rejects modified signed fields, signatures and bindings', async () => {
    const p = await issue(c);
    const clone = () => JSON.parse(JSON.stringify(p)) as QuantumPassport;
    const tampered = clone(); tampered.claims.crypto[0]!.algorithm = 'ML-DSA-65';
    expect((await verify(c, tampered)).status).toBe('invalid_signature');
    const summary = clone(); summary.assessment!.summary.vulnerable = 0;
    expect((await verify(c, summary)).status).toBe('invalid_signature');
    const validity = clone(); validity.valid_until = '2099-01-01T00:00:00.000Z';
    expect((await verify(c, validity)).status).toBe('invalid_signature');
    const sig = clone(); const v = sig.signature!.value_b64url; sig.signature!.value_b64url = (v[0] === 'A' ? 'B' : 'A') + v.slice(1);
    expect((await verify(c, sig)).status).toBe('invalid_signature');
    const unsigned = clone(); delete unsigned.signature;
    expect((await verify(c, unsigned)).status).toBe('unsigned');
    const signedAt = clone(); signedAt.signature!.signed_at = '2020-01-01T00:00:00Z';
    expect((await verify(c, signedAt)).status).toBe('malformed');
    const keyMismatch = clone(); keyMismatch.issuer.key_id = 'other-key';
    expect((await verify(c, keyMismatch)).status).toBe('malformed');
    expect((await verify(c, { hello: 'world' })).status).toBe('malformed');
    expect((await verify(c, 'not a passport')).status).toBe('malformed');
    // The unsigned revocation view does not affect verification (server-side revocation is authoritative).
    const claimedRevoked = clone(); claimedRevoked.revocation = { status: 'revoked' };
    expect((await verify(c, claimedRevoked)).status).toBe('valid');
  });

  it('distinguishes unknown issuers, untrusted keys and unsupported algorithms', async () => {
    const p = await issue(c);
    const otherIssuer = { ...p, issuer: { ...p.issuer, issuer_id: 'someone-else' } };
    expect((await verify(c, otherIssuer)).status).toBe('untrusted_issuer');
    // A different key claiming the same issuer and key id: signature fails against the trusted key.
    const rogue = new KeyringPassportSigner(new PassportKeyring(signingKeyFrom(generateSigningKey('qshield-test-issuer', 'test-key-1').file)));
    const forged = rogue.signSync({ ...p, claims: { ...p.claims, readiness_stage: 'pqc_ready' } }, 'test-key-1');
    expect((await verify(c, forged)).status).toBe('invalid_signature');
    const unsupported = { ...p, signature: { ...p.signature!, alg: 'ECDSA-P256-SHA256' as const } };
    expect((await verify(c, unsupported)).status).toBe('unsupported_algorithm');
    // Algorithm is bound to the trusted key: claiming ML-DSA-65 for an Ed25519 key fails.
    if (runtimeSupports('ML-DSA-65')) {
      expect((await verify(c, { ...p, signature: { ...p.signature!, alg: 'ML-DSA-65' as const } })).status).toBe('invalid_signature');
    }
    // A key marked compromised in the trust store is untrusted.
    const compromised = new PassportKeyring(null, [{ ...TEST_SIGNING.trusted, status: 'compromised' }]);
    expect(verifyPassportDocument(p, { keyring: compromised }).status).toBe('untrusted_issuer');
    // A keyring that trusts the key but cannot check revocation never reports valid.
    expect(verifyPassportDocument(p, { keyring: new PassportKeyring(null, [TEST_SIGNING.trusted]) }).status).toBe('revocation_unknown');
  });

  it('handles expired and not-yet-valid passports', async () => {
    const p = await issue(c);
    const active = () => ({ status: 'active' as const, revoked_at: null, reason: null });
    const later = new Date(Date.parse(p.valid_until!) + 1000);
    expect(verifyPassportDocument(p, { keyring: testKeyring(), now: later, revocation: active })).toMatchObject({ status: 'expired', valid: false });
    const earlier = new Date(Date.parse(p.issued_at) - 3_600_000);
    expect(verifyPassportDocument(p, { keyring: testKeyring(), now: earlier, revocation: active }).status).toBe('not_yet_valid');
    expect(verifyPassportDocument(p, { keyring: testKeyring(), revocation: active }).status).toBe('valid');
  });

  it('revokes passports: trusted verification is rejected afterwards and revocation is final', async () => {
    const p = await issue(c);
    const rev = await c.as(c.tokens.issuerA).post(`${PP}/${p.id}/revoke`, { reason: 'evidence_invalidated' });
    expect(rev.status).toBe(200);
    expect(rev.body.meta).toMatchObject({ status: 'revoked', revocation: { passport_id: p.id, reason: 'evidence_invalidated' } });
    const r = await verify(c, p);
    expect(r).toMatchObject({ status: 'revoked', valid: false, signature: { valid: true }, revocation: { status: 'revoked', reason: 'evidence_invalidated' } });
    expect((await c.as(c.tokens.issuerA).post(`${PP}/${p.id}/revoke`, { reason: 'other' })).status).toBe(409);
    expect((await c.as(c.tokens.issuerA).post(`${PP}/${p.id}/revoke`, { reason: 'because' })).status).toBe(400);
    expect(() => c.db.prepare('UPDATE passports SET doc = doc').run()).toThrow(/append-only/);
    expect(() => c.db.prepare('DELETE FROM passport_revocations').run()).toThrow(/append-only/);
  });

  it('flags evidence that changed after issuance without invalidating the signature', async () => {
    const p = await issue(c);
    expect((await c.as(c.tokens.verifier).post('/api/v1/evidence/ev1/transitions', { to: 'confirmed', reason: 'supplier confirmed' })).status).toBe(200);
    const r = await verify(c, p);
    expect(r).toMatchObject({ status: 'valid', evidence_consistency: 'changed' });
    expect(r.checks.find((x) => x.check === 'evidence_consistency')?.result).toBe('warn');
  });

  it('enforces permissions: 401, 403 for issue, read, verify and revoke', async () => {
    const p = await issue(c);
    const req = (await import('supertest')).default;
    expect((await req(c.app).get(PP)).status).toBe(401);
    expect((await c.A.post(PP, { supplier_id: 'sp1', product_version_id: 'pv1' })).status).toBe(403);
    expect((await c.A.get(PP)).status).toBe(403);
    expect((await c.A.post(`${PP}/verify`, { passport: p })).status).toBe(403);
    expect((await c.as(c.tokens.passportViewerA).post(`${PP}/${p.id}/revoke`, { reason: 'other' })).status).toBe(403);
    expect((await c.as(c.tokens.passportViewerA).post(PP, { supplier_id: 'sp1', product_version_id: 'pv1' })).status).toBe(403);
  });

  it('isolates tenants: other tenants cannot read, list or revoke, and cannot check revocation without a grant', async () => {
    const p = await issue(c);
    const B = c.as(c.tokens.issuerB);
    expect((await B.get(`${PP}/${p.id}`)).status).toBe(404);
    expect((await B.get(PP)).body.data).toEqual([]);
    expect((await B.post(`${PP}/${p.id}/revoke`, { reason: 'other' })).status).toBe(404);
    expect((await B.post(PP, { supplier_id: 'sp1', product_version_id: 'pv1' })).status).toBe(404);
    const r = await verify(c, p, c.tokens.issuerB);
    expect(r).toMatchObject({ status: 'revocation_unknown', valid: false, signature: { valid: true }, revocation: { status: 'not_checked' }, evidence_consistency: 'not_checked' });
  });

  it('never exposes private key material and validates requests strictly', async () => {
    const p = await issue(c);
    const store = await c.as(c.tokens.passportViewerA).get(`${PP}/trust-store`);
    expect(store.status).toBe(200);
    expect(store.body.data).toMatchObject({ signing: { available: true, alg: 'Ed25519', key_id: 'test-key-1' }, trusted_keys: [expect.objectContaining({ key_id: 'test-key-1', status: 'active' })] });
    const all = JSON.stringify(store.body) + JSON.stringify(p) + (c.db.prepare("SELECT group_concat(doc, '') AS d FROM passports").get() as { d: string }).d + c.logger.lines.join('\n');
    expect(all).not.toMatch(/PRIVATE KEY|private_key|BEGIN/);
    expect(all).not.toContain(TEST_SIGNING.file.private_key_pkcs8_pem.slice(40, 80));
    const bad = await c.as(c.tokens.issuerA).post(PP, { supplier_id: 'sp1', product_version_id: 'pv1', tenant_id: 't-b' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain('t-b');
    expect((await c.as(c.tokens.issuerA).post(PP, { supplier_id: 'sp1', product_version_id: 'pv-empty' })).status).toBe(422);
    expect((await c.as(c.tokens.issuerA).post(PP, { supplier_id: 'sp1', product_version_id: 'pv1', validity_days: 400 })).status).toBe(400);
  });

  it('returns 503 when no signing key is configured, while verification still uses the trust store', async () => {
    const p = await issue(c);
    const unsignedServer = v1App({ keyring: new PassportKeyring(null, [TEST_SIGNING.trusted]) });
    await registry(unsignedServer);
    const res = await unsignedServer.as(unsignedServer.tokens.issuerA).post(PP, { supplier_id: 'sp1', product_version_id: 'pv1' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('passport_signing_unavailable');
    expect((await verify(unsignedServer, p)).status).toBe('revocation_unknown'); // trusted key; passport issued elsewhere
  });

  it('implements the PassportSigner and PassportVerifier boundaries', async () => {
    const p = QuantumPassportSchema.parse(await issue(c));
    const verifier = new KeyringPassportVerifier(testKeyring());
    expect(await verifier.verify(p, new Date())).toEqual({ valid: false, reason: 'revocation_unknown' });
    expect(await verifier.verify({ ...p, claims: { ...p.claims, crypto: [] } }, new Date())).toEqual({ valid: false, reason: 'bad_signature' });
    const resigned = await new KeyringPassportSigner(testKeyring()).sign({ ...p, signature: undefined }, 'test-key-1');
    expect(resigned.signature?.value_b64url).toBe(p.signature?.value_b64url); // Ed25519 is deterministic over the JCS input
  });

  it.runIf(runtimeSupports('ML-DSA-65'))('signs and verifies with ML-DSA-65 when the runtime provides it', async () => {
    const key = generateSigningKey('qshield-pq-issuer', 'mldsa-1', 'ML-DSA-65');
    const pq = v1App({ keyring: new PassportKeyring(signingKeyFrom(key.file), []) });
    await registry(pq);
    const p = await issue(pq);
    expect(p.signature?.alg).toBe('ML-DSA-65');
    expect((await verify(pq, p)).status).toBe('valid');
    const t = JSON.parse(JSON.stringify(p)) as QuantumPassport; t.subject.version = '9.9';
    expect((await verify(pq, t)).status).toBe('invalid_signature');
    // The Ed25519 deployment does not trust the ML-DSA issuer.
    expect((await verify(c, p)).status).toBe('untrusted_issuer');
  });
});
