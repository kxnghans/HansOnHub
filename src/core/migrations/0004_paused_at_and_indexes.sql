-- 0004_paused_at_and_indexes.sql
-- Secondary lookup indexes for policy cascade evaluation, blocked-origin pruning, and pending queues.
-- Legacy recovery.paused_at and proposal quarantine columns are reconciled prior to this migration.

CREATE INDEX IF NOT EXISTS idx_policy_cascade_profile_origin
  ON policy_cascade_rules (profile_id, origin, revoked_at);

CREATE INDEX IF NOT EXISTS idx_blocked_origins_seen
  ON blocked_origins (seen);

CREATE INDEX IF NOT EXISTS idx_write_approvals_origin_lookup
  ON write_approvals (client_id, profile_id, origin, status);

CREATE INDEX IF NOT EXISTS idx_policy_change_pending_client
  ON policy_change_requests (client_id, status);

CREATE INDEX IF NOT EXISTS idx_setting_change_pending_client
  ON setting_change_requests (client_id, status);
