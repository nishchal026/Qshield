# Phase 02 Report — Quantum Intelligence and Migration Engine

Branch `development/qshield-v2`, on top of `3f7130d` (Phase 01). **All changes are uncommitted.** Validation was run on
2026-12-12 in this session; the numbers below are the actual outputs.

## 1. Scope delivered

Stages A–K of the Phase 02 specification: live crypto inventory assessment; supplier readiness; risk propagation,
blast radius and blockers; migration planning data; critical path; Impact Simulation; optimization; the fictional
Foray flagship seed; frontend live integration; validation; documentation. Phase 03 items were **not** started.

## 2. Baseline preserved

The 552 baseline tests all still pass. Existing behavioural assertions were not weakened. Five literal expectations
changed because the contract or schema version moved; each is documented in §13.

## 3. Contracts (1.3.0 → 1.4.0, additive)

- `src/contracts/migration.ts`: plans, tasks, alternatives, commitments, evaluations, simulation and optimization.
- `src/contracts/intelligence.ts`: inventory, readiness, risk, blast radius and blockers.
- `AvailableAnalyticSchema` in the organization snapshot.
- Twenty new registry schemas, each with a fixture generated from **real engine output** (`fixtures/v1/contracts.json`).
- JSON Schemas regenerated. Every existing schema's diff is only the version in its title.

## 4. Database

Migration **v4** is append-only. It adds four tables, each keyed `(tenant_id, org_id, id)` with composite FKs and a `json_valid` CHECK:

- `migration_plans`
- `migration_tasks`
- `migration_alternatives`
- `supplier_commitments`

A manual rollback is documented in the migration comment. No released migration was edited. The upgrade from v2 and v3 is tested.

## 5. Stage A — inventory integration

The existing engine is reused: either the stored CBOM ingestion result (with provenance and a ruleset-currency flag) or the engine run on registry facts.

- Assets with no algorithm are `no_algorithm`, with risk unknown.
- Expired or contradictory evidence counts as stale and gives zero confidence.
- Rahul's `CbomIngestionService` gained one read-only method, `assetAssessments`. Nothing else in teammates' modules changed.

## 6. Stage B — supplier readiness

The formula is documented in `docs/QUANTUM_INTELLIGENCE_ENGINE.md`. Score, risk, evidence confidence and coverage are separate outputs.

- `ready` requires every asset to be post-quantum, with fresh evidence and adequate confidence.
- A hybrid asset limits the claim. This was found and fixed during testing: the first version rated a hybrid supplier `pqc_ready`.

## 7. Stage C — graph intelligence

- **Risk propagation**: maximum-level BFS with one level of attenuation across an optional edge. It is cycle-safe and bounded, and duplicate paths cannot inflate risk. Unknown dependencies make the result uncertain; a node that reaches only unknowns is `unknown`, never `none`.
- **Cycle reporting**: iterative Tarjan.
- **Blast radius**: always `modeled: true`.
- **Blockers**: 11 rules with stable ids.

## 8. Stages D–G — migration engine

- **Data model**: integer minor units, currency mismatch → 422, no FX, cycle detection on write.
- **Critical path**: pure CPM producing ES/EF/LS/LF and slack. Multiple critical paths are reported; one path is chosen deterministically.
- **Feasibility**: six classes, with inclusive budget and deadline boundaries.
- **Simulation**: never persists, which is tested at the API level.
- **Optimization**: bounded mixed-radix enumeration. The objective is cost first, then completion. The search boundary is disclosed, and no-feasible and insufficient-information outcomes are explicit.

Calendar assumption: elapsed calendar days with unlimited parallel resources. It is stated in the docs and in every explanation.

## 9. Stage H — flagship (computed, fictional)

`npm run seed:demo` adds the following, idempotently:

- three engine-classified crypto assets: ML-KEM-768, the X25519MLKEM768 hybrid and AES-256-GCM;
- expired Helix evidence;
- two commitments, both claims;
- plan `plan-foray-pqc` with 8 tasks and 3 alternatives on one decision;
- the baseline selection "delay".

These results come from the engine and were verified by the test suite and the HTTP smoke test:

| Scenario | Completion | Cost | Class |
|---|---|---|---|
| A: Helix 4-week delay | week 15 (2027-04-19) | INR 20 lakh | deadline exceeded |
| B: upgrade | week 11 (2027-03-22) | INR 28 lakh | feasible |
| C: replace | week 10 (2027-03-15) | INR 34 lakh | over budget |

The recommendation is **Upgrade**. No outcome is hardcoded, and no logic branches on scenario names. Results respond to changed inputs:

- a budget of 35 lakh makes Replace feasible;
- a deadline of 2027-04-19 makes Delay feasible and recommended;
- a budget of 19 lakh leaves no feasible plan;
- cost, duration and dependency overrides change cost, completion and the critical path;
- 49 days on the HSM task finishes exactly on the deadline (feasible), and 50 days is one day late.

## 10. Stage I — frontend

The new pure module `api/liveIntelligence.ts` contains:

- fail-closed shape guards;
- exact INR lakh/crore formatting from minor units;
- the scenario request builder;
- a latest-request guard.

The other new files:

- `api/liveAnalyticsApi.ts`: fixed, non-echoing error messages and no demo fallback.
- `components/live/`: the shared kit, LiveRisk, LiveBlockers, LiveImpactSimulation (debounced backend recalculation, an AbortController and a latest-response-wins guard), LiveCommandCentre, LiveSupplierReadiness and LiveInventoryAssessment.

Existing pages changed:

- Executive Overview (live): feasibility, readiness distribution and blockers.
- Suppliers: readiness panel.
- Inventory: assessment panel.
- Digital Twin: propagated-risk colours plus links to blast radius and simulation.

Routing and states:

- Routes use `LiveSwitch`, and demo mode is unchanged.
- Loading, error, empty, unavailable and insufficient-information states are present.
- The remaining LiveGates now point to Phase 03.
- The demo health contract version was fixed: it was "1.0.0" and is now "1.4.0".

## 11. Security and privacy

- Every new route sits behind `PROTECTED_V1_PATHS`, with explicit permissions and the existing privacy guard.
- Tests cover 401, 403 and cross-tenant 404.
- Rejected values are not echoed, and the logger receives no bodies.
- No raw CBOM, source code or credentials are stored.
- No secrets reach the bundle or storage. Temporary keys were written to files, never printed, and deleted after the smoke test. The server log contained no token, `Authorization` header or body text (checked with grep).

## 12. Tests (actual)

`npm test`: **18 files, 632 tests passed, 0 failed**. That is the 552 baseline plus 80 new:

| Suite | Tests |
|---|---|
| `intelligence.test.ts` | 17 |
| `migrationEngine.test.ts` | 20 |
| `migrationApi.test.ts` | 16 |
| `liveIntelligence.test.ts` | 7 |
| Generated per-fixture cases in `contracts.test.ts` | 20 |

`npm run typecheck` is clean. `npm run build` is clean. `frontend: npm run build` is clean: 1638 modules; JS 475 kB, 132 kB gzip.

## 13. Changed literal expectations (not weakened)

| File | Change |
|---|---|
| `health.test.ts` | contract version 1.3.0 → 1.4.0 |
| `persistence.test.ts` | migration count 3 → 4 |
| `organization.test.ts` | versions `[1,2,3]` → `[1,2,3,4]`; count after upgrade 3 → 4 |
| `organizationSnapshot.test.ts` | asserts 7 analytics `available` with endpoints and continuous reassessment `not_available` (Phase 03), instead of all 8 `not_available`; still asserts no computed values in the snapshot |
| `liveMapping.test.ts` | asserts the available and unavailable lists separately |

## 14. Runtime smoke test

The API ran on 127.0.0.1:3107 against a temporary DB seeded with `seed:demo`, using temporary keys: full, read-only and a second tenant.

- Organization → Inventory → Readiness → Graph risk → Blast radius → Blockers → Critical path → Simulation A/B/C → Recommendation → non-mutation → 401 → 403 → cross-tenant 404 → CBOM ingestion → the CBOM asset reaching intelligence: **19/20 checks passed on the first run**.
- The one failure was in my smoke script: the assess request lacked the `records` wrapper. A re-run with the repository fixture `fixtures/approved-request.json` returned assessed results on both `/api/v1/assess` and `/assess`.
- The server was stopped by task id afterwards, and port 3107 was confirmed free.

## 15. Browser verification

**Not performed.** No browser automation was used in this session. Manual steps:

1. Run `npm run seed:demo -- --db data/dev-demo.db`.
2. Create a key for t-foray/org-foray with `graph:read,evidence:read,plan:read,simulation:run`, using `--file`.
3. Start the API with `QSHIELD_DB_PATH` and `QSHIELD_API_KEYS_FILE`, and `CORS_ORIGINS=http://localhost:5173` or the dev auth proxy.
4. In `frontend`, run `VITE_API_MODE=real npm run dev`.
5. Visit Overview, Inventory, Suppliers, Digital Twin, Risk, Blockers, Impact Simulation and Command Centre.
6. In Impact Simulation, switch the Helix decision between Delay, Upgrade and Replace and check weeks 15, 11 and 10 and 20, 28 and 34 lakh.
7. Change the budget to 35 and the deadline to 2027-04-19 and watch the recommendation change.
8. Switch to demo mode and confirm the original pages are unchanged.

## 16. Known limitations

- On-demand computation with no caching; bounded by `INTELLIGENCE_LIMITS`.
- No resource-constrained scheduling, calendars or probabilistic estimates.
- No plan-editor UI: plans are created through the API or the seed.
- Optimization covers only stored alternatives, up to 1000 combinations.
- The legacy `ImpactSimulator` and `MigrationOptimizer` boundary signatures use float-based legacy types. They were left unimplemented rather than changed (a breaking change).
- React pages have no automated tests because there is no frontend runner. Only the pure module is tested.
- CBOM certificates and protocols are not assessed. There is no cross-record conflict detection.

## 17. Deferred to Phase 03 (not implemented)

Passport signing, verification and revocation; supplier invitations; evidence consent and sharing grants; continuous reassessment and durable events; external discovery adapters; Threat Radar; reports and Action Centre; deployment preparation.

## 18. Files

- **New backend**: `src/contracts/{migration,intelligence}.ts`, `src/repositories/sqliteMigrationRepository.ts`, `src/services/intelligence/*`, `src/services/migration/*`, `src/routes/v1/{intelligence,migration}.ts`.
- **Modified backend**: `src/app.ts`, `src/db/database.ts`, `src/contracts/{common,index,organization,registry}.ts`, `src/services/{organizationSnapshot,cbomIngestion}.ts`, `scripts/seed-demo.ts`.
- **New frontend**: `frontend/src/api/{liveIntelligence,liveAnalyticsApi}.ts`, `frontend/src/components/live/*`.
- **Modified frontend**: `App.tsx`, `components/{LiveState,LiveExecutiveOverview}.tsx`, the pages `{SupplierIntelligence,CryptographicInventory,CryptographicDigitalTwin,OrganizationOnboarding}.tsx`, `api/{adapters,liveContracts,liveMapping}.ts`, `types/domain.ts`, `styles.css`.
- **Docs**: this report, `QUANTUM_INTELLIGENCE_ENGINE.md`, `MIGRATION_ENGINE.md`, and updates to API_V1, IMPLEMENTATION_STATUS, MASTER_ROADMAP (revised to phases 00–03), ARCHITECTURE, ROADMAP pointer, README and CLAUDE.md.
