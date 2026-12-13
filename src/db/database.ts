import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/**
 * SQLite storage via Node's built-in `node:sqlite` (no native addon to compile). All statements are prepared and
 * parameterized. Every table is keyed by (tenant_id, org_id, id); repositories always bind the caller's scope.
 */
export type Db = DatabaseSync;
export type Param = SQLInputValue;

const SCOPE = `tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, id TEXT NOT NULL`;
const DOC = `doc TEXT NOT NULL CHECK (json_valid(doc)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL`;

/** Ordered, append-only migrations. Never edit a released entry; add a new one. */
const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
CREATE TABLE organizations (${SCOPE}, ${DOC}, PRIMARY KEY (tenant_id, org_id, id));
CREATE TABLE suppliers (${SCOPE}, ${DOC}, PRIMARY KEY (tenant_id, org_id, id));
CREATE TABLE product_versions (${SCOPE}, supplier_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, supplier_id) REFERENCES suppliers (tenant_id, org_id, id));
CREATE INDEX ix_pv_supplier ON product_versions (tenant_id, org_id, supplier_id);
CREATE TABLE business_services (${SCOPE}, ${DOC}, PRIMARY KEY (tenant_id, org_id, id));
CREATE TABLE crypto_assets (${SCOPE}, owner_kind TEXT, owner_id TEXT, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id), CHECK ((owner_kind IS NULL) = (owner_id IS NULL)));
CREATE INDEX ix_ca_owner ON crypto_assets (tenant_id, org_id, owner_kind, owner_id);
CREATE TABLE dependency_edges (${SCOPE},
  from_kind TEXT NOT NULL, from_id TEXT NOT NULL, to_kind TEXT NOT NULL, to_id TEXT NOT NULL,
  relation TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  UNIQUE (tenant_id, org_id, from_kind, from_id, to_kind, to_id, relation),
  CHECK (NOT (from_kind = to_kind AND from_id = to_id)));
CREATE INDEX ix_edge_from ON dependency_edges (tenant_id, org_id, from_kind, from_id);
CREATE INDEX ix_edge_to ON dependency_edges (tenant_id, org_id, to_kind, to_id);
CREATE TABLE evidence (${SCOPE}, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL, state TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1), expires_at TEXT, review_by TEXT, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id));
CREATE INDEX ix_ev_subject ON evidence (tenant_id, org_id, subject_kind, subject_id);
CREATE INDEX ix_ev_state ON evidence (tenant_id, org_id, state);
CREATE TABLE evidence_history (tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, evidence_id TEXT NOT NULL,
  version INTEGER NOT NULL, change TEXT NOT NULL, from_state TEXT, to_state TEXT NOT NULL, reason TEXT NOT NULL,
  actor_id TEXT NOT NULL, at TEXT NOT NULL, doc TEXT NOT NULL CHECK (json_valid(doc)),
  PRIMARY KEY (tenant_id, org_id, evidence_id, version),
  FOREIGN KEY (tenant_id, org_id, evidence_id) REFERENCES evidence (tenant_id, org_id, id));
CREATE TRIGGER evidence_history_no_update BEFORE UPDATE ON evidence_history
  BEGIN SELECT RAISE(ABORT, 'evidence_history is append-only'); END;
CREATE TRIGGER evidence_history_no_delete BEFORE DELETE ON evidence_history
  BEGIN SELECT RAISE(ABORT, 'evidence_history is append-only'); END;
CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence
  BEGIN SELECT RAISE(ABORT, 'evidence cannot be deleted'); END;
`,
  },
  {
    // Phase 2.2 (additive): one append-only row per sanitized CBOM ingestion. Needed because neither the strict
    // EvidenceRecord nor CryptographicAsset contract can hold the ingestion summary, per-component results and
    // warnings. Reverse with: DROP TABLE cbom_ingestions; DELETE FROM schema_migrations WHERE version = 2.
    version: 2,
    sql: `
CREATE TABLE cbom_ingestions (${SCOPE}, supplier_id TEXT NOT NULL, sha256 TEXT NOT NULL, ruleset_version TEXT NOT NULL,
  received_at TEXT NOT NULL, doc TEXT NOT NULL CHECK (json_valid(doc)),
  PRIMARY KEY (tenant_id, org_id, id),
  UNIQUE (tenant_id, org_id, supplier_id, sha256, ruleset_version),
  FOREIGN KEY (tenant_id, org_id, supplier_id) REFERENCES suppliers (tenant_id, org_id, id));
CREATE INDEX ix_cbom_supplier ON cbom_ingestions (tenant_id, org_id, supplier_id, received_at);
CREATE TRIGGER cbom_ingestions_no_update BEFORE UPDATE ON cbom_ingestions
  BEGIN SELECT RAISE(ABORT, 'cbom_ingestions is append-only'); END;
CREATE TRIGGER cbom_ingestions_no_delete BEFORE DELETE ON cbom_ingestions
  BEGIN SELECT RAISE(ABORT, 'cbom_ingestions is append-only'); END;
`,
  },
  {
    // Phase 01 (additive): organization migration constraints and an optimistic-concurrency revision. The contract
    // document in `doc` stays the source of truth; these columns mirror it for lookups and enforce storage-level
    // invariants (non-negative integer minor units, supported currency, budget amount and currency set together,
    // YYYY-MM-DD deadline). Existing organizations keep NULL constraints: nothing is defaulted or fabricated.
    // Manual rollback (SQLite >= 3.35): DROP TRIGGER organizations_budget_pair_insert;
    //   DROP TRIGGER organizations_budget_pair_update; ALTER TABLE organizations DROP COLUMN migration_deadline;
    //   ALTER TABLE organizations DROP COLUMN migration_budget_currency;
    //   ALTER TABLE organizations DROP COLUMN migration_budget_minor; ALTER TABLE organizations DROP COLUMN revision;
    //   DELETE FROM schema_migrations WHERE version = 3. (Budget/deadline stay inside `doc`; strip them first if the
    //   older build must not see them.)
    version: 3,
    sql: `
ALTER TABLE organizations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
ALTER TABLE organizations ADD COLUMN migration_budget_minor INTEGER
  CHECK (migration_budget_minor IS NULL OR (typeof(migration_budget_minor) = 'integer' AND migration_budget_minor >= 0));
ALTER TABLE organizations ADD COLUMN migration_budget_currency TEXT
  CHECK (migration_budget_currency IS NULL OR migration_budget_currency IN ('INR', 'USD', 'EUR', 'GBP'));
ALTER TABLE organizations ADD COLUMN migration_deadline TEXT
  CHECK (migration_deadline IS NULL OR migration_deadline GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]');
CREATE TRIGGER organizations_budget_pair_insert BEFORE INSERT ON organizations
  WHEN (NEW.migration_budget_minor IS NULL) <> (NEW.migration_budget_currency IS NULL)
  BEGIN SELECT RAISE(ABORT, 'migration budget amount and currency must be set together'); END;
CREATE TRIGGER organizations_budget_pair_update BEFORE UPDATE ON organizations
  WHEN (NEW.migration_budget_minor IS NULL) <> (NEW.migration_budget_currency IS NULL)
  BEGIN SELECT RAISE(ABORT, 'migration budget amount and currency must be set together'); END;
`,
  },
  {
    // Phase 02 (additive): migration planning model. Plans own tasks and alternatives (composite FKs within scope);
    // supplier commitments reference suppliers in scope. Contract documents live in `doc`; lookup columns mirror
    // them. Costs are integer minor units inside `doc` (validated by the contract). No existing table is altered.
    // Manual rollback: DROP TABLE supplier_commitments; DROP TABLE migration_alternatives; DROP TABLE migration_tasks;
    //   DROP TABLE migration_plans; DELETE FROM schema_migrations WHERE version = 4.
    version: 4,
    sql: `
CREATE TABLE migration_plans (${SCOPE}, revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1), ${DOC},
  PRIMARY KEY (tenant_id, org_id, id));
CREATE TABLE migration_tasks (${SCOPE}, plan_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, plan_id) REFERENCES migration_plans (tenant_id, org_id, id));
CREATE INDEX ix_migration_tasks_plan ON migration_tasks (tenant_id, org_id, plan_id, id);
CREATE TABLE migration_alternatives (${SCOPE}, plan_id TEXT NOT NULL, decision_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, plan_id) REFERENCES migration_plans (tenant_id, org_id, id));
CREATE INDEX ix_migration_alternatives_plan ON migration_alternatives (tenant_id, org_id, plan_id, decision_id, id);
CREATE TABLE supplier_commitments (${SCOPE}, supplier_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, supplier_id) REFERENCES suppliers (tenant_id, org_id, id));
CREATE INDEX ix_supplier_commitments_supplier ON supplier_commitments (tenant_id, org_id, supplier_id, id);
`,
  },
  {
    // Phase 03 (additive): signed passports and revocations (append-only), the supplier trust network (invitations,
    // evidence requests, consent records, scoped evidence grants, append-only status history), discovery
    // authorizations and import jobs, and reassessment runs. No existing table is altered.
    // Cross-organization tables carry the counterpart scope in indexed columns; every query binds the caller's own
    // (tenant_id, org_id) to exactly one side. Invitation codes are stored as SHA-256 only.
    // Manual rollback: DROP TABLE reassessment_runs; DROP TABLE discovery_jobs; DROP TABLE discovery_authorizations;
    //   DROP TABLE trust_history; DROP TABLE evidence_grants; DROP TABLE consent_records; DROP TABLE evidence_requests;
    //   DROP TABLE supplier_invitations; DROP TABLE passport_revocations; DROP TABLE passports;
    //   DELETE FROM schema_migrations WHERE version = 5.
    version: 5,
    sql: `
CREATE TABLE passports (${SCOPE}, supplier_id TEXT NOT NULL, product_version_id TEXT NOT NULL, key_id TEXT NOT NULL,
  issued_at TEXT NOT NULL, valid_until TEXT NOT NULL, issued_by TEXT NOT NULL, doc TEXT NOT NULL CHECK (json_valid(doc)),
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, supplier_id) REFERENCES suppliers (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, product_version_id) REFERENCES product_versions (tenant_id, org_id, id));
CREATE INDEX ix_passports_subject ON passports (tenant_id, org_id, supplier_id, product_version_id, issued_at);
CREATE TRIGGER passports_no_update BEFORE UPDATE ON passports BEGIN SELECT RAISE(ABORT, 'passports are append-only'); END;
CREATE TRIGGER passports_no_delete BEFORE DELETE ON passports BEGIN SELECT RAISE(ABORT, 'passports are append-only'); END;
CREATE TABLE passport_revocations (${SCOPE}, passport_id TEXT NOT NULL, revoked_at TEXT NOT NULL, doc TEXT NOT NULL CHECK (json_valid(doc)),
  PRIMARY KEY (tenant_id, org_id, id), UNIQUE (tenant_id, org_id, passport_id),
  FOREIGN KEY (tenant_id, org_id, passport_id) REFERENCES passports (tenant_id, org_id, id));
CREATE TRIGGER passport_revocations_no_update BEFORE UPDATE ON passport_revocations BEGIN SELECT RAISE(ABORT, 'passport_revocations is append-only'); END;
CREATE TRIGGER passport_revocations_no_delete BEFORE DELETE ON passport_revocations BEGIN SELECT RAISE(ABORT, 'passport_revocations is append-only'); END;

CREATE TABLE supplier_invitations (${SCOPE}, supplier_id TEXT NOT NULL, code_sha256 TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
  expires_at TEXT NOT NULL, counterpart_tenant_id TEXT, counterpart_org_id TEXT, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  CHECK ((counterpart_tenant_id IS NULL) = (counterpart_org_id IS NULL)),
  FOREIGN KEY (tenant_id, org_id, supplier_id) REFERENCES suppliers (tenant_id, org_id, id));
CREATE INDEX ix_invitations_counterpart ON supplier_invitations (counterpart_tenant_id, counterpart_org_id);
CREATE TABLE evidence_requests (${SCOPE}, invitation_id TEXT NOT NULL, status TEXT NOT NULL,
  counterpart_tenant_id TEXT NOT NULL, counterpart_org_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, invitation_id) REFERENCES supplier_invitations (tenant_id, org_id, id));
CREATE INDEX ix_requests_counterpart ON evidence_requests (counterpart_tenant_id, counterpart_org_id, status);
CREATE TABLE consent_records (${SCOPE}, purpose TEXT NOT NULL, grantee_tenant_id TEXT NOT NULL, grantee_org_id TEXT NOT NULL,
  status TEXT NOT NULL, expires_at TEXT, ${DOC}, PRIMARY KEY (tenant_id, org_id, id));
CREATE TABLE evidence_grants (${SCOPE}, grantee_tenant_id TEXT NOT NULL, grantee_org_id TEXT NOT NULL,
  request_tenant_id TEXT NOT NULL, request_org_id TEXT NOT NULL, request_id TEXT NOT NULL, consent_id TEXT NOT NULL,
  expires_at TEXT NOT NULL, revoked_at TEXT, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, consent_id) REFERENCES consent_records (tenant_id, org_id, id),
  FOREIGN KEY (request_tenant_id, request_org_id, request_id) REFERENCES evidence_requests (tenant_id, org_id, id));
CREATE INDEX ix_grants_grantee ON evidence_grants (grantee_tenant_id, grantee_org_id, id);
CREATE TABLE trust_history (seq INTEGER PRIMARY KEY AUTOINCREMENT, owner_tenant_id TEXT NOT NULL, owner_org_id TEXT NOT NULL,
  counterpart_tenant_id TEXT, counterpart_org_id TEXT, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
  from_status TEXT, to_status TEXT NOT NULL, actor_id TEXT NOT NULL, actor_org_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX ix_trust_history_owner ON trust_history (owner_tenant_id, owner_org_id, entity, entity_id, seq);
CREATE TRIGGER trust_history_no_update BEFORE UPDATE ON trust_history BEGIN SELECT RAISE(ABORT, 'trust_history is append-only'); END;
CREATE TRIGGER trust_history_no_delete BEFORE DELETE ON trust_history BEGIN SELECT RAISE(ABORT, 'trust_history is append-only'); END;

CREATE TABLE discovery_authorizations (${SCOPE}, consent_id TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, consent_id) REFERENCES consent_records (tenant_id, org_id, id));
CREATE TABLE discovery_jobs (${SCOPE}, authorization_id TEXT NOT NULL, supplier_id TEXT NOT NULL, ${DOC},
  PRIMARY KEY (tenant_id, org_id, id),
  FOREIGN KEY (tenant_id, org_id, authorization_id) REFERENCES discovery_authorizations (tenant_id, org_id, id));
CREATE TRIGGER discovery_jobs_no_delete BEFORE DELETE ON discovery_jobs BEGIN SELECT RAISE(ABORT, 'discovery_jobs cannot be deleted'); END;

CREATE TABLE reassessment_runs (${SCOPE}, trigger_type TEXT NOT NULL, event_key TEXT, started_at TEXT NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  PRIMARY KEY (tenant_id, org_id, id), UNIQUE (tenant_id, org_id, event_key));
CREATE INDEX ix_reassessment_runs_time ON reassessment_runs (tenant_id, org_id, started_at);
`,
  },
];

/** Highest schema version this build knows. */
export const LATEST_SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0;

/**
 * Applies pending migrations in order, each in its own transaction. `upTo` stops at an older version; it exists so
 * tests can build a database exactly as an earlier release left it.
 */
export function migrate(db: Db, upTo = LATEST_SCHEMA_VERSION): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined;
  const current = row?.v ?? 0;
  const latest = LATEST_SCHEMA_VERSION;
  if (current > latest) throw new Error(`Database schema v${current} is newer than this build (v${latest}); refusing to start.`);
  for (const m of MIGRATIONS) {
    if (m.version <= current || m.version > upTo) continue;
    transaction(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, new Date().toISOString());
    });
  }
}

/** Opens (creating if needed) and migrates a database. Use ':memory:' for an ephemeral store. */
export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
    migrate(db);
  } catch (err) {
    db.close(); // do not leak a locked handle when startup fails
    throw err;
  }
  return db;
}

/** Runs fn atomically (nested calls join the outer transaction). fn must be synchronous. */
export function transaction<T>(db: Db, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
