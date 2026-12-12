import {
  AssessmentResultSchema,
  type AssessmentRecord, type AssessmentResponse, type AssessmentResult,
} from '../contracts/index.js';
import type { RecordAssessor } from '../rules/assessRecord.js';

export class RuleOutputError extends Error {
  constructor(readonly index: number) {
    super('assessment rule failed or returned an invalid result');
    this.name = 'RuleOutputError';
  }
}

/** Runs the assessor once per record in order; validates each result and enforces identity. In-memory only. */
export async function runAssessment(
  records: readonly AssessmentRecord[],
  assessor: RecordAssessor,
): Promise<AssessmentResponse> {
  const results: AssessmentResult[] = [];
  for (const [index, record] of records.entries()) {
    let output: unknown;
    try {
      output = await assessor(Object.freeze({ ...record }));
    } catch {
      throw new RuleOutputError(index);
    }
    const parsed = AssessmentResultSchema.safeParse(output);
    if (!parsed.success || parsed.data.record_id !== record.record_id || parsed.data.component_id !== record.component_id) {
      throw new RuleOutputError(index);
    }
    results.push(parsed.data);
  }
  return { results };
}
