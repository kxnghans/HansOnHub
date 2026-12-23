import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_MIGRATIONS, SCHEMA_VERSION, type SqlMigration } from "./migrations";

export { SCHEMA_MIGRATIONS, SCHEMA_VERSION, type SqlMigration };

/** Read the current SQLite `PRAGMA user_version` integer. */
export function getSchemaVersion(db: Database): number {
  const row = db.query<{ user_version: number }, []>("PRAGMA user_version;").get();
  return row?.user_version ?? 0;
}

/**
 * Apply pending numbered SQLite migrations in order using one `BEGIN IMMEDIATE ... COMMIT`
 * transaction per migration and advancing `PRAGMA user_version` atomically on commit.
 * Rolls back the active migration transaction cleanly if any statement fails.
 */
export function applyMigrations(
  db: Database,
  migrations: readonly SqlMigration[] = SCHEMA_MIGRATIONS
): number {
  let currentVersion = getSchemaVersion(db);

  for (const migration of migrations) {
    if (migration.version <= currentVersion) {
      continue;
    }

    db.exec("BEGIN IMMEDIATE;");
    try {
      const previousVersion = currentVersion;
      migration.beforeApply?.(db, previousVersion);
      db.exec(migration.sql);
      migration.afterApply?.(db, previousVersion);
      db.exec(`PRAGMA user_version = ${migration.version};`);
      db.exec("COMMIT;");
      currentVersion = migration.version;
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure if SQLite already aborted the transaction.
      }
      throw err;
    }
  }

  return currentVersion;
}

/**
 * Open and initialize a local SQLite database for HansOnHub.
 * Creates parent directories for file-backed paths, enables WAL and foreign keys,
 * and applies embedded numbered transactional migrations via `PRAGMA user_version`.
 */
export function openDatabase(dbPath: string): Database {
  const normalizedPath = dbPath.trim();
  const isInMemory = normalizedPath === ":memory:" || normalizedPath === "";

  if (!isInMemory) {
    const parentDir = path.dirname(path.resolve(normalizedPath));
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const db = new Database(isInMemory ? ":memory:" : normalizedPath, { create: true });

  // Apply durability, concurrency, and referential integrity pragmas before schema migrations.
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA temp_store = MEMORY;");
  db.exec("PRAGMA cache_size = -4000;");
  db.exec("PRAGMA mmap_size = 33554432;");

  applyMigrations(db);

  return db;
}
