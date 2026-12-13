/**
 * Creates a local-development API key. Prints the token ONCE to stdout and stores only its SHA-256 (plus the bound
 * tenant/org/principal/permissions) in the keys file (default .qshield/api-keys.json, git-ignored).
 *
 *   npm run auth:create-key -- --tenant t-demo --org org-demo --principal user-1 \
 *     --permissions graph:read,graph:write,evidence:read,evidence:write [--file path] [--expires-days 30]
 *     [--token-file path]
 *
 * Phase 03: --token-file writes the token to that file (mode 0600, refuses to overwrite) instead of printing it, so
 * scripts (scripts/start-demo.ps1) can provision keys without the token ever appearing in a console or log.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { ApiKeyFileSchema, generateToken, hashToken, type ApiKeyEntry } from '../src/auth/apiKeys.js';

const { values } = parseArgs({
  options: {
    tenant: { type: 'string' }, org: { type: 'string' }, principal: { type: 'string' },
    type: { type: 'string', default: 'user' }, permissions: { type: 'string' },
    file: { type: 'string', default: '.qshield/api-keys.json' }, 'expires-days': { type: 'string' },
    'token-file': { type: 'string' },
  },
});
if (!values.tenant || !values.org || !values.principal || !values.permissions) {
  console.error('Required: --tenant --org --principal --permissions (comma-separated). See script header.');
  process.exit(1);
}
const tokenFile = values['token-file'];
if (tokenFile && existsSync(tokenFile)) {
  console.error(`Refusing to overwrite existing token file ${tokenFile}.`);
  process.exit(1);
}
const token = generateToken();
const days = values['expires-days'] ? Number(values['expires-days']) : undefined;
const entry = {
  sha256: hashToken(token),
  tenant_id: values.tenant, org_id: values.org, principal_id: values.principal, principal_type: values.type,
  permissions: values.permissions.split(',').map((p) => p.trim()).filter(Boolean),
  ...(days ? { expires_at: new Date(Date.now() + days * 86_400_000).toISOString() } : {}),
};
const existing: ApiKeyEntry[] = existsSync(values.file) ? ApiKeyFileSchema.parse(JSON.parse(readFileSync(values.file, 'utf8'))) : [];
const all = ApiKeyFileSchema.parse([...existing, entry]);
mkdirSync(dirname(values.file), { recursive: true });
writeFileSync(values.file, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
if (tokenFile) {
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, `${token}\n`, { mode: 0o600, flag: 'wx' });
  console.error(`Stored key hash in ${values.file} and the token in ${tokenFile} (not printed).`);
} else {
  console.error(`Stored key hash in ${values.file}. Set QSHIELD_API_KEYS_FILE=${values.file}. Token (shown once):`);
  console.log(token);
}
