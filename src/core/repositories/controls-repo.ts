import type { Database } from "bun:sqlite";
import { resolveControls } from "../../contracts/controls";
import { matchesPolicyOrigin, parsePolicyOrigin } from "../../contracts/origin-scope";
import {
  evaluatePolicyCascade,
  type PolicyChangeRequestRecord,
  type PolicyChangeRequestStatus,
  type SettingChangeRequestRecord,
  type SettingChangeTarget,
} from "../../contracts/policy-cascade";
import { ActionRuleMapSchema, HansonError } from "../../contracts/schemas";
import type {
  ActionCategory,
  ActionRuleMap,
  InteractMode,
  NodeSettings,
  PermissionTier,
} from "../../contracts/types";
import type { ControlStore } from "../controls";
import type { ClientsRepository } from "./clients-repo";
import type { PoliciesRepository } from "./policies-repo";
import type { ProfilesRepository } from "./profiles-repo";
import { nowIso, parseActionRulesJson, randomHex, type NodeSettingsRow } from "./shared";

/** SQLite repository managing node settings, pause controls, and out-of-band change proposals. */
export class ControlsRepository {
  constructor(
    private readonly db: Database,
    private readonly controls: ControlStore,
    private readonly profiles: ProfilesRepository,
    private readonly clients: ClientsRepository,
    private readonly getPoliciesRepo: () => PoliciesRepository
  ) {}

  getSettings(): NodeSettings {
    const row = this.db
      .query<NodeSettingsRow, []>(
        `SELECT telemetry_enabled, keep_awake, paused, remote_paused, agent_auto_approve, agent_auto_approve_expires_at, headless_mode, default_action_rules_json, updated_at
         FROM node_settings
         WHERE id = 1`
      )
      .get();

    if (!row) {
      const updatedAt = nowIso();
      this.db
        .query(
          `INSERT OR IGNORE INTO node_settings (id, telemetry_enabled, keep_awake, paused, headless_mode, default_action_rules_json, updated_at)
           VALUES (1, 0, 0, 0, 1, '{}', ?)`
        )
        .run(updatedAt);
      return {
        telemetryEnabled: false,
        keepAwake: false,
        paused: false,
        agentAutoApprove: false,
        agentAutoApproveExpiresAt: null,
        headlessMode: true,
        defaultActionRules: {},
        updatedAt,
      };
    }

    return {
      telemetryEnabled: row.telemetry_enabled === 1,
      keepAwake: row.keep_awake === 1,
      paused: row.paused === 1 || row.remote_paused === 1,
      localPaused: row.paused === 1,
      remotePaused: row.remote_paused === 1,
      agentAutoApprove: row.agent_auto_approve === 1,
      agentAutoApproveExpiresAt: row.agent_auto_approve_expires_at,
      headlessMode: row.headless_mode !== 0,
      defaultActionRules: parseActionRulesJson(row.default_action_rules_json),
      updatedAt: row.updated_at,
    };
  }

  setAgentControls(enabled: boolean, expiresAt: string | null): NodeSettings {
    const expiry = expiresAt === null ? null : new Date(expiresAt).toISOString();
    const current = this.getSettings();
    if (current.agentAutoApprove === enabled && current.agentAutoApproveExpiresAt === expiry) {
      return current;
    }
    this.db
      .query(
        `UPDATE node_settings SET agent_auto_approve = ?, agent_auto_approve_expires_at = ?,
         updated_at = ? WHERE id = 1`
      )
      .run(enabled ? 1 : 0, expiry, nowIso());
    return this.getSettings();
  }

  setHeadlessMode(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    if (current.headlessMode === enabled) return current;
    this.db
      .query(`UPDATE node_settings SET headless_mode = ?, updated_at = ? WHERE id = 1`)
      .run(enabled ? 1 : 0, nowIso());
    return this.getSettings();
  }

  setTelemetryEnabled(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    const updatedAt = nowIso();
    const flag = enabled ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET telemetry_enabled = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(flag, updatedAt);

    return { ...current, telemetryEnabled: enabled, updatedAt };
  }

  getKeepAwake(): boolean {
    return this.getSettings().keepAwake === true;
  }

  setKeepAwake(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    const updatedAt = nowIso();
    const flag = enabled ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET keep_awake = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(flag, updatedAt);

    return { ...current, keepAwake: enabled, updatedAt };
  }

  getPaused(): boolean {
    return this.getSettings().paused === true;
  }

  setPaused(paused: boolean): NodeSettings {
    const updatedAt = nowIso();
    const flag = paused ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET paused = ?, updated_at = ?,
             agent_auto_approve = CASE WHEN ? = 1 AND agent_auto_approve_expires_at IS NULL
                                       THEN 0 ELSE agent_auto_approve END
         WHERE id = 1`
      )
      .run(flag, updatedAt, flag);

    this.controls.notify();
    return this.getSettings();
  }

  // A hosted resume can only release a pause set by that account.
  setRemotePaused(paused: boolean): void {
    this.db
      .query("UPDATE node_settings SET remote_paused = ?, updated_at = ? WHERE id = 1")
      .run(paused ? 1 : 0, nowIso());
    this.controls.notify();
  }

  getDefaultActionRules(): ActionRuleMap {
    return this.getSettings().defaultActionRules ?? {};
  }

  setDefaultActionRules(rules: ActionRuleMap): NodeSettings {
    const parsed = ActionRuleMapSchema.safeParse(rules);
    if (!parsed.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid defaultActionRules map");
    }

    const current = this.getSettings();
    const updatedAt = nowIso();

    this.db
      .query(
        `UPDATE node_settings
         SET default_action_rules_json = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(JSON.stringify(parsed.data), updatedAt);

    return { ...current, defaultActionRules: parsed.data, updatedAt };
  }

  quarantineProposal(kind: "policy" | "setting", id: string, reason: string): void {
    const table = kind === "policy" ? "policy_change_requests" : "setting_change_requests";
    this.db
      .query(`UPDATE ${table} SET cloud_quarantined_at = ?, cloud_quarantine_reason = ? WHERE id = ?`)
      .run(nowIso(), reason, id);
  }

  listPolicyChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): PolicyChangeRequestRecord[] {
    const now = nowIso();
    this.db
      .query(
        `UPDATE policy_change_requests
         SET status = 'expired'
         WHERE status = 'pending' AND expires_at <= ?`
      )
      .run(now);

    const where = [filter?.status && "status = ?", filter?.forUpload && "cloud_quarantined_at IS NULL"]
      .filter(Boolean)
      .join(" AND ");
    const params = filter?.status ? [filter.status] : [];
    const rows = this.db
      .query<
        {
          id: string;
          node_id: string | null;
          client_id: string;
          profile_id: string;
          origin: string;
          action_category: ActionCategory | null;
          requested_tier: PermissionTier;
          reason: string;
          status: PolicyChangeRequestStatus;
          created_at: string;
          expires_at: string;
          decided_at: string | null;
        },
        string[]
      >(
        `SELECT id, node_id, client_id, profile_id, origin, action_category,
                requested_tier, reason, status, created_at, expires_at, decided_at
         FROM policy_change_requests
         ${where ? "WHERE " + where : ""}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map((row) => ({
      id: row.id,
      nodeId: row.node_id,
      clientId: row.client_id,
      profileId: row.profile_id,
      origin: row.origin,
      actionCategory: row.action_category,
      requestedTier: row.requested_tier,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
    }));
  }

  createPolicyChangeRequest(params: {
    clientId: string;
    profileId: string;
    origin: string;
    actionCategory?: ActionCategory | null;
    requestedTier: PermissionTier;
    reason: string;
    ttlSeconds?: number;
    nodeId?: string | null;
  }): PolicyChangeRequestRecord {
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
    const canonicalOrigin = parsePolicyOrigin(params.origin);
    const id = `pcr_${randomHex(8)}`;
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const ttlMs = Math.max(60, Math.min(86_400, params.ttlSeconds ?? 3600)) * 1000;
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    const cleanReason = params.reason.trim().slice(0, 240);

    this.db
      .query(
        `INSERT INTO policy_change_requests
          (id, node_id, client_id, profile_id, origin, action_category, requested_tier, reason, status, created_at, expires_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`
      )
      .run(
        id,
        params.nodeId ?? null,
        client.id,
        profile.id,
        canonicalOrigin,
        params.actionCategory ?? null,
        params.requestedTier,
        cleanReason,
        createdAt,
        expiresAt
      );

    return {
      id,
      nodeId: params.nodeId ?? null,
      clientId: client.id,
      profileId: profile.id,
      origin: canonicalOrigin,
      actionCategory: params.actionCategory ?? null,
      requestedTier: params.requestedTier,
      reason: cleanReason,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
    };
  }

  decidePolicyChangeRequest(
    requestId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier,
    source?: "elicitation"
  ): PolicyChangeRequestRecord {
    const policies = this.getPoliciesRepo();
    const decideTx = this.db.transaction((): PolicyChangeRequestRecord => {
      const now = nowIso();
      this.db
        .query(
          `UPDATE policy_change_requests
           SET status = 'expired'
           WHERE id = ? AND status = 'pending' AND expires_at <= ?`
        )
        .run(requestId, now);

      const row = this.db
        .query<
          {
            id: string;
            node_id: string | null;
            client_id: string;
            profile_id: string;
            origin: string;
            action_category: ActionCategory | null;
            requested_tier: PermissionTier;
            reason: string;
            status: PolicyChangeRequestStatus;
            created_at: string;
            expires_at: string;
            decided_at: string | null;
          },
          [string]
        >(
          `SELECT id, node_id, client_id, profile_id, origin, action_category,
                  requested_tier, reason, status, created_at, expires_at, decided_at
           FROM policy_change_requests WHERE id = ?`
        )
        .get(requestId);

      if (!row) {
        throw new HansonError("POLICY_NOT_FOUND", `Policy change request '${requestId}' not found`);
      }
      if (row.status !== "pending") {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Policy change request '${requestId}' is already '${row.status}'`
        );
      }

      if (decision === "approved") {
        const client = this.clients.getClient(row.client_id);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("UNAUTHORIZED", "Proposing client has been revoked or removed");
        }
        if (source === "elicitation") {
          // Recheck after the chat round trip, under the same write lock as the grant.
          const profile = this.profiles.getProfile(row.profile_id);
          const defaults = this.getDefaultActionRules();
          const controls = this.controls.read().controls;
          const resolved = resolveControls(controls, {
            origin: row.origin,
            profileId: row.profile_id,
            clientId: client.id,
          });
          const optOutVisible =
            profile?.isProtected === false &&
            defaults.read !== "block" &&
            !resolved.strictMode &&
            resolved.read;
          const visible =
            optOutVisible ||
            policies
              .listPolicies({ clientId: client.id, profileId: row.profile_id, activeOnly: true })
              .some((policy) => policy.readAllowed || policy.interactMode !== "deny");
          const rules = policies.listPolicyCascadeRules({ activeOnly: true });
          const targetAction = row.action_category ?? "read";
          const wildcardOverlapBlocked =
            !row.action_category &&
            row.origin.includes("://*.") &&
            rules.some(
              (rule) =>
                rule.tier === "block" &&
                (rule.profileId === null || rule.profileId === row.profile_id) &&
                (rule.actionCategory === null || rule.actionCategory === "read") &&
                rule.origin !== null &&
                matchesPolicyOrigin(row.origin, rule.origin)
            );
          const blocked =
            defaults[targetAction] === "block" ||
            evaluatePolicyCascade(rules, {
              profileId: row.profile_id,
              origin: row.origin,
              actionCategory: targetAction,
            }).tier === "block" ||
            wildcardOverlapBlocked;
          if (
            controls.clients?.[client.id]?.disabled ||
            !visible ||
            profile?.isProtected !== false ||
            this.getPaused() ||
            blocked
          ) {
            throw new HansonError("FORBIDDEN", "Inline approval is unavailable for this request");
          }
        }
      }

      this.db
        .query(
          `UPDATE policy_change_requests
           SET status = ?, decided_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(decision, now, requestId);

      // Only the explicit operator decision can override the requested tier.
      if (decision === "approved") {
        const effectiveTier: PermissionTier = grantedTier ?? row.requested_tier;
        const existing = policies.getActivePolicy(row.client_id, row.profile_id, row.origin);
        if (row.action_category) {
          const mergedRules: ActionRuleMap = {
            ...(existing?.actionRules ?? {}),
            [row.action_category]: effectiveTier,
          };
          policies.upsertPolicy({
            clientId: row.client_id,
            profileId: row.profile_id,
            origin: row.origin,
            readAllowed: existing ? existing.readAllowed : effectiveTier !== "block",
            interactMode: existing?.interactMode ?? "approve",
            actionRules: mergedRules,
            expiresAt: existing?.expiresAt ?? null,
          });
        } else {
          const interactMode: InteractMode =
            effectiveTier === "auto"
              ? "allow"
              : effectiveTier === "ask"
                ? "approve"
                : "deny";
          policies.upsertPolicy({
            clientId: row.client_id,
            profileId: row.profile_id,
            origin: row.origin,
            readAllowed: effectiveTier !== "block",
            interactMode,
            actionRules: existing?.actionRules,
            expiresAt: existing?.expiresAt ?? null,
          });
        }
      }

      return {
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        profileId: row.profile_id,
        origin: row.origin,
        actionCategory: row.action_category,
        requestedTier: row.requested_tier,
        reason: row.reason,
        status: decision,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        decidedAt: now,
      };
    });

    return decideTx();
  }

  listSettingChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): SettingChangeRequestRecord[] {
    const now = nowIso();
    this.db
      .query(
        `UPDATE setting_change_requests
         SET status = 'expired'
         WHERE status = 'pending' AND expires_at <= ?`
      )
      .run(now);

    const where = [filter?.status && "status = ?", filter?.forUpload && "cloud_quarantined_at IS NULL"]
      .filter(Boolean)
      .join(" AND ");
    const params = filter?.status ? [filter.status] : [];
    const rows = this.db
      .query<
        {
          id: string;
          client_id: string;
          setting: SettingChangeTarget;
          profile_id: string | null;
          requested_value: number;
          reason: string;
          status: PolicyChangeRequestStatus;
          created_at: string;
          expires_at: string;
          decided_at: string | null;
        },
        string[]
      >(
        `SELECT id, client_id, setting, profile_id, requested_value,
                reason, status, created_at, expires_at, decided_at
         FROM setting_change_requests
         ${where ? "WHERE " + where : ""}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      setting: row.setting,
      profileId: row.profile_id,
      requestedValue: row.requested_value === 1,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
    }));
  }

  createSettingChangeRequest(params: {
    clientId: string;
    setting: SettingChangeTarget;
    profileId?: string | null;
    requestedValue: boolean;
    reason: string;
    ttlSeconds?: number;
  }): SettingChangeRequestRecord {
    const client = this.clients.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    let resolvedProfileId: string | null = null;
    if (params.setting === "autoLaunch" || params.setting === "stagingEnabled") {
      if (!params.profileId || params.profileId.trim().length === 0) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `profileId is required when proposing a ${params.setting} setting change`
        );
      }
      const profile = this.profiles.getProfile(params.profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
      }
      resolvedProfileId = profile.id;
    }

    const id = `scr_${randomHex(8)}`;
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const ttlMs = Math.max(60, Math.min(86_400, params.ttlSeconds ?? 3600)) * 1000;
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    const cleanReason = params.reason.trim().slice(0, 240);

    this.db
      .query(
        `INSERT INTO setting_change_requests
          (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`
      )
      .run(
        id,
        client.id,
        params.setting,
        resolvedProfileId,
        params.requestedValue ? 1 : 0,
        cleanReason,
        createdAt,
        expiresAt
      );

    return {
      id,
      clientId: client.id,
      setting: params.setting,
      profileId: resolvedProfileId,
      requestedValue: params.requestedValue,
      reason: cleanReason,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
    };
  }

  decideSettingChangeRequest(
    requestId: string,
    decision: "approved" | "denied"
  ): SettingChangeRequestRecord {
    const decideTx = this.db.transaction((): SettingChangeRequestRecord => {
      const now = nowIso();
      this.db
        .query(
          `UPDATE setting_change_requests
           SET status = 'expired'
           WHERE id = ? AND status = 'pending' AND expires_at <= ?`
        )
        .run(requestId, now);

      const row = this.db
        .query<
          {
            id: string;
            client_id: string;
            setting: SettingChangeTarget;
            profile_id: string | null;
            requested_value: number;
            reason: string;
            status: PolicyChangeRequestStatus;
            created_at: string;
            expires_at: string;
            decided_at: string | null;
          },
          [string]
        >(
          `SELECT id, client_id, setting, profile_id, requested_value,
                  reason, status, created_at, expires_at, decided_at
           FROM setting_change_requests WHERE id = ?`
        )
        .get(requestId);

      if (!row) {
        throw new HansonError("POLICY_NOT_FOUND", `Setting change request '${requestId}' not found`);
      }
      if (row.status !== "pending") {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Setting change request '${requestId}' is already '${row.status}'`
        );
      }

      if (decision === "approved") {
        const client = this.clients.getClient(row.client_id);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("UNAUTHORIZED", "Proposing client has been revoked or removed");
        }
      }

      this.db
        .query(
          `UPDATE setting_change_requests
           SET status = ?, decided_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(decision, now, requestId);

      const requestedBool = row.requested_value === 1;
      // Apply node/profile settings strictly after explicit out-of-band human approval.
      if (decision === "approved") {
        if (row.setting === "autoLaunch" || row.setting === "stagingEnabled") {
          if (!row.profile_id) {
            throw new HansonError(
              "VALIDATION_ERROR",
              `Setting change request '${requestId}' is missing profile_id`
            );
          }
          this.profiles.updateProfile(
            row.profile_id,
            row.setting === "autoLaunch"
              ? { autoLaunch: requestedBool }
              : { stagingEnabled: requestedBool }
          );
        } else if (row.setting === "keepAwake") {
          this.setKeepAwake(requestedBool);
        } else {
          this.setTelemetryEnabled(requestedBool);
        }
      }

      return {
        id: row.id,
        clientId: row.client_id,
        setting: row.setting,
        profileId: row.profile_id,
        requestedValue: requestedBool,
        reason: row.reason,
        status: decision,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        decidedAt: now,
      };
    });

    return decideTx();
  }
}
