-- 0002_phase1_indexes.sql — support Task 1's filtering + ordered pagination.
--
-- GET /resources now filters by type/status and pages with a fixed
-- ORDER BY created_at DESC, id DESC. At seed scale (30 rows) Postgres will still
-- seq-scan, but these matter as the table grows; the composite index also backs
-- the ordered list reused by Phase 2.

CREATE INDEX IF NOT EXISTS idx_resources_created_at_id ON resources (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources (type);
CREATE INDEX IF NOT EXISTS idx_resources_status ON resources (status);
