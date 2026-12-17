import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "bun:sqlite";
import { HansonError } from "../contracts";

// A dropped relay socket must not clear the journal when Chromium finishes locally.
export const relayCompletion = new AsyncLocalStorage<Array<() => void>>();

// An unfinished dispatch survives a crash. Never persist arguments, form data or page URLs.
export class Recovery {
  // Track in-flight operations running in this live process so concurrent clients wait instead of seeing false UNKNOWN_OUTCOME.
  private readonly active = new Map<string, string>();

  constructor(private readonly db: Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS recovery (
      profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
      paused INTEGER NOT NULL DEFAULT 0, pending TEXT, owner TEXT, origin TEXT)`);
  }

  state(id: string) {
    const row = this.db
      .query<
        { paused: number; pending: string | null; owner: string | null; origin: string | null },
        [string]
      >("SELECT paused,pending,owner,origin FROM recovery WHERE profile=?")
      .get(id);
    return {
      paused: !!row?.paused,
      pending: row?.pending ?? null,
      owner: row?.owner ?? null,
      origin: row?.paused || row?.pending ? row.origin : null,
    };
  }

  unresolved(id: string): string | null {
    const current = this.state(id).pending;
    return current && this.active.get(id.toLowerCase()) !== current ? current : null;
  }

  pause(id: string, origin?: string) {
    // A takeover may select a different login site, but an interrupted write
    // must always be reconciled against its original site.
    this.db.run(
      `INSERT INTO recovery(profile,paused,origin) VALUES (?,1,?)
       ON CONFLICT(profile) DO UPDATE SET paused=1,
         origin=CASE WHEN pending IS NULL THEN excluded.origin ELSE recovery.origin END`,
      [id, origin ?? null],
    );
  }

  resume(id: string, pending: string | null) {
    const result = this.db
      .query("UPDATE recovery SET paused=0,pending=NULL,origin=NULL,owner=NULL WHERE profile=? AND paused=1 AND pending IS ?")
      .run(id, pending);
    if (!result.changes)
      throw new HansonError("UNKNOWN_OUTCOME", "Review the latest operation before resuming.");
    this.active.delete(id.toLowerCase());
  }

  begin(id: string, owner: string, origin: string) {
    const key = crypto.randomUUID();
    const result = this.db
      .query(
        `INSERT INTO recovery(profile,pending,owner,origin) VALUES (?,?,?,?)
      ON CONFLICT(profile) DO UPDATE SET pending=excluded.pending,owner=excluded.owner,origin=excluded.origin
      WHERE paused=0 AND pending IS NULL`,
      )
      .run(id, key, owner, origin);
    if (!result.changes)
      throw new HansonError("UNKNOWN_OUTCOME", "Check the previous write before continuing.");
    this.active.set(id.toLowerCase(), key);
    return key;
  }

  finish(id: string, key: string) {
    const k = id.toLowerCase();
    if (this.active.get(k) === key) this.active.delete(k);
    const commit = () =>
      this.db.run("UPDATE recovery SET pending=NULL,owner=NULL,origin=CASE WHEN paused=1 THEN origin ELSE NULL END WHERE profile=? AND pending=?", [id, key]);
    const deferred = relayCompletion.getStore();
    if (deferred) deferred.push(commit);
    else commit();
  }
}
