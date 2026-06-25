import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { pool } from '../src/db';
import type { ResourceRow } from '../src/data/resources';

const app = createApp();

// Golden seed (see scripts/seed.ts): 30 resources, ids 1..30, created_at one hour
// apart so ORDER BY created_at DESC, id DESC yields ids 30,29,…,1. owners 1/2/3/4
// get 8/8/7/7 rows. type & status are 100% correlated: doc=draft, sheet=published,
// slide=archived — 10 of each.
const ids = (body: ResourceRow[]) => body.map((r) => r.id);

beforeAll(async () => {
  await migrate();
  await seed();
});

afterAll(async () => {
  await pool.end();
});

describe('GET /resources — filtering', () => {
  it('filters by type', async () => {
    const res = await request(app).get('/resources?type=doc');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10);
    expect((res.body as ResourceRow[]).every((r) => r.type === 'doc')).toBe(true);
  });

  it('filters by status', async () => {
    const res = await request(app).get('/resources?status=published');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10);
    expect((res.body as ResourceRow[]).every((r) => r.status === 'published')).toBe(true);
  });

  it('combines type and status (AND)', async () => {
    const res = await request(app).get('/resources?type=doc&status=draft');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10); // every seeded doc is a draft
  });

  it('returns an empty array when nothing matches', async () => {
    const res = await request(app).get('/resources?type=doc&status=archived');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]); // no seeded doc is archived
  });

  it('treats an unknown filter value as a valid filter that matches nothing', async () => {
    const res = await request(app).get('/resources?type=ghost');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe('GET /resources — pagination (offset)', () => {
  it('returns the first page newest-first with a Link header', async () => {
    const res = await request(app).get('/resources?limit=10');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10);
    expect(ids(res.body)).toEqual(['30', '29', '28', '27', '26', '25', '24', '23', '22', '21']);
    expect(res.headers.link).toContain('rel="next"');
    expect(res.headers.link).toContain('offset=10');
  });

  it('honours offset for the middle page', async () => {
    const res = await request(app).get('/resources?limit=10&offset=10');
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual(['20', '19', '18', '17', '16', '15', '14', '13', '12', '11']);
    expect(res.headers.link).toContain('offset=20');
  });

  it('omits the Link header on the last page', async () => {
    const res = await request(app).get('/resources?limit=10&offset=20');
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual(['10', '9', '8', '7', '6', '5', '4', '3', '2', '1']);
    expect(res.headers.link).toBeUndefined();
  });

  it('returns an empty array past the end', async () => {
    const res = await request(app).get('/resources?offset=30');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('paginates over the full set with no gaps or overlap', async () => {
    const collected: string[] = [];
    for (const offset of [0, 10, 20]) {
      const res = await request(app).get(`/resources?limit=10&offset=${offset}`);
      collected.push(...ids(res.body));
    }
    expect(new Set(collected).size).toBe(30);
    expect(collected).toHaveLength(30);
  });

  it('returns all rows newest-first with no Link header when unpaginated', async () => {
    const res = await request(app).get('/resources');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(30); // 30 < default page size (50)
    expect((res.body as ResourceRow[])[0].id).toBe('30');
    expect((res.body as ResourceRow[])[29].id).toBe('1');
    expect(res.headers.link).toBeUndefined();
  });
});

describe('GET /resources — validation', () => {
  const badRequests = [
    '/resources?limit=0',
    '/resources?limit=-5',
    '/resources?limit=abc',
    '/resources?limit=1.5',
    '/resources?limit=101',
    '/resources?offset=-1',
    '/resources?offset=abc',
    '/resources?type=',
    '/resources?status=',
    '/resources?type=doc&type=sheet', // repeated param -> array -> rejected
    '/users/abc/resources',
    '/users/0/resources',
  ];

  it.each(badRequests)('rejects %s with a JSON 400', async (path) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(400);
    expect(res.type).toBe('application/json');
    expect(res.body.error).toBeDefined();
    expect(typeof res.body.error.message).toBe('string');
  });

  it('reports the offending field in details', async () => {
    const res = await request(app).get('/resources?limit=999');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { field: 'limit', issue: 'must be an integer between 1 and 100' },
    ]);
  });
});

describe('GET /resources — type and status are independent filters', () => {
  // The seed correlates type and status perfectly, so independence cannot be
  // proven from it alone. Add ONE decorrelating row here (not in the shared seed,
  // which would break the length-30 tripwire) and tear it down afterwards.
  const DECORRELATED_ID = 31;

  beforeAll(async () => {
    const createdAt = new Date(
      new Date('2024-01-01T00:00:00.000Z').getTime() + DECORRELATED_ID * 3600 * 1000,
    ).toISOString();
    await pool.query(
      `INSERT INTO resources (id, owner_id, type, status, title, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [DECORRELATED_ID, 1, 'doc', 'published', 'doc #31 (published)', createdAt],
    );
  });

  afterAll(async () => {
    await pool.query('DELETE FROM resources WHERE id = $1', [DECORRELATED_ID]);
  });

  it('filters type and status as separate columns', async () => {
    const docs = await request(app).get('/resources?type=doc');
    const drafts = await request(app).get('/resources?status=draft');
    expect(docs.body).toHaveLength(11); // 10 seeded docs + the published doc
    expect(drafts.body).toHaveLength(10); // unchanged: the new row is published
  });

  it('AND-combines into a row the correlated seed could never produce', async () => {
    const res = await request(app).get('/resources?type=doc&status=published');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect((res.body as ResourceRow[])[0].id).toBe(String(DECORRELATED_ID));
  });
});

describe('shared findResources path — other callers unaffected (regression)', () => {
  it('GET /resources/recent returns the 10 newest', async () => {
    // Send the auth header too: it is accepted but ignored in Phase 1.
    const res = await request(app).get('/resources/recent').set('x-user-id', '2');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10);
    expect(ids(res.body)).toEqual(['30', '29', '28', '27', '26', '25', '24', '23', '22', '21']);
  });

  it('GET /users/:userId/resources scopes to the owner', async () => {
    const bob = await request(app).get('/users/2/resources');
    expect(bob.status).toBe(200);
    expect(bob.body).toHaveLength(8);
    expect((bob.body as ResourceRow[]).every((r) => r.owner_id === '2')).toBe(true);

    const carol = await request(app).get('/users/3/resources');
    expect(carol.body).toHaveLength(7);
  });
});
