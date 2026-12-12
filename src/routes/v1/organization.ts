import { Router } from 'express';
import { OrganizationUpdateSchema } from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { SqliteOrganizationRepository } from '../../repositories/sqliteOrganizationRepository.js';
import type { OrganizationSnapshotService } from '../../services/organizationSnapshot.js';
import { parse } from './validate.js';

/**
 * The caller's own organization, resolved only from the authenticated AccessContext. There is no :id parameter, no
 * list and no create endpoint, so another organization can never be addressed or enumerated.
 * Reading needs graph:read (the organization is a graph node); changing the profile or migration constraints needs
 * org:admin.
 */
export function organizationRouter(organizations: SqliteOrganizationRepository, snapshots: OrganizationSnapshotService): Router {
  const router = Router();

  router.get('/organization', requirePermission('graph:read'), (_req, res) => {
    const view = organizations.get(accessOf(res));
    if (!view) throw new ApiError(404, 'organization_not_provisioned', 'The organization profile has not been set up yet.');
    res.json(view);
  });

  router.patch('/organization', requirePermission('org:admin'), (req, res) => {
    res.json(organizations.update(accessOf(res), parse(OrganizationUpdateSchema, req.body)));
  });

  router.get('/organization/snapshot', requirePermission('graph:read'), (req, res) => {
    if (Object.keys(req.query).length) throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: '(query)', reason: 'no query parameters are accepted' }]);
    res.json({ data: snapshots.snapshot(accessOf(res)) });
  });

  return router;
}
