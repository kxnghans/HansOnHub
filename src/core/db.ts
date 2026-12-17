import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";

const SCHEMA_VERSION = 3;

/**
 * Core SQLite DDL for HansOnHub local control metadata.
 * Browser session cookies, vault credentials, and page payloads are intentionally excluded.
 */
const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS profiles (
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
    cdp_url TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    scope_mode TEXT NOT NULL DEFAULT 'none' CHECK (scope_mode IN ('none', 'some', 'all_non_protected'))
  );`,

  `CREATE INDEX IF NOT EXISTS idx_clients_token_prefix
    ON clients (token_prefix);`,

  `CREATE INDEX IF NOT EXISTS idx_clients_revoked_at
    ON clients (revoked_at);`,

  `CREATE TABLE IF NOT EXISTS origin_policies (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    read_allowed INTEGER NOT NULL CHECK (read_allowed IN (0, 1)),
    interact_mode TEXT NOT NULL CHECK (interact_mode IN ('deny', 'approve', 'allow')),
    action_rules_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT,
    revoked_at TEXT,
    UNIQUE (client_id, profile_id, origin)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_origin_policies_lookup
    ON origin_policies (client_id, profile_id, origin);`,

  `CREATE INDEX IF NOT EXISTS idx_origin_policies_profile
    ON origin_policies (profile_id);`,

  `CREATE TABLE IF NOT EXISTS write_approvals (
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
  );`,

  `CREATE INDEX IF NOT EXISTS idx_write_approvals_status_expiry
    ON write_approvals (status, expires_at);`,

  `CREATE INDEX IF NOT EXISTS idx_write_approvals_client_status
    ON write_approvals (client_id, status);`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    ts TEXT NOT NULL,
    client_id TEXT,
    profile_id TEXT,
    action TEXT NOT NULL,
    origin TEXT,
    decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'pending_approval', 'error')),
    reason_code TEXT NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_ts
    ON audit_logs (ts DESC);`,

  `CREATE INDEX IF NOT EXISTS idx_audit_logs_client_ts
    ON audit_logs (client_id, ts DESC);`,

  `CREATE TABLE IF NOT EXISTS node_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    telemetry_enabled INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_enabled IN (0, 1)),
    keep_awake INTEGER NOT NULL DEFAULT 0 CHECK (keep_awake IN (0, 1)),
    paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
    default_action_rules_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );`,
];

interface TableColumnInfo {
  name: string;
}

/**
 * Idempotently add a column to an existing SQLite table when absent (used for v1 -> v2 upgrades).
 */
function ensureColumn(
  db: Database,
  tableName: string,
  columnName: string,
  columnDefinition: string
): void {
  const columns = db.query<TableColumnInfo, []>(`PRAGMA table_info(${tableName});`).all();
  if (columns.some((col) => col.name === columnName)) {
    return;
  }
  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition};`);
}

/**
 * Upgrade legacy v1 `write_approvals` tables whose CHECK constraint omitted the newer
 * `wait`, `dialog`, `upload_file`, and `capture_download` action types.
 */
function upgradeWriteApprovalsActionTypeCheck(db: Database): void {
  const meta = db
    .query<{ sql: string | null }, []>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'write_approvals'`
    )
    .get();

  if (!meta?.sql || meta.sql.includes("'upload_file'")) {
    return;
  }

  db.exec(`CREATE TABLE write_approvals_v2 (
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
}

/**
 * Upgrade pre-existing `setting_change_requests` tables whose CHECK constraint only allowed
 * `('autoLaunch', 'telemetry_enabled')` so `stagingEnabled` and `keepAwake` persist cleanly.
 */
function upgradeSettingChangeRequestsCheck(db: Database): void {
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
    decided_at TEXT
  );`);

  db.exec(`INSERT INTO setting_change_requests_v2
    (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at)
    SELECT id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at
    FROM setting_change_requests;`);

  db.exec("DROP TABLE setting_change_requests;");
  db.exec("ALTER TABLE setting_change_requests_v2 RENAME TO setting_change_requests;");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_setting_change_status ON setting_change_requests (status, expires_at);"
  );
}

/**
 * Open and initialize a local SQLite database for HansOnHub.
 * Creates parent directories for file-backed paths, enables WAL and foreign keys,
 * and applies idempotent schema migrations and default settings.
 */
export function openDatabase(dbPath: string): Database {
  const normalizedPath = dbPath.trim();
  const isInMemory = normalizedPath === ":memory:" || normalizedPath === "";

  if (!isInMemory) {
    const parentDir = path.dirname(path.resolve(normalizedPath));
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const db = new Database(isInMemory ? ":memory:" : normalizedPath, { create: true });

  // Apply durability, concurrency, and referential integrity pragmas before schema DDL.
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");

  const applySchema = db.transaction(() => {
    for (const statement of SCHEMA_STATEMENTS) {
      db.exec(statement);
    }

    // Idempotent ALTER TABLE migrations for pre-existing v1 databases.
    ensureColumn(db, "profiles", "auto_launch", "INTEGER NOT NULL DEFAULT 0 CHECK (auto_launch IN (0, 1))");
    ensureColumn(db, "profiles", "is_protected", "INTEGER NOT NULL DEFAULT 0 CHECK (is_protected IN (0, 1))");
    ensureColumn(
      db,
      "profiles",
      "browse_mode",
      "TEXT NOT NULL DEFAULT 'locked' CHECK (browse_mode IN ('locked', 'open_browsing'))"
    );
    ensureColumn(
      db,
      "profiles",
      "staging_enabled",
      "INTEGER NOT NULL DEFAULT 0 CHECK (staging_enabled IN (0, 1))"
    );
    ensureColumn(db, "profiles", "unmanaged", "INTEGER NOT NULL DEFAULT 0 CHECK (unmanaged IN (0, 1))");
    ensureColumn(db, "profiles", "cdp_url", "TEXT");
    ensureColumn(db, "profiles", "profile_directory", "TEXT");
    ensureColumn(db, "profiles", "browser_kind", "TEXT");
    ensureColumn(db, "profiles", "browser_path", "TEXT");

    ensureColumn(
      db,
      "clients",
      "scope_mode",
      "TEXT NOT NULL DEFAULT 'none' CHECK (scope_mode IN ('none', 'some', 'all_non_protected'))"
    );

    ensureColumn(db, "origin_policies", "action_rules_json", "TEXT NOT NULL DEFAULT '{}'");

    ensureColumn(db, "node_settings", "remote_paused", "INTEGER NOT NULL DEFAULT 0 CHECK (remote_paused IN (0, 1))");
    ensureColumn(db, "node_settings", "paused", "INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1))");
    ensureColumn(db, "node_settings", "keep_awake", "INTEGER NOT NULL DEFAULT 0 CHECK (keep_awake IN (0, 1))");
    ensureColumn(db, "node_settings", "default_action_rules_json", "TEXT NOT NULL DEFAULT '{}'");

    upgradeWriteApprovalsActionTypeCheck(db);

    // Schema v3: 5-level deny-wins policy cascade rules and out-of-band policy change proposals.
    db.exec(`CREATE TABLE IF NOT EXISTS policy_cascade_rules (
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
    );`);

    db.exec(`CREATE INDEX IF NOT EXISTS idx_policy_cascade_active
      ON policy_cascade_rules (scope_level, revoked_at);`);

    db.exec(`CREATE TABLE IF NOT EXISTS policy_change_requests (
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
      decided_at TEXT
    );`);

    db.exec(`CREATE INDEX IF NOT EXISTS idx_policy_change_status
      ON policy_change_requests (status, expires_at);`);

    db.exec(`CREATE TABLE IF NOT EXISTS setting_change_requests (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      setting TEXT NOT NULL CHECK (setting IN ('autoLaunch', 'stagingEnabled', 'keepAwake', 'telemetry_enabled')),
      profile_id TEXT,
      requested_value INTEGER NOT NULL CHECK (requested_value IN (0, 1)),
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      decided_at TEXT
    );`);

    upgradeSettingChangeRequestsCheck(db);

    // Upload failures are transport state. Expiring a proposal must not put it back in the upload queue.
    for (const table of ["policy_change_requests", "setting_change_requests"]) {
      ensureColumn(db, table, "cloud_quarantined_at", "TEXT");
      ensureColumn(db, table, "cloud_quarantine_reason", "TEXT");
    }
    ensureColumn(db, "origin_policies", "granted_by", "TEXT NOT NULL DEFAULT 'operator' CHECK (granted_by IN ('operator','agent'))");
    ensureColumn(db, "node_settings", "agent_auto_approve", "INTEGER NOT NULL DEFAULT 0 CHECK (agent_auto_approve IN (0,1))");
    ensureColumn(db, "node_settings", "agent_auto_approve_expires_at", "TEXT");
    ensureColumn(db, "node_settings", "headless_mode", "INTEGER NOT NULL DEFAULT 1 CHECK (headless_mode IN (0,1))");

    db.exec(`CREATE INDEX IF NOT EXISTS idx_setting_change_status
      ON setting_change_requests (status, expires_at);`);

    // Telemetry and pause state default to off (0) on every fresh local node.
    db.query(
      `INSERT OR IGNORE INTO node_settings (id, telemetry_enabled, paused, default_action_rules_json, updated_at)
       VALUES (1, 0, 0, '{}', ?)`
    ).run(new Date().toISOString());

    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });

  applySchema();

  return db;
}
