import {
  OrganizationSchema, type AccessContext, type Organization, type OrganizationUpdate,
} from '../contracts/index.js';
import { transaction, type Db } from '../db/database.js';
import { ApiError } from '../middleware/errors.js';
import { applyPatch, nowIso, scope } from './common.js';
import type { SqliteGraphRepository } from './sqliteGraphRepository.js';

export interface OrganizationView { data: Organization; meta: { revision: number } }

interface Row { doc: string; revision: number }

/**
 * The caller's own organization profile and migration constraints. There is deliberately no create, list or
 * delete: the organization is identified only by the authenticated AccessContext (trusted key binding), so a caller
 * can never address, enumerate or create another organization. The row itself is provisioned implicitly by
 * SqliteGraphRepository.ensureOrganization (first registry write) or by the first authorized update here.
 */
export class SqliteOrganizationRepository {
  constructor(private readonly db: Db, private readonly graph: SqliteGraphRepository) {}

  private row(ctx: AccessContext): Row | undefined {
    return this.db.prepare('SELECT doc, revision FROM organizations WHERE tenant_id = ? AND org_id = ? AND id = ?')
      .get(...scope(ctx), ctx.org_id) as Row | undefined;
  }

  get(ctx: AccessContext): OrganizationView | undefined {
    const r = this.row(ctx);
    return r ? { data: JSON.parse(r.doc) as Organization, meta: { revision: r.revision } } : undefined;
  }

  /**
   * Atomic partial update. Unspecified fields are preserved; `null` clears an optional field; id, tenant_id and
   * created_at always come from the stored document. Mirror columns are written in the same statement as the
   * document, so they can never disagree with it.
   */
  update(ctx: AccessContext, input: OrganizationUpdate): OrganizationView {
    const { expected_revision, ...patch } = input;
    return transaction(this.db, () => {
      this.graph.ensureOrganization(ctx);
      const current = this.row(ctx);
      if (!current) throw new Error('organization row missing after provisioning');
      if (expected_revision !== undefined && expected_revision !== current.revision) {
        throw new ApiError(409, 'version_conflict', 'Organization was modified; reload and retry.');
      }
      const stored = JSON.parse(current.doc) as Organization;
      const next = OrganizationSchema.parse({
        ...applyPatch(stored, patch),
        id: stored.id, tenant_id: stored.tenant_id, ...(stored.created_at ? { created_at: stored.created_at } : {}),
        updated_at: nowIso(),
      });
      if (next.id !== ctx.org_id || next.tenant_id !== ctx.tenant_id) {
        throw new ApiError(403, 'forbidden', 'Entity scope does not match the authenticated scope.');
      }
      const revision = current.revision + 1;
      const r = this.db.prepare(`UPDATE organizations SET doc = ?, updated_at = ?, revision = ?, migration_budget_minor = ?,
        migration_budget_currency = ?, migration_deadline = ? WHERE tenant_id = ? AND org_id = ? AND id = ? AND revision = ?`)
        .run(JSON.stringify(next), next.updated_at ?? nowIso(), revision, next.migration_budget?.amount_minor ?? null,
          next.migration_budget?.currency ?? null, next.migration_deadline ?? null, ...scope(ctx), ctx.org_id, current.revision);
      if (r.changes !== 1) throw new ApiError(409, 'version_conflict', 'Organization was modified; reload and retry.');
      return { data: next, meta: { revision } };
    });
  }
}
