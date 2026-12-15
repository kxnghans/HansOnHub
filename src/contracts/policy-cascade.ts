import { z } from "zod";
import { matchesPolicyOrigin, parsePolicyOrigin } from "./origin-scope";
import { parseCanonicalOrigin } from "./schemas";
import type { ActionCategory, PermissionTier } from "./types";

/**
 * 5-Level Deny-Wins Policy Cascade & Out-of-Band Policy Change Proposals.
 *
 * Hierarchy (broadest -> most specific):
 * 1. global_org  (baseline default + locked hard Block rules)
 * 2. node        (machine-level rules, e.g. kobby-pc vs cloud-vps)
 * 3. profile     (browser profile rules, e.g. Personal vs MediaGen)
 * 4. origin      (canonical scheme://host[:port] rules)
 * 5. action      (fine-grained read / click / fill / submit / upload / download rules)
 *
 * Precedence invariant:
 * - More specific scopes override broader ones for `auto` / `ask` / unlocked `block`.
 * - Any `locked: true` + `tier: "block"` rule at a higher level CANNOT be loosened by any child level.
 */

export const POLICY_CASCADE_LEVELS = [
  "global_org",
  "node",
  "profile",
  "origin",
  "action",
] as const;

export type PolicyCascadeLevel = (typeof POLICY_CASCADE_LEVELS)[number];

export const CASCADE_LEVEL_RANK: Readonly<Record<PolicyCascadeLevel, number>> = {
  global_org: 1,
  node: 2,
  profile: 3,
  origin: 4,
  action: 5,
};

export interface PolicyCascadeRule {
  id: string;
  scopeLevel: PolicyCascadeLevel;
  nodeId: string | null;
  profileId: string | null;
  origin: string | null;
  actionCategory: ActionCategory | null;
  tier: PermissionTier;
  locked: boolean;
  note: string | null;
  updatedAt: string;
  revokedAt: string | null;
}

export type PolicyChangeRequestStatus = "pending" | "approved" | "denied" | "expired";

export interface PolicyChangeRequestRecord {
  id: string;
  nodeId: string | null;
  clientId: string;
  profileId: string;
  origin: string;
  actionCategory: ActionCategory | null;
  requestedTier: PermissionTier;
  reason: string;
  status: PolicyChangeRequestStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}

export interface PolicyCascadeContext {
  nodeId?: string | null;
  profileId: string;
  origin: string;
  actionCategory: ActionCategory;
}

export interface PolicyCascadeEvaluation {
  tier: PermissionTier | null;
  matchedRuleId: string | null;
  effectiveLevel: PolicyCascadeLevel | null;
  lockedByRuleId: string | null;
  lockedByLevel: PolicyCascadeLevel | null;
}

const ActionCategoryEnum = z.enum([
  "read",
  "scroll",
  "screenshot",
  "click",
  "fill",
  "select",
  "press",
  "submit",
  "wait",
  "dialog",
  "upload",
  "download",
  "password_change",
  "account_delete",
]);

const ProposableActionCategoryEnum = z.enum([
  "read",
  "scroll",
  "screenshot",
  "click",
  "fill",
  "select",
  "press",
  "submit",
  "wait",
  "dialog",
  "upload",
  "download",
]);

export const UpsertPolicyCascadeRuleInputSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  scopeLevel: z.enum(POLICY_CASCADE_LEVELS),
  nodeId: z.string().trim().min(1).max(120).nullable().optional(),
  profileId: z.string().trim().min(1).max(120).nullable().optional(),
  origin: z
    .string()
    .trim()
    .transform((v) => parsePolicyOrigin(v))
    .nullable()
    .optional(),
  actionCategory: ActionCategoryEnum.nullable().optional(),
  tier: z.enum(["auto", "ask", "block"]),
  locked: z.boolean().optional().default(false),
  note: z.string().trim().max(200).nullable().optional(),
});

export const RequestPolicyChangeInputSchema = z.object({
  profileId: z.string().trim().min(1).max(120),
  origin: z.string().trim().transform((v) => parseCanonicalOrigin(v)),
  actionCategory: ProposableActionCategoryEnum.nullable().optional(),
  requestedTier: z.enum(["auto", "ask", "block"]),
  reason: z.string().trim().min(3).max(240),
  ttlSeconds: z.number().int().min(60).max(86_400).optional(),
});

export const SETTING_CHANGE_TARGETS = [
  "autoLaunch",
  "stagingEnabled",
  "keepAwake",
  "telemetry_enabled",
] as const;
export type SettingChangeTarget = (typeof SETTING_CHANGE_TARGETS)[number];

export interface SettingChangeRequestRecord {
  id: string;
  clientId: string;
  setting: SettingChangeTarget;
  profileId: string | null;
  requestedValue: boolean;
  reason: string;
  status: PolicyChangeRequestStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}

export const RequestSettingChangeInputSchema = z
  .object({
    setting: z.enum(SETTING_CHANGE_TARGETS),
    profileId: z.string().trim().min(1).max(120).nullable().optional(),
    requestedValue: z.boolean(),
    reason: z.string().trim().min(3).max(240),
    ttlSeconds: z.number().int().min(60).max(86_400).optional(),
  })
  .superRefine((val, ctx) => {
    if (
      (val.setting === "autoLaunch" || val.setting === "stagingEnabled") &&
      (!val.profileId || val.profileId.trim().length === 0)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["profileId"],
        message: `profileId is required when proposing a ${val.setting} setting change`,
      });
    }
  });

function ruleMatchesContext(rule: PolicyCascadeRule, ctx: PolicyCascadeContext): boolean {
  if (rule.revokedAt !== null) {
    return false;
  }
  if (rule.nodeId !== null && ctx.nodeId && rule.nodeId !== ctx.nodeId) {
    return false;
  }
  if (rule.profileId !== null && rule.profileId !== ctx.profileId) {
    return false;
  }
  if (rule.origin !== null && (!ctx.origin || !matchesPolicyOrigin(rule.origin, ctx.origin))) {
    return false;
  }
  if (rule.actionCategory !== null && rule.actionCategory !== ctx.actionCategory) {
    return false;
  }
  return true;
}

/**
 * Evaluate active 5-level cascade rules from broadest (`global_org`) to most specific (`action`).
 * Locked `block` rules at any level immediately win and cannot be loosened by narrower scopes.
 */
export function evaluatePolicyCascade(
  rules: readonly PolicyCascadeRule[],
  ctx: PolicyCascadeContext
): PolicyCascadeEvaluation {
  const matching = rules
    .filter((rule) => ruleMatchesContext(rule, ctx))
    .sort((a, b) => {
      const rankDiff = CASCADE_LEVEL_RANK[a.scopeLevel] - CASCADE_LEVEL_RANK[b.scopeLevel];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      // Locked blocks win deterministically within the same level.
      const aLockedBlock = a.locked && a.tier === "block" ? 1 : 0;
      const bLockedBlock = b.locked && b.tier === "block" ? 1 : 0;
      if (aLockedBlock !== bLockedBlock) {
        return bLockedBlock - aLockedBlock;
      }
      return a.updatedAt.localeCompare(b.updatedAt);
    });

  let effectiveTier: PermissionTier | null = null;
  let matchedRuleId: string | null = null;
  let effectiveLevel: PolicyCascadeLevel | null = null;

  for (const rule of matching) {
    if (rule.locked && rule.tier === "block") {
      return {
        tier: "block",
        matchedRuleId: rule.id,
        effectiveLevel: rule.scopeLevel,
        lockedByRuleId: rule.id,
        lockedByLevel: rule.scopeLevel,
      };
    }
    effectiveTier = rule.tier;
    matchedRuleId = rule.id;
    effectiveLevel = rule.scopeLevel;
  }

  return {
    tier: effectiveTier,
    matchedRuleId,
    effectiveLevel,
    lockedByRuleId: null,
    lockedByLevel: null,
  };
}
