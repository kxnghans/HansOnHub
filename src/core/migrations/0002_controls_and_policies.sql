-- 0002_controls_and_policies.sql
-- Opt-out controls snapshot, 5-level deny-wins policy cascade rules, and out-of-band proposals.

CREATE TABLE IF NOT EXISTS controls (
  id INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS policy_cascade_rules (
  id TEXT PRIMARY KEY,
  scope_level TEXT NOT NULL CHECK (scope_level IN ('global_org', 'node', 'profile', 'origin', 'action')),
  node_id TEXT,
  profile_id TEXT,
  origin TEXT,
  action_category TEXT,
  tier TEXT NOT NULL CHECK (tier IN ('auto', 'ask', 'block')),
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  note TEXT,
  updated_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_policy_cascade_active
  ON policy_cascade_rules (scope_level, revoked_at);

CREATE TABLE IF NOT EXISTS policy_change_requests (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  client_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  action_category TEXT,
  requested_tier TEXT NOT NULL CHECK (requested_tier IN ('auto', 'ask', 'block')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  cloud_quarantined_at TEXT,
  cloud_quarantine_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_policy_change_status
  ON policy_change_requests (status, expires_at);

CREATE TABLE IF NOT EXISTS setting_change_requests (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  setting TEXT NOT NULL CHECK (setting IN ('autoLaunch', 'stagingEnabled', 'keepAwake', 'telemetry_enabled')),
  profile_id TEXT,
  requested_value INTEGER NOT NULL CHECK (requested_value IN (0, 1)),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  cloud_quarantined_at TEXT,
  cloud_quarantine_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_setting_change_status
  ON setting_change_requests (status, expires_at);
