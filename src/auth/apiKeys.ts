import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { AccessContextSchema, type AccessContext } from '../contracts/index.js';

/**
 * Local-development API keys. Only the SHA-256 of each token is configured/stored; the token itself is shown once
 * by `npm run auth:create-key` and never persisted or logged. Each key is bound server-side to a tenant, org,
 * principal and explicit permission list, which become the request's AccessContext.
 */
export const TOKEN_PATTERN = /^qsk_[A-Za-z0-9_-]{43}$/;

export const ApiKeyEntrySchema = z.strictObject({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  ...AccessContextSchema.shape,
  permissions: AccessContextSchema.shape.permissions.min(1),
  /** Optional ISO expiry; expired keys are rejected. */
  expires_at: z.iso.datetime({ offset: true }).optional(),
});
export const ApiKeyFileSchema = z.array(ApiKeyEntrySchema).max(1000);
export type ApiKeyEntry = z.infer<typeof ApiKeyEntrySchema>;

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');
export const generateToken = (): string => `qsk_${randomBytes(32).toString('base64url')}`;

export interface Authenticator {
  /** Returns the server-side identity bound to the token, or undefined. Never throws on bad input. */
  authenticate(token: string, now?: Date): AccessContext | undefined;
}

export class ApiKeyAuthenticator implements Authenticator {
  private readonly byHash: Map<string, ApiKeyEntry>;

  constructor(entries: ApiKeyEntry[]) {
    const parsed = ApiKeyFileSchema.parse(entries);
    this.byHash = new Map(parsed.map((e) => [e.sha256, e]));
    if (this.byHash.size !== parsed.length) throw new Error('Duplicate API key hash in configuration');
  }

  get size(): number { return this.byHash.size; }

  authenticate(token: string, now = new Date()): AccessContext | undefined {
    if (!TOKEN_PATTERN.test(token)) return undefined;
    const digest = hashToken(token);
    const entry = this.byHash.get(digest);
    if (!entry || !timingSafeEqual(Buffer.from(entry.sha256, 'hex'), Buffer.from(digest, 'hex'))) return undefined;
    if (entry.expires_at && Date.parse(entry.expires_at) <= now.getTime()) return undefined;
    const { sha256: _h, expires_at: _e, ...ctx } = entry;
    return { ...ctx, permissions: [...ctx.permissions] };
  }
}

/** Loads keys from QSHIELD_API_KEYS (inline JSON) and/or QSHIELD_API_KEYS_FILE. Missing config = no keys = deny all. */
export function loadApiKeys(env: NodeJS.ProcessEnv = process.env): ApiKeyEntry[] {
  const out: unknown[] = [];
  const read = (raw: string, source: string) => {
    let json: unknown;
    try { json = JSON.parse(raw); } catch { throw new Error(`${source} is not valid JSON`); }
    const parsed = ApiKeyFileSchema.safeParse(json);
    if (!parsed.success) throw new Error(`${source} does not match the API key schema`);
    out.push(...parsed.data);
  };
  if (env.QSHIELD_API_KEYS?.trim()) read(env.QSHIELD_API_KEYS, 'QSHIELD_API_KEYS');
  const file = env.QSHIELD_API_KEYS_FILE?.trim();
  if (file) read(readFileSync(file, 'utf8'), 'QSHIELD_API_KEYS_FILE');
  return out as ApiKeyEntry[];
}
