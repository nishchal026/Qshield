import type { Request } from 'express';
import { z } from 'zod';
import { IdSchema, type AccessContext } from '../../contracts/index.js';
import { ApiError, toSafeIssues } from '../../middleware/errors.js';

/** Parses with a strict Zod schema or throws a safe 400 (submitted values are never echoed). */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new ApiError(400, 'validation_failed', 'Request failed validation.', toSafeIssues(r.error.issues));
  return r.data;
}

/** Client bodies must not carry identity/scope; it is taken from the authenticated AccessContext instead. */
export const withoutScope = <S extends z.ZodObject>(schema: S) => schema.omit({ tenant_id: true, org_id: true } as never);
export const scopeOf = (ctx: AccessContext) => ({ tenant_id: ctx.tenant_id, org_id: ctx.org_id });

const int = (min: number, max: number, def: number) => z.coerce.number().int().min(min).max(max).default(def);
/** Bounded offset pagination. */
export const PageShape = { limit: int(1, 100, 50), offset: int(0, 10_000, 0) };
export const PageQuerySchema = z.strictObject(PageShape);

export const idParam = (req: Request, name = 'id'): string => parse(IdSchema, req.params[name]);
