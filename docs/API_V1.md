# API v1

Contract version **1.5.0** (Phase 03; 1.4.0 = Phase 02) (`CONTRACT_VERSION` in `src/contracts/common.ts`, also returned by `/health`). JSON only (`Content-Type: application/json` on POST and PATCH, else 415). All responses carry `X-Request-Id` (a well-formed incoming one is reused).

## Authentication (Phase 2)
| Route group | Auth |
|---|---|
| `GET /health` | none |
| `POST /api/v1/assess`, `POST /assess` | **none** (Phase 1 compatibility). Stateless, persists nothing; bind to localhost. Adding auth here (`assessment:run`) is a breaking change scheduled with Rahul's adapter. |
| `/api/v1/{suppliers,product-versions,business-services,crypto-assets,graph,evidence,cbom-ingestions,organization,intelligence,migration}/*` and (Phase 03) `/api/v1/{passports,trust,discovery,reassessment,actions,alerts,reports}/*` | `Authorization: Bearer <token>` + explicit permission (`PROTECTED_V1_PATHS` in `src/app.ts`) |

Tokens are local-development API keys (`qsk_` + 43 base64url chars). The server stores only their SHA-256, each bound to `tenant_id`, `org_id`, `principal_id`, `principal_type` and an explicit permission list (optional `expires_at`). That binding is the request's `AccessContext`; bodies may not contain `tenant_id`/`org_id` (strict schemas → 400) and every query is filtered by the caller's tenant + org. No keys configured = every protected request is 401. Keys are refused when `NODE_ENV=production`. Tokens and `Authorization` headers are never logged.

```bash
npm run auth:create-key -- --tenant t-demo --org org-demo --principal dev-1 \
  --permissions graph:read,graph:write,evidence:read,evidence:write,org:admin,plan:read,plan:write,simulation:run   # prints token once; grant only what is needed
export QSHIELD_API_KEYS_FILE=.qshield/api-keys.json TOKEN=<printed token>
```

| Status | code | When |
|---|---|---|
| 401 | `unauthenticated` | missing/malformed/unknown/expired token (`WWW-Authenticate: Bearer`) |
| 403 | `forbidden` | permission missing |
| 404 | `not_found` |
| 409 | `conflict`, `duplicate_edge`, `invalid_transition`, `version_conflict`, `duplicate_artifact`, `verified_record_locked`, `provenance_locked`, `duplicate_request`, `already_revoked`, `relationship_inactive` |
| 410 | `invitation_expired` |
| 422 | `invalid_reference`, `evidence_insufficient`, `invalid_initial_state`, `verification_not_allowed` | not in caller scope (other tenants' ids look identical to missing) |

## GET /health
`200 {"status":"ok","service":"qshield-api","contract_version":"1.5.0"}`

## POST /api/v1/assess  (alias: POST /assess, from contract v0.2)
Request: `{"records":[Record, ...]}` — 1..1000 records, body ≤ `BODY_LIMIT` (default 256kb).

| Field | Req | Rule |
|---|---|---|
| record_id | yes | `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, unique in request |
| component_id | yes | same pattern; may repeat |
| algorithm | yes | `^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$` |
| key_size_bits | no | positive integer |
| curve, purpose | no | same pattern as algorithm |
| evidence_assurance | no | `capability`\|`declared`\|`used`\|`observed`; absent = unknown (never defaulted) |

Unknown fields at any level are rejected. Patterns exclude `/`, `\`, spaces, quotes and code punctuation, so paths and snippets cannot be smuggled in allowed fields.

Response `200`: `{"results":[{record_id, component_id, status, priority, reason, recommended_action}]}`: one per record, in input order. `status` is `assessed | insufficient_data | not_assessed`; `priority` is `low | medium | high | null`. Results come from the deterministic crypto assessment engine (Saibal); its rules, ruleset version and limitations are in [ASSESSMENT_ENGINE.md](ASSESSMENT_ENGINE.md). Example: `fixtures/approved-request.json` → `fixtures/expected-assessment-response.json`. The assessment says nothing about supplier readiness, risk propagation or migration feasibility.

## Graph & evidence API (`/api/v1`, authenticated)
Bodies are the v1 contract schemas **minus `tenant_id`/`org_id`** (server-assigned). Unknown fields → 400. Free-text values resembling file paths, source code, credentials, key material or raw CBOM → 400 `sensitive_content_rejected` (value not echoed). Lists: `?limit=1..100` (default 50) `&offset=0..10000` → `{"data":[...],"page":{"limit","offset","next_offset"}}`.

| Method & path | Permission | Notes |
|---|---|---|
| `POST /suppliers` · `GET /suppliers` · `GET /suppliers/:id` | graph:write / graph:read | `Supplier`; evidence_ids must exist in scope |
| `POST/GET /product-versions`, `GET /product-versions/:id` | same | `SupplierProductVersion`; `supplier_id` must exist (422 `invalid_reference`) |
| `POST/GET /business-services`, `GET /business-services/:id` | same | `BusinessService` |
| `POST/GET /crypto-assets`, `GET /crypto-assets/:id` | same | `CryptographicAsset` (sanitized tokens only); `owner` must exist; `confirmed`/`verified` `evidence_state` needs matching evidence (422 `evidence_insufficient`) |
| `POST /graph/edges` | graph:write | `DependencyEdge`. 201; 409 `conflict` (id) / `duplicate_edge` (same from, to, relation); 422 `invalid_reference` (missing or cross-tenant node/evidence); 400 self-loop or `uses_crypto` → non-asset; 422 `evidence_insufficient` if `evidence_state` is `confirmed`/`verified` without referenced evidence in that state |
| `GET /graph/edges[?node_kind&node_id&direction=in\|out\|both]` | graph:read | paginated |
| `GET /graph/nodes[?kind]` | graph:read | all nodes incl. disconnected and the caller's implicit organization node: `{kind,id,alias}` |
| `GET /graph/nodes/:kind/:id` | graph:read | `{data, edges:{incoming,outgoing}}` |
| `GET /graph/traverse?kind&id&direction=upstream\|downstream[&max_depth=1..20 (5)][&max_nodes=1..1000 (200)][&dependency=mandatory\|optional\|unknown]` | graph:read | BFS; `{root,direction,nodes:[{kind,id,depth}],edges,truncated,limits}` |
| `POST /evidence` | evidence:write | `EvidenceRecord` → `{data, meta:{version, expired}}` |
| `GET /evidence[?subject_kind&subject_id][&state]` · `GET /evidence/:id` | evidence:read | `meta.expired` = past `expires_at`/`review_by` |
| `GET /evidence/:id/history` | evidence:read | append-only versions `{version,change,from_state,to_state,reason,actor_id,at,record}` |
| `POST /evidence/:id/transitions` `{to, reason, expected_version?}` | evidence:write | 409 `invalid_transition` / `version_conflict` |
| `POST /evidence/stale-check` `{as_of?}` | evidence:write | marks expired/past-review evidence `stale` → `{stale_ids}` |

### Registry updates (Phase 01)
`PATCH /suppliers/:id`, `/product-versions/:id`, `/business-services/:id`, `/crypto-assets/:id` (graph:write). The body is a strict **partial** of the entity; `null` clears an optional field; an empty body is 400. `id`, `tenant_id`/`org_id` and the ownership links (`supplier_id` of a product version, `owner` of a crypto asset) cannot be changed (unknown field → 400). Records are never deleted (there is no DELETE), and evidence records and their history are never touched by these routes. → `200 {data}`.

| Rule | Result |
|---|---|
| `evidence_ids` must exist in scope; `confirmed`/`verified` `evidence_state` needs matching evidence | 422 `invalid_reference` / `evidence_insufficient` |
| A `verified` crypto asset: changing its cryptographic facts (`component_id, algorithm, key_size_bits, curve, purpose, evidence_assurance`) or `evidence_state` | 409 `verified_record_locked` (submit new evidence instead) |
| A crypto asset created by a sanitized CBOM ingestion: changing those facts or the state, or removing the ingestion's evidence link | 409 `provenance_locked` (the append-only ingestion record describes exactly those facts) |
| Changing any cryptographic fact of other assets | stored `quantum_risk` and `confidence` are removed (unless supplied in the same request), and the crypto-asset response is `{data, meta:{reassessment_required:true, invalidated_fields}}`. An outdated assessment is never kept silently. |

### Organization profile and migration constraints (Phase 01)
| Method & path | Permission | Notes |
|---|---|---|
| `GET /organization` | graph:read | `{data: Organization, meta:{revision}}`; 404 `organization_not_provisioned` until the organization row exists |
| `PATCH /organization` | **org:admin** | Body (strict): `alias?`, `display_name?`, `sector?`, `migration_budget?`, `migration_deadline?` (null clears) and optional `expected_revision` (409 `version_conflict` if stale). At least one field. `id`, `tenant_id`, `created_at` are immutable (400). Creates the organization row if it is missing. → `{data, meta:{revision}}` |
| `GET /organization/snapshot` | graph:read (+ evidence:read for evidence/CBOM) | Read-only aggregate; see below. Any query parameter → 400 |

**Money.** `migration_budget = {amount_minor, currency}`: an **integer number of minor units** (INR paise, USD/EUR cents, GBP pence; `CURRENCY_MINOR_UNITS`), `0 ≤ amount_minor ≤ 2^53-1`, currency `INR | USD | EUR | GBP`. INR 30 lakh = `{"amount_minor":300000000,"currency":"INR"}`. No floats, no currency conversion. **Deadline.** `migration_deadline` is a real ISO calendar date `YYYY-MM-DD` between 2000-01-01 and 2100-12-31 (2027-02-29 → 400). **Missing ≠ zero:** an absent budget or deadline means "not configured". Existing organizations were not given invented values by the migration; `amount_minor: 0` is a real budget of zero. SQLite stores the document plus CHECK-constrained mirror columns and a `revision` counter (migration v3).

**Snapshot** (`OrganizationSnapshot`, `snapshot_version` 1.0, `mode: "real"`): `organization` (null if not provisioned) and `organization_revision`; `suppliers`, `product_versions`, `business_services`, `crypto_assets`, `dependency_edges` (stored documents, deterministic id order); `evidence {access, items}` and `assessments {access, cbom_ingestions}` (`access: "not_permitted"` and counts null without evidence:read). CBOM entries are sanitized ingestion summaries only (id, supplier, time, evidence id, ruleset version, counts). Never included: the assessment input, CBOM components, file names, source paths, artifact digests, key hashes or credentials. `collections.<name> = {returned, total, truncated}` with at most `limits.per_collection` (500) items each. `analytics` gives each analytic's status: since contract 1.4 (Phase 02) supplier readiness, risk propagation, blast radius, migration blockers, critical path, Impact Simulation and migration optimization are `{status:"available", endpoint}` (computed on demand by that endpoint; the snapshot embeds no computed values), and continuous reassessment is `{status:"not_available", reason:"not_implemented", planned_phase:"03"}`. There is no snapshot write endpoint; data changes only through the per-entity routes.

```bash
curl -s -X PATCH $B/organization -H "$H" -H "$J" -d '{"display_name":"Demo Bank","migration_budget":{"amount_minor":300000000,"currency":"INR"},"migration_deadline":"2027-03-29"}'
curl -s $B/organization/snapshot -H "$H"
curl -s -X PATCH $B/suppliers/s1 -H "$H" -H "$J" -d '{"tier":2}'
```

### Quantum intelligence (Phase 02, read-only, `graph:read` + `evidence:read`)
Methodology: `docs/QUANTUM_INTELLIGENCE_ENGINE.md`. All results `mode:"real"`, computed on request, deterministic; unknown query parameters → 400.

| Method & path | Notes |
|---|---|
| `GET /intelligence/crypto-inventory` | Every crypto asset assessed by the existing engine, with provenance (`cbom_ingestion` / `engine_on_registry_facts` / `none`), evidence freshness and confidence → `CryptoInventoryReport` |
| `GET /intelligence/supplier-readiness[/:id]` | Readiness class, score (documented formula), migration risk, evidence confidence, coverage, counts, commitment, actions, explanation → `SupplierReadinessList` / report (404 if not in scope) |
| `GET /intelligence/risk[?kind=]` | Propagated risk per node with worst path, uncertainty, cycles → `RiskPropagationReport` |
| `GET /intelligence/blast-radius?kind=supplier\|product_version\|crypto_asset&id=` | Modeled downstream impact (`modeled:true`, not an observed incident) → `BlastRadiusReport` |
| `GET /intelligence/migration-blockers[?plan_id=]` | Detected blockers (stable ids); `plan_id` also needs `plan:read` → `MigrationBlockerReport` |

### Migration planning, schedule, simulation, optimization (Phase 02)
Methodology and assumptions: `docs/MIGRATION_ENGINE.md`. Money = integer minor units in the plan currency (other currency → 422 `currency_mismatch`, no FX). Durations = integer elapsed calendar days.

| Method & path | Permission | Notes |
|---|---|---|
| `POST /migration/plans`, `GET /migration/plans`, `GET /migration/plans/:id` | plan:write / plan:read | `PlanningPlan`; list is paged |
| `PATCH /migration/plans/:id` | plan:write | strict partial incl. `baseline_selections`, optional `expected_revision` (409 `version_conflict`) |
| `POST/GET /migration/plans/:id/tasks`, `PATCH /migration/tasks/:id` | plan:write / plan:read | predecessors in the same plan (422 `invalid_reference`), cycles → 422 `dependency_cycle`, limits → 422 `limit_exceeded`; no delete (status `cancelled`) |
| `POST/GET /migration/plans/:id/alternatives`, `PATCH /migration/alternatives/:id` | plan:write / plan:read | per-task duration/cost deltas grouped by `decision_id` |
| `POST/GET /migration/commitments` | plan:write / plan:read | supplier commitments as claims (`claimed`/`unknown`/`inferred`; else 422 `invalid_initial_state`) |
| `GET /migration/plans/:id/schedule` | plan:read | baseline `PlanEvaluation` (CPM, feasibility, variances, issues, explanation) |
| `POST /migration/plans/:id/simulate` | simulation:run + plan:read + graph:read + evidence:read | `SimulationRequest` → `SimulationResult`; `persisted:false`, never writes |
| `POST /migration/plans/:id/optimize` | same | optional `{budget?, deadline?}` → `OptimizationResult` with disclosed search boundary |

```bash
curl -s $B/migration/plans/plan-foray-pqc/schedule -H "$H"
curl -s -X POST $B/migration/plans/plan-foray-pqc/simulate -H "$H" -H "$J" -d '{"alternative_selections":{"dec-helix-ledger":"alt-helix-upgrade"}}'
curl -s -X POST $B/migration/plans/plan-foray-pqc/optimize -H "$H" -H "$J" -d '{}'
```

### Phase 03: Quantum Readiness Passport, supplier trust, discovery, reassessment, operations

All routes below are authenticated and tenant-scoped like the rest of v1. New permissions: `passport:issue`,
`passport:verify`, `passport:revoke`, `supplier:invite`, `supplier:respond`, `evidence:share`, `discovery:request`.
Methodology, trust model and limitations: `docs/FINAL_IMPLEMENTATION_REPORT.md`.

**Quantum Readiness Passport.** Signed with Ed25519 through `node:crypto` (ML-DSA-65 only if the runtime supports it
and the operator provisions such a key). The signature covers the JCS (RFC 8785) canonical form of every field except
`signature` and `revocation`. Signing keys are loaded from `QSHIELD_PASSPORT_SIGNING_KEY_FILE`; trusted public keys
from `QSHIELD_PASSPORT_TRUST_FILE`. Without a signing key, issuance is 503 `passport_signing_unavailable`.

| Method & path | Permission | Notes |
|---|---|---|
| `POST /passports` | passport:issue + graph:read + evidence:read | `{supplier_id, product_version_id, validity_days? (1..365, default 90)}` → `{data: QuantumPassport, meta}` 201; the summary is computed from the stored assessment, never supplied; 422 `insufficient_information` if nothing is assessed |
| `GET /passports`, `GET /passports/:id` | passport:verify | own passports (paged; `?supplier_id`); 404 across scopes |
| `GET /passports/trust-store` | passport:verify | signing key id/alg availability, supported algorithms and trusted **public** keys only |
| `POST /passports/verify` | passport:verify | `{passport}` → `PassportVerificationResult`: `valid`, `invalid_signature`, `untrusted_issuer`, `expired`, `not_yet_valid`, `revoked`, `unsupported_algorithm`, `malformed`, `unsigned`, or `revocation_unknown` (a foreign passport whose revocation state this workspace cannot see) |
| `POST /passports/:id/revoke` | passport:revoke | `{reason}`; append-only revocation; 409 `already_revoked` |

**Supplier trust network (enterprise side).**

| Method & path | Permission | Notes |
|---|---|---|
| `POST /trust/invitations` | supplier:invite | `{supplier_id, requested_permissions?, expires_in_days? (1..30, default 14), note?}` → 201 `{data, invitation_code, notice}`; the `qsi_` code is shown **once**, only its SHA-256 is stored; 422 `self_invitation` |
| `GET /trust/invitations`, `POST /trust/invitations/:id/revoke` | supplier:invite | codes are never listed |
| `POST /trust/evidence-requests`, `GET /trust/evidence-requests` | supplier:invite | `{invitation_id, requested_kinds (1..10), purpose (migration_assessment \| passport_issuance \| due_diligence), due?, note?}` on an accepted relationship (403 `relationship_inactive`); 409 `duplicate_request` for an identical open request |
| `GET /trust/grants/received` | evidence:read | grants issued to this organization |
| `GET /trust/grants/:id/evidence` | evidence:read | `SharedEvidencePackage`: exactly the approved evidence (and passports), with no subject ids, tenant or org; 403 `grant_revoked` / `grant_expired` afterwards |

**Supplier trust network (supplier side).**

| Method & path | Permission | Notes |
|---|---|---|
| `POST /trust/invitations/accept`, `POST /trust/invitations/decline` | supplier:respond | `{code}`; 410 `invitation_expired`; 404 for unknown or reused codes |
| `GET /trust/relationships` | supplier:respond | accepted relationships of this organization |
| `GET /trust/inbox/evidence-requests` | supplier:respond | requests addressed to this organization |
| `POST /trust/inbox/evidence-requests/:id/preview` | supplier:respond + evidence:share | `{evidence_ids, passport_ids?, expires_in_days (1..90)}` → the **exact** package the enterprise would receive; writes nothing |
| `POST /trust/inbox/evidence-requests/:id/approve` | supplier:respond + evidence:share | same body → 201 consent record + grant; only kinds the request asked for (422 `out_of_requested_scope`); only active passports (422 `passport_not_active`) |
| `POST /trust/inbox/evidence-requests/:id/decline` | supplier:respond | `{reason}` |
| `GET /trust/grants/issued`, `POST /trust/grants/:id/revoke` | evidence:share | revocation takes effect for every later retrieval |
| `GET /trust/history?entity=&id=` | any of supplier:invite, supplier:respond, evidence:share | append-only status history visible to both parties of the object |

**Authorized discovery and scanner import.** QShield never scans or probes networks; it imports reports.

| Method & path | Permission | Notes |
|---|---|---|
| `GET /discovery/adapters` | discovery:request | CycloneDX 1.6 import `available`; CryptoDrishti direct connector and active network discovery `not_connected` |
| `POST /discovery/authorizations`, `GET /discovery/authorizations`, `POST /discovery/authorizations/:id/revoke` | discovery:request (+ graph:read to create) | `{id, supplier_ids (1..50), sources, expires_in_days (1..365), attestation: true, statement?}`; stored with a consent record |
| `POST /discovery/imports` | discovery:request + graph:write + evidence:write | `{id, authorization_id, supplier_id, source, report}`: the sanitized CBOM request produced in the browser; refused without an active authorization covering the supplier and source (403 `discovery_not_authorized`, unknown id 422 `invalid_reference`); goes through the existing CBOM ingestion and assessment engine; duplicate artifact → job `failed` + 409 |
| `GET /discovery/jobs` | discovery:request | job status, imported counts and provenance |

**Continuous reassessment, actions, alerts, report** (`graph:read` + `evidence:read`).

| Method & path | Notes |
|---|---|
| `GET /reassessment/runs` | recent runs (≤ 200 kept per organization), each with trigger, readiness/blocker/plan snapshot and the differences from the previous run |
| `POST /reassessment/run` | `{stale_check?: boolean}` manual run; `stale_check` also needs evidence:write |
| `GET /actions` | `ActionList` derived from blockers, evidence state, plan feasibility and passports; each with entity, reason, priority and source |
| `GET /alerts` | `AlertList`: local evidence-driven alerts; `advisory_feed.connected` is always `false` (no external feed) |
| `GET /reports/migration-decision` | `MigrationDecisionReport`: organization, constraints, inventory, readiness, blockers, critical path, simulated alternatives and recommendation, passports, assumptions and limitations; sections the key may not read are reported `not_permitted` |

### CBOM ingestion (Phase 2.2, Rahul)
The browser parses the CBOM locally and sends only an approved, sanitized request; the raw CBOM is never accepted (400 `raw_cbom_not_accepted`). Details: [CBOM_INGESTION.md](CBOM_INGESTION.md).

| Method & path | Permission | Notes |
|---|---|---|
| `POST /suppliers/:id/cbom-ingestions` | graph:write + evidence:write | `CbomIngestionRequest` for an existing supplier in scope → 201 `CbomIngestion` (creates `sanitized_cbom` evidence and supplier-owned crypto assets as `claimed`); 409 `duplicate_artifact` when the same artifact was already ingested under the current ruleset |
| `GET /suppliers/:id/cbom-ingestions` | graph:read + evidence:read | paginated, newest first |
| `GET /suppliers/:id/crypto-inventory[?ingestion_id]` | graph:read + evidence:read | the supplier's declared inventory (latest ingestion, or the one named) |
| `GET /cbom-ingestions/:id` | graph:read + evidence:read | one ingestion; 404 if not in scope |

A CBOM is a supplier **declaration** (`claimed`), not proof of deployment or absence.

**Edge direction.** Orient edges *dependent → dependency* (e.g. service `depends_on` product). `upstream` follows from→to (what the root depends on); `downstream` follows to→from (what depends on the root). Every node is visited once (cycles terminate); `truncated` is true when depth/node limits cut the walk. Stored `evidence_state` values are returned unchanged (never promoted); no edges are inferred. No risk propagation or critical path (Saibal).

**Evidence rules.** Submitted state ∈ `unknown, inferred, claimed, observed, confirmed`; `verified`, `stale`, `contradictory` are lifecycle-only, and `verification` cannot be self-asserted. Allowed transitions:

| from | to |
|---|---|
| unknown | inferred, claimed, observed, stale |
| inferred | claimed, observed, contradictory, stale |
| claimed | confirmed, observed, verified, contradictory, stale |
| observed | confirmed, verified, contradictory, stale |
| confirmed | verified, contradictory, stale |
| verified | contradictory, stale |
| contradictory | claimed, observed, confirmed, verified, stale |
| stale | claimed, observed, confirmed, verified |

`→ verified` must be done by a principal independent of the submitter (not the version-1 actor, not `principal_type: supplier`; else 403 `verification_not_independent`) and records `verification.verified_by` and `verified_at`. `qshield_inference` evidence can never become confirmed/verified. Submitting evidence with `contradicts:[ids]` marks it and the referenced records `contradictory`. `supersedes`/`contradicts` must reference evidence in scope. Each change publishes `supplier_evidence_update` (see Architecture).

```bash
B=http://127.0.0.1:3000/api/v1; H="Authorization: Bearer $TOKEN"; J='Content-Type: application/json'
curl -s -X POST $B/suppliers -H "$H" -H "$J" -d '{"id":"s1","alias":"Supplier A"}'
curl -s -X POST $B/suppliers -H "$H" -H "$J" -d '{"id":"s2","alias":"Supplier B","tier":2}'
curl -s -X POST $B/product-versions -H "$H" -H "$J" -d '{"id":"p1","supplier_id":"s1","product_alias":"Gateway","version":"2.1"}'
curl -s -X POST $B/business-services -H "$H" -H "$J" -d '{"id":"svc","alias":"Checkout","business_impact":{"level":"high"}}'
curl -s -X POST $B/graph/edges -H "$H" -H "$J" -d '{"id":"e1","from":{"kind":"business_service","id":"svc"},"to":{"kind":"product_version","id":"p1"},"relation":"depends_on","dependency":"mandatory","evidence_state":"claimed"}'
curl -s -X POST $B/graph/edges -H "$H" -H "$J" -d '{"id":"e2","from":{"kind":"product_version","id":"p1"},"to":{"kind":"supplier","id":"s2"},"relation":"depends_on","dependency":"optional","evidence_state":"inferred"}'
curl -s "$B/graph/traverse?kind=business_service&id=svc&direction=upstream&max_depth=5" -H "$H"
curl -s -X POST $B/evidence -H "$H" -H "$J" -d '{"id":"ev1","subject":{"kind":"product_version","id":"p1"},"kind":"supplier_attestation","state":"claimed","source":{"type":"supplier"},"collected_at":"2026-11-01T00:00:00Z","confidence":{"level":"medium"},"verification":{"status":"unverified"},"review_by":"2027-06-01"}'
curl -s -X POST $B/evidence/ev1/transitions -H "$H" -H "$J" -d '{"to":"verified","reason":"independent audit","expected_version":1}'
curl -s $B/evidence/ev1/history -H "$H"
curl -s -X POST $B/evidence/stale-check -H "$H" -H "$J" -d '{}'
```

## Errors
`{"error":{"code","message","request_id","issues?":[{"path","reason"}]}}` — submitted values and unknown key names are never echoed or logged.

| Status | code |
|---|---|
| 400 | `validation_failed`, `invalid_json`, `raw_cbom_not_accepted`, `sensitive_content_rejected` |
| 401 / 403 | `unauthenticated` / `forbidden`, `verification_not_independent`, `relationship_inactive`, `grant_revoked`, `grant_expired`, `discovery_not_authorized` |
| 404 | `not_found` |
| 404 | `organization_not_provisioned` (GET /organization) |
| 409 | `conflict`, `duplicate_edge`, `invalid_transition`, `version_conflict`, `duplicate_artifact`, `verified_record_locked`, `provenance_locked` |
| 422 | `invalid_reference`, `evidence_insufficient`, `invalid_initial_state`, `verification_not_allowed`, `currency_mismatch`, `dependency_cycle`, `limit_exceeded`, `self_invitation`, `out_of_requested_scope`, `passport_not_active`, `insufficient_information` |
| 413 | `payload_too_large` |
| 415 | `unsupported_media_type` (multipart, form, text, missing type) |
| 500 | `assessment_failed` (rule threw / invalid rule output), `internal_error` |
| 501 / 503 | `active_discovery_unavailable` / `passport_signing_unavailable` |
