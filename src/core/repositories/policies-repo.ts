import type { Database } from "bun:sqlite";
import { resolveControls } from "../../contracts/controls";
import type {
  AppendAuditParams,
  GrantPolicyParams,
  UpdatePolicyTierParams,
} from "../../contracts/interfaces";
import { matchesPolicyOrigin, parsePolicyOrigin } from "../../contracts/origin-scope";
import {
  evaluatePolicyCascade,
  type PolicyCascadeLevel,
  type PolicyCascadeRule,
} from "../../contracts/policy-cascade";
import { presetAllows } from "../../contracts/presets";
import {
  ActionRuleMapSchema,
  HansonError,
  InteractModeSchema,
  parseCanonicalOrigin,
} from "../../contracts/schemas";
import type {
  ActionCategory,
  AuditLogRecord,
  NodeSettings,
  OriginPolicyRecord,
  PermissionTier,
} from "../../contracts/types";
import type { ControlStore } from "../controls";
import type { ClientsRepository } from "./clients-repo";
import type { ProfilesRepository } from "./profiles-repo";
import { mapPolicyRow, nowIso, randomHex, type OriginPolicyRow } from "./shared";

/** SQLite repository managing origin policies, companion presets, and 5-level cascade rules. */
export class PoliciesRepository {
  constructor(
    private readonly db: Database,
    private readonly controls: ControlStore,
    private readonly profiles: ProfilesRepository,
    private readonly clients: ClientsRepository,
    private readonly getSettings: () => NodeSettings,
    private readonly appendAudit: (params: AppendAuditParams) => AuditLogRecord
  ) {}

  hasCompanion(parent: OriginPolicyRecord, origin: string, resource: string): boolean {
    return this.db
      .query<{ preset: string }, [string, string]>(
        "SELECT preset FROM companion_presets WHERE policy=? AND version=?"
      )
      .all(parent.id, parent.updatedAt)
      .some((row) => presetAllows(row.preset, parent.origin, origin, resource));
  }

  listPolicies(filter?: {
    clientId?: string;
    profileId?: string;
    activeOnly?: boolean;
  }): OriginPolicyRecord[] {
    const conditions: string[] = [];
    const params: string[] = [];

    if (filter?.clientId) {
      conditions.push("p.client_id = ?");
      params.push(filter.clientId);
    }
    if (filter?.profileId) {
      conditions.push("p.profile_id = ?");
      params.push(filter.profileId);
    }
    if (filter?.activeOnly) {
      conditions.push("p.revoked_at IS NULL");
      conditions.push("c.revoked_at IS NULL");
      conditions.push("(p.expires_at IS NULL OR p.expires_at > ?)");
      params.push(nowIso());
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .query<OriginPolicyRow, string[]>(
        `SELECT p.id, p.client_id, p.profile_id, p.origin, p.read_allowed, p.interact_mode,
                p.granted_by, p.action_rules_json, p.created_at, p.updated_at, p.expires_at, p.revoked_at
         FROM origin_policies p
         INNER JOIN clients c ON c.id = p.client_id
         ${whereClause}
         ORDER BY p.created_at ASC`
      )
      .all(...params);

    return rows.map(mapPolicyRow);
  }

  getActivePolicy(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    let canonicalOrigin: string | null = null;
    try {
      canonicalOrigin = parsePolicyOrigin(origin);
    } catch {
      canonicalOrigin = null;
    }
    if (!canonicalOrigin) {
      return null;
    }

    const now = nowIso();
    const row = this.db
      .query<OriginPolicyRow, [string, string, string, string]>(
        `SELECT id, client_id, profile_id, origin, read_allowed, interact_mode,
                granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at
         FROM origin_policies
         WHERE client_id = ?
           AND profile_id = ?
           AND origin = ?
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`
      )
      .get(clientId, profileId, canonicalOrigin, now);

    if (row) {
      return mapPolicyRow(row);
    }

    // Fall back to active wildcard base-domain grants (`https://*.google.com`) when exact match is absent.
    // Order by specificity first (longer suffix wins, e.g. *.sub.example.com beats *.example.com), then newest update (HH-43).
    const wildcardRows = this.db
      .query<OriginPolicyRow, [string, string, string]>(
        `SELECT id, client_id, profile_id, origin, read_allowed, interact_mode,
                granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at
         FROM origin_policies
         WHERE client_id = ?
           AND profile_id = ?
           AND origin LIKE 'http%://*.%'
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY LENGTH(origin) DESC, updated_at DESC`
      )
      .all(clientId, profileId, now);

    for (const candidate of wildcardRows) {
      if (matchesPolicyOrigin(candidate.origin, canonicalOrigin)) {
        return mapPolicyRow(candidate);
      }
    }

    return null;
  }

  addReviewedSite(policies: GrantPolicyParams[]): void {
    // Check again under the write lock. A new block or revoked client since review
    // invalidates the whole batch, including any inserts earlier in this loop.
    this.db
      .transaction(() => {
        for (const row of policies) {
          const profile = this.profiles.getProfile(row.profileId);
          if (
            !profile ||
            profile.isProtected ||
            this.clients.getClient(row.clientId)?.revokedAt !== null ||
            this.listPolicies({ clientId: row.clientId, profileId: row.profileId }).some(
              (existing) =>
                !existing.revokedAt &&
                (matchesPolicyOrigin(existing.origin, row.origin) ||
                  matchesPolicyOrigin(row.origin, existing.origin))
            )
          ) {
            throw new HansonError(
              "FORBIDDEN",
              "Review the current site policies and connections again."
            );
          }
          this.upsertPolicy(row);
          this.appendAudit({
            clientId: row.clientId,
            profileId: row.profileId,
            origin: row.origin,
            action: "admin.policy.grant",
            decision: "allow",
            reasonCode: "OK",
          });
        }
      })
      .immediate();
  }

  applyPolicyPreset(policies: GrantPolicyParams[], presetId?: string): OriginPolicyRecord[] {
    // Preserve exact tuples, including expired grants. A preset cannot renew or widen them.
    return this.db
      .transaction(() =>
        policies.map((params) => {
          const existing = this.listPolicies({
            clientId: params.clientId,
            profileId: params.profileId,
          }).find((row) => row.origin === params.origin && !row.revokedAt);
          const covered =
            existing ?? this.getActivePolicy(params.clientId, params.profileId, params.origin);
          const parent = covered ?? this.upsertPolicy(params);
          if (presetId) {
            if (
              parent.origin !== params.origin ||
              !parent.readAllowed ||
              parent.actionRules?.read === "block" ||
              (parent.expiresAt && Date.parse(parent.expiresAt) <= Date.now())
            ) {
              throw new HansonError("FORBIDDEN", "An active exact parent grant is required.");
            }
            this.db.run("INSERT OR REPLACE INTO companion_presets VALUES (?,?,?)", [
              parent.id,
              parent.updatedAt,
              presetId,
            ]);
          }
          return parent;
        })
      )
      .immediate();
  }

  tryGrantAgentSite(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    // Hold the write lock from authorization through audit so a concurrent block cannot be overwritten.
    return this.db
      .transaction(() => {
        const settings = this.getSettings();
        const now = Date.now();
        const { controls, revision } = this.controls.read();
        const permit = controls.grants.find(
          (g) => g.clientId === clientId && g.profileId === profileId
        );
        const until = Date.parse(permit?.until ?? "");
        if (
          !permit ||
          permit.remaining < 1 ||
          settings.paused !== false ||
          settings.defaultActionRules?.read === "block" ||
          !(until > now) ||
          !origin.startsWith("https://") ||
          origin.includes("*") ||
          parseCanonicalOrigin(origin) !== origin
        ) {
          return null;
        }

        const client = this.clients.getClient(clientId);
        const profile = this.profiles.getProfile(profileId);
        if (!client || client.revokedAt !== null || profile?.isProtected !== false) return null;
        const policies = this.listPolicies({ clientId, profileId });
        const resolved = resolveControls(controls, { profileId, origin, clientId });
        if (controls.clients?.[clientId]?.disabled || !resolved.read || !resolved.allowAgentsToAddSites) {
          return null;
        }
        const optOutVisible = !resolved.strictMode && resolved.read;
        if (
          !optOutVisible &&
          !policies.some(
            (row) =>
              !row.revokedAt &&
              (!row.expiresAt || Date.parse(row.expiresAt) > now) &&
              (row.readAllowed || row.interactMode !== "deny")
          )
        ) {
          return null;
        }
        if (policies.some((row) => matchesPolicyOrigin(row.origin, origin))) return null;

        const rules = this.listPolicyCascadeRules({ activeOnly: true });
        if (
          evaluatePolicyCascade(rules, { profileId, origin, actionCategory: "read" }).tier ===
          "block"
        ) {
          return null;
        }

        const interactMode =
          resolved.agentActionsPreset === "allow" && resolved.write ? "allow" : "approve";
        const grant = this.upsertPolicy({
          clientId,
          profileId,
          origin,
          grantedBy: "agent",
          readAllowed: true,
          interactMode,
          expiresAt: new Date(Math.min(until, now + 86_400_000)).toISOString(),
        });
        permit.remaining--;
        this.controls.save(revision, controls);
        this.appendAudit({
          clientId,
          profileId,
          origin,
          action: "policy.agent_auto_approved",
          decision: "allow",
          reasonCode: interactMode === "allow" ? "AGENT_SITE_ALLOW" : "AGENT_SITE_ASK",
        });
        return grant;
      })
      .immediate();
  }

  upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord {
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
    const parsedMode = InteractModeSchema.safeParse(params.interactMode);
    if (!parsedMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interactMode value");
    }

    let actionRulesJson = "{}";
    if (params.actionRules !== undefined) {
      const parsedRules = ActionRuleMapSchema.safeParse(params.actionRules);
      if (!parsedRules.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid actionRules map");
      }
      actionRulesJson = JSON.stringify(parsedRules.data);
    }

    let expiresAt: string | null = null;
    if (params.expiresAt !== undefined && params.expiresAt !== null) {
      const parsedDate = new Date(params.expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new HansonError("VALIDATION_ERROR", "Invalid expiresAt timestamp");
      }
      expiresAt = parsedDate.toISOString();
    }

    const now = nowIso();
    const readInt = params.readAllowed ? 1 : 0;
    const candidateId = `pol_${randomHex(8)}`;
    const preserveActionRules =
      params.preserveActionRules === true || params.preserveLocalRules === true;
    const preserveExpiresAt = params.preserveExpiresAt === true;
    const expiresAtUpdateExpr = preserveExpiresAt
      ? "CASE WHEN origin_policies.revoked_at IS NULL AND (origin_policies.expires_at IS NULL OR origin_policies.expires_at > excluded.updated_at) THEN origin_policies.expires_at ELSE excluded.expires_at END"
      : "excluded.expires_at";

    // Atomic upsert avoids check-then-insert races and clears revoked_at when re-granting an origin.
    const row = this.db
      .query<
        OriginPolicyRow,
        [string, string, string, string, number, string, string, string, string, string, string | null]
      >(
        `INSERT INTO origin_policies
          (id, client_id, profile_id, origin, read_allowed, interact_mode, granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(client_id, profile_id, origin) DO UPDATE SET
           read_allowed = excluded.read_allowed,
           interact_mode = excluded.interact_mode, granted_by = excluded.granted_by,
           action_rules_json = ${preserveActionRules ? "origin_policies.action_rules_json" : "excluded.action_rules_json"},
           updated_at = excluded.updated_at,
           expires_at = ${expiresAtUpdateExpr},
           revoked_at = NULL
         RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                   granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
      )
      .get(
        candidateId,
        params.clientId,
        profile.id,
        canonicalOrigin,
        readInt,
        parsedMode.data,
        params.grantedBy ?? "operator",
        actionRulesJson,
        now,
        now,
        expiresAt
      );

    if (!row) {
      throw new HansonError("INTERNAL_ERROR", "Failed to persist origin policy");
    }

    return mapPolicyRow(row);
  }

  /**
   * Update only the base tier (`read_allowed`, `interact_mode`, `updated_at`) of an existing active
   * policy while preserving its per-action rules and expiry timestamp (`HH-35`).
   * Falls back to `upsertPolicy` with defaults when no active policy exists yet.
   */
  updatePolicyTier(params: UpdatePolicyTierParams): OriginPolicyRecord {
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
    const parsedMode = InteractModeSchema.safeParse(params.interactMode);
    if (!parsedMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interactMode value");
    }

    let actionRulesJson: string | null = null;
    if (params.actionRules !== undefined) {
      const parsedRules = ActionRuleMapSchema.safeParse(params.actionRules);
      if (!parsedRules.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid actionRules map");
      }
      actionRulesJson = JSON.stringify(parsedRules.data);
    }

    const now = nowIso();
    const readInt = params.readAllowed ? 1 : 0;

    const updated =
      actionRulesJson !== null
        ? this.db
            .query<OriginPolicyRow, [number, string, string, string, string, string, string, string]>(
              `UPDATE origin_policies
               SET read_allowed = ?,
                   interact_mode = ?,
                   action_rules_json = ?,
                   expires_at = CASE WHEN granted_by = 'agent' THEN NULL ELSE expires_at END,
                   granted_by = 'operator',
                   updated_at = ?
               WHERE client_id = ?
                 AND profile_id = ?
                 AND origin = ?
                 AND revoked_at IS NULL
                 AND (expires_at IS NULL OR expires_at > ?)
               RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                         granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
            )
            .get(
              readInt,
              parsedMode.data,
              actionRulesJson,
              now,
              params.clientId,
              profile.id,
              canonicalOrigin,
              now
            )
        : this.db
            .query<OriginPolicyRow, [number, string, string, string, string, string, string]>(
              `UPDATE origin_policies
               SET read_allowed = ?,
                   interact_mode = ?,
                   expires_at = CASE WHEN granted_by = 'agent' THEN NULL ELSE expires_at END,
                   granted_by = 'operator',
                   updated_at = ?
               WHERE client_id = ?
                 AND profile_id = ?
                 AND origin = ?
                 AND revoked_at IS NULL
                 AND (expires_at IS NULL OR expires_at > ?)
               RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                         granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
            )
            .get(readInt, parsedMode.data, now, params.clientId, profile.id, canonicalOrigin, now);

    if (updated) {
      return mapPolicyRow(updated);
    }

    return this.upsertPolicy({
      clientId: params.clientId,
      profileId: profile.id,
      origin: canonicalOrigin,
      readAllowed: params.readAllowed,
      interactMode: parsedMode.data,
      actionRules: params.actionRules,
    });
  }

  /**
   * Transactionally convert active policies between exact and wildcard origins while preserving
   * each row's `read_allowed`, `interact_mode`, `action_rules_json`, and `expires_at` (`HH-43`).
   */
  convertPolicyScope(params: {
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): OriginPolicyRecord[] {
    const profile = this.profiles.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }
    const canonicalFrom = parsePolicyOrigin(params.fromOrigin);
    const canonicalTo = parsePolicyOrigin(params.toOrigin);
    if (canonicalFrom === canonicalTo) {
      throw new HansonError("VALIDATION_ERROR", "Source and target origins must be distinct");
    }
    const allowedClients = params.clientIds ? new Set(params.clientIds) : null;

    const convertTx = this.db.transaction((): OriginPolicyRecord[] => {
      const now = nowIso();
      const sourceRows = this.db
        .query<OriginPolicyRow, [string, string, string]>(
          `SELECT p.id, p.client_id, p.profile_id, p.origin, p.read_allowed, p.interact_mode,
                  p.granted_by, p.action_rules_json, p.created_at, p.updated_at, p.expires_at, p.revoked_at
           FROM origin_policies p
           INNER JOIN clients c ON c.id = p.client_id
           WHERE p.profile_id = ?
             AND p.origin = ?
             AND p.revoked_at IS NULL
             AND c.revoked_at IS NULL
             AND (p.expires_at IS NULL OR p.expires_at > ?)`
        )
        .all(profile.id, canonicalFrom, now)
        .filter((row) => !allowedClients || allowedClients.has(row.client_id));

      const converted: OriginPolicyRecord[] = [];
      for (const src of sourceRows) {
        const candidateId = `pol_${randomHex(8)}`;
        const upserted = this.db
          .query<
            OriginPolicyRow,
            [string, string, string, string, number, string, string, string, string, string, string | null]
          >(
            `INSERT INTO origin_policies
              (id, client_id, profile_id, origin, read_allowed, interact_mode, granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(client_id, profile_id, origin) DO UPDATE SET
               read_allowed = excluded.read_allowed,
               interact_mode = excluded.interact_mode, granted_by = excluded.granted_by,
               action_rules_json = excluded.action_rules_json,
               updated_at = excluded.updated_at,
               expires_at = excluded.expires_at,
               revoked_at = NULL
             RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                       granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
          )
          .get(
            candidateId,
            src.client_id,
            profile.id,
            canonicalTo,
            src.read_allowed,
            src.interact_mode,
            src.granted_by,
            src.action_rules_json,
            now,
            now,
            src.expires_at
          );

        if (!upserted) {
          throw new HansonError("INTERNAL_ERROR", "Failed to convert origin policy scope");
        }

        this.db
          .query(
            `UPDATE origin_policies
             SET revoked_at = ?, updated_at = ?
             WHERE id = ? AND revoked_at IS NULL`
          )
          .run(now, now, src.id);

        this.db
          .query(
            `UPDATE write_approvals
             SET status = 'denied', decided_at = ?
             WHERE client_id = ? AND profile_id = ? AND origin = ?
               AND status IN ('pending', 'approved')`
          )
          .run(now, src.client_id, src.profile_id, src.origin);

        converted.push(mapPolicyRow(upserted));
      }

      return converted;
    });

    return convertTx();
  }

  revokePolicy(clientId: string, profileId: string, origin: string): boolean {
    let canonicalOrigin: string | null = null;
    try {
      canonicalOrigin = parsePolicyOrigin(origin);
    } catch {
      canonicalOrigin = null;
    }
    if (!canonicalOrigin) {
      return false;
    }
    return this.revokePolicyWhere(
      "client_id = ? AND profile_id = ? AND origin = ?",
      [clientId, profileId, canonicalOrigin]
    );
  }

  revokePolicyById(policyId: string): boolean {
    return this.revokePolicyWhere("id = ?", [policyId]);
  }

  /**
   * Revoke one active grant and, in the same transaction, deny its outstanding pending or
   * approved write approvals so a later re-grant of the same origin cannot replay them.
   */
  private revokePolicyWhere(condition: string, params: string[]): boolean {
    const revokeTx = this.db.transaction((): boolean => {
      const now = nowIso();
      const revoked = this.db
        .query<{ client_id: string; profile_id: string; origin: string }, string[]>(
          `UPDATE origin_policies
           SET revoked_at = ?, updated_at = ?
           WHERE ${condition} AND revoked_at IS NULL
           RETURNING client_id, profile_id, origin`
        )
        .get(now, now, ...params);

      if (!revoked) {
        return false;
      }

      this.db
        .query(
          `UPDATE write_approvals
           SET status = 'denied', decided_at = ?
           WHERE client_id = ? AND profile_id = ? AND origin = ?
             AND status IN ('pending', 'approved')`
        )
        .run(now, revoked.client_id, revoked.profile_id, revoked.origin);

      return true;
    });

    const changed = revokeTx();
    if (changed) this.controls.notify();
    return changed;
  }

  // --- 5-Level Deny-Wins Policy Cascade Rules ---

  listPolicyCascadeRules(filter?: { activeOnly?: boolean }): PolicyCascadeRule[] {
    const where = filter?.activeOnly ? "WHERE revoked_at IS NULL" : "";
    const rows = this.db
      .query<
        {
          id: string;
          scope_level: PolicyCascadeLevel;
          node_id: string | null;
          profile_id: string | null;
          origin: string | null;
          action_category: ActionCategory | null;
          tier: PermissionTier;
          locked: number;
          note: string | null;
          updated_at: string;
          revoked_at: string | null;
        },
        []
      >(
        `SELECT id, scope_level, node_id, profile_id, origin, action_category,
                tier, locked, note, updated_at, revoked_at
         FROM policy_cascade_rules
         ${where}
         ORDER BY updated_at ASC, id ASC`
      )
      .all();

    return rows.map((row) => ({
      id: row.id,
      scopeLevel: row.scope_level,
      nodeId: row.node_id,
      profileId: row.profile_id,
      origin: row.origin,
      actionCategory: row.action_category,
      tier: row.tier,
      locked: row.locked === 1,
      note: row.note,
      updatedAt: row.updated_at,
      revokedAt: row.revoked_at,
    }));
  }

  upsertPolicyCascadeRule(params: {
    id?: string;
    scopeLevel: PolicyCascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: ActionCategory | null;
    tier: PermissionTier;
    locked?: boolean;
    note?: string | null;
  }): PolicyCascadeRule {
    const id = params.id?.trim() || `cas_${randomHex(8)}`;
    const origin = params.origin ? parsePolicyOrigin(params.origin) : null;
    const now = nowIso();
    const lockedInt = params.locked ? 1 : 0;

    this.db
      .query(
        `INSERT INTO policy_cascade_rules
          (id, scope_level, node_id, profile_id, origin, action_category, tier, locked, note, updated_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           scope_level = excluded.scope_level,
           node_id = excluded.node_id,
           profile_id = excluded.profile_id,
           origin = excluded.origin,
           action_category = excluded.action_category,
           tier = excluded.tier,
           locked = excluded.locked,
           note = excluded.note,
           updated_at = excluded.updated_at,
           revoked_at = NULL`
      )
      .run(
        id,
        params.scopeLevel,
        params.nodeId ?? null,
        params.profileId ?? null,
        origin,
        params.actionCategory ?? null,
        params.tier,
        lockedInt,
        params.note ?? null,
        now
      );

    if (params.tier === "block") this.controls.notify();
    return {
      id,
      scopeLevel: params.scopeLevel,
      nodeId: params.nodeId ?? null,
      profileId: params.profileId ?? null,
      origin,
      actionCategory: params.actionCategory ?? null,
      tier: params.tier,
      locked: params.locked === true,
      note: params.note ?? null,
      updatedAt: now,
      revokedAt: null,
    };
  }

  revokePolicyCascadeRule(ruleId: string): boolean {
    const res = this.db
      .query(
        `UPDATE policy_cascade_rules
         SET revoked_at = ?, updated_at = ?
         WHERE id = ? AND revoked_at IS NULL`
      )
      .run(nowIso(), nowIso(), ruleId);
    return res.changes > 0;
  }
}
