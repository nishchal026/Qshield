import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CBOM_MAX_FILE_BYTES, parseCycloneDxCbom, sanitizeFileName,
  type CbomFileInput, type CbomIngestionRequest, type CbomParseOutcome,
} from '../frontend/src/cbom/cyclonedx.js';
import * as vm from '../frontend/src/cbom/viewModel.js';
import * as lm from '../frontend/src/cbom/localMapping.js';
import { CbomIngestionRequestSchema, CbomIngestionSchema, type CbomAlgorithmComponent, type CbomIngestion } from '../src/contracts/index.js';
import type { AssessmentRecord } from '../src/contracts/index.js';
import { toAssessmentResult } from '../src/rules/assessRecord.js';
import { ASSESSMENT_RULESET, assessCryptography } from '../src/rules/crypto/engine.js';

const assessRecord = (r: AssessmentRecord) => toAssessmentResult(assessCryptography(r));
import { normaliseComponent } from '../src/services/cbomIngestion.js';
import { supplier, v1App } from './v1helpers.js';

const FIXTURE = 'fixtures/cbom/demo-supplier-cbom.cdx.json';
const fixtureBytes = () => new Uint8Array(readFileSync(FIXTURE));
const enc = (s: string) => new TextEncoder().encode(s);
const file = (body: string | Uint8Array, name = 'supplier.cdx.json', type = 'application/json'): CbomFileInput =>
  ({ name, type, bytes: typeof body === 'string' ? enc(body) : body });
const bom = (components: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.6', version: 1, components, ...extra });
const algo = (name: string, algorithmProperties?: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'cryptographic-asset', name, ...extra,
  cryptoProperties: { assetType: 'algorithm', ...(algorithmProperties ? { algorithmProperties } : {}) },
});

async function parseOk(input: CbomFileInput): Promise<Extract<CbomParseOutcome, { ok: true }>> {
  const out = await parseCycloneDxCbom(input);
  if (!out.ok) throw new Error(`expected ok, got ${out.code}: ${out.message}`);
  return out;
}
async function parseErr(input: CbomFileInput): Promise<Extract<CbomParseOutcome, { ok: false }>> {
  const out = await parseCycloneDxCbom(input);
  if (out.ok) throw new Error('expected rejection');
  return out;
}
const comp = (c: Partial<CbomAlgorithmComponent> & { name: string }): CbomAlgorithmComponent => ({ source_path: 'components.0', ...c });

describe('CBOM parser: file validation', () => {
  it('accepts the demo CycloneDX 1.6 fixture and hashes the exact bytes', async () => {
    const bytes = fixtureBytes();
    const out = await parseOk(file(bytes, 'demo-supplier-cbom.cdx.json', ''));
    expect(out.request.artifact.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(out.request.artifact.byte_size).toBe(bytes.length);
    expect(out.request.artifact.spec_version).toBe('1.6');
    expect(out.request.artifact.serial_number).toBe('urn:uuid:3e671687-395b-41f5-a30f-a58921a69b79');
    expect(CbomIngestionRequestSchema.safeParse(out.request).success).toBe(true);
  });

  it.each([
    ['empty file', file(''), 'empty_file'],
    ['wrong extension', file(bom([]), 'bom.txt'), 'unsupported_extension'],
    ['XML extension', file('<bom/>', 'bom.xml'), 'unsupported_extension'],
    ['XML content in a .json file', file('<?xml version="1.0"?><bom/>'), 'xml_not_supported'],
    ['non-JSON media type', file(bom([]), 'bom.json', 'application/zip'), 'unsupported_media_type'],
    ['zip magic', file(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x7b])), 'binary_content'],
    ['PE magic', file(new Uint8Array([0x4d, 0x5a, 0x7b])), 'binary_content'],
    ['NUL byte', file(new Uint8Array([0x7b, 0x00, 0x7d])), 'binary_content'],
    ['invalid UTF-8', file(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])), 'invalid_encoding'],
    ['JSON array', file('[1,2]'), 'not_json_object'],
    ['malformed JSON', file('{"bomFormat": "CycloneDX",'), 'malformed_json'],
    ['arbitrary JSON', file('{"hello":"world"}'), 'not_cyclonedx'],
    ['SPDX document', file('{"spdxVersion":"SPDX-2.3"}'), 'not_cyclonedx'],
    ['CycloneDX 1.5', file(bom([], { specVersion: '1.5' })), 'unsupported_spec_version'],
    ['CycloneDX 1.7', file(bom([], { specVersion: '1.7' })), 'unsupported_spec_version'],
    ['numeric spec version', file(bom([], { specVersion: 1.6 })), 'unsupported_spec_version'],
    ['components not an array', file(bom([], { components: {} })), 'invalid_structure'],
    ['component without name', file(bom([{ type: 'library' }])), 'invalid_structure'],
  ])('rejects %s', async (_label, input, code) => {
    expect((await parseErr(input)).code).toBe(code);
  });

  it('rejects files over the size limit before reading them', async () => {
    const big = new Uint8Array(CBOM_MAX_FILE_BYTES + 1).fill(0x20);
    expect((await parseErr(file(big))).code).toBe('file_too_large');
  });

  it('reports the declared unsupported version only when it is a plain version number', async () => {
    expect((await parseErr(file(bom([], { specVersion: '1.4' })))).message).toContain('declared 1.4');
    expect((await parseErr(file(bom([], { specVersion: '<script>' })))).message).not.toContain('script');
  });

  it('accepts a valid CBOM with no components and reports zero entries', async () => {
    const out = await parseOk(file(bom([])));
    expect(out.request).toMatchObject({ components: [], unparsed: [], artifact: { component_count: 0 } });
  });

  it('accepts a UTF-8 byte-order mark', async () => {
    await parseOk(file(new Uint8Array([0xef, 0xbb, 0xbf, ...enc(bom([]))])));
  });
});

describe('CBOM parser: file names', () => {
  it.each([
    ['../../etc/passwd.json', 'passwd.json'],
    ['C:\\Users\\me\\supplier bom.cdx.json', 'supplier_bom.cdx.json'],
    ['.hidden.json', 'hidden.json'],
    ['vendor-cyclonedx.json', 'vendor-cdx.json'],
    ['../', undefined],
  ])('sanitizes %s', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('never sends a path in file_name', async () => {
    const out = await parseOk(file(bom([]), '../../secret/dir/x.cdx.json'));
    expect(out.request.artifact.file_name).toBe('x.cdx.json');
  });
});

describe('CBOM parser: extraction', () => {
  it('extracts the fixture algorithms, including nested components, and reports non-algorithm entries', async () => {
    const { request, local } = await parseOk(file(fixtureBytes()));
    expect(request.components.map((c) => c.name)).toEqual(
      ['RSA-2048', 'ECDSA', 'ML-KEM-768', 'ML-DSA-65', 'AES-128-GCM', 'AES', 'SHA-256', 'X25519MLKEM768', 'Blowfish']);
    expect(request.components[0]).toMatchObject({ source_path: 'components.0.components.0', primitive: 'signature',
      parameter_set: '2048', oid: '1.2.840.113549.1.1.1', nist_quantum_security_level: 0 });
    expect(request.unparsed).toEqual([
      { source_path: 'components.9', asset_type: 'certificate', reason: 'unsupported_asset_type' },
      { source_path: 'components.10', asset_type: 'related-crypto-material', reason: 'key_material_not_read' },
    ]);
    expect(request.artifact.component_count).toBe(13);
    expect(local[0]).toMatchObject({ bom_ref: 'crypto/algorithm/rsa-2048', display_name: 'RSA-2048' });
  });

  it('sends a hash of each bom-ref, never the ref itself', async () => {
    const { request } = await parseOk(file(fixtureBytes()));
    const sent = JSON.stringify(request);
    expect(sent).not.toContain('crypto/algorithm');
    expect(request.components[0]?.bom_ref_sha256).toBe(createHash('sha256').update('crypto/algorithm/rsa-2048').digest('hex'));
  });

  it('never sends certificate details, key material, non-crypto component names or metadata', async () => {
    const keyMaterial = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC';
    const doc = bom([
      { type: 'library', name: 'internal-billing-service', version: '9.9.9' },
      algo('RSA', undefined, { description: 'used by internal-billing-service', 'bom-ref': 'ref-1' }),
      { type: 'cryptographic-asset', name: 'k', cryptoProperties: { assetType: 'related-crypto-material',
        relatedCryptoMaterialProperties: { type: 'private-key', value: keyMaterial } } },
      { type: 'cryptographic-asset', name: 'c', cryptoProperties: { assetType: 'certificate',
        certificateProperties: { subjectName: 'CN=secret-host.corp' } } },
      { type: 'cryptographic-asset', name: 'p', cryptoProperties: { assetType: 'protocol',
        protocolProperties: { type: 'tls', cipherSuites: [{ name: 'TLS_AES_128_GCM_SHA256' }] } } },
    ], { metadata: { component: { name: 'Top Secret Product' } } });
    const { request } = await parseOk(file(doc));
    const sent = JSON.stringify(request);
    for (const secret of [keyMaterial, 'internal-billing', 'secret-host', 'Top Secret', 'TLS_AES', 'ref-1', '9.9.9']) {
      expect(sent).not.toContain(secret);
    }
    expect(request.unparsed.map((u) => [u.asset_type, u.reason])).toEqual([
      ['related-crypto-material', 'key_material_not_read'], ['certificate', 'unsupported_asset_type'],
      ['protocol', 'unsupported_asset_type']]);
  });

  it('reports crypto entries without cryptoProperties or assetType instead of dropping them', async () => {
    const { request } = await parseOk(file(bom([
      { type: 'cryptographic-asset', name: 'RSA' },
      { type: 'cryptographic-asset', name: 'RSA', cryptoProperties: {} },
      { type: 'cryptographic-asset', name: 'RSA', cryptoProperties: { assetType: 'quantum-thing' } },
      { type: 'cryptographic-asset', name: 'RSA', cryptoProperties: { assetType: 'algorithm', algorithmProperties: 'x' } },
      algo('RSA 2048 "quoted"'),
    ])));
    expect(request.components).toEqual([]);
    expect(request.unparsed.map((u) => u.reason)).toEqual(['missing_crypto_properties', 'missing_asset_type',
      'unsupported_asset_type', 'invalid_algorithm_properties', 'invalid_algorithm_name']);
  });

  it('normalises spaces and slashes in algorithm names and says so', async () => {
    const { request } = await parseOk(file(bom([algo('SHA-512/256'), algo('RSA 2048')])));
    expect(request.components.map((c) => [c.name, c.name_normalized])).toEqual([['SHA-512-256', true], ['RSA-2048', true]]);
    expect(request.warnings.filter((w) => w.code === 'name_normalized')).toHaveLength(2);
  });

  it('drops invalid algorithm properties with warnings rather than guessing', async () => {
    const { request } = await parseOk(file(bom([{ type: 'cryptographic-asset', name: 'AES', cryptoProperties: {
      assetType: 'algorithm', oid: 'not-an-oid', algorithmProperties: { primitive: 'quantum', mode: 'xts',
        parameterSetIdentifier: 'a b', curve: '{x}', cryptoFunctions: ['encrypt', 'teleport'],
        nistQuantumSecurityLevel: 9, classicalSecurityLevel: -1 } } }])));
    expect(request.components[0]).toEqual({ source_path: 'components.0', name: 'AES', crypto_functions: ['encrypt'] });
    expect(request.warnings.map((w) => w.code).sort()).toEqual(['classical_level_invalid', 'crypto_functions_invalid',
      'curve_invalid', 'mode_invalid', 'oid_invalid', 'parameter_set_invalid', 'primitive_invalid', 'quantum_level_invalid']);
  });

  it('accepts a numeric parameterSetIdentifier', async () => {
    const { request } = await parseOk(file(bom([algo('RSA', { parameterSetIdentifier: 3072 })])));
    expect(request.components[0]?.parameter_set).toBe('3072');
  });

  it('reports entries beyond the depth limit', async () => {
    let node: Record<string, unknown> = algo('RSA');
    for (let i = 0; i < 9; i += 1) node = { type: 'library', name: `l${i}`, components: [node] };
    const { request } = await parseOk(file(bom([node])));
    expect(request.components).toEqual([]);
    expect(request.unparsed).toEqual([{ source_path: `components.0${'.components.0'.repeat(8)}`, reason: 'depth_limit' }]);
    expect(CbomIngestionRequestSchema.safeParse(request).success).toBe(true);
  });

  it('rejects more algorithm components than one ingestion supports', async () => {
    const many = Array.from({ length: 501 }, () => algo('AES-256'));
    expect((await parseErr(file(bom(many)))).code).toBe('too_many_crypto_components');
  });

  it('is deterministic', async () => {
    const a = await parseOk(file(fixtureBytes()));
    const b = await parseOk(file(fixtureBytes()));
    expect(a).toEqual(b);
  });

  it('records invalid document metadata as warnings', async () => {
    const { request } = await parseOk(file(bom([], { serialNumber: 'not-a-urn', version: 0 })));
    expect(request.warnings).toEqual([{ code: 'serial_number_invalid' }, { code: 'bom_version_invalid' }]);
  });
});

describe('CBOM normalisation into the assessment engine', () => {
  const assess = (c: CbomAlgorithmComponent) => assessRecord(normaliseComponent(c, 'x').record);

  it.each([
    [comp({ name: 'RSA', primitive: 'signature', parameter_set: '2048' }), { key_size_bits: 2048, purpose: 'digital_signature' }],
    [comp({ name: 'ECDSA', primitive: 'signature', curve: 'secp256r1' }), { curve: 'secp256r1' }],
    [comp({ name: 'ECDH', parameter_set: 'P-384' }), { curve: 'P-384' }],
    [comp({ name: 'ML-KEM', primitive: 'kem', parameter_set: '768' }), { curve: '768', purpose: 'key_encapsulation' }],
    [comp({ name: 'ML-DSA-65', primitive: 'signature', parameter_set: '65' }), { curve: '65' }],
    [comp({ name: 'AES', primitive: 'block-cipher', parameter_set: '256' }), { key_size_bits: 256, purpose: 'encryption' }],
    [comp({ name: 'SHA-256', primitive: 'hash' }), { purpose: 'hashing' }],
  ])('maps %o', (c, expected) => {
    const { record, warnings } = normaliseComponent(c, 'id-1');
    expect(record).toMatchObject({ record_id: 'id-1', component_id: 'id-1', algorithm: c.name, evidence_assurance: 'declared', ...expected });
    expect(warnings).toEqual([]);
  });

  it('never invents missing parameters', () => {
    const { record } = normaliseComponent(comp({ name: 'RSA' }), 'id-1');
    expect(record).toEqual({ record_id: 'id-1', component_id: 'id-1', algorithm: 'RSA', evidence_assurance: 'declared' });
  });

  it('warns when the primitive has no assessment purpose or a parameter set cannot be used', () => {
    expect(normaliseComponent(comp({ name: 'HKDF', primitive: 'kdf' }), 'x').warnings.map((w) => w.code)).toEqual(['primitive_not_mapped']);
    expect(normaliseComponent(comp({ name: 'RSA', parameter_set: 'PSS' }), 'x').warnings.map((w) => w.code)).toEqual(['parameter_set_not_used']);
    expect(normaliseComponent(comp({ name: 'ML-KEM-768', parameter_set: '512', curve: '768' }), 'x').warnings.map((w) => w.code))
      .toEqual(['parameter_set_not_used']);
    expect(normaliseComponent(comp({ name: 'AES-128', mode: 'ecb' }), 'x').warnings.map((w) => w.code)).toEqual(['ecb_mode_declared']);
  });

  it('reuses the engine: RSA and ECDSA are vulnerable, ML-KEM and ML-DSA post-quantum, AES-128 transitional', () => {
    expect(assess(comp({ name: 'RSA', parameter_set: '2048', primitive: 'signature' }))).toMatchObject({ status: 'assessed', priority: 'medium' });
    expect(assess(comp({ name: 'RSA', parameter_set: '2048', primitive: 'signature' })).reason).toMatch(/vulnerable/i);
    expect(assess(comp({ name: 'ECDSA', curve: 'P-256' })).reason).toMatch(/vulnerable/i);
    expect(assess(comp({ name: 'ML-KEM', parameter_set: '768', primitive: 'kem' }))).toMatchObject({ status: 'assessed', priority: 'low' });
    expect(assess(comp({ name: 'ML-DSA', parameter_set: '65' })).reason).toMatch(/post_quantum/);
    expect(assess(comp({ name: 'AES', parameter_set: '128', primitive: 'block-cipher' })).reason).toMatch(/transitional/);
    // AES-256 falls in the API's post_quantum category, but the reason must say it is not a PQC algorithm.
    expect(assess(comp({ name: 'AES', parameter_set: '256', primitive: 'block-cipher' })).reason).toMatch(/not a post-quantum/);
  });

  it('keeps missing data explicit and unknown algorithms not assessed', () => {
    expect(assess(comp({ name: 'AES' })).reason).toMatch(/key size/i);
    expect(assess(comp({ name: 'Zetacipher' })).status).toBe('not_assessed');
    // Blowfish is catalogued since crypto ruleset 2.2.0: a classically weak legacy cipher, never unknown or safe.
    expect(assess(comp({ name: 'Blowfish' })).status).toBe('assessed');
    expect(assess(comp({ name: 'RSA' })).reason).toMatch(/declared/i);
  });
});

describe('CBOM ingestion API', () => {
  const ingestionsOf = (id: string) => `/api/v1/suppliers/${id}/cbom-ingestions`;
  async function setup() {
    const ctx = v1App();
    expect((await ctx.A.post('/api/v1/suppliers', supplier('sup-1'))).status).toBe(201);
    expect((await ctx.B.post('/api/v1/suppliers', supplier('sup-b'))).status).toBe(201);
    const { request } = await parseOk(file(fixtureBytes(), 'demo-supplier-cbom.cdx.json'));
    return { ...ctx, request };
  }

  it('ingests the demo CBOM, assesses each component with the engine and stores provenance', async () => {
    const { A, request } = await setup();
    const res = await A.post(ingestionsOf('sup-1'), request);
    expect(res.status).toBe(201);
    const doc = CbomIngestionSchema.parse(res.body.data);
    expect(doc).toMatchObject({
      tenant_id: 't-a', org_id: 'org-a', supplier_id: 'sup-1', received_by: 'user-a',
      artifact: request.artifact, evidence_assurance: 'declared',
      integrity: { digest_source: 'client_computed' },
      ruleset: { version: ASSESSMENT_RULESET.version },
      summary: { components_in_document: 13, cryptographic_entries: 11, extracted: 9, unparsed: 2 },
    });
    expect(doc.summary.assessed + doc.summary.insufficient_data + doc.summary.not_assessed).toBe(9);
    for (const r of doc.results) expect(r.result).toEqual(assessRecord(r.assessment_input));
    const byName = Object.fromEntries(doc.results.map((r) => [r.declared.name, r]));
    expect(byName['RSA-2048']?.detail.classification).toBe('vulnerable');
    expect(byName['ML-KEM-768']?.detail).toMatchObject({ classification: 'post_quantum', standard_status: 'final' });
    expect(byName['X25519MLKEM768']?.detail.security_basis).toBe('composite');
    expect(byName.AES?.result.status).toBe('insufficient_data');
    // The demo fixture's Blowfish entry: assessed by crypto ruleset 2.2.0 as a classically weak cipher.
    expect(byName.Blowfish?.result.status).toBe('assessed');
    expect(byName.Blowfish?.detail).toMatchObject({ classification: 'vulnerable', security_basis: 'classically_weak' });
    expect(doc.warnings.every((w) => w.message.length > 0)).toBe(true);
  });

  it('stores a sanitized_cbom evidence record and supplier-owned crypto assets', async () => {
    const { A, request, events } = await setup();
    const doc = (await A.post(ingestionsOf('sup-1'), request)).body.data as CbomIngestion;
    const ev = await A.get(`/api/v1/evidence/${doc.evidence_id}`);
    expect(ev.status).toBe(200);
    expect(ev.body.data).toMatchObject({ kind: 'sanitized_cbom', state: 'claimed', content_sha256: request.artifact.sha256,
      subject: { kind: 'supplier', id: 'sup-1' }, verification: { status: 'unverified' }, confidence: { level: 'unknown' } });
    const asset = await A.get(`/api/v1/crypto-assets/${doc.results[0]?.asset_id}`);
    expect(asset.status).toBe(200);
    expect(asset.body.data).toMatchObject({ owner: { kind: 'supplier', id: 'sup-1' }, algorithm: 'RSA-2048', key_size_bits: 2048,
      evidence_assurance: 'declared', evidence_state: 'claimed', evidence_ids: [doc.evidence_id] });
    expect(events.at(-1)?.payload).toMatchObject({ supplier_id: 'sup-1', evidence_ids: [doc.evidence_id], change: 'added' });
  });

  it('serves the inventory, the ingestion history and a single ingestion', async () => {
    const { A, request } = await setup();
    const empty = await A.get('/api/v1/suppliers/sup-1/crypto-inventory');
    expect(empty.body.data).toMatchObject({ supplier_id: 'sup-1', ingestion: null, results: [] });
    expect(empty.body.data.statement).toMatch(/not evidence of safety/);
    const doc = (await A.post(ingestionsOf('sup-1'), request)).body.data as CbomIngestion;
    const inv = await A.get('/api/v1/suppliers/sup-1/crypto-inventory');
    expect(inv.body.data.ingestion).toMatchObject({ id: doc.id, warning_count: doc.warnings.length });
    expect(inv.body.data.results).toEqual(doc.results);
    const list = await A.get(ingestionsOf('sup-1'));
    expect(list.body.data.map((d: { id: string }) => d.id)).toEqual([doc.id]);
    expect(list.body.data[0]).not.toHaveProperty('results');
    expect((await A.get(`/api/v1/cbom-ingestions/${doc.id}`)).body.data).toEqual(doc);
  });

  it('rejects a duplicate artifact for the same supplier and keeps history for a new version', async () => {
    const { A, request } = await setup();
    expect((await A.post(ingestionsOf('sup-1'), request)).status).toBe(201);
    const dup = await A.post(ingestionsOf('sup-1'), request);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate_artifact');
    const v2 = await parseOk(file(bom([algo('ML-KEM-1024', { primitive: 'kem' })], { version: 2 })));
    const second = (await A.post(ingestionsOf('sup-1'), v2.request)).body.data as CbomIngestion;
    const list = await A.get(ingestionsOf('sup-1'));
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data[0].id).toBe(second.id);
    const inv = await A.get('/api/v1/suppliers/sup-1/crypto-inventory');
    expect(inv.body.data.ingestion.id).toBe(second.id);
    const older = await A.get(`/api/v1/suppliers/sup-1/crypto-inventory?ingestion_id=${list.body.data[1].id}`);
    expect(older.body.data.results).toHaveLength(9);
  });

  it('keeps ingestions append-only in the database', async () => {
    const { A, db, request } = await setup();
    await A.post(ingestionsOf('sup-1'), request);
    expect(() => db.prepare('UPDATE cbom_ingestions SET doc = ?').run('{}')).toThrow(/append-only/);
    expect(() => db.prepare('DELETE FROM cbom_ingestions').run()).toThrow(/append-only/);
  });

  it('isolates tenants: other tenants cannot ingest for, list or read a supplier\'s CBOMs', async () => {
    const { A, B, request } = await setup();
    expect((await B.post(ingestionsOf('sup-1'), request)).status).toBe(404);
    const doc = (await A.post(ingestionsOf('sup-1'), request)).body.data as CbomIngestion;
    expect((await B.get(ingestionsOf('sup-1'))).status).toBe(404);
    expect((await B.get('/api/v1/suppliers/sup-1/crypto-inventory')).status).toBe(404);
    expect((await B.get(`/api/v1/cbom-ingestions/${doc.id}`)).status).toBe(404);
    expect((await B.get(`/api/v1/evidence/${doc.evidence_id}`)).status).toBe(404);
    expect((await A.post(ingestionsOf('sup-b'), request)).status).toBe(404);
    // Same artifact for a different tenant's own supplier is independent.
    expect((await B.post(ingestionsOf('sup-b'), request)).status).toBe(201);
  });

  it('does not accept an ingestion id from a different supplier for the inventory', async () => {
    const { A, request } = await setup();
    await A.post('/api/v1/suppliers', supplier('sup-2'));
    const doc = (await A.post(ingestionsOf('sup-1'), request)).body.data as CbomIngestion;
    expect((await A.get(`/api/v1/suppliers/sup-2/crypto-inventory?ingestion_id=${doc.id}`)).status).toBe(404);
  });

  it('rejects unknown suppliers', async () => {
    const { A, request } = await setup();
    expect((await A.post(ingestionsOf('sup-missing'), request)).status).toBe(404);
  });

  it('requires authentication and write permissions', async () => {
    const { app, as, tokens, request } = await setup();
    const { default: supertest } = await import('supertest');
    expect((await supertest(app).post(ingestionsOf('sup-1')).send(request)).status).toBe(401);
    expect((await supertest(app).get('/api/v1/cbom-ingestions/x')).status).toBe(401);
    expect((await as(tokens.readonly).post(ingestionsOf('sup-1'), request)).status).toBe(403);
    expect((await as(tokens.none).get(ingestionsOf('sup-1'))).status).toBe(403);
    expect((await as(tokens.readonly).get(ingestionsOf('sup-1'))).status).toBe(200);
  });

  it('rejects a raw CBOM and payloads outside the sanitized contract', async () => {
    const { A, request } = await setup();
    const raw = JSON.parse(new TextDecoder().decode(fixtureBytes())) as unknown;
    expect((await A.post(ingestionsOf('sup-1'), raw)).status).toBe(400);
    const withSecret: CbomIngestionRequest = { ...request, components: [{ ...request.components[0]!, name: 'RSA' }] };
    const tamper = [
      { ...withSecret, extra: 1 },
      { ...request, components: [{ ...request.components[0], description: 'free text' }] },
      { ...request, components: [{ ...request.components[0], source_path: '../etc/passwd' }] },
      { ...request, artifact: { ...request.artifact, sha256: 'abc' } },
      { ...request, artifact: { ...request.artifact, spec_version: '1.5' } },
      { ...request, artifact: { ...request.artifact, file_name: '../../x.json' } },
      { ...request, artifact: { ...request.artifact, component_count: 1 } },
      { ...request, components: [request.components[0], request.components[0]] },
      { ...request, artifact: { ...request.artifact, tenant_id: 't-b' } },
    ];
    for (const body of tamper) {
      const res = await A.post(ingestionsOf('sup-1'), body);
      expect([400, 422]).toContain(res.status);
    }
  });

  it('rejects key-looking material through the privacy guard', async () => {
    const { A, request } = await setup();
    const res = await A.post(ingestionsOf('sup-1'), { ...request, components: [{ ...request.components[0],
      name: '-----BEGIN PRIVATE KEY-----' }] });
    expect(res.status).toBe(400);
  });

  it('rejects non-JSON uploads', async () => {
    const { app, tokens } = await setup();
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).post(ingestionsOf('sup-1')).set('Authorization', `Bearer ${tokens.a}`)
      .set('Content-Type', 'application/xml').send('<bom/>');
    expect(res.status).toBe(415);
  });

  it('never logs CBOM contents', async () => {
    const { A, logger, request } = await setup();
    await A.post(ingestionsOf('sup-1'), request);
    await A.post(ingestionsOf('sup-1'), request);
    expect(logger.lines.length).toBeGreaterThan(0);
    const logged = logger.lines.join("\n");
    expect(logged).not.toContain(request.artifact.sha256);
    expect(logged).not.toContain('RSA-2048');
  });

  it('flags a declared quantum security level that contradicts the engine', async () => {
    const { A } = await setup();
    const { request } = await parseOk(file(bom([algo('RSA-3072', { primitive: 'signature', nistQuantumSecurityLevel: 3 })])));
    const doc = (await A.post(ingestionsOf('sup-1'), request)).body.data as CbomIngestion;
    expect(doc.results[0]?.detail.classification).toBe('vulnerable');
    expect(doc.warnings.map((w) => w.code)).toContain('declared_quantum_level_conflicts');
  });
});

describe('CBOM page view model', () => {
  async function ingested() {
    const { A } = v1App();
    await A.post('/api/v1/suppliers', supplier('sup-1'));
    const { request } = await parseOk(file(fixtureBytes()));
    const doc = (await A.post('/api/v1/suppliers/sup-1/cbom-ingestions', request)).body.data as unknown;
    const inv = (await A.get('/api/v1/suppliers/sup-1/crypto-inventory')).body.data as unknown;
    return { request, doc, inv };
  }

  it('accepts real backend responses and rejects malformed ones', async () => {
    const { doc, inv } = await ingested();
    expect(vm.isIngestion(doc)).toBe(true);
    expect(vm.isSupplierInventory(inv)).toBe(true);
    expect(vm.isIngestion({ ...(doc as object), results: [{ asset_id: 'x' }] })).toBe(false);
    expect(vm.isIngestion({ ...(doc as object), integrity: { digest_source: 'server_verified', statement: 'x' } })).toBe(false);
    expect(vm.isSupplierInventory({ supplier_id: 's', statement: 'x', ingestion: null, results: [], unparsed: [] })).toBe(true);
    expect(vm.isSupplierInventory(null)).toBe(false);
  });

  it('labels every row supplier-declared and never shows missing data as safe', async () => {
    const { doc } = await ingested();
    if (!vm.isIngestion(doc)) throw new Error('shape');
    const rows = vm.inventoryRows(doc.results);
    expect(rows.every((r) => r.source.startsWith('Supplier-declared'))).toBe(true);
    const by = Object.fromEntries(rows.map((r) => [r.algorithm, r]));
    expect(by['RSA-2048']).toMatchObject({ statusTone: 'danger', classification: 'vulnerable', status: 'Assessed' });
    expect(by['ML-KEM-768']).toMatchObject({ statusTone: 'success', classification: 'post_quantum' });
    expect(by.AES).toMatchObject({ statusTone: 'neutral', status: 'Insufficient data', classification: 'Not classified' });
    expect(by.Blowfish).toMatchObject({ statusTone: 'danger', status: 'Assessed', classification: 'vulnerable' });
    // An unrecognised algorithm (not in the fixture since Blowfish is catalogued) is still shown as not assessed.
    const unknown = { ...doc.results[0]!, declared: { ...doc.results[0]!.declared, name: 'Zetacipher' },
      result: assessRecord({ ...(doc.results[0] as unknown as { assessment_input: AssessmentRecord }).assessment_input, algorithm: 'Zetacipher' }) };
    expect(vm.inventoryRows([unknown])[0]).toMatchObject({ statusTone: 'neutral', status: 'Not assessed', priority: 'None' });
    const aes256 = { ...doc.results[0]!, detail: { ...doc.results[0]!.detail, classification: 'post_quantum' as const,
      security_basis: 'classical_symmetric' }, result: { ...doc.results[0]!.result, status: 'assessed' as const } };
    expect(vm.classificationText(aes256)).toBe('post_quantum (API category; not a PQC algorithm)');
    expect(vm.rowTone(aes256)).toBe('neutral');
  });

  it('summarises local parse counts separately from backend assessment counts', async () => {
    const { request, doc } = await ingested();
    if (!vm.isIngestion(doc)) throw new Error('shape');
    expect(vm.localParseCounts(request).map((c) => c.value)).toEqual([13, 9, 2, request.warnings.length]);
    const backend = Object.fromEntries(vm.backendSummaryCounts(doc.summary).map((c) => [c.label, c.value]));
    expect(backend.Extracted).toBe(9);
    expect(backend.Assessed! + backend['Insufficient data']! + backend['Not assessed']!).toBe(11);
  });

  it('uses fixed error texts and never echoes server messages', () => {
    expect(vm.ingestionErrorText('duplicate_artifact', 409)).toMatch(/already been ingested/);
    expect(vm.ingestionErrorText('<img src=x>', 400)).toBe('The request was rejected (400).');
    expect(vm.ingestionErrorText(undefined, 500)).toBe('The request was rejected (500).');
  });
});

/* ------------------------------------------------------------------ local component mapping (browser-only) */

describe('CBOM local component mapping', () => {
  it('assigns component-NN IDs in traversal order to every cryptographic-asset component, including nested ones', async () => {
    const { local, request } = await parseOk(file(fixtureBytes()));
    const crypto = local.map((e) => [e.local_id, e.source_path, e.disposition]);
    // Pre-order: the library at components.0 is not cryptographic, its nested algorithm comes first.
    expect(crypto[0]).toEqual(['component-01', 'components.0.components.0', 'extracted']);
    expect(local.map((e) => e.local_id)).toEqual(local.map((_e, i) => `component-${String(i + 1).padStart(2, '0')}`));
    expect(new Set(local.map((e) => e.local_id)).size).toBe(local.length);
    // Every extracted entry is one request component (same order, same path); every other entry is one unparsed entry.
    expect(local.filter((e) => e.disposition === 'extracted').map((e) => e.source_path)).toEqual(request.components.map((c) => c.source_path));
    expect(local.filter((e) => e.disposition === 'not_extracted').map((e) => [e.source_path, e.unparsed_reason]))
      .toEqual(request.unparsed.map((u) => [u.source_path, u.reason]));
    // Non-cryptographic components (libraries) get no local ID.
    expect(local.some((e) => e.display_name === 'demo-logging-library' || e.display_name === 'demo-crypto-library')).toBe(false);
    expect(local.find((e) => e.unparsed_reason === 'key_material_not_read')).toMatchObject({ asset_type: 'related-crypto-material', disposition: 'not_extracted' });
  });

  it('produces the identical mapping for identical bytes, and widens IDs only past 99 components', async () => {
    const a = await parseOk(file(fixtureBytes()));
    const b = await parseOk(file(fixtureBytes()));
    expect(b.local).toEqual(a.local);
    const many = await parseOk(file(bom(Array.from({ length: 120 }, (_v, i) => algo(`AES-${i % 2 ? 128 : 256}`, { primitive: 'block-cipher' })))));
    expect(many.local[0]?.local_id).toBe('component-001');
    expect(many.local[119]?.local_id).toBe('component-120');
  });

  it('keeps a missing bom-ref absent and flags duplicate bom-refs without merging components', async () => {
    const { local, request } = await parseOk(file(bom([
      algo('RSA-2048', { primitive: 'signature' }, { 'bom-ref': 'dup' }),
      algo('ECDSA', { primitive: 'signature' }),
      { type: 'library', name: 'lib', components: [algo('ML-KEM-768', { primitive: 'kem' }, { 'bom-ref': 'dup' })] },
    ])));
    expect(local.map((e) => [e.local_id, e.source_path, e.bom_ref ?? null, e.bom_ref_duplicate ?? false])).toEqual([
      ['component-01', 'components.0', 'dup', true],
      ['component-02', 'components.1', null, false],
      ['component-03', 'components.2.components.0', 'dup', true],
    ]);
    expect(local[1]).not.toHaveProperty('bom_ref');
    expect(local[1]).not.toHaveProperty('version');
    expect(request.components).toHaveLength(3);
  });

  it('rejects a component with no name rather than inventing one', async () => {
    const out = await parseErr(file(bom([{ type: 'cryptographic-asset', cryptoProperties: { assetType: 'algorithm' } }])));
    expect(out.code).toBe('invalid_structure');
  });

  it('never sends local IDs, original names or bom-refs to the backend, and the backend would reject them', async () => {
    const { request, local } = await parseOk(file(fixtureBytes()));
    const sent = JSON.stringify(request);
    expect(sent).not.toMatch(/component-\d{2}/);
    expect(sent).not.toContain('local_id');
    for (const e of local) if (e.bom_ref) expect(sent).not.toContain(e.bom_ref);
    expect(CbomIngestionRequestSchema.safeParse(request).success).toBe(true);
    const leaked = { ...request, components: request.components.map((c, i) => ({ ...c, local_id: local[i]!.local_id })) };
    expect(CbomIngestionRequestSchema.safeParse(leaked).success).toBe(false);
  });

  it('builds mapping rows matched to the submitted inventory by source_path, only for the same file', async () => {
    const { A } = v1App();
    await A.post('/api/v1/suppliers', supplier('sup-1'));
    const { request, local } = await parseOk(file(fixtureBytes()));
    const doc = (await A.post('/api/v1/suppliers/sup-1/cbom-ingestions', request)).body.data as CbomIngestion;
    const before = vm.localMappingRows(local, request.artifact.sha256, null);
    expect(before.find((r) => r.algorithm === 'RSA-2048')?.assessment).toBe('Not submitted');
    const rows = vm.localMappingRows(local, request.artifact.sha256, { sha256: doc.artifact.sha256, results: doc.results as never });
    const rsa = rows.find((r) => r.algorithm === 'RSA-2048')!;
    expect(rsa).toMatchObject({ localId: 'component-01', sourcePath: 'components.0.components.0', bomRef: 'crypto/algorithm/rsa-2048',
      assessment: 'Assessed · vulnerable', assessmentTone: 'danger' });
    expect(rsa.keyParameters).toMatch(/signature/);
    // Each extracted row matches the result with the same source_path; the server asset ID is not used or replaced.
    for (const r of rows.filter((x) => !x.assessment.startsWith('Not sent'))) {
      const res = doc.results.find((x) => x.source_path === r.sourcePath)!;
      expect(r.assessment.startsWith(vm.STATUS_LABEL[res.result.status])).toBe(true);
      expect(res.asset_id).toMatch(/^cbom-/);
    }
    expect(rows.find((r) => r.assessment.startsWith('Not sent: '))).toBeDefined();
    expect(rows.filter((r) => r.bomRef === 'Not provided').length).toBe(local.filter((e) => !e.bom_ref).length);
    // A different file's ingestion is never matched by path.
    const other = vm.localMappingRows(local, request.artifact.sha256, { sha256: 'f'.repeat(64), results: doc.results as never });
    expect(other.filter((r) => !r.assessment.startsWith('Not sent')).every((r) => r.assessment.startsWith('Not matched'))).toBe(true);
    for (const r of rows) expect(r.assessment).not.toMatch(/deployed|verified implementation|safe\b/i);
  });
});

/* ------------------------------------------------------------------ on-device mapping persistence */

class MemoryStorage implements lm.KeyValueStorage {
  private readonly m = new Map<string, string>();
  failWith: Error | null = null;
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.failWith) throw this.failWith; this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
  dump() { return [...this.m.entries()]; }
}

describe('CBOM local mapping persistence (browser storage)', () => {
  it('saves only the mapping, keyed by the file SHA-256, and loads it back for the same digest only', async () => {
    const bytes = fixtureBytes();
    const { request, local } = await parseOk(file(bytes));
    const st = new MemoryStorage();
    st.setItem('qshield:settings', '{"mode":"live"}');
    expect(lm.saveLocalMapping(st, request.artifact.sha256, local, { fileName: 'demo.cdx.json', now: new Date('2026-12-12T00:00:00Z') })).toEqual({ ok: true, evicted: [] });
    const key = `qshield:cbom-mapping:${request.artifact.sha256}`;
    expect(st.getItem(key)).not.toBeNull();
    const saved = lm.loadLocalMapping(st, request.artifact.sha256)!;
    expect(saved.entries).toEqual(local);
    expect(lm.loadLocalMapping(st, 'a'.repeat(64))).toBeNull();
    // Never the raw file: no CycloneDX document markers or file text in what is stored.
    const stored = st.getItem(key)!;
    expect(stored).not.toContain('bomFormat');
    expect(stored).not.toContain('cryptoProperties');
    expect(stored).not.toContain(new TextDecoder().decode(bytes).slice(0, 200));
    expect(stored.length).toBeLessThan(bytes.length);
    // A reloaded mapping matches the stored ingestion by source_path exactly like a fresh parse.
    expect(vm.localMappingRows(saved.entries, saved.sha256, null)).toEqual(vm.localMappingRows(local, request.artifact.sha256, null));
  });

  it('keeps separate files separate and rejects tampered or foreign stored data', async () => {
    const a = await parseOk(file(fixtureBytes()));
    const b = await parseOk(file(bom([algo('RSA-2048', { primitive: 'signature' })])));
    const st = new MemoryStorage();
    lm.saveLocalMapping(st, a.request.artifact.sha256, a.local);
    lm.saveLocalMapping(st, b.request.artifact.sha256, b.local);
    expect(lm.loadLocalMapping(st, a.request.artifact.sha256)?.entries).toHaveLength(a.local.length);
    expect(lm.loadLocalMapping(st, b.request.artifact.sha256)?.entries).toHaveLength(1);
    st.setItem(`qshield:cbom-mapping:${'b'.repeat(64)}`, '{not json');
    st.setItem(`qshield:cbom-mapping:${'c'.repeat(64)}`, JSON.stringify({ format_version: 1, sha256: 'd'.repeat(64), saved_at: 'x', entries: [] }));
    expect(lm.loadLocalMapping(st, 'b'.repeat(64))).toBeNull();
    expect(lm.loadLocalMapping(st, 'c'.repeat(64))).toBeNull();
    expect(lm.listLocalMappings(st).map((m) => m.sha256).sort()).toEqual([a.request.artifact.sha256, b.request.artifact.sha256].sort());
    expect(lm.saveLocalMapping(st, 'not-a-digest', a.local)).toEqual({ ok: false, reason: 'invalid_digest' });
  });

  it('persists only known mapping fields, even if an entry carries extra data', async () => {
    const { request, local } = await parseOk(file(fixtureBytes()));
    const st = new MemoryStorage();
    const polluted = local.map((e) => ({ ...e, secret: 'PRIVATE-KEY-MATERIAL' })) as never;
    lm.saveLocalMapping(st, request.artifact.sha256, polluted);
    expect(st.dump().map(([, v]) => v).join('')).not.toContain('PRIVATE-KEY-MATERIAL');
  });

  it('reports storage failures instead of throwing, and evicts the oldest beyond the limit', async () => {
    const { request, local } = await parseOk(file(fixtureBytes()));
    const st = new MemoryStorage();
    st.failWith = Object.assign(new Error('exceeded the quota'), { name: 'QuotaExceededError' });
    expect(lm.saveLocalMapping(st, request.artifact.sha256, local)).toEqual({ ok: false, reason: 'quota_exceeded' });
    st.failWith = new Error('SecurityError');
    expect(lm.saveLocalMapping(st, request.artifact.sha256, local)).toEqual({ ok: false, reason: 'storage_unavailable' });
    expect(lm.saveLocalMapping(null, request.artifact.sha256, local)).toEqual({ ok: false, reason: 'storage_unavailable' });
    expect(lm.loadLocalMapping(null, request.artifact.sha256)).toBeNull();
    st.failWith = null;
    for (let i = 0; i <= lm.LOCAL_MAPPING_MAX_FILES; i += 1) {
      const r = lm.saveLocalMapping(st, i.toString(16).padStart(64, '0'), local, { now: new Date(Date.UTC(2026, 0, 1, 0, i)) });
      expect(r.ok).toBe(true);
    }
    expect(lm.listLocalMappings(st)).toHaveLength(lm.LOCAL_MAPPING_MAX_FILES);
    expect(lm.loadLocalMapping(st, '0'.padStart(64, '0'))).toBeNull(); // oldest evicted
  });

  it('clears every saved mapping, and only those keys', async () => {
    const { request, local } = await parseOk(file(fixtureBytes()));
    const st = new MemoryStorage();
    st.setItem('qshield:settings', '{}');
    st.setItem('qshield:snapshot', '{}');
    lm.saveLocalMapping(st, request.artifact.sha256, local);
    st.setItem(`qshield:cbom-mapping:${'e'.repeat(64)}`, 'corrupt');
    expect(lm.clearLocalMappings(st)).toBe(2);
    expect(st.dump().map(([k]) => k).sort()).toEqual(['qshield:settings', 'qshield:snapshot']);
    expect(lm.listLocalMappings(st)).toEqual([]);
    expect(lm.clearLocalMappings(null)).toBe(0);
  });

  it('is wired into Privacy Settings reset and the CBOM page, without touching the submit path', () => {
    const privacy = readFileSync('frontend/src/pages/PrivacySettings.tsx', 'utf8');
    const resetBody = privacy.slice(privacy.indexOf('function resetDemo()'), privacy.indexOf('async function checkConnectivity'));
    expect(resetBody).toContain('clearLocalMappings(browserStorage())');
    const page = readFileSync('frontend/src/pages/CbomIngestion.tsx', 'utf8');
    expect(page).toMatch(/submitCbomIngestion\(supplierId, parse\.request\)/);
    const api = readFileSync('frontend/src/cbom/api.ts', 'utf8');
    expect(api).not.toMatch(/local_id|localMapping|\.local\b/);
  });
});
