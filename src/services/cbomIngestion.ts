import { randomUUID } from 'node:crypto';
import {
  AssessmentRecordSchema, CbomIngestionSchema,
  type AccessContext, type AssessmentRecord, type CbomAlgorithmComponent, type CbomIngestion, type CbomIngestionRequest,
  type CbomIngestionResult, type CbomWarningCode,
} from '../contracts/index.js';
import { transaction, type Db } from '../db/database.js';
import { ApiError } from '../middleware/errors.js';
import { countRows, nowIso, paged, scope, type Page, type Paged } from '../repositories/common.js';
import type { SqliteEvidenceLifecycle } from '../repositories/sqliteEvidenceLifecycle.js';
import type { SqliteGraphRepository } from '../repositories/sqliteGraphRepository.js';
import { toAssessmentResult } from '../rules/assessRecord.js';
import { identifyAlgorithm, normalizeToken } from '../rules/crypto/catalog.js';
import { ASSESSMENT_RULESET, assessCryptography } from '../rules/crypto/engine.js';

/**
 * Sanitized CBOM ingestion: normalises client-extracted CycloneDX components into assessment records, runs the
 * existing engine on each (no classification logic lives here), and stores the results with provenance.
 */

type Warning = CbomIngestion['warnings'][number];
type Primitive = NonNullable<CbomAlgorithmComponent['primitive']>;

/** A supplier CBOM is a declaration by a party: it does not establish deployment, observation or verification. */
export const CBOM_EVIDENCE_ASSURANCE = 'declared' as const;

export const INTEGRITY_STATEMENT = 'SHA-256 of the uploaded file bytes, computed in the customer\'s browser; the raw '
  + 'CBOM never reached Qshield, so the server records the digest and cannot re-verify it. The digest identifies the '
  + 'artifact; it does not verify the truth of the supplier\'s declarations.';

export const WARNING_MESSAGES: Readonly<Record<CbomWarningCode, string>> = {
  name_normalized: 'The algorithm name contained spaces or "/" and was normalised to a token before assessment.',
  primitive_invalid: 'algorithmProperties.primitive is not a CycloneDX 1.6 value and was not used.',
  parameter_set_invalid: 'parameterSetIdentifier is not a safe token and was not used.',
  curve_invalid: 'curve is not a safe token and was not used.',
  mode_invalid: 'algorithmProperties.mode is not a CycloneDX 1.6 value and was not used.',
  crypto_functions_invalid: 'One or more cryptoFunctions values are not CycloneDX 1.6 values and were dropped.',
  quantum_level_invalid: 'nistQuantumSecurityLevel is not an integer from 0 to 6 and was not used.',
  classical_level_invalid: 'classicalSecurityLevel is not a non-negative integer and was not used.',
  oid_invalid: 'oid is not a dotted OID and was not used.',
  serial_number_invalid: 'serialNumber is not a urn:uuid and was not recorded.',
  bom_version_invalid: 'version is not a positive integer and was not recorded.',
  primitive_not_mapped: 'The declared primitive does not map to an assessment purpose, so purpose was left unknown.',
  parameter_set_not_used: 'parameterSetIdentifier could not be interpreted for this algorithm, or differs from curve, '
    + 'and was not passed to the engine; review the declaration.',
  ecb_mode_declared: 'ECB mode is declared but is not part of the algorithm name, so the engine did not assess it; '
    + 'ECB leaks plaintext patterns.',
  declared_quantum_level_conflicts: 'The supplier-declared nistQuantumSecurityLevel contradicts the engine '
    + 'classification; the declared level was not used.',
};

const warning = (code: CbomWarningCode, origin: Warning['origin'], source_path?: string): Warning =>
  ({ code, origin, ...(source_path === undefined ? {} : { source_path }), message: WARNING_MESSAGES[code] });

/** CycloneDX primitive -> engine purpose token. Unmapped primitives leave purpose unknown. */
const PRIMITIVE_PURPOSE: Partial<Record<Primitive, string>> = {
  signature: 'digital_signature', kem: 'key_encapsulation', 'key-agree': 'key_agreement', pke: 'encryption',
  'block-cipher': 'encryption', 'stream-cipher': 'encryption', ae: 'encryption', hash: 'hashing', xof: 'hashing',
  mac: 'mac',
};

const EC_FAMILIES = new Set(['ECDH', 'ECDSA', 'EdDSA', 'ECC']);

/**
 * Maps one declared component to the engine's input. Never invents values: absent fields stay absent, and a
 * field that cannot be interpreted is reported as a warning rather than guessed.
 * - name -> algorithm; curve -> curve; primitive -> purpose; evidence_assurance = declared.
 * - parameterSetIdentifier: the parameter set for PQC families (via curve), a key size when numeric
 *   (RSA/DH/AES/EC/hash/HMAC sizes), a curve for EC families when no curve is declared; otherwise unused.
 */
export function normaliseComponent(c: CbomAlgorithmComponent, id: string): { record: AssessmentRecord; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const known = identifyAlgorithm(c.name);
  const pqc = known !== undefined && ['pqc_standard', 'pqc_non_final', 'pqc_stateful_hash'].includes(known.category);
  let curve = c.curve;
  let keySize: number | undefined;
  if (c.parameter_set !== undefined) {
    const numeric = /^\d{1,7}$/.test(c.parameter_set) ? Number(c.parameter_set) : undefined;
    if (pqc) {
      if (curve === undefined) curve = c.parameter_set;
      else if (normalizeToken(curve) !== normalizeToken(c.parameter_set)) {
        warnings.push(warning('parameter_set_not_used', 'server_normalisation', c.source_path));
      }
    } else if (numeric !== undefined && numeric >= 1 && numeric <= 1_000_000) {
      keySize = numeric;
    } else if (curve === undefined && known !== undefined && EC_FAMILIES.has(known.family)) {
      curve = c.parameter_set;
    } else {
      warnings.push(warning('parameter_set_not_used', 'server_normalisation', c.source_path));
    }
  }
  const purpose = c.primitive === undefined ? undefined : PRIMITIVE_PURPOSE[c.primitive];
  if (c.primitive !== undefined && purpose === undefined) {
    warnings.push(warning('primitive_not_mapped', 'server_normalisation', c.source_path));
  }
  if (c.mode === 'ecb' && !/ECB/i.test(c.name)) warnings.push(warning('ecb_mode_declared', 'server_normalisation', c.source_path));
  const record = AssessmentRecordSchema.parse({
    record_id: id,
    component_id: id,
    algorithm: c.name,
    ...(keySize === undefined ? {} : { key_size_bits: keySize }),
    ...(curve === undefined ? {} : { curve }),
    ...(purpose === undefined ? {} : { purpose }),
    evidence_assurance: CBOM_EVIDENCE_ASSURANCE,
  });
  return { record, warnings };
}

function assessComponent(c: CbomAlgorithmComponent, assetId: string): { result: CbomIngestionResult; warnings: Warning[] } {
  const { record, warnings } = normaliseComponent(c, assetId);
  const assessment = assessCryptography(record);
  const level = c.nist_quantum_security_level;
  if (level !== undefined && ((level > 0 && assessment.classification === 'vulnerable')
    || (level === 0 && assessment.security_basis === 'standardised_pqc'))) {
    warnings.push(warning('declared_quantum_level_conflicts', 'server_normalisation', c.source_path));
  }
  const { source_path, bom_ref_sha256, ...declared } = c;
  return {
    warnings,
    result: {
      source_path,
      ...(bom_ref_sha256 === undefined ? {} : { bom_ref_sha256 }),
      asset_id: assetId,
      declared,
      assessment_input: record,
      result: toAssessmentResult(assessment),
      detail: {
        classification: assessment.classification,
        security_basis: assessment.security_basis,
        standard: assessment.algorithm.standard,
        standard_status: assessment.algorithm.standard_status,
        classical_weakness: assessment.classical_weakness,
        identification_confidence: assessment.identification_confidence,
        missing: [...assessment.missing],
        conflicts: [...assessment.conflicts],
        explanation: [assessment.explanation.identification, assessment.explanation.classification,
          ...assessment.explanation.parameters, assessment.evidence.statement].join(' ').slice(0, 2000),
      },
    },
  };
}

export type CbomIngestionSummaryView = Omit<CbomIngestion, 'results' | 'unparsed' | 'warnings'> & { warning_count: number };

export const summaryView = ({ results: _r, unparsed: _u, warnings, ...rest }: CbomIngestion): CbomIngestionSummaryView =>
  ({ ...rest, warning_count: warnings.length });

export interface SupplierCryptoInventory {
  supplier_id: string;
  /** Ingestion the inventory comes from; null when the supplier has none. */
  ingestion: CbomIngestionSummaryView | null;
  results: CbomIngestionResult[];
  unparsed: CbomIngestion['unparsed'];
  statement: string;
}

export const INVENTORY_STATEMENT = 'Supplier-declared cryptographic inventory from one CBOM ingestion. A CBOM is a '
  + 'declaration: it does not establish deployment, observed use or a verified implementation, and an incomplete '
  + 'inventory is not evidence of safety.';

/** Stored engine result for one CBOM-created asset (Phase 02, intelligence input). */
export interface StoredAssetAssessment {
  ingestion_id: string;
  ruleset_version: string;
  status: 'assessed' | 'insufficient_data' | 'not_assessed';
  priority: 'low' | 'medium' | 'high' | null;
  classification: 'vulnerable' | 'transitional' | 'post_quantum' | null;
  security_basis: string;
  explanation: string;
}

export class CbomIngestionService {
  constructor(
    private readonly db: Db,
    private readonly graph: SqliteGraphRepository,
    private readonly evidence: SqliteEvidenceLifecycle,
  ) {}

  private requireSupplier(ctx: AccessContext, supplierId: string): void {
    // Cross-tenant suppliers are indistinguishable from missing ones.
    if (!this.graph.getNode(ctx, { kind: 'supplier', id: supplierId })) throw new ApiError(404, 'not_found', 'Supplier not found.');
  }

  async ingest(ctx: AccessContext, supplierId: string, req: CbomIngestionRequest): Promise<CbomIngestion> {
    this.requireSupplier(ctx, supplierId);
    const existing = this.db.prepare(`SELECT id FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ? AND supplier_id = ?
      AND sha256 = ? AND ruleset_version = ?`).get(...scope(ctx), supplierId, req.artifact.sha256, ASSESSMENT_RULESET.version) as { id: string } | undefined;
    if (existing) {
      throw new ApiError(409, 'duplicate_artifact', 'This artifact has already been ingested for this supplier under the current ruleset.',
        [{ path: 'artifact.sha256', reason: `already ingested as ${existing.id}` }]);
    }

    const id = `cbom-${randomUUID()}`;
    const evidenceId = `ev-${id}`;
    const receivedAt = nowIso();
    const warnings: Warning[] = req.warnings.map((w) => warning(w.code, 'client_parser', w.source_path));
    const results = req.components.map((c, i) => {
      const out = assessComponent(c, `${id}.c${i}`);
      warnings.push(...out.warnings);
      return out.result;
    });
    const count = (status: string) => results.filter((r) => r.result.status === status).length;
    const doc = CbomIngestionSchema.parse({
      id, ...{ tenant_id: ctx.tenant_id, org_id: ctx.org_id }, supplier_id: supplierId,
      received_at: receivedAt, received_by: ctx.principal_id,
      artifact: req.artifact,
      integrity: { digest_source: 'client_computed', statement: INTEGRITY_STATEMENT },
      evidence_id: evidenceId,
      evidence_assurance: CBOM_EVIDENCE_ASSURANCE,
      ruleset: { ...ASSESSMENT_RULESET },
      summary: {
        components_in_document: req.artifact.component_count,
        cryptographic_entries: req.components.length + req.unparsed.length,
        extracted: req.components.length,
        assessed: count('assessed'),
        insufficient_data: count('insufficient_data'),
        not_assessed: count('not_assessed'),
        unparsed: req.unparsed.length,
      },
      results,
      unparsed: req.unparsed,
      warnings,
    });

    const affected = transaction(this.db, () => {
      const submitted = this.evidence.submitSync(ctx, {
        id: evidenceId, tenant_id: ctx.tenant_id, org_id: ctx.org_id,
        subject: { kind: 'supplier', id: supplierId },
        kind: 'sanitized_cbom', state: 'claimed',
        source: { type: 'supplier', ref: id },
        collected_at: receivedAt,
        confidence: { level: 'unknown' },
        verification: { status: 'unverified' },
        content_sha256: req.artifact.sha256,
      });
      for (const r of results) {
        const input = r.assessment_input;
        this.graph.createCryptoAsset(ctx, {
          id: r.asset_id, tenant_id: ctx.tenant_id, org_id: ctx.org_id,
          owner: { kind: 'supplier', id: supplierId },
          component_id: input.component_id,
          algorithm: input.algorithm,
          ...(input.key_size_bits === undefined ? {} : { key_size_bits: input.key_size_bits }),
          ...(input.curve === undefined ? {} : { curve: input.curve }),
          ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
          evidence_assurance: CBOM_EVIDENCE_ASSURANCE,
          evidence_state: 'claimed',
          evidence_ids: [evidenceId],
        });
      }
      this.db.prepare(`INSERT INTO cbom_ingestions (tenant_id, org_id, id, supplier_id, sha256, ruleset_version, received_at, doc)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(...scope(ctx), id, supplierId, req.artifact.sha256, ASSESSMENT_RULESET.version, receivedAt, JSON.stringify(doc));
      return submitted;
    });
    await this.evidence.publishSubmitted(ctx, affected);
    return doc;
  }

  get(ctx: AccessContext, id: string): CbomIngestion | undefined {
    const row = this.db.prepare('SELECT doc FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .get(...scope(ctx), id) as { doc: string } | undefined;
    return row ? (JSON.parse(row.doc) as CbomIngestion) : undefined;
  }

  /** Newest first; historical ingestions are never replaced. */
  listForSupplier(ctx: AccessContext, supplierId: string, page: Page): Paged<CbomIngestionSummaryView> {
    this.requireSupplier(ctx, supplierId);
    const rows = this.db.prepare(`SELECT doc FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ? AND supplier_id = ?
      ORDER BY received_at DESC, id DESC LIMIT ? OFFSET ?`).all(...scope(ctx), supplierId, page.limit + 1, page.offset) as { doc: string }[];
    return paged(rows.map((r) => summaryView(JSON.parse(r.doc) as CbomIngestion)), page);
  }

  /** All suppliers' ingestions in scope, newest first (one query; used by the organization snapshot). */
  listAll(ctx: AccessContext, page: Page): Paged<CbomIngestionSummaryView> {
    const rows = this.db.prepare(`SELECT doc FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ?
      ORDER BY received_at DESC, id DESC LIMIT ? OFFSET ?`).all(...scope(ctx), page.limit + 1, page.offset) as { doc: string }[];
    return paged(rows.map((r) => summaryView(JSON.parse(r.doc) as CbomIngestion)), page);
  }

  count(ctx: AccessContext): number {
    return countRows(this.db, 'cbom_ingestions', ctx);
  }

  /**
   * Phase 02: the stored assessment of every asset created by an ingestion, keyed by asset id, for the intelligence
   * engine. Returns only the engine's stored result and provenance (no declared fields, source paths or warnings).
   * Bounded to the newest `limit` ingestions.
   */
  assetAssessments(ctx: AccessContext, limit = 500): Map<string, StoredAssetAssessment> {
    const rows = this.db.prepare(`SELECT doc FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ?
      ORDER BY received_at DESC, id DESC LIMIT ?`).all(...scope(ctx), limit) as { doc: string }[];
    const out = new Map<string, StoredAssetAssessment>();
    for (const row of rows) {
      const doc = JSON.parse(row.doc) as CbomIngestion;
      for (const r of doc.results) {
        if (out.has(r.asset_id)) continue;
        out.set(r.asset_id, {
          ingestion_id: doc.id, ruleset_version: doc.ruleset.version, status: r.result.status,
          priority: r.result.priority, classification: r.detail.classification, security_basis: r.detail.security_basis,
          explanation: r.detail.explanation.slice(0, 400),
        });
      }
    }
    return out;
  }

  /** Inventory from the given ingestion, or from the most recent one. */
  inventory(ctx: AccessContext, supplierId: string, ingestionId?: string): SupplierCryptoInventory {
    this.requireSupplier(ctx, supplierId);
    let doc: CbomIngestion | undefined;
    if (ingestionId !== undefined) {
      doc = this.get(ctx, ingestionId);
      if (!doc || doc.supplier_id !== supplierId) throw new ApiError(404, 'not_found', 'Ingestion not found for this supplier.');
    } else {
      const row = this.db.prepare(`SELECT doc FROM cbom_ingestions WHERE tenant_id = ? AND org_id = ? AND supplier_id = ?
        ORDER BY received_at DESC, id DESC LIMIT 1`).get(...scope(ctx), supplierId) as { doc: string } | undefined;
      doc = row ? (JSON.parse(row.doc) as CbomIngestion) : undefined;
    }
    return {
      supplier_id: supplierId,
      ingestion: doc ? summaryView(doc) : null,
      results: doc?.results ?? [],
      unparsed: doc?.unparsed ?? [],
      statement: INVENTORY_STATEMENT,
    };
  }
}
