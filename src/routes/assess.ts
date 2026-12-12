import { Router } from 'express';
import { AssessmentRequestSchema } from '../contracts/index.js';
import { ApiError, toSafeIssues } from '../middleware/errors.js';
import type { RecordAssessor } from '../rules/assessRecord.js';
import { runAssessment } from '../services/assessmentService.js';

const CBOM_MARKERS = ['bomFormat', 'specVersion', 'components', 'cryptoProperties', 'metadata'];

function looksLikeRawCbom(body: unknown): boolean {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    && CBOM_MARKERS.some((k) => Object.hasOwn(body, k));
}

/** POST sanitized records -> one result per record, in input order. Stateless; nothing is persisted. */
export function assessRouter(assessor: RecordAssessor): Router {
  const router = Router();
  router.post('/', async (req, res) => {
    if (looksLikeRawCbom(req.body)) {
      throw new ApiError(400, 'raw_cbom_not_accepted',
        'Raw CBOM is not accepted. Send only approved sanitized records.');
    }
    const parsed = AssessmentRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'validation_failed', 'Request failed validation.', toSafeIssues(parsed.error.issues));
    }
    res.json(await runAssessment(parsed.data.records, assessor));
  });
  return router;
}
