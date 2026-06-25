import { pool } from '../db';

// The principal a query runs as. Required by findResources so the shared path is
// access-controlled by default — there is no way to call it without saying who
// is asking.
export interface Actor {
  id: number;
  role: 'member' | 'admin';
}

export interface FindResourcesOpts {
  ownerId?: number;
  type?: string;
  status?: string;
  limit?: number;
  offset?: number;
  // NOTE: there is intentionally no free-form `orderBy`. Ordering is fixed
  // (created_at DESC, id DESC) so request input is never interpolated into SQL.
}

export interface ResourceRow {
  id: string;
  owner_id: string;
  type: string;
  status: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

// SHARED PATH — used by multiple endpoints. Changing this affects all callers.
//
// Access control: a non-admin sees only resources they own or that are shared
// with them; an admin sees everything. The scope is applied here, in the shared
// path, so every caller is covered (no endpoint can forget it). Every value
// reaches SQL through a bound parameter ($1, $2, …); nothing is interpolated.
export async function findResources(
  actor: Actor,
  opts: FindResourcesOpts = {},
): Promise<ResourceRow[]> {
  const params: unknown[] = [];
  const conditions: string[] = [];

  // Non-admins are scoped to owned-or-shared; admins bypass the scope.
  if (actor.role !== 'admin') {
    params.push(actor.id);
    const actorParam = params.length;
    conditions.push(
      `(owner_id = $${actorParam} OR EXISTS (` +
        `SELECT 1 FROM resource_shares s ` +
        `WHERE s.resource_id = resources.id AND s.user_id = $${actorParam}))`,
    );
  }

  if (opts.ownerId !== undefined) {
    params.push(opts.ownerId);
    conditions.push(`owner_id = $${params.length}`);
  }
  if (opts.type !== undefined) {
    params.push(opts.type);
    conditions.push(`type = $${params.length}`);
  }
  if (opts.status !== undefined) {
    params.push(opts.status);
    conditions.push(`status = $${params.length}`);
  }

  let sql = `
    SELECT id, owner_id, type, status, title, created_at, updated_at
    FROM resources
  `;
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')}`;
  }

  // Fixed, deterministic ordering; id is the unique tiebreaker so pages are stable.
  sql += ` ORDER BY created_at DESC, id DESC`;

  if (opts.limit !== undefined) {
    params.push(opts.limit);
    sql += ` LIMIT $${params.length}`;
  }
  if (opts.offset !== undefined) {
    params.push(opts.offset);
    sql += ` OFFSET $${params.length}`;
  }

  const result = await pool.query<ResourceRow>(sql, params);
  return result.rows;
}
