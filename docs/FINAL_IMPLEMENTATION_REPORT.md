# QShield V2 — Final Implementation Report (Phase 03: Trust, Automation and Final Product Completion)

Team Foray · CodeRed '26 · Unisys PS-03. Branch `development/qshield-v2`, starting commit `1730cac` (Phase 02).
All Phase 03 changes are **uncommitted** for human review. Verification below was executed on 2026-12-13 on Windows 11
with Node.js 26.15.0. The engines floor (>= 22.13) was **not** re-validated on Node 22.

**Classification: a working hackathon prototype.** It is not production software. Authentication is development-grade
(local API keys), and all demonstration data is fictional.

Historical reports are unchanged: `docs/BASELINE_VALIDATION.md` (Phase 00), `docs/PHASE_01_REPORT.md`,
`docs/PHASE_02_REPORT.md`.

## 1. Project objective

QShield answers one question: *can this enterprise's technology supply chain complete a quantum-safe migration by a
given deadline and within a given budget, without the organization surrendering confidential source code?* It rests on
four pillars: supply-chain quantum readiness, deadline feasibility, budget feasibility and privacy preservation. The
flagship capabilities are Impact Simulation and migration optimization. Phase 03 adds trust (signed passports and
consented supplier evidence sharing), automation (event-driven reassessment, authorized report import, derived actions)
and the remaining product surface (all 18 routes live, reports, the plan editor, a demo launcher).

## 2. Architecture

Modular monolith: Node.js, TypeScript, Express 5, Zod 4 strict contracts and SQLite (`node:sqlite`). The frontend is
React 18 + Vite 6 + Tailwind 3. There is no new runtime dependency, no microservice and no external infrastructure.
The request pipeline is unchanged: request id → security headers → CORS allowlist → JSON-only → body limit →
authenticate → privacy guard → explicit permission → Zod → tenant-scoped repository or service.

Phase 03 modules (see `docs/ARCHITECTURE.md`):

| Module | Files | Role |
|---|---|---|
| Passport | `src/services/passport/{keys,passportService}.ts`, `src/routes/v1/passports.ts` | key loading, signing, verification, revocation, trust store |
| Trust network | `src/services/trust/trustNetwork.ts`, `src/routes/v1/trust.ts` | invitations, evidence requests, consent, grants, history |
| Discovery | `src/services/discovery/discoveryService.ts` | authorizations, scanner adapters, report import via the existing CBOM ingestion |
| Reassessment | `src/services/reassessment/reassessor.ts` | event-bus subscriber + post-response hook; bounded run records |
| Operations | `src/services/operations/operationsService.ts`, `src/routes/v1/operations.ts` | actions, alerts, migration decision report |
| Contracts | `src/contracts/{trust,operations}.ts` (+ additive `domain.ts`, `events.ts`) | Zod source of truth, contract 1.5.0 |
| Frontend | `frontend/src/api/livePhase03{,Api}.ts`, `frontend/src/components/live/Live{Passport,TrustNetwork,EvidenceRequests,Discovery,ActionCentre,ThreatRadar,Reports,PlanEditor,PrivacyControls}.tsx`, `Phase03Kit.tsx` | live pages behind `LiveSwitch`; demo pages unchanged |
| Tooling | `scripts/{create-passport-key.ts,start-demo.ps1,stop-demo.ps1}`, `create-api-key.ts --token-file`, `seed-demo.ts --with-supplier` | local reproducible demo |

The obsolete float-based `ImpactSimulator` / `MigrationOptimizer` interfaces in `src/services/boundaries.ts` are marked
`@deprecated`. They have no implementation and no callers. No adapter was added, because it would have reintroduced
floating-point money. The working interfaces are the Phase 02 endpoints, which use integer minor units.

## 3. Implemented features (tested)

- **Flagship migration intelligence (Phase 02, re-verified)**: the inventory, readiness, risk, blast radius, blockers, CPM,
  Impact Simulation and optimizer pipeline. It is re-verified in tests, the 27-step runtime smoke and the browser.
- **Quantum Readiness Passport**: issue, list, get, verify, revoke and the trust store. Verification has ten
  statuses: `valid`, `invalid_signature`, `untrusted_issuer`, `expired`, `not_yet_valid`, `revoked`,
  `unsupported_algorithm`, `malformed`, `unsigned`, `revocation_unknown`.
- **Supplier trust network**:
  - invitations: one-time code, SHA-256 at rest, accept/decline, expiry → 410, revoke;
  - evidence requests: typed kinds, purpose, due date, duplicates → 409;
  - supplier preview of the exact package; approval creates a consent record and an expiring grant (1–90 days);
  - out-of-scope evidence → 422; decline with a reason; revocation; append-only history visible to both parties;
  - passports shared through grants;
  - cross-tenant isolation tests.
- **Continuous reassessment**: event-driven, in-process, idempotent by event key, coalesced, never publishes events
  (no recursion), at most 200 runs kept per organization, with a manual run that can include a stale check.
- **Authorized discovery**:
  - authorization records with an attestation and expiry, plus a consent record;
  - CycloneDX 1.6 report import through the existing browser parser and server CBOM pipeline, with job status and
    provenance;
  - refusals for missing, expired, revoked or out-of-scope authorizations;
  - CryptoDrishti and active discovery reported `not_connected`.
- **Action Centre / alerts / migration decision report**: derived from engine outputs, each item carrying its entity,
  reason, priority and source. The report exports as JSON or CSV (CSV escapes formula injection) and prints.
- **Plan editor**: task duration, cost (lakh with exact integer conversion) and dependencies; alternative adjustments;
  supplier commitments (recorded as `claimed`). It uses the existing validated PATCH/POST endpoints, so cycles and
  unknown references are refused by the backend.
- **Live frontend**: all 18 routes. Loading, empty, error and permission states are handled; there is no demo fallback
  in live mode, money is formatted in INR lakh, and newest-response handling on Impact Simulation is preserved.
- **Demo environment**: `npm.cmd run demo:start` / `demo:stop`, with two isolated workspaces (enterprise and supplier)
  and dev auth proxies.

## 4. Partial features

- **Reassessment** is in-process only: there is no durable outbox, and events published while the API is down are not
  replayed. Stale checks run on demand or with a run, never on a schedule. Stored CBOM results from an older ruleset
  are flagged, not re-run.
- **Plan editor**: plans, tasks and alternatives cannot be created from the UI. These remain API- or seed-only
  operations, as does changing a plan's baseline selections.
- **Discovery**: report import only; there is no live connector.
- **Organization profile**: domain, discovery authorization and assessment mode from the Phase 01 onboarding are still
  not stored on the organization. Discovery authorization is now a separate record.
- **Snapshot**: collections are capped at 500 items, with no paging.

## 5. Mock-only features

- **Demo mode** (`mockAdapter`, fictional `data/forayDataset.ts`, `simulation/impactEngine.ts`) is unchanged and
  labelled. It is never used in live mode.

## 6. Unavailable features (explicitly shown as not connected or not available)

- An external threat-advisory feed. `GET /alerts` always returns `advisory_feed.connected: false`, and the UI states this.
- A CryptoDrishti direct connector, and active network or TLS discovery. QShield never scans.
- Post-quantum passport signatures in the demo. ML-DSA-65 is supported only if the Node runtime provides it and an
  operator provisions such a key; the demo key is Ed25519.
- Production identity, rate limiting, an audit log, CI, a frontend test runner and public deployment.

## 7. Actual verification evidence (2026-12-13)

| Check | Command | Result |
|---|---|---|
| Backend tests | `npm.cmd test` | **687 passed / 687, 22 files** |
| Backend typecheck | `npm.cmd run typecheck` | exit 0 |
| Backend build | `npm.cmd run build` | exit 0 |
| Frontend build | `cd frontend; npm.cmd run build` | exit 0 (`tsc -b` clean; Vite warns that one chunk is > 500 kB, which is only a warning) |
| Runtime smoke | `scripts/start-demo.ps1` with a temp state dir, temp DB, ports 3100/5273/5274, then a 27-step HTTP script | **27/27 passed** |
| Headless browser | Microsoft Edge headless driven over CDP (Node's built-in WebSocket; no dependency) | **26/26 checks passed** |
| Existing DB untouched | restart on the used DB; row counts of 6 tables before and after | identical |
| Stop script | `scripts/stop-demo.ps1` | stopped exactly the 3 recorded processes; ports 3100/5273/5274 free |

Per-file test counts:

| Test file | Tests | Test file | Tests |
|---|---|---|---|
| assess | 45 | migrationApi | 16 |
| auth | 15 | migrationEngine | 20 |
| cbomIngestion | 81 | organization | 41 |
| contracts | 80 | organizationSnapshot | 9 |
| cryptoEngine | 222 | **passport (new)** | 12 |
| evidence | 17 | persistence | 5 |
| graph | 12 | **phase03Operations (new)** | 9 |
| health | 3 | registryUpdates | 26 |
| intelligence | 17 | seedDemo | 5 (+1) |
| liveIntelligence | 7 | **trustNetwork (new)** | 7 |
| liveMapping | 32 | **livePhase03 (new)** | 6 |

The 632 Phase 02 tests all still pass, and none was removed or skipped. The 55 additional tests are 35 in new or
extended suites plus 20 contract-fixture tests for the 20 new schemas.

Legitimate expectation updates, with no assertion weakened:

- `health.test.ts`: contract version 1.5.0.
- `organization.test.ts` / `persistence.test.ts`: migration count 5.
- `organizationSnapshot.test.ts` / `liveMapping.test.ts`: `continuous_reassessment` is now `available` at
  `/reassessment/runs`, and there are no unavailable analytics.
- `seedDemo.test.ts`: a 30 s per-test timeout on its file-database tests, which had timed out under load on the
  unmodified baseline too.
- The mock contract version shown in demo mode (`adapters.ts`) is now 1.5.0.

## 8. API inventory

The full reference is in `docs/API_V1.md`. Unauthenticated: `GET /health`, `POST /api/v1/assess` (and the `/assess`
alias). Everything else requires a Bearer key and explicit permissions.

| Area | Endpoints |
|---|---|
| Registry & graph (P00–01) | `/suppliers`, `/product-versions`, `/business-services`, `/crypto-assets` (POST/GET/PATCH), `/graph/edges`, `/graph/nodes`, `/graph/traverse` |
| Evidence (P00) | `/evidence`, `/evidence/:id[/history]`, `/evidence/:id/transitions`, `/evidence/stale-check` |
| CBOM (P00) | `/suppliers/:id/cbom-ingestions`, `/suppliers/:id/crypto-inventory`, `/cbom-ingestions/:id` |
| Organization (P01) | `GET/PATCH /organization`, `GET /organization/snapshot` |
| Intelligence (P02) | `/intelligence/{crypto-inventory,supplier-readiness[/:id],risk,blast-radius,migration-blockers}` |
| Migration (P02) | `/migration/plans[/:id]`, `/plans/:id/{tasks,alternatives,schedule,simulate,optimize}`, `/migration/tasks/:id`, `/migration/alternatives/:id`, `/migration/commitments` |
| **Passports (P03)** | `POST/GET /passports`, `GET /passports/:id`, `GET /passports/trust-store`, `POST /passports/verify`, `POST /passports/:id/revoke` |
| **Trust (P03)** | `/trust/invitations` (+ `/:id/revoke`, `/accept`, `/decline`), `/trust/relationships`, `/trust/evidence-requests`, `/trust/inbox/evidence-requests` (+ `/:id/{preview,approve,decline}`), `/trust/grants/{received,issued}`, `/trust/grants/:id/{evidence,revoke}`, `/trust/history` |
| **Discovery (P03)** | `GET /discovery/adapters`, `/discovery/authorizations` (+ `/:id/revoke`), `POST /discovery/imports`, `GET /discovery/jobs` |
| **Operations (P03)** | `GET /reassessment/runs`, `POST /reassessment/run`, `GET /actions`, `GET /alerts`, `GET /reports/migration-decision` |

New permissions: `passport:issue`, `passport:verify`, `passport:revoke`, `supplier:invite`, `supplier:respond`,
`evidence:share`, `discovery:request`.

## 9. Database migrations

The migration list is append-only, in `src/db/database.ts`. No released migration was edited.

| Version | Content |
|---|---|
| v1 | core registry, edges, evidence, evidence history |
| v2 | `cbom_ingestions` |
| v3 | organization constraints and revision |
| v4 | migration plans, tasks, alternatives, commitments |
| **v5 (Phase 03)** | `passports`, `passport_revocations` (append-only), `supplier_invitations` (code SHA-256 only), `evidence_requests`, `consent_records`, `evidence_grants`, `trust_history` (append-only, no-update/no-delete triggers), `discovery_authorizations`, `discovery_jobs`, `reassessment_runs` (unique event key per organization) |

Every new table is keyed by `(tenant_id, org_id, …)`. `trust_history` records both owner and counterpart scope. The
manual rollback (drop the v5 tables, delete `schema_migrations` row 5) is documented in the migration comment.

## 10. Scoring methodologies

These are unchanged from Phase 02, so `INTELLIGENCE_METHODOLOGY_VERSION` stays 1.0. Details are in
`docs/QUANTUM_INTELLIGENCE_ENGINE.md`.

- **Supplier readiness score**: the weighted mean of asset points (post-quantum 100, hybrid 70, transitional 60,
  vulnerable 0). Weights are by priority (3/2/1), halved for capability-only evidence. The score is `null` when
  nothing is assessed.
- **Readiness class**: `insufficiently_assessed` below 50 % coverage. `ready` only when coverage is 100 %, every asset
  is post-quantum, no evidence is stale and confidence is ≥ 0.45.
- **Risk propagation**: the maximum reachable level with optional-edge attenuation; cycle-safe, depth 20; unknown
  makes the result uncertain, never "none".
- **Blast radius** is modeled from recorded edges and is never an observed incident.
- **Blockers**: 11 rules with stable ids.
- **Phase 03 additions**: no new score. Passports summarize the existing assessment counts. Actions and alerts map
  existing blockers, evidence states, plan feasibility and passport states to prioritized items, each with its source.

## 11. Scheduling methodology

Critical path method: Kahn topological order, forward and backward passes, zero-slack critical tasks.

- Durations are elapsed calendar days from `planning_start`; resources are unlimited and parallel.
- `completion_week = ceil(total_days / 7)`.
- Cycles and invalid references are refused on write, and the evaluator reports `invalid_plan`.

Details are in `docs/MIGRATION_ENGINE.md`.

## 12. Optimization assumptions

The optimizer runs a deterministic, bounded and exhaustive enumeration of the plan's **stored** alternatives (up to
1000 combinations, disclosed in the result). Its objective is the lowest total cost among feasible candidates, then
the earliest completion. Money is integer minor units with no currency conversion. The optimizer is optimal only
within that search space, and it recommends without saving anything.

## 13. Passport signature algorithm

- **Algorithm**: Ed25519 (`node:crypto` `sign(null, …)` / `verify`, PKCS#8 private key). ML-DSA-65 is accepted only
  when the runtime supports it. No custom cryptography is used. **Ed25519 is not post-quantum**: the passport is a
  *quantum-readiness* document, not a post-quantum-signed one.
- **Signed content**: the JCS (RFC 8785) canonical form of the whole passport except `signature` and `revocation`
  (`passportSigningInput`). This covers:
  - id, schema version, issuer and key id, subject (supplier, product version);
  - crypto claims with their evidence states;
  - evidence ids and record SHA-256 digests;
  - the assessment ruleset and methodology versions, the summary counts and the limitations;
  - `issued_at` and `valid_until`.

  `signature.key_id` and `signed_at` must match the signed `issuer.key_id` and `issued_at`.
- **Verification order**: schema → algorithm → issuer trust → signature → issue time → revocation → validity window →
  evidence-digest consistency (only inside the issuing scope).

## 14. Trust model

- Verification trusts only keys in this deployment's **explicit trust store**: the configured signing key plus the
  public keys in `QSHIELD_PASSPORT_TRUST_FILE`, with status active, retired or compromised.
- A key embedded in a passport is never trusted, and unknown issuers return `untrusted_issuer`.
- Private keys are loaded server-side from a 0600 file and are never serialized, returned or logged. The trust-store
  endpoint returns public keys only.
- Revocation is append-only and visible to the issuer and to grantees of a grant covering the passport. Others get
  `revocation_unknown`, never a false `valid`.
- **A valid passport proves authenticated origin and integrity under this trust store. It does not prove that the
  claims are true, that cryptography is deployed as described, or that any product or organization is quantum-safe.**
  Every verification result carries this statement.
- Supplier principals' passports are marked `self_attested`.

## 15. Privacy model

- Raw CBOMs and source code stay in the browser. The CBOM parser runs client-side and only the sanitized inventory is
  sent; the server stores no raw CBOM bytes.
- The user sees the exact outgoing payload before approving a discovery import or an evidence share.
- Evidence leaves a supplier's tenant only through an explicitly approved, scoped (requested kinds only), expiring and
  revocable grant. The package is a projection without subject ids, tenant or org, and unapproved records are never
  exposed.
- Invitation codes and API keys are stored only as SHA-256 hashes. Tokens live in git-ignored files, never in browser
  storage: the Vite dev proxy injects them server-side.
- The privacy guard is unchanged and applies to all new routes. Error messages never echo submitted values. The
  logger takes scalar fields only.
- Discovery is consent-gated and import-only. No code path contacts an external system.

## 16. Automated test results

687/687 tests passed in 22 files (section 7). New suites:

- `passport.test.ts`: valid signature, modified signed fields, modified signature, unknown issuer, untrusted or
  compromised key, expired, not yet valid, revoked, unsupported algorithm, malformed, unauthorized issue and revoke,
  cross-tenant access, no private material in responses or the database.
- `trustNetwork.test.ts`: accept and decline, reused, unknown and expired codes, requests, duplicates, invalid
  transitions, scope refusal, consent approval and rejection, grant expiry and revocation, inactive relationship,
  permissions and 401, cross-tenant isolation, immutable history, passports shared via grant.
- `phase03Operations.test.ts`: reassessment events, stale check, idempotency, no published events, pruning to 200,
  tenant scope; discovery adapters, provenance, duplicate import, out-of-scope, expired and revoked refusals; actions,
  alerts and the report on the seed.
- `livePhase03.test.ts`: frontend guards against real API responses (including tampering), fail-closed cases, CSV
  injection and exact money conversion.

## 17. Runtime results (27/27)

Run against a fresh database seeded by `start-demo.ps1` (temp state dir and database, ports 3100/5273/5274):

1. Health is unauthenticated and reports contract 1.5.0.
2. A protected route without a key returns 401.
3. The enterprise snapshot shows 5 fictional suppliers, with reassessment available.
4. Intelligence: 7 assets (4 vulnerable), 5 suppliers' readiness, 8 edges, risk propagation, a Helix blast radius
   (3 affected nodes, 2 business services), 6 blockers (2 critical) and a 5-task critical path.
5. Baseline/Delay: week 15, 2027-04-19, INR 20 lakh, deadline exceeded.
6. Upgrade: week 11, 2027-03-22, INR 28 lakh, feasible.
7. Replace: week 10, 2027-03-15, INR 34 lakh, over budget.
8. The optimizer recommends Upgrade.
9. A 35 lakh budget makes Replace feasible.
10. A 2027-04-19 deadline makes Delay feasible and recommended.
11. A 19 lakh budget gives `no_feasible_plan`.
12. Overrides change the result: cost 29 lakh, completion 2027-04-09.
13. The plan revision and schedule are unchanged afterwards.
14. The trust store reports Ed25519 and exposes no private material.
15. Passport issued: valid; the tampered copy gives `invalid_signature`.
16. Invitation created, with its `qsi_` code shown once and never listed.
17. The supplier sees the accepted relationship and the open request.
18. Preview; out-of-scope evidence refused (422); approval returns 201.
19. The enterprise package equals the preview and leaks nothing private.
20. After revocation, the enterprise gets 403 `grant_revoked`.
21. Discovery: unknown authorization 422, out-of-scope 403, authorized import 201, CryptoDrishti not connected.
22. 5 reassessment runs, including the import and grant triggers.
23. Actions, alerts (feed not connected) and the report (Upgrade recommended, labelled fictional).
24. Cross-tenant plan, supplier, evidence and passport reads all return 404.
25. The privacy guard refuses path-like content without echoing it.
26. A revoked passport verifies as `revoked`.
27. Dev proxies: correct per-workspace scope; a foreign origin is refused.

The temporary database and keys stayed in the session scratch directory, outside the repository.

## 18. Browser results (26/26)

Headless Edge ran against the running demo:

- all 18 enterprise routes rendered with live markers;
- passport flow: sign → valid → tampered copy invalid;
- Impact Simulation shows the backend baseline (week 15 / 2027-04-19);
- a 13-step two-party evidence flow: Approve disabled until confirmed, internal questionnaire not offered, enterprise
  sees exactly 2 records, supplier revokes, enterprise denied;
- plan editor: Helix ledger cost 3 → 4 lakh gives INR 21 lakh, and restoring gives INR 20 lakh;
- 4 supplier-workspace routes.

Expected console entries, reported rather than hidden: the pre-existing `favicon.ico` 404, and 403 permission probes
on the supplier UI. The scenario dropdown on Impact Simulation, exports, printing and the decline paths were **not**
automated; they are listed as manual in `docs/MANUAL_UI_CHECKLIST.md`.

## 19. Deployment instructions (local only)

Public or cloud deployment is not configured and was not authorized. Use the local demo:

```powershell
npm.cmd ci; cd frontend; npm.cmd ci; cd ..
npm.cmd run demo:start      # API 127.0.0.1:3000, enterprise UI :5173, supplier UI :5174
npm.cmd run demo:stop
```

Manual alternative: `npm run auth:create-key -- … [--token-file f]`,
`npm run passport:create-key -- --file k.json --trust-file t.json`, and `npm run seed:demo -- --db data/dev-demo.db
--with-supplier`. Then set `QSHIELD_API_KEYS_FILE`, `QSHIELD_DB_PATH`, `QSHIELD_PASSPORT_SIGNING_KEY_FILE` and
`QSHIELD_PASSPORT_TRUST_FILE`, and run `npm run dev`. Start the frontend with `VITE_API_MODE=real` and
`QSHIELD_DEV_TOKEN_FILE=<token file>`, then `npm run dev`. The walkthrough is in `docs/DEMO_GUIDE.md`.

## 20. Known limitations

- **Identity**: development-grade API keys, refused when `NODE_ENV=production`. There are no users, sessions,
  rotation or audit log, and invitation codes travel out of band.
- **Events**: in-memory and at-most-once; reassessment is not replayed after a restart; there is no scheduler.
- **Signing**: Ed25519 is not post-quantum, keys are file-based, and there is no key-rotation workflow or HSM. Passport
  revocation status is visible only to the issuer and grantees.
- **Integrations**: no external advisory feed, no CryptoDrishti, no active discovery.
- **Testing**: there is no frontend test runner, and the React components have no automated tests (only pure modules
  and the browser run).
- **Scale**: single-process synchronous SQLite; snapshot collections capped at 500 items; optimizer capped at 1000
  combinations; CPM assumes unlimited resources and calendar days.
- **Validation scope**: all validation ran on Node 26.15.0 and Windows only.

## 21. Future production improvements

- A real identity provider (OIDC), with supplier organizations as federated principals, plus audit logging and rate
  limiting.
- A durable outbox with a dispatcher and scheduler, replay after restart, and automatic re-assessment on ruleset
  change.
- HSM or KMS-backed signing keys, key rotation and a published revocation list; post-quantum signatures (ML-DSA) once
  runtime support is dependable.
- Real scanner connectors (CryptoDrishti) behind the existing adapter boundary, and a curated advisory feed with
  provenance.
- A frontend test runner and component tests, CI with a dependency audit, lint, coverage thresholds and fuzzing of
  the privacy guard and CBOM parser.
- PostgreSQL with row-level security if multi-process scale is needed (requires approval; SQLite is kept for now).
