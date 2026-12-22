-- 0003_recovery_and_workflows.sql
-- Crash-recovery journal, companion presets, blocked-origin telemetry, and remembered workflows.

CREATE TABLE IF NOT EXISTS recovery (
  profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
  paused INTEGER NOT NULL DEFAULT 0,
  pending TEXT,
  owner TEXT,
  origin TEXT,
  action TEXT,
  target TEXT,
  recorded_at TEXT,
  paused_at TEXT
);

CREATE TABLE IF NOT EXISTS companion_presets (
  policy TEXT REFERENCES origin_policies(id) ON DELETE CASCADE,
  version TEXT,
  preset TEXT,
  PRIMARY KEY (policy, preset)
);

CREATE TABLE IF NOT EXISTS blocked_origins (
  client TEXT REFERENCES clients(id) ON DELETE CASCADE,
  profile TEXT REFERENCES profiles(id) ON DELETE CASCADE,
  origin TEXT,
  seen TEXT,
  summary TEXT,
  PRIMARY KEY (client, profile, origin)
);

CREATE TABLE IF NOT EXISTS workflows (
  policy TEXT,
  version TEXT,
  origin TEXT,
  target TEXT,
  PRIMARY KEY (policy, origin, target)
);
