/**
 * Creates a local-development API key. Prints the token ONCE to stdout and stores only its SHA-256 (plus the bound
 * tenant/org/principal/permissions) in the keys file (default .qshield/api-keys.json, git-ignored).
 *
 *   npm run auth:create-key -- --tenant t-demo --org org-demo --principal user-1 \
 *     --permissions graph:read,graph:write,evidence:read,evidence:write [--file path] [--expires-days 30]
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
  },
});
if (!values.tenant || !values.org || !values.principal || !values.permissions) {
  console.error('Required: --tenant --org --principal --permissions (comma-separated). See script header.');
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
console.error(`Stored key hash in ${values.file}. Set QSHIELD_API_KEYS_FILE=${values.file}. Token (shown once):`);
console.log(token);
