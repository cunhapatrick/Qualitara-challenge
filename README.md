# Resources API — Take-Home Seed

A small REST API over PostgreSQL. TypeScript + Express + `pg` with raw,
parameterized SQL (no ORM). Migrations are plain `.sql` files applied by a
script; tests run with Vitest + Supertest.

This repo runs cleanly out of the box. Your tasks are in **[CHALLENGE.md](./CHALLENGE.md)**.

## Prerequisites

- Node.js 20+
- Docker (for the Postgres container)

## Run it

```bash
cp .env.example .env
npm install
npm run db:up      # start Postgres in docker
npm run db:reset   # apply migrations + seed deterministic data
npm test           # one example test, should pass
```

To run the server locally:

```bash
npm run dev        # http://localhost:3000
```

## Endpoints

- `GET /resources` — list resources. **Filterable, paginated, validated.**
  - Query params (all optional):
    - `type` — filter by resource type (e.g. `doc`, `sheet`, `slide`).
    - `status` — filter by status (e.g. `draft`, `published`, `archived`).
    - `limit` — page size, integer `1..100` (default `50`).
    - `offset` — rows to skip, integer `>= 0` (default `0`).
  - Results are ordered `created_at DESC, id DESC` (stable; `id` breaks ties).
  - When more rows exist, a `Link: <…>; rel="next"` response header points at the
    next page. The body is always a bare JSON array.
  - Unknown `type`/`status` values are valid filters that simply match nothing
    (`200 []`); the columns are free-text, so the API deliberately does not
    whitelist them.
- `GET /resources/recent` — 10 most recently created (visible to the caller).
- `GET /users/:userId/resources` — that user's resources, **scoped to what the
  caller may see** (`:userId` must be a positive integer).

All three call a single shared data-access function (`src/data/resources.ts`);
every value reaches SQL through a bound parameter, and **access control is applied
in that shared path** (see [Auth & access control](#auth--access-control)).

```bash
curl 'http://localhost:3000/resources?type=doc&status=draft'
curl -i 'http://localhost:3000/resources?limit=10'          # note the Link header
curl 'http://localhost:3000/resources?limit=10&offset=10'
```

### Errors

Invalid input returns a JSON `400` (handled by a central error middleware — no
more default HTML 500s):

```json
{ "error": { "message": "Invalid query parameter",
             "details": [ { "field": "limit", "issue": "must be an integer between 1 and 100" } ] } }
```

## API docs (Swagger / OpenAPI)

With the server running (`npm run dev`):

- **Swagger UI:** <http://localhost:3000/docs> — browse the endpoints and hit *Try it out*.
- **OpenAPI spec:** <http://localhost:3000/openapi.json> — import this URL into Postman,
  Insomnia, Thunder Client, or the VS Code REST Client to drive the API from your own tool.

## Auth & access control

Authentication is a stub: a middleware reads the `x-user-id` header as the calling
user. Its **role** is then looked up (the stub only carries the id) and the request
runs as that actor. Access control lives in the shared `findResources()` path:

- **Members** see only resources they **own or that are shared with them** (via
  `resource_shares`).
- **Admins** (e.g. user `1`) bypass scoping and see **everything**.
- A request with no resolvable user (missing / non-numeric / unknown `x-user-id`)
  gets a JSON **`401`** — checked before input validation.
- `GET /users/:userId/resources` treats `:userId` as a **filter, not a grant**: you
  only ever see the slice of that owner's resources you're allowed to (closing the
  IDOR). The docs endpoints (`/docs`, `/openapi.json`) are public.

Seed users: `1` = admin, `2/3/4` = members.

```bash
curl -H 'x-user-id: 1' http://localhost:3000/resources   # admin: all 30
curl -H 'x-user-id: 2' http://localhost:3000/resources   # Bob: owned + shared
curl http://localhost:3000/resources                      # 401 (no actor)
```

## Design notes

**Indexing.** One composite, `(created_at DESC, id DESC)`, backs the deterministic ordering and
pagination for every list query. I removed the initial single-column `type`/`status` btrees after
the EXPLAIN load test showed the planner never picks them under a `LIMIT` (the sort-index scan +
inline filter wins, ~0.13 ms at 200k). I did not add a `(type, status, created_at …)` composite:
the filtered query is already sub-millisecond, so it would be over-indexing for the current access
pattern. The access-control share lookup is served by `resource_shares(user_id, resource_id)`
(migration 0003).

## Scripts

| Script                  | What it does                              |
| ----------------------- | ----------------------------------------- |
| `npm run db:up`         | Start the Postgres container              |
| `npm run db:reset`      | Apply migrations, then reseed the DB      |
| `npm run dev`           | Run the server with reload                |
| `npm run build`         | Type-check / compile to `dist/`           |
| `npm test`              | Run the test suite                        |
| `npm run test:coverage` | Run the test suite with a coverage report |
