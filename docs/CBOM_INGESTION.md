# CBOM ingestion (Phase 2.2)

Supplier-linked cryptographic inventory from a CycloneDX 1.6 JSON CBOM, assessed by the existing engine
(`docs/ASSESSMENT_ENGINE.md`). Journey: **select supplier → parse the CBOM locally → review and approve the exact
sanitized payload → submit → the server assesses and stores → view the supplier's inventory**.

## Privacy model: the raw CBOM never leaves the browser

The architecture (`docs/ARCHITECTURE.md`) keeps raw CBOMs client-side. So parsing happens in the browser:

| Where | What happens |
|---|---|
| Browser: `frontend/src/cbom/cyclonedx.ts` | Validates the file, computes SHA-256 over the **exact file bytes** (Web Crypto), extracts algorithm components, and builds the sanitized `CbomIngestionRequest`. The user sees the exact JSON and must approve it. |
| Server: `POST /api/v1/suppliers/:id/cbom-ingestions` | Validates the sanitized request (strict Zod, privacy guard), normalises each component to an `AssessmentRecord`, runs the existing engine, stores evidence, crypto assets and the ingestion record. |

Never sent: the raw document; metadata; names of non-cryptographic components; component versions, descriptions
and properties; `bom-ref` values (only their SHA-256 is sent, so results can be matched back locally); certificate
and protocol details; `relatedCryptoMaterialProperties` (its `value` is never read). The file name is reduced to a
basename of `[A-Za-z0-9._-]`.

**Integrity limitation.** The server never receives the bytes, so it records the digest as `client_computed` and
cannot re-verify it. The digest identifies the artifact for duplicate detection and audit; it says nothing about the
truth of the supplier's declarations. The CBOM is **not** independently verified.

## Supported input

- CycloneDX **1.6**, **JSON** only (`.json` / `.cdx.json`; media type empty, `application/json`,
  `application/vnd.cyclonedx+json` or `text/json`). XML, other versions, SPDX and arbitrary JSON are rejected.
- Limits: 5 MB file, 20,000 components in total, 500 algorithm components and 1,000 other cryptographic entries per
  ingestion, nesting depth 8 (deeper entries are reported as `depth_limit`).
- Rejected before parsing: empty files, binary content (ZIP, PE, ELF, PDF, gzip, Mach-O signatures, NUL bytes),
  invalid UTF-8, documents that do not start with `{`. A UTF-8 BOM is accepted.
- Validation is structural, not full JSON-Schema validation: `bomFormat === "CycloneDX"`, `specVersion === "1.6"`,
  `components` is an array, each component has a string `type` and non-empty `name`.

## Extraction

Walks `components` recursively. For each `type: "cryptographic-asset"`:

| Case | Result |
|---|---|
| `cryptoProperties.assetType: "algorithm"` | Extracted (below) |
| `certificate`, `protocol` | Reported as `unsupported_asset_type`; not assessed |
| `related-crypto-material` | Reported (`key_material_not_read` for private/secret keys, seeds, passwords, credentials, tokens, shared secrets); `value` never read |
| No `cryptoProperties` / no `assetType` / unknown `assetType` | Reported (`missing_crypto_properties` / `missing_asset_type` / `unsupported_asset_type`) |
| Name not a safe token after replacing spaces and `/` with `-` | Reported as `invalid_algorithm_name` |

No cryptographic entry is silently dropped: each one is either extracted or listed in `unparsed`.

Extracted fields: `name` (the algorithm identifier), `primitive`, `parameterSetIdentifier`, `curve`, `mode`,
`cryptoFunctions`, `oid`, `nistQuantumSecurityLevel`, `classicalSecurityLevel`. Values outside the CycloneDX 1.6
enumerations or token rules are dropped **with a warning**, never guessed.

## Normalisation into the engine (`src/services/cbomIngestion.ts`)

| CBOM field | Assessment input |
|---|---|
| `name` | `algorithm` |
| `curve` | `curve` |
| `parameterSetIdentifier` | PQC families (ML-KEM, ML-DSA, SLH-DSA, LMS/XMSS, non-final PQC): parameter set via `curve`. Numeric otherwise: `key_size_bits`. EC families without a declared curve: `curve`. Anything else: unused, warning `parameter_set_not_used`. |
| `primitive` | `purpose`: signature → digital_signature; kem → key_encapsulation; key-agree → key_agreement; pke, block-cipher, stream-cipher, ae → encryption; hash, xof → hashing; mac → mac. drbg, kdf, combiner, other, unknown → no purpose, warning `primitive_not_mapped`. |
| (always) | `evidence_assurance: "declared"` |

Classification, priority and explanations come only from the engine; the ingestion service has no crypto rules.
The stored result is exactly what `POST /api/v1/assess` returns for the stored `assessment_input`.

Not assessed (warnings or documented gaps): `mode` (except an `ecb_mode_declared` warning), `padding`,
`cryptoFunctions`, `oid`, certification and execution environment. A declared `nistQuantumSecurityLevel` is never
used for classification; if it contradicts the engine (level > 0 on a quantum-vulnerable algorithm, or 0 on a
standardised PQC algorithm), warning `declared_quantum_level_conflicts`.

## What a CBOM ingestion establishes

| Claim | Established? |
|---|---|
| The supplier declared these algorithms | Yes (`evidence_state: claimed`, `evidence_assurance: declared`) |
| The algorithms are deployed or used | **No.** A declaration is not proof of deployment. |
| The implementation is correct or verified | **No.** `verification.status: unverified` |
| Absent algorithms are absent | **No.** An incomplete inventory is not evidence of safety. |

No confidence percentages are produced. Evidence confidence is stored as `unknown`.

## Storage

One ingestion writes, in a single transaction:

1. **Evidence** (`EvidenceRecord`): kind `sanitized_cbom`, subject the supplier, state `claimed`, source `supplier`,
   `content_sha256` = artifact digest, confidence `unknown`, verification `unverified`. It goes through the existing
   evidence lifecycle (append-only history, `supplier_evidence_update` event after commit).
2. **Crypto assets** (`CryptographicAsset`), one per extracted component, owned by the supplier, `evidence_state:
   claimed`, linked to the evidence record.
3. **Ingestion record** in `cbom_ingestions` (migration v2): artifact provenance, summary counts, per-component
   results, unparsed entries, warnings, ruleset id/version and standards-status date.

**Why migration v2 was needed.** The strict `EvidenceRecord` and `CryptographicAsset` contracts cannot hold the
ingestion summary, per-component results or warnings, and adding fields to them would change existing contracts.
The new table is additive, tenant-scoped (`(tenant_id, org_id, id)` key, FK to the supplier in the same scope),
JSON-validated and append-only (no-update and no-delete triggers). Rollback for a local database:
`DROP TABLE cbom_ingestions; DELETE FROM schema_migrations WHERE version = 2;`.

**History and duplicates.** Ingestions are never replaced: each new artifact adds a row and the inventory endpoint
serves the newest (or one named with `?ingestion_id=`). The same artifact digest for the same supplier under the same
ruleset version returns 409 `duplicate_artifact`. After an engine rule change (new `ASSESSMENT_RULESET.version`), the
same artifact can be ingested again and both assessments are kept.

## API

See `docs/API_V1.md` ("CBOM ingestion"). All endpoints need a bearer API key; writing needs `graph:write` and
`evidence:write`, reading `graph:read` and `evidence:read`. Suppliers outside the caller's tenant and organisation
are indistinguishable from missing ones (404). Supplier and organisation ids are never taken from the payload.

## Frontend (`/inventory/cbom`)

- **Live mode:** enter an API key (kept in memory for the tab only, never stored), select an existing supplier
  (Qshield does not create suppliers from a CBOM), choose a file, review counts and the exact payload, approve,
  submit. Summary counts and results shown after submission come only from the backend response.
- **Local development auth proxy (optional):** start the dev server with `QSHIELD_DEV_TOKEN_FILE=<file holding a
  local-dev key>` (and optionally `QSHIELD_DEV_API_TARGET`, default `http://127.0.0.1:3000`). The Vite dev server then
  forwards `/qshield-dev-api/api/v1/*` to the API and adds the key itself, so the page connects without a key prompt
  and the key never reaches the browser. Requests from other origins (`Origin` / `Sec-Fetch-Site` checks) and paths
  outside `/api/v1/` get 403. It exists only in `vite` dev mode, never in production builds (`vite.config.ts`; do not add a
  `vite.config.js`, because Vite loads it before the `.ts` file — a stale copy previously disabled this proxy).
- **Demo mode:** local parsing and payload preview only. Nothing is submitted or assessed, and no results are
  simulated.
- The "Local CBOM preview" privacy setting disables parsing, as on the inventory page.

## Demo fixture

`fixtures/cbom/demo-supplier-cbom.cdx.json` is **fictional test and demo data**, labelled as such in its metadata. It
includes RSA-2048 (nested), ECDSA P-256, ML-KEM-768, ML-DSA-65, AES-128-GCM, AES without a key size, SHA-256, the
X25519MLKEM768 hybrid, Blowfish (unknown to the engine before crypto ruleset 2.2.0; since 2.2.0 a classically weak legacy
cipher), a certificate and a private-key reference without a value.

## Limitations and next steps

- Digest is client-computed (above); a server-side upload path would need a separate privacy decision.
- The sanitized request is subject to the API body limit (`config.bodyLimit`, default 256 KB); a CBOM near the
  500-component cap with many warnings can exceed it and is rejected with 413 `payload_too_large`.
- No CycloneDX XML; no full JSON-Schema validation; certificates and protocols (cipher suites) are not assessed yet.
- The API key entry is a local-dev mechanism; production needs the identity provider (see `docs/ROADMAP.md`).
- The frontend has no component test runner; its pure logic (`cyclonedx.ts`, `viewModel.ts`) is tested by the
  backend suite (`tests/cbomIngestion.test.ts`).
- Next phase: risk leaderboard across suppliers and dependency impact using the stored supplier-owned assets.

## Local source mapping (browser-only)

`parseCycloneDxCbom()` (`frontend/src/cbom/cyclonedx.ts`) returns, next to the sanitized request, a `local` list with one
entry per `cryptographic-asset` component, in the parser's pre-order traversal:

| Field | Meaning |
|---|---|
| `local_id` | `component-01`, `component-02`, … (3+ digits when a file has 100 or more). Sequential, so unique per file and identical for identical bytes. |
| `source_path` | JSON path in the original file (e.g. `components.0.components.0`); the same value the backend returns on each inventory result. |
| `display_name`, `bom_ref`, `version` | As declared in the file. A missing bom-ref or version stays absent; `bom_ref_duplicate` flags a bom-ref used more than once. A component without a name makes the file invalid (CycloneDX requires it), so no name is invented. |
| `disposition` | `extracted` (sent as an algorithm entry) or `not_extracted` (reported in `unparsed`, with `unparsed_reason`). |
| `algorithm`, `primitive`, `parameter_set`, `curve`, `mode` | The sanitized values exactly as included in the request (extracted entries only). |

Entries cut off by the depth limit are not inspected, so they have no local ID (they remain in `unparsed`).

**Never sent.** `local` is not part of `CbomIngestionRequest`; the backend's strict schema rejects a `local_id` field. Local
IDs are display labels only: the server's `record_id`, `component_id` and asset IDs (`cbom-<uuid>`) are unchanged.

**Matching.** The CBOM page shows the mapping table and matches rows to the shown ingestion's results by `source_path`,
only when that ingestion's `artifact.sha256` equals the file's SHA-256 (`localMappingRows`, `frontend/src/cbom/viewModel.ts`).

**Optional on-device persistence** (`frontend/src/cbom/localMapping.ts`). Saving is an explicit action ("Save mapping in
this browser"). Each file is stored in `localStorage` under `qshield:cbom-mapping:<file SHA-256>` as
`{ format_version, sha256, file_name?, saved_at, entries }`, where `entries` holds only the fields above. The raw CBOM bytes,
key material, certificate contents and API keys are never stored. At most 20 files are kept (oldest evicted); stored data is
re-validated on read; quota or disabled-storage errors are reported, not thrown. Saved mappings are removed by "Clear saved
mappings" on the CBOM page or by "Reset demo data" in Privacy Settings. After a reload, selecting a supplier whose latest
ingestion has a saved mapping shows that mapping without re-reading the file.
