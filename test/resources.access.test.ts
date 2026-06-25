import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { pool } from '../src/db';
import type { ResourceRow } from '../src/data/resources';

const app = createApp();

// Seed facts (scripts/seed.ts): owners 1/2/3/4 own 8/8/7/7 resources, and shares are
//   r1->u2, r2->u3, r5->u4, r10->u2, r14->u3.
// So each member sees owned ∪ shared (deduped):
//   user 2 (Bob):   owns {2,6,10,14,18,22,26,30} + shared {1,10}  = 9
//   user 3 (Carol): owns {3,7,11,15,19,23,27}    + shared {2,14}  = 9
//   user 4 (Dave):  owns {4,8,12,16,20,24,28}    + shared {5}     = 8
//   user 1 (Alice): admin -> all 30
const get = (path: string, userId?: number | string) => {
  const req = request(app).get(path);
  return userId === undefined ? req : req.set('x-user-id', String(userId));
};
const ids = (body: ResourceRow[]) => body.map((r) => r.id);

beforeAll(async () => {
  await migrate();
  await seed();
});

afterAll(async () => {
  await pool.end();
});

describe('GET /resources — owner-or-shared scoping', () => {
  it('a member sees resources they own plus resources shared with them', async () => {
    const res = await get('/resources', 2); // Bob
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(9);

    const seen = new Set(ids(res.body));
    expect(seen.has('1')).toBe(true); // r1 is shared with Bob (he does not own it)
    expect(seen.has('3')).toBe(false); // owned by Carol, not shared with Bob
    // Every row is either owned by Bob or one of his shares (r1, r10).
    expect(
      (res.body as ResourceRow[]).every((r) => r.owner_id === '2' || r.id === '1' || r.id === '10'),
    ).toBe(true);
  });

  it('scopes each member to their own visibility set', async () => {
    const carol = await get('/resources', 3);
    expect(carol.body).toHaveLength(9);
    expect(new Set(ids(carol.body)).has('2')).toBe(true); // shared with Carol
    expect(new Set(ids(carol.body)).has('1')).toBe(false); // not visible to Carol

    const dave = await get('/resources', 4);
    expect(dave.body).toHaveLength(8);
    expect(new Set(ids(dave.body)).has('5')).toBe(true); // shared with Dave
  });

  it('an admin bypasses scoping and sees everything', async () => {
    const res = await get('/resources', 1); // Alice (admin)
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(30);
  });

  it('scopes /resources/recent to the caller', async () => {
    const res = await get('/resources/recent', 4); // Dave sees 8, all returned
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(8);
    expect(
      (res.body as ResourceRow[]).every((r) => r.owner_id === '4' || r.id === '5'),
    ).toBe(true);
  });
});

describe('GET /users/:userId/resources — IDOR fixed (caller scope is source of truth)', () => {
  it('returns all of your own resources when you ask for yourself', async () => {
    const res = await get('/users/2/resources', 2); // Bob -> Bob
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(8);
    expect((res.body as ResourceRow[]).every((r) => r.owner_id === '2')).toBe(true);
  });

  it("returns only the shared slice of another user's resources", async () => {
    const res = await get('/users/1/resources', 2); // Bob -> Alice's resources
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual(['1']); // only r1 (owned by Alice, shared with Bob)
  });

  it('returns nothing when the caller can see none of that owner’s resources', async () => {
    const res = await get('/users/1/resources', 3); // Carol -> Alice; no overlap
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('lets an admin see all of a given owner’s resources', async () => {
    const res = await get('/users/2/resources', 1); // admin -> Bob's resources
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(8);
    expect((res.body as ResourceRow[]).every((r) => r.owner_id === '2')).toBe(true);
  });
});

describe('authentication is required', () => {
  const protectedPaths = ['/resources', '/resources/recent', '/users/2/resources'];

  it.each(protectedPaths)('rejects %s without an x-user-id (401)', async (path) => {
    const res = await get(path);
    expect(res.status).toBe(401);
    expect(res.type).toBe('application/json');
    expect(res.body.error.message).toBe('Authentication required');
  });

  it('rejects an unknown user id with 401', async () => {
    const res = await get('/resources', 999);
    expect(res.status).toBe(401);
  });

  it('rejects a non-numeric x-user-id with 401', async () => {
    const res = await get('/resources', 'abc');
    expect(res.status).toBe(401);
  });
});

describe('authentication is checked before validation', () => {
  it('returns 401 (not 400) for bad params when unauthenticated', async () => {
    const res = await get('/resources?limit=0'); // no header
    expect(res.status).toBe(401);
  });

  it('returns 400 for bad params once authenticated', async () => {
    const res = await get('/resources?limit=0', 1);
    expect(res.status).toBe(400);
  });
});
