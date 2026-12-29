import type { Database } from "bun:sqlite";
import type { CreateApprovalParams } from "../../contracts/interfaces";
import {
  HansonError,
  InteractActionTypeSchema,
  parseCanonicalOrigin,
} from "../../contracts/schemas";
import type {
  ApprovalDecision,
  InteractActionType,
  OriginPolicyRecord,
  WriteApprovalRecord,
} from "../../contracts/types";
import { redactSensitiveValue } from "../redaction";
import type { ClientsRepository } from "./clients-repo";
import type { PoliciesRepository } from "./policies-repo";
import type { ProfilesRepository } from "./profiles-repo";
import {
  DEFAULT_APPROVAL_TTL_SECONDS,
  MAX_APPROVAL_TTL_SECONDS,
  MAX_TARGET_SUMMARY_LENGTH,
  mapApprovalRow,
  nowIso,
  randomHex,
  safeOriginOrNull,
  type WriteApprovalRow,
} from "./shared";

/** SQLite repository managing single-use write approvals and remembered recurring workflows. */
export class ApprovalsRepository {
  constructor(
    private readonly db: Database,
    private readonly profiles: ProfilesRepository,
    private readonly clients: ClientsRepository,
    private readonly policies: PoliciesRepository
  ) {}

  /** Mark past-due pending or approved write approvals as expired before reading or deciding. */
  private expireStaleApprovals(now: string): void {
    this.db
      .query(
        `UPDATE write_approvals
         SET status = 'expired'
         WHERE status IN ('pending', 'approved') AND expires_at <= ?`
      )
      .run(now);
  }

  listApprovals(filter?: {
    status?: WriteApprovalRecord["status"];
    clientId?: string;
  }): WriteApprovalRecord[] {
    this.expireStaleApprovals(nowIso());

    const conditions: string[] = [];
    const params: string[] = [];

    if (filter?.status) {
      conditions.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.clientId) {
      conditions.push("client_id = ?");
      params.push(filter.clientId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .query<WriteApprovalRow, string[]>(
        `SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
                status, created_at, expires_at, decided_at, consumed_at
         FROM write_approvals
         ${whereClause}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map(mapApprovalRow);
  }

  getApproval(approvalId: string): WriteApprovalRecord | null {
    this.expireStaleApprovals(nowIso());

    const row = this.db
      .query<WriteApprovalRow, [string]>(
        `SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
                status, created_at, expires_at, decided_at, consumed_at
         FROM write_approvals
         WHERE id = ?`
      )
      .get(approvalId);

    return row ? mapApprovalRow(row) : null;
  }

  createApproval(params: CreateApprovalParams): WriteApprovalRecord {
    const client = this.clients.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    const profile = this.profiles.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }

    const canonicalOrigin = parseCanonicalOrigin(params.origin);
    const parsedAction = InteractActionTypeSchema.safeParse(params.actionType);
    if (!parsedAction.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interaction actionType");
    }

    const targetHash = params.targetHash.trim();
    if (!targetHash) {
      throw new HansonError("VALIDATION_ERROR", "Approval targetHash is required");
    }

    const ttlSeconds = params.ttlSeconds ?? DEFAULT_APPROVAL_TTL_SECONDS;
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_APPROVAL_TTL_SECONDS) {
      throw new HansonError("VALIDATION_ERROR", "Approval ttlSeconds must be between 1 and 86400");
    }

    // Redact and bound target summaries so operator queues never store raw secrets or large payloads.
    const sanitizedSummary =
      redactSensitiveValue(params.targetSummary).trim().slice(0, MAX_TARGET_SUMMARY_LENGTH) ||
      parsedAction.data;

    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlSeconds * 1000).toISOString();
    const id = `apr_${randomHex(8)}`;

    this.db
      .query(
        `INSERT INTO write_approvals
          (id, client_id, profile_id, origin, action_type, target_summary, target_hash,
           status, created_at, expires_at, decided_at, consumed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL)`
      )
      .run(
        id,
        params.clientId,
        profile.id,
        canonicalOrigin,
        parsedAction.data,
        sanitizedSummary,
        targetHash,
        createdAt,
        expiresAt
      );

    return {
      id,
      clientId: params.clientId,
      profileId: profile.id,
      origin: canonicalOrigin,
      actionType: parsedAction.data,
      targetSummary: sanitizedSummary,
      targetHash,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
      consumedAt: null,
    };
  }

  // Migration 0007 prunes obsolete rows on policy writes. Still require the exact
  // version, origin and target on every read, independently of that cleanup.
  remembers(policy: OriginPolicyRecord, origin: string, target: string): boolean {
    return !!this.db
      .query("SELECT 1 FROM workflows WHERE policy=? AND version=? AND origin=? AND target=?")
      .get(policy.id, policy.updatedAt, origin, target);
  }

  rememberWorkflow(id: string): WriteApprovalRecord {
    return this.db
      .transaction(() => {
        const item = this.getApproval(id);
        if (
          !item ||
          !["capture_download", "upload_file", "select", "fill"].includes(item.actionType) ||
          item.targetSummary.includes("[redacted]") ||
          item.targetSummary.includes("@e")
        ) {
          throw new HansonError(
            "APPROVAL_INVALID",
            "Use a stable, non-sensitive target for a recurring workflow."
          );
        }
        const policy = this.policies.getActivePolicy(item.clientId, item.profileId, item.origin);
        if (!policy || policy.grantedBy === "agent" || this.profiles.getProfile(item.profileId)?.isProtected) {
          throw new HansonError("FORBIDDEN", "This site requires individual approval.");
        }
        const approved = this.decideApproval(id, "approved");
        this.db.run("INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)", [
          policy.id,
          policy.updatedAt,
          item.origin,
          item.targetHash,
        ]);
        return approved;
      })
      .immediate();
  }

  decideApproval(approvalId: string, decision: ApprovalDecision): WriteApprovalRecord {
    const now = nowIso();
    this.expireStaleApprovals(now);

    const result = this.db
      .query(
        `UPDATE write_approvals
         SET status = ?, decided_at = ?
         WHERE id = ? AND status = 'pending' AND expires_at > ?`
      )
      .run(decision, now, approvalId, now);

    const updated = this.getApproval(approvalId);
    if (result.changes === 0) {
      if (!updated) {
        throw new HansonError("APPROVAL_INVALID", `Approval '${approvalId}' not found`);
      }
      throw new HansonError(
        "APPROVAL_INVALID",
        `Approval '${approvalId}' cannot be decided in status '${updated.status}'`
      );
    }

    if (!updated) {
      throw new HansonError("INTERNAL_ERROR", "Approval disappeared after update");
    }
    return updated;
  }

  /**
   * Atomically consume a single-use approved write request.
   * Binds execution to exact client, profile, origin, actionType, targetHash, and unexpired window
   * in one conditional SQL UPDATE so concurrent or repeated replays always return null.
   */
  consumeApproval(params: {
    approvalId: string;
    clientId: string;
    profileId: string;
    origin: string;
    actionType: InteractActionType;
    targetHash: string;
  }): WriteApprovalRecord | null {
    const canonicalOrigin = safeOriginOrNull(params.origin);
    if (!canonicalOrigin) {
      return null;
    }

    const now = nowIso();
    const result = this.db
      .query(
        `UPDATE write_approvals
         SET status = 'consumed', consumed_at = ?
         WHERE id = ?
           AND status = 'approved'
           AND client_id = ?
           AND profile_id = ?
           AND origin = ?
           AND action_type = ?
           AND target_hash = ?
           AND expires_at > ?`
      )
      .run(
        now,
        params.approvalId,
        params.clientId,
        params.profileId,
        canonicalOrigin,
        params.actionType,
        params.targetHash,
        now
      );

    if (result.changes !== 1) {
      return null;
    }

    return this.getApproval(params.approvalId);
  }
}
