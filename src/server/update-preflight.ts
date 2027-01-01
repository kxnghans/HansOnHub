import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { getDbPath } from "../contracts/paths";

export const MIN_FREE_BYTES = 512 * 1024 * 1024;
export const MAX_BACKUP_DB_BYTES = 256 * 1024 * 1024;
const KEEP_BACKUPS = 2;

function freeBytes(dir: string): number | undefined {
  try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return; }
}

/** WAL-consistent copy of the SQLite store through SQLite itself, never a raw file copy. */
export function backupDatabase(home: string, now = Date.now()): string | undefined {
  const db = getDbPath(home);
  if (!fs.existsSync(db) || fs.statSync(db).size > MAX_BACKUP_DB_BYTES) return;
  const dir = path.join(home, "service", "backups");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, `hansonhub-${now}.db`);
  const source = new Database(db, { readonly: true });
  try { source.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`); } finally { source.close(); }
  fs.chmodSync(target, 0o600);
  for (const old of fs.readdirSync(dir).filter((name) => /^hansonhub-\d+\.db$/.test(name)).sort().slice(0, -KEEP_BACKUPS)) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
  return target;
}

/** Returns a user-facing reason when an update must not start, otherwise null. */
export function updatePreflight(home: string, deps: { free?: (dir: string) => number | undefined; backup?: (home: string) => unknown } = {}): string | null {
  try {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const free = (deps.free ?? freeBytes)(home);
    if (free !== undefined && free < MIN_FREE_BYTES) return "Not enough free disk space to update safely.";
    (deps.backup ?? backupDatabase)(home);
    return null;
  } catch {
    return "Could not back up local data before updating.";
  }
}
