import type { AssessmentRecord, AssessmentResult } from '../contracts/index.js';
import { assessCryptography, type CryptoAssessment } from './crypto/engine.js';

/**
 * Rule integration point (owner: Saibal). Called once per record, in input order.
 * Receives the validated record exactly as sent: an omitted `evidence_assurance` is absent (unknown),
 * never defaulted. Must return a result with the same record_id and component_id; output is validated.
 */
export type RecordAssessor = (record: Readonly<AssessmentRecord>) => AssessmentResult | Promise<AssessmentResult>;

/** Contract bound on `reason` and `recommended_action` (AssessmentResultSchema). */
export const MAX_TEXT = 500;

/** A sentence and its inclusion rank: lower ranks are kept first when space runs out. */
export interface RankedSentence { readonly text: string; readonly rank: number }

/**
 * Builds text of at most `max` characters. Sentences are admitted by rank (then position) while they fit, and
 * printed in their original order, so essential sentences survive and the text still reads naturally. A
 * sentence is never cut, except the first admitted one when it alone exceeds the bound. Deterministic.
 */
export function fitSentences(parts: readonly (string | RankedSentence)[], max = MAX_TEXT): string {
  const items = parts
    .map((p, index) => ({ index, ...(typeof p === 'string' ? { text: p, rank: 0 } : p) }))
    .map((p) => ({ ...p, text: p.text.trim() }))
    .filter((p) => p.text !== '');
  const order = [...items].sort((x, y) => x.rank - y.rank || x.index - y.index);
  const chosen = new Map<number, string>();
  let length = 0;
  for (const item of order) {
    const added = item.text.length + (chosen.size > 0 ? 1 : 0);
    if (length + added <= max) {
      chosen.set(item.index, item.text);
      length += added;
    } else if (chosen.size === 0) {
      chosen.set(item.index, `${item.text.slice(0, max - 1)}…`);
      length = max;
    }
  }
  return [...chosen.entries()].sort(([x], [y]) => x - y).map(([, text]) => text).join(' ');
}

/** Maps the engine's full assessment onto the v1 wire contract without adding fields. */
export function toAssessmentResult(a: CryptoAssessment): AssessmentResult {
  const e = a.explanation;
  // Rank 0: what was identified, the verdict, and everything that limits it (conflicts, gaps, evidence).
  const reason = fitSentences([
    { text: e.identification, rank: 0 },
    { text: e.summary, rank: 0 },
    { text: e.rationale, rank: 1 },
    { text: e.caveat ?? '', rank: 2 },
    { text: a.conflicts.length > 0 ? `Conflicting information: ${a.conflicts.join('; ')}.` : '', rank: 0 },
    { text: a.missing.length > 0 ? `Missing: ${a.missing.join(', ')}.` : '', rank: 0 },
    {
      text: `Evidence assurance: ${a.evidence.assurance ?? 'not provided (unknown)'}; not proof of safety, deployment or a verified implementation.`,
      rank: 0,
    },
    ...e.parameters.map((text) => ({ text, rank: 3 })),
  ]);
  return {
    record_id: a.record_id,
    component_id: a.component_id,
    status: a.status,
    priority: a.priority,
    reason,
    recommended_action: fitSentences(e.investigate),
  };
}

/** Deterministic cryptographic assessment of one sanitized record (src/rules/crypto/engine.ts). */
export const assessRecord: RecordAssessor = (record) => toAssessmentResult(assessCryptography(record));
