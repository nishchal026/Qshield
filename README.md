# Qshield V2 — API and frontend

Privacy-first Quantum Supply Chain Intelligence & Migration Orchestration Platform. Team Foray, CodeRed 2026.
This repo holds the backend modular monolith (Node.js >= 22.13, TypeScript, Express 5, Zod 4, SQLite via `node:sqlite`), the shared contracts (v1.5.0) and the React frontend (`frontend/`). Current status: [IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md). Phase 02 added the quantum intelligence engine (readiness, risk propagation, blast radius, blockers) and the migration engine (plans, critical path, Impact Simulation, optimization): [QUANTUM_INTELLIGENCE_ENGINE.md](docs/QUANTUM_INTELLIGENCE_ENGINE.md), [MIGRATION_ENGINE.md](docs/MIGRATION_ENGINE.md).
Phase 03 added the signed Quantum Readiness Passport, the supplier trust network (invitations, consent, scoped evidence grants), authorized scanner-report import, event-driven reassessment, Action Centre / Threat Radar / decision report, a plan editor, and live versions of all 18 frontend routes: [FINAL_IMPLEMENTATION_REPORT.md](docs/FINAL_IMPLEMENTATION_REPORT.md). **This is a hackathon prototype with development-grade authentication; it is not production-ready.** All demo data is fictional.

## Quick demo (Windows PowerShell)
```powershell
npm.cmd ci; cd frontend; npm.cmd ci; cd ..
npm.cmd run demo:start    # API :3000, enterprise UI :5173, supplier UI :5174; seeds data\dev-demo.db only if it does not exist
npm.cmd run demo:stop     # stops only the processes demo:start recorded
```
The script creates local-dev keys and a passport signing key under `.qshield\demo\` (git-ignored, never printed). Walkthrough: [DEMO_GUIDE.md](docs/DEMO_GUIDE.md); manual checks: [MANUAL_UI_CHECKLIST.md](docs/MANUAL_UI_CHECKLIST.md).

## Run
```bash
npm install
npm test                      # vitest + supertest (in-memory / temp-dir SQLite; no network)
npm run typecheck
npm run build
# create a local-dev API key (token printed once; only its hash is stored in .qshield/api-keys.json)
npm run auth:create-key -- --tenant t-demo --org org-demo --principal dev-1 --permissions graph:read,graph:write,evidence:read,evidence:write,plan:read,simulation:run
# PowerShell: $env:QSHIELD_API_KEYS_FILE='.qshield/api-keys.json'
export QSHIELD_API_KEYS_FILE=.qshield/api-keys.json QSHIELD_DB_PATH=data/qshield.db
npm start                     # or: npm run dev. DB file is created + migrated on start.
# optional: fictional "Foray National Bank" demo data in a separate dev DB (no key printed; see the script header)
npm run seed:demo -- --db data/dev-demo.db   # also seeds the fictional plan plan-foray-pqc (Impact Simulation demo)
npm run seed:demo -- --db data/dev-demo.db --with-supplier   # Phase 03: adds the fictional Helix supplier workspace (t-helix/org-helix) and an open evidence request
npm run passport:create-key -- --file .qshield/passport-signing-key.json --trust-file .qshield/passport-trust.json   # optional passport signing key
```
Env vars (see `.env.example`; not auto-loaded): `HOST`, `PORT`, `CORS_ORIGINS`, `BODY_LIMIT`, `QSHIELD_DB_PATH`, `QSHIELD_API_KEYS_FILE` / `QSHIELD_API_KEYS`, `QSHIELD_PASSPORT_SIGNING_KEY_FILE`, `QSHIELD_PASSPORT_TRUST_FILE`. Without keys every protected request is 401. Reset local data by deleting `data/`.

Graph/evidence curl examples: [API_V1.md](docs/API_V1.md#graph--evidence-api-apiv1-authenticated).

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/assess \
  -H 'Content-Type: application/json' --data-binary @fixtures/approved-request.json
```
Expected: `fixtures/expected-assessment-response.json` (deterministic crypto assessment engine, see [ASSESSMENT_ENGINE.md](docs/ASSESSMENT_ENGINE.md)). `fixtures/expected-placeholder-response.json` is the historical Phase 1 placeholder output, kept for reference only.

## Layout
- `src/contracts/` — **single source of truth**: Zod schemas + TS types (API, 15 domain entities, 10 integration objects/events).
- `contracts/v1/*.schema.json` — generated JSON Schema (`npm run contracts:generate`; a test fails if stale).
- `src/rules/assessRecord.ts`, `src/rules/crypto/` — crypto assessment engine (Saibal).
- `src/services/boundaries.ts` — typed module interfaces per owner.
- `src/db/` — SQLite (`node:sqlite`) open + migrations. `src/repositories/` — tenant-scoped graph store and evidence lifecycle.
- `src/auth/`, `src/middleware/auth.ts` — local-dev API keys → `AccessContext`; `src/middleware/privacyGuard.ts`.
- `src/routes/v1/` — graph, evidence, CBOM ingestion, organization, intelligence, migration and (Phase 03) passports, trust, discovery/reassessment/operations routes. `src/services/` — event bus, CBOM ingestion, organization snapshot, `intelligence/` (readiness, risk, blockers) and `migration/` (CPM, evaluation, simulation, optimization); Phase 03 `passport/`, `trust/`, `discovery/`, `reassessment/`, `operations/`.
- `scripts/create-api-key.ts` — local key generator (`--token-file` writes the token to a new 0600 file instead of printing it). `scripts/create-passport-key.ts` — local passport signing key + trust file. `scripts/seed-demo.ts` — dev-only fictional demo seed. `scripts/start-demo.ps1` / `stop-demo.ps1` — Windows demo launcher.
- `fixtures/` — v0.2 request fixtures and `v1/contracts.json` (one valid example per schema).
- `contracts/CONTRACT.md`, `contracts/assessment-*.schema.json` — v0.2 handoff, kept for reference; v1 supersedes.

Docs: [API](docs/API_V1.md) · [Architecture](docs/ARCHITECTURE.md) · [Team contracts](docs/TEAM_CONTRACTS.md) · [Roadmap](docs/MASTER_ROADMAP.md) · [Phase 02 report](docs/PHASE_02_REPORT.md) · [Final implementation report](docs/FINAL_IMPLEMENTATION_REPORT.md) · [Demo guide](docs/DEMO_GUIDE.md)
