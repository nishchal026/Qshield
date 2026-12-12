import type { AccessContext, NodeRef, Permission } from '../contracts/index.js';
import type { AccessControl } from './boundaries.js';

/**
 * Explicit-permission authorization: nothing is implied by role names, and absence means deny.
 * Tenant/org isolation is enforced separately in every repository query using the same AccessContext.
 */
export class PermissionAccessControl implements AccessControl {
  async authorize(ctx: AccessContext, permission: Permission, _resource: NodeRef): Promise<boolean> {
    return can(ctx, permission);
  }
}

export const can = (ctx: AccessContext | undefined, permission: Permission): boolean =>
  !!ctx && ctx.permissions.includes(permission);
