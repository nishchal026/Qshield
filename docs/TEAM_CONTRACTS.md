# Team contracts

Import types and schemas only from `src/contracts` (never redefine). Interfaces live in `src/services/boundaries.ts`.

| Owner | Delivers | Interface |
|---|---|---|
| Nishchal | API, validation, access, graph storage, evidence lifecycle, events, discovery orchestration, passport verification | `AccessControl`, `GraphRepository`, `EvidenceLifecycle`, `EventBus`, `DiscoveryOrchestrator`, `PassportVerifier` |
| Saibal | Rules, supplier intelligence, risk propagation, critical path, impact simulation, optimization, reassessment | `RecordAssessor` (`src/rules/assessRecord.ts`), `SupplierIntelligence`, `RiskPropagation`, `CriticalPathAnalyzer`, `ImpactSimulator`, `MigrationOptimizer`, `Reassessor` |
| Rahul | CryptoDrishti/CBOM adapter, local sanitization + sharing approval, passport signing, supplier evidence ingestion | `CbomAdapter`, `SharingApproval`, `PassportSigner`, `SupplierEvidenceIngestor` |
| Pranav | Onboarding, graph, dashboard, Impact Simulation UI, migration planner, passport portal, reports | Consumes `docs/API_V1.md`, `contracts/v1/*.schema.json`, `fixtures/v1/contracts.json` |

## Rules for Saibal (`assessRecord`)
- Replace the body of `assessRecord`; keep the `RecordAssessor` signature. Sync or async.
- Return the same `record_id`/`component_id`. `evidence_assurance` absent means unknown: do not treat as `capability`.
- Never accept scanner risk scores; no hardcoded scores outside rules.

## Rules for Rahul (adapter)
- Emit only `AssessmentRequest`. Normalize Java-style transformations (`RSA/ECB/...`) to tokens (`RSA`); `/` is rejected.
- Use aliases for record/component IDs; keep the alias map client-side.

## Changing contracts
Edit Zod in `src/contracts`, run `npm run contracts:generate`, update `fixtures/v1/contracts.json`, run `npm test`. Additive = MINOR, breaking = MAJOR of `CONTRACT_VERSION`.
