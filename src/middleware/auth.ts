import type { RequestHandler, Response } from 'express';
import type { AccessContext, Permission } from '../contracts/index.js';
import type { Authenticator } from '../auth/apiKeys.js';
import { can } from '../services/accessControl.js';
import { ApiError } from './errors.js';

/**
 * Requires `Authorization: Bearer <token>`. The AccessContext (tenant, org, principal, permissions) comes only from
 * the server-side key binding; client-supplied identity fields are never consulted. The token is never logged.
 */
export function authenticate(auth: Authenticator): RequestHandler {
  return (req, res, next) => {
    const header = req.get('authorization');
    const match = header ? /^Bearer ([^\s]+)$/.exec(header) : null;
    const ctx = match?.[1] ? auth.authenticate(match[1]) : undefined;
    if (!ctx) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="qshield"');
      return next(new ApiError(401, 'unauthenticated', 'Valid bearer credentials are required.'));
    }
    res.locals.access = ctx;
    next();
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (_req, res, next) => {
    if (!can(res.locals.access as AccessContext | undefined, permission)) {
      return next(new ApiError(403, 'forbidden', `Missing permission: ${permission}.`));
    }
    next();
  };
}

export const accessOf = (res: Response): AccessContext => {
  const ctx = res.locals.access as AccessContext | undefined;
  if (!ctx) throw new ApiError(401, 'unauthenticated', 'Valid bearer credentials are required.');
  return ctx;
};
