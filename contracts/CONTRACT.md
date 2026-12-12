# Qshield sanitized assessment contract — v0.2

> Superseded by contract v1: see `docs/API_V1.md` and `src/contracts/` (source of truth). Kept for history.

## Scope
Both customer journeys (existing CBOM opened locally; CryptoDrishti scans an explicitly selected repository locally and generates CycloneDX 1.6) produce the same sanitized JSON payload. Discovery authorization is distinct from disclosure authorization. The UI shows the **exact outgoing payload** and sends it only after customer approval. This API never accepts CBOM files, repository paths, scanner jobs, or evidence blobs.

## Endpoint
`POST /assess` is a **provisional route path**: check the live Express router before selecting the actual route. `GET /health` is optional if the app already has a health route. JSON only.

Request object must contain exactly `records`, a nonempty array. Every record requires nonblank `record_id`, `component_id`, `algorithm`; optional positive integer `key_size_bits`, `curve`, `purpose`, `evidence_assurance`. Valid assurance: `capability`, `declared`, `used`, `observed`. Omitted optional metadata remains unknown (do not default to `capability`). `record_id` must be unique within a request; `component_id` may repeat. Never accept scanner risk scores.

Reject unknown fields at both levels, raw CycloneDX objects, multipart, blank strings, duplicate record IDs, booleans/fractions/negative/zero key sizes. Enforce bounded request size and batch length based on existing middleware and deployment constraints. The JSON Schema uses 1,000 as an **illustrative limit**, not a validated deployment setting; select the actual limit after inspecting the Express app. JSON Schema cannot enforce unique record_id by itself; add application validation.

Responses contain `{ "results": [...] }` in input order with one result per record. Each has record_id, component_id, status (`not_assessed`, `assessed`, `insufficient_data`), priority (`low`, `medium`, `high`, or null), reason, recommended_action (string or null). Placeholder returns `not_assessed`, `null`, `Assessment rules are pending.`, `null`. Saibal implements `assessRecord(record)` in an appropriate separate rules file, chosen to match the actual repo. Validate rule responses and preserve identity.

Use safe errors with field paths and *reasons only*, no rejected values, body dumps, or stack traces. Keep assessment in memory; preserve existing authentication and avoid raw-body logs. The local alias map linking record IDs to suppliers/services stays client-side for the initial milestone.
