-- Persist durable agent-owned browser tab bindings (CDP targetId -> profile/client/tabId)
-- so daemon crashes or ungraceful restarts re-adopt active agent tabs instead of orphaning
-- them as uncloseable operator tabs (Principle #7).

CREATE TABLE IF NOT EXISTS agent_tabs (
  tab_id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(profile_id, target_id)
);

CREATE INDEX IF NOT EXISTS idx_agent_tabs_profile_client
  ON agent_tabs (profile_id, client_id);
