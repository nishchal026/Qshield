import { Router } from 'express';
import { CONTRACT_VERSION } from '../contracts/index.js';

export function healthRouter(): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ status: 'ok', service: 'qshield-api', contract_version: CONTRACT_VERSION });
  });
  return router;
}
