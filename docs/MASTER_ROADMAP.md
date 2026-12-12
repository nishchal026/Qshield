# QShield V2 — Master Roadmap (provisional)

This is the plan for completing QShield V2. It builds on the baseline in `docs/IMPLEMENTATION_STATUS.md` and
`docs/BASELINE_VALIDATION.md`. Each phase extends the existing modules behind the interfaces in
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

## 00. Development baseline ✅ (this phase)

- **Existing work**: Integrated baseline at 065e9d1. Backend: 433 tests green. Frontend builds after fix F1. The dev proxy works after fix F2.
- **Missing**: none for this phase.
- **Deliverables**: `CLAUDE.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/BASELINE_VALIDATION.md`, this roadmap, and minimal fixes F1–F3.
- **Acceptance**: All build and test commands were attempted and are green. Every blocker is documented.

## 01. Live organization and data foundation

> **Status: delivered (uncommitted at the time of writing; see `docs/PHASE_01_REPORT.md`).** Contract 1.3.0; migration v3; `GET/PATCH /api/v1/organization`
> (`org:admin`), `GET /api/v1/organization/snapshot`, `PATCH` for the four registry entities (no delete); frontend
> mapping layer and live Overview/Onboarding/Inventory/Suppliers/Digital Twin; analytics routes gated in live mode;
> `npm run seed:demo`; doc fixes for D3. **Deferred (out of the Phase 01 scope):** supplier invitation and consent
> record storage (consent → Phase 02, invitations → Phase 06), assessment-scope storage, edge update, deletion or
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

## 02. Cryptographic inventory and authorized discovery

- **Existing work**: Assessment engine (ruleset 2.2.0). Sanitized CBOM ingestion (browser parse, server assess and store). `crypto_assets` table. `ExternalDiscoveryJob` and `ConsentRecord` contracts. `DiscoveryOrchestrator` interface. External Discovery page is mock.
- **Missing**:
  - An org-wide inventory view across suppliers and the organization's own assets.
  - Certificate and protocol (cipher-suite) assessment from CBOM.
  - Cross-record conflict detection per component.
  - A `DiscoveryOrchestrator` that refuses without active `external_discovery` consent, restricted to consented, synthetic or local targets.
  - Inventory page in live mode.
- **Dependencies**: Phase 01 (organization, consent).
- **Proposed deliverables**:
  - `GET /api/v1/crypto-inventory` (org-wide, filters).
  - Certificate and protocol extraction in `cyclonedx.ts`, with engine support.
  - Consent API.
  - Discovery job API that only accepts consented targets, plus a local/synthetic adapter (no real-world scanning).
  - Live inventory page.
- **Acceptance**:
  - Inventory totals are computed from stored assets only.
  - Discovery without consent returns 403/422 and is tested.
  - No network calls to real organizations in code or tests.
  - The raw CBOM still never reaches the server.

## 03. Quantum intelligence engine

- **Existing work**: Per-record classification, priority and evidence assurance (`assessCryptography`). `SupplierReadinessSchema`, `ReadinessStageSchema`. `SupplierIntelligence` interface.
- **Missing**:
  - Supplier and product readiness derived from assessed assets, evidence state and freshness, and commitments.
  - Component- and service-level aggregation that never calls a system quantum-safe because one algorithm is PQC.
  - Exposure of `security_basis` (additive).
  - Uncertainty propagation (unknown and stale evidence).
- **Dependencies**: Phase 02 inventory and the evidence lifecycle.
- **Proposed deliverables**:
  - `SupplierIntelligence.readiness` implementation with `GET /api/v1/suppliers/:id/readiness`.
  - An aggregation module with explicit rules and an explanation for each verdict.
  - A versioned ruleset.
  - Supplier Intelligence page in live mode.
- **Acceptance**:
  - Readiness is fully derivable from stored evidence and has its own tests.
  - Stale or unknown evidence lowers confidence and never raises readiness.
  - Hybrid and partial-PQC cases are tested.
  - No numeric scores without a documented formula.

## 04. Dependency graph, risk propagation and blocker analysis

- **Existing work**: Typed dependency edges and bounded BFS traversal (`/graph/traverse`), with cycle-safe traversal. `MigrationBlockerSchema`. `RiskPropagation` interface. Digital Twin, Risk and Blockers pages are mock.
- **Missing**:
  - Risk propagation over mandatory, optional and unknown edges, which must terminate on cycles.
  - Blast radius (downstream services affected by a supplier or asset).
  - Blocker detection (a supplier is unavailable before the deadline, a mandatory dependency has no PQC path).
  - Live graph visualization data.
- **Dependencies**: Phase 03 readiness.
- **Proposed deliverables**:
  - `RiskPropagation` implementation.
  - `GET /api/v1/risk/blast-radius`.
  - `GET /api/v1/blockers`.
  - Edge evidence state reflected as uncertainty.
  - Live Digital Twin, Risk and Blockers pages (replacing mock `assessRisk` / `getBlastRadius`).
- **Acceptance**:
  - Results are deterministic on fixed graphs, including cyclic and disconnected ones.
  - Unknown edges are reported as uncertainty.
  - Performance stays within the traversal limits.
  - Mock adapters are still used only in demo mode.

## 05. Critical path, Impact Simulation and migration optimization (flagship)

- **Existing work**: `MigrationPlan`, `MigrationTask` and `ImpactSimulation` contracts. `CriticalPathAnalyzer`, `ImpactSimulator` and `MigrationOptimizer` interfaces. A frontend heuristic `impactEngine.ts` (fictional). Mock strategy comparison.
- **Missing**:
  - Plan and task storage with durations, costs and dependencies.
  - Critical path computation against the deadline.
  - Scenario simulation: supplier delay, replace, upgrade, accelerate, budget change, deadline change. Each produces deadline and budget feasibility with stated assumptions.
  - An optimizer that compares retain/upgrade/replace/redesign under the constraints.
- **Dependencies**: Phases 01 (deadline and budget) and 04 (graph and blockers).
- **Proposed deliverables**:
  - Migration v4 (plans, tasks).
  - `/api/v1/plans`, `/api/v1/plans/:id/critical-path`, `POST /api/v1/simulations` (`simulation:run`) and `POST /api/v1/plans/:id/optimize`.
  - Live Impact Simulation and Command Centre pages.
  - The frontend heuristic kept for demo mode only.
- **Acceptance**:
  - Simulation outputs are reproducible from inputs and list their assumptions.
  - Feasibility verdicts are tested on fixtures with known answers.
  - No hard-coded fallback entities.
  - Infeasibility is explained (which tasks or suppliers drive the slip).

## 06. Quantum Passport and supplier trust

- **Existing work**: `QuantumPassport` and `PassportRevocation` contracts. JCS signing input (`passportSigningInput`). `PassportSigner` and `PassportVerifier` interfaces. Mock Passport and Trust Network pages. Evidence request and grant contracts.
- **Missing**:
  - Key management (local-dev keys, never committed).
  - Signing, verification and revocation.
  - Issuer trust model.
  - Evidence requests and access grants between org and supplier.
  - Supplier migration commitments.
- **Dependencies**: Phase 03 readiness and the evidence lifecycle.
- **Proposed deliverables**:
  - Ed25519 (`node:crypto`) signer and verifier.
  - Passport issue, verify and revoke endpoints (`passport:*`).
  - Evidence request and grant workflow (`evidence:share`, `supplier:*`).
  - Live Passport and Trust Network pages.
- **Acceptance**:
  - Tampered, expired, revoked and unknown-issuer cases are verified by tests.
  - A valid signature is never presented as proof that the supplier's claims are true.
  - Private keys never leave local storage and are never logged or committed.

## 07. Continuous intelligence and reassessment

- **Existing work**: In-memory event bus (no subscribers). `supplier_evidence_update` events. Manual stale check. `ThreatAdvisory` and `MigrationReplanRequested` contracts. `Reassessor` interface. Ruleset versioning on CBOM ingestions.
- **Missing**:
  - Durable outbox.
  - Subscribers (reassessment, replan triggers).
  - Scheduled stale checks.
  - Ruleset-change reassessment flags (already claimed in the docs).
  - Threat advisory ingestion from local, curated input.
- **Dependencies**: Phases 03–05.
- **Proposed deliverables**:
  - Outbox table and dispatcher.
  - `Reassessor` implementation.
  - Scheduler.
  - Threat Radar and Action Centre pages in live mode.
- **Acceptance**:
  - Events survive a restart.
  - Evidence changes trigger a replan request.
  - Stale evidence is marked automatically and lowers confidence.
  - Tests are idempotent.

## 08. Complete frontend integration

- **Existing work**: 18 routes, mock adapter for all of them, live adapter for health, `/assess` and CBOM.
- **Missing**:
  - Live adapters for every page.
  - Contract mapping.
  - Consistent mock/live badges.
  - Error and empty states for live data.
  - A frontend test runner (Vitest + Testing Library, needs approval for the dev dependency).
  - Reports from live data.
- **Dependencies**: Phases 01–07.
- **Proposed deliverables**:
  - Complete `realAdapter`.
  - Page tests.
  - Removal of any implicit fixture fallback in live mode.
- **Acceptance**:
  - Every page works in both modes with mode clearly shown.
  - No demo data appears in live mode.
  - The frontend test suite runs in CI.

## 09. Security and quality assurance

- **Existing work**: Strict schemas, privacy guard, non-echoing errors, hashed dev keys, tenant-scoped SQL, security headers, CORS allowlist.
- **Missing**:
  - A production identity provider design.
  - Authentication on `/assess` (breaking, needs coordination).
  - Rate limiting.
  - Audit logging.
  - Dependency audit in CI.
  - Threat model.
  - Fuzzing of the privacy guard and CBOM parser.
  - Lint configuration.
  - Coverage thresholds.
- **Dependencies**: All feature phases.
- **Proposed deliverables**:
  - Threat model doc.
  - Security test suite.
  - CI workflow.
  - `/security-review` pass.
- **Acceptance**:
  - No high or critical findings open.
  - Every protected endpoint has 401, 403 and cross-tenant tests.
  - Secrets are never committed (checked).

## 10. Deployment and demonstration readiness

- **Existing work**: Local dev scripts. `.env.example`. Fictional demo dataset and demo CBOM fixture.
- **Missing**:
  - Reproducible demo seed in live mode.
  - Packaging (single-host build serving the API and static frontend, or two processes).
  - Runbook.
  - Demo script covering the four pillars.
  - Validation on Node 22.13.
- **Dependencies**: Phases 01–09.
- **Proposed deliverables**:
  - Seed and reset scripts.
  - Deployment guide.
  - Demo walkthrough with Impact Simulation as the centrepiece.
  - Final validation report.
- **Acceptance**:
  - A clean machine reaches a working live demo from the docs alone.
  - All tests are green.
  - Demo data is labelled fictional throughout.
