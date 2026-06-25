import { pool } from '../db';
import type { Actor } from './resources';

// Resolves a user id to an access-control actor (id + role). The auth stub only
// carries the id, so the role — needed for the admin bypass in findResources —
// is looked up here. Returns null when no such user exists.
export async function findActorById(id: number): Promise<Actor | null> {
  const result = await pool.query<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE id = $1',
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { id: Number(row.id), role: row.role as Actor['role'] };
}
