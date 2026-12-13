import { createHash, randomUUID, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import {
  INTELLIGENCE_METHODOLOGY_VERSION, PASSPORT_SCHEMA_VERSION, PassportRevocationSchema, QuantumPassportSchema,
  TRUST_LIMITS, canonicalize, passportSigningInput,
  type AccessContext, type DomainEvent, type EvidenceRecord, type PassportIssueRequest, type PassportRecord, type PassportRevocation,
  type PassportVerificationResult, type QuantumPassport, type VerificationCheck,
} from '../../contracts/index.js';
import { transaction, type Db } from '../../db/database.js';
import { ApiError } from '../../middleware/errors.js';
import type { Logger } from '../../middleware/logger.js';
import { nowIso, paged, scope, type Page, type Paged } from '../../repositories/common.js';
import { ASSESSMENT_RULESET } from '../../rules/crypto/engine.js';
import type { EventBus, PassportSigner, PassportVerification, PassportVerifier } from '../boundaries.js';
import { assessAssets, loadOrgData, type IntelligenceDeps } from '../intelligence/context.js';
import { readinessFromData } from '../intelligence/supplierReadiness.js';
import { runtimeSupports, type PassportKeyring } from './keys.js';

export const VERIFICATION_STATEMENT = 'A valid result means the passport was signed by a key in this deployment\'s explicit trust store, '
  + 'has not been modified since signing, is within its validity period and has not been revoked (where revocation could be '
  + 'checked). It proves authenticated origin and integrity only: it does not prove that the supplier\'s claims are true, that '
  + 'the cryptography is deployed as described, or that the product or any organization is quantum-safe.';

const CLOCK_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 86_400_000;
export const recordDigest = (record: EvidenceRecord): string => createHash('sha256').update(canonicalize(record), 'utf8').digest('hex');

type RevocationLookup = { status: 'active' | 'revoked'; revoked_at: string | null; reason: PassportRevocation['reason'] | null } | 'not_checked';
type EvidenceLookup = (digests: NonNullable<QuantumPassport['evidence_digests']>) => 'consistent' | 'changed' | 'not_checked';

export interface VerifyOptions {
  keyring: PassportKeyring;
  now?: Date;
  revocation?: (p: QuantumPassport) => RevocationLookup;
  evidence?: EvidenceLookup;
}

/**
 * Verifies a passport document (pure apart from the injected lookups). Status precedence: malformed, unsigned,
 * unsupported algorithm, untrusted issuer, invalid signature, not yet valid, revoked, expired, revocation unknown.
 */
export function verifyPassportDocument(input: unknown, opts: VerifyOptions): PassportVerificationResult {
  const now = opts.now ?? new Date();
  const checks: VerificationCheck[] = [];
  const explanation: string[] = [];
  const base = (status: PassportVerificationResult['status'], partial: Partial<PassportVerificationResult> = {}): PassportVerificationResult => ({
    mode: 'real', verified_at: now.toISOString(), passport_id: null, status, valid: status === 'valid',
    signature: { algorithm: null, key_id: null, valid: null }, issuer: { issuer_id: null, trusted: null, key_status: null },
    revocation: { status: 'not_checked', revoked_at: null, reason: null }, evidence_consistency: 'not_checked',
    checks, explanation, statement: VERIFICATION_STATEMENT, ...partial,
  });

  const parsed = QuantumPassportSchema.safeParse(input);
  if (!parsed.success) {
    checks.push({ check: 'schema', result: 'fail', detail: 'The document is not a valid Quantum Passport (schema 1.0).' });
    explanation.push('Invalid or incomplete passport: required fields are missing or malformed. Nothing else was checked.');
    return base('malformed');
  }
  const p = parsed.data;
  const id = p.id;
  if (!p.signature) {
    checks.push({ check: 'schema', result: 'pass', detail: 'Schema 1.0 is valid.' }, { check: 'signature', result: 'fail', detail: 'The passport carries no signature.' });
    explanation.push('Unsigned passport: its origin and integrity cannot be established.');
    return base('unsigned', { passport_id: id });
  }
  const sig = p.signature;
  const sigInfo = { algorithm: sig.alg, key_id: sig.key_id, valid: null as boolean | null };
  const issuerInfo = { issuer_id: p.issuer.issuer_id, trusted: null as boolean | null, key_status: null as 'active' | 'retired' | 'compromised' | null };
  if (p.issuer.key_id !== sig.key_id || sig.signed_at !== p.issued_at || !p.valid_until || !p.assessment) {
    checks.push({ check: 'schema', result: 'fail', detail: 'issuer.key_id must equal signature.key_id, signature.signed_at must equal issued_at, and valid_until and assessment are required.' });
    explanation.push('Incomplete passport: fields that bind the signature to the signed content are missing or inconsistent.');
    return base('malformed', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  checks.push({ check: 'schema', result: 'pass', detail: 'Schema 1.0 is valid and the signature fields are bound to the signed content.' });

  if (sig.alg !== 'Ed25519' && sig.alg !== 'ML-DSA-65') {
    checks.push({ check: 'algorithm', result: 'fail', detail: `${sig.alg} is not supported by this verifier.` });
    explanation.push(`Unsupported signature algorithm ${sig.alg}.`);
    return base('unsupported_algorithm', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  if (!runtimeSupports(sig.alg)) {
    checks.push({ check: 'algorithm', result: 'fail', detail: `${sig.alg} is not available in this Node.js runtime.` });
    explanation.push(`The runtime cannot verify ${sig.alg} signatures.`);
    return base('unsupported_algorithm', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  checks.push({ check: 'algorithm', result: 'pass', detail: `${sig.alg} is supported.` });

  const trusted = opts.keyring.find(p.issuer.issuer_id, sig.key_id);
  if (!trusted || trusted.status === 'compromised') {
    issuerInfo.trusted = false;
    issuerInfo.key_status = trusted?.status ?? null;
    checks.push({ check: 'issuer_trust', result: 'fail', detail: trusted ? 'The signing key is marked compromised in the trust store.' : 'The issuer and key id are not in this deployment\'s trust store.' });
    explanation.push('Untrusted issuer: the key that signed this passport is not trusted here. Keys embedded in a document are never trusted.');
    return base('untrusted_issuer', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  issuerInfo.trusted = true;
  issuerInfo.key_status = trusted.status;
  const publicKey = opts.keyring.publicKey(trusted);
  if (trusted.alg !== sig.alg || !publicKey) {
    sigInfo.valid = false;
    checks.push({ check: 'issuer_trust', result: 'pass', detail: 'Issuer key found in the trust store.' }, { check: 'signature', result: 'fail', detail: 'The declared algorithm does not match the trusted key\'s algorithm.' });
    explanation.push('Invalid signature: the algorithm is bound to the trusted key and does not match.');
    return base('invalid_signature', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  checks.push({ check: 'issuer_trust', result: trusted.status === 'retired' ? 'warn' : 'pass', detail: trusted.status === 'retired' ? 'Issuer key is trusted but retired (no new passports should use it).' : 'Issuer key is active in the trust store.' });

  let ok = false;
  try {
    ok = cryptoVerify(null, Buffer.from(passportSigningInput(p), 'utf8'), publicKey, Buffer.from(sig.value_b64url, 'base64url'));
  } catch { ok = false; }
  sigInfo.valid = ok;
  if (!ok) {
    checks.push({ check: 'signature', result: 'fail', detail: 'The signature does not match the canonical (JCS) signed content.' });
    explanation.push('Invalid signature: the passport was modified after signing, or the signature is corrupt.');
    return base('invalid_signature', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  checks.push({ check: 'signature', result: 'pass', detail: `${sig.alg} signature over the JCS canonical form is valid.` });

  const issued = Date.parse(p.issued_at);
  if (issued > now.getTime() + CLOCK_SKEW_MS) {
    checks.push({ check: 'issued_at', result: 'fail', detail: 'issued_at is in the future.' });
    explanation.push('Not yet valid: the issue time is in the future.');
    return base('not_yet_valid', { passport_id: id, signature: sigInfo, issuer: issuerInfo });
  }
  checks.push({ check: 'issued_at', result: 'pass', detail: `Issued ${p.issued_at}.` });

  const revocation = opts.revocation ? opts.revocation(p) : 'not_checked';
  const revInfo = revocation === 'not_checked' ? { status: 'not_checked' as const, revoked_at: null, reason: null } : revocation;
  const evidence = p.evidence_digests?.length && opts.evidence ? opts.evidence(p.evidence_digests) : 'not_checked';
  const expired = Date.parse(p.valid_until) <= now.getTime();
  const tail = { passport_id: id, signature: sigInfo, issuer: issuerInfo, revocation: revInfo, evidence_consistency: evidence };

  if (revInfo.status === 'revoked') {
    checks.push({ check: 'revocation', result: 'fail', detail: `Revoked ${revInfo.revoked_at ?? ''} (${revInfo.reason ?? 'unspecified'}).` });
  } else if (revInfo.status === 'active') {
    checks.push({ check: 'revocation', result: 'pass', detail: 'Not revoked in the issuer\'s revocation records.' });
  } else {
    checks.push({ check: 'revocation', result: 'not_checked', detail: 'Revocation could not be checked: the passport is outside your organization and no active sharing grant covers it.' });
  }
  checks.push(expired
    ? { check: 'expiry', result: 'fail', detail: `Expired ${p.valid_until}.` }
    : { check: 'expiry', result: 'pass', detail: `Valid until ${p.valid_until}.` });
  checks.push(evidence === 'changed'
    ? { check: 'evidence_consistency', result: 'warn', detail: 'At least one referenced evidence record changed (or is no longer visible) since issuance; the claims may be outdated.' }
    : evidence === 'consistent'
      ? { check: 'evidence_consistency', result: 'pass', detail: 'Referenced evidence records are unchanged since issuance.' }
      : { check: 'evidence_consistency', result: 'not_checked', detail: 'Evidence digests can only be compared inside the issuing organization.' });

  if (revInfo.status === 'revoked') { explanation.push('Revoked passport: the issuer withdrew it. It must not be relied on.'); return base('revoked', tail); }
  if (expired) { explanation.push('Expired passport: outside its validity period.'); return base('expired', tail); }
  if (revInfo.status === 'not_checked') { explanation.push('Signature and issuer are valid, but revocation status is unknown, so the passport is not reported as valid.'); return base('revocation_unknown', tail); }
  explanation.push('Signature valid, issuer trusted, within validity, not revoked.');
  if (evidence === 'changed') explanation.push('Warning: referenced evidence changed since issuance; request a re-issued passport.');
  return base('valid', tail);
}

/** PassportSigner boundary: signs passportSigningInput(passport) with the configured key. */
export class KeyringPassportSigner implements PassportSigner {
  constructor(private readonly keyring: PassportKeyring) {}

  async sign(passport: QuantumPassport, keyId: string): Promise<QuantumPassport> {
    return this.signSync(passport, keyId);
  }

  signSync(passport: QuantumPassport, keyId: string): QuantumPassport {
    const key = this.keyring.signing;
    if (!key || key.key_id !== keyId) throw new ApiError(503, 'passport_signing_unavailable', 'Passport signing is not configured on this server.');
    const unsigned = QuantumPassportSchema.parse({ ...passport, signature: undefined });
    const value = cryptoSign(null, Buffer.from(passportSigningInput(unsigned), 'utf8'), key.privateKey).toString('base64url');
    return QuantumPassportSchema.parse({ ...unsigned, signature: { alg: key.alg, key_id: key.key_id, value_b64url: value, signed_at: unsigned.issued_at } });
  }
}

/** PassportVerifier boundary (no revocation lookup available here, so a valid signature yields revocation_unknown). */
export class KeyringPassportVerifier implements PassportVerifier {
  constructor(private readonly keyring: PassportKeyring) {}

  async verify(passport: QuantumPassport, asOf: Date): Promise<PassportVerification> {
    const r = verifyPassportDocument(passport, { keyring: this.keyring, now: asOf });
    if (r.status === 'valid') return { valid: true, trust: passport.issuer.trust };
    const reason = ({ invalid_signature: 'bad_signature', untrusted_issuer: 'unknown_issuer' } as const)[r.status as 'invalid_signature' | 'untrusted_issuer'];
    return { valid: false, reason: reason ?? (r.status as Exclude<typeof r.status, 'valid' | 'invalid_signature' | 'untrusted_issuer'>) };
  }
}

/** Grant lookup used for cross-organization revocation checks (implemented by the trust network). */
export type PassportGrantCheck = (ctx: AccessContext, owner: { tenant_id: string; org_id: string }, passportId: string) => boolean;

/**
 * Issues, stores, lists, revokes and verifies passports. Issuance assembles claims from the issuing organization's
 * own assessed data (existing engines) for one product version; the stored document is immutable (append-only
 * table), revocation is a separate append-only record.
 */
export class PassportService {
  private readonly signer: KeyringPassportSigner;
  private grantCheck: PassportGrantCheck = () => false;

  constructor(private readonly db: Db, private readonly deps: IntelligenceDeps, readonly keyring: PassportKeyring,
    private readonly bus?: EventBus, private readonly logger?: Logger) {
    this.signer = new KeyringPassportSigner(keyring);
  }

  setGrantCheck(fn: PassportGrantCheck): void { this.grantCheck = fn; }

  issue(ctx: AccessContext, req: PassportIssueRequest, now = new Date()): PassportRecord {
    const key = this.keyring.signing;
    if (!key) throw new ApiError(503, 'passport_signing_unavailable', 'Passport signing is not configured on this server.');
    const data = loadOrgData(this.deps, ctx);
    const pv = data.products.find((p) => p.id === req.product_version_id && p.supplier_id === req.supplier_id);
    if (!pv) throw new ApiError(404, 'not_found', 'Product version not found for this supplier.');
    const all = assessAssets(data);
    const assessed = all.filter((a) => a.product_version_id === pv.id);
    const registry = new Map(data.assets.map((a) => [a.id, a]));
    const claims = assessed.flatMap((a) => {
      const asset = registry.get(a.asset_id);
      if (!asset?.algorithm) return [];
      return [{ algorithm: asset.algorithm, ...(asset.key_size_bits ? { key_size_bits: asset.key_size_bits } : {}), ...(asset.purpose ? { purpose: asset.purpose } : {}), evidence_state: asset.evidence_state }];
    });
    if (!claims.length) throw new ApiError(422, 'insufficient_information', 'The product version has no recorded cryptographic assets with an algorithm; a passport would make no claim.');
    const readiness = readinessFromData(data, all).find((r) => r.supplier_id === pv.supplier_id) ?? null;
    const commitment = data.commitments.find((c) => c.supplier_id === pv.supplier_id && (c.product_version_id === pv.id || c.product_version_id === undefined));

    const assetIds = new Set(assessed.map((a) => a.asset_id));
    const evidenceIds = new Set<string>();
    for (const id of assetIds) for (const e of registry.get(id)?.evidence_ids ?? []) evidenceIds.add(e);
    for (const ev of data.evidence) {
      const s = ev.data.subject;
      if ((s.kind === 'product_version' && s.id === pv.id) || (s.kind === 'crypto_asset' && assetIds.has(s.id))) evidenceIds.add(ev.data.id);
    }
    const byId = new Map(data.evidence.map((e) => [e.data.id, e]));
    const digests = [...evidenceIds].sort().slice(0, 500).flatMap((eid) => {
      const ev = byId.get(eid);
      if (!ev) return [];
      return [{ evidence_id: eid, kind: ev.data.kind, state: ev.data.state, record_sha256: recordDigest(ev.data),
        ...(ev.data.content_sha256 ? { content_sha256: ev.data.content_sha256 } : {}), ...(ev.data.expires_at ? { expires_at: ev.data.expires_at } : {}) }];
    });
    const n = (f: (a: (typeof assessed)[number]) => boolean) => assessed.filter(f).length;
    const stale = n((a) => a.evidence.freshness === 'stale');
    const unknown = n((a) => a.status !== 'assessed' || a.classification === null);
    const hybrid = n((a) => a.hybrid);
    const limitations = [
      'Covers only the cryptographic assets recorded for this product version in the issuing organization\'s QShield workspace; it is not a complete inventory of the product.',
      'Claims carry their evidence state; claimed evidence is a supplier declaration, not proof of deployment.',
      'A valid signature proves origin and integrity of this document only; it does not prove the claims or that anything is quantum-safe.',
      ...(stale ? [`${stale} asset(s) rely on stale or expired evidence.`] : []),
      ...(unknown ? [`${unknown} asset(s) could not be fully assessed (unknown).`] : []),
      ...(hybrid ? [`${hybrid} hybrid asset(s): protection depends on both classical and post-quantum components.`] : []),
      ...(data.truncated ? ['Organization data exceeded engine limits; some records were not considered.'] : []),
    ];
    const issuedAt = now.toISOString();
    const validDays = req.validity_days ?? TRUST_LIMITS.passport_default_validity_days;
    const allVerified = claims.every((c) => c.evidence_state === 'verified');
    const passport = QuantumPassportSchema.parse({
      id: `qp-${randomUUID()}`, schema_version: PASSPORT_SCHEMA_VERSION, tenant_id: ctx.tenant_id, org_id: ctx.org_id,
      subject: { supplier_id: pv.supplier_id, product_version_id: pv.id, product_alias: pv.product_alias, ...(pv.version ? { version: pv.version } : {}) },
      claims: { crypto: claims, ...(readiness ? { readiness_stage: readiness.stage } : {}), ...(commitment ? { commitment_id: commitment.id } : {}) },
      evidence_ids: digests.map((d) => d.evidence_id),
      issued_at: issuedAt,
      valid_until: new Date(now.getTime() + validDays * DAY_MS).toISOString(),
      issuer: { issuer_id: key.issuer_id, trust: ctx.principal_type === 'supplier' ? 'self_attested' : allVerified ? 'customer_verified' : 'unknown', key_id: key.key_id },
      canonicalization: 'JCS-RFC8785',
      revocation: { status: 'active' },
      assessment: {
        ruleset: { id: ASSESSMENT_RULESET.id, version: ASSESSMENT_RULESET.version },
        methodology_version: INTELLIGENCE_METHODOLOGY_VERSION,
        scope: 'product_version',
        assessed_at: issuedAt,
        summary: {
          assets: assessed.length, assessed: n((a) => a.status === 'assessed' && a.classification !== null),
          vulnerable: n((a) => a.status === 'assessed' && a.classification === 'vulnerable'),
          transitional: n((a) => a.status === 'assessed' && a.classification === 'transitional'),
          post_quantum: n((a) => a.status === 'assessed' && a.classification === 'post_quantum'),
          hybrid, unknown, stale_evidence: stale,
          supplier_readiness_class: readiness?.readiness_class ?? null,
          supplier_readiness_score: readiness?.readiness_score ?? null,
          evidence_confidence: readiness?.evidence_confidence.level ?? 'unknown',
        },
        limitations: limitations.slice(0, 20),
      },
      evidence_digests: digests,
    });
    // The stored document carries no server-side revocation state: revocation lives in passport_revocations.
    const signed = this.signer.signSync(passport, key.key_id);
    this.db.prepare(`INSERT INTO passports (tenant_id, org_id, id, supplier_id, product_version_id, key_id, issued_at, valid_until, issued_by, doc)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(...scope(ctx), signed.id, pv.supplier_id, pv.id, key.key_id, signed.issued_at, signed.valid_until!, ctx.principal_id, JSON.stringify(signed));
    return this.view(ctx, signed, ctx.principal_id, null, now);
  }

  private revocationOf(owner: { tenant_id: string; org_id: string }, passportId: string): PassportRevocation | null {
    const r = this.db.prepare('SELECT doc FROM passport_revocations WHERE tenant_id = ? AND org_id = ? AND passport_id = ?')
      .get(owner.tenant_id, owner.org_id, passportId) as { doc: string } | undefined;
    return r ? PassportRevocationSchema.parse(JSON.parse(r.doc)) : null;
  }

  private view(_ctx: { tenant_id: string; org_id: string }, p: QuantumPassport, issuedBy: string, rev: PassportRevocation | null, now = new Date()): PassportRecord {
    const status = rev ? 'revoked' : p.valid_until && Date.parse(p.valid_until) <= now.getTime() ? 'expired' : 'active';
    return {
      data: { ...p, revocation: { status: rev ? 'revoked' : 'active', checked_at: now.toISOString(), ...(rev ? { revocation_id: rev.revocation_id } : {}) } },
      meta: { status, issued_by: issuedBy, revocation: rev },
    };
  }

  /** Passport in an explicit owner scope (the caller's own, or a grantor's after the trust network checked a grant). */
  getInScope(owner: { tenant_id: string; org_id: string }, id: string, now = new Date()): PassportRecord | undefined {
    const r = this.db.prepare('SELECT doc, issued_by FROM passports WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .get(owner.tenant_id, owner.org_id, id) as { doc: string; issued_by: string } | undefined;
    if (!r) return undefined;
    return this.view(owner, QuantumPassportSchema.parse(JSON.parse(r.doc)), r.issued_by, this.revocationOf(owner, id), now);
  }

  get(ctx: AccessContext, id: string): PassportRecord | undefined {
    return this.getInScope(ctx, id);
  }

  list(ctx: AccessContext, page: Page, supplierId?: string): Paged<PassportRecord> {
    const rows = this.db.prepare(`SELECT doc, issued_by FROM passports WHERE tenant_id = ? AND org_id = ? ${supplierId ? 'AND supplier_id = ?' : ''}
      ORDER BY issued_at DESC, id LIMIT ? OFFSET ?`).all(...scope(ctx), ...(supplierId ? [supplierId] : []), page.limit + 1, page.offset) as { doc: string; issued_by: string }[];
    const now = new Date();
    return paged(rows.map((r) => {
      const p = QuantumPassportSchema.parse(JSON.parse(r.doc));
      return this.view(ctx, p, r.issued_by, this.revocationOf(ctx, p.id), now);
    }), page);
  }

  async revoke(ctx: AccessContext, id: string, reason: PassportRevocation['reason']): Promise<PassportRecord> {
    const revocation = transaction(this.db, () => {
      if (!this.get(ctx, id)) throw new ApiError(404, 'not_found', 'Passport not found.');
      if (this.revocationOf(ctx, id)) throw new ApiError(409, 'already_revoked', 'Passport is already revoked.');
      const rev = PassportRevocationSchema.parse({ revocation_id: `rev-${randomUUID()}`, tenant_id: ctx.tenant_id, org_id: ctx.org_id, passport_id: id, reason, revoked_at: nowIso() });
      this.db.prepare('INSERT INTO passport_revocations (tenant_id, org_id, id, passport_id, revoked_at, doc) VALUES (?, ?, ?, ?, ?, ?)')
        .run(...scope(ctx), rev.revocation_id, id, rev.revoked_at, JSON.stringify(rev));
      return rev;
    });
    if (this.bus) {
      const event: DomainEvent = { event_id: randomUUID(), event_type: 'passport_revocation', schema_version: '1.0', occurred_at: revocation.revoked_at,
        tenant_id: ctx.tenant_id, org_id: ctx.org_id, actor_id: ctx.principal_id, payload: revocation };
      try { await this.bus.publish(event); } catch (err) {
        this.logger?.error('event_publish_failed', { event_id: event.event_id, event_type: event.event_type, error_name: err instanceof Error ? err.name : 'unknown' });
      }
    }
    return this.get(ctx, id)!;
  }

  /**
   * Verifies a submitted passport. Revocation is looked up only in the caller's own scope or, for another
   * organization's passport, when an active grant from that organization covers it; otherwise it is reported as
   * not checked. Evidence digests are compared only inside the issuing scope.
   */
  verify(ctx: AccessContext, input: unknown, now = new Date()): PassportVerificationResult {
    const own = (p: QuantumPassport) => p.tenant_id === ctx.tenant_id && p.org_id === ctx.org_id;
    return verifyPassportDocument(input, {
      keyring: this.keyring, now,
      revocation: (p) => {
        const owner = { tenant_id: p.tenant_id, org_id: p.org_id };
        if (!own(p) && !this.grantCheck(ctx, owner, p.id)) return 'not_checked';
        const stored = this.getInScope(owner, p.id, now);
        if (!stored) return 'not_checked';
        const rev = stored.meta.revocation;
        return rev ? { status: 'revoked', revoked_at: rev.revoked_at, reason: rev.reason } : { status: 'active', revoked_at: null, reason: null };
      },
      evidence: (digests) => {
        const p = QuantumPassportSchema.safeParse(input);
        if (!p.success || !own(p.data)) return 'not_checked';
        for (const d of digests) {
          const current = this.deps.evidence.view(ctx, d.evidence_id);
          if (!current || recordDigest(current.data) !== d.record_sha256) return 'changed';
        }
        return 'consistent';
      },
    });
  }
}
