# QShield V2 — Implementation Status (after Phase 02)

Baseline: branch `development/qshield-v2` at `065e9d1` plus the Phase 00 fixes in `docs/BASELINE_VALIDATION.md`, plus
Phase 01 "Live Organization and Data Foundation" (commit 3f7130d, `docs/PHASE_01_REPORT.md`), plus Phase 02 "Quantum
Intelligence and Migration Engine" (uncommitted at the time of writing; see `docs/PHASE_02_REPORT.md`,
`docs/QUANTUM_INTELLIGENCE_ENGINE.md`, `docs/MIGRATION_ENGINE.md`).
Status comes from reading the source and from tests and smoke checks actually run on 2026-12-12. A UI page or an
interface on its own is **not** counted as a working feature.

## Status legend

| Status | Meaning |
|---|---|
| **Implemented and tested** | Working code with automated tests that ran and passed (Phase 00, 01 or 02) |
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
| Dependency graph storage and traversal | Implemented and tested |
| Evidence lifecycle | Implemented and tested |
| Event bus | Implemented and tested (in-memory, no subscribers) |
| Cryptographic assessment engine | Implemented and tested |
| Organization profile + migration budget/deadline, read-only organization snapshot, registry updates (Phase 01) | Implemented and tested |
| CBOM ingestion (browser parse → sanitized → server assess/store) | Implemented and tested |
| Crypto inventory assessment, supplier readiness, risk propagation, blast radius, blockers (Phase 02) | Implemented and tested |
| Migration plans/tasks/alternatives/commitments, critical path, Impact Simulation, optimization (Phase 02) | Implemented and tested |
| Quantum Passport sign/verify/revoke | Not implemented (frontend mock) |
| Supplier invitations, evidence requests and grants, consent | Not implemented (contracts only) |
| External discovery | Not implemented (frontend mock) |
| Continuous reassessment, threat advisories | Not implemented |
| Frontend live mode | **Phase 02**: Overview, Onboarding, Inventory, CBOM, Suppliers, Digital Twin, Risk, Blockers, Impact Simulation and Command Centre use live backend data/calculations; Phase 03 pages show "not available in live mode" |

## Feature matrix — backend

| Feature | Status | Source | Endpoints | Frontend integration | Tests | Known limitations | Remaining work | Depends on |
|---|---|---|---|---|---|---|---|---|
| Health check | Implemented and tested | `src/routes/health.ts` | `GET /health` | Live adapter `getHealth` (not shown on any page) | `tests/health.test.ts` (3) | Returns `contract_version` 1.4.0 (Phase 02) | — | — |
| Request pipeline (request id, security headers, CORS allowlist, JSON-only, body limit, safe errors) | Implemented and tested | `src/app.ts`, `src/middleware/{requestContext,jsonOnly,errors,logger}.ts` | all | n/a | `assess.test.ts`, `health.test.ts`, `auth.test.ts` | CORS allows `GET, POST, PATCH` (PATCH added in Phase 01; no PUT/DELETE) | — | — |
| Sanitized assessment API | Implemented and tested | `src/routes/assess.ts`, `src/services/assessmentService.ts`, `src/contracts/assessment.ts` | `POST /api/v1/assess`, `POST /assess` (v0.2 alias) | `realAdapter.assessRecords` (Quantum Passport page, demo mode only since Phase 01 gates that route in live mode); mock returns `not_assessed` | `assess.test.ts` (45) | **Unauthenticated** by design; stateless; 1..1000 records | Optional `assessment:run` auth (breaking, needs team agreement) | Crypto engine |
| Cryptographic assessment engine (classification, security basis, hybrids, conflicts, evidence assurance, priority, explanations, NIST lifecycle) | Implemented and tested | `src/rules/assessRecord.ts`, `src/rules/crypto/{catalog,engine}.ts` | via `/assess` and CBOM ingestion | Results shown on CBOM page (live) | `cryptoEngine.test.ts` (222) | One record at a time; no cross-record conflict detection; LMS/XMSS parameter sets not validated; static dated lifecycle (`STANDARDS_STATUS_AS_OF` 2026-12-12); `security_basis` not on the wire | Cross-record and component-level aggregation; expose `security_basis` additively | — |
| Local-dev API key authentication | Implemented and tested | `src/auth/apiKeys.ts`, `src/middleware/auth.ts`, `scripts/create-api-key.ts` | all protected v1 paths | CBOM page: key entered and kept in memory, or Vite dev auth proxy | `auth.test.ts` (15) | Dev-only; refused in production; no identity provider, sessions, rotation or audit log | Production identity provider (Phase 09/10) | — |
| Authorization (explicit permissions) | Implemented and tested | `src/services/accessControl.ts`, `requirePermission` | protected v1 paths | — | `auth.test.ts`, `graph.test.ts`, `evidence.test.ts`, `cbomIngestion.test.ts` | `graph:*`, `evidence:*`, `org:admin` (Phase 01) and `plan:read`, `plan:write`, `simulation:run` (Phase 02) are enforced; `assessment:run` and the remaining permissions are unused; no resource-level checks (`AccessControl.authorize` ignores the resource) | Enforce new permissions as features land | — |
| Tenant isolation | Implemented and tested | `src/repositories/common.ts` (`scope`), every repository query | all protected v1 | — | cross-tenant tests in `graph`, `evidence`, `cbomIngestion` suites; smoke-tested | Relies on correct scoping in each query (no row-level security in SQLite) | Keep cross-tenant tests mandatory for new tables | Auth |
| SQLite persistence and migrations | Implemented and tested | `src/db/database.ts` | — | — | `persistence.test.ts` (5), `organization.test.ts` (migration v2→v3) | Single-process `DatabaseSync` (synchronous); 4 migrations (v1 core, v2 `cbom_ingestions`, v3 organization constraints + revision, v4 migration plans/tasks/alternatives/commitments); `migrate(db, upTo)` for upgrade tests | Migrations for new entities (plans, passports…) | — |
| Organization profile and migration constraints | Implemented and tested (Phase 01) | `src/contracts/{common,domain,organization}.ts`, `src/repositories/sqliteOrganizationRepository.ts`, `src/routes/v1/organization.ts`, migration v3 | `GET/PATCH /api/v1/organization` | Onboarding page (live) | `organization.test.ts` (41) | Budget is integer minor units in INR/USD/EUR/GBP, with no FX; domain, discovery authorization and assessment mode are not stored (demo-only); no org creation by name (row is created on first write in scope) | Consent records (Phase 03) | Auth |
| Organization snapshot (read-only aggregate) | Implemented and tested (Phase 01) | `src/services/organizationSnapshot.ts` | `GET /api/v1/organization/snapshot` | `realAdapter.getOrganizationSnapshot` → all live pages | `organizationSnapshot.test.ts` (9), `liveMapping.test.ts` (32) | ≤ 500 items per collection (`truncated` flag, no paging); evidence and CBOM summaries need `evidence:read`; seven analytics `available` with their endpoint (computed on demand, not embedded), continuous reassessment `not_available` (Phase 03) | Paging if registries grow | Registry, evidence, CBOM |
| Supplier / product version / business service / crypto asset registry | Implemented and tested (create, read, update) | `src/repositories/sqliteGraphRepository.ts`, `src/routes/v1/graph.ts` | `POST/GET /api/v1/{suppliers,product-versions,business-services,crypto-assets}`, `GET/PATCH …/:id` | Live snapshot; Suppliers page creates and edits (alias, tier) | `graph.test.ts` (12), `registryUpdates.test.ts` (26) | No delete (by design); ownership links immutable; verified and CBOM-provenance assets locked; frontend maps backend contracts through `api/liveMapping.ts` | Edge update; archive semantics if needed | Auth |
| Dependency graph (typed edges, bounded BFS traversal) | Implemented and tested | `sqliteGraphRepository.ts`, `routes/v1/graph.ts` | `POST/GET /api/v1/graph/edges`, `GET /graph/nodes[/:kind/:id]`, `GET /graph/traverse` | Digital Twin (live) draws stored edges; risk comes from the intelligence engine | `graph.test.ts` | No edge update or delete | — | — |
| Evidence lifecycle (state machine, optimistic versioning, append-only history, stale detection, contradiction, independent verification) | Implemented and tested | `src/repositories/sqliteEvidenceLifecycle.ts`, `src/routes/v1/evidence.ts` | `POST/GET /api/v1/evidence`, `GET /evidence/:id[/history]`, `POST /evidence/:id/transitions`, `POST /evidence/stale-check` | Not used (Evidence Requests page is mock) | `evidence.test.ts` (17) | Stale check is manual (no scheduler); evidence on business services, orgs or unowned assets emits no event; expired evidence is treated as stale by the intelligence engine | Scheduler (Phase 03) | Event bus |
| Event bus | Implemented and tested | `src/services/eventBus.ts` | — | — | `evidence.test.ts` (events) | In-memory, at-most-once, lost on restart; **no subscribers registered**; only `supplier_evidence_update` is published | Durable outbox and subscribers (Phase 03) | — |
| CBOM ingestion (server) | Implemented and tested | `src/services/cbomIngestion.ts`, `src/routes/v1/cbom.ts`, `src/contracts/cbom.ts`, migration v2 | `POST/GET /api/v1/suppliers/:id/cbom-ingestions`, `GET /suppliers/:id/crypto-inventory`, `GET /cbom-ingestions/:id` | CBOM page (live) | `cbomIngestion.test.ts` (81); smoke-tested with the demo fixture (Phase 01 and 02) | Digest is client-computed and not re-verifiable; CycloneDX 1.6 JSON only; certificates and protocols not assessed; 256 KB body limit can be hit near the 500-component cap | Certificates and protocols | Crypto engine, evidence lifecycle, graph |
| Reassessment flag for ruleset changes | **Partial (Phase 02)** | `src/services/intelligence/context.ts` | via intelligence endpoints | Inventory/Suppliers (live) | `intelligence.test.ts` | Stored CBOM results from an older ruleset are flagged `ruleset_current: false` and lower readiness; no automatic re-run | Continuous reassessment (Phase 03) | — |
| Crypto inventory assessment (Stage A) | Implemented and tested (Phase 02) | `src/services/intelligence/context.ts`, `CbomIngestionService.assetAssessments` | `GET /api/v1/intelligence/crypto-inventory` | Inventory (live) | `intelligence.test.ts` | Reuses the existing engine; CBOM result first, else engine on registry facts, else `no_algorithm` | — | Crypto engine, CBOM |
| Supplier readiness (`SupplierIntelligence`) | Implemented and tested (Phase 02) | `src/services/intelligence/supplierReadiness.ts` | `GET /api/v1/intelligence/supplier-readiness[/:id]` | Suppliers, Overview (live) | `intelligence.test.ts` (17 incl. below) | Documented formula (`docs/QUANTUM_INTELLIGENCE_ENGINE.md`); commitments are claims | — | Crypto engine, evidence, graph |
| Risk propagation and blast radius (`RiskPropagation`) | Implemented and tested (Phase 02) | `src/services/intelligence/riskPropagation.ts` | `GET /api/v1/intelligence/risk`, `GET /intelligence/blast-radius` | Risk, Digital Twin (live) | `intelligence.test.ts` | Max-level propagation, optional-edge attenuation, cycle-safe, depth 20; blast radius is modeled impact | — | Graph, readiness |
| Migration blockers | Implemented and tested (Phase 02) | `src/services/intelligence/migrationBlockers.ts` | `GET /api/v1/intelligence/migration-blockers[?plan_id]` | Blockers, Overview (live) | `intelligence.test.ts`, `migrationApi.test.ts` | 11 documented rules; stable ids | — | Readiness, risk, plans |
| Migration planning data (plans, tasks, alternatives, commitments) | Implemented and tested (Phase 02) | `src/contracts/migration.ts`, migration v4, `src/repositories/sqliteMigrationRepository.ts`, `src/routes/v1/migration.ts` | `POST/GET/PATCH /api/v1/migration/plans…`, `/migration/tasks/:id`, `/migration/alternatives/:id`, `/migration/commitments` | Simulation/Command Centre read them | `migrationApi.test.ts` (16) | No delete (cancel/archive); no UI editor (API and seed only) | Plan editor UI (Phase 03 if needed) | Graph |
| Critical path (`CriticalPathAnalyzer`) | Implemented and tested (Phase 02) | `src/services/migration/criticalPath.ts` | `GET /api/v1/migration/plans/:id/schedule` | Command Centre, Overview (live) | `migrationEngine.test.ts` (20) | Elapsed calendar days, unlimited resources | — | Plans |
| Impact Simulation | Implemented and tested (Phase 02, backend); frontend demo engine unchanged and still labelled | `src/services/migration/{planEvaluation,migrationEngine}.ts`; demo: `frontend/src/simulation/impactEngine.ts` | `POST /api/v1/migration/plans/:id/simulate` | Impact Simulation (live: backend only) | `migrationEngine.test.ts`, `migrationApi.test.ts` | Never persists; the legacy `ImpactSimulator` boundary signature is not implemented (float-based legacy types) | — | Plans, graph |
| Migration optimization (`MigrationOptimizer`) | Implemented and tested (Phase 02) | `src/services/migration/migrationEngine.ts` | `POST /api/v1/migration/plans/:id/optimize` | Command Centre, Simulation (live) | `migrationEngine.test.ts`, `migrationApi.test.ts` | Exhaustive within stored alternatives up to 1000 combinations; boundary disclosed | — | Plans |
| Quantum Passport (sign, verify, revoke) | Not implemented (backend) / Mock (frontend) | `QuantumPassportSchema`, `PassportRevocationSchema`, `passportSigningInput` (JCS, `src/contracts/canonical.ts`), `PassportSigner`/`PassportVerifier` interfaces | — | Passport page: "Simulated verification only"; Trust Network page: mock | contracts only | No keys, signing or verification code | Phase 03 | Evidence, readiness |
| Supplier invitations, evidence requests and grants, consent | Not implemented | contracts in `events.ts`/`domain.ts` | — | Evidence Requests page: mock | contracts only | Supplier commitments are now stored (Phase 02, claims only) | Phase 03 | Auth, evidence |
| External discovery (`DiscoveryOrchestrator`) | Not implemented (backend) / Mock (frontend) | `ExternalDiscoveryJobSchema`, `ConsentRecordSchema` | — | External Discovery page: fictional findings | — | Must be consent-gated and never target real organizations | Phase 03 | Consent records |
| Threat advisories, continuous reassessment (`Reassessor`) | Not implemented | `ThreatAdvisorySchema`, `MigrationReplanRequestedSchema` | — | Threat Radar page: mock | — | — | Phase 03 | Event bus, risk engine |
| Reports, Action Centre | Mock | — | — | Reports / Action Centre pages: fictional/demo content | — | — | Phase 03 | All analytics |

## Feature matrix — frontend (`frontend/src`)

All 18 routes are in `App.tsx` and `components/AppShell.tsx`. Data comes from `OrganizationContext` →
`getApiAdapter()`: in **demo mode** (`mockAdapter`) it is the fictional `data/forayDataset.ts`, with edits saved in
`localStorage`. In **live mode** (`VITE_API_MODE=real` or Privacy Settings → live) `realAdapter.getOrganizationSnapshot`
reads `GET /api/v1/organization/snapshot` and maps it with `api/liveMapping.ts` (Phase 01). A failed load shows an
error (with in-memory key entry on 401 when the dev proxy is absent) and never falls back to demo data. Routes whose
features are not built yet are wrapped in `LiveGate` ("not available in live mode", planned phase 03). Phase 02 routes
use `LiveSwitch`: live mode renders a page driven only by backend calculations (`components/live/*`,
`api/liveAnalyticsApi.ts`, guards in `api/liveIntelligence.ts`); demo mode renders the original illustrative page.

| Route / page | Demo mode | Live mode | Backend used |
|---|---|---|---|
| `/` Executive Overview | Mock (fictional dataset) | **Live** (`LiveExecutiveOverview`): constraints, registry and evidence counts, deadline/budget feasibility from the plan schedule, readiness distribution, top blockers, analytics status | snapshot, schedule, readiness, blockers |
| `/onboarding` Organization Onboarding | Mock (localStorage) | **Live**: name, sector, budget (exact minor units), deadline; revision-checked PATCH; visible errors | `PATCH /organization`, snapshot |
| `/discovery` External Discovery | Mock findings (labelled) | Not available (phase 03) | — |
| `/inventory` Cryptographic Inventory | Mock assets | **Live** registry plus engine assessment (classification, risk, provenance, evidence freshness) | snapshot, crypto-inventory |
| `/inventory/cbom` CBOM Ingestion | Local parse and preview only; nothing submitted | **Live**: supplier list, sanitized submit, inventory | `GET /suppliers`, CBOM endpoints |
| `/suppliers` Supplier Intelligence | Mock | **Live**: readiness table (score, risk, confidence, coverage, commitment, actions, explanation) + registry list/add/edit | snapshot, supplier-readiness, `POST/PATCH /suppliers` |
| `/digital-twin` Cryptographic Digital Twin | Mock graph | **Live**: stored edges + asset ownership, nodes coloured by propagated risk, links to blast radius / simulation | snapshot, risk |
| `/risk` Quantum Risk and Blast Radius | Mock `assessRisk` (`fictional: true`) | **Live** (`LiveRisk`): propagated risk table, cycles, modeled blast radius picker | risk, blast-radius |
| `/blockers` Migration Blockers | Mock | **Live** (`LiveBlockers`): detected blockers by severity, plan-specific when `plan:read` | migration-blockers |
| `/simulation` Impact Simulation | Mock `calculateImpact` (labelled) | **Live** (`LiveImpactSimulation`): decision/supplier-delay/budget/deadline/task-override controls, debounced backend recalculation, latest-response-wins, baseline vs scenario, recommendation | plans, alternatives, schedule, simulate |
| `/command-centre` Migration Command Centre | Mock, "Illustrative fictional strategy estimates" | **Live** (`LiveCommandCentre`): CPM table with timeline, issues, optimizer ranking and search boundary | schedule, optimize |
| `/passport` Quantum Passport | Mock, "Simulated verification only"; demo `assessRecords` | Not available (phase 03) | — |
| `/trust-network` Supplier Trust Network | Mock | Not available (phase 03) | — |
| `/evidence` Evidence Requests | Mock | Not available (phase 03) | — |
| `/threat-radar` Threat Radar | Mock | Not available (phase 03) | — |
| `/action-centre` Action Centre | Mock | Not available (phase 03) | — |
| `/reports` Reports | Mock | Not available (phase 03) | — |
| `/privacy` Privacy Settings | Works (mode toggle, local CBOM preview toggle, reset demo data) | Works; shows the live budget/deadline | `/health` |

Frontend infrastructure:

| Item | Status | Notes |
|---|---|---|
| `api/adapters.ts` (mock and real adapters, payload sanitization, strict response shape checks) | Implemented; live mapping tested from the backend suite | Real adapter: `getHealth`, `assessRecords`, `getOrganizationSnapshot`, `saveOrganizationOnboarding`, `updateSupplier`, `createSupplier`; **no** `saveOrganizationSnapshot` (no bulk overwrite) |
| `api/liveContracts.ts`, `api/liveMapping.ts`, `api/liveApi.ts`, `api/demoOrganization.ts` (Phase 01) | Implemented and tested (`tests/liveMapping.test.ts`, 32) | Pure response guards, backend→view mapping, exact money conversion, fixed error texts; Phase 02 accepts `available` analytics |
| `api/liveIntelligence.ts`, `api/liveAnalyticsApi.ts`, `components/live/*` (Phase 02) | Implemented; pure module tested (`tests/liveIntelligence.test.ts`, 7, against real backend responses) | Fail-closed shape guards, exact INR (lakh/crore) formatting from minor units, strict scenario request builder, latest-request guard; React pages have no automated tests (no frontend runner) |
| `api/liveClient.ts` (bearer key in memory, dev proxy) | Implemented; smoke-tested via proxy | Used by the CBOM page and (Phase 01) all live pages |
| `cbom/cyclonedx.ts`, `cbom/viewModel.ts`, `cbom/localMapping.ts` | Implemented and tested (from the backend suite) | Browser-only; raw CBOM never sent |
| Vite dev auth proxy (`vite.config.ts`) | Implemented; **fixed in Phase 00** and smoke-tested | Before the fix, a stale `vite.config.js` was loaded and the proxy never existed |
| Frontend test runner / lint | Not implemented | No `test` or `lint` script in `frontend/package.json` |
| Contract alignment frontend ↔ backend | Mapped (Phase 01) | `types/domain.ts` stays the camelCase view model; live data reaches it only through `api/liveMapping.ts`, with null/"unknown" for anything the backend does not hold |

## Known contract and documentation mismatches

**Phase 01 resolved items 1–5** (mapping layer; API_V1 version, CBOM, organization and PATCH sections; README
assessment fixture and status; TEAM_CONTRACTS/ROADMAP status; ASSESSMENT_ENGINE reassessment claim). **Phase 02
resolved item 6** (mock health now reports the current contract version 1.4.0, still `service: "qshield-demo"`). The original Phase 00 list is kept below for traceability.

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
