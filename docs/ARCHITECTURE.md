# Architecture (Phase 1)

Modular monolith; one Express process; no database. Request flow:

`requestContext (id + metadata-only log) → security headers → CORS allowlist → jsonOnly (415) → express.json (limit, strict) → route → Zod → runAssessment → assessRecord × N → validated result`

- **Contracts** (`src/contracts`): Zod is the source of truth; TS types via `z.infer`; JSON Schema generated from Zod.
- **Privacy**: raw CBOM, scans and evidence blobs stay client-side (Rahul's adapter + approval). The API sees only sanitized aliases. The logger accepts scalar fields only and never receives bodies or error messages (body-parser messages contain input).
- **Rules**: `RecordAssessor` injected via `createApp({ assessor })`; output validated, identity enforced.
- **Epistemics**: `EvidenceState` (inferred/confirmed/claimed/observed/verified/contradictory/stale/unknown) is distinct from record `evidence_assurance`, `QuantumRisk`, `BusinessImpact` and `Confidence`.
- **Scope**: every persistable entity carries `tenant_id` + `org_id`; `AccessContext` holds explicit `Permission`s.
- **Graph**: `DependencyEdge` is directed, typed by node kind, mandatory/optional/unknown, may form cycles; costs, deadlines, readiness dates on edges.
- **Passports**: per supplier product version; signing input = JCS (RFC 8785) of the passport minus `signature` and `revocation` (`passportSigningInput`). Issuer trust level and revocation status are explicit.
- **Events**: `DomainEvent` envelope (`event_type`, `schema_version`, tenant scope, payload) discriminated over the 10 integration objects.
