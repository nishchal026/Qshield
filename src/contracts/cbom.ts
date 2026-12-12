import { z } from 'zod';
import { AssessmentRecordSchema, AssessmentResultSchema } from './assessment.js';
import { ConfidenceSchema, EvidenceAssuranceSchema, IdSchema, TimestampSchema, TokenSchema } from './common.js';

/*
 * Sanitized CycloneDX CBOM ingestion (contract v1.1, additive).
 *
 * Privacy model: the raw CBOM never leaves the customer's browser. The client parses it locally, computes the
 * SHA-256 of the exact file bytes, and sends only this sanitized inventory: algorithm tokens and enumerated
 * CycloneDX fields, source locations (paths, plus a hash of each bom-ref instead of the ref itself), counts and
 * parser warnings. Free text, names of non-cryptographic components, certificates, protocol details and any key
 * material are never sent.
 */

/** CycloneDX specification versions this ingestion supports. */
export const CBOM_SPEC_VERSIONS = ['1.6'] as const;
/** Upper bounds for one ingestion (sanitized payload; the raw file limit is enforced client-side). */
export const CBOM_LIMITS = { components: 500, unparsed: 1000, warnings: 2000, raw_bytes: 5 * 1024 * 1024 } as const;

export const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/);
/**
 * Location of an entry in the source document: `components.<i>` with nested `.components.<j>`. Components are
 * extracted to nesting depth 8; entries one level deeper are reported as `depth_limit`.
 */
export const CbomSourcePathSchema = z.string().regex(/^components\.\d{1,5}(\.components\.\d{1,5}){0,8}$/);
/** Basename only; letters, digits, `.`, `_`, `-`; no leading dot. */
export const SafeFileNameSchema = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/);
const SerialNumberSchema = z.string().regex(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/* CycloneDX 1.6 cryptoProperties enumerations (bom-1.6.schema.json). */
export const CbomPrimitiveSchema = z.enum(['drbg', 'mac', 'block-cipher', 'stream-cipher', 'signature', 'hash', 'pke',
  'xof', 'kdf', 'key-agree', 'kem', 'ae', 'combiner', 'other', 'unknown']);
export const CbomModeSchema = z.enum(['cbc', 'ecb', 'ccm', 'gcm', 'cfb', 'ofb', 'ctr', 'other', 'unknown']);
export const CbomCryptoFunctionSchema = z.enum(['generate', 'keygen', 'encrypt', 'decrypt', 'digest', 'tag', 'keyderive',
  'sign', 'verify', 'encapsulate', 'decapsulate', 'other', 'unknown']);
export const CbomAssetTypeSchema = z.enum(['algorithm', 'certificate', 'protocol', 'related-crypto-material']);

/** One `cryptographic-asset` component with `assetType: algorithm`, as declared (sanitized, not interpreted). */
export const CbomAlgorithmComponentSchema = z.strictObject({
  source_path: CbomSourcePathSchema,
  /** SHA-256 of the component's bom-ref; the ref itself stays with the customer. */
  bom_ref_sha256: Sha256HexSchema.optional(),
  /** component.name, the declared algorithm identifier (whitespace and `/` replaced by `-`, see name_normalized). */
  name: TokenSchema,
  name_normalized: z.boolean().optional(),
  primitive: CbomPrimitiveSchema.optional(),
  parameter_set: TokenSchema.optional(),
  curve: TokenSchema.optional(),
  mode: CbomModeSchema.optional(),
  crypto_functions: z.array(CbomCryptoFunctionSchema).max(13).optional(),
  oid: z.string().regex(/^[0-2](\.\d{1,20}){1,30}$/).optional(),
  nist_quantum_security_level: z.int().min(0).max(6).optional(),
  classical_security_level: z.int().min(0).max(100_000).optional(),
});

/** Why a cryptographic-asset entry was not extracted. Every such entry is reported, never silently dropped. */
export const CbomUnparsedReasonSchema = z.enum([
  'missing_crypto_properties', 'missing_asset_type', 'unsupported_asset_type', 'key_material_not_read',
  'invalid_algorithm_name', 'invalid_algorithm_properties', 'depth_limit',
]);
export const CbomUnparsedEntrySchema = z.strictObject({
  source_path: CbomSourcePathSchema,
  asset_type: CbomAssetTypeSchema.optional(),
  reason: CbomUnparsedReasonSchema,
});

export const CbomWarningCodeSchema = z.enum([
  // client parser
  'name_normalized', 'primitive_invalid', 'parameter_set_invalid', 'curve_invalid', 'mode_invalid',
  'crypto_functions_invalid', 'quantum_level_invalid', 'classical_level_invalid', 'oid_invalid', 'serial_number_invalid',
  'bom_version_invalid',
  // server normalisation
  'primitive_not_mapped', 'parameter_set_not_used', 'ecb_mode_declared', 'declared_quantum_level_conflicts',
]);
export const CbomParserWarningSchema = z.strictObject({
  code: CbomWarningCodeSchema,
  source_path: CbomSourcePathSchema.optional(),
});

/** Request body of POST /api/v1/suppliers/:id/cbom-ingestions. */
export const CbomIngestionRequestSchema = z.strictObject({
  artifact: z.strictObject({
    /** SHA-256 of the exact uploaded bytes, computed by the client (the server never receives the bytes). */
    sha256: Sha256HexSchema,
    byte_size: z.int().min(1).max(CBOM_LIMITS.raw_bytes),
    spec_version: z.enum(CBOM_SPEC_VERSIONS),
    serial_number: SerialNumberSchema.optional(),
    bom_version: z.int().min(1).optional(),
    file_name: SafeFileNameSchema.optional(),
    /** All components in the document, cryptographic or not, including nested ones. */
    component_count: z.int().min(0).max(100_000),
  }),
  components: z.array(CbomAlgorithmComponentSchema).max(CBOM_LIMITS.components),
  unparsed: z.array(CbomUnparsedEntrySchema).max(CBOM_LIMITS.unparsed),
  warnings: z.array(CbomParserWarningSchema).max(CBOM_LIMITS.warnings),
}).superRefine((req, ctx) => {
  const seen = new Set<string>();
  [...req.components, ...req.unparsed].forEach((entry, i) => {
    if (seen.has(entry.source_path)) {
      ctx.addIssue({ code: 'custom', path: [i < req.components.length ? 'components' : 'unparsed'], message: 'duplicate source_path' });
    }
    seen.add(entry.source_path);
  });
  if (req.components.length + req.unparsed.length > req.artifact.component_count) {
    ctx.addIssue({ code: 'custom', path: ['artifact', 'component_count'], message: 'smaller than the reported entries' });
  }
});

const CbomWarningSchema = z.strictObject({
  code: CbomWarningCodeSchema,
  origin: z.enum(['client_parser', 'server_normalisation']),
  source_path: CbomSourcePathSchema.optional(),
  message: z.string().min(1).max(300),
});

/** Engine detail kept with each result (subset of the engine's CryptoAssessment). */
const AssessmentDetailSchema = z.strictObject({
  classification: z.enum(['vulnerable', 'transitional', 'post_quantum']).nullable(),
  security_basis: z.enum(['standardised_pqc', 'non_final_pqc', 'classical_symmetric', 'classical_hash',
    'quantum_vulnerable_public_key', 'classically_weak', 'composite', 'unknown']),
  standard: z.string().max(120).nullable(),
  standard_status: z.enum(['final', 'draft', 'selected', 'historical_candidate']).nullable(),
  classical_weakness: z.string().max(300).nullable(),
  identification_confidence: ConfidenceSchema.shape.level,
  missing: z.array(z.string().max(200)).max(50),
  conflicts: z.array(z.string().max(300)).max(50),
  explanation: z.string().max(2000),
});

export const CbomIngestionResultSchema = z.strictObject({
  source_path: CbomSourcePathSchema,
  bom_ref_sha256: Sha256HexSchema.optional(),
  /** Supplier-owned CryptographicAsset created for this component. */
  asset_id: IdSchema,
  declared: CbomAlgorithmComponentSchema.omit({ source_path: true, bom_ref_sha256: true }),
  /** Exactly what was passed to the assessment engine. */
  assessment_input: AssessmentRecordSchema,
  /** Exactly what POST /api/v1/assess would return for assessment_input. */
  result: AssessmentResultSchema,
  detail: AssessmentDetailSchema,
});

export const CbomIngestionSummarySchema = z.strictObject({
  /** Counts for this document only; not metrics about the supplier's estate. */
  components_in_document: z.int().min(0),
  cryptographic_entries: z.int().min(0),
  extracted: z.int().min(0),
  assessed: z.int().min(0),
  insufficient_data: z.int().min(0),
  not_assessed: z.int().min(0),
  unparsed: z.int().min(0),
});

/** Stored, append-only record of one ingestion (response of the ingestion endpoints). */
export const CbomIngestionSchema = z.strictObject({
  id: IdSchema,
  tenant_id: IdSchema,
  org_id: IdSchema,
  supplier_id: IdSchema,
  received_at: TimestampSchema,
  received_by: IdSchema,
  artifact: CbomIngestionRequestSchema.shape.artifact,
  integrity: z.strictObject({
    digest_source: z.literal('client_computed'),
    statement: z.string().max(400),
  }),
  /** sanitized_cbom evidence record for this artifact (state claimed, unverified). */
  evidence_id: IdSchema,
  evidence_assurance: EvidenceAssuranceSchema,
  ruleset: z.strictObject({ id: TokenSchema, version: TokenSchema, standards_status_as_of: z.iso.date() }),
  summary: CbomIngestionSummarySchema,
  results: z.array(CbomIngestionResultSchema).max(CBOM_LIMITS.components),
  unparsed: z.array(CbomUnparsedEntrySchema).max(CBOM_LIMITS.unparsed),
  warnings: z.array(CbomWarningSchema).max(CBOM_LIMITS.warnings + CBOM_LIMITS.components * 4),
});

export type CbomAlgorithmComponent = z.infer<typeof CbomAlgorithmComponentSchema>;
export type CbomUnparsedEntry = z.infer<typeof CbomUnparsedEntrySchema>;
export type CbomWarningCode = z.infer<typeof CbomWarningCodeSchema>;
export type CbomIngestionRequest = z.infer<typeof CbomIngestionRequestSchema>;
export type CbomIngestionResult = z.infer<typeof CbomIngestionResultSchema>;
export type CbomIngestion = z.infer<typeof CbomIngestionSchema>;
