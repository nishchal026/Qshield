import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  EvidenceRequestApproveSchema, EvidenceRequestDeclineSchema, IdSchema, InvitationResponseSchema, TrustEvidenceRequestCreateSchema,
  TrustInvitationCreateSchema,
} from '../../contracts/index.js';
import { accessOf, requirePermission } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import type { TrustNetworkService } from '../../services/trust/trustNetwork.js';
import { idParam, parse } from './validate.js';

const noQuery = (req: Request) => {
  if (Object.keys(req.query).length) throw new ApiError(400, 'validation_failed', 'Request failed validation.', [{ path: '(query)', reason: 'no query parameters are accepted' }]);
};
const HistoryQuery = z.strictObject({ entity: z.enum(['invitation', 'evidence_request', 'grant', 'consent']), id: IdSchema });

/**
 * Supplier trust network. Enterprise side: supplier:invite (invitations, requests) and evidence:read (retrieving
 * granted evidence). Supplier side: supplier:respond (answer invitations, review requests) and evidence:share
 * (approve, decline and revoke grants). Identities and scope always come from the authenticated key.
 */
export function trustRouter(trust: TrustNetworkService): Router {
  const router = Router();
  const invite = requirePermission('supplier:invite');
  const respond = requirePermission('supplier:respond');
  const share = requirePermission('evidence:share');

  // Enterprise: invitations
  router.post('/trust/invitations', invite, (req, res) => {
    const out = trust.createInvitation(accessOf(res), parse(TrustInvitationCreateSchema, req.body));
    res.status(201).json({ data: out.invitation, invitation_code: out.code,
      notice: 'The invitation code is shown once and only its SHA-256 is stored. Pass it to the supplier through a trusted channel.' });
  });
  router.get('/trust/invitations', invite, (req, res) => { noQuery(req); res.json({ data: trust.listInvitations(accessOf(res)) }); });
  router.post('/trust/invitations/:id/revoke', invite, async (req, res) => { res.json({ data: await trust.revokeInvitation(accessOf(res), idParam(req)) }); });

  // Supplier: answer by code; list relationships
  router.post('/trust/invitations/accept', respond, async (req, res) => { res.json({ data: await trust.respond(accessOf(res), parse(InvitationResponseSchema, req.body).code, 'accepted') }); });
  router.post('/trust/invitations/decline', respond, async (req, res) => { res.json({ data: await trust.respond(accessOf(res), parse(InvitationResponseSchema, req.body).code, 'declined') }); });
  router.get('/trust/relationships', respond, (req, res) => { noQuery(req); res.json({ data: trust.listRelationships(accessOf(res)) }); });

  // Enterprise: evidence requests and received grants
  router.post('/trust/evidence-requests', invite, async (req, res) => { res.status(201).json({ data: await trust.createRequest(accessOf(res), parse(TrustEvidenceRequestCreateSchema, req.body)) }); });
  router.get('/trust/evidence-requests', invite, (req, res) => { noQuery(req); res.json({ data: trust.listRequests(accessOf(res)) }); });
  router.get('/trust/grants/received', requirePermission('evidence:read'), (req, res) => { noQuery(req); res.json({ data: trust.listReceivedGrants(accessOf(res)) }); });
  router.get('/trust/grants/:id/evidence', requirePermission('evidence:read'), (req, res) => { noQuery(req); res.json({ data: trust.retrieve(accessOf(res), idParam(req)) }); });

  // Supplier: review requests, grants
  router.get('/trust/inbox/evidence-requests', respond, (req, res) => { noQuery(req); res.json({ data: trust.listInbox(accessOf(res)) }); });
  router.post('/trust/inbox/evidence-requests/:id/preview', respond, share, (req, res) => { res.json({ data: trust.preview(accessOf(res), idParam(req), parse(EvidenceRequestApproveSchema, req.body)) }); });
  router.post('/trust/inbox/evidence-requests/:id/approve', respond, share, async (req, res) => { res.status(201).json(await trust.approve(accessOf(res), idParam(req), parse(EvidenceRequestApproveSchema, req.body))); });
  router.post('/trust/inbox/evidence-requests/:id/decline', respond, async (req, res) => { res.json({ data: await trust.decline(accessOf(res), idParam(req), parse(EvidenceRequestDeclineSchema, req.body).reason) }); });
  router.get('/trust/grants/issued', share, (req, res) => { noQuery(req); res.json({ data: trust.listIssuedGrants(accessOf(res)) }); });
  router.post('/trust/grants/:id/revoke', share, async (req, res) => { res.json(await trust.revokeGrant(accessOf(res), idParam(req))); });

  // Either side: status history of an object the caller owns or is the counterpart of.
  router.get('/trust/history', (req, res, next) => {
    const ctx = accessOf(res);
    if (!['supplier:invite', 'supplier:respond', 'evidence:share'].some((p) => ctx.permissions.includes(p as never))) {
      return next(new ApiError(403, 'forbidden', 'Missing permission: supplier:invite, supplier:respond or evidence:share.'));
    }
    const q = parse(HistoryQuery, req.query);
    res.json({ data: trust.historyOf(ctx, q.entity, q.id) });
  });
  return router;
}
