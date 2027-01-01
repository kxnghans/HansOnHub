import type { Database } from "bun:sqlite";
import type {
  AppendAuditParams,
  AuditCounts,
  AuditPageOptions,
  AuditPageResult,
} from "../../contracts/interfaces";
import type {
  AuditLogRecord,
  BlockedOriginSummary,
  ClientRecord,
  NodeSettings,
  OriginPolicyRecord,
  PrivacyExport,
  ProfileRecord,
  WriteApprovalRecord,
} from "../../contracts/types";
import type { ControlStore } from "../controls";
import {
  DATA_BOUNDARY_NOTE,
  mapAuditRow,
  nowIso,
  randomHex,
  safeOriginOrNull,
  sanitizeAuditField,
  type AuditLogRow,
} from "./shared";

export interface PrivacyExportDeps {
  getSettings: () => NodeSettings;
  listProfiles: () => ProfileRecord[];
  listClients: () => ClientRecord[];
  listPolicies: () => OriginPolicyRecord[];
  listApprovals: () => WriteApprovalRecord[];
}

export interface ScopedDiagnosticsQuery {
  clientId: string;
  profileIds: readonly string[];
  scope: "audit" | "recovery" | "watchdog";
  sinceMinutes?: number;
  sinceIso?: string;
  reasonCode?: string;
  limit?: number;
}

export interface ScopedDiagnosticRow {
  ts: string;
  profileId: string;
  action: string | null;
  origin: string | null;
  decision: string | null;
  reasonCode: string;
  opId: string | null;
  subcode: string | null;
  dispatchOutcome: string | null;
  elapsedMs: number | null;
}

function toHostOnlyOrigin(rawOrigin: string | null): string | null {
  if (!rawOrigin || !rawOrigin.trim()) return null;
  try {
    return new URL(rawOrigin).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** SQLite repository managing audit logs, blocked-origin telemetry, privacy export, and retention. */
export class AuditAndRecoveryRepository {
  constructor(
    private readonly db: Database,
    private readonly controls: ControlStore,
    private readonly exportDeps: PrivacyExportDeps
  ) {}

  loadBlocked(since: string): BlockedOriginSummary[] {
    this.db.run("DELETE FROM blocked_origins WHERE seen < ?", [since]);
    return this.db
      .query<{ summary: string }, []>("SELECT summary FROM blocked_origins ORDER BY seen")
      .all()
      .map((row) => JSON.parse(row.summary));
  }

  saveBlocked(entry: BlockedOriginSummary, since: string, cap: number): void {
    this.db.transaction(() => {
      this.db.run(
        "INSERT OR REPLACE INTO blocked_origins SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM clients WHERE id=?1 AND revoked_at IS NULL) AND EXISTS(SELECT 1 FROM profiles WHERE id=?2)",
        [entry.clientId, entry.profileId, entry.origin, entry.lastSeenAt, JSON.stringify(entry)]
      );
      this.db.run(
        "DELETE FROM blocked_origins WHERE seen < ? OR rowid IN (SELECT rowid FROM blocked_origins ORDER BY seen DESC,rowid DESC LIMIT -1 OFFSET ?)",
        [since, cap]
      );
    })();
  }

  clearBlocked(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    this.db.run(
      "DELETE FROM blocked_origins WHERE client=coalesce(?,client) AND profile=coalesce(?,profile) AND origin=coalesce(?,origin)",
      [filter?.clientId ?? null, filter?.profileId ?? null, filter?.origin ?? null]
    );
  }

  /**
   * Persist minimal audit metadata only.
   * Strips any URL path, query string, or credentials down to canonical origin (or null)
   * and scrubs action/reason fields against accidental secret leakage.
   */
  appendAudit(params: AppendAuditParams): AuditLogRecord {
    const id = `aud_${randomHex(8)}`;
    const ts = nowIso();
    const clientId = params.clientId ?? null;
    const profileId = params.profileId ?? null;
    const origin = safeOriginOrNull(params.origin);
    const action = sanitizeAuditField(params.action, "unknown");
    const reasonCode = sanitizeAuditField(params.reasonCode, "UNKNOWN");

    this.db
      .query(
        `INSERT INTO audit_logs (id, ts, client_id, profile_id, action, origin, decision, reason_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ts, clientId, profileId, action, origin, params.decision, reasonCode);

    return {
      id,
      ts,
      clientId,
      profileId,
      action,
      origin,
      decision: params.decision,
      reasonCode,
    };
  }

  listAudit(limit = 100): AuditLogRecord[] {
    const safeLimit = Number.isFinite(limit) ? limit : 100;
    const boundedLimit = Math.max(1, Math.min(1000, Math.floor(safeLimit)));
    const rows = this.db
      .query<AuditLogRow, [number]>(
        `SELECT id, ts, client_id, profile_id, action, origin, decision, reason_code
         FROM audit_logs
         ORDER BY ts DESC, id DESC
         LIMIT ?`
      )
      .all(boundedLimit);

    return rows.map(mapAuditRow);
  }

  /**
   * Bounded, strictly parameterized, read-only diagnostics query scoped to one caller `clientId`
   * and its explicitly permitted `profileIds`. Returns ONLY safe metadata columns with host-only
   * `origin` (zero raw SQL, zero DOM text, zero query strings, zero headers/cookies/secrets).
   */
  queryScopedDiagnostics(params: ScopedDiagnosticsQuery): ScopedDiagnosticRow[] {
    if (!params.clientId || params.profileIds.length === 0) {
      return [];
    }
    const rawLimit = params.limit ?? 25;
    const boundedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 25)));
    const safeSinceMinutes = Math.max(
      1,
      Math.min(43_200, Math.floor(Number.isFinite(params.sinceMinutes ?? 60) ? (params.sinceMinutes ?? 60) : 60)),
    );
    const sinceIso = params.sinceIso ?? new Date(Date.now() - safeSinceMinutes * 60_000).toISOString();
    if (params.reasonCode !== undefined && !/^[a-zA-Z0-9_.-]{1,80}$/.test(params.reasonCode)) {
      return [];
    }
    const reasonFilter = params.reasonCode ?? null;
    const profilesJson = JSON.stringify(params.profileIds);

    type RawDiagRow = {
      ts: string;
      profile_id: string;
      action: string | null;
      origin: string | null;
      decision: string | null;
      reason_code: string;
      op_id: string | null;
      subcode: string | null;
      dispatch_outcome: string | null;
      elapsed_ms: number | null;
    };

    const sql =
      params.scope === "recovery"
        ? `SELECT
             recorded_at AS ts,
             profile AS profile_id,
             action,
             origin,
             NULL AS decision,
             coalesce(subcode, state) AS reason_code,
             op_id,
             subcode,
             dispatch_outcome,
             NULL AS elapsed_ms
           FROM profile_ops
           WHERE client_id = ?
             AND recorded_at >= ?
             AND profile IN (SELECT value FROM json_each(?))
             AND (? IS NULL OR coalesce(subcode, state) = ?)
           ORDER BY recorded_at DESC, rowid DESC
           LIMIT ?`
        : params.scope === "watchdog"
          ? `SELECT
               ts,
               profile_id,
               action,
               origin,
               decision,
               reason_code,
               NULL AS op_id,
               NULL AS subcode,
               NULL AS dispatch_outcome,
               NULL AS elapsed_ms
             FROM audit_logs
             WHERE client_id = ?
               AND ts >= ?
               AND profile_id IN (SELECT value FROM json_each(?))
               AND reason_code IN ('CDP_OPERATION_TIMEOUT', 'CDP_CONNECT_TIMEOUT', 'WATCHDOG_RESTART', 'IDLE_RSS_THRESHOLD')
               AND (? IS NULL OR reason_code = ?)
             ORDER BY ts DESC, id DESC
             LIMIT ?`
          : `SELECT
               ts,
               profile_id,
               action,
               origin,
               decision,
               reason_code,
               NULL AS op_id,
               NULL AS subcode,
               NULL AS dispatch_outcome,
               NULL AS elapsed_ms
             FROM audit_logs
             WHERE client_id = ?
               AND ts >= ?
               AND profile_id IN (SELECT value FROM json_each(?))
               AND (? IS NULL OR reason_code = ?)
             ORDER BY ts DESC, id DESC
             LIMIT ?`;

    const rows = this.db
      .query<RawDiagRow, [string, string, string, string | null, string | null, number]>(sql)
      .all(params.clientId, sinceIso, profilesJson, reasonFilter, reasonFilter, boundedLimit);

    return rows.map((row) => ({
      ts: row.ts,
      profileId: row.profile_id,
      action: row.action && /^[a-zA-Z0-9_.-]{1,64}$/.test(row.action) ? row.action : null,
      origin: toHostOnlyOrigin(row.origin),
      decision: row.decision,
      reasonCode: /^[a-zA-Z0-9_.-]{1,80}$/.test(row.reason_code) ? row.reason_code : "UNKNOWN",
      opId: row.op_id,
      subcode: row.subcode && /^[a-zA-Z0-9_.-]{1,80}$/.test(row.subcode) ? row.subcode : null,
      dispatchOutcome:
        row.dispatch_outcome && /^[a-zA-Z0-9_.-]{1,80}$/.test(row.dispatch_outcome)
          ? row.dispatch_outcome
          : null,
      elapsedMs: typeof row.elapsed_ms === "number" && Number.isFinite(row.elapsed_ms) ? row.elapsed_ms : null,
    }));
  }

  /**
   * Keyset-paginated audit query backed by `idx_audit_logs_ts_id (ts DESC, id DESC)`.
   * Uses row-value comparison `(ts, id) < (?, ?)` and `LIMIT N + 1` so pagination stays
   * O(log N + pageSize) with zero OFFSET scanning and zero COUNT(*) full scans.
   */
  listAuditPage(options: AuditPageOptions = {}): AuditPageResult {
    const rawLimit = options.limit ?? 50;
    const safeLimit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(safeLimit)));

    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (options.decision === "allowed") {
      clauses.push("decision = 'allow'");
    } else if (options.decision === "pending") {
      clauses.push("decision = 'pending_approval'");
    } else if (options.decision === "blocked") {
      clauses.push("decision IN ('deny', 'error')");
    }

    if (options.beforeTs && options.beforeId) {
      clauses.push("(ts, id) < (?, ?)");
      params.push(options.beforeTs, options.beforeId);
    } else if (options.beforeTs) {
      clauses.push("ts < ?");
      params.push(options.beforeTs);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(boundedLimit + 1);

    const rows = this.db
      .query<AuditLogRow, Array<string | number>>(
        `SELECT id, ts, client_id, profile_id, action, origin, decision, reason_code
         FROM audit_logs
         ${whereSql}
         ORDER BY ts DESC, id DESC
         LIMIT ?`
      )
      .all(...params);

    const hasMore = rows.length > boundedLimit;
    const pageRows = hasMore ? rows.slice(0, boundedLimit) : rows;
    const auditLogs = pageRows.map(mapAuditRow);
    const tail = auditLogs.length > 0 ? auditLogs[auditLogs.length - 1] : undefined;

    return {
      auditLogs,
      nextCursor: hasMore && tail ? { ts: tail.ts, id: tail.id } : null,
      hasMore,
    };
  }

  /**
   * Fast single-pass count per decision bucket over the bounded local `audit_logs` table
   * (<= 10,000 rows, < 2ms) so Portal displays exact totals up to 999 and compact totals above.
   */
  countAuditByDecision(): AuditCounts {
    const rows = this.db
      .query<{ decision: string; count: number }, []>(
        `SELECT decision, COUNT(*) AS count FROM audit_logs GROUP BY decision`
      )
      .all();

    let allowed = 0;
    let pending = 0;
    let blocked = 0;
    let all = 0;
    for (const row of rows) {
      const n = Number(row.count) || 0;
      all += n;
      if (row.decision === "allow") allowed += n;
      else if (row.decision === "pending_approval") pending += n;
      else if (row.decision === "deny" || row.decision === "error") blocked += n;
    }
    return { all, allowed, pending, blocked };
  }

  exportPrivacyData(homeDir: string): PrivacyExport {
    return {
      exportedAt: nowIso(),
      homeDir,
      settings: this.exportDeps.getSettings(),
      profiles: this.exportDeps.listProfiles(),
      clients: this.exportDeps.listClients(),
      policies: this.exportDeps.listPolicies(),
      approvals: this.exportDeps.listApprovals(),
      auditLogs: this.listAudit(1000),
      dataBoundaryNote: DATA_BOUNDARY_NOTE,
    };
  }

  resetGuestData(): void {
    const resetTx = this.db.transaction(() => {
      this.db.exec("DELETE FROM setting_change_requests;");
      this.db.exec("DELETE FROM policy_change_requests;");
      this.db.exec("DELETE FROM policy_cascade_rules;");
      this.db.exec("DELETE FROM agent_tabs;");
      this.db.exec("DELETE FROM workflows;");
      this.db.exec("DELETE FROM write_approvals;");
      this.db.exec("DELETE FROM origin_policies;");
      this.db.exec("DELETE FROM audit_logs;");
      this.db.exec("DELETE FROM clients;");
      this.db.exec("DELETE FROM profiles;");
      this.controls.save(this.controls.read().revision, {
        hub: {},
        node: {},
        profiles: {},
        advanced: [],
        grants: [],
      });
      this.db
        .query(
          `UPDATE node_settings
           SET telemetry_enabled = 0, keep_awake = 0, paused = 0, agent_auto_approve = 0, agent_auto_approve_expires_at = NULL, default_action_rules_json = '{}', updated_at = ?
           WHERE id = 1`
        )
        .run(nowIso());
    });

    resetTx();
  }

  /**
   * Mark overdue pending requests as `expired` and prune decided/expired history older than `retentionDays`.
   * Keeps recent expired audit history visible while preventing unbounded table growth.
   */
  pruneExpiredRequests(retentionDays = 14): {
    expiredCount: number;
    prunedCount: number;
  } {
    const now = nowIso();
    const safeDays = Math.max(1, Math.min(Math.floor(retentionDays), 90));
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();

    const sweepTx = this.db.transaction(() => {
      const expA = this.db
        .query(
          `UPDATE write_approvals SET status = 'expired'
           WHERE status IN ('pending', 'approved') AND expires_at <= ?`
        )
        .run(now).changes;
      const expP = this.db
        .query(
          `UPDATE policy_change_requests SET status = 'expired'
           WHERE status = 'pending' AND expires_at <= ?`
        )
        .run(now).changes;
      const expS = this.db
        .query(
          `UPDATE setting_change_requests SET status = 'expired'
           WHERE status = 'pending' AND expires_at <= ?`
        )
        .run(now).changes;

      const delA = this.db
        .query(
          `DELETE FROM write_approvals
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      const delP = this.db
        .query(
          `DELETE FROM policy_change_requests
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      const delS = this.db
        .query(
          `DELETE FROM setting_change_requests
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      // Cap audit_logs retention so long-running always-on daemons do not grow SQLite unbounded.
      const delAuditAge = this.db
        .query(`DELETE FROM audit_logs WHERE ts < ?`)
        .run(cutoff).changes;
      const delAuditCap = this.db
        .query(
          `DELETE FROM audit_logs
           WHERE rowid IN (SELECT rowid FROM audit_logs ORDER BY ts DESC, id DESC LIMIT -1 OFFSET 10000)`
        )
        .run().changes;

      return {
        expiredCount: expA + expP + expS,
        prunedCount: delA + delP + delS + delAuditAge + delAuditCap,
      };
    });

    return sweepTx();
  }

  /** Reclaim WAL pages during idle periods without blocking active traffic. */
  checkpointWal(): void {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Best-effort WAL maintenance only.
    }
  }
}
