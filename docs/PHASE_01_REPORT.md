# Phase 01 — Live Organization and Data Foundation: report

Branch `development/qshield-v2`, on top of `bb52cca` (Phase 00). **All changes are uncommitted.** Validation was run on
2026-12-12, Windows 11, Node 22, and the results below are the outputs observed in that session.

## 1. Summary

Organizations now have a backend home for their migration budget and deadline. The live frontend reads a persisted,
read-only organization snapshot. The four registry entities can be updated but not deleted. The frontend has a typed
mapping layer, so live data is never mixed with the fictional demo dataset. Analytics that no backend engine computes
yet are shown as "not available", and are never computed in the browser.

## 2. Contract (1.2.0 → 1.3.0, additive)

- **`Organization`** gains optional `migration_budget`, `migration_deadline` and `updated_at`.
  - `migration_budget` = `{amount_minor, currency}`: an integer of minor units, 0..2^53−1, in INR, USD, EUR or GBP.
  - `migration_deadline` is a real ISO calendar date between 2000 and 2100.
  - The existing optional `sector` and `display_name` are reused.
- **New schemas:**
  - `MigrationBudget`, `OrganizationUpdate`, `OrganizationSnapshot`.
  - `SupplierUpdate`, `ProductVersionUpdate`, `BusinessServiceUpdate`, `CryptoAssetUpdate`.
- **Generated files:** JSON Schemas regenerated (30 retitled, 7 new). Seven fixtures appended to `fixtures/v1/contracts.json`.
- **Missing ≠ zero:** an absent budget or deadline means "not configured", and `amount_minor: 0` is a real zero budget.

## 3. Database (migration v3, append-only)

- `organizations` gains:
  - `revision` (≥ 1, default 1);
  - `migration_budget_minor`, an INTEGER with a typeof-integer CHECK and ≥ 0;
  - `migration_budget_currency`, with a CHECK IN the four currencies;
  - `migration_deadline`, with a date GLOB CHECK.
- Insert and update triggers require the budget amount and currency to be set together.
- Existing rows get NULL constraints. No invented values.
- Manual rollback is documented in the migration comment.
- `migrate(db, upTo)` enables upgrade tests.

## 4. API

Full details are in `docs/API_V1.md`.

- **`GET /api/v1/organization`** (graph:read)
  - Returns `{data, meta:{revision}}`.
  - Returns 404 `organization_not_provisioned` until the organization exists.
- **`PATCH /api/v1/organization`** (**org:admin**)
  - The body is strict. `null` clears a field.
  - An optional `expected_revision` gives a 409 `version_conflict` when stale.
  - `id`, `tenant_id` and `created_at` are immutable.
  - The update happens in one transaction.
- **`GET /api/v1/organization/snapshot`** (graph:read)
  - Read-only, returned in deterministic order, with at most 500 items per collection and a `truncated` flag.
  - Evidence and CBOM summaries are included only with evidence:read; without it they are marked `not_permitted`.
  - The 8 analytics are reported as `not_available` with their planned phase.
  - Raw CBOM content, assessment inputs, digests, file names, key hashes and credentials are never included.
  - There is no snapshot write endpoint.
- **`PATCH` for suppliers, product versions, business services and crypto assets** (graph:write)
  - The body is a strict partial.
  - IDs, scope and ownership links are immutable, and there is no DELETE.
  - A `verified` asset with CBOM provenance cannot have its facts changed: 409 `verified_record_locked` or `provenance_locked`.
  - When an asset's facts change, its stored `quantum_risk` and `confidence` are invalidated and the response carries `meta.reassessment_required`.
- CORS now allows PATCH. `/organization` was added to `PROTECTED_V1_PATHS`.

## 5. Frontend

- **Mapping and live API modules:**
  - `api/liveContracts.ts`: response guards.
  - `api/liveMapping.ts`: maps backend data to the view model; exact conversion between minor units and text; fixed error messages.
  - `api/liveApi.ts`.
  - `api/demoOrganization.ts`.
- **`realAdapter`:** implements `getOrganizationSnapshot`, `saveOrganizationOnboarding` (revision-checked), `updateSupplier` and `createSupplier`. It has **no** `saveOrganizationSnapshot`, so bulk overwrite is impossible.
- **`OrganizationContext`:**
  - In live mode, failures never fall back to demo data.
  - `updateSnapshot` refuses in live mode.
  - On 401 without the dev proxy, the user can enter a key that is kept in memory only.
- **Live pages:**
  - Executive Overview (`LiveExecutiveOverview`).
  - Onboarding: budget with currency and an exact preview, deadline, sector, name.
  - Cryptographic Inventory, Supplier Intelligence (add, edit alias and tier), Digital Twin (stored edges plus ownership; risk shown as unknown).
  - CBOM and Privacy.
- **Gated pages:** the remaining 11 routes are wrapped in `LiveGate`, which shows "not available in live mode (phase NN)". Demo mode is unchanged.
- **Demo dataset:** the budget became `{amountMinor: 1_850_000_000, currency: "USD"}`. Saved state using the legacy `budgetUsd` is migrated.

## 6. Dev seed

`npm run seed:demo -- --db <path>` seeds the fictional "Foray National Bank":

- Data: 5 suppliers, 4 products, 3 services, 3 evidence records, 4 assets and 8 edges.
- Constraints: an INR 30 lakh budget (300,000,000 paise) and a deadline of 2027-03-29, which is the scenario start 2027-01-04 plus 12 weeks.
- Safety:
  - Requires `--db` and refuses `NODE_ENV=production`.
  - Writes through the HTTP API, using an ephemeral key held in memory that is never printed.
  - Idempotent: existing records are detected, and the revision is not bumped again.

## 7. Documentation fixed

- `API_V1.md`: version, assess output, CBOM section, organization, snapshot and PATCH sections, error codes.
- `README.md`: expected-response fixture and status.
- `ASSESSMENT_ENGINE.md`: removed the false claim that a "risk engine flags reassessment".
- `TEAM_CONTRACTS.md` and `ROADMAP.md`: status updates; the latter is marked historical.
- `IMPLEMENTATION_STATUS.md`, `MASTER_ROADMAP.md`, `CLAUDE.md`.

## 8. Tests (executed)

| Suite | Tests |
|---|---|
| Previous baseline | 433 (unchanged; 2 literals updated: health `1.3.0`, migration count 3) |
| Contract fixtures (`it.each` over the 7 new schemas) | +7 |
| `tests/organization.test.ts` | 41 |
| `tests/organizationSnapshot.test.ts` | 9 |
| `tests/registryUpdates.test.ts` | 26 |
| `tests/liveMapping.test.ts` (frontend mapping, from real API responses) | 32 |
| `tests/seedDemo.test.ts` | 4 |
| **Total** | **552 passed / 552, 14 files** |

- `npm run typecheck`: clean.
- `npm run build`: clean.
- `frontend: npm run build`: clean (`tsc -b && vite build`).

## 9. Runtime smoke test

Setup:

- Temp DB and temp keys in a scratch directory. Keys were made with `create-api-key --file`, and the tokens were redirected to files and never displayed.
- API on 127.0.0.1:3917, Vite on 127.0.0.1:5199.

API checks (**34/34 passed**):

- Health 1.3.0; 401s and 403s.
- Seeded constraints persisted; budget 0 accepted as a real value.
- Revision conflict.
- 9 invalid PATCHes rejected with nothing changed.
- Cross-tenant organization creation without defaults; cross-tenant isolation (snapshot, and 404 on PATCH).
- Graph-only key gets `not_permitted`; query parameters rejected.
- Supplier PATCH; ownership immutable; `reassessment_required` returned; no DELETE.
- Privacy guard rejects without echoing; CORS PATCH; 415 on non-JSON.

Vite dev auth proxy:

- Live snapshot and PATCH worked through the proxy.
- Foreign origin, cross-site and non-API paths returned 403.
- The token was not in the served modules, and no `qsk_` appeared in the server or Vite logs.

Restart persistence: after restarting the API, the budget, deadline, sector, revision and supplier edit were all present.

All processes I started were stopped afterwards, and ports 3917 and 5199 were confirmed free.

## 10. Manual UI verification (browser automation was not run)

No browser test was executed, so these steps should be done by hand:

1. Start the API with a seeded dev DB and a key that includes `org:admin`.
2. Start the frontend: `cd frontend; QSHIELD_DEV_TOKEN_FILE=<token file> QSHIELD_DEV_API_TARGET=http://127.0.0.1:3000 VITE_API_MODE=real npm run dev`.
3. Overview should show ₹30,00,000, 29 Mar 2027, the registry counts and the "Not yet available" list.
4. On Onboarding, change the budget, save, and reload. The value should persist and the revision should go up.
5. Enter `1.234` or `-5` as the budget. A visible error should appear and nothing should be saved.
6. On Suppliers, add a supplier and edit its tier. Both should persist after reload.
7. Open `/risk` and `/simulation`. Each should show "not available in live mode".
8. Stop the API and reload. An error should appear, with no demo data.
9. Switch back to demo mode. All pages should be unchanged.

## 11. Security and privacy

No authentication, tenant-isolation or privacy-guard checks were weakened. New PATCH bodies pass through `privacyGuard`.
No secrets are stored in the browser (the key is held in memory only, or in the dev proxy). Nothing new is logged. No
raw CBOM or source code is stored. No new dependencies were added.

## 12. Limitations and deferred items

- The budget has no FX conversion. The demo-only heuristics compare USD budgets only.
- Domain, discovery authorization and assessment mode are not persisted; consent records are planned for Phase 02.
- Snapshot collections are capped at 500 with no paging.
- There is no edge update and no archive or delete.
- Mock health still reports `contract_version` 1.0.0; this applies to demo mode only.
- Invitations, consent, readiness, risk, critical path, simulation, optimization, Passport and reassessment are out of scope.
- Production identity is still the local-dev API keys.
