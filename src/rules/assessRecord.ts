import type { AssessmentRecord, AssessmentResult } from '../contracts/index.js';

/**
 * Rule integration point (owner: Saibal). Called once per record, in input order.
 * Receives the validated record exactly as sent: an omitted `evidence_assurance` is absent (unknown),
 * never defaulted. Must return a result with the same record_id and component_id; output is validated.
 */
export type RecordAssessor = (record: Readonly<AssessmentRecord>) => AssessmentResult | Promise<AssessmentResult>;

export const PENDING_REASON = 'Assessment rules are pending.';

/** Phase 1 placeholder: no risk scoring until rules are delivered. */
export const assessRecord: RecordAssessor = (record) => ({
  record_id: record.record_id,
  component_id: record.component_id,
  status: 'not_assessed',
  priority: null,
  reason: PENDING_REASON,
  recommended_action: null,
});
