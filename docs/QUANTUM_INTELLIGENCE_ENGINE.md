# Quantum Intelligence Engine (Phase 02)

Deterministic, explainable quantum intelligence over an organization's **persisted** data: crypto inventory
assessment, supplier readiness, risk propagation, modeled blast radius and migration blocker detection. Results are
computed on request, never stored, and never invented: missing or stale information shows up as uncertainty, not
safety. Methodology version: `INTELLIGENCE_METHODOLOGY_VERSION = '1.0'` (`src/contracts/intelligence.ts`).

Source: `src/services/intelligence/{context,supplierReadiness,riskPropagation,migrationBlockers}.ts`,
routes in `src/routes/v1/intelligence.ts`, contracts in `src/contracts/intelligence.ts`.

## Endpoints (all need `graph:read` + `evidence:read`)

| Endpoint | Result schema |
|---|---|
| `GET /api/v1/intelligence/crypto-inventory` | `CryptoInventoryReport` |
| `GET /api/v1/intelligence/supplier-readiness` | `SupplierReadinessList` |
| `GET /api/v1/intelligence/supplier-readiness/:id` | `SupplierReadinessReport` (404 if not in scope) |
| `GET /api/v1/intelligence/risk[?kind=<node kind>]` | `RiskPropagationReport` |
| `GET /api/v1/intelligence/blast-radius?kind=supplier\|product_version\|crypto_asset&id=` | `BlastRadiusReport` (400 for other kinds, 404 if missing) |
| `GET /api/v1/intelligence/migration-blockers[?plan_id=]` | `MigrationBlockerReport` (`plan_id` additionally needs `plan:read`) |

Unknown query parameters are rejected (400) without echoing them. Every query is tenant- and org-scoped through the
existing repositories; foreign ids are indistinguishable from missing ones.

## Stage A — inventory integration (no second engine)

Each crypto asset is classified by the **existing** engine (`src/rules/crypto/engine.ts`, ruleset 2.2.0), in this
order of provenance:

1. **`cbom_ingestion`** — the stored per-asset result of the newest sanitized CBOM ingestion that created the asset
   (`CbomIngestionService.assetAssessments`, a small read-only extension of Rahul's service). If the stored ruleset
   version differs from the running one the result is kept but flagged `ruleset_current: false` (stale assessment →
   recommended action `reingest_cbom`).
2. **`engine_on_registry_facts`** — `assessCryptography()` on the registry record's algorithm facts, validated with
   the existing `AssessmentRecordSchema`.
3. **`none`** — no algorithm recorded: status `no_algorithm`, risk `unknown`.

A `quantum_risk` stored on the record is reported as `declared_quantum_risk` (informational) and never overrides the
engine. Asset risk level: vulnerable + classically weak → critical; vulnerable with high priority → high; other
vulnerable → medium; transitional (incl. hybrid composites) medium/high priority → medium, else low; post-quantum →
none; unassessed → unknown.

Evidence per asset: the asset's evidence state, plus linked evidence (worst freshness wins). Confidence points:
verified 1.0 · confirmed/observed 0.8 · claimed 0.5 · inferred 0.3 · unknown 0.1 · contradictory 0 · any stale or
expired evidence 0.

## Stage B — supplier readiness (documented formula)

Per supplier, over the assets it owns directly or through its product versions:

- **Points per assessed asset**: post-quantum 100 · hybrid 70 · transitional 60 · vulnerable 0.
- **Weight**: priority (high 3, medium 2, low 1), halved when evidence assurance is only `capability`.
- **Readiness score** (0–100, integer) = weighted mean of points; `null` when nothing is assessed.
- **Assessment coverage** = assessed / recorded assets (`null` with no assets).
- **Evidence confidence** = mean confidence points; level high ≥ 0.75, medium ≥ 0.45, otherwise low; unknown with no assets.
- **Class**:
  - `insufficiently_assessed` if no score or coverage < 50 %;
  - with any vulnerable asset: `not_ready` if score < 40, else `partially_ready`;
  - `ready` only if coverage is 100 %, **every** asset is post-quantum (hybrid and transitional assets limit the claim),
    no stale evidence or stale assessment, and confidence ≥ 0.45;
  - otherwise `partially_ready`.
- **Quantum migration risk**: worst assessed asset level; `critical` when vulnerable assets carry ≥ 50 % of the weight
  and the worst is high; at least `medium` while anything is unknown or stale.
- **Stage** (existing `ReadinessStageSchema`): pqc_ready only for `ready`; hybrid_deployed / in_progress / not_started otherwise; unknown when insufficiently assessed.
- **Commitment**: the latest recorded supplier commitment (a claim) with `after_deadline` against the organization
  deadline; it never changes the score.
- Outputs are separate (score, risk, confidence, coverage, counts of vulnerable/unknown/stale), with contributing
  assets, recommended actions and an explanation.

Consequences tested: one PQ asset among unknowns is not ready; missing information is never zero risk; stale evidence
lowers confidence and blocks `ready`.

## Stage C — risk propagation, blast radius, blockers

**Graph.** Explicit dependency edges (dependent → dependency) plus implicit structural edges: product_version →
supplier (`supplied_by`) and owner → crypto_asset (`uses_crypto`), skipped where an explicit edge exists. Limits
(`INTELLIGENCE_LIMITS`): 2000 nodes per kind, 5000 edges, depth 20 (`truncated` flags any cut).

**Propagation.** A node's level is the **maximum** intrinsic level reachable through its dependencies (BFS over
`(node, attenuated)` states, each visited once), with one level of attenuation if the path crosses an optional
dependency. Maximum rather than sum means repeated paths and cycles cannot inflate risk; traversal is cycle-safe and
bounded. Unknown nodes and unknown-type edges mark the result `uncertain` (a lower bound); a node that reaches only
unknowns is `unknown`, never `none`. The report includes the worst path, direct contributors and an explanation.
Cycles (strongly connected components, iterative Tarjan) are listed.

**Blast radius** (supplier, product version or crypto asset). Downstream BFS over reverse edges: affected nodes with
depth, direct/indirect, weakest dependency type on the path, business services with their impact level. Always
`modeled: true` with the statement that it is modeled dependency impact from recorded relationships, **not an
observed security incident**.

**Blockers** (stable ids `blk-<sha256[0:16]>`, sorted by severity, code, id):

| Code | Rule | Severity |
|---|---|---|
| `vulnerable_critical_dependency` | a critical/high-impact business service reaches vulnerable cryptography | critical (critical service) / high |
| `missing_critical_evidence` | a critical/high service reaches unassessed nodes | high / medium |
| `stale_evidence` | a supplier relies on stale, expired or contradictory evidence | high if used by a service / medium |
| `commitment_after_deadline` | latest commitment date is after the organization deadline | high |
| `contradictory_commitment` | a commitment's evidence state is contradictory | medium |
| `constraints_not_configured` | budget or deadline not set | medium |
| `missing_estimate` | plan task lacks a duration or cost (with `plan_id`) | high on critical path / medium |
| `plan_dependency_cycle`, `currency_mismatch` | plan cannot be evaluated | critical / high |
| `incomplete_prerequisite` | task in progress/done while a predecessor is not done | medium |
| `unavailable_alternative` | a supplier with vulnerable assets used by critical services has no task or alternative in the plan | high |

## Limitations

- On-demand computation (no caching); bounded by the limits above.
- Commitments and CBOMs are claims; the engine reports them as such and never promotes evidence.
- The Phase 01 `SupplierIntelligence.readiness` boundary is served by `SupplierReadinessService.readiness()`; the old
  float-based boundary types are kept untouched for compatibility.
- Results reflect the data at request time. Since Phase 03, `services/reassessment/reassessor.ts` re-runs these same
  calculations after relevant events and records the differences (no rule change, so `INTELLIGENCE_METHODOLOGY_VERSION`
  stays 1.0); it does not cache or replace on-demand results.
