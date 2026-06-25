-- ============================================================================
-- explain-analysis.sql  ·  Index/scan justification harness
-- ----------------------------------------------------------------------------
-- Why this exists: at the 30-row seed scale Postgres seq-scans everything, so
-- EXPLAIN there proves nothing. This generates a realistic dataset (~200k
-- resources, ~50k shares) INSIDE a transaction, ANALYZEs so the planner has
-- real statistics, runs EXPLAIN (ANALYZE, BUFFERS) on the three query shapes
-- the app actually issues, and ROLLBACKs at the end so the seed is untouched.
--
-- It answers the three questions the take-home asks:
--   1. Does the member-scoped list risk a full table scan?  (Query B)
--   2. Is the `resource_shares` index (0003) actually used, and by which form?
--   3. Are the filtered list and the /users/:id slice index-served?  (A, C)
--
-- Prereq: `npm run db:up && npm run db:reset` (applies migrations 0001-0003,
-- seeds 30 rows). Then run this file (see the README/PR for the exact command).
-- ============================================================================

\pset pager off
\timing on

\echo '\n######## INDEX INVENTORY (migrations 0001-0003) ########'
\d resources
\d resource_shares

BEGIN;

\echo '\n######## GENERATING LOAD DATA (rolled back at the end) ########'

-- Synthetic users (ids 1000..11000) so resources.owner_id FK holds.
INSERT INTO users (id, name, role)
SELECT g, 'load user ' || g, 'member'
FROM generate_series(1000, 11000) g;

-- ~200k resources with DECORRELATED type/status (independent random draws),
-- owners spread across the 10k synthetic users, created_at spread over a year.
INSERT INTO resources (id, owner_id, type, status, title, created_at, updated_at)
SELECT
  g,
  1000 + floor(random() * 10001)::int,                              -- owner 1000..11000
  (ARRAY['doc','sheet','slide'])[1 + floor(random() * 3)::int],
  (ARRAY['draft','published','archived'])[1 + floor(random() * 3)::int],
  'load ' || g,
  now() - (floor(random() * 365) || ' days')::interval,
  now()
FROM generate_series(1000, 200999) g;

-- Probe user (1000) owns a known block (500 rows) -> clearly populated owner branch.
INSERT INTO resources (id, owner_id, type, status, title, created_at, updated_at)
SELECT
  g, 1000,
  (ARRAY['doc','sheet','slide'])[1 + floor(random() * 3)::int],
  (ARRAY['draft','published','archived'])[1 + floor(random() * 3)::int],
  'probe-owned ' || g,
  now() - (floor(random() * 365) || ' days')::interval,
  now()
FROM generate_series(201000, 201499) g;

-- ~50k random shares (deduped by the PK via ON CONFLICT) so the table is
-- realistically sized and its index actually matters.
INSERT INTO resource_shares (resource_id, user_id)
SELECT 1000 + floor(random() * 200000)::int,
       1000 + floor(random() * 10001)::int
FROM generate_series(1, 50000)
ON CONFLICT DO NOTHING;

-- Guarantee the probe user (1000) has a meaningful shared set (~300 rows).
INSERT INTO resource_shares (resource_id, user_id)
SELECT 1000 + floor(random() * 200000)::int, 1000
FROM generate_series(1, 300)
ON CONFLICT DO NOTHING;

-- CRITICAL: without ANALYZE the planner still thinks these tables hold 30 rows
-- and every plan/estimate below would be meaningless.
\echo '\n######## ANALYZE (refresh planner statistics) ########'
ANALYZE users;
ANALYZE resources;
ANALYZE resource_shares;

-- ============================================================================
-- QUERY A — Task 1: filtered + paginated list (admin / no scope predicate).
-- Question: is the (type AND status) filter + ORDER BY created_at DESC LIMIT
-- index-served, or a seq-scan + sort? Watch which index 0002 added is chosen
-- (the separate type/status btrees vs. the (created_at, id) sort index).
-- ============================================================================
\echo '\n======== QUERY A · Task 1 filtered list (type=doc AND status=published) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM resources
WHERE type = 'doc' AND status = 'published'
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;

-- ============================================================================
-- QUERY B — Task 2: member-scoped list. THE one at risk of a full table scan.
-- B1 is the form the code ships (owner_id = $1 OR EXISTS(...)). B2 is the UNION
-- rewrite. Compare the plans, the actual time, and Buffers (shared hit/read).
-- ============================================================================
\echo '\n======== QUERY B1 · member scope, OR-EXISTS form (as implemented) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM resources
WHERE (
        owner_id = 1000
        OR EXISTS (SELECT 1 FROM resource_shares rs
                   WHERE rs.resource_id = resources.id AND rs.user_id = 1000)
      )
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;

\echo '\n======== QUERY B2 · member scope, UNION rewrite (each branch index-friendly) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM (
  SELECT id, owner_id, type, status, title, created_at, updated_at
  FROM resources
  WHERE owner_id = 1000
  UNION                                   -- UNION (not ALL) dedups the own∩shared row for free
  SELECT r.id, r.owner_id, r.type, r.status, r.title, r.created_at, r.updated_at
  FROM resources r
  JOIN resource_shares rs ON rs.resource_id = r.id
  WHERE rs.user_id = 1000
) AS visible
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;

-- Is the OR-EXISTS form even ABLE to use the indexes, or is seq-scan inherent?
-- If forcing seqscan off makes it slower/worse, the OR form simply can't be
-- index-served for this predicate -> that's the argument for the UNION rewrite.
\echo '\n======== QUERY B3 · OR-EXISTS form with enable_seqscan = off (usability probe) ========'
SET LOCAL enable_seqscan = off;
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM resources
WHERE (
        owner_id = 1000
        OR EXISTS (SELECT 1 FROM resource_shares rs
                   WHERE rs.resource_id = resources.id AND rs.user_id = 1000)
      )
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;
RESET enable_seqscan;

-- ============================================================================
-- Which index serves the share lookup? Key finding for justifying 0003:
--   * In B1 the EXISTS is correlated by resource_id  -> the PK (resource_id,
--     user_id) is the natural index; 0003 (user_id, resource_id) is NOT needed.
--   * In B2 the JOIN filters resource_shares by user_id alone -> THAT is where
--     0003 earns its place. So 0003 is justified ONLY if you adopt the UNION.
-- The next two EXPLAINs isolate each share-access direction to prove it.
-- ============================================================================
\echo '\n======== SHARE LOOKUP · correlated EXISTS (expect resource_shares PK) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT 1 FROM resource_shares rs WHERE rs.resource_id = 150000 AND rs.user_id = 1000;

\echo '\n======== SHARE LOOKUP · actor-centric by user_id (expect 0003 index) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT rs.resource_id FROM resource_shares rs WHERE rs.user_id = 1000;

-- ============================================================================
-- QUERY C — Task 2: GET /users/:id slice (the IDOR fix).
-- C1 = member viewing ANOTHER owner (intersection: owner_id=target AND visible).
-- C2 = admin (scope bypassed -> just owner_id=target). Both should be cheap via
-- idx_resources_owner_id; this confirms the slice never seq-scans.
-- ============================================================================
\echo '\n======== QUERY C1 · /users/2000 as member 1000 (intersection) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM resources
WHERE owner_id = 2000
  AND (
        owner_id = 1000
        OR EXISTS (SELECT 1 FROM resource_shares rs
                   WHERE rs.resource_id = resources.id AND rs.user_id = 1000)
      )
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;

\echo '\n======== QUERY C2 · /users/2000 as admin (scope bypassed) ========'
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, owner_id, type, status, title, created_at, updated_at
FROM resources
WHERE owner_id = 2000
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 0;

ROLLBACK;

\echo '\n######## ROLLED BACK — seed (30 rows / 5 shares) is untouched ########'
SELECT (SELECT count(*) FROM resources)       AS resources_now,
       (SELECT count(*) FROM resource_shares) AS shares_now;