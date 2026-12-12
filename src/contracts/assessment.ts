import { z } from 'zod';
import { EvidenceAssuranceSchema, IdSchema, TokenSchema } from './common.js';

/** Upper bound on records per request. Body size is bounded separately (BODY_LIMIT). */
export const MAX_RECORDS = 1000;

/**
 * One sanitized crypto finding. Strict allowlist: unknown fields are rejected.
 * Omitted optional fields stay absent (unknown); nothing is defaulted.
 */
export const AssessmentRecordSchema = z.strictObject({
  record_id: IdSchema,
  component_id: IdSchema,
  algorithm: TokenSchema,
  key_size_bits: z.int().positive().max(1_000_000).optional(),
  curve: TokenSchema.optional(),
  purpose: TokenSchema.optional(),
  evidence_assurance: EvidenceAssuranceSchema.optional(),
});

export const AssessmentRequestSchema = z
  .strictObject({ records: z.array(AssessmentRecordSchema).min(1).max(MAX_RECORDS) })
  .superRefine((req, ctx) => {
    const seen = new Set<string>();
    req.records.forEach((r, i) => {
      if (seen.has(r.record_id)) {
        ctx.addIssue({ code: 'custom', path: ['records', i, 'record_id'], message: 'duplicate record_id' });
      }
      seen.add(r.record_id);
    });
  });

export const AssessmentStatusSchema = z.enum(['not_assessed', 'assessed', 'insufficient_data']);
export const PrioritySchema = z.enum(['low', 'medium', 'high']).nullable();

export const AssessmentResultSchema = z.strictObject({
  record_id: IdSchema,
  component_id: IdSchema,
  status: AssessmentStatusSchema,
  priority: PrioritySchema,
  reason: z.string().min(1).max(500),
  recommended_action: z.string().min(1).max(500).nullable(),
});

export const AssessmentResponseSchema = z.strictObject({ results: z.array(AssessmentResultSchema) });

export type AssessmentRecord = z.infer<typeof AssessmentRecordSchema>;
export type AssessmentRequest = z.infer<typeof AssessmentRequestSchema>;
export type AssessmentResult = z.infer<typeof AssessmentResultSchema>;
export type AssessmentResponse = z.infer<typeof AssessmentResponseSchema>;
