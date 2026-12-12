# Qshield V2 — API (Phase 1)

Privacy-first Quantum Supply Chain Intelligence & Migration Orchestration Platform. Team Foray, CodeRed 2026.
This repo is the backend modular monolith (Node.js LTS, TypeScript, Express 5, Zod 4) and the shared contracts.

## Run
```bash
npm install
cp .env.example .env          # optional; defaults: 127.0.0.1:3000, no CORS
npm test                      # vitest + supertest
npm run typecheck
npm run build && npm start    # or: npm run dev
```

```bash
curl -s -X POST http://127.0.0.1:3000/api/v1/assess \
  -H 'Content-Type: application/json' --data-binary @fixtures/approved-request.json
```
Expected: `fixtures/expected-placeholder-response.json`.

## Layout
- `src/contracts/` — **single source of truth**: Zod schemas + TS types (API, 15 domain entities, 10 integration objects/events).
- `contracts/v1/*.schema.json` — generated JSON Schema (`npm run contracts:generate`; a test fails if stale).
- `src/rules/assessRecord.ts` — rule integration point (Saibal).
- `src/services/boundaries.ts` — typed module interfaces per owner (no implementations yet).
- `fixtures/` — v0.2 request fixtures and `v1/contracts.json` (one valid example per schema).
- `contracts/CONTRACT.md`, `contracts/assessment-*.schema.json` — v0.2 handoff, kept for reference; v1 supersedes.

Docs: [API](docs/API_V1.md) · [Architecture](docs/ARCHITECTURE.md) · [Team contracts](docs/TEAM_CONTRACTS.md) · [Roadmap](docs/ROADMAP.md)
