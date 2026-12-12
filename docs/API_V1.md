# API v1

JSON only (`Content-Type: application/json` on POST, else 415). All responses carry `X-Request-Id` (a well-formed incoming one is reused).

## Authentication (Phase 2)
| Route group | Auth |
|---|---|
| `GET /health` | none |
| `POST /api/v1/assess`, `POST /assess` | **none** (Phase 1 compatibility). Stateless, persists nothing; bind to localhost. Adding auth here (`assessment:run`) is a breaking change scheduled with Rahul's adapter. |
| `/api/v1/{suppliers,product-versions,business-services,crypto-assets,graph,evidence}/*` | `Authorization: Bearer <token>` + explicit permission |

Tokens are local-development API keys (`qsk_` + 43 base64url chars). The server stores only their SHA-256, each bound to `tenant_id`, `org_id`, `principal_id`, `principal_type` and an explicit permission list (optional `expires_at`). That binding is the request's `AccessContext`; bodies may not contain `tenant_id`/`org_id` (strict schemas → 400) and every query is filtered by the caller's tenant + org. No keys configured = every protected request is 401. Keys are refused when `NODE_ENV=production`. Tokens and `Authorization` headers are never logged.

```bash
npm run auth:create-key -- --tenant t-demo --org org-demo --principal dev-1 \
  --permissions graph:read,graph:write,evidence:read,evidence:write   # prints token once
export QSHIELD_API_KEYS_FILE=.qshield/api-keys.json TOKEN=<printed token>
```

| Status | code | When |
|---|---|---|
| 401 | `unauthenticated` | missing/malformed/unknown/expired token (`WWW-Authenticate: Bearer`) |
| 403 | `forbidden` | permission missing |
| 404 | `not_found` |
| 409 | `conflict`, `duplicate_edge`, `invalid_transition`, `version_conflict` |
| 422 | `invalid_reference`, `evidence_insufficient`, `invalid_initial_state`, `verification_not_allowed` | not in caller scope (other tenants' ids look identical to missing) |

## GET /health
`200 {"status":"ok","service":"qshield-api","contract_version":"1.0.0"}`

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

Response `200`: `{"results":[{record_id, component_id, status, priority, reason, recommended_action}]}` — one per record, input order. Phase 1: `not_assessed`, `null`, `"Assessment rules are pending."`, `null`.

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
| 401 / 403 | `unauthenticated` / `forbidden`, `verification_not_independent` |
| 404 | `not_found` |
| 409 | `conflict`, `duplicate_edge`, `invalid_transition`, `version_conflict` |
| 422 | `invalid_reference`, `evidence_insufficient`, `invalid_initial_state`, `verification_not_allowed` |
| 413 | `payload_too_large` |
| 415 | `unsupported_media_type` (multipart, form, text, missing type) |
| 500 | `assessment_failed` (rule threw / invalid rule output), `internal_error` |
