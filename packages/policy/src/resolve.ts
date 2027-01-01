import { defaults, type Controls, type ControlScopeTarget } from "@hansonhub/contracts";
import { controlOverrides, resolveControlsWithSite } from "@hansonhub/contracts/resolve-controls";
import type { ControlProvenanceEntry, PolicyControlKey, PolicySiblingConflict, ResolvedPolicyControls } from "./types";

const POLICY_CONTROL_KEYS: readonly PolicyControlKey[] = [
  "strictMode",
  "read",
  "write",
  "files",
  "submitAndDelete",
  "allowAgentsToAddSites",
  "agentSecretsSignIn",
  "systemManagement",
  "securityConfig",
  "agentPayments",
  "internalPages",
  "popups",
];

export const POLICY_DEFAULT_CONTROLS = defaults;

/** Explain the authoritative resolver's decision without reimplementing its precedence rules. */
export function resolvePolicyControls(controls: Controls, target: ControlScopeTarget = {}): ResolvedPolicyControls {
  const { resolved, matchedSiteKey } = resolveControlsWithSite(controls, target);
  const site = controlOverrides(matchedSiteKey ? controls.sites?.[matchedSiteKey] : undefined);
  const client = controlOverrides(target.clientId ? controls.clients?.[target.clientId] : undefined);
  const profile = controlOverrides(target.profileId ? controls.profiles[target.profileId] : undefined);
  const device = controlOverrides(controls.node);
  const global = controlOverrides(controls.hub);
  const provenance = {} as Record<PolicyControlKey, ControlProvenanceEntry>;
  const conflicts: PolicySiblingConflict[] = [];
  for (const key of POLICY_CONTROL_KEYS) {
    const value = resolved[key];
    if (key === "files" && target.profileProtected && (profile.files !== true || value === true)) {
      provenance.files = { value, sourceScope: "profile", conflict: null };
      continue;
    }
    const siteValue = site[key];
    const clientValue = client[key];
    if (siteValue !== undefined && clientValue !== undefined && siteValue !== clientValue) {
      const winner = value === siteValue ? "site" : "client";
      const conflict: PolicySiblingConflict = { control: key, siteValue, clientValue, winningValue: value, winner };
      conflicts.push(conflict);
      provenance[key] = { value, sourceScope: winner, conflict };
    } else {
      const sourceScope = clientValue !== undefined ? "client"
        : siteValue !== undefined ? "site"
        : profile[key] !== undefined ? "profile"
        : device[key] !== undefined ? "device"
        : global[key] !== undefined ? "global" : "default";
      provenance[key] = { value, sourceScope, conflict: null };
    }
  }
  return { controls: resolved, matchedSiteKey, provenance, conflicts };
}
