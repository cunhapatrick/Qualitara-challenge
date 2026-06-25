// ============================================================================
// resources-composition.test.ts
// ----------------------------------------------------------------------------
// Covers the gap between the list tests (run as admin) and the access tests:
// Task 1 features (pagination, filtering) exercised UNDER the Task 2 member
// scope, where `owner_id = $actor OR EXISTS(shares)` + ORDER BY + LIMIT/OFFSET
// interact — the place a scoping bug would hide. Plus the explicit own+shared
// dedup case (r10) the seed was designed to probe.
//
// Read-only GETs against the standard seed (re-applied in beforeAll → 30 rows,
// 5 shares). No fixtures inserted, so no cleanup and no order-dependence.
//
// Seed facts used (all from scripts/seed.ts):
//   owners: id i is owned by ((i-1)%4)+1 ; type/status: TYPES/STATUSES[(i-1)%3]
//   shares: r1→u2, r2→u3, r5→u4, r10→u2, r14→u3
//   Bob (u2) visible set = owned {2,6,10,14,18,22,26,30} ∪ shared {1,10}
//                        = {1,2,6,10,14,18,22,26,30}  → 9 distinct (r10 dedup)
//   Bob's docs (type='doc', i.e. (i-1)%3===0) within that set = {1,10,22}
//   Order is created_at DESC, id DESC; created_at is monotonic in id, so
//   "DESC" == descending id. ids serialise as strings (bigint).
// ============================================================================

import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { pool } from '../src/db';

const app = createApp();
const asBob = { 'x-user-id': '2' }; // member
const ids = (body: { id: string }[]) => body.map((r) => r.id);

beforeAll(async () => {
  await migrate();
  await seed();
});

afterAll(async () => {
  await pool.end();
});

describe('GET /resources — Task 1 × Task 2 composition (member scope)', () => {
  it('paginates strictly within the member scope, leaking no other owner', async () => {
    // Page 1: limit 5, offset 0 → 5 rows + a "next" Link (a 6th exists).
    const page1 = await request(app).get('/resources?limit=5').set(asBob);
    expect(page1.status).toBe(200);
    expect(ids(page1.body)).toEqual(['30', '26', '22', '18', '14']);
    expect(page1.headers.link).toMatch(/rel="next"/);

    // Page 2: offset 5 → the remaining 4 (9 visible total) + NO next Link.
    const page2 = await request(app).get('/resources?limit=5&offset=5').set(asBob);
    expect(page2.status).toBe(200);
    expect(ids(page2.body)).toEqual(['10', '6', '2', '1']);
    expect(page2.headers.link).toBeUndefined();

    // Across pages: exactly Bob's 9 visible ids, unique, nothing from outside.
    const seen = [...ids(page1.body), ...ids(page2.body)];
    expect(seen).toHaveLength(9);
    expect(new Set(seen).size).toBe(9);
    const bobVisible = new Set(['1', '2', '6', '10', '14', '18', '22', '26', '30']);
    for (const id of seen) expect(bobVisible.has(id)).toBe(true);
  });

  it('applies the type filter uniformly across owned AND shared rows', async () => {
    // r1 (type=doc) is shared with Bob; if the filter were applied only to the
    // "owned" branch, the shared doc would be dropped and this would be [22,10].
    const res = await request(app).get('/resources?type=doc').set(asBob);
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual(['22', '10', '1']);
  });

  it('returns an own-AND-shared resource exactly once (r10 dedup)', async () => {
    // r10 is owned by u2 AND shared with u2: it must appear once, not twice,
    // and the total must be 9 (not 10).
    const res = await request(app).get('/resources').set(asBob);
    expect(res.status).toBe(200);
    expect(ids(res.body).filter((id) => id === '10')).toHaveLength(1);
    expect(res.body).toHaveLength(9);
  });
});
