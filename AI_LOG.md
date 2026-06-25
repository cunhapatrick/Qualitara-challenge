# AI Usage Log

## Tools used

I used claude chat to review the project in general and claude code to develop — a plan-mode
pass to design Task 1, then implement/run/verify it; a follow-up to analyse coverage and add
OpenAPI/Swagger docs; and finally Task 2 (access control on the shared path).

## Representative prompts

- A detailed plan-mode brief: "Make `GET /resources` production-ready — filtering by
  `type`/`status`, pagination (justify the strategy), input validation with JSON 400s — and
  design `findResources` to stay forward-compatible with a Phase 2 access-control actor. Note
  the traps: no error-handler middleware, `orderBy` is string-interpolated, the path is shared
  by 3 callers, and the shipped test asserts length 30."
- Mid-plan decisions I was asked to make (and chose): **offset vs keyset** pagination,
  **open vs whitelist** validation of `type`/`status` values, and **whether to add an index
  migration**.
- A follow-up: "Before moving forward I want to analyse the test coverage, and add Swagger
  documentation so I can manually test using a REST client tool."
- Task 2: "Add user-scoped visibility to the shared findResources path — owner-or-shared, with
  sensible admin behaviour and the /users/:userId IDOR fixed." I was asked to pick the no-actor
  behaviour (**chose 401**) and the admin scope (**chose sees-everything / bypass**).

## Where I accepted / rejected / corrected AI output

- **Rejected the AI's default:** it recommended **keyset** pagination; I chose **offset** as the
  right scope for this task size, with the deep-offset trade-off documented and keyset noted as
  the upgrade path.
- **Accepted:** the conditions-array refactor of `findResources`, removing the interpolated
  `orderBy` in favour of a fixed `ORDER BY`, and the bare-array + `Link`-header response shape
  (so the untouched length-30 test keeps passing).
- **Corrected:** the branch name (renamed to `feat/resources-access-control`).
- **Chose "open" validation:** unknown `type`/`status` return `200 []` rather than `400`, since
  the columns are free-text in the schema — don't invent domain constraints.
- **Used coverage to drive real tests, not padding:** the first coverage run flagged three
  genuinely untested behaviours (repeated query param → 400, the generic 500 fallback, the
  populated `x-user-id` branch); I added tests for those rather than chasing the percentage.
- **Task 2 — made `actor` a required argument** (not an optional opts field): I wanted the shared
  path secure-by-default, so the type system stops any caller omitting the scope. The Task 1
  conditions-array seam meant this was a one-block change, not a rewrite.
- **Task 2 — IDOR fix returns the intersection, not a 403:** `/users/:userId` shows only the
  caller's visible slice, avoiding leaking whether the owner exists or rows were hidden.

## How I verified AI-generated code

- **SQL:** every value is bound (`$1, $2, …`) — confirmed no request input is interpolated
  (the old `orderBy` hole is gone). Verified filter results by row counts against the
  deterministic seed, and — because the seed correlates `type`↔`status` 100% — proved the two
  filters are **independent** by inserting one decorrelating row in the test and asserting
  `?type=doc&status=published` returns exactly that row (impossible under the pure seed).
- **Tests:** ran the full suite against a real Postgres — **53 passing**. Pagination tests assert
  exact id sequences and the presence/absence of the `Link` header; a sweep confirms full
  coverage with no overlap; regression tests pin all three callers of the shared path. A
  composition suite (pagination & filtering *under* the member scope, plus the own+shared dedup)
  was added — I corrected its wiring (factory import, string ids, seed setup) and verified it green.
- **Access-control verification:** I worked the scoped counts out by hand from the seed (members
  see owned ∪ shared: u2→9, u3→9, u4→8; admin→30) and asserted those exact numbers, plus the
  IDOR fix (Bob→`/users/1` returns only the shared row; Carol→`/users/1` returns `[]`) and that
  auth fires before validation (no header + bad param → 401, not 400).
- **The length-30 tripwire fired as intended:** Task 2 changes the anonymous contract, so the
  shipped test went red; I consciously updated it to send an admin header (admin still sees 30)
  rather than weaken it.
- **Coverage:** `npm run test:coverage` (v8) reports ~99.5% statements / 100% functions, with the
  data layer (incl. the new scoping + role lookup), validation, and error handler at 100%. I read
  the report to find untested branches and closed the meaningful ones rather than chase the number.
- **Manual:** `curl` against `npm run dev` confirmed the `Link: …; rel="next"` header, the JSON
  `400`/`401` envelopes, unknown filter → `200 []`, the scoped counts (admin 30 / Bob 9 / Dave 8),
  the IDOR fix, that an unknown `x-user-id` → 401, and that `/openapi.json` + `/docs` stay public.
- **EXPLAIN load test (the strongest check on the AI's SQL):** I wrote `scripts/explain-analysis.sql`
  to build ~200k resources / ~50k shares in a rolled-back transaction and `EXPLAIN (ANALYZE, BUFFERS)`
  the real query shapes (`explain-output.txt`). It confirmed no full table scans and sub-2 ms plans —
  and **corrected an assumption**: I expected the OR-EXISTS scope to need a correlated PK lookup and
  the 0003 index to matter only under a UNION rewrite, but the planner hashes the EXISTS and uses the
  0003 `(user_id, …)` index in the shipped query. It also surfaced that the standalone type/status
  btrees aren't chosen under a LIMIT, and the latent worst case of the streaming OR-EXISTS form — both
  written up honestly in the PR rather than papered over.
- **Index pruning verified by re-running EXPLAIN, not by assertion.** A code review flagged the
  `type`/`status` btrees (0002) as dead weight. Rather than just deleting them, I confirmed against
  the ~200k-row harness that the planner never selected them under a `LIMIT`, dropped both,
  considered and rejected a `(type, status, created_at)` composite as over-indexing for a
  sub-millisecond query, then re-ran the harness to confirm the filtered query's plan was unchanged
  after removal. Removing dead indexes and *re-measuring* that the removal was free is the
  verification, not the deletion itself.
