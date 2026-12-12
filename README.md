# Qshield V2 — API (Phase 2: backend core)

Privacy-first Quantum Supply Chain Intelligence & Migration Orchestration Platform. Team Foray, CodeRed 2026.
This repo is the backend modular monolith (Node.js LTS, TypeScript, Express 5, Zod 4) and the shared contracts.

## Run
```bash
npm install
npm test                      # vitest + supertest (in-memory / temp-dir SQLite; no network)
npm run typecheck
npm run build
# create a local-dev API key (token printed once; only its hash is stored in .qshield/api-keys.json)
npm run auth:create-key -- --tenant t-demo --org org-demo --principal dev-1 --permissions graph:read,graph:write,evidence:read,evidence:write
# PowerShell: $env:QSHIELD_API_KEYS_FILE='.qshield/api-keys.json'
export QSHIELD_API_KEYS_FILE=.qshield/api-keys.json QSHIELD_DB_PATH=data/qshield.db
npm start                     # or: npm run dev. DB file is created + migrated on start.
```
Env vars (see `.env.example`; not auto-loaded): `HOST`, `PORT`, `CORS_ORIGINS`, `BODY_LIMIT`, `QSHIELD_DB_PATH`, `QSHIELD_API_KEYS_FILE` / `QSHIELD_API_KEYS`. Without keys every graph/evidence request is 401. Reset local data by deleting `data/`.

Graph/evidence curl examples: [API_V1.md](docs/API_V1.md#graph--evidence-api-apiv1-authenticated).

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/assess \
  -H 'Content-Type: application/json' --data-binary @fixtures/approved-request.json
```
Expected: `fixtures/expected-placeholder-response.json`.

## Layout
- `src/contracts/` — **single source of truth**: Zod schemas + TS types (API, 15 domain entities, 10 integration objects/events).
- `contracts/v1/*.schema.json` — generated JSON Schema (`npm run contracts:generate`; a test fails if stale).
- `src/rules/assessRecord.ts` — rule integration point (Saibal).
- `src/services/boundaries.ts` — typed module interfaces per owner.
- `src/db/` — SQLite (`node:sqlite`) open + migrations. `src/repositories/` — tenant-scoped graph store and evidence lifecycle.
- `src/auth/`, `src/middleware/auth.ts` — local-dev API keys → `AccessContext`; `src/middleware/privacyGuard.ts`.
- `src/routes/v1/` — graph and evidence routes. `src/services/eventBus.ts` — in-memory validated event bus.
- `scripts/create-api-key.ts` — local key generator.
- `fixtures/` — v0.2 request fixtures and `v1/contracts.json` (one valid example per schema).
- `contracts/CONTRACT.md`, `contracts/assessment-*.schema.json` — v0.2 handoff, kept for reference; v1 supersedes.

Docs: [API](docs/API_V1.md) · [Architecture](docs/ARCHITECTURE.md) · [Team contracts](docs/TEAM_CONTRACTS.md) · [Roadmap](docs/ROADMAP.md)
