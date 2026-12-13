import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  IdSchema, PASSPORT_SIGNATURE_ALGS, PassportSignatureAlgSchema, TrustedPassportKeySchema, type PassportSignatureAlg,
  type TrustedPassportKey,
} from '../../contracts/index.js';

/*
 * Passport signing keys (server-side only).
 *
 * - The private key lives in a local JSON key file (default under the git-ignored `.qshield/` directory), created by
 *   `npm run passport:create-key`. It is loaded once at startup into a KeyObject; it is never logged, returned by an
 *   endpoint, sent to the browser or stored in SQLite.
 * - Verification trusts ONLY keys in the explicit trust store: entries of the trust file plus the public half of the
 *   configured signing key (the operator configured it explicitly). A key presented inside a passport is never
 *   trusted; the verifier looks keys up by (issuer_id, key_id) and the algorithm is bound to the stored key, so a
 *   passport cannot choose its own algorithm or key.
 * - Algorithms: Ed25519 (default; available on every supported Node.js version) and ML-DSA-65 (FIPS 204), offered
 *   only when the running Node.js/OpenSSL provides it. Both use node:crypto; there is no custom cryptography.
 */

const NODE_KEY_TYPE: Record<PassportSignatureAlg, string> = { 'Ed25519': 'ed25519', 'ML-DSA-65': 'ml-dsa-65' };

const support = new Map<PassportSignatureAlg, boolean>();
/** True when this runtime can generate, sign and verify with the algorithm (probed once). */
export function runtimeSupports(alg: PassportSignatureAlg): boolean {
  let ok = support.get(alg);
  if (ok === undefined) {
    try { generateKeyPairSync(NODE_KEY_TYPE[alg] as 'ed25519'); ok = true; } catch { ok = false; }
    support.set(alg, ok);
  }
  return ok;
}
export const supportedAlgorithms = (): PassportSignatureAlg[] => PASSPORT_SIGNATURE_ALGS.filter(runtimeSupports);

export const SigningKeyFileSchema = z.strictObject({
  issuer_id: IdSchema,
  key_id: IdSchema,
  alg: PassportSignatureAlgSchema,
  private_key_pkcs8_pem: z.string().min(64).max(20_000),
  created_at: z.iso.datetime({ offset: true }).optional(),
});
export type SigningKeyFile = z.infer<typeof SigningKeyFileSchema>;
export const TrustFileSchema = z.array(TrustedPassportKeySchema).max(100);

export interface SigningKey {
  issuer_id: string;
  key_id: string;
  alg: PassportSignatureAlg;
  privateKey: KeyObject;
  publicKey: KeyObject;
}

const spkiB64 = (k: KeyObject): string => k.export({ type: 'spki', format: 'der' }).toString('base64url');

/** Builds a SigningKey from a parsed key file; the key type must match the declared algorithm. */
export function signingKeyFrom(file: SigningKeyFile): SigningKey {
  if (!runtimeSupports(file.alg)) throw new Error(`Passport signing algorithm ${file.alg} is not supported by this Node.js runtime.`);
  let privateKey: KeyObject;
  try { privateKey = createPrivateKey({ key: file.private_key_pkcs8_pem, format: 'pem' }); } catch {
    throw new Error('Passport signing key file does not contain a valid PKCS#8 private key.');
  }
  if (privateKey.asymmetricKeyType !== NODE_KEY_TYPE[file.alg]) throw new Error('Passport signing key type does not match its declared algorithm.');
  return { issuer_id: file.issuer_id, key_id: file.key_id, alg: file.alg, privateKey, publicKey: createPublicKey(privateKey) };
}

/** Generates a new key pair (for the create-key script and tests). Returns the key file and its trust entry. */
export function generateSigningKey(issuer_id: string, key_id: string, alg: PassportSignatureAlg = 'Ed25519'): { file: SigningKeyFile; trusted: TrustedPassportKey } {
  if (!runtimeSupports(alg)) throw new Error(`Passport signing algorithm ${alg} is not supported by this Node.js runtime.`);
  const { privateKey, publicKey } = generateKeyPairSync(NODE_KEY_TYPE[alg] as 'ed25519');
  const file = SigningKeyFileSchema.parse({
    issuer_id, key_id, alg, created_at: new Date().toISOString(),
    private_key_pkcs8_pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
  return { file, trusted: TrustedPassportKeySchema.parse({ issuer_id, key_id, alg, public_key_spki_b64url: spkiB64(publicKey), status: 'active' }) };
}

/** Holds the optional signing key and the explicit trust store. */
export class PassportKeyring {
  readonly trusted: TrustedPassportKey[];

  constructor(readonly signing: SigningKey | null, trustEntries: TrustedPassportKey[] = []) {
    const entries = TrustFileSchema.parse(trustEntries);
    const seen = new Set(entries.map((e) => `${e.issuer_id}|${e.key_id}`));
    if (seen.size !== entries.length) throw new Error('Duplicate (issuer_id, key_id) in the passport trust store.');
    // The configured signing key is trusted, unless the trust file lists it explicitly (e.g. as compromised).
    if (signing && !seen.has(`${signing.issuer_id}|${signing.key_id}`)) {
      entries.push({ issuer_id: signing.issuer_id, key_id: signing.key_id, alg: signing.alg, public_key_spki_b64url: spkiB64(signing.publicKey), status: 'active' });
    }
    this.trusted = entries;
  }

  find(issuerId: string, keyId: string): TrustedPassportKey | undefined {
    return this.trusted.find((k) => k.issuer_id === issuerId && k.key_id === keyId);
  }

  publicKey(entry: TrustedPassportKey): KeyObject | undefined {
    try { return createPublicKey({ key: Buffer.from(entry.public_key_spki_b64url, 'base64url'), format: 'der', type: 'spki' }); } catch { return undefined; }
  }
}

/** Loads the keyring from QSHIELD_PASSPORT_SIGNING_KEY_FILE / QSHIELD_PASSPORT_TRUST_FILE. Missing = no signing. */
export function loadPassportKeyring(env: NodeJS.ProcessEnv = process.env): PassportKeyring {
  const read = (path: string, what: string): unknown => {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error(`${what} could not be read as JSON.`); }
  };
  const keyFile = env.QSHIELD_PASSPORT_SIGNING_KEY_FILE?.trim();
  const trustFile = env.QSHIELD_PASSPORT_TRUST_FILE?.trim();
  let signing: SigningKey | null = null;
  if (keyFile) {
    const parsed = SigningKeyFileSchema.safeParse(read(keyFile, 'QSHIELD_PASSPORT_SIGNING_KEY_FILE'));
    if (!parsed.success) throw new Error('QSHIELD_PASSPORT_SIGNING_KEY_FILE does not match the signing key schema.');
    signing = signingKeyFrom(parsed.data);
  }
  let trusted: TrustedPassportKey[] = [];
  if (trustFile) {
    const parsed = TrustFileSchema.safeParse(read(trustFile, 'QSHIELD_PASSPORT_TRUST_FILE'));
    if (!parsed.success) throw new Error('QSHIELD_PASSPORT_TRUST_FILE does not match the trust store schema.');
    trusted = parsed.data;
  }
  return new PassportKeyring(signing, trusted);
}
