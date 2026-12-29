import type { Database } from "bun:sqlite";
import type { AppendAuditParams } from "../../contracts/interfaces";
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
         ORDER BY ts DESC, rowid DESC
         LIMIT ?`
      )
      .all(boundedLimit);

    return rows.map(mapAuditRow);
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
           WHERE rowid IN (SELECT rowid FROM audit_logs ORDER BY ts DESC, rowid DESC LIMIT -1 OFFSET 10000)`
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
