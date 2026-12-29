import type { Database } from "bun:sqlite";

interface TableColumnInfo {
  name: string;
}

/**
 * Idempotently add a column when upgrading a pre-migration SQLite database table.
 * Only invoked by legacy upgrade hooks inside the migration runner's transaction.
 */
function ensureLegacyColumn(
  db: Database,
  tableName: string,
  columnName: string,
  columnDefinition: string
): void {
  const columns = db.query<TableColumnInfo, []>(`PRAGMA table_info(${tableName});`).all();
  if (columns.length === 0 || columns.some((col) => col.name === columnName)) {
    return;
  }
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition};`);
}

/**
 * Rebuild pre-v2 `write_approvals` tables whose CHECK constraint omitted `wait`, `dialog`,
 * `upload_file`, and `capture_download` action types while preserving all existing rows.
 */
function upgradeLegacyWriteApprovalsCheck(db: Database): void {
  const meta = db
    .query<{ sql: string | null }, []>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'write_approvals'`
    )
    .get();

  if (!meta?.sql || (meta.sql.includes("'upload_file'") && meta.sql.includes("'cleanup_staged_file'"))) {
    return;
  }

  db.exec(`CREATE TABLE write_approvals_v2 (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('click', 'fill', 'select', 'press', 'submit', 'wait', 'dialog', 'upload_file', 'capture_download', 'cleanup_staged_file')),
    target_summary TEXT NOT NULL,
    target_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    decided_at TEXT,
    consumed_at TEXT
  );`);

  db.exec(`INSERT INTO write_approvals_v2
    (id, client_id, profile_id, origin, action_type, target_summary, target_hash,
     status, created_at, expires_at, decided_at, consumed_at)
    SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
           status, created_at, expires_at, decided_at, consumed_at
    FROM write_approvals;`);

  db.exec("DROP TABLE write_approvals;");
  db.exec("ALTER TABLE write_approvals_v2 RENAME TO write_approvals;");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_write_approvals_status_expiry ON write_approvals (status, expires_at);"
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_write_approvals_client_status ON write_approvals (client_id, status);"
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_write_approvals_origin_lookup ON write_approvals (client_id, profile_id, origin, status);"
  );
}

/** Ensure `write_approvals.action_type` CHECK constraint includes `cleanup_staged_file`. */
export function ensureWriteApprovalsCleanupCheck(db: Database): void {
  upgradeLegacyWriteApprovalsCheck(db);
}

/**
 * Rebuild pre-migration `setting_change_requests` tables whose CHECK constraint omitted
 * `stagingEnabled` and `keepAwake` while preserving all existing rows.
 */
function upgradeLegacySettingChangeRequestsCheck(db: Database): void {
  const meta = db
    .query<{ sql: string | null }, []>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'setting_change_requests'`
    )
    .get();

  if (!meta?.sql || (meta.sql.includes("'stagingEnabled'") && meta.sql.includes("'keepAwake'"))) {
    return;
  }

  db.exec(`CREATE TABLE setting_change_requests_v2 (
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
  );`);

  const existingColumns = new Set(
    db.query<TableColumnInfo, []>("PRAGMA table_info(setting_change_requests);").all().map((c) => c.name)
  );
  const hasQuarantineAt = existingColumns.has("cloud_quarantined_at");
  const hasQuarantineReason = existingColumns.has("cloud_quarantine_reason");

  db.exec(`INSERT INTO setting_change_requests_v2
    (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at,
     cloud_quarantined_at, cloud_quarantine_reason)
    SELECT id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at,
           ${hasQuarantineAt ? "cloud_quarantined_at" : "NULL"},
           ${hasQuarantineReason ? "cloud_quarantine_reason" : "NULL"}
    FROM setting_change_requests;`);

  db.exec("DROP TABLE setting_change_requests;");
  db.exec("ALTER TABLE setting_change_requests_v2 RENAME TO setting_change_requests;");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_setting_change_status ON setting_change_requests (status, expires_at);"
  );
}

/**
 * Reconcile pre-migration v1/v2/v3 core tables (`profiles`, `clients`, `origin_policies`,
 * `write_approvals`, `node_settings`) after running `0001_initial_schema.sql`.
 */
export function reconcileLegacyCoreTables(db: Database): void {
  ensureLegacyColumn(db, "profiles", "auto_launch", "INTEGER NOT NULL DEFAULT 0 CHECK (auto_launch IN (0, 1))");
  ensureLegacyColumn(db, "profiles", "is_protected", "INTEGER NOT NULL DEFAULT 0 CHECK (is_protected IN (0, 1))");
  ensureLegacyColumn(
    db,
    "profiles",
    "browse_mode",
    "TEXT NOT NULL DEFAULT 'locked' CHECK (browse_mode IN ('locked', 'open_browsing'))"
  );
  ensureLegacyColumn(
    db,
    "profiles",
    "staging_enabled",
    "INTEGER NOT NULL DEFAULT 0 CHECK (staging_enabled IN (0, 1))"
  );
  ensureLegacyColumn(db, "profiles", "unmanaged", "INTEGER NOT NULL DEFAULT 0 CHECK (unmanaged IN (0, 1))");
  ensureLegacyColumn(db, "profiles", "cdp_url", "TEXT");
  ensureLegacyColumn(db, "profiles", "profile_directory", "TEXT");
  ensureLegacyColumn(db, "profiles", "browser_kind", "TEXT");
  ensureLegacyColumn(db, "profiles", "browser_path", "TEXT");

  ensureLegacyColumn(
    db,
    "clients",
    "scope_mode",
    "TEXT NOT NULL DEFAULT 'none' CHECK (scope_mode IN ('none', 'some', 'all_non_protected'))"
  );

  ensureLegacyColumn(db, "origin_policies", "action_rules_json", "TEXT NOT NULL DEFAULT '{}'");
  ensureLegacyColumn(
    db,
    "origin_policies",
    "granted_by",
    "TEXT NOT NULL DEFAULT 'operator' CHECK (granted_by IN ('operator', 'agent'))"
  );

  ensureLegacyColumn(db, "node_settings", "keep_awake", "INTEGER NOT NULL DEFAULT 0 CHECK (keep_awake IN (0, 1))");
  ensureLegacyColumn(db, "node_settings", "paused", "INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1))");
  ensureLegacyColumn(db, "node_settings", "remote_paused", "INTEGER NOT NULL DEFAULT 0 CHECK (remote_paused IN (0, 1))");
  ensureLegacyColumn(
    db,
    "node_settings",
    "agent_auto_approve",
    "INTEGER NOT NULL DEFAULT 0 CHECK (agent_auto_approve IN (0, 1))"
  );
  ensureLegacyColumn(db, "node_settings", "agent_auto_approve_expires_at", "TEXT");
  ensureLegacyColumn(
    db,
    "node_settings",
    "headless_mode",
    "INTEGER NOT NULL DEFAULT 1 CHECK (headless_mode IN (0, 1))"
  );
  ensureLegacyColumn(db, "node_settings", "default_action_rules_json", "TEXT NOT NULL DEFAULT '{}'");

  upgradeLegacyWriteApprovalsCheck(db);

  // Telemetry and pause state default to off (0) on every fresh local node.
  db.query(
    `INSERT OR IGNORE INTO node_settings
      (id, telemetry_enabled, keep_awake, paused, remote_paused, agent_auto_approve, headless_mode, default_action_rules_json, updated_at)
     VALUES (1, 0, 0, 0, 0, 0, 1, '{}', ?)`
  ).run(new Date().toISOString());
}

/**
 * Reconcile pre-migration proposal tables (`policy_change_requests`, `setting_change_requests`)
 * after running `0002_controls_and_policies.sql`.
 */
export function reconcileLegacyPolicyTables(db: Database): void {
  upgradeLegacySettingChangeRequestsCheck(db);
  for (const table of ["policy_change_requests", "setting_change_requests"]) {
    ensureLegacyColumn(db, table, "cloud_quarantined_at", "TEXT");
    ensureLegacyColumn(db, table, "cloud_quarantine_reason", "TEXT");
  }
}

/**
 * Reconcile pre-migration `recovery` tables missing diagnostic or `paused_at` columns
 * after running `0003_recovery_and_workflows.sql`.
 */
export function reconcileLegacyRecoveryTable(db: Database): void {
  const existing = new Set(db.query<TableColumnInfo, []>("PRAGMA table_info(recovery)").all().map(c => c.name));
  if (!existing.size) return;
  for (const column of ["action", "target", "recorded_at", "paused_at"]) {
    if (!existing.has(column)) db.exec(`ALTER TABLE recovery ADD COLUMN ${column} TEXT`);
  }
}
