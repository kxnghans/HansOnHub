-- Composite keyset index for O(log N) cursor pagination over audit_logs (ts DESC, id DESC).
CREATE INDEX IF NOT EXISTS idx_audit_logs_ts_id
  ON audit_logs (ts DESC, id DESC);
