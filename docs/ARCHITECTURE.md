# Architecture (Phase 2)

Modular monolith; one Express process; one local SQLite file. Request flow:

`requestContext (id + metadata-only log) → security headers → CORS allowlist → jsonOnly (415) → express.json (limit, strict) → [v1 graph/evidence: authenticate (Bearer → AccessContext) → privacyGuard → requirePermission] → route → Zod → repository (tenant-scoped SQL)`

- **Contracts** (`src/contracts`): Zod is the source of truth; TS types via `z.infer`; JSON Schema generated from Zod. Phase 2 added no contract changes (still `1.0.0`).
- **Privacy**: raw CBOM, scans and evidence blobs stay client-side (Rahul's adapter + approval). The API sees only sanitized aliases. The logger accepts scalar fields only and never receives bodies, error messages or tokens. `privacyGuard` rejects path/code/credential/key/CBOM-looking strings on v1 graph/evidence routes.
- **Rules**: `RecordAssessor` injected via `createApp({ assessor })`; output validated, identity enforced.
- **Epistemics**: `EvidenceState` is distinct from record `evidence_assurance`, `QuantumRisk`, `BusinessImpact` and `Confidence`. Stored states are never promoted.

## Storage (`src/db`, `src/repositories`)
- Driver: Node's built-in `node:sqlite` (`DatabaseSync`, SQLite 3.5x) — maintained with Node, no native build. Path from `QSHIELD_DB_PATH` (default `data/qshield.db`, git-ignored; `:memory:` for ephemeral). Opened with foreign keys on, WAL, 5 s busy timeout.
- Migrations: ordered list in `src/db/database.ts`, tracked in `schema_migrations`, applied on open in a transaction. Add new versions; never edit released ones. Opening a DB whose schema is newer than the build fails (handle closed).
- Tables: `organizations`, `suppliers`, `product_versions`, `business_services`, `crypto_assets`, `dependency_edges`, `evidence`, `evidence_history`. Each row is keyed `(tenant_id, org_id, id)` and holds the validated contract document (`json_valid` CHECK) plus indexed lookup columns. Constraints: composite FKs within scope, unique `(from, to, relation)` per scope, no self-edges, append-only/no-delete triggers on evidence history and evidence.
- Isolation: every statement binds the caller's `tenant_id` + `org_id`; cross-scope ids are indistinguishable from missing ones (404/422). Only contract documents are stored — no source, CBOM, credentials, tokens or keys.

## Access (`src/auth`, `src/middleware/auth.ts`, `src/services/accessControl.ts`)
Local-dev API keys (hash-only; see API_V1.md) → `AccessContext`. `PermissionAccessControl` implements `AccessControl`: explicit permission or deny. Graph/evidence routes require `graph:*` / `evidence:*`. `/health` and `/api/v1/assess` remain unauthenticated (documented limitation).

## Graph (`SqliteGraphRepository`, implements `GraphRepository`)
Directed typed edges (mandatory/optional/unknown), cycles allowed, disconnected nodes allowed. Endpoint/evidence references validated in scope; duplicates rejected; `confirmed`/`verified` edge states require referenced evidence in that state. Bounded BFS traversal (depth ≤ 20, nodes ≤ 1000, visited-set dedupe, scope bound on every step). No inference, risk propagation or critical path.

## Evidence (`SqliteEvidenceLifecycle`, implements `EvidenceLifecycle`)
Explicit state machine (API_V1.md), optimistic `version`, append-only history with full record snapshots and actor, stale detection by `expires_at`/`review_by`, contradiction marking.

## Events (`InMemoryEventBus`, implements `EventBus`)
`publish` validates against `DomainEventSchema`; synchronous in-process fan-out; handler failures are isolated and logged by id/type only. Evidence add/update/stale publish `supplier_evidence_update` (one per affected supplier/product version, resolved only through explicit ownership: supplier, product version → supplier, crypto asset → owner).
**Limitations:** not durable — at-most-once, lost on restart or when no subscriber is registered; no outbox, retry or ordering guarantees across processes. Events are published after the DB commit, so a crash in between can drop an event; a publish failure is logged (`event_publish_failed`) and does not fail the committed request. Evidence on business services/organizations/unowned assets emits no event (no shared contract type yet). Nothing subscribes by default; migration replanning is **not** triggered automatically.

- **Passports**: per supplier product version; signing input = JCS (RFC 8785) of the passport minus `signature` and `revocation` (`passportSigningInput`).
