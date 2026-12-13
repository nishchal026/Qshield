import { Router } from 'express';
import { z } from 'zod';
import {
  IdSchema, PassportIssueRequestSchema, PassportRevokeRequestSchema, PassportVerifyRequestSchema,
} from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { supportedAlgorithms } from '../../services/passport/keys.js';
import type { PassportService } from '../../services/passport/passportService.js';
import { PageShape, idParam, parse } from './validate.js';

const ListQuery = z.strictObject({ ...PageShape, supplier_id: IdSchema.optional() });

/**
 * Quantum Readiness Passports. Issuance reads the caller's assessed data (passport:issue + graph:read + evidence:read);
 * reading, listing, exporting and verifying need passport:verify; revocation needs passport:revoke. Private keys never
 * leave the server; the trust store endpoint returns public keys only.
 */
export function passportRouter(passports: PassportService): Router {
  const router = Router();
  const verify = requirePermission('passport:verify');

  router.post('/passports', requirePermission('passport:issue'), requirePermission('graph:read'), requirePermission('evidence:read'), (req, res) => {
    res.status(201).json(passports.issue(accessOf(res), parse(PassportIssueRequestSchema, req.body)));
  });
  router.get('/passports', verify, (req, res) => {
    const q = parse(ListQuery, req.query);
    res.json(passports.list(accessOf(res), q, q.supplier_id));
  });
  router.get('/passports/trust-store', verify, (_req, res) => {
    const key = passports.keyring.signing;
    res.json({ data: {
      mode: 'real',
      signing: { available: !!key, issuer_id: key?.issuer_id ?? null, key_id: key?.key_id ?? null, alg: key?.alg ?? null },
      supported_algorithms: supportedAlgorithms(),
      trusted_keys: passports.keyring.trusted,
      statement: 'Only keys listed here are trusted for verification. Public keys only; private signing keys never leave the server.',
    } });
  });
  router.post('/passports/verify', verify, (req, res) => {
    res.json({ data: passports.verify(accessOf(res), parse(PassportVerifyRequestSchema, req.body).passport) });
  });
  router.get('/passports/:id', verify, (req, res) => {
    const p = passports.get(accessOf(res), idParam(req));
    if (!p) throw new ApiError(404, 'not_found', 'Passport not found.');
    res.json(p);
  });
  router.post('/passports/:id/revoke', requirePermission('passport:revoke'), async (req, res) => {
    res.json(await passports.revoke(accessOf(res), idParam(req), parse(PassportRevokeRequestSchema, req.body).reason));
  });
  return router;
}
