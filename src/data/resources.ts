import { pool } from '../db';

export interface FindResourcesOpts {
  ownerId?: number;
  type?: string;
  status?: string;
  limit?: number;
  offset?: number;
  // NOTE: there is intentionally no free-form `orderBy`. Ordering is fixed
  // (created_at DESC, id DESC) so request input is never interpolated into SQL.
  // Phase 2 will add an `actor?: { id; role }` here, additively — the conditions
  // array below is the seam its owner-or-shared predicate plugs into.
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
// Every value reaches SQL through a bound parameter ($1, $2, …); nothing is
// string-interpolated. There is still NO access control here — wiring req.userId
// into an owner-or-shared scope is Phase 2 (see CHALLENGE.md, task 2).
export async function findResources(
  opts: FindResourcesOpts = {},
): Promise<ResourceRow[]> {
  const params: unknown[] = [];
  const conditions: string[] = [];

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
