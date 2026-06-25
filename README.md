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
- `GET /resources/recent` — 10 most recently created.
- `GET /users/:userId/resources` — resources owned by a user (`:userId` must be a
  positive integer).

All three call a single shared data-access function (`src/data/resources.ts`);
every value reaches SQL through a bound parameter.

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

## Auth

There is no real auth. A stub middleware reads an `x-user-id` header and
attaches `req.userId`; the data layer currently ignores it.

```bash
curl -H 'x-user-id: 2' http://localhost:3000/resources
```

## Scripts

| Script                  | What it does                              |
| ----------------------- | ----------------------------------------- |
| `npm run db:up`         | Start the Postgres container              |
| `npm run db:reset`      | Apply migrations, then reseed the DB      |
| `npm run dev`           | Run the server with reload                |
| `npm run build`         | Type-check / compile to `dist/`           |
| `npm test`              | Run the test suite                        |
| `npm run test:coverage` | Run the test suite with a coverage report |
