import { reconcileLegacyRecoveryTable } from "./migrations/legacy-upgrade";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "bun:sqlite";
import {
  HansonError,
  type AuthObservationFacts,
  type DispatchOutcome,
  type FencedOperation,
  type InterruptedActionFact,
  type InterruptedActionSubcode,
  type ProfileControlLock,
  type ProfileRuntimeState,
  type ProfileWatcherSummary,
} from "../contracts";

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
    db.exec(`CREATE TABLE IF NOT EXISTS recovery_fenced_ops (
      op_id TEXT PRIMARY KEY,
      profile TEXT NOT NULL COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      tab_id TEXT,
      origin TEXT,
      action TEXT,
      target TEXT,
      subcode TEXT NOT NULL,
      dispatch_outcome TEXT NOT NULL,
      recorded_at TEXT NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS recovery_runtime (
      profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 0, last_fact TEXT, projection TEXT)`);
    reconcileLegacyRecoveryTable(db);
    // Record the policy applied before dispatch so a lost delivery
    // cannot be overwritten by the next operation, even from the same client.
    db.exec(`CREATE TABLE IF NOT EXISTS recovery_dispatch (
      op_id TEXT PRIMARY KEY, profile TEXT NOT NULL COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL, tab_id TEXT, origin TEXT, action TEXT, recorded_at TEXT NOT NULL, ask INTEGER NOT NULL)`);
    for (const row of db.query<{ profile: string; op_id: string }, []>(
      "SELECT profile, op_id FROM recovery_dispatch",
    ).all()) this.deliveryLost(row.profile, row.op_id);
  }

  private deliveryLost(id: string, key: string) {
    const row = this.db.query<{ ask: number; client_id: string; tab_id: string | null; origin: string; action: string; recorded_at: string }, [string, string]>(
      "SELECT * FROM recovery_dispatch WHERE profile=? AND op_id=?",
    ).get(id, key);
    if (!row) return;
    const fact = { opId: key, clientId: row.client_id,
      origin: row.origin, action: row.action, recordedAt: row.recorded_at, targetSummary: null,
      subcode: "disconnected", dispatchOutcome: "possibly_dispatched" } as const;
    if (row.ask) this.fenceOperation(id, { ...fact, tabId: row.tab_id });
    else {
      this.recordInterruptedAction(id, fact);
      this.settleInterruption(id, key);
    }
  }

  private bumpRevision(id: string): void {
    this.db.run(`INSERT INTO recovery_runtime(profile, revision) VALUES (?,1)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1`, [id]);
  }

  public getRevision(id: string): number {
    return this.db.query<{revision: number}, [string]>(
      "SELECT revision FROM recovery_runtime WHERE profile=?",
    ).get(id)?.revision ?? 0;
  }

  /**
   * Append a unique fenced operation on Ask-tier possibly_dispatched interruptions.
   * Never clobbered by subsequent writes from the same client.
   */
  public fenceOperation(
    id: string,
    op: {
      opId?: string;
      clientId: string;
      tabId?: string | null;
      origin: string | null;
      action: string | null;
      targetSummary: string | null;
      subcode: InterruptedActionSubcode;
      dispatchOutcome: DispatchOutcome;
      recordedAt?: string;
      elapsedMs?: number;
    },
  ): FencedOperation {
    const opId = op.opId || crypto.randomUUID();
    const recordedAt = op.recordedAt ?? new Date().toISOString();
    const safeAction = op.action ? op.action.slice(0, 48) : null;
    const safeTarget = null;
    this.db.run(
      `INSERT OR IGNORE INTO recovery_fenced_ops
        (op_id, profile, client_id, tab_id, origin, action, target, subcode, dispatch_outcome, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [opId, id, op.clientId, op.tabId ?? null, op.origin, safeAction, safeTarget, op.subcode, op.dispatchOutcome, recordedAt],
    );
    const fenced: FencedOperation = {
      opId,
      clientId: op.clientId,
      tabId: op.tabId ?? null,
      origin: op.origin,
      action: safeAction,
      targetSummary: safeTarget,
      subcode: op.subcode,
      dispatchOutcome: op.dispatchOutcome,
      recordedAt,
    };
    this.recordInterruptedAction(id, {
      elapsedMs: op.elapsedMs,
      opId,
      clientId: op.clientId,
      origin: op.origin,
      action: safeAction,
      targetSummary: safeTarget,
      subcode: op.subcode,
      dispatchOutcome: op.dispatchOutcome,
      recordedAt,
    });
    this.settleInterruption(id, opId);
    return fenced;
  }

  public listFencedOps(id: string): FencedOperation[] {
    const rows = this.db
      .query<
        {
          op_id: string;
          client_id: string;
          tab_id: string | null;
          origin: string | null;
          action: string | null;
          target: string | null;
          subcode: InterruptedActionSubcode;
          dispatch_outcome: DispatchOutcome;
          recorded_at: string;
        },
        [string]
      >(
        "SELECT op_id, client_id, tab_id, origin, action, target, subcode, dispatch_outcome, recorded_at FROM recovery_fenced_ops WHERE profile=? ORDER BY recorded_at ASC",
      )
      .all(id);
    return rows.map((r) => ({
      opId: r.op_id,
      clientId: r.client_id,
      tabId: r.tab_id,
      origin: r.origin,
      action: r.action,
      targetSummary: r.target,
      subcode: r.subcode,
      dispatchOutcome: r.dispatch_outcome,
      recordedAt: r.recorded_at,
    }));
  }

  public ackFencedOp(id: string, opId: string): boolean {
    const res = this.db
      .query("DELETE FROM recovery_fenced_ops WHERE profile=? AND op_id=?")
      .run(id, opId);
    if (res.changes > 0) {
      // Also clear legacy recovery.pending if it matches the acknowledged opId
      this.db.run(
        "UPDATE recovery SET pending=NULL,owner=NULL,action=NULL,target=NULL,recorded_at=NULL WHERE profile=? AND pending=?",
        [id, opId],
      );
      this.bumpRevision(id);
      return true;
    }
    return false;
  }

  public recordInterruptedAction(id: string, fact: InterruptedActionFact): void {
    this.db.run(`INSERT INTO recovery_runtime(profile,revision,last_fact) VALUES (?,1,?)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1,last_fact=excluded.last_fact`,
      [id, JSON.stringify({ ...fact, targetSummary: null })]);
  }

  public getLastInterruptedAction(id: string): InterruptedActionFact | null {
    const row = this.db.query<{last_fact: string | null}, [string]>(
      "SELECT last_fact FROM recovery_runtime WHERE profile=?",
    ).get(id);
    return row?.last_fact ? JSON.parse(row.last_fact) : null;
  }

  settleInterruption(id: string, opId: string) {
    this.interrupted(id, opId);
    this.db.run("DELETE FROM recovery_dispatch WHERE profile=? AND op_id=?", [id, opId]);
    this.db.run(`UPDATE recovery SET pending=NULL,owner=NULL,action=NULL,target=NULL,recorded_at=NULL,
      origin=CASE WHEN paused=1 THEN origin ELSE NULL END WHERE profile=? AND pending=?`, [id, opId]);
  }

  public getRuntimeState(
    id: string,
    context?: {
      activePageId?: string;
      globalPause?: { local: boolean; remote: boolean; pausedAt: string | null };
      control?: ProfileControlLock | null;
      watchers?: ProfileWatcherSummary[];
      authFacts?: AuthObservationFacts;
    },
  ): ProfileRuntimeState {
    const fencedOps = this.listFencedOps(id).map(op => ({ ...op, targetSummary: null }));
    const snapshot = {
      schemaVersion: 1 as const,
      profileId: id,
      ...(context?.activePageId ? { activePageId: context.activePageId } : {}),
      globalPause: context?.globalPause ?? { local: false, remote: false, pausedAt: null },
      control: context?.control ?? null,
      watchers: context?.watchers ?? [],
      fencedOps,
      lastInterruptedAction: this.getLastInterruptedAction(id),
      ...(context?.authFacts ? { authFacts: context.authFacts } : {}),
    };
    // Watch, control and global pause can change without a journal write.
    this.db.run(`INSERT INTO recovery_runtime(profile,revision,projection) VALUES (?,1,?)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1,projection=excluded.projection
      WHERE projection IS NOT excluded.projection`, [id, JSON.stringify(snapshot)]);
    return { ...snapshot, revision: this.getRevision(id) };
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

  /** Control ended without confirmation. Keep the journal available for inspection. */
  releasePause(id: string): boolean {
    return this.db.query(
      `UPDATE recovery SET paused=0,paused_at=NULL,
        origin=CASE WHEN pending IS NULL THEN NULL ELSE origin END
        WHERE profile=? AND paused=1`,
    ).run(id).changes > 0;
  }

  /** Called on daemon startup, when no former Control session can still own a pause. */
  clearOrphanedPauses(): string[] {
    return this.db.query<{ profile: string }, []>("SELECT profile FROM recovery WHERE paused=1")
      .all().map(row => row.profile).filter(id => this.releasePause(id));
  }

  isInFlight(id: string): boolean {
    return this.active.has(id.toLowerCase());
  }

  /** Browser work has ended but its outcome is unknown. Never acknowledge it as successful. */
  interrupted(id: string, key: string) {
    const k = id.toLowerCase();
    if (this.active.get(k) === key) this.active.delete(k);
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
    meta?: { action?: string; targetSummary?: string; ask?: boolean; tabId?: string },
  ) {
    if (this.isInFlight(id)) throw new HansonError("UNKNOWN_OUTCOME", "Another write is still in progress.");
    const key = crypto.randomUUID();
    const safeAction = meta?.action ? meta.action.slice(0, 48) : null;
    const safeTarget = meta?.targetSummary ? meta.targetSummary.slice(0, 120) : null;
    const recordedAt = new Date().toISOString();
    this.db.transaction(() => {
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
      if (meta?.ask !== undefined) {
        this.db.run("INSERT INTO recovery_dispatch VALUES (?,?,?,?,?,?,?,?)",
          [key, id, owner, meta.tabId ?? null, origin, safeAction, recordedAt, meta.ask ? 1 : 0]);
      }
    })();
    this.active.set(id.toLowerCase(), key);
    return key;
  }

  finish(id: string, key: string) {
    this.interrupted(id, key);
    // A late browser acknowledgement cannot prove delivery to an aborted caller.
    const signal = getActiveRequestSignal();
    const lost = () => this.deliveryLost(id, key);
    if (signal?.aborted) return lost();
    const commit = () => {
      signal?.removeEventListener("abort", lost);
      this.settleInterruption(id, key);
    };
    const deferred = relayCompletion.getStore();
    if (deferred) {
      signal?.addEventListener("abort", lost, { once: true });
      deferred.push(commit);
    } else commit();
  }
}
