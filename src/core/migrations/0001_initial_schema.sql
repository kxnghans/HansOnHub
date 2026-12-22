-- 0001_initial_schema.sql
-- Core SQLite DDL for HansOnHub local control metadata.
-- Browser session cookies, vault credentials, and page payloads are intentionally excluded.

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  user_data_dir TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  auto_launch INTEGER NOT NULL DEFAULT 0 CHECK (auto_launch IN (0, 1)),
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK (is_protected IN (0, 1)),
  browse_mode TEXT NOT NULL DEFAULT 'locked' CHECK (browse_mode IN ('locked', 'open_browsing')),
  staging_enabled INTEGER NOT NULL DEFAULT 0 CHECK (staging_enabled IN (0, 1)),
  unmanaged INTEGER NOT NULL DEFAULT 0 CHECK (unmanaged IN (0, 1)),
  cdp_url TEXT,
  profile_directory TEXT,
  browser_kind TEXT,
  browser_path TEXT
);

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  scope_mode TEXT NOT NULL DEFAULT 'none' CHECK (scope_mode IN ('none', 'some', 'all_non_protected'))
);

CREATE INDEX IF NOT EXISTS idx_clients_token_prefix
  ON clients (token_prefix);

CREATE INDEX IF NOT EXISTS idx_clients_revoked_at
  ON clients (revoked_at);

CREATE TABLE IF NOT EXISTS origin_policies (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  read_allowed INTEGER NOT NULL CHECK (read_allowed IN (0, 1)),
  interact_mode TEXT NOT NULL CHECK (interact_mode IN ('deny', 'approve', 'allow')),
  granted_by TEXT NOT NULL DEFAULT 'operator' CHECK (granted_by IN ('operator', 'agent')),
  action_rules_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  UNIQUE (client_id, profile_id, origin)
);

CREATE INDEX IF NOT EXISTS idx_origin_policies_lookup
  ON origin_policies (client_id, profile_id, origin);

CREATE INDEX IF NOT EXISTS idx_origin_policies_profile
  ON origin_policies (profile_id);

CREATE TABLE IF NOT EXISTS write_approvals (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN ('click', 'fill', 'select', 'press', 'submit', 'wait', 'dialog', 'upload_file', 'capture_download')),
  target_summary TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_write_approvals_status_expiry
  ON write_approvals (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_write_approvals_client_status
  ON write_approvals (client_id, status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  client_id TEXT,
  profile_id TEXT,
  action TEXT NOT NULL,
  origin TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'pending_approval', 'error')),
  reason_code TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ts
  ON audit_logs (ts DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_client_ts
  ON audit_logs (client_id, ts DESC);

CREATE TABLE IF NOT EXISTS node_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  telemetry_enabled INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_enabled IN (0, 1)),
  keep_awake INTEGER NOT NULL DEFAULT 0 CHECK (keep_awake IN (0, 1)),
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  remote_paused INTEGER NOT NULL DEFAULT 0 CHECK (remote_paused IN (0, 1)),
  agent_auto_approve INTEGER NOT NULL DEFAULT 0 CHECK (agent_auto_approve IN (0, 1)),
  agent_auto_approve_expires_at TEXT,
  headless_mode INTEGER NOT NULL DEFAULT 1 CHECK (headless_mode IN (0, 1)),
  default_action_rules_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
