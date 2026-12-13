/**
 * Creates a local-development Quantum Passport signing key (server-side only).
 *
 *   npm run passport:create-key -- [--file .qshield/passport-signing-key.json] [--trust-file .qshield/passport-trust.json]
 *     [--issuer qshield-local-dev] [--key-id <id>] [--alg Ed25519|ML-DSA-65]
 *
 * - Writes the PKCS#8 private key to --file (mode 0600) and refuses to overwrite an existing file. The private key
 *   is never printed. `.qshield/` is git-ignored: never commit key files.
 * - Appends the PUBLIC key to the trust file (explicit trust store), creating it if needed.
 * - Ed25519 is the default and works on every supported Node.js. ML-DSA-65 (FIPS 204) is available only when the
 *   runtime's OpenSSL provides it; the script refuses otherwise.
 * - Refuses NODE_ENV=production: production keys belong in an HSM/KMS, not a local file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { PassportSignatureAlgSchema } from '../src/contracts/index.js';
import { TrustFileSchema, generateSigningKey, runtimeSupports } from '../src/services/passport/keys.js';

if (process.env.NODE_ENV === 'production') {
  console.error('passport:create-key is a development tool and refuses NODE_ENV=production.');
  process.exit(1);
}
const { values } = parseArgs({
  options: {
    file: { type: 'string', default: '.qshield/passport-signing-key.json' },
    'trust-file': { type: 'string', default: '.qshield/passport-trust.json' },
    issuer: { type: 'string', default: 'qshield-local-dev' },
    'key-id': { type: 'string' },
    alg: { type: 'string', default: 'Ed25519' },
  },
});
const alg = PassportSignatureAlgSchema.safeParse(values.alg);
if (!alg.success) { console.error('--alg must be Ed25519 or ML-DSA-65.'); process.exit(1); }
if (!runtimeSupports(alg.data)) { console.error(`${alg.data} is not supported by this Node.js runtime; use Ed25519.`); process.exit(1); }
if (existsSync(values.file)) { console.error(`Refusing to overwrite existing key file ${values.file}.`); process.exit(1); }
const keyId = values['key-id'] ?? `pk-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
const { file, trusted } = generateSigningKey(values.issuer, keyId, alg.data);
const trust = existsSync(values['trust-file']) ? TrustFileSchema.parse(JSON.parse(readFileSync(values['trust-file'], 'utf8'))) : [];
if (trust.some((k) => k.issuer_id === trusted.issuer_id && k.key_id === trusted.key_id)) { console.error('The trust file already lists this issuer/key id.'); process.exit(1); }
mkdirSync(dirname(values.file), { recursive: true });
writeFileSync(values.file, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
mkdirSync(dirname(values['trust-file']), { recursive: true });
writeFileSync(values['trust-file'], `${JSON.stringify(TrustFileSchema.parse([...trust, trusted]), null, 2)}\n`, { mode: 0o600 });
console.log(`Created ${alg.data} passport signing key ${keyId} for issuer ${values.issuer}.`);
console.log(`  private key: ${values.file} (never commit or share)`);
console.log(`  trust store: ${values['trust-file']} (public key only)`);
console.log(`Set QSHIELD_PASSPORT_SIGNING_KEY_FILE=${values.file} and QSHIELD_PASSPORT_TRUST_FILE=${values['trust-file']}.`);
