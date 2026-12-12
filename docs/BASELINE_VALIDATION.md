# QShield V2 — Baseline Validation Report (Phase 00)

Date: 2026-12-12. All results below come from commands actually run in this session.

## 1. Git baseline

| Item | Value |
|---|---|
| Working directory | `D:\codered\Qshield-Dev` (git worktree; main checkout `D:\codered\Qshield` is on `feature/backend-core` @ 1e0f299) |
| Branch | `development/qshield-v2` |
| HEAD | `065e9d1d4ed947657010466d2e4b9055d74064a4` "Complete Member 2 assessment API and Member 3 CBOM integration" |
| Expected baseline | `065e9d1` from `integration/qshield-full`: **matches** (`origin/integration/qshield-full` = HEAD) |
| Contains `origin/feature/backend-core` (1e0f299) | yes (ancestor of HEAD) |
| Contains `origin/feature/frontend` (bbdaad1) | yes (ancestor of HEAD; merged in 03c1382) |
| Contains `origin/main` (3e0ae3f) | yes |
| Working tree at start | clean |
| Remote branches | `origin/main`, `origin/feature/backend-core`, `origin/feature/frontend`, `origin/integration/qshield-full` |

No discrepancy found. No branches were created, deleted, reset, merged or pushed.

## 2. Environment

| Tool | Version | Requirement |
|---|---|---|
| OS | Windows 11 Home 10.0.26300 | — |
| Node.js | v26.15.0 | `>= 22.13` (built-in `node:sqlite`) ✔ |
| npm | 11.21.3 | — |
| Git | 2.56.1.windows.2 | — |
| Backend TypeScript | 7.0.x (lockfile) | — |
| Frontend TypeScript / Vite | ~5.6.2 / 6.4.6 | — |

`npm` ran through Git Bash, so the PowerShell `npm.ps1` execution-policy problem did not come up. On PowerShell use
`npm.cmd`.

## 3. Commands executed

| # | Directory | Command | Result |
|---|---|---|---|
| 1 | root | `npm ci` | ✔ 145 packages, 0 vulnerabilities, lockfile unchanged |
| 2 | frontend | `npm ci` | ✔ 140 packages, 0 vulnerabilities, lockfile unchanged |
| 3 | root | `npm test` | ✔ 9 files, 433 tests passed |
| 4 | root | `npm run typecheck` | ✔ 0 errors |
| 5 | root | `npm run build` | ✔ 0 errors (`dist/`) |
| 6 | frontend | `npm run build` | ✘ **1 TS error** (defect D1), ✔ after the fix |
| 7 | root | `npx vitest run --reporter=json` | per-file counts below |
| 8 | root | `node dist/server.js` (isolated DB and keys) plus the smoke script | 30/30 checks passed |
| 9 | frontend | `vite` dev server with the dev auth proxy | proxy missing (defect D2), ✔ after the fix |
| 10 | all | Re-run of 3–6 after the fixes | ✔ all green |

**Dependency warnings.** Both installs printed `npm warn install-scripts … esbuild (postinstall: node install.js)`
"not yet covered by allowScripts". This is npm 11's install-script policy: esbuild's postinstall did not run.
esbuild still works through its platform package (tsx, Vite and Vitest all ran). No change was made. If a
machine fails to load esbuild, run `npm install-scripts approve esbuild`.

## 4. Backend test results

| Metric | Value |
|---|---|
| Test files | 9 passed / 9 |
| Describe blocks (suites) | 51 |
| Tests | **433 passed, 0 failed, 0 skipped, 0 todo** |
| `.skip` / `.only` / `.todo` in `tests/` | none |

| File | Tests |
|---|---|
| `tests/cryptoEngine.test.ts` | 222 |
| `tests/cbomIngestion.test.ts` | 81 |
| `tests/assess.test.ts` | 45 |
| `tests/contracts.test.ts` | 33 |
| `tests/evidence.test.ts` | 17 |
| `tests/auth.test.ts` | 15 |
| `tests/graph.test.ts` | 12 |
| `tests/persistence.test.ts` | 5 |
| `tests/health.test.ts` | 3 |

Typecheck: 0 errors. Build: 0 errors. No runtime compatibility problems on Node 26 (`node:sqlite` works with no
warning output in the server log).

## 5. Frontend build results

| Check | Before fix | After fix |
|---|---|---|
| `tsc -b` | ✘ `src/pages/MigrationCommandCentre.tsx(82,217): TS2345 Argument of type 'string' is not assignable to parameter of type 'SetStateAction<"retain" \| "upgrade" \| "replacement" \| "redesign">'` | ✔ |
| `vite build` | not reached | ✔ 1622 modules; `index.js` 391.40 kB (109.59 kB gzip), CSS 45.09 kB |
| Missing modules / broken imports | none | none |
| Test or lint scripts | none defined (`dev`, `build`, `preview` only) | — |

## 6. Runtime smoke tests

Setup: `node dist/server.js` with `HOST=127.0.0.1 PORT=3000 CORS_ORIGINS=http://localhost:5173`, and
`QSHIELD_DB_PATH` and `QSHIELD_API_KEYS_FILE` pointing to a temporary scratch directory outside the repo. Three local
keys were made with `scripts/create-api-key.ts`, each with a 1-day expiry: full (graph and evidence read/write in
`t-smoke/org-smoke`), read-only (`graph:read`, same scope) and other-tenant (`graph:read` in `t-other/org-other`). The
tokens were written to files and never printed. `grep qsk_` over the smoke output and the server log found 0 matches.

| # | Check | Result |
|---|---|---|
| 1 | `GET /health` | ✔ 200, `contract_version` 1.2.0 |
| 2 | `POST /api/v1/assess` with `fixtures/approved-request.json` | ✔ 200, deep-equal to `fixtures/expected-assessment-response.json` |
| 3 | `POST /assess` (v0.2 alias) | ✔ same |
| 4 | Raw CBOM (`fixtures/reject-raw-cbom.json`) | ✔ 400 `raw_cbom_not_accepted` |
| 5 | Sensitive extra field (`fixtures/reject-sensitive-extra-field.json`) | ✔ 400, value not echoed |
| 6 | Form-encoded body | ✔ 415 |
| 7 | Unauthenticated GET on `/suppliers`, `/graph/nodes`, `/evidence`, `/cbom-ingestions/x` | ✔ 401 with `WWW-Authenticate: Bearer` |
| 8 | Unknown well-formed token | ✔ 401 |
| 9 | Read-only key `POST /suppliers` | ✔ 403 `forbidden` |
| 10 | Full key `POST /suppliers` | ✔ 201 |
| 11 | Body containing `tenant_id` | ✔ 400 |
| 12 | `GET /suppliers` | ✔ lists the created supplier |
| 13 | Other tenant `GET /suppliers/:id` / list | ✔ 404 / empty list |
| 14 | Demo CBOM fixture parsed by the **frontend** parser (`frontend/src/cbom/cyclonedx.ts`) in Node | ✔ 9 algorithms, 2 unparsed; payload has no `bomFormat`/`specVersion`/`cryptoProperties` |
| 15 | `POST /suppliers/:id/cbom-ingestions` | ✔ 201, ruleset 2.2.0, 9 results, 2 unparsed |
| 16 | Same artifact again | ✔ 409 `duplicate_artifact` |
| 17 | `GET /suppliers/:id/crypto-inventory` | ✔ 200, 8 `assessed`, 1 `insufficient_data` |
| 18 | Other-tenant inventory | ✔ 403. **Note:** that key lacked `evidence:read`, so this shows permission denial, not scope filtering. Cross-tenant 404 for CBOM endpoints is covered by `cbomIngestion.test.ts` ("isolates tenants…"). |
| 19 | Stored crypto assets | ✔ 9, all `evidence_state: claimed` |
| 20 | Stored evidence | ✔ `sanitized_cbom`, `claimed`, `verification.status: unverified` |
| 21 | CORS preflight from `http://localhost:5173` | ✔ 204, `Access-Control-Allow-Origin` echoed |
| 22 | CORS from `http://evil.example` and `http://127.0.0.1:5173` | ✔ no ACAO (only listed origins are allowed: open the UI at `localhost`, not `127.0.0.1`) |
| 23 | `http://localhost:3000` reaches the backend bound to 127.0.0.1 | ✔ (resolved to 127.0.0.1 on this machine) |
| 24 | Vite dev server `GET /` | ✔ 200 |
| 25 | Dev auth proxy `GET /qshield-dev-api/api/v1/suppliers` | ✘ before the fix (SPA HTML returned, no proxy) → ✔ after: 200 JSON from the backend |
| 26 | Proxy with foreign `Origin` / `Sec-Fetch-Site: cross-site` / path outside `/api/v1` | ✔ 403 / 403 / 403 |
| 27 | Token absent from served browser modules (`liveClient`, `cbom/api`, `main`, `@vite/env`) and the production bundle | ✔ 0 matches |
| 28 | Production bundle has no dev-proxy flag | ✔ (dead-code eliminated) |

All servers started for testing (backend and Vite) were stopped afterwards, including an orphaned Vite child process
started by this session. Ports 3000 and 5173 were confirmed free. The smoke database and keys stay in the session
scratch directory, outside the repository.

## 7. Defects found

| ID | Severity | Defect | Root cause |
|---|---|---|---|
| D1 | High (frontend build broken) | `MigrationCommandCentre.tsx:82` TS2345: frontend `npm run build` fails | Regression in `bbdaad1`: the state was narrowed to a union and the reader's `as keyof typeof strategies` cast removed, but the setter still receives `Object.entries(strategies)` keys, which are typed `string` |
| D2 | High (documented dev integration silently broken) | Vite dev auth proxy (`QSHIELD_DEV_TOKEN_FILE`) never activates; `devAuthProxy` is always false | `frontend/vite.config.js` (and `.d.ts`) were stale `tsc` outputs committed in `a6d4345`. Vite resolves `vite.config.js` **before** `vite.config.ts`, so the proxy config added in `065e9d1` was never loaded. `tsconfig.node.json` now has `noEmit`, so the stale files are never regenerated. `docs/CBOM_INGESTION.md` wrongly said the `.js` was "mirrored". |
| D3 | Low (docs) | Stale or incorrect docs | See `docs/IMPLEMENTATION_STATUS.md` → "Known contract and documentation mismatches" (API_V1 contract version and missing CBOM section, README placeholder claim, TEAM_CONTRACTS/ROADMAP "awaiting", nonexistent "risk engine") |
| D4 | Medium (functional gap, not a regression) | In live mode every snapshot-based page errors | `realAdapter.getOrganizationSnapshot` deliberately throws "pending"; there is no backend organization/snapshot API |
| D5 | Low | Frontend domain model differs from backend contracts | Separate camelCase demo model (`types/domain.ts`) |
| D6 | Info | npm `allowScripts` warning for esbuild postinstall | npm 11 policy; no functional effect seen |

## 8. Fixes applied (minimal, uncommitted)

| Fix | Files | Justification |
|---|---|---|
| F1 (D1) | `frontend/src/pages/MigrationCommandCentre.tsx`: `setStrategy(key)` → `setStrategy(key as keyof typeof strategies)` | One-token type fix. The keys of the `as const` `strategies` object are exactly the four union members, so the behaviour is unchanged. Restores `npm run build`. |
| F2 (D2) | `git rm frontend/vite.config.js frontend/vite.config.d.ts` | Removes stale compiled artifacts so Vite loads the maintained `vite.config.ts`. Not regenerated (`noEmit`). Verified: proxy works, origin checks enforced, token never reaches the browser, production bundle unchanged (same hash `index-DB6eMYlS.js`). |
| F3 (D2 docs) | `docs/CBOM_INGESTION.md`, one sentence | Removed the now-false "mirrored in the tracked `vite.config.js`" claim and added a warning not to re-add one. |

No assertions, validation, authentication or privacy controls were changed. No dependencies were added or upgraded,
and no lockfiles changed.

## 9. Remaining blockers

None block development. Open items:

1. **Live mode is mostly non-functional** (D4/D5): only `/assess` and the CBOM page talk to the backend. This needs an
   organization/snapshot API and a contract mapping layer (Phase 01).
2. **No backend for the flagship features**: readiness, risk propagation, critical path, Impact Simulation and
   optimization exist only as interfaces plus frontend mocks (Phases 03–05).
3. **No frontend tests or lint**; UI behaviour is unverified apart from compilation.
4. **Production identity**: only local-dev API keys exist; `/assess` is unauthenticated.
5. Event bus has no subscribers and no durability; stale checks are manual.

## 10. Verification limitations

- **No browser automation was used.** These need manual checks in a browser at `http://localhost:5173`:
  - Navigation across all 18 routes in demo mode; check that pages render without console errors.
  - Privacy Settings: switch to live mode, check that snapshot pages show the "pending" error state (not demo data),
    then reset demo data.
  - CBOM page (live, with `QSHIELD_DEV_TOKEN_FILE` or a pasted key): pick a supplier, load
    `fixtures/cbom/demo-supplier-cbom.cdx.json`, review the payload, approve and submit, view the inventory, save and
    clear the local mapping. The same HTTP path was smoke-tested without the UI.
  - CBOM page in demo mode: check that nothing is submitted (Network tab).
  - Quantum Passport in live mode: `assessRecords` round trip.
  - Impact Simulation and Command Centre: confirm the "fictional/illustrative" labels are visible.
- The smoke test drove the frontend CBOM parser in Node (Web Crypto present), not in a browser.
- Cross-tenant inventory isolation was tested at runtime only as permission denial (see check 18).
- Tested on Windows/Node 26 only; Node 22.13 (the minimum) was not tested.
