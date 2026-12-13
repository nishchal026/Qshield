# QShield V2 — Claude Code project context

Team Foray · CodeRed '26 · Unisys PS-03 "Quantum Readiness Network Map".

## Objective

QShield is a privacy-first **Quantum Supply Chain Intelligence and Migration Orchestration Platform**. It answers:
*can this enterprise's whole technology supply chain complete a quantum-safe migration by a given deadline and within a
given budget — without the organization surrendering confidential source code?*

Four pillars: (1) supply-chain quantum readiness, (2) migration deadline feasibility, (3) migration budget feasibility,
(4) privacy preservation. Flagship capabilities: **Impact Simulation** and **migration optimization**.

Current state and plan: `docs/IMPLEMENTATION_STATUS.md`, `docs/BASELINE_VALIDATION.md`, `docs/MASTER_ROADMAP.md`.
Phases: 00 baseline ✅, 01 live organization ✅, 02 Quantum Intelligence and Migration Engine ✅ (`docs/PHASE_02_REPORT.md`),
03 Trust, Automation and Final Product Completion ✅ (`docs/FINAL_IMPLEMENTATION_REPORT.md`, uncommitted at the time of
writing). This is the final planned phase; further work needs the user's request. Demo: `docs/DEMO_GUIDE.md`.

## Team ownership (preserve teammates' work)

| Owner | Area | Main files |
|---|---|---|
| Nishchal Kumar Karn | Backend infra, DB, access control, integration | `src/app.ts`, `src/db/`, `src/repositories/`, `src/auth/`, `src/middleware/`, `src/routes/v1/{graph,evidence}.ts`, `src/services/{eventBus,accessControl}.ts` |
| Saibal Rane | Crypto assessment + quantum intelligence | `src/rules/assessRecord.ts`, `src/rules/crypto/{catalog,engine}.ts`, `docs/ASSESSMENT_ENGINE.md` |
| Rahul VP | Privacy-preserving CBOM ingestion, supplier evidence | `src/services/cbomIngestion.ts`, `src/routes/v1/cbom.ts`, `src/contracts/cbom.ts`, `frontend/src/cbom/`, `frontend/src/pages/CbomIngestion.tsx`, `docs/CBOM_INGESTION.md` |
| Pranav Raj | React frontend + dashboards | `frontend/src/**` (pages, components, adapters, demo dataset) |

Module interfaces per owner live in `src/services/boundaries.ts`. Implement behind those interfaces; extend existing
services rather than creating parallel ones.

## Architecture and stack

- **Backend**: modular monolith, Node.js **>= 22.13** (uses built-in `node:sqlite`), TypeScript (tsc 7), Express 5,
  Zod 4, ESM (`"type": "module"`, `.js` import suffixes). Entry `src/server.ts` → `createApp()` in `src/app.ts`.
- **Storage**: SQLite via `node:sqlite` (`DatabaseSync`). Do not replace SQLite without explicit approval.
- **Frontend**: React 18 + Vite 6 + Tailwind 3 + react-router 7 in `frontend/` (separate package, TypeScript 5.6).
- **Tests**: Vitest 5 + Supertest (backend, `tests/`). The frontend has **no test runner**; its pure CBOM logic is
  tested from `tests/cbomIngestion.test.ts`.
- Request pipeline: `requestContext → security headers → CORS allowlist → jsonOnly (415) → express.json (limit, strict)
  → [protected v1: authenticate → privacyGuard → requirePermission] → route → Zod → repository (tenant-scoped SQL)`.

## Repository structure

```
src/contracts/     Zod schemas = single source of truth for API/domain/event types (CONTRACT_VERSION in common.ts)
contracts/v1/      Generated JSON Schemas (npm run contracts:generate; a test fails if stale)
src/routes/        health, assess (unauthenticated), v1/{graph,evidence,cbom,organization,intelligence,migration,passports,trust,operations} (authenticated)
src/rules/         crypto assessment engine (catalog + engine) and RecordAssessor adapter
src/services/      boundaries (interfaces), eventBus, accessControl, assessmentService, cbomIngestion, organizationSnapshot,
                   intelligence/ (context, supplierReadiness, riskPropagation, migrationBlockers),
                   migration/ (criticalPath, planEvaluation, migrationEngine), Phase 03: passport/ (keys, passportService),
                   trust/trustNetwork, discovery/discoveryService, reassessment/reassessor, operations/operationsService
src/repositories/  SqliteGraphRepository, SqliteEvidenceLifecycle, SqliteOrganizationRepository, SqliteMigrationRepository (tenant-scoped)
src/db/            openDatabase + ordered migrations
src/auth/, src/middleware/   local-dev API keys, auth, privacyGuard, logger, errors, jsonOnly
scripts/           create-api-key.ts, create-passport-key.ts, generate-json-schemas.ts, seed-demo.ts, start-demo.ps1, stop-demo.ps1
fixtures/          request fixtures, v1/contracts.json (one valid example per schema), cbom/ demo CBOM (fictional)
tests/             Vitest suites
frontend/src/      pages/, components/ (live/ = live pages for Phase 02 analytics and Phase 03 trust/operations), api/ (adapters,
                   liveClient, liveMapping, liveIntelligence, liveAnalyticsApi, livePhase03, livePhase03Api), cbom/,
                   data/forayDataset.ts (fictional), simulation/ (demo only)
docs/              API_V1, ARCHITECTURE, ASSESSMENT_ENGINE, CBOM_INGESTION, TEAM_CONTRACTS, status/roadmap docs
prompts/           historical prompts (reference only)
```

## Commands

Windows PowerShell: use `npm.cmd` if `npm.ps1` is blocked by execution policy.

```bash
# backend (repo root)
npm ci
npm test                 # vitest run
npm run typecheck        # tsc --noEmit over src, tests, scripts
npm run build            # tsc -p tsconfig.build.json -> dist/
npm run dev              # tsx watch src/server.ts
npm start                # node dist/server.js
npm run contracts:generate
npm run auth:create-key -- --tenant t-demo --org org-demo --principal dev-1 \
  --permissions graph:read,graph:write,evidence:read,evidence:write[,org:admin,plan:read,plan:write,simulation:run,...] [--file path]
  [--token-file path] [--type user|supplier] [--expires-days N]
npm run seed:demo -- --db <dev db path> [--with-supplier]   # fictional Foray National Bank + plan-foray-pqc via the API; ephemeral key, never printed
                         # --with-supplier adds the fictional Helix supplier workspace t-helix/org-helix and an open evidence request
npm run passport:create-key -- --file <key.json> --trust-file <trust.json> [--alg Ed25519|ML-DSA-65]   # 0600, refuses overwrite
npm.cmd run demo:start   # Windows: scripts/start-demo.ps1 (keys under .qshield\demo, API :3000, UIs :5173/:5174); demo:stop

# frontend (frontend/)
npm ci
npm run build            # tsc -b && vite build
npm run dev              # vite (localhost:5173)
```

Env vars are **not auto-loaded** from `.env`; set them in the shell. Backend: `HOST` (127.0.0.1), `PORT` (3000),
`CORS_ORIGINS` (empty = no cross-origin), `BODY_LIMIT` (256kb), `QSHIELD_DB_PATH` (data/qshield.db),
`QSHIELD_API_KEYS_FILE` / `QSHIELD_API_KEYS`, `QSHIELD_PASSPORT_SIGNING_KEY_FILE` / `QSHIELD_PASSPORT_TRUST_FILE` (optional;
without a signing key passport issuance is 503). Frontend: `VITE_API_BASE_URL` (default http://localhost:3000),
`VITE_API_MODE=real` (force live), dev-only `QSHIELD_DEV_TOKEN_FILE` / `QSHIELD_DEV_API_TARGET` (dev auth proxy).

Only `frontend/vite.config.ts` may exist — never commit a `vite.config.js`: Vite loads it first and it silently
disabled the dev auth proxy before Phase 00.

## API contract conventions

- Contracts are defined once in Zod (`src/contracts`); TS types via `z.infer`; never redefine types elsewhere.
- Contract change procedure: edit Zod → `npm run contracts:generate` → update `fixtures/v1/contracts.json` →
  `npm test`. Additive = MINOR bump of `CONTRACT_VERSION`; breaking = MAJOR. **No breaking changes without approval.**
- Schemas are strict (`z.strictObject`): unknown fields → 400. IDs/tokens use restrictive patterns (no `/`, `\`,
  spaces, quotes).
- Request bodies on v1 never carry `tenant_id`/`org_id`; scope comes from the authenticated `AccessContext`.
- Updates are `PATCH` with a strict partial (`null` clears an optional field, empty body → 400); ids, scope and
  ownership links are immutable; there is no DELETE. Money is integer minor units + currency (`MigrationBudgetSchema`);
  never floats. Missing values stay absent/null, never defaulted to 0.
- Responses: entities `{data}`; lists `{data, page:{limit,offset,next_offset}}` (`limit` 1..100, `offset` ≤ 10000).
- Errors: `{"error":{code,message,request_id,issues?}}`. Never echo submitted values or unknown key names.
- `POST /api/v1/assess` response keys are fixed (`record_id, component_id, status, priority, reason,
  recommended_action`); the frontend checks them exactly.

## Privacy requirements (non-negotiable)

- Raw source code, raw CBOM contents and private cryptographic material stay **local** (browser / customer side).
  The server receives only explicitly approved, sanitized payloads.
- Share only explicitly approved sanitized evidence. The user must see the exact outgoing payload before submission.
- `privacyGuard` on protected routes rejects path/code/credential/key/CBOM-looking strings — never weaken it.
- The logger takes scalar fields only; never log bodies, error messages with user data, tokens or `Authorization`.
- Do not store raw CBOMs, file bytes, keys or credentials in SQLite, localStorage or logs.
- External discovery must be consent-gated; never scan or probe real organizations from this repo.

## Authentication and authorization

- Protected paths (`PROTECTED_V1_PATHS` in `src/app.ts`) require `Authorization: Bearer qsk_…` and an explicit
  permission (`requirePermission`). Absence of keys = deny all.
- Local-dev API keys: only SHA-256 hashes stored (`.qshield/`, git-ignored); refused when `NODE_ENV=production`.
- `/health` and `/api/v1/assess` (+ `/assess` alias) are unauthenticated by design (stateless). Adding auth there is a
  breaking change needing team agreement.
- **Tenant isolation**: every SQL statement binds `tenant_id` + `org_id` from the `AccessContext`; cross-scope IDs must
  be indistinguishable from missing ones (404/422). Every new table is keyed `(tenant_id, org_id, id)`.
- Permissions in use: `graph:read|write`, `evidence:read|write`, `org:admin` (only `PATCH /organization`),
  `plan:read|write` (migration planning), `simulation:run` (simulate/optimize, together with `plan:read`,
  `graph:read`, `evidence:read`). Intelligence endpoints need `graph:read` + `evidence:read`. Phase 03: `passport:issue|verify|revoke`,
  `supplier:invite` (enterprise), `supplier:respond` + `evidence:share` (supplier), `discovery:request`; reassessment,
  actions, alerts and the decision report need `graph:read` + `evidence:read`. Cross-organization evidence is reachable
  only through an accepted relationship and an active, unexpired, unrevoked grant (`/trust/grants/:id/evidence`). Snapshot
  evidence/CBOM sections require `evidence:read` and are reported `not_permitted` otherwise.
- New endpoints: add the path to `PROTECTED_V1_PATHS` if it is under a new prefix, add permission checks, and add
  401/403/cross-tenant tests.

## Database migration conventions

- Migrations are an ordered, append-only list in `src/db/database.ts`, tracked in `schema_migrations`, applied on open
  inside a transaction. **Never edit a released migration; add a new version.** Document a manual rollback in a comment.
- Tables store the validated contract document in `doc` (`json_valid` CHECK) plus indexed lookup columns.
- Use composite FKs within scope; append-only tables use no-update/no-delete triggers.
- `migrate(db, upTo)` can stop at an older version: use it to test upgrades from a previous schema (see
  `tests/organization.test.ts`).
- A DB newer than the build refuses to open. Local data: delete `data/` to reset. Never commit `*.db` files.

## Coding standards

- TypeScript strict, `noUncheckedIndexedAccess`. ESM with `.js` import suffixes in backend source.
- Validate all external input with Zod at the boundary (`parse()` in `src/routes/v1/validate.ts`).
- Parameterized SQL only. Keep routes thin; logic in services/repositories.
- Deterministic, explainable rules; no hidden numeric scores. Bump `ASSESSMENT_RULESET.version` on any rule change
  that can alter a classification, priority or explanation.
- Bump `INTELLIGENCE_METHODOLOGY_VERSION` (`src/contracts/intelligence.ts`) when readiness/risk/blocker rules change
  and keep `docs/QUANTUM_INTELLIGENCE_ENGINE.md` / `docs/MIGRATION_ENGINE.md` in step. Simulation and optimization must
  never write; demo flagship outcomes are computed from the seed, never hardcoded.
- Do not introduce new dependencies unless clearly necessary; never upgrade dependencies or regenerate lockfiles
  as a side effect.
- Match the surrounding code style; keep the existing frontend design, navigation and components.

## Epistemic rules (do not fabricate)

- Never fabricate readiness scores, verification results, signatures or test results.
- **Mock vs live must stay distinguishable**: mock data is labelled fictional/demo and carries `mode: "mock"`; live
  results carry `mode: "real"`. Live data reaches pages only through `frontend/src/api/liveMapping.ts`
  (`snapshot.source === "live"`); live failures never fall back to demo data; analytics come only from backend engines
  (live pages via `LiveSwitch` + `api/liveAnalyticsApi.ts` / `api/livePhase03Api.ts`, guarded by `api/liveIntelligence.ts` /
  `api/livePhase03.ts`); features without an engine are shown "not available" (`LiveGate`, now unused by routes, or an
  explicit "not connected" state), never computed in the browser. Never present the demo dataset or `simulation/impactEngine.ts` output as a real
  calculation.
- Unknown, missing or stale evidence is **uncertainty**, never evidence of safety. Absent `evidence_assurance` is
  unknown, never `capability`. Stored evidence states are never promoted; `verified` requires an independent principal.
- A system is not quantum-safe just because one algorithm is post-quantum: hybrids, unprotected functions,
  incomplete inventories and unverified deployment all limit the claim.
- A supplier CBOM is a declaration (`claimed`), not proof of deployment or absence.
- A valid Quantum Passport proves origin and integrity of a signed document under the configured trust store, not that
  its claims are true or that anything is quantum-safe. Its Ed25519 signature is not post-quantum.

## Testing requirements

- Every behavioural change gets regression tests (Vitest + Supertest, in-memory or temp-dir SQLite, no network).
- Security-relevant changes need tests for 401, 403, cross-tenant isolation and non-echo of sensitive input.
- Before claiming completion run: `npm test`, `npm run typecheck`, `npm run build`, and `frontend: npm run build`.
- Never skip, weaken or delete assertions to get green. Never claim tests passed unless they were executed in this
  session; report actual counts.

## Git safety

- Work on `development/qshield-v2` (baseline 065e9d1 from `integration/qshield-full`). Main branch: `main`.
- No force-push, no `reset --hard`, no branch deletion, no discarding local changes, no merging unrelated branches.
- Commit or push only when the user asks. Never auto-push.
- Never commit secrets, `.env`, `.qshield/`, API keys, tokens, private keys or database files.
- The git stash is shared with other worktrees: avoid bare `git stash`.

## Development workflow

1. Read the relevant docs and owner's code before changing it; prefer extending existing services.
2. Contract first (Zod), then repository/service, then route, then tests, then frontend adapter/page.
3. Keep changes minimal and phase-scoped; document limitations honestly in `docs/`.
4. Run the full validation set; update `docs/IMPLEMENTATION_STATUS.md` when a feature's status changes.
5. Smoke-test against an isolated DB (`QSHIELD_DB_PATH` in a temp dir) with locally generated keys; bind to localhost.
