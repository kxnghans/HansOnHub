import { resolveEffectiveSiteTier } from "./site-tier";
import {
  evaluatePolicyCascade,
  isSsrfBlockedHostname,
  matchesPolicyOrigin,
  parseCanonicalOrigin,
  type ActionCategory,
  type PermissionTier,
  type PolicyCascadeLevel,
} from "@hansonhub/contracts";
import { buildPolicyExplanation } from "./explain";
import { resolvePolicyControls } from "./resolve";
import type {
  ControlProvenanceMap,
  PolicyEvaluationInput,
  PolicyEvaluationResult,
  PolicyReasonCode,
  PolicySiblingConflict,
  PolicySiteGrant,
  PolicyTemporaryGrant,
  PolicyWinningScope,
  PopupPolicyEvaluationInput,
  PopupPolicyEvaluationResult,
} from "./types";

const HARD_BLOCKED_CATEGORIES: ReadonlySet<ActionCategory> = new Set([
  "password_change",
  "account_delete",
]);

function classifyOriginError(raw: string): PolicyReasonCode {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "INVALID_URL";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "UNSUPPORTED_SCHEME";
    }
    if (parsed.username || parsed.password) {
      return "URL_CREDENTIALS_NOT_ALLOWED";
    }
    if (isSsrfBlockedHostname(parsed.hostname, { allowLoopback: false })) {
      return "SSRF_BLOCKED";
    }
    return "INVALID_URL";
  } catch {
    return "INVALID_URL";
  }
}

function isTimestampExpired(expiresAt: string | null | undefined, nowIso: string): boolean {
  if (expiresAt == null) {
    return false;
  }
  const expiresMs = Date.parse(expiresAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
    return true;
  }
  return nowMs >= expiresMs;
}

function isSiteGrantActive(
  grant: PolicySiteGrant | null | undefined,
  nowIso: string,
): grant is PolicySiteGrant {
  if (!grant) {
    return false;
  }
  if (grant.revokedAt) {
    return false;
  }
  return !isTimestampExpired(grant.expiresAt, nowIso);
}

function findActiveTemporaryGrant(params: {
  grants: readonly PolicyTemporaryGrant[] | undefined;
  clientId: string;
  profileId: string;
  origin: string;
  action: ActionCategory;
  nowIso: string;
}): PolicyTemporaryGrant | null {
  const { grants, clientId, profileId, origin, action, nowIso } = params;
  if (!grants || grants.length === 0) {
    return null;
  }

  for (const grant of grants) {
    if (grant.clientId !== clientId || grant.profileId !== profileId) {
      continue;
    }
    if (grant.remaining !== undefined && grant.remaining <= 0) {
      continue;
    }
    if (!grant.expiresAt || isTimestampExpired(grant.expiresAt, nowIso)) {
      continue;
    }
    if (grant.origin && !matchesPolicyOrigin(grant.origin, origin)) {
      continue;
    }
    if (grant.categories && grant.categories.length > 0 && !grant.categories.includes(action)) {
      continue;
    }
    return grant;
  }

  return null;
}

function mapCascadeLevelToScope(level: PolicyCascadeLevel | null): PolicyWinningScope {
  switch (level) {
    case "global_org":
      return "global";
    case "node":
      return "device";
    case "profile":
      return "profile";
    case "origin":
    case "action":
      return "site";
    default:
      return "cascade";
  }
}

function makeDecision(params: {
  allowed: boolean;
  requiresApproval: boolean;
  tier: PermissionTier;
  reasonCode: PolicyReasonCode;
  winningScope: PolicyWinningScope;
  action: ActionCategory;
  origin: string | null;
  policyId?: string | null;
  conflict?: PolicySiblingConflict | null;
  provenance: ControlProvenanceMap;
}): PolicyEvaluationResult {
  const conflict = params.conflict ?? null;
  return {
    allowed: params.allowed,
    requiresApproval: params.requiresApproval,
    tier: params.tier,
    reasonCode: params.reasonCode,
    winningScope: params.winningScope,
    explanation: buildPolicyExplanation({
      reasonCode: params.reasonCode,
      winningScope: params.winningScope,
      action: params.action,
      conflict,
    }),
    policyId: params.policyId ?? null,
    origin: params.origin,
    action: params.action,
    conflict,
    provenance: params.provenance,
  };
}

/**
 * Pass now to replay a decision deterministically. Live decisions sample the clock once.
 *
 * Enforces:
 * - SSRF & canonical origin validation
 * - Global pause & revoked/disabled client guards
 * - Hard-blocked `password_change` / `account_delete` categories (never overridable)
 * - Locked higher-level `Block` precedence in cascade rules
 * - `Protected` profile lock (no opt-out fallback)
 * - `Global -> Device -> Profile -> Site / Client` inheritance with restrictive sibling conflict resolution
 * - Time-bounded temporary grants (non-escalating against locks/blocks/disabled controls)
 * - Plain-language explanations on every result
 */
export function evaluatePolicy(input: PolicyEvaluationInput): PolicyEvaluationResult {
  const { action, target, controls, now = new Date().toISOString() } = input;
  const globalDefaults = input.defaultActionRules ?? {
    read: "auto",
    wait: "auto",
    scroll: "auto",
    evaluate: "ask",
    password_change: "block",
    account_delete: "block",
  };

  let normalizedOrigin: string | null = null;
  try {
    normalizedOrigin = parseCanonicalOrigin(target.origin, {
      allowLoopback: input.allowLoopback ?? false,
    });
  } catch {
    normalizedOrigin = null;
  }

  const resolvedState = resolvePolicyControls(controls, {
    profileId: target.profileId,
    profileProtected: input.profileProtected,
    origin: normalizedOrigin ?? target.origin,
    clientId: target.clientId,
  });
  const { controls: resolved, provenance } = resolvedState;

  if (!normalizedOrigin) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: classifyOriginError(target.origin),
      winningScope: "system",
      action,
      origin: null,
      provenance,
    });
  }

  if (input.globalPaused === true) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "NODES_PAUSED",
      winningScope: "global",
      action,
      origin: normalizedOrigin,
      provenance,
    });
  }

  if (input.clientRevoked === true) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CLIENT_REVOKED",
      winningScope: "client",
      action,
      origin: normalizedOrigin,
      provenance,
    });
  }

  if (controls.clients?.[target.clientId]?.disabled === true) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CLIENT_DISABLED",
      winningScope: "client",
      action,
      origin: normalizedOrigin,
      provenance,
    });
  }

  // Hard-blocked categories are permanently denied regardless of overrides or grants.
  if (HARD_BLOCKED_CATEGORIES.has(action)) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "HARD_BLOCKED",
      winningScope: "system",
      action,
      origin: normalizedOrigin,
      provenance,
    });
  }

  const cascadeRules = input.cascadeRules ?? [];
  const readCascade =
    cascadeRules.length > 0
      ? evaluatePolicyCascade(cascadeRules, {
          nodeId: input.nodeId ?? null,
          profileId: target.profileId,
          origin: normalizedOrigin,
          actionCategory: "read",
        })
      : null;

  if (readCascade?.lockedByRuleId !== null && readCascade?.tier === "block") {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CASCADE_LOCKED_BLOCK",
      winningScope: mapCascadeLevelToScope(readCascade.lockedByLevel),
      action,
      origin: normalizedOrigin,
      policyId: readCascade.lockedByRuleId,
      provenance,
    });
  }

  const actionCascade =
    cascadeRules.length > 0
      ? evaluatePolicyCascade(cascadeRules, {
          nodeId: input.nodeId ?? null,
          profileId: target.profileId,
          origin: normalizedOrigin,
          actionCategory: action,
        })
      : null;

  if (actionCascade?.lockedByRuleId !== null && actionCascade?.tier === "block") {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CASCADE_LOCKED_BLOCK",
      winningScope: mapCascadeLevelToScope(actionCascade.lockedByLevel),
      action,
      origin: normalizedOrigin,
      policyId: actionCascade.lockedByRuleId,
      provenance,
    });
  }

  // Check Read toggle across inherited controls (with restrictive sibling conflict resolution).
  if (!resolved.read) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "READ_DISABLED",
      winningScope: provenance.read.sourceScope,
      action,
      origin: normalizedOrigin,
      conflict: provenance.read.conflict,
      provenance,
    });
  }

  const activeSitePolicy = isSiteGrantActive(input.sitePolicy, now) ? input.sitePolicy : null;

  if (activeSitePolicy && (!activeSitePolicy.readAllowed || activeSitePolicy.actionRules?.read === "block")) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "READ_NOT_ALLOWED",
      winningScope: "site_policy",
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy.id ?? null,
      provenance,
    });
  }

  if (!activeSitePolicy) {
    if (input.profileProtected === true) {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "PROFILE_PROTECTED",
        winningScope: "profile",
        action,
        origin: normalizedOrigin,
        provenance,
      });
    }

    if (resolved.strictMode) {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "ORIGIN_NOT_ALLOWED",
        winningScope: provenance.strictMode.sourceScope,
        action,
        origin: normalizedOrigin,
        conflict: provenance.strictMode.conflict,
        provenance,
      });
    }
  }

  if (action === "read") {
    if (globalDefaults.read === "block" || actionCascade?.tier === "block") {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "READ_NOT_ALLOWED",
        winningScope: actionCascade?.tier === "block" ? mapCascadeLevelToScope(actionCascade.effectiveLevel) : "global",
        action,
        origin: normalizedOrigin,
        policyId: actionCascade?.matchedRuleId ?? activeSitePolicy?.id ?? null,
        provenance,
      });
    }
    return makeDecision({
      allowed: true,
      requiresApproval: false,
      tier: "auto",
      reasonCode: activeSitePolicy ? "ALLOWED" : "OPT_OUT_READ_ALLOW",
      winningScope: activeSitePolicy ? "site_policy" : provenance.strictMode.sourceScope,
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy?.id ?? null,
      provenance,
    });
  }

  if (action === "screenshot") {
    if (activeSitePolicy?.actionRules?.screenshot === "block") {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "SCREENSHOT_BLOCKED",
        winningScope: "site_policy",
        action,
        origin: normalizedOrigin,
        policyId: activeSitePolicy.id ?? null,
        provenance,
      });
    }
    if (actionCascade?.tier === "block") {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "SCREENSHOT_BLOCKED",
        winningScope: mapCascadeLevelToScope(actionCascade.effectiveLevel),
        action,
        origin: normalizedOrigin,
        policyId: actionCascade.matchedRuleId,
        provenance,
      });
    }
    return makeDecision({
      allowed: true,
      requiresApproval: false,
      tier: "auto",
      reasonCode: "ALLOWED",
      winningScope: activeSitePolicy ? "site_policy" : provenance.read.sourceScope,
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy?.id ?? null,
      provenance,
    });
  }

  if (action === "wait" || action === "scroll") {
    if (
      activeSitePolicy?.actionRules?.[action] === "block" ||
      globalDefaults[action] === "block" ||
      actionCascade?.tier === "block"
    ) {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "ACTION_BLOCKED",
        winningScope:
          activeSitePolicy?.actionRules?.[action] === "block"
            ? "site_policy"
            : actionCascade?.tier === "block"
              ? mapCascadeLevelToScope(actionCascade.effectiveLevel)
              : "global",
        action,
        origin: normalizedOrigin,
        policyId: actionCascade?.matchedRuleId ?? activeSitePolicy?.id ?? null,
        provenance,
      });
    }
    return makeDecision({
      allowed: true,
      requiresApproval: false,
      tier: "auto",
      reasonCode: "ALLOWED",
      winningScope: activeSitePolicy ? "site_policy" : provenance.read.sourceScope,
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy?.id ?? null,
      provenance,
    });
  }

  // Arbitrary JS `evaluate` requires explicit Advanced client enrollment (parity with PolicyEvaluator).
  if (action === "evaluate" && !(input.controls.advanced ?? []).includes(target.clientId)) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "ADVANCED_CLIENT_REQUIRED",
      winningScope: "client",
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy?.id ?? null,
      provenance,
    });
  }

  // Write=Off outranks site policies and temporary grants for mutating actions.
  if (action !== "download" && !resolved.write) {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "WRITE_DISABLED",
      winningScope: provenance.write.sourceScope,
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy?.id ?? null,
      conflict: provenance.write.conflict,
      provenance,
    });
  }

  const popupMode = action === "dialog" ? resolved.popups : null;
  if (popupMode === "block") {
    return makeDecision({
      allowed: false, requiresApproval: false, tier: "block", reasonCode: "POPUPS_BLOCKED",
      winningScope: provenance.popups.sourceScope, action, origin: normalizedOrigin, provenance,
    });
  }
  if (!activeSitePolicy && globalDefaults[action] === "block") {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "ACTION_BLOCKED",
      winningScope: "global",
      action,
      origin: normalizedOrigin,
      policyId: null,
      provenance,
    });
  }

  const activeTempGrant = findActiveTemporaryGrant({
    grants: input.temporaryGrants,
    clientId: target.clientId,
    profileId: target.profileId,
    origin: normalizedOrigin,
    action,
    nowIso: now,
  });

  if (activeSitePolicy) {
    const tier = resolveEffectiveSiteTier({
      policy: activeSitePolicy,
      category: action,
      globalDefaults,
      cascadeTier: actionCascade?.tier ?? null,
      submitAndDelete: resolved.submitAndDelete,
    });

    if (tier === "block") {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "INTERACTION_DENIED",
        winningScope: "site_policy",
        action,
        origin: normalizedOrigin,
        policyId: activeSitePolicy.id ?? null,
        provenance,
      });
    }

    // Files=Off outranks explicit site policies for uploads/downloads and temporary grants.
    if ((action === "upload" || action === "download") && !resolved.files) {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "FILES_DISABLED",
        winningScope: provenance.files.sourceScope,
        action,
        origin: normalizedOrigin,
        policyId: activeSitePolicy.id ?? null,
        conflict: provenance.files.conflict,
        provenance,
      });
    }

    if (tier === "auto" && popupMode !== "ask") {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "ALLOWED",
        winningScope: "site_policy",
        action,
        origin: normalizedOrigin,
        policyId: activeSitePolicy.id ?? null,
        provenance,
      });
    }

    if (activeTempGrant && popupMode !== "ask") {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "TEMPORARY_GRANT_ALLOWED",
        winningScope: "temporary_grant",
        action,
        origin: normalizedOrigin,
        policyId: activeTempGrant.id,
        provenance,
      });
    }

    return makeDecision({
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "APPROVAL_REQUIRED",
      winningScope: "site_policy",
      action,
      origin: normalizedOrigin,
      policyId: activeSitePolicy.id ?? null,
      provenance,
    });
  }

  // Opt-out mode without an explicit site policy: apply resolved inherited controls.
  if (actionCascade?.tier === "block") {
    return makeDecision({
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "ACTION_BLOCKED",
      winningScope: mapCascadeLevelToScope(actionCascade.effectiveLevel),
      action,
      origin: normalizedOrigin,
      policyId: actionCascade.matchedRuleId,
      provenance,
    });
  }

  if (action === "upload" || action === "download") {
    if (!resolved.files) {
      return makeDecision({
        allowed: false,
        requiresApproval: false,
        tier: "block",
        reasonCode: "FILES_DISABLED",
        winningScope: provenance.files.sourceScope,
        action,
        origin: normalizedOrigin,
        conflict: provenance.files.conflict,
        provenance,
      });
    }
    if (globalDefaults[action] === "ask" || actionCascade?.tier === "ask") {
      if (activeTempGrant) {
        return makeDecision({
          allowed: true,
          requiresApproval: false,
          tier: "auto",
          reasonCode: "TEMPORARY_GRANT_ALLOWED",
          winningScope: "temporary_grant",
          action,
          origin: normalizedOrigin,
          policyId: activeTempGrant.id,
          provenance,
        });
      }
      return makeDecision({
        allowed: false,
        requiresApproval: true,
        tier: "ask",
        reasonCode: "APPROVAL_REQUIRED",
        winningScope: actionCascade?.tier === "ask" ? mapCascadeLevelToScope(actionCascade.effectiveLevel) : "global",
        action,
        origin: normalizedOrigin,
        policyId: actionCascade?.matchedRuleId ?? null,
        provenance,
      });
    }
    return makeDecision({
      allowed: true,
      requiresApproval: false,
      tier: "auto",
      reasonCode: "ALLOWED",
      winningScope: provenance.files.sourceScope,
      action,
      origin: normalizedOrigin,
      conflict: provenance.files.conflict,
      provenance,
    });
  }

  if (action === "submit") {
    if (resolved.submitAndDelete && globalDefaults.submit !== "ask" && actionCascade?.tier !== "ask") {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "ALLOWED",
        winningScope: provenance.submitAndDelete.sourceScope,
        action,
        origin: normalizedOrigin,
        conflict: provenance.submitAndDelete.conflict,
        provenance,
      });
    }
    if (activeTempGrant) {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "TEMPORARY_GRANT_ALLOWED",
        winningScope: "temporary_grant",
        action,
        origin: normalizedOrigin,
        policyId: activeTempGrant.id,
        provenance,
      });
    }
    return makeDecision({
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "APPROVAL_REQUIRED",
      winningScope:
        actionCascade?.tier === "ask"
          ? mapCascadeLevelToScope(actionCascade.effectiveLevel)
          : globalDefaults.submit === "ask"
            ? "global"
            : provenance.submitAndDelete.sourceScope,
      action,
      origin: normalizedOrigin,
      policyId: actionCascade?.matchedRuleId ?? null,
      conflict: provenance.submitAndDelete.conflict,
      provenance,
    });
  }

  if (action === "evaluate" && globalDefaults.evaluate !== "auto" && actionCascade?.tier !== "auto") {
    if (activeTempGrant) {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "TEMPORARY_GRANT_ALLOWED",
        winningScope: "temporary_grant",
        action,
        origin: normalizedOrigin,
        policyId: activeTempGrant.id,
        provenance,
      });
    }
    return makeDecision({
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "APPROVAL_REQUIRED",
      winningScope: actionCascade?.tier === "ask" ? mapCascadeLevelToScope(actionCascade.effectiveLevel) : "global",
      action,
      origin: normalizedOrigin,
      policyId: actionCascade?.matchedRuleId ?? null,
      provenance,
    });
  }

  if (popupMode === "ask" || globalDefaults[action] === "ask" || actionCascade?.tier === "ask") {
    if (activeTempGrant && popupMode !== "ask") {
      return makeDecision({
        allowed: true,
        requiresApproval: false,
        tier: "auto",
        reasonCode: "TEMPORARY_GRANT_ALLOWED",
        winningScope: "temporary_grant",
        action,
        origin: normalizedOrigin,
        policyId: activeTempGrant.id,
        provenance,
      });
    }
    return makeDecision({
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "APPROVAL_REQUIRED",
      winningScope: actionCascade?.tier === "ask" ? mapCascadeLevelToScope(actionCascade.effectiveLevel) : "global",
      action,
      origin: normalizedOrigin,
      policyId: actionCascade?.matchedRuleId ?? null,
      provenance,
    });
  }

  return makeDecision({
    allowed: true,
    requiresApproval: false,
    tier: "auto",
    reasonCode: "ALLOWED",
    winningScope: provenance.write.sourceScope,
    action,
    origin: normalizedOrigin,
    conflict: provenance.write.conflict,
    provenance,
  });
}

/**
 * Authoritative 4-state `Pop-ups` (`auto | allow | ask | block`) evaluator shared
 * between the local daemon and Portal previews. Inherits across
 * `Global -> Device -> Profile -> Site / Client` with deny-wins sibling resolution
 * (`block > ask > auto > allow`).
 */
export function evaluatePopups(input: PopupPolicyEvaluationInput): PopupPolicyEvaluationResult {
  const { target, controls, popupContext } = input;
  let normalizedOrigin: string | null = null;
  try {
    normalizedOrigin = parseCanonicalOrigin(target.origin, {
      allowLoopback: input.allowLoopback ?? false,
    });
  } catch {
    normalizedOrigin = null;
  }

  const { controls: resolved, provenance } = resolvePolicyControls(controls, {
    profileId: target.profileId,
    profileProtected: input.profileProtected,
    origin: normalizedOrigin ?? target.origin,
    clientId: target.clientId,
  });
  const mode = resolved.popups;
  const popupProv = provenance.popups;

  const makePopupDecision = (params: {
    effectiveMode: PopupPolicyEvaluationResult["mode"];
    allowed: boolean;
    requiresApproval: boolean;
    tier: PermissionTier;
    reasonCode: PolicyReasonCode;
    winningScope: PolicyWinningScope;
    conflict?: PolicySiblingConflict | null;
  }): PopupPolicyEvaluationResult => {
    const conflict = params.conflict ?? null;
    return {
      mode: params.effectiveMode,
      allowed: params.allowed,
      requiresApproval: params.requiresApproval,
      tier: params.tier,
      reasonCode: params.reasonCode,
      winningScope: params.winningScope,
      explanation: buildPolicyExplanation({
        reasonCode: params.reasonCode,
        winningScope: params.winningScope,
        action: "dialog",
        conflict,
      }),
      origin: normalizedOrigin,
      conflict,
      provenance,
    };
  };

  if (!normalizedOrigin) {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: classifyOriginError(target.origin),
      winningScope: "system",
    });
  }
  if (input.globalPaused === true) {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "NODES_PAUSED",
      winningScope: "global",
    });
  }
  if (input.clientRevoked === true) {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CLIENT_REVOKED",
      winningScope: "client",
    });
  }
  if (controls.clients?.[target.clientId]?.disabled === true) {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "CLIENT_DISABLED",
      winningScope: "client",
    });
  }
  if (input.profileProtected === true && !input.sitePolicy) {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "PROFILE_PROTECTED",
      winningScope: "profile",
    });
  }
  if (mode === "block") {
    return makePopupDecision({
      effectiveMode: "block",
      allowed: false,
      requiresApproval: false,
      tier: "block",
      reasonCode: "POPUPS_BLOCKED",
      winningScope: popupProv.sourceScope,
      conflict: popupProv.conflict,
    });
  }
  if (mode === "ask") {
    return makePopupDecision({
      effectiveMode: "ask",
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "POPUPS_ASK_REQUIRED",
      winningScope: popupProv.sourceScope,
      conflict: popupProv.conflict,
    });
  }
  if (mode === "auto" && (popupContext === "third_party" || popupContext === "unsolicited")) {
    return makePopupDecision({
      effectiveMode: "auto",
      allowed: false,
      requiresApproval: true,
      tier: "ask",
      reasonCode: "POPUPS_ASK_REQUIRED",
      winningScope: popupProv.sourceScope,
      conflict: popupProv.conflict,
    });
  }
  return makePopupDecision({
    effectiveMode: mode,
    allowed: true,
    requiresApproval: false,
    tier: "auto",
    reasonCode: "ALLOWED",
    winningScope: popupProv.sourceScope,
    conflict: popupProv.conflict,
  });
}
