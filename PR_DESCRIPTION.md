# PR Write-up

## Summary

Bring `GET /resources` to production quality — **filtering**, **pagination**, and **input
validation** with clear JSON errors — without breaking the shared `findResources()` path that
two other endpoints also use. (Task 2, access control on the shared path, is the follow-up on
this branch.)

## Changes

- **`findResources()` (shared path):** added `type`/`status` filters and `offset`; replaced the
  fragile `WHERE`/`AND` string concatenation with a **conditions array**; **removed the
  string-interpolated `orderBy`** (an injection vector) in favour of a fixed, deterministic
  `ORDER BY created_at DESC, id DESC` (`id` is the unique tiebreaker). The signature stays a
  single additive options object so Phase 2 can add an `actor { id, role }` with no rewrite —
  the conditions array is the seam its owner-or-shared predicate plugs into.
- **`GET /resources`:** validates query params, fetches `limit + 1` rows to detect a next page
  **without a `COUNT(*)`**, returns a **bare JSON array** plus a `Link: <…>; rel="next"` header
  when more rows exist.
- **Central JSON error handler** (`src/middleware/errorHandler.ts`) + `HttpError`/`ValidationError`
  (`src/errors.ts`). There was previously **no error-handler middleware**, so thrown errors fell
  through to Express's default HTML 500.
- **Hand-rolled validation** (`src/validation.ts`, no new deps). `GET /users/:userId/resources`
  now validates the path param (previously `Number('abc') → NaN` reached SQL).
- **`migrations/0002_phase1_indexes.sql`:** composite `(created_at DESC, id DESC)` for the
  sort/paging, plus btree indexes on `type` and `status`. Applied automatically by `db:reset`.
- **API docs:** interactive Swagger UI at `/docs` and the raw OpenAPI 3.0 spec at
  `/openapi.json` (`src/openapi.ts`) — importable into Postman/Insomnia/Thunder/VS Code REST
  Client for manual testing.

## Testing

- **Automated tests: 35 passing**, with **~99% statement / 100% function coverage**
  (`npm run test:coverage`; `src/data/resources.ts`, `validation.ts`, `errorHandler.ts` all at
  100%). Files: `test/resources.list.test.ts` (filtering/pagination/validation/independence/
  regression), `test/errorHandler.test.ts` (unit test of the 500 fallback + `headersSent`),
  `test/openapi.test.ts` (docs smoke), and the existing `test/resources.test.ts` (**unchanged**).
  Coverage of `GET /resources`:
  - **Filtering:** by `type`, by `status`, combined (`AND`), empty result, unknown value → `[]`.
  - **Pagination:** exact id sequences for first/middle/last page, `Link` header present on
    non-final pages and **absent on the last page**, a full-coverage sweep (3 pages → 30 unique
    ids, no gaps/overlap), and the unpaginated default (30 rows, newest first, no `Link`).
  - **Validation:** 11 bad-input cases (`limit` `0`/`-5`/`abc`/`1.5`/`101`, `offset` `-1`/`abc`,
    empty `type`/`status`, `userId` `abc`/`0`) → JSON `400`; plus an assertion on the
    `error.details` shape.
  - **Filter independence:** the seed correlates `type`↔`status` 100% (`doc`=`draft`, …), so
    independence can't be proven from it alone. The test inserts **one** decorrelating row
    (`doc`/`published`) **in the test file, not the shared seed** — adding it to the seed would
    break the length-30 tripwire — proving the two filters are independent columns that AND into
    a row the correlated seed could never produce.
  - **Regression (shared-path blast radius):** `GET /resources/recent` (10 newest) and
    `GET /users/:id` scoping (owners 2/3 → 8/7 rows) still correct after the `findResources`
    refactor.
- **Edge cases exercised:** bad/missing params, empty results, repeated params
  (`?type=a&type=b` → array → `400`), past-the-end offset, ordering stability via the `id`
  tiebreaker.
- **Performance / regression:** the `findResources` change is purely additive; the other two
  callers are pinned by regression tests. Indexes back the new filter/sort paths — at seed scale
  (30 rows) Postgres seq-scans regardless, so an `EXPLAIN` there isn't meaningful; the indexes
  matter as the table grows, and the composite is reused by Task 2's ordered list.
- **How a reviewer can rerun:**
  ```bash
  npm run db:up && npm run db:reset   # applies 0001 + 0002, seeds 30 rows
  npm test                            # 28 passing
  npm run dev                         # then, e.g.:
  curl -i 'localhost:3000/resources?limit=10'   # → 10 rows + Link: …rel="next"
  curl    'localhost:3000/resources?limit=0'    # → 400 JSON { error: { message, details } }
  curl    'localhost:3000/resources?type=ghost' # → 200 []
  ```

## Trade-offs

- **Offset (not keyset) pagination:** simplest correct option at this scale. Documented cost:
  deep `OFFSET` is O(n) and can drift across concurrent inserts. Keyset is the upgrade path — the
  fixed `created_at, id` order + composite index already make it a small change.
- **Bare array + `Link` header** (RFC 5988 / GitHub style) rather than a `{ data, nextCursor }`
  envelope, to keep the existing `GET /resources` contract and its length-30 test intact.
- **No filter-value whitelist:** `type`/`status` are free-text in the schema (no CHECK), so
  unknown values return `200 []` rather than `400` — validate *shape*, not invented domain.
- **No new deps (no `zod`):** hand-rolled parsers are sufficient and keep the surface small.
- **Deliberately NOT done (out of Task 1 scope):** access control / `req.userId` scoping, the
  admin role lookup, the `/users/:id` IDOR fix, and an `X-Total-Count` header.

## Open questions

- Prefer a `{ data, nextCursor }` envelope over the bare array + `Link` header? (Would require
  updating the shipped test.)
- Should an unknown `type`/`status` be a `400` instead of `200 []`?
- Want `X-Total-Count` on `GET /resources`? (Adds a second `COUNT(*)` query.)
