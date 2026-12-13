# QShield V2 — Implementation Status (after Phase 03)

Baseline: branch `development/qshield-v2` at `065e9d1` plus the Phase 00 fixes (`docs/BASELINE_VALIDATION.md`), Phase 01
(commit 3f7130d, `docs/PHASE_01_REPORT.md`), Phase 02 (commit 1730cac, `docs/PHASE_02_REPORT.md`) and Phase 03 "Trust,
Automation and Final Product Completion" (**uncommitted at the time of writing**; `docs/FINAL_IMPLEMENTATION_REPORT.md`).
Status comes from reading the source and from tests, smoke runs and headless-browser runs actually executed on
2026-12-13. A UI page or an interface on its own is **not** counted as a working feature. This is a hackathon prototype
with development-grade authentication; nothing here is production-ready.

## Status legend

| Status | Meaning |
|---|---|
| **Implemented and tested** | Working code with automated tests that ran and passed (Phase 00–03) |
| **Implemented, browser-verified** | Frontend behaviour exercised in a real (headless Edge) browser against the running API |
| **Implemented, unverified** | Working code without automated tests (may have been smoke-checked by hand) |
| **Partial** | Some of the feature works; important parts are missing |
| **Mock / synthetic** | Uses fictional data or heuristics only, labelled as demo; no real calculation |
| **Not implemented** | Only a contract schema or interface exists, or nothing |

## Summary

| Area | Status |
|---|---|
| API foundation, validation, error handling | Implemented and tested |
| AuthN/AuthZ (local-dev API keys) and tenant isolation | Implemented and tested (dev-grade identity only) |
| SQLite persistence and migrations (v1–v5) | Implemented and tested |
| Dependency graph, evidence lifecycle, registry updates | Implemented and tested |
| Cryptographic assessment engine, CBOM ingestion | Implemented and tested |
| Quantum intelligence (inventory, readiness, risk, blast radius, blockers) — Phase 02 | Implemented and tested |
| Migration engine (plans, CPM, Impact Simulation, optimization) — Phase 02 | Implemented and tested; flagship scenarios re-verified in Phase 03 (tests, smoke, browser) |
| **Quantum Readiness Passport** sign / verify / revoke (Ed25519, explicit trust store) — Phase 03 | Implemented and tested; browser-verified |
| **Supplier trust network**: invitations, evidence requests, consent, scoped grants, revocation, history — Phase 03 | Implemented and tested; two-party browser flow verified |
| **Continuous reassessment** (event-driven, in-process) — Phase 03 | Implemented and tested (no durable outbox; see limitations) |
| **Authorized discovery / scanner-report import** — Phase 03 | Implemented and tested (CycloneDX 1.6 import only; CryptoDrishti and active scanning **not connected**) |
| **Action Centre, Threat Radar (local alerts), migration decision report** — Phase 03 | Implemented and tested (no external advisory feed) |
| **Plan editor** (task cost/duration/dependencies, alternative adjustments, commitments) — Phase 03 | Implemented; cost edit browser-verified; uses the Phase 02 PATCH endpoints |
| Frontend live mode | All 18 routes have a live view backed by the API (11 `LiveSwitch` routes + 7 pages with live data since Phase 01/02); browser-verified on all 18 enterprise routes and 4 supplier-workspace routes (`/trust-network`, `/evidence`, `/passport`, `/`) |
| Event bus | Implemented and tested (in-memory, at-most-once; the reassessor is its first subscriber) |
| Durable event outbox, scheduler, rate limiting, audit log, CI, frontend test runner | Not implemented |

## Feature matrix — backend (Phase 03 additions)

Rows for Phase 00–02 features are unchanged from the Phase 02 version of this document except where noted; see
`docs/PHASE_02_REPORT.md` for their detail. Test counts are from the run on 2026-12-13 (687 tests in 22 files).

| Feature | Status | Source | Endpoints | Frontend | Tests | Known limitations |
|---|---|---|---|---|---|---|
| Health | Implemented and tested | `src/routes/health.ts` | `GET /health` | — | `health.test.ts` (3) | `contract_version` **1.5.0** |
| SQLite migrations | Implemented and tested | `src/db/database.ts` | — | — | `persistence.test.ts` (5), `organization.test.ts` (41) | **5** migrations; v5 adds `passports`, `passport_revocations`, `supplier_invitations`, `evidence_requests`, `consent_records`, `evidence_grants`, `trust_history`, `discovery_authorizations`, `discovery_jobs`, `reassessment_runs` (all keyed by tenant/org; append-only tables guarded by triggers) |
| Organization snapshot | Implemented and tested | `src/services/organizationSnapshot.ts` | `GET /organization/snapshot` | all live pages | `organizationSnapshot.test.ts` (9), `liveMapping.test.ts` (32) | `continuous_reassessment` is now `available` (`/reassessment/runs`); ≤ 500 items per collection, no paging |
| Quantum Readiness Passport | Implemented and tested | `src/contracts/trust.ts`, `src/services/passport/{keys,passportService}.ts`, `src/routes/v1/passports.ts` | `POST/GET /passports`, `GET /passports/:id`, `GET /passports/trust-store`, `POST /passports/verify`, `POST /passports/:id/revoke` | `/passport` (live) | `passport.test.ts` (12) | Ed25519 (not post-quantum); ML-DSA-65 only if the runtime supports it and an operator provisions the key; keys are local files; no key rotation UI, no HSM |
| Supplier trust network | Implemented and tested | `src/services/trust/trustNetwork.ts`, `src/routes/v1/trust.ts` | `/trust/*` (17 routes) | `/trust-network`, `/evidence`, `/privacy` (live) | `trustNetwork.test.ts` (7) | Supplier identities are local-dev API keys in their own tenant; codes are passed out of band; no e-mail delivery |
| Continuous reassessment | Implemented and tested | `src/services/reassessment/reassessor.ts`, `src/app.ts` | `GET /reassessment/runs`, `POST /reassessment/run` | `/threat-radar` (live) | `phase03Operations.test.ts` (9, shared) | In-process only: events published while the API is down are not replayed; coalesced (250 ms) per organization; ≤ 200 runs kept per organization; never publishes events (no recursion) |
| Authorized discovery / scanner import | Implemented and tested | `src/services/discovery/discoveryService.ts`, `src/routes/v1/operations.ts` | `/discovery/*` | `/discovery` (live) | `phase03Operations.test.ts` | Report import only (CycloneDX 1.6 via the existing CBOM pipeline); no network scanning; CryptoDrishti not connected; imported inventory is a declaration |
| Actions, alerts, decision report | Implemented and tested | `src/services/operations/operationsService.ts` | `GET /actions`, `GET /alerts`, `GET /reports/migration-decision` | `/action-centre`, `/threat-radar`, `/reports` (live) | `phase03Operations.test.ts`, `livePhase03.test.ts` (6) | Derived only from recorded data; no external advisory feed (`advisory_feed.connected: false`) |
| Legacy `ImpactSimulator` / `MigrationOptimizer` boundaries | Deprecated | `src/services/boundaries.ts` | — | — | — | Float-based signatures marked `@deprecated` and unimplemented; the working interfaces are the Phase 02 endpoints (integer minor units) |
| Event bus | Implemented and tested | `src/services/eventBus.ts` | — | — | `evidence.test.ts`, `phase03Operations.test.ts` | In-memory, at-most-once, lost on restart; invitation, evidence-request, grant and passport-revocation events now published (registry, plan and commitment writes trigger reassessment through a post-response hook instead) |

## Feature matrix — frontend (`frontend/src`)

Demo mode (`mockAdapter`, fictional `data/forayDataset.ts`) is unchanged and stays labelled. In live mode
(`VITE_API_MODE=real`) every route reads the API; a failed load shows an error and never falls back to demo data.
Phase 03 pages are `components/live/Live{Passport,TrustNetwork,EvidenceRequests,Discovery,ActionCentre,ThreatRadar,
Reports,PlanEditor,PrivacyControls}.tsx` with guards in `api/livePhase03.ts` and fetchers in `api/livePhase03Api.ts`.

| Route / page | Live mode | Browser-verified (2026-12-13) |
|---|---|---|
| `/` Executive Overview | Live (Phase 02) | Yes |
| `/onboarding` Organization Setup | Live (Phase 01) | Yes |
| `/discovery` External Discovery | **Live (Phase 03)**: adapters with availability, authorizations (attestation required), local CycloneDX parse → exact payload preview → approved import, jobs | Yes (page render) |
| `/inventory`, `/inventory/cbom` | Live (Phase 01/02) | Yes |
| `/suppliers`, `/digital-twin`, `/risk`, `/blockers` | Live (Phase 02) | Yes |
| `/simulation` Impact Simulation | Live (Phase 02) | Yes, incl. backend baseline week 15 / 2027-04-19 |
| `/command-centre` Command Centre | Live (Phase 02) + **plan editor (Phase 03)** | Yes, incl. cost edit 3 → 4 lakh recomputes INR 20 → 21 lakh and restores |
| `/passport` Quantum Passport | **Live (Phase 03)**: trust store, issue, list, detail, verify, tampered-copy check, verify a local file, export JSON, revoke | Yes, incl. sign → valid → tampered copy invalid |
| `/trust-network` Supplier Trust Network | **Live (Phase 03)**: invite (one-time code), accept/decline with code, invitations, relationships | Yes (enterprise and supplier) |
| `/evidence` Evidence Requests | **Live (Phase 03)**: enterprise requests/grants/package; supplier inbox → choose evidence → exact preview → explicit approval → grant → revoke | Yes, 13-step two-party flow |
| `/threat-radar` Threat Radar | **Live (Phase 03)**: local alerts, "no advisory feed connected", reassessment runs | Yes (page render) |
| `/action-centre` Action Centre | **Live (Phase 03)**: derived actions with entity, reason, priority, source; CSV export | Yes (page render) |
| `/reports` Reports & Audit | **Live (Phase 03)**: migration decision report; JSON/CSV export; print | Yes (page render; values checked in a screenshot) |
| `/privacy` Privacy & Settings | Live controls (Phase 03): grants issued/received, discovery authorizations | Yes |

Frontend infrastructure: `api/livePhase03.ts` (pure guards and helpers, tested from `tests/livePhase03.test.ts`
against real API responses); there is still **no frontend test runner**; React components have no automated tests.

## Known contract and documentation mismatches (historical)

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
