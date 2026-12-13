# Architecture

> The sections below were written for the historical backend-core "Phase 2" and extended since; the current
> phase plan is in `MASTER_ROADMAP.md`. Phase 01 and Phase 02 (V2 numbering) additions are noted inline and at the end.

Modular monolith; one Express process; one local SQLite file. Request flow:

`requestContext (id + metadata-only log) → security headers → CORS allowlist → jsonOnly (415) → express.json (limit, strict) → [protected v1 (graph, evidence, CBOM, organization, intelligence, migration): authenticate (Bearer → AccessContext) → privacyGuard → requirePermission] → route → Zod → repository (tenant-scoped SQL)`

- **Contracts** (`src/contracts`): Zod is the source of truth; TS types via `z.infer`; JSON Schema generated from Zod. Current `CONTRACT_VERSION` 1.4.0 (Phase 02 added migration and intelligence schemas, additive).
- **Privacy**: raw CBOM, scans and evidence blobs stay client-side (Rahul's adapter + approval). The API sees only sanitized aliases. The logger accepts scalar fields only and never receives bodies, error messages or tokens. `privacyGuard` rejects path/code/credential/key/CBOM-looking strings on v1 graph/evidence routes.
- **Rules**: `RecordAssessor` injected via `createApp({ assessor })`; output validated, identity enforced.
- **Epistemics**: `EvidenceState` is distinct from record `evidence_assurance`, `QuantumRisk`, `BusinessImpact` and `Confidence`. Stored states are never promoted.

## Storage (`src/db`, `src/repositories`)
- Driver: Node's built-in `node:sqlite` (`DatabaseSync`, SQLite 3.5x) — maintained with Node, no native build. Path from `QSHIELD_DB_PATH` (default `data/qshield.db`, git-ignored; `:memory:` for ephemeral). Opened with foreign keys on, WAL, 5 s busy timeout.
- Migrations: ordered list in `src/db/database.ts`, tracked in `schema_migrations`, applied on open in a transaction. Add new versions; never edit released ones. Opening a DB whose schema is newer than the build fails (handle closed).
- Tables: `organizations`, `suppliers`, `product_versions`, `business_services`, `crypto_assets`, `dependency_edges`, `evidence`, `evidence_history`; v2 `cbom_ingestions`; v3 organization constraints; v4 `migration_plans`, `migration_tasks`, `migration_alternatives`, `supplier_commitments`. Each row is keyed `(tenant_id, org_id, id)` and holds the validated contract document (`json_valid` CHECK) plus indexed lookup columns. Constraints: composite FKs within scope, unique `(from, to, relation)` per scope, no self-edges, append-only/no-delete triggers on evidence history and evidence.
- Isolation: every statement binds the caller's `tenant_id` + `org_id`; cross-scope ids are indistinguishable from missing ones (404/422). Only contract documents are stored — no source, CBOM, credentials, tokens or keys.

## Access (`src/auth`, `src/middleware/auth.ts`, `src/services/accessControl.ts`)
Local-dev API keys (hash-only; see API_V1.md) → `AccessContext`. `PermissionAccessControl` implements `AccessControl`: explicit permission or deny. Graph/evidence routes require `graph:*` / `evidence:*`. `/health` and `/api/v1/assess` remain unauthenticated (documented limitation).

## Graph (`SqliteGraphRepository`, implements `GraphRepository`)
Directed typed edges (mandatory/optional/unknown), cycles allowed, disconnected nodes allowed. Endpoint/evidence references validated in scope; duplicates rejected; `confirmed`/`verified` edge states require referenced evidence in that state. Bounded BFS traversal (depth ≤ 20, nodes ≤ 1000, visited-set dedupe, scope bound on every step). The graph repository itself does no inference; risk propagation and blast radius live in the Phase 02 intelligence services (below).

## Evidence (`SqliteEvidenceLifecycle`, implements `EvidenceLifecycle`)
Explicit state machine (API_V1.md), optimistic `version`, append-only history with full record snapshots and actor, stale detection by `expires_at`/`review_by`, contradiction marking.

## Events (`InMemoryEventBus`, implements `EventBus`)
`publish` validates against `DomainEventSchema`; synchronous in-process fan-out; handler failures are isolated and logged by id/type only. Evidence add/update/stale publish `supplier_evidence_update` (one per affected supplier/product version, resolved only through explicit ownership: supplier, product version → supplier, crypto asset → owner).
**Limitations:** not durable — at-most-once, lost on restart or when no subscriber is registered; no outbox, retry or ordering guarantees across processes. Events are published after the DB commit, so a crash in between can drop an event; a publish failure is logged (`event_publish_failed`) and does not fail the committed request. Evidence on business services/organizations/unowned assets emits no event (no shared contract type yet). Since Phase 03 the reassessor subscribes (see below); it never publishes, so there is no event recursion.

- **Passports**: per supplier product version; signing input = JCS (RFC 8785) of the passport minus `signature` and `revocation` (`passportSigningInput`).

## Phase 02: quantum intelligence and migration engine

Read-only analytics are computed on request from persisted data, in services that reuse the existing repositories
and engine (no parallel stores, no new dependencies):

```
routes/v1/intelligence.ts ─┐                         ┌─ SqliteOrganizationRepository (constraints)
routes/v1/migration.ts ────┼─> services/intelligence ─┼─ SqliteGraphRepository (registry + edges)
                           │   context → supplierReadiness → riskPropagation → migrationBlockers
                           └─> services/migration     ├─ SqliteEvidenceLifecycle (evidence, freshness)
                               criticalPath → planEvaluation → migrationEngine
                                                     ├─ CbomIngestionService.assetAssessments (stored results)
                                                     └─ SqliteMigrationRepository (plans, tasks, alternatives, commitments)
```

- Crypto classification always comes from `src/rules/crypto/engine.ts` (stored CBOM result or the engine on registry facts).
- All computations are pure functions over a loaded, bounded `OrgData` snapshot; deterministic ordering everywhere.
- Simulation and optimization never write (`persisted: false`); planning writes go through the repository with the
  same validation, privacy guard, permission checks (`plan:*`, `simulation:run`) and tenant scoping as other v1 routes.
- Details: `QUANTUM_INTELLIGENCE_ENGINE.md`, `MIGRATION_ENGINE.md`.

## Phase 03: trust, automation and operations

```
routes/v1/passports.ts ──> services/passport  (keys: node:crypto Ed25519 / ML-DSA-65 if supported; JCS signing input)
routes/v1/trust.ts ──────> services/trust      (invitations, requests, consent, grants, append-only trust_history)
routes/v1/operations.ts ─┬> services/discovery (authorizations → CbomIngestionService; adapters, jobs)
                         ├> services/reassessment (Reassessor: bus subscriber + post-response hook, coalesced 250 ms)
                         └> services/operations   (actions, alerts, decision report from the Phase 02 engines)
```

- All new tables are in migration v5, keyed `(tenant_id, org_id, id)`; history and revocations are append-only.
- **Cross-tenant sharing** is the only place where one organization reads another's data, and only through
  `/trust/grants/:id/evidence`: the grant must name the caller's tenant/org as grantee, be active, unexpired and
  unrevoked, and belong to an accepted relationship. The package is a projection of exactly the approved evidence
  (no subject ids, tenant or org) and passports (their server-side revocation view stripped).
- **Signing keys** are read once at start from `QSHIELD_PASSPORT_SIGNING_KEY_FILE`; the private key object never leaves
  `services/passport/keys.ts` and is never serialized or logged. Verification trusts only the configured signing key and
  the public keys in `QSHIELD_PASSPORT_TRUST_FILE`.
- **Reassessment** recomputes readiness, blockers and active-plan feasibility with the existing on-demand engines and
  stores a bounded run record with the differences from the previous run. It is in-process: events published while
  the API is down are not replayed.
- **Discovery** never contacts external systems: it imports browser-sanitized CycloneDX reports under an explicit,
  expiring authorization. CryptoDrishti and active scanning are listed as `not_connected`.
