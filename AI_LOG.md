# AI Usage Log

## Tools used

I used claude chat to review the project in general and claude code to develop — first in a
plan-mode pass to design Task 1, then to implement, run, and verify it, and finally to analyse
test coverage and add OpenAPI/Swagger docs.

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

## How I verified AI-generated code

- **SQL:** every value is bound (`$1, $2, …`) — confirmed no request input is interpolated
  (the old `orderBy` hole is gone). Verified filter results by row counts against the
  deterministic seed, and — because the seed correlates `type`↔`status` 100% — proved the two
  filters are **independent** by inserting one decorrelating row in the test and asserting
  `?type=doc&status=published` returns exactly that row (impossible under the pure seed).
- **Tests:** ran the full suite against a real Postgres — **35 passing** (incl. the shipped
  length-30 tripwire, **unmodified**). Pagination tests assert exact id sequences and the
  presence/absence of the `Link` header, and a sweep confirms full coverage with no overlap.
  Regression tests pin the other two callers of the shared path.
- **Coverage:** `npm run test:coverage` (v8) reports ~99% statements / 100% functions, with the
  data layer, validation, and error handler at 100%. I read the report to find untested branches
  and closed the meaningful ones (see above) rather than treating the number as the goal.
- **Manual:** `curl` against `npm run dev` confirmed the `Link: …; rel="next"` header, the JSON
  `400` envelope with `details`, unknown-value → `200 []`, and that `/openapi.json` (3.0.3, all
  three paths) and the `/docs` Swagger UI both serve correctly.
