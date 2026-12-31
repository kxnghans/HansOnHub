import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyMigrations,
  getSchemaVersion,
  openDatabase,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  type SqlMigration,
} from "../../../src/core/db";
import {
  getKeychainSecurityPosture,
  isBunSecretsAvailable,
  resolveKeychainBackend,
  summarizeConfig,
} from "../../../src/core/config-store";
import { SqliteStateStore } from "../../../src/core/store";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-migrations-test-"));
  tempDirs.push(dir);
  return dir;
}

function createTempDbPath(): string {
  return path.join(createTempDir(), "nested", "hansonhub.db");
}

function createLegacyDbPath(): string {
  return path.join(createTempDir(), "hansonhub.db");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("embedded numbered SQLite migrations", () => {
  it("initializes fresh databases to SCHEMA_VERSION with all expected tables and indexes", () => {
    const dbPath = createTempDbPath();
    const db = openDatabase(dbPath);
    try {
      expect(SCHEMA_VERSION).toBe(10);
      const plan = db.query("EXPLAIN QUERY PLAN SELECT id FROM profiles WHERE lower(id) = lower(?) ORDER BY id LIMIT 1").all("Work");
      expect(JSON.stringify(plan)).toContain("idx_profiles_folded_id");
      const auditPlan = db
        .query("EXPLAIN QUERY PLAN SELECT id, ts FROM audit_logs WHERE (ts, id) < (?, ?) ORDER BY ts DESC, id DESC LIMIT 51")
        .all("2026-12-30T00:00:00.000Z", "aud_ffff");
      expect(JSON.stringify(auditPlan)).toContain("SEARCH audit_logs");
      expect(JSON.stringify(auditPlan)).toContain("idx_audit_logs_ts_id");
      expect(SCHEMA_MIGRATIONS.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(getSchemaVersion(db)).toBe(SCHEMA_VERSION);

      const journalMode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
      const foreignKeys = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys;").get();
      const busyTimeout = db.query<{ timeout: number }, []>("PRAGMA busy_timeout;").get();
      expect(journalMode?.journal_mode.toLowerCase()).toBe("wal");
      expect(foreignKeys?.foreign_keys).toBe(1);
      expect(busyTimeout?.timeout).toBe(5000);

      const objects = db
        .query<{ type: string; name: string }, []>(
          "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index')"
        )
        .all();
      const tables = new Set(objects.filter((o) => o.type === "table").map((o) => o.name));
      const indexes = new Set(objects.filter((o) => o.type === "index").map((o) => o.name));

      for (const table of [
        "profiles",
        "clients",
        "origin_policies",
        "write_approvals",
        "audit_logs",
        "node_settings",
        "controls",
        "policy_cascade_rules",
        "policy_change_requests",
        "agent_tabs",
        "setting_change_requests",
        "profile_runtime_state",
        "profile_ops",
        "companion_presets",
        "blocked_origins",
        "workflows",
      ]) {
        expect(tables.has(table)).toBe(true);
      }

      expect(indexes.has("idx_origin_policies_lookup")).toBe(false);
      for (const index of [
        "idx_clients_token_prefix",
        "idx_write_approvals_origin_lookup",
        "idx_policy_cascade_profile_origin",
        "idx_blocked_origins_seen",
        "idx_policy_change_pending_client",
        "idx_setting_change_pending_client",
      ]) {
        expect(indexes.has(index)).toBe(true);
      }
    } finally {
      db.close();
    }
  });

  it("re-opens migrated databases idempotently without losing data", () => {
    const dbPath = createTempDbPath();
    const store1 = new SqliteStateStore(dbPath);
    const created = store1.createProfile({
      id: "work",
      name: "Work",
      userDataDir: "/tmp/work",
    });
    const client = store1.createClient("Claude");
    store1.upsertPolicy({
      clientId: client.client.id,
      profileId: created.id,
      origin: "https://example.com",
      readAllowed: true,
      interactMode: "approve",
    });
    store1.close();

    const store2 = new SqliteStateStore(dbPath);
    try {
      expect(store2.getProfile("work")?.name).toBe("Work");
      expect(store2.getClient(client.client.id)?.name).toBe("Claude");
      expect(
        store2.getActivePolicy(client.client.id, "work", "https://example.com")?.interactMode
      ).toBe("approve");
    } finally {
      store2.close();
    }

    const raw = openDatabase(dbPath);
    try {
      expect(getSchemaVersion(raw)).toBe(SCHEMA_VERSION);
    } finally {
      raw.close();
    }
  });

  it("upgrades legacy v0/v1 databases safely and rebuilds CHECK constraints without data loss", () => {
    for (const legacyVersion of [0, 1]) {
      const dbPath = createLegacyDbPath();
      const legacy = new Database(dbPath, { create: true });
      try {
        legacy.exec(`
          CREATE TABLE profiles (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            user_data_dir TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE clients (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            token_prefix TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            revoked_at TEXT
          );
          CREATE TABLE origin_policies (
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
          );
          CREATE TABLE write_approvals (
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
          );
          CREATE TABLE audit_logs (
            id TEXT PRIMARY KEY,
            ts TEXT NOT NULL,
            client_id TEXT,
            profile_id TEXT,
            action TEXT NOT NULL,
            origin TEXT,
            decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'pending_approval', 'error')),
            reason_code TEXT NOT NULL
          );
          CREATE TABLE node_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            telemetry_enabled INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_enabled IN (0, 1)),
            updated_at TEXT NOT NULL
          );
          INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
            VALUES ('legacy', 'Legacy', '/tmp/legacy', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
          INSERT INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at)
            VALUES ('cli_old', 'Old Agent', 'hsn_old00000', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '2026-01-01T00:00:00.000Z', NULL);
          INSERT INTO write_approvals
            (id, client_id, profile_id, origin, action_type, target_summary, target_hash, status, created_at, expires_at)
            VALUES ('apr_old', 'cli_old', 'legacy', 'https://example.com', 'click', 'click(#ok)', 'h1', 'pending', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');
          INSERT INTO node_settings (id, telemetry_enabled, updated_at)
            VALUES (1, 1, '2026-01-01T00:00:00.000Z');
          PRAGMA user_version = ${legacyVersion};
        `);
      } finally {
        legacy.close();
      }

      const store = new SqliteStateStore(dbPath);
      try {
        expect(store.getProfile("legacy")?.name).toBe("Legacy");
        expect(store.getClient("cli_old")?.scopeMode).toBe("none");
        expect(store.getSettings().telemetryEnabled).toBe(true);
        expect(store.getApproval("apr_old")?.actionType).toBe("click");

        // Rebuilt write_approvals CHECK accepts newer action types.
        const upload = store.createApproval({
          clientId: "cli_old",
          profileId: "legacy",
          origin: "https://example.com",
          actionType: "upload_file",
          targetSummary: "upload(#file)",
          targetHash: "h2",
        });
        expect(upload.actionType).toBe("upload_file");

        // setting_change_requests accepts keepAwake / stagingEnabled.
        const req = store.createSettingChangeRequest({
          clientId: "cli_old",
          setting: "keepAwake",
          requestedValue: true,
          reason: "Stay awake for export",
        });
        expect(req.setting).toBe("keepAwake");
      } finally {
        store.close();
      }

      const verifyDb = openDatabase(dbPath);
      try {
        expect(getSchemaVersion(verifyDb)).toBe(SCHEMA_VERSION);
      } finally {
        verifyDb.close();
      }
    }
  });

  it("upgrades legacy v3 databases missing controls/recovery/paused_at and old setting CHECK", () => {
    const dbPath = createLegacyDbPath();
    const legacy = new Database(dbPath, { create: true });
    try {
      legacy.exec(`
        CREATE TABLE profiles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          user_data_dir TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE clients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_prefix TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE TABLE setting_change_requests (
          id TEXT PRIMARY KEY,
          client_id TEXT NOT NULL,
          setting TEXT NOT NULL CHECK (setting IN ('autoLaunch', 'telemetry_enabled')),
          profile_id TEXT,
          requested_value INTEGER NOT NULL CHECK (requested_value IN (0, 1)),
          reason TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          decided_at TEXT
        );
        CREATE TABLE recovery (
          profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
          paused INTEGER NOT NULL DEFAULT 0,
          pending TEXT,
          owner TEXT,
          origin TEXT
        );
        INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at)
          VALUES ('p1', 'Profile 1', '/tmp/p1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at)
          VALUES ('cli_1', 'Agent', 'hsn_11111111', 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', '2026-01-01T00:00:00.000Z', NULL);
        INSERT INTO setting_change_requests
          (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at)
          VALUES ('scr_old', 'cli_1', 'telemetry_enabled', NULL, 0, 'Keep off', 'pending', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');
        INSERT INTO recovery (profile, paused, origin) VALUES ('p1', 1, 'https://example.com');
        PRAGMA user_version = 3;
      `);
    } finally {
      legacy.close();
    }

    const store = new SqliteStateStore(dbPath);
    try {
      expect(store.listSettingChangeRequests().map((r) => r.id)).toContain("scr_old");
      expect(store.recovery.state("p1").paused).toBe(true);
      expect(store.recovery.state("p1").pausedAt).toBeNull();
      store.recovery.pause("p1", "https://example.com");
      expect(typeof store.recovery.state("p1").pausedAt).toBe("string");

      const keepAwakeReq = store.createSettingChangeRequest({
        clientId: "cli_1",
        setting: "keepAwake",
        requestedValue: true,
        reason: "New CHECK value",
      });
      expect(keepAwakeReq.setting).toBe("keepAwake");
    } finally {
      store.close();
    }
  });

  it("upgrades v4 databases to v5 preserving idx_write_approvals_origin_lookup and adding cleanup_staged_file CHECK", () => {
    const dbPath = createLegacyDbPath();
    const v4Db = new Database(dbPath, { create: true });
    try {
      // Apply migrations 1..4 on a fresh DB, then replace write_approvals with the pre-v5 CHECK constraint.
      applyMigrations(v4Db, SCHEMA_MIGRATIONS.filter((m) => m.version <= 4));
      v4Db.exec(`
        DROP TABLE write_approvals;
        CREATE TABLE write_approvals (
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
        CREATE INDEX idx_write_approvals_status_expiry ON write_approvals (status, expires_at);
        CREATE INDEX idx_write_approvals_client_status ON write_approvals (client_id, status);
        CREATE INDEX idx_write_approvals_origin_lookup ON write_approvals (client_id, profile_id, origin, status);
      `);
    } finally {
      v4Db.close();
    }

    const store = new SqliteStateStore(dbPath);
    try {
      store.createProfile({ id: "v4p", name: "V4", userDataDir: "/tmp/v4p" });
      const { client } = store.createClient("V4 Client");
      const cleanupApproval = store.createApproval({
        clientId: client.id,
        profileId: "v4p",
        origin: "https://example.com",
        actionType: "cleanup_staged_file",
        targetSummary: "cleanup",
        targetHash: "h-clean",
      });
      expect(cleanupApproval.actionType).toBe("cleanup_staged_file");
    } finally {
      store.close();
    }

    const checkDb = openDatabase(dbPath);
    try {
      expect(getSchemaVersion(checkDb)).toBe(SCHEMA_VERSION);
      const indexes = checkDb
        .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'write_approvals'`)
        .all()
        .map((r) => r.name);
      expect(indexes).toContain("idx_write_approvals_origin_lookup");
      expect(indexes).toContain("idx_write_approvals_status_expiry");
      expect(indexes).toContain("idx_write_approvals_client_status");
    } finally {
      checkDb.close();
    }
  });

  it("upgrades v5 databases to v6 preserving existing rows and enabling approvals for all interact action types (P0 #2)", () => {
    const dbPath = createLegacyDbPath();
    const v5Db = new Database(dbPath, { create: true });
    try {
      applyMigrations(v5Db, SCHEMA_MIGRATIONS.filter((m) => m.version <= 5));
      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 300_000).toISOString();
      v5Db.run(
        "INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        ["v5p", "V5", "/tmp/v5p", nowIso, nowIso],
      );
      v5Db.run(
        "INSERT INTO clients (id, name, token_hash, token_prefix, created_at) VALUES (?, ?, ?, ?, ?)",
        ["cli_v5", "V5 Client", "hash_v5", "hsn_v5", nowIso],
      );
      v5Db.run(
        "INSERT INTO write_approvals (id, client_id, profile_id, origin, action_type, target_summary, target_hash, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ["appr_existing", "cli_v5", "v5p", "https://example.com", "click", "click(#old)", "h-old", "pending", nowIso, expIso],
      );
    } finally {
      v5Db.close();
    }

    const store = new SqliteStateStore(dbPath);
    try {
      // Pre-existing v5 row survived intact.
      expect(store.getApproval("appr_existing")?.actionType).toBe("click");

      // Every expanded interact action type persists, approves, and consumes cleanly in SQLite.
      const expandedTypes = [
        "double_click",
        "right_click",
        "drag",
        "fill_form",
        "paste",
        "check",
        "uncheck",
        "evaluate",
        "print_to_pdf",
      ] as const;
      for (const actionType of expandedTypes) {
        const created = store.createApproval({
          clientId: "cli_v5",
          profileId: "v5p",
          origin: "https://example.com",
          actionType,
          targetSummary: `${actionType}(#target)`,
          targetHash: `h-${actionType}`,
        });
        expect(created.actionType).toBe(actionType);
        const approved = store.decideApproval(created.id, "approved");
        expect(approved.status).toBe("approved");
        const consumed = store.consumeApproval({
          approvalId: created.id,
          clientId: "cli_v5",
          profileId: "v5p",
          origin: "https://example.com",
          actionType,
          targetHash: `h-${actionType}`,
        });
        expect(consumed?.status).toBe("consumed");
      }
    } finally {
      store.close();
    }

    const checkDb = openDatabase(dbPath);
    try {
      expect(getSchemaVersion(checkDb)).toBe(SCHEMA_VERSION);
      const indexes = checkDb
        .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'write_approvals'`)
        .all()
        .map((r) => r.name);
      expect(indexes).toContain("idx_write_approvals_origin_lookup");
      expect(indexes).toContain("idx_write_approvals_status_expiry");
      expect(indexes).toContain("idx_write_approvals_client_status");
    } finally {
      checkDb.close();
    }
  });

  it("upgrades v6 without losing the unique origin constraint or current workflows", () => {
    const db = new Database(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON");
      applyMigrations(db, SCHEMA_MIGRATIONS.filter((m) => m.version <= 6));
      const lookup = db.query("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_origin_policies_lookup'");
      expect(lookup.get()).not.toBeNull();
      db.exec(`
        INSERT INTO profiles (id, name, user_data_dir, created_at, updated_at) VALUES ('p', 'Work', 'work', 'v1', 'v1');
        INSERT INTO clients (id, name, token_prefix, token_hash, created_at) VALUES ('c', 'Agent', 'prefix', 'hash', 'v1');
        INSERT INTO origin_policies (id, client_id, profile_id, origin, read_allowed, interact_mode, created_at, updated_at)
          VALUES ('grant', 'c', 'p', 'https://example.org', 1, 'approve', 'v1', 'v2');
        INSERT INTO workflows VALUES
          ('grant', 'v1', 'https://example.org', 'old'),
          ('grant', 'v2', 'https://example.org', 'current'),
          ('missing', 'v2', 'https://example.org', 'orphan');
      `);
      expect(applyMigrations(db)).toBe(SCHEMA_VERSION);
      expect(lookup.get()).toBeNull();
      expect(db.query("SELECT target FROM workflows").all()).toEqual([{ target: "current" }]);
      expect(() => db.exec(`
        INSERT INTO origin_policies (id, client_id, profile_id, origin, read_allowed, interact_mode, created_at, updated_at)
          VALUES ('duplicate', 'c', 'p', 'https://example.org', 1, 'approve', 'v2', 'v2')
      `)).toThrow(/UNIQUE constraint failed/);
    } finally {
      db.close();
    }
  });

  it("rolls back the migration transaction and leaves user_version unchanged on failure", () => {
    const db = new Database(":memory:", { create: true });
    try {
      const migrations: readonly SqlMigration[] = [
        {
          version: 1,
          name: "0001_ok",
          sql: "CREATE TABLE ok_table (id INTEGER PRIMARY KEY);",
        },
        {
          version: 2,
          name: "0002_broken",
          sql: "CREATE TABLE should_rollback (id INTEGER PRIMARY KEY); INSERT INTO ok_table (id) VALUES (1); THIS IS INVALID SQL;",
        },
      ];

      expect(() => applyMigrations(db, migrations)).toThrow();
      expect(getSchemaVersion(db)).toBe(1);

      const tables = db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name);
      expect(tables).toContain("ok_table");
      expect(tables).not.toContain("should_rollback");

      const count = db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM ok_table").get();
      expect(count?.c).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("keychain backend posture and file_0600_fallback round-trips", () => {
  it("marks file_0600_fallback as degradedPlaintextFallback and round-trips secrets safely", () => {
    const homeDir = createTempDir();
    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" }, "linux");
    expect(backend.kind).toBe("file_0600_fallback");
    expect(backend.degradedPlaintextFallback).toBe(true);

    const posture = getKeychainSecurityPosture(backend);
    expect(posture.degradedPlaintextFallback).toBe(true);
    expect(posture.encryptedAtRest).toBe(false);
    expect(posture.remediation).toContain("secret-tool");
    expect(typeof isBunSecretsAvailable()).toBe("boolean");

    const secretValue = "relay_roundtrip_test_token_123456";
    expect(backend.getSecret("relaySecret")).toBeNull();
    backend.setSecret("relaySecret", secretValue);
    expect(backend.getSecret("relaySecret")).toBe(secretValue);

    const summary = summarizeConfig(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" }, backend);
    expect(summary.keychainBackend).toBe("file_0600_fallback");
    expect(summary.degradedPlaintextFallback).toBe(true);
    expect(summary.secrets.relaySecret).toBe(true);
    expect(JSON.stringify(summary)).not.toContain(secretValue);

    expect(backend.deleteSecret("relaySecret")).toBe(true);
    expect(backend.deleteSecret("relaySecret")).toBe(false);
    expect(backend.getSecret("relaySecret")).toBeNull();
  });

  it("classifies OS keychain backends as encryptedAtRest without degraded fallback", () => {
    const homeDir = createTempDir();
    const mac = resolveKeychainBackend(homeDir, {}, "darwin");
    const win = resolveKeychainBackend(homeDir, {}, "win32");

    expect(getKeychainSecurityPosture(mac).degradedPlaintextFallback).toBe(false);
    expect(getKeychainSecurityPosture(mac).encryptedAtRest).toBe(true);
    expect(getKeychainSecurityPosture(win).degradedPlaintextFallback).toBe(false);
    expect(getKeychainSecurityPosture(win).encryptedAtRest).toBe(true);
  });
});
