-- 0002_phase1_indexes.sql — support Task 1's ordered pagination.
--
-- GET /resources pages with a fixed ORDER BY created_at DESC, id DESC. This
-- composite backs that ordering for every list query (and the access-controlled
-- list reuses it). Standalone type/status btrees were considered and removed:
-- the EXPLAIN load test showed the planner never picks them under a LIMIT (the
-- sort-index scan + inline filter wins, and both columns are low-cardinality).
-- See the PR write-up.

CREATE INDEX IF NOT EXISTS idx_resources_created_at_id ON resources (created_at DESC, id DESC);
