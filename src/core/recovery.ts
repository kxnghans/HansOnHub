import { importRecovery, profileRuntimeSql } from "./migrations/profile-runtime";
import { createHash } from "node:crypto";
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
    db.transaction(() => {
      // Standalone Recovery instances can also open pre-migration databases.
      if (!db.query("SELECT 1 FROM sqlite_master WHERE name='profile_ops'").get()) {
        db.exec(profileRuntimeSql);
        importRecovery(db);
      }
      for (const row of db.query<{ profile: string; op_id: string }, []>(
        "SELECT profile, op_id FROM profile_ops WHERE state='in_flight' AND ask IS NOT NULL",
      ).all()) this.deliveryLost(row.profile, row.op_id);
    })();
  }

  private deliveryLost(id: string, key: string) {
    const row = this.db.query<{ ask: number; client_id: string; tab_id: string | null; origin: string; action: string; recorded_at: string }, [string, string]>(
      "SELECT * FROM profile_ops WHERE profile=? AND op_id=? AND state='in_flight' AND ask IS NOT NULL",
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
    this.db.run(`INSERT INTO profile_runtime_state(profile, revision) VALUES (?,1)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1`, [id]);
  }

  public getRevision(id: string): number {
    return this.db.query<{revision: number}, [string]>(
      "SELECT revision FROM profile_runtime_state WHERE profile=?",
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
    return this.db.transaction(() => {
      this.db.run(
        `INSERT INTO profile_ops
          (op_id,profile,client_id,tab_id,origin,action,state,ask,subcode,dispatch_outcome,recorded_at)
         VALUES (?,?,?,?,?,?,'fenced',1,?,?,?)
         ON CONFLICT(op_id) DO UPDATE SET state='fenced',ask=1,subcode=excluded.subcode,
           dispatch_outcome=excluded.dispatch_outcome,recorded_at=excluded.recorded_at
         WHERE profile=excluded.profile AND client_id=excluded.client_id AND state='in_flight'`,
        [opId, id, op.clientId, op.tabId ?? null, op.origin, safeAction, op.subcode, op.dispatchOutcome, recordedAt],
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
      this.interrupted(id, opId);
      return fenced;
    })();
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
        "SELECT op_id, client_id, tab_id, origin, action, NULL as target, subcode, dispatch_outcome, recorded_at FROM profile_ops WHERE profile=? AND state='fenced' ORDER BY recorded_at ASC, rowid ASC",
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
    return this.db.transaction(() => {
      const res = this.db.query("DELETE FROM profile_ops WHERE profile=? AND op_id=? AND state='fenced'").run(id, opId);
      if (res.changes) this.bumpRevision(id);
      return !!res.changes;
    })();
  }

  public recordInterruptedAction(id: string, fact: InterruptedActionFact): void {
    this.db.run(`INSERT INTO profile_runtime_state(profile,revision,last_fact_json) VALUES (?,1,?)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1,last_fact_json=excluded.last_fact_json`,
      [id, JSON.stringify({ ...fact, targetSummary: null })]);
  }

  public getLastInterruptedAction(id: string): InterruptedActionFact | null {
    const row = this.db.query<{last_fact_json: string | null}, [string]>(
      "SELECT last_fact_json FROM profile_runtime_state WHERE profile=?",
    ).get(id);
    return row?.last_fact_json ? JSON.parse(row.last_fact_json) : null;
  }

  settleInterruption(id: string, opId: string) {
    this.interrupted(id, opId);
    this.db.run("DELETE FROM profile_ops WHERE profile=? AND op_id=? AND state='in_flight'", [id, opId]);
  }

  public diagnostics(clientId: string, profiles: string[], scope: "audit" | "recovery" | "watchdog",
    since: string, limit: number, reasonCode?: string) {
    if (!profiles.length) return [];
    const query = scope === "recovery"
      ? `SELECT recorded_at AS timestamp,profile AS profileId,action,coalesce(subcode,state) AS reasonCode,
           op_id AS opId,state FROM profile_ops WHERE client_id=? AND recorded_at>=?
           AND profile IN (SELECT value FROM json_each(?))`
      : `SELECT ts AS timestamp,profile_id AS profileId,action,reason_code AS reasonCode,decision
           FROM audit_logs WHERE client_id=? AND ts>=? AND profile_id IN (SELECT value FROM json_each(?))
           ${scope === "watchdog" ? "AND reason_code IN ('CDP_OPERATION_TIMEOUT','CDP_CONNECT_TIMEOUT')" : ""}`;
    const rows = this.db.query<{ timestamp: string; profileId: string; action: string | null; reasonCode: string;
      opId?: string; state?: string; decision?: string }, [string,string,string,string|null,string|null,number]>(
      `SELECT * FROM (${query}) WHERE (? IS NULL OR reasonCode=?)
       ORDER BY timestamp DESC LIMIT ?`).all(clientId, since, JSON.stringify(profiles), reasonCode ?? null,
        reasonCode ?? null, Math.min(200, Math.max(1, limit)));
    return rows.map(row => ({ ...row,
      action: row.action && /^[a-zA-Z0-9_.-]{1,64}$/.test(row.action) ? row.action : null,
      reasonCode: /^[a-zA-Z0-9_.-]{1,80}$/.test(row.reasonCode) ? row.reasonCode : "UNKNOWN" }));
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
    const snapshot = buildProfileRuntimeState(id, 0, this.listFencedOps(id), this.getLastInterruptedAction(id), context);
    const hash = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
    this.db.run(`INSERT INTO profile_runtime_state(profile,revision,projection_hash,auth_facts_json) VALUES (?,1,?,?)
      ON CONFLICT(profile) DO UPDATE SET revision=revision+1,projection_hash=excluded.projection_hash,
        auth_facts_json=excluded.auth_facts_json WHERE projection_hash IS NOT excluded.projection_hash`,
      [id, hash, context?.authFacts ? JSON.stringify(context.authFacts) : null]);
    return { ...snapshot, revision: this.getRevision(id) };
  }

  state(id: string) {
    const row = this.db.query<{ control_json: string | null; op_id: string | null; client_id: string | null;
      origin: string | null; action: string | null; recorded_at: string | null }, [string]>(
      `SELECT s.control_json,o.op_id,o.client_id,o.origin,o.action,o.recorded_at FROM (SELECT ? AS id) p
        LEFT JOIN profile_runtime_state s ON s.profile=p.id
        LEFT JOIN profile_ops o ON o.profile=p.id AND o.state='in_flight'
        ORDER BY o.recorded_at DESC,o.rowid DESC LIMIT 1`).get(id);
    const control = row?.control_json ? JSON.parse(row.control_json) as { origin: string | null; pausedAt: string | null } : null;
    return { paused: !!control, pending: row?.op_id ?? null, owner: row?.client_id ?? null,
      origin: row?.origin ?? control?.origin ?? null, action: row?.action ?? null,
      targetSummary: null, recordedAt: row?.recorded_at ?? null, pausedAt: control?.pausedAt ?? null };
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
    this.db.run(`INSERT INTO profile_runtime_state(profile,control_json) VALUES (?,json_object('origin',?,'pausedAt',?))
      ON CONFLICT(profile) DO UPDATE SET control_json=json_set(excluded.control_json,'$.pausedAt',
        coalesce(json_extract(control_json,'$.pausedAt'),json_extract(excluded.control_json,'$.pausedAt')))`,
      [id, origin ?? null, new Date().toISOString()]);
  }

  resume(id: string, pending: string | null) {
    this.db.transaction(() => {
      const state = this.state(id);
      if (!state.paused || state.pending !== pending)
        throw new HansonError("UNKNOWN_OUTCOME", "Review the latest operation before resuming.");
      if (pending) this.settleInterruption(id, pending);
      this.releasePause(id);
    }).immediate();
  }

  releasePause(id: string): boolean {
    return this.db.query("UPDATE profile_runtime_state SET control_json=NULL WHERE profile=? AND control_json IS NOT NULL")
      .run(id).changes > 0;
  }

  clearOrphanedPauses(): string[] {
    return this.db.query<{ profile: string }, []>("UPDATE profile_runtime_state SET control_json=NULL WHERE control_json IS NOT NULL RETURNING profile")
      .all().map(row => row.profile);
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
    this.db.transaction(() => {
      const state = this.state(id);
      if (state.paused) throw new HansonError("PROFILE_PAUSED",
        `Profile "${id}" is paused for operator takeover. Resume from the Control Portal or run \`hansonhub profile resume ${id}\`.`);
      if (state.pending && state.owner !== owner && meta?.ask === undefined)
        throw new HansonError("UNKNOWN_OUTCOME", "Check the previous write before continuing.");
      // Untiered legacy advisories are superseded only by the same caller.
      // Keep every explicit Ask review and every dispatch awaiting relay delivery.
      if (state.pending && state.owner === owner) {
        this.db.run("DELETE FROM profile_ops WHERE profile=? AND client_id=? AND state='in_flight' AND ask IS NULL",
          [id, owner]);
      }
      this.db.run(`INSERT INTO profile_ops(op_id,profile,client_id,tab_id,origin,action,state,ask,recorded_at)
        VALUES (?,?,?,?,?,?,'in_flight',?,?)`, [key, id, owner, meta?.tabId ?? null, origin, safeAction,
          meta?.ask === undefined ? null : Number(meta.ask), new Date().toISOString()]);
    }).immediate();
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

export function buildProfileRuntimeState(
  profileId: string, revision: number, fencedOps: FencedOperation[],
  lastInterruptedAction: InterruptedActionFact | null, context?: Parameters<Recovery["getRuntimeState"]>[1],
): ProfileRuntimeState {
  return {
    schemaVersion: 1, profileId, revision,
    ...(context?.activePageId ? { activePageId: context.activePageId } : {}),
    globalPause: context?.globalPause ?? { local: false, remote: false, pausedAt: null },
    control: context?.control ?? null, watchers: context?.watchers ?? [],
    fencedOps, lastInterruptedAction,
    ...(context?.authFacts ? { authFacts: context.authFacts } : {}),
  };
}
