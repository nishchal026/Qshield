# QShield V2 — Master Roadmap

This is the plan for completing QShield V2. It builds on the baseline in `docs/IMPLEMENTATION_STATUS.md` and
`docs/BASELINE_VALIDATION.md`.

**Phase structure (revised in Phase 02).** The original provisional plan had eleven phases (00–10). After Phase 01
the remaining work was consolidated: **Phase 02 = Quantum Intelligence and Migration Engine** (the former phases 03,
04 and 05 plus the inventory part of the former 02), and **Phase 03 = Trust, Automation and Final Product Completion**
(the former 02 discovery, 06, 07, 08, 09 and 10). Historical reports (`docs/PHASE_01_REPORT.md`, `docs/BASELINE_VALIDATION.md`)
keep the numbering in force when they were written. Each phase extends the existing modules behind the interfaces in
`src/services/boundaries.ts`. Nothing gets rewritten.

Cross-phase rules for every phase:

- Contract-first changes: Zod in `src/contracts` → generated schemas → fixtures → tests.
- Additive contract changes only, each bumping MINOR. Breaking changes need team approval.
- New tables go through the append-only migration list and are keyed `(tenant_id, org_id, id)`.
- Each new endpoint gets tests for 401, 403 and cross-tenant behaviour.
- Results are deterministic and explainable. Unknown or stale evidence counts as uncertainty. Mock data stays labelled.
- Each phase ends with `npm test`, `npm run typecheck`, `npm run build`, `frontend npm run build` and an updated status doc.

Owner hints follow `docs/TEAM_CONTRACTS.md`: N = Nishchal, S = Saibal, R = Rahul, P = Pranav.

---

## 00. Development baseline ✅ completed

- **Existing work**: Integrated baseline at 065e9d1. Backend: 433 tests green. Frontend builds after fix F1. The dev proxy works after fix F2.
- **Missing**: none for this phase.
- **Deliverables**: `CLAUDE.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/BASELINE_VALIDATION.md`, this roadmap, and minimal fixes F1–F3.
- **Acceptance**: All build and test commands were attempted and are green. Every blocker is documented.

## 01. Live organization and data foundation ✅ completed

> **Status: delivered (commit 3f7130d; see `docs/PHASE_01_REPORT.md`).** Contract 1.3.0; migration v3; `GET/PATCH /api/v1/organization`
> (`org:admin`), `GET /api/v1/organization/snapshot`, `PATCH` for the four registry entities (no delete); frontend
> mapping layer and live Overview/Onboarding/Inventory/Suppliers/Digital Twin; analytics routes gated in live mode;
> `npm run seed:demo`; doc fixes for D3. **Deferred (out of the Phase 01 scope):** supplier invitation and consent
> record storage (consent and invitations → Phase 03 in the revised plan), assessment-scope storage, edge update, deletion or
> archiving of registry entities.

- **Existing work**: Supplier, product version, business service and crypto asset create/read APIs. Implicit organization node (`ensureOrganization`). `OrganizationSchema` exists. Frontend uses the fictional `forayDataset`, and its live snapshot throws "pending".
- **Missing**:
  - An organization API: create/read/update profile, sector, **migration deadline and budget** (needs an additive contract, since budget and deadline currently live only in the frontend demo model).
  - Update and delete (or versioned edit) for registry entities.
  - A live `OrganizationSnapshot` composition endpoint, or a frontend adapter that composes the existing list endpoints.
  - A frontend ↔ contract mapping layer.
  - Supplier invitation and consent records (`SupplierInvitation`, `ConsentRecord`) storage.
  - Documentation fixes for the D3 items.
- **Dependencies**: Auth (done) and graph repository (done).
- **Proposed deliverables**:
  - Migration v3 (organization profile, assessment scopes, consent).
  - `/api/v1/organization` endpoints and PUT/PATCH routes (extend CORS methods).
  - `realAdapter.getOrganizationSnapshot` / `saveOrganizationOnboarding` against live endpoints.
  - Onboarding page wired to live mode.
  - Seed script that loads the fictional demo dataset into an isolated DB through the API, labelled fictional.
- **Acceptance**:
  - In live mode, the Executive Overview, Onboarding, Suppliers and Inventory pages render backend data with no fixture fallback.
  - Deadline and budget persist per tenant.
  - Cross-tenant tests pass.
  - Mock mode is unchanged.

## 02. Quantum Intelligence and Migration Engine ✅ completed (uncommitted at the time of writing)

> **Status: delivered; see `docs/PHASE_02_REPORT.md`, `docs/QUANTUM_INTELLIGENCE_ENGINE.md`, `docs/MIGRATION_ENGINE.md`.**
> Contract 1.4.0; migration v4.

- **Delivered**:
  - Stage A: org-wide crypto inventory assessment reusing the existing engine and CBOM provenance (stale ruleset flagged).
  - Stage B: supplier readiness with a documented formula (score, risk, evidence confidence, coverage, counts, actions).
  - Stage C: cycle-safe bounded risk propagation, modeled blast radius, 11 blocker rules with stable ids.
  - Stage D: migration plans, tasks, alternatives and supplier commitments (integer minor units, no FX, `plan:*`).
  - Stage E: critical path method with explicit calendar and unlimited-resource assumptions.
  - Stage F: non-persisting Impact Simulation with six feasibility classes.
  - Stage G: deterministic bounded optimization with a disclosed search boundary.
  - Stage H: the fictional Foray flagship plan in `npm run seed:demo`; scenario outcomes are computed and tested.
  - Stage I: live Overview, Inventory, Suppliers, Digital Twin, Risk, Blockers, Impact Simulation and Command Centre.
- **Deferred to Phase 03**: everything listed below; certificate/protocol assessment from CBOM; cross-record conflict
  detection; a plan editor UI; resource-constrained scheduling.
- **Acceptance met**: deterministic results on fixed graphs (cyclic, disconnected, empty); unknown/stale evidence is
  uncertainty; simulation reproducible and non-mutating; feasibility tested on fixtures with known answers; no
  hard-coded fallback entities; infeasibility explained.

## 03. Trust, Automation and Final Product Completion ✅ completed as a prototype (uncommitted at the time of writing)

> **Status: delivered with the limitations below; see `docs/FINAL_IMPLEMENTATION_REPORT.md`, `docs/DEMO_GUIDE.md`.**
> Contract 1.5.0; migration v5; 687 automated tests passing (2026-12-13).

- **Delivered**: Ed25519 Quantum Readiness Passport (issue, verify with ten explicit statuses, revoke, explicit trust
  store, local key provisioning); supplier invitations, evidence requests, consent records, scoped and expiring grants,
  revocation and append-only history across two tenants; event-driven in-process reassessment (idempotent, bounded,
  non-recursive); authorized CycloneDX report import with authorization records and provenance; Action Centre, local
  alerts and the migration decision report (JSON/CSV/print); a plan editor; live pages for every route; the Windows demo
  launcher (`scripts/start-demo.ps1`); runtime smoke (27 steps) and headless-browser verification (26 checks).
- **Not delivered (still open)**: durable event outbox and replay after restart; scheduled stale checks (manual or
  run-triggered only); automatic re-assessment of stored CBOM results on ruleset change (still flagged, not re-run);
  CryptoDrishti or any live scanner connection; an external threat-advisory feed; a frontend test runner and component
  tests; rate limiting, audit logging, CI, dependency audit, fuzzing and lint; production identity; validation on the
  Node 22.13 floor (all runs used Node 26.15.0); packaging or public deployment (not authorized).

Original plan, kept for traceability:

Consolidates the former phases 02 (discovery), 06, 07, 08, 09 and 10. Do not start until the user asks.

- **Quantum Passport and supplier trust**: local-dev Ed25519 (`node:crypto`) signer/verifier, issue/verify/revoke
  endpoints (`passport:*`), issuer trust model; tampered, expired, revoked and unknown-issuer cases tested; a valid
  signature is never proof that a supplier's claims are true; private keys never logged or committed.
- **Supplier invitations, evidence consent and sharing grants**: invitation and grant workflow (`evidence:share`,
  `supplier:*`), consent records; live Trust Network and Evidence Requests pages.
- **Authorized discovery**: a `DiscoveryOrchestrator` that refuses without active `external_discovery` consent and is
  restricted to consented, synthetic or local targets; no network calls to real organizations in code or tests.
- **Continuous reassessment and durable events**: outbox table and dispatcher, `Reassessor`, scheduled stale checks,
  automatic re-assessment on ruleset change, replan requests on evidence change; events survive a restart.
- **Threat Radar, Action Centre and reports** from live analytics.
- **Frontend completion**: a frontend test runner (needs approval for the dev dependency), page tests, consistent
  badges, remaining live pages.
- **Security and quality**: threat model, rate limiting, audit logging, dependency audit and CI, privacy-guard and
  CBOM-parser fuzzing, lint, coverage thresholds, `/security-review`; optional auth on `/assess` (breaking, needs
  team agreement); production identity design.
- **Deployment and demonstration**: packaging, runbook, demo walkthrough with Impact Simulation as the centrepiece,
  validation on Node 22.13, final validation report.
- **Acceptance**: no high or critical security findings open; every protected endpoint has 401, 403 and cross-tenant
  tests; a clean machine reaches a working live demo from the docs alone; demo data labelled fictional throughout.
