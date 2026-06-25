# PR Write-up

## Summary

Two pieces brought to production quality on the shared `findResources()` path, without
regressing its three callers:

- **Task 1 — `GET /resources`:** filtering by `type`/`status`, offset pagination, and input
  validation with clear JSON errors.
- **Task 2 — access control:** the shared path now scopes results to **owner-or-shared** for
  members, with an **admin bypass**, and the `/users/:userId` **IDOR is closed**.

Plus interactive **Swagger docs** for manual testing and a coverage setup.

## Changes

### Task 1 — list endpoint

- **`findResources()` (shared path):** added `type`/`status` filters and `offset`; replaced the
  fragile `WHERE`/`AND` string concatenation with a **conditions array**; **removed the
  string-interpolated `orderBy`** (an injection vector) in favour of a fixed, deterministic
  `ORDER BY created_at DESC, id DESC` (`id` is the unique tiebreaker). The conditions array is
  the seam Task 2's access predicate plugs into.
- **`GET /resources`:** validates query params, fetches `limit + 1` rows to detect a next page
  **without a `COUNT(*)`**, returns a **bare JSON array** plus a `Link: <…>; rel="next"` header
  when more rows exist.
- **Central JSON error handler** (`src/middleware/errorHandler.ts`) + `HttpError`/`ValidationError`
  (`src/errors.ts`). There was previously **no error-handler middleware**, so thrown errors fell
  through to Express's default HTML 500.
- **Hand-rolled validation** (`src/validation.ts`, no new deps). `GET /users/:userId/resources`
  now validates the path param (previously `Number('abc') → NaN` reached SQL).
- **`migrations/0002_phase1_indexes.sql`:** composite `(created_at DESC, id DESC)` for the
  sort/paging path. (Earlier single-column `type`/`status` btrees were removed — see Performance —
  because the EXPLAIN load test showed the planner never selects them under a `LIMIT`.)

### Task 2 — access control

- **`findResources(actor, opts)`:** `actor { id, role }` is now a **required first argument** —
  the shared path is secure by default, no caller can skip scoping. Non-admins get
  `owner_id = $actor OR EXISTS (… resource_shares …)`; **admins bypass** the scope. Adding this
  was a one-block change to the conditions array (the Task 1 seam paid off).
- **Actor resolution** (`src/middleware/auth.ts` + `src/data/users.ts`): the stub still reads
  `x-user-id`; a new `attachActor` middleware looks up the **role** (the stub only has the id)
  and attaches `req.actor`. `requireActor` returns it or throws **`401`** (auth checked before
  validation). Missing / non-numeric / unknown id → `401`.
- **IDOR fix** on `GET /users/:userId/resources`: `:userId` is now a **filter, not a grant** —
  callers see only the slice of that owner's resources they're allowed to (admins: all).
- **`migrations/0003_access_control_indexes.sql`:** `resource_shares(user_id, resource_id)` to
  serve the actor-centric share lookup (the PK already covers the per-resource `EXISTS`).

### Docs & tooling

- **API docs:** Swagger UI at `/docs` (public) and the raw OpenAPI 3.0 spec at `/openapi.json`
  (`src/openapi.ts`) — importable into Postman/Insomnia/Thunder/VS Code REST Client. The spec
  documents the `x-user-id` header, scoping, `400`/`401` responses, and pagination.
- **Coverage:** `npm run test:coverage` (v8), reported on `src/**`.

## Testing

- **Automated tests: 53 passing**, with **~99.5% statement / 100% function coverage**
  (`npm run test:coverage`; `resources.ts`, `users.ts`, `validation.ts`, `errorHandler.ts` all at
  100%). Files: `test/resources.list.test.ts` (filtering/pagination/validation/independence/
  regression, run as admin), `test/resources.access.test.ts` (**access control**),
  `test/resources-composition.test.ts` (**Task 1 × Task 2 composition** — pagination & filtering
  *under* the member scope, plus the own+shared dedup), `test/errorHandler.test.ts` (unit test of
  the 500 fallback + `headersSent`), `test/openapi.test.ts` (docs smoke), and the seed
  `test/resources.test.ts` (now sends an admin header — see below).
- **Access control (Task 2) — golden numbers from the seed** (owners own 8/8/7/7; shares
  r1→u2, r2→u3, r5→u4, r10→u2, r14→u3):
  - **Member scoping:** Bob (u2) sees **9** (8 owned + r1 shared), Carol (u3) **9**, Dave (u4)
    **8**; a shared row is visible to its recipient and invisible to others.
  - **Admin bypass:** Alice (u1) sees all **30**.
  - **IDOR fix:** Bob → `/users/1/resources` returns only **r1** (the row Alice shares with him),
    Carol → `/users/1` returns **[]**, admin → `/users/2` returns all 8 of Bob's.
  - **Auth:** missing / unknown (`999`) / non-numeric (`abc`) `x-user-id` → **401**; and auth is
    asserted to fire **before** validation (`?limit=0` with no header → 401, with admin → 400).
- **The shipped `resources.test.ts` tripwire:** it asserted an anonymous `GET /resources` returns
  30. Task 2 changes that contract (anonymous → 401), so the test now sends an **admin** header
  and still asserts 30 (admin sees all) — the tripwire kept doing its job by forcing a conscious
  update.
- Coverage of `GET /resources` (Task 1):
  - **Filtering:** by `type`, by `status`, combined (`AND`), empty result, unknown value → `[]`.
  - **Pagination:** exact id sequences for first/middle/last page, `Link` header present on
    non-final pages and **absent on the last page**, a full-coverage sweep (3 pages → 30 unique
    ids, no gaps/overlap), and the unpaginated default (30 rows, newest first, no `Link`).
  - **Validation:** 12 bad-input cases (`limit` `0`/`-5`/`abc`/`1.5`/`101`, `offset` `-1`/`abc`,
    empty `type`/`status`, a repeated `type`, `userId` `abc`/`0`) → JSON `400`; plus an assertion on
    the `error.details` shape.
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
- **Performance (EXPLAIN load test):** seed scale (30 rows) seq-scans regardless, so I added a
  harness (`scripts/explain-analysis.sql`, output in `explain-output.txt`) that builds **~200k
  resources / ~50k shares in a rolled-back transaction**, `ANALYZE`s, and runs
  `EXPLAIN (ANALYZE, BUFFERS)` on the shapes the app issues. Findings:
  - **No full table scans on any app query; all sub-2 ms.**
  - **Task 1 filtered list** → `idx_resources_created_at_id` + filter, early LIMIT termination (~0.13 ms).
  - **Member-scoped list (the shipped `owner_id = $1 OR EXISTS(...)`)** → the planner **hashes the
    EXISTS into a single `idx_resource_shares_user_id` lookup** and streams `resources` newest-first
    via the sort index, stopping at the LIMIT (~1.9 ms). So **0003 is used by the shipped query** —
    correcting the harness's own initial hypothesis that it would only matter under a UNION rewrite.
  - **`/users/:id` slice** → `idx_resources_owner_id` narrows first, the per-row share check is an
    index-only scan (~0.05 ms).
  - **Index pruning, measured.** The EXPLAIN load test (~200k rows) showed the standalone
    `type`/`status` btrees are never chosen: every filtered query carries `ORDER BY created_at
    DESC … LIMIT`, so the planner scans `idx_resources_created_at_id` in order and applies
    `type`/`status` as an inline `Filter`, terminating early at the LIMIT (~0.13 ms; `Rows Removed
    by Filter` ≈ 159). Both columns are also low-cardinality (3 distinct values), which btree
    rarely indexes usefully. I dropped both. **I deliberately did not replace them with a
    `(type, status, created_at DESC, id DESC)` composite:** at ~0.13 ms via the sort index alone, a
    composite would be over-indexing for the current access pattern (it only pays off at higher
    selectivity + volume). After dropping, I re-ran the harness and confirmed Query A's plan is
    unchanged — the removal cost nothing.
  - **Caveat (OR-EXISTS worst case):** the streaming scope form has a latent worst case — a user
    with very few/no visible rows near the recent end makes the sort-index scan walk far. A measured
    **UNION rewrite** (in the harness, ~1.0 ms) bounds that; I kept the OR-EXISTS form for simplicity
    (one query, fits the conditions-array seam) since the typical case is fast — flagged as a follow-up.
- **Regression:** the `findResources` changes keep its three callers green (regression + access
  tests pin them).
- **How a reviewer can rerun:**
  ```bash
  npm run db:up && npm run db:reset   # applies 0001–0003, seeds 30 rows + 5 shares
  npm test                            # 53 passing
  npm run dev                         # then, e.g.:
  curl -H 'x-user-id: 1' 'localhost:3000/resources'           # admin → 30
  curl -H 'x-user-id: 2' 'localhost:3000/resources'           # Bob → 9 (owned + shared)
  curl                  'localhost:3000/resources'            # → 401 (no actor)
  curl -H 'x-user-id: 2' 'localhost:3000/users/1/resources'   # IDOR closed → only the shared row
  curl -i -H 'x-user-id: 1' 'localhost:3000/resources?limit=10' # 10 rows + Link: …rel="next"

  # Performance: EXPLAIN at ~200k rows (builds + rolls back load data; seed untouched)
  psql "$DATABASE_URL" -f scripts/explain-analysis.sql   # see explain-output.txt for a saved run
  ```

## Trade-offs

- **Offset (not keyset) pagination:** simplest correct option at this scale. Documented cost:
  deep `OFFSET` is O(n) and can drift across concurrent inserts. Keyset is the upgrade path — the
  fixed `created_at, id` order + composite index already make it a small change.
- **Bare array + `Link` header** (RFC 5988 / GitHub style) rather than a `{ data, nextCursor }`
  envelope, to keep the existing `GET /resources` contract and its length-30 test intact.
- **No filter-value whitelist:** `type`/`status` are free-text in the schema (no CHECK), so
  unknown values return `200 []` rather than `400` — validate *shape*, not invented domain.
- **No new deps for validation (no `zod`):** hand-rolled parsers are sufficient and keep the
  surface small. (`swagger-ui-express` was added only for the docs.)
- **`actor` is a required argument**, not an optional field: secure-by-default — the type system
  prevents calling the shared path without declaring who's asking. The one "unrestricted" path is
  an admin actor.
- **Admins see everything; no-actor → `401`** (chosen with the team). Auth is checked before
  validation so unauthenticated callers get a uniform `401` and no validation detail leaks.
- **IDOR fix returns the intersection, not `403`:** `/users/:userId` reveals neither whether the
  user exists nor whether rows were hidden — you simply see your visible slice (often `[]`).
- **Role looked up per request** (one indexed PK read) rather than carried in the stub token —
  keeps the stub honest and the role authoritative from the DB.
- **Deliberately NOT done:** real authentication (still a header stub), pagination on the
  `/users/:id` and `/recent` callers, and an `X-Total-Count` header.

## Open questions

- Prefer a `{ data, nextCursor }` envelope over the bare array + `Link` header? (Would require
  updating the shipped test.)
- Should an unknown `type`/`status` be a `400` instead of `200 []`?
- Should `/users/:userId` for a non-existent or fully-hidden owner be `404`/`403` instead of
  `200 []`? (Current choice avoids leaking existence.)
- Want `X-Total-Count` on `GET /resources`? (Adds a second `COUNT(*)` query.)
