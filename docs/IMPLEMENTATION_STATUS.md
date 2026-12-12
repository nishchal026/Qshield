# QShield V2 — Implementation Status (Phase 00 baseline)

Baseline: branch `development/qshield-v2` at `065e9d1` plus the Phase 00 fixes in `docs/BASELINE_VALIDATION.md`.
Status comes from reading the source and from tests and smoke checks actually run on 2026-12-12. A UI page or an
interface on its own is **not** counted as a working feature.

## Status legend

| Status | Meaning |
|---|---|
| **Implemented and tested** | Working code with automated tests that ran and passed in Phase 00 |
| **Implemented, unverified** | Working code without automated tests (may have been smoke-checked by hand) |
| **Partial** | Some of the feature works; important parts are missing |
| **Mock / synthetic** | Uses fictional data or heuristics only, labelled as demo; no real calculation |
| **Not implemented** | Only a contract schema or interface exists, or nothing |
| **Blocked** | Cannot go further until another module is built |

## Summary

| Area | Status |
|---|---|
| API foundation, validation, error handling | Implemented and tested |
| AuthN/AuthZ (local-dev API keys) and tenant isolation | Implemented and tested (dev-grade identity only) |
| SQLite persistence and migrations | Implemented and tested |
| Dependency graph storage and traversal | Implemented and tested (structure only, no risk) |
| Evidence lifecycle | Implemented and tested |
| Event bus | Implemented and tested (in-memory, no subscribers) |
| Cryptographic assessment engine | Implemented and tested |
| CBOM ingestion (browser parse → sanitized → server assess/store) | Implemented and tested |
| Supplier readiness, risk propagation, critical path, Impact Simulation, optimization | **Not implemented** in the backend; frontend shows **mock** versions |
| Quantum Passport sign/verify/revoke | Not implemented (frontend mock) |
| Supplier invitations, evidence requests and grants, consent | Not implemented (contracts only) |
| External discovery | Not implemented (frontend mock) |
| Continuous reassessment, threat advisories | Not implemented |
| Frontend live mode beyond `/assess` and CBOM | Not implemented (live snapshot throws "pending") |

## Feature matrix — backend

| Feature | Status | Source | Endpoints | Frontend integration | Tests | Known limitations | Remaining work | Depends on |
|---|---|---|---|---|---|---|---|---|
| Health check | Implemented and tested | `src/routes/health.ts` | `GET /health` | Live adapter `getHealth` (not shown on any page) | `tests/health.test.ts` (3) | Returns `contract_version` 1.2.0; `docs/API_V1.md` still says 1.0.0 | Fix the doc | — |
| Request pipeline (request id, security headers, CORS allowlist, JSON-only, body limit, safe errors) | Implemented and tested | `src/app.ts`, `src/middleware/{requestContext,jsonOnly,errors,logger}.ts` | all | n/a | `assess.test.ts`, `health.test.ts`, `auth.test.ts` | CORS allows only `GET, POST` (no PUT/PATCH/DELETE yet) | Extend methods when update/delete endpoints arrive | — |
| Sanitized assessment API | Implemented and tested | `src/routes/assess.ts`, `src/services/assessmentService.ts`, `src/contracts/assessment.ts` | `POST /api/v1/assess`, `POST /assess` (v0.2 alias) | `realAdapter.assessRecords` (used by Quantum Passport page in live mode); mock returns `not_assessed` | `assess.test.ts` (45) | **Unauthenticated** by design; stateless; 1..1000 records | Optional `assessment:run` auth (breaking, needs team agreement) | Crypto engine |
| Cryptographic assessment engine (classification, security basis, hybrids, conflicts, evidence assurance, priority, explanations, NIST lifecycle) | Implemented and tested | `src/rules/assessRecord.ts`, `src/rules/crypto/{catalog,engine}.ts` | via `/assess` and CBOM ingestion | Results shown on CBOM page (live) | `cryptoEngine.test.ts` (222) | One record at a time; no cross-record conflict detection; LMS/XMSS parameter sets not validated; static dated lifecycle (`STANDARDS_STATUS_AS_OF` 2026-12-12); `security_basis` not on the wire | Cross-record and component-level aggregation; expose `security_basis` additively | — |
| Local-dev API key authentication | Implemented and tested | `src/auth/apiKeys.ts`, `src/middleware/auth.ts`, `scripts/create-api-key.ts` | all protected v1 paths | CBOM page: key entered and kept in memory, or Vite dev auth proxy | `auth.test.ts` (15) | Dev-only; refused in production; no identity provider, sessions, rotation or audit log | Production identity provider (Phase 09/10) | — |
| Authorization (explicit permissions) | Implemented and tested | `src/services/accessControl.ts`, `requirePermission` | protected v1 paths | — | `auth.test.ts`, `graph.test.ts`, `evidence.test.ts`, `cbomIngestion.test.ts` | Only `graph:*` and `evidence:*` are enforced; the other 12 permissions in `PermissionSchema` are unused; no resource-level checks (`AccessControl.authorize` ignores the resource) | Enforce new permissions as features land | — |
| Tenant isolation | Implemented and tested | `src/repositories/common.ts` (`scope`), every repository query | all protected v1 | — | cross-tenant tests in `graph`, `evidence`, `cbomIngestion` suites; smoke-tested | Relies on correct scoping in each query (no row-level security in SQLite) | Keep cross-tenant tests mandatory for new tables | Auth |
| SQLite persistence and migrations | Implemented and tested | `src/db/database.ts` | — | — | `persistence.test.ts` (5) | Single-process `DatabaseSync` (synchronous); 2 migrations (v1 core, v2 `cbom_ingestions`) | Migrations for new entities (orgs, plans, passports…) | — |
| Organization entity | Partial | `ensureOrganization` in `sqliteGraphRepository.ts` | none (implicit org node in `/graph/nodes`) | Onboarding page is mock (localStorage) | indirect | No create/read/update API; budget and deadline have no backend home | Phase 01 | Auth |
| Supplier / product version / business service / crypto asset registry | Implemented and tested (create + read) | `src/repositories/sqliteGraphRepository.ts`, `src/routes/v1/graph.ts` | `POST/GET /api/v1/{suppliers,product-versions,business-services,crypto-assets}`, `GET …/:id` | Only `GET /suppliers` (CBOM page supplier picker) | `graph.test.ts` (12) | **No update or delete**; frontend domain model (camelCase, `name`, `budgetUsd`…) does not match backend contracts (snake_case, `alias`, …) | Update endpoints, mapping layer, live snapshot | Auth |
| Dependency graph (typed edges, bounded BFS traversal) | Implemented and tested | `sqliteGraphRepository.ts`, `routes/v1/graph.ts` | `POST/GET /api/v1/graph/edges`, `GET /graph/nodes[/:kind/:id]`, `GET /graph/traverse` | Not used (Digital Twin page is mock) | `graph.test.ts` | Structure only: no risk propagation, inference or critical path; no edge update or delete | Phase 04 | — |
| Evidence lifecycle (state machine, optimistic versioning, append-only history, stale detection, contradiction, independent verification) | Implemented and tested | `src/repositories/sqliteEvidenceLifecycle.ts`, `src/routes/v1/evidence.ts` | `POST/GET /api/v1/evidence`, `GET /evidence/:id[/history]`, `POST /evidence/:id/transitions`, `POST /evidence/stale-check` | Not used (Evidence Requests page is mock) | `evidence.test.ts` (17) | Stale check is manual (no scheduler); evidence on business services, orgs or unowned assets emits no event | Scheduler (Phase 07) | Event bus |
| Event bus | Implemented and tested | `src/services/eventBus.ts` | — | — | `evidence.test.ts` (events) | In-memory, at-most-once, lost on restart; **no subscribers registered**; only `supplier_evidence_update` is published | Durable outbox and subscribers (Phase 07) | — |
| CBOM ingestion (server) | Implemented and tested | `src/services/cbomIngestion.ts`, `src/routes/v1/cbom.ts`, `src/contracts/cbom.ts`, migration v2 | `POST/GET /api/v1/suppliers/:id/cbom-ingestions`, `GET /suppliers/:id/crypto-inventory`, `GET /cbom-ingestions/:id` | CBOM page (live) | `cbomIngestion.test.ts` (81); smoke-tested with the demo fixture | Digest is client-computed and not re-verifiable; CycloneDX 1.6 JSON only; certificates and protocols not assessed; 256 KB body limit can be hit near the 500-component cap; endpoints missing from `docs/API_V1.md` | Certificates and protocols; doc update | Crypto engine, evidence lifecycle, graph |
| Reassessment flag for ruleset changes | **Not implemented** | — | — | — | — | `docs/ASSESSMENT_ENGINE.md` says "the risk engine flags a `reassessment`", but no such code exists | Phase 07 | Risk engine |
| Supplier readiness (`SupplierIntelligence`) | Not implemented | interface only in `boundaries.ts`; `SupplierReadinessSchema` | — | Supplier Intelligence page: mock | — | — | Phase 03 | Crypto engine, evidence, graph |
| Risk propagation (`RiskPropagation`) | Not implemented | interface only | — | Quantum Risk page: mock `assessRisk` | — | — | Phase 04 | Graph, readiness |
| Critical path (`CriticalPathAnalyzer`) | Not implemented | interface only | — | mock `getCriticalPath` (not called by any page) | — | — | Phase 05 | Plans, graph |
| Impact Simulation (`ImpactSimulator`) | Not implemented (backend) / **Mock** (frontend) | interface + `ImpactSimulationSchema`; `frontend/src/simulation/impactEngine.ts` | — | Impact Simulation page, demo mode only | none | Frontend engine is a fixed heuristic: fixed month offsets and cost deltas, hard-coded fallback names ("Payments Authorization API", "Real-Time Payments"); labelled `fictional: true` | Phase 05 | Graph, plans, readiness |
| Migration plan and optimization (`MigrationOptimizer`) | Not implemented (backend) / Mock (frontend) | `MigrationPlanSchema`, `MigrationTaskSchema`, `MigrationBlockerSchema` | — | Command Centre, Blockers, Action Centre: mock | — | Strategy costs are fixed offsets, labelled illustrative | Phase 05 | Plans, simulation |
| Quantum Passport (sign, verify, revoke) | Not implemented (backend) / Mock (frontend) | `QuantumPassportSchema`, `PassportRevocationSchema`, `passportSigningInput` (JCS, `src/contracts/canonical.ts`), `PassportSigner`/`PassportVerifier` interfaces | — | Passport page: "Simulated verification only"; Trust Network page: mock | contracts only | No keys, signing or verification code | Phase 06 | Evidence, readiness |
| Supplier invitations, evidence requests and grants, commitments, consent | Not implemented | contracts in `events.ts`/`domain.ts` | — | Evidence Requests page: mock | contracts only | — | Phase 01/06 | Auth, evidence |
| External discovery (`DiscoveryOrchestrator`) | Not implemented (backend) / Mock (frontend) | `ExternalDiscoveryJobSchema`, `ConsentRecordSchema` | — | External Discovery page: fictional findings | — | Must be consent-gated and never target real organizations | Phase 02 | Consent records |
| Threat advisories, continuous reassessment (`Reassessor`) | Not implemented | `ThreatAdvisorySchema`, `MigrationReplanRequestedSchema` | — | Threat Radar page: mock | — | — | Phase 07 | Event bus, risk engine |
| Reports | Mock | — | — | Reports page: fictional/demo content and export | — | — | Phase 08 | All analytics |

## Feature matrix — frontend (`frontend/src`)

All 18 routes are in `App.tsx` and `components/AppShell.tsx`. Data comes from `OrganizationContext` →
`getApiAdapter()`: in **demo mode** (`mockAdapter`) it is the fictional `data/forayDataset.ts`, with edits saved in
`localStorage`. In **live mode** (`VITE_API_MODE=real` or Privacy Settings → live) `realAdapter.getOrganizationSnapshot`
throws "Live organization snapshot integration is pending", so every snapshot-based page shows an error state.

| Route / page | Demo mode | Live mode | Backend used |
|---|---|---|---|
| `/` Executive Overview | Mock (fictional dataset) | Error: snapshot pending | — |
| `/onboarding` Organization Onboarding | Mock (localStorage) | Save throws "pending" | — |
| `/discovery` External Discovery | Mock findings (labelled) | Error | — |
| `/inventory` Cryptographic Inventory | Mock assets | Error | — |
| `/inventory/cbom` CBOM Ingestion | Local parse and preview only; nothing submitted | **Live**: supplier list, sanitized submit, inventory | `GET /suppliers`, CBOM endpoints |
| `/suppliers` Supplier Intelligence | Mock | Error | — |
| `/digital-twin` Cryptographic Digital Twin | Mock graph | Error | — |
| `/risk` Quantum Risk and Blast Radius | Mock `assessRisk` (`fictional: true`) | "Risk assessment API is unsupported." | — |
| `/blockers` Migration Blockers | Mock | Error | — |
| `/simulation` Impact Simulation | Mock `calculateImpact` (labelled) | Error (snapshot) | — |
| `/command-centre` Migration Command Centre | Mock, "Illustrative fictional strategy estimates" | Error | — |
| `/passport` Quantum Passport | Mock, "Simulated verification only" | Live `assessRecords` only | `POST /api/v1/assess` |
| `/trust-network` Supplier Trust Network | Mock | Error | — |
| `/evidence` Evidence Requests | Mock | Error | — |
| `/threat-radar` Threat Radar | Mock | Error | — |
| `/action-centre` Action Centre | Mock | Error | — |
| `/reports` Reports | Mock | Error | — |
| `/privacy` Privacy Settings | Works (mode toggle, local CBOM preview toggle, reset demo data) | Works | — |

Frontend infrastructure:

| Item | Status | Notes |
|---|---|---|
| `api/adapters.ts` (mock and real adapters, payload sanitization, strict response shape checks) | Implemented, unverified (no frontend tests) | Real adapter has only `getHealth` and `assessRecords` |
| `api/liveClient.ts` (bearer key in memory, dev proxy) | Implemented; smoke-tested via proxy | Used only by the CBOM page |
| `cbom/cyclonedx.ts`, `cbom/viewModel.ts`, `cbom/localMapping.ts` | Implemented and tested (from the backend suite) | Browser-only; raw CBOM never sent |
| Vite dev auth proxy (`vite.config.ts`) | Implemented; **fixed in Phase 00** and smoke-tested | Before the fix, a stale `vite.config.js` was loaded and the proxy never existed |
| Frontend test runner / lint | Not implemented | No `test` or `lint` script in `frontend/package.json` |
| Contract alignment frontend ↔ backend | Mismatch | `types/domain.ts` is a separate camelCase demo model. Only the assessment and CBOM types mirror backend contracts. |

## Known contract and documentation mismatches

1. `frontend/src/types/domain.ts` (Organization `name/budgetUsd/targetDeadline`, Supplier `name/readiness`, …) vs
   `src/contracts/domain.ts` (`alias`, `legal_name`, snake_case; no budget or deadline on Organization). A mapping layer
   is needed for live mode.
2. `docs/API_V1.md`: health example says `contract_version` 1.0.0 (actual 1.2.0); the CBOM ingestion endpoints are not
   listed, although `docs/CBOM_INGESTION.md` refers to an API_V1 section for them.
3. `README.md` says the assessment output is `fixtures/expected-placeholder-response.json`; the live engine now matches
   `fixtures/expected-assessment-response.json`. The README still describes "Phase 2".
4. `docs/TEAM_CONTRACTS.md` / `docs/ROADMAP.md` list `RecordAssessor` and CBOM as "awaiting"; both are implemented.
5. `docs/ASSESSMENT_ENGINE.md` describes a "risk engine" that flags reassessment; it does not exist.
6. Mock health in `adapters.ts` reports `contract_version` "1.0.0" (demo only).

These are documentation issues. They were recorded but not rewritten in Phase 00, apart from the CBOM doc sentence
about `vite.config.js` (now false).
