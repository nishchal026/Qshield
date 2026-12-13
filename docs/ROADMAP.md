# Roadmap (historical)

> Superseded by [MASTER_ROADMAP.md](MASTER_ROADMAP.md) (revised: phases 00–03) and [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md). Kept for history; the "Pending" items below have since been delivered where noted.

- **Phase 1 (done)**: API foundation, `/health`, `/api/v1/assess` placeholder, v1 contracts, JSON Schemas, fixtures, module interfaces.
- **Phase 2 (backend core, done on `feature/backend-core`)**: authN/authZ (`AccessControl`, local-dev keys); SQLite persistence behind `GraphRepository`/`EvidenceLifecycle`; graph/evidence API; in-memory event bus. Pending at the time: Saibal's `assessRecord` rules (since implemented); production identity provider; durable events.
- **Phase 3**: supplier onboarding (invitations, evidence requests/grants, consent); graph + risk propagation; Impact Simulation; migration planner.
- **Phase 4**: Quantum Passport signing (Rahul) and verification/revocation; consented external discovery; reports.
