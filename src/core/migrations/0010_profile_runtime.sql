CREATE TABLE IF NOT EXISTS profile_runtime_state (
  profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  last_fact_json TEXT,
  auth_facts_json TEXT,
  control_json TEXT,
  projection_hash TEXT
);
CREATE TABLE IF NOT EXISTS profile_ops (
  op_id TEXT PRIMARY KEY,
  profile TEXT NOT NULL COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  tab_id TEXT,
  origin TEXT,
  action TEXT,
  state TEXT NOT NULL CHECK (state IN ('in_flight','fenced')),
  ask INTEGER CHECK (ask IN (0,1)),
  subcode TEXT,
  dispatch_outcome TEXT,
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profile_ops_state ON profile_ops(profile,state,recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_profile_ops_client ON profile_ops(client_id,recorded_at DESC);
