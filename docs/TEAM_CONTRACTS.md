# Team contracts

Import types and schemas only from `src/contracts` (never redefine). Interfaces live in `src/services/boundaries.ts`.

| Owner | Delivers | Interface |
|---|---|---|
| Nishchal | API, validation, access, graph storage, evidence lifecycle, events, discovery orchestration, passport verification | `AccessControl`, `GraphRepository`, `EvidenceLifecycle`, `EventBus`, `DiscoveryOrchestrator`, `PassportVerifier` |
| Saibal | Rules, supplier intelligence, risk propagation, critical path, impact simulation, optimization, reassessment | `RecordAssessor` (`src/rules/assessRecord.ts`), `SupplierIntelligence`, `RiskPropagation`, `CriticalPathAnalyzer`, `ImpactSimulator`, `MigrationOptimizer`, `Reassessor` |
| Rahul | CryptoDrishti/CBOM adapter, local sanitization + sharing approval, passport signing, supplier evidence ingestion | `CbomAdapter`, `SharingApproval`, `PassportSigner`, `SupplierEvidenceIngestor` |
| Pranav | Onboarding, graph, dashboard, Impact Simulation UI, migration planner, passport portal, reports | Consumes `docs/API_V1.md`, `contracts/v1/*.schema.json`, `fixtures/v1/contracts.json` |

## Phase 2 status
| Interface | Status | Where |
|---|---|---|
| `AccessControl` | **implemented** (explicit permissions, local-dev API keys) | `src/services/accessControl.ts`, `src/auth/apiKeys.ts` |
| `GraphRepository` | **implemented** (SQLite, tenant-scoped) + registration/traversal | `src/repositories/sqliteGraphRepository.ts` |
| `EvidenceLifecycle` | **implemented** (state machine, history, stale, contradiction) | `src/repositories/sqliteEvidenceLifecycle.ts` |
| `EventBus` | **implemented** (in-memory, validated, non-durable) | `src/services/eventBus.ts` |
| `DiscoveryOrchestrator` | **implemented (Phase 03)**: consent-gated report import; active discovery refused (`active_discovery_unavailable`) | `src/services/discovery/discoveryService.ts` |
| `PassportSigner`, `PassportVerifier` | **implemented (Phase 03)**: Ed25519 via `node:crypto` (ML-DSA-65 if the runtime supports it), explicit trust store | `src/services/passport/{keys,passportService}.ts` |
| `RecordAssessor` (crypto assessment engine) | **implemented** (Saibal) | `src/rules/assessRecord.ts`, `src/rules/crypto/`; `docs/ASSESSMENT_ENGINE.md` |
| `SupplierIntelligence`, `RiskPropagation`, `CriticalPathAnalyzer` | **implemented (Phase 02)** | `src/services/intelligence/`, `src/services/migration/criticalPath.ts` |
| `ImpactSimulator`, `MigrationOptimizer` (float-based legacy signatures) | **deprecated, unimplemented**; the working engine is `MigrationEngineService` (integer minor units) behind `/migration/plans/:id/{simulate,optimize}` | `src/services/migration/migrationEngine.ts` |
| `Reassessor` | **implemented (Phase 03)**: event-bus subscriber, in-process, idempotent, bounded | `src/services/reassessment/reassessor.ts` |
| CBOM ingestion (browser parsing + `POST /suppliers/:id/cbom-ingestions`) | **implemented** (Rahul) | `src/services/cbomIngestion.ts`, `frontend/src/cbom/`; `docs/CBOM_INGESTION.md` |
| `SharingApproval`, `SupplierEvidenceIngestor` (as separate modules) | **not implemented as separate modules**; Phase 03 covers sharing approval in `src/services/trust/trustNetwork.ts` (preview → explicit approval → scoped grant) | ingestor should call `EvidenceLifecycle.record` (never self-assert `verified`) |
| UI | **implemented in demo mode** (Pranav); live mode for all 18 routes (Phase 01–03) | `docs/API_V1.md` (Bearer auth, pagination, error codes) |

Notes for integrators: traversal returns structure only (no risk); `RiskPropagation` must still terminate on cycles. Edge `evidence_state` is stored as given and never promoted. Proposed (not implemented) additive contract: a subject-generic `evidence_updated` event for evidence on business services/organizations.

## Rules for Saibal (`assessRecord`)
- Replace the body of `assessRecord`; keep the `RecordAssessor` signature. Sync or async.
- Return the same `record_id`/`component_id`. `evidence_assurance` absent means unknown: do not treat as `capability`.
- Never accept scanner risk scores; no hardcoded scores outside rules.

## Rules for Rahul (adapter)
- Emit only `AssessmentRequest`. Normalize Java-style transformations (`RSA/ECB/...`) to tokens (`RSA`); `/` is rejected.
- Use aliases for record/component IDs; keep the alias map client-side.

## Changing contracts
Edit Zod in `src/contracts`, run `npm run contracts:generate`, update `fixtures/v1/contracts.json`, run `npm test`. Additive = MINOR, breaking = MAJOR of `CONTRACT_VERSION`.
