import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";

const SCHEMA_VERSION = 1;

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
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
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
    action_type TEXT NOT NULL CHECK (action_type IN ('click', 'fill', 'select', 'press', 'submit')),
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
    updated_at TEXT NOT NULL
  );`,
];

/**
 * Open and initialize a local SQLite database for HansOnHub.
 * Creates parent directories for file-backed paths, enables WAL and foreign keys,
 * and ensures all schema tables, indexes, and default settings exist.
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

    // Telemetry is strictly opt-in (off by default) on every fresh local node.
    db.query(
      `INSERT OR IGNORE INTO node_settings (id, telemetry_enabled, updated_at)
       VALUES (1, 0, ?)`
    ).run(new Date().toISOString());

    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });

  applySchema();

  return db;
}
