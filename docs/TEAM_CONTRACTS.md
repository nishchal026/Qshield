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
| `DiscoveryOrchestrator`, `PassportVerifier` | pending (Nishchal, Phase 3/4) | — |
| `RecordAssessor` (crypto assessment engine) | **implemented** (Saibal) | `src/rules/assessRecord.ts`, `src/rules/crypto/`; `docs/ASSESSMENT_ENGINE.md` |
| `SupplierIntelligence`, `RiskPropagation`, `CriticalPathAnalyzer`, `ImpactSimulator`, `MigrationOptimizer`, `Reassessor` | **not implemented** (interfaces only; roadmap phases 03–07) | consume `GraphRepository.getEdges` / `traverse`; subscribe to `supplier_evidence_update` |
| CBOM ingestion (browser parsing + `POST /suppliers/:id/cbom-ingestions`) | **implemented** (Rahul) | `src/services/cbomIngestion.ts`, `frontend/src/cbom/`; `docs/CBOM_INGESTION.md` |
| `SharingApproval`, `PassportSigner`, `SupplierEvidenceIngestor` (as separate modules) | **not implemented** | ingestor should call `EvidenceLifecycle.record` (never self-assert `verified`) |
| UI | **implemented in demo mode** (Pranav); live mode for overview, onboarding, inventory, suppliers, digital twin and CBOM (Phase 01) | `docs/API_V1.md` (Bearer auth, pagination, error codes) |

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
