import type { AccessContext, NodeRef } from '../contracts/index.js';
import type { Db, Param } from '../db/database.js';

export const NODE_TABLES = {
  organization: 'organizations',
  supplier: 'suppliers',
  product_version: 'product_versions',
  crypto_asset: 'crypto_assets',
  business_service: 'business_services',
} as const satisfies Record<NodeRef['kind'], string>;

export interface Page { limit: number; offset: number }
export interface Paged<T> { data: T[]; page: { limit: number; offset: number; next_offset: number | null } }

/** Scope params bound into every query: callers can never read or write outside their tenant + org. */
export const scope = (ctx: AccessContext): [string, string] => [ctx.tenant_id, ctx.org_id];

export const nowIso = (): string => new Date().toISOString();

export function paged<T>(rows: T[], page: Page): Paged<T> {
  const more = rows.length > page.limit;
  return {
    data: more ? rows.slice(0, page.limit) : rows,
    page: { limit: page.limit, offset: page.offset, next_offset: more ? page.offset + page.limit : null },
  };
}

export function getDoc<T>(db: Db, table: string, ctx: AccessContext, id: string): T | undefined {
  const row = db.prepare(`SELECT doc FROM ${table} WHERE tenant_id = ? AND org_id = ? AND id = ?`)
    .get(...scope(ctx), id) as { doc: string } | undefined;
  return row ? (JSON.parse(row.doc) as T) : undefined;
}

export function listDocs<T>(db: Db, table: string, ctx: AccessContext, page: Page, where = '', params: Param[] = []): Paged<T> {
  const rows = db.prepare(
    `SELECT doc FROM ${table} WHERE tenant_id = ? AND org_id = ? ${where} ORDER BY id LIMIT ? OFFSET ?`,
  ).all(...scope(ctx), ...params, page.limit + 1, page.offset) as { doc: string }[];
  return paged(rows.map((r) => JSON.parse(r.doc) as T), page);
}

export function exists(db: Db, table: string, ctx: AccessContext, id: string): boolean {
  return !!db.prepare(`SELECT 1 AS x FROM ${table} WHERE tenant_id = ? AND org_id = ? AND id = ?`).get(...scope(ctx), id);
}

export const nodeExists = (db: Db, ctx: AccessContext, ref: NodeRef): boolean => exists(db, NODE_TABLES[ref.kind], ctx, ref.id);

/** Ids from `ids` that do not exist in the caller's scope (cross-tenant ids are indistinguishable from missing). */
export const missingIds = (db: Db, table: string, ctx: AccessContext, ids: readonly string[] = []): string[] =>
  [...new Set(ids)].filter((id) => !exists(db, table, ctx, id));

export const nodeKey = (ref: NodeRef): string => `${ref.kind}:${ref.id}`;
