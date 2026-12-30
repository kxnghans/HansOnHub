import { reconcileLegacyRecoveryTable } from "./migrations/legacy-upgrade";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "bun:sqlite";
import { HansonError } from "../contracts";

// A dropped relay socket must not clear the journal when Chromium finishes locally.
export const relayCompletion = new AsyncLocalStorage<Array<() => void>>();

// Per-request abort signal propagated from HTTP POST and relay dispatch into browser runtime calls.
export const mcpRequestSignal = new AsyncLocalStorage<AbortSignal>();

/** Return the active MCP HTTP/relay request AbortSignal, if executing inside one. */
export function getActiveRequestSignal(): AbortSignal | undefined {
  return mcpRequestSignal.getStore();
}

/**
 * Throw `REQUEST_ABORTED` if the upstream MCP HTTP/relay client has already aborted
 * or timed out this request so queued or pending browser mutations stop immediately.
 */
export function assertRequestNotAborted(context?: string): void {
  if (getActiveRequestSignal()?.aborted === true) {
    throw new HansonError(
      "REQUEST_ABORTED",
      context
        ? `Request was aborted by the client before executing ${context}.`
        : "Request was aborted by the client before execution.",
      { retryable: false, ...(context ? { context } : {}) },
    );
  }
}

export interface UnknownOutcomeAdvisory {
  operationId: string;
  origin: string | null;
  action: string | null;
  targetSummary: string | null;
  recordedAt: string | null;
}

// An unfinished dispatch survives a crash. Never persist arguments, form data or page URLs.
export class Recovery {
  // Track in-flight operations running in this live process so concurrent clients wait instead of seeing false UNKNOWN_OUTCOME.
  private readonly active = new Map<string, string>();

  constructor(private readonly db: Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS recovery (
      profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
      paused INTEGER NOT NULL DEFAULT 0, pending TEXT, owner TEXT, origin TEXT,
      action TEXT, target TEXT, recorded_at TEXT, paused_at TEXT)`);
    reconcileLegacyRecoveryTable(db);
  }

  state(id: string) {
    const row = this.db
      .query<
        {
          paused: number;
          pending: string | null;
          owner: string | null;
          origin: string | null;
          action: string | null;
          target: string | null;
          recorded_at: string | null;
          paused_at: string | null;
        },
        [string]
      >("SELECT paused,pending,owner,origin,action,target,recorded_at,paused_at FROM recovery WHERE profile=?")
      .get(id);
    return {
      paused: !!row?.paused,
      pending: row?.pending ?? null,
      owner: row?.owner ?? null,
      origin: row?.paused || row?.pending ? row.origin : null,
      action: row?.pending ? row.action : null,
      targetSummary: row?.pending ? row.target : null,
      recordedAt: row?.pending ? row.recorded_at : null,
      pausedAt: row?.paused ? row.paused_at : null,
    };
  }

  unresolved(id: string): string | null {
    const current = this.state(id).pending;
    return current && this.active.get(id.toLowerCase()) !== current ? current : null;
  }

  /** Return structured advisory metadata for a prior interrupted write without hard-freezing the profile. */
  advisory(id: string): UnknownOutcomeAdvisory | null {
    const st = this.state(id);
    if (!st.pending || this.active.get(id.toLowerCase()) === st.pending) {
      return null;
    }
    return {
      operationId: st.pending,
      origin: st.origin,
      action: st.action,
      targetSummary: st.targetSummary,
      recordedAt: st.recordedAt,
    };
  }

  pause(id: string, origin?: string) {
    // A takeover may select a different login site, but an interrupted write
    // must always be reconciled against its original site.
    const pausedAt = new Date().toISOString();
    this.db.run(
      `INSERT INTO recovery(profile,paused,origin,paused_at) VALUES (?,1,?,?)
       ON CONFLICT(profile) DO UPDATE SET paused=1,
         origin=CASE WHEN pending IS NULL THEN excluded.origin ELSE recovery.origin END,
         paused_at=CASE WHEN paused=0 OR paused_at IS NULL THEN excluded.paused_at ELSE recovery.paused_at END`,
      [id, origin ?? null, pausedAt],
    );
  }

  resume(id: string, pending: string | null) {
    const result = this.db
      .query(
        "UPDATE recovery SET paused=0,pending=NULL,origin=NULL,owner=NULL,action=NULL,target=NULL,recorded_at=NULL,paused_at=NULL WHERE profile=? AND paused=1 AND pending IS ?",
      )
      .run(id, pending);
    if (!result.changes)
      throw new HansonError("UNKNOWN_OUTCOME", "Review the latest operation before resuming.");
    this.active.delete(id.toLowerCase());
  }

  /**
   * Clear orphaned operator-takeover pauses (`paused = 1` with `pending IS NULL`) when no live
   * session can survive (e.g. daemon restart). Never clears pending interrupted-write rows.
   */
  clearOrphanedPauses(): string[] {
    const rows = this.db
      .query<{ profile: string }, []>(
        "SELECT profile FROM recovery WHERE paused=1 AND pending IS NULL",
      )
      .all();
    if (rows.length === 0) return [];
    this.db.run(
      "UPDATE recovery SET paused=0,origin=NULL,owner=NULL,paused_at=NULL WHERE paused=1 AND pending IS NULL",
    );
    return rows.map((row) => row.profile);
  }

  /**
   * Record an in-flight write for advisory UNKNOWN_OUTCOME tracking.
   * Respects explicit operator `paused` state, but does not permanently latch a profile
   * after an interrupted write once the agent chooses to proceed after inspecting live state.
   */
  begin(
    id: string,
    owner: string,
    origin: string,
    meta?: { action?: string; targetSummary?: string },
  ) {
    const key = crypto.randomUUID();
    const safeAction = meta?.action ? meta.action.slice(0, 48) : null;
    const safeTarget = meta?.targetSummary ? meta.targetSummary.slice(0, 120) : null;
    const recordedAt = new Date().toISOString();
    const result = this.db
      .query(
        `INSERT INTO recovery(profile,pending,owner,origin,action,target,recorded_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(profile) DO UPDATE SET pending=excluded.pending,owner=excluded.owner,origin=excluded.origin,
        action=excluded.action,target=excluded.target,recorded_at=excluded.recorded_at
      WHERE paused=0 AND (pending IS NULL OR owner=excluded.owner)`,
      )
      .run(id, key, owner, origin, safeAction, safeTarget, recordedAt);
    if (!result.changes) {
      const st = this.state(id);
      if (st.paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${id}" is paused for operator takeover. Resume from the Control Portal or run \`hansonhub profile resume ${id}\`.`,
        );
      }
      throw new HansonError("UNKNOWN_OUTCOME", "Check the previous write before continuing.");
    }
    this.active.set(id.toLowerCase(), key);
    return key;
  }

  finish(id: string, key: string) {
    const k = id.toLowerCase();
    if (this.active.get(k) === key) this.active.delete(k);
    // A late browser acknowledgement cannot prove delivery to an aborted caller.
    if (getActiveRequestSignal()?.aborted) return;
    const commit = () =>
      this.db.run(
        "UPDATE recovery SET pending=NULL,owner=NULL,action=NULL,target=NULL,recorded_at=NULL,origin=CASE WHEN paused=1 THEN origin ELSE NULL END WHERE profile=? AND pending=?",
        [id, key],
      );
    const deferred = relayCompletion.getStore();
    if (deferred) deferred.push(commit);
    else commit();
  }
}
