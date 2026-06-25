-- 0003_access_control_indexes.sql — support the owner-or-shared scoping that
-- Task 2 adds to the shared findResources path.
--
-- The PK on resource_shares (resource_id, user_id) already serves the correlated
-- EXISTS check (given a resource, is it shared with the actor?). This reverse
-- index serves the actor-centric direction — "which resources are shared with
-- this user" — which the planner needs as the tables grow.

CREATE INDEX IF NOT EXISTS idx_resource_shares_user_id
  ON resource_shares (user_id, resource_id);
