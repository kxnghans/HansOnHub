import type { ActionCategory, ActionRuleMap, PermissionTier } from "@hansonhub/contracts";
import type { PolicySiteGrant } from "./types";

/** Locked cascades are checked before site rules. An explicit operator rule can override a default. */
export function resolveEffectiveSiteTier({
  policy, category, globalDefaults, cascadeTier, submitAndDelete,
}: {
  policy: Pick<PolicySiteGrant, "actionRules" | "interactMode" | "grantedBy">;
  category: ActionCategory;
  globalDefaults: ActionRuleMap;
  cascadeTier?: PermissionTier | null;
  submitAndDelete?: boolean;
}): PermissionTier {
  const passive = category === "read" || category === "wait" || category === "scroll";
  const explicit = policy.actionRules?.[category];
  const global = globalDefaults[category];
  let tier = explicit ?? cascadeTier;
  if (!tier) {
    if (passive) tier = global ?? "auto";
    else if (category === "evaluate") tier = global ?? "ask";
    else if (category === "password_change" || category === "account_delete") tier = global ?? "block";
    else if (global === "block" || policy.interactMode === "deny") tier = "block";
    else if (policy.interactMode === "allow") tier = global ?? "auto";
    else tier = policy.interactMode === "approve" ? "ask" : "block";
  }
  if (tier === "auto" && !passive) {
    if (policy.grantedBy === "agent") return "ask";
    if (category === "submit" && submitAndDelete === false && policy.interactMode !== "allow" && !explicit) return "ask";
  }
  return tier;
}
