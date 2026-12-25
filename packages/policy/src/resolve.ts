import {
  AGENT_ACTIONS_PRESET_CONFIGS,
  PERMISSION_PRESET_CONFIGS,
  defaults,
  deriveAgentActionsPreset,
  derivePermissionsPreset,
  matchesPolicyOrigin,
  normalizeAgentPayments,
  normalizeAgentSecretsSignIn,
  normalizeAutoLaunchBrowser,
  normalizeSecurityConfig,
  type Controls,
  type ResolvedControls,
  type ScopeFlags,
} from "@hansonhub/contracts";
import type {
  ControlProvenanceEntry,
  PolicyControlKey,
  PolicyControlValue,
  PolicyInheritanceScope,
  PolicySiblingConflict,
  ResolvedPolicyControls,
} from "./types";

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
];

const TRI_STATE_STRICTNESS = {
  block: 3,
  ask: 2,
  allow: 1,
} as const;

/** Defaults aligned strictly with HansOnHub product principles. */
export const POLICY_DEFAULT_CONTROLS: Readonly<ResolvedControls> = {
  ...defaults,
  strictMode: false,
  read: true,
  write: true,
  files: false,
  submitAndDelete: false,
  submitDelete: false,
  stagingEnabled: false,
};

type PartialControlOverrides = Partial<Record<PolicyControlKey, PolicyControlValue>>;

function extractNormalizedOverrides(layer?: ScopeFlags): PartialControlOverrides {
  if (!layer) {
    return {};
  }

  const out: PartialControlOverrides = {};

  // Apply presets first so explicit sibling fields in the same layer override them.
  if (
    layer.permissionsPreset === "block" ||
    layer.permissionsPreset === "ask" ||
    layer.permissionsPreset === "allow"
  ) {
    const presetValues = PERMISSION_PRESET_CONFIGS[layer.permissionsPreset];
    out.strictMode = presetValues.strictMode;
    out.read = presetValues.read;
    out.write = presetValues.write;
    out.files = presetValues.files;
    out.submitAndDelete = presetValues.submitAndDelete;
    out.allowAgentsToAddSites = presetValues.allowAgentsToAddSites;
    out.agentSecretsSignIn = presetValues.agentSecretsSignIn;
  }

  if (
    layer.agentActionsPreset === "block" ||
    layer.agentActionsPreset === "ask" ||
    layer.agentActionsPreset === "allow"
  ) {
    const presetValues = AGENT_ACTIONS_PRESET_CONFIGS[layer.agentActionsPreset];
    out.allowAgentsToAddSites = presetValues.allowAgentsToAddSites;
    out.agentSecretsSignIn = presetValues.agentSecretsSignIn;
    out.systemManagement = presetValues.systemManagement;
    out.securityConfig = presetValues.securityConfig;
  }

  if (layer.strictMode !== undefined) {
    out.strictMode = layer.strictMode;
  }
  if (layer.read !== undefined) {
    out.read = layer.read;
  }
  if (layer.write !== undefined) {
    out.write = layer.write;
  }

  const nextFiles = layer.files ?? layer.filesAndStaging ?? layer.stagingEnabled;
  if (nextFiles !== undefined) {
    out.files = nextFiles;
  }

  const nextSubmitAndDelete =
    layer.submitAndDelete ??
    layer.submitDelete ??
    layer.submitAndDestructive ??
    layer.destructive;
  if (nextSubmitAndDelete !== undefined) {
    out.submitAndDelete = nextSubmitAndDelete;
  }

  if (layer.allowAgentsToAddSites !== undefined) {
    out.allowAgentsToAddSites = layer.allowAgentsToAddSites;
  }

  const nextSecrets = normalizeAgentSecretsSignIn(layer.agentSecretsSignIn);
  if (nextSecrets !== undefined) {
    out.agentSecretsSignIn = nextSecrets;
  }

  const nextSys = normalizeAgentSecretsSignIn(layer.systemManagement);
  if (nextSys !== undefined) {
    out.systemManagement = nextSys;
  }

  const nextSecurity = normalizeSecurityConfig(layer.securityConfig);
  if (nextSecurity !== undefined) {
    out.securityConfig = nextSecurity;
  }

  const nextPayments = normalizeAgentPayments(layer.agentPayments);
  if (nextPayments !== undefined) {
    out.agentPayments = nextPayments;
  }

  const nextInternal = normalizeAgentSecretsSignIn(layer.internalPages);
  if (nextInternal !== undefined) {
    out.internalPages = nextInternal;
  }

  return out;
}

function strictnessRank(control: PolicyControlKey, value: PolicyControlValue): number {
  if (typeof value === "string") {
    return TRI_STATE_STRICTNESS[value];
  }
  // For Strict Mode, `true` (allowlist-only) is stricter than `false` (opt-out).
  if (control === "strictMode") {
    return value ? 2 : 1;
  }
  // For capability toggles (`read`, `write`, `files`, `submitAndDelete`, `allowAgentsToAddSites`),
  // `false` (disabled) is stricter than `true` (enabled).
  return value ? 1 : 2;
}

/**
 * Deterministic specificity-ordered site override lookup:
 * 1. Exact origin match wins first.
 * 2. Matching wildcard origin (`https://*.example.com`) with longest pattern wins.
 * 3. Lexicographical tie-break guarantees determinism across object insertion order.
 */
function findMatchingSiteEntry(
  sites: Controls["sites"],
  origin: string | undefined,
): { key: string; layer: ScopeFlags } | null {
  if (!sites || !origin) {
    return null;
  }

  const exact = sites[origin];
  if (exact) {
    return { key: origin, layer: exact };
  }

  const wildcardMatches = Object.entries(sites)
    .filter(([pattern]) => pattern.includes("*") && matchesPolicyOrigin(pattern, origin))
    .sort(([a], [b]) => {
      if (b.length !== a.length) {
        return b.length - a.length;
      }
      return a.localeCompare(b);
    });

  const best = wildcardMatches[0];
  return best ? { key: best[0], layer: best[1] } : null;
}

function applyRuntimeControls(
  acc: ResolvedControls,
  layer?: ScopeFlags,
  allowDaemonFlags = false,
  skipAutoLaunch = false,
): void {
  if (!layer) {
    return;
  }

  if (!skipAutoLaunch) {
    const nextAutoLaunch =
      normalizeAutoLaunchBrowser(layer.autoLaunchBrowser) ??
      normalizeAutoLaunchBrowser(layer.autoLaunch);
    if (nextAutoLaunch !== undefined) {
      acc.autoLaunchBrowser = nextAutoLaunch;
      acc.autoLaunch = nextAutoLaunch === "allow";
    }
  }

  if (layer.runInBackground !== undefined) {
    acc.runInBackground = layer.runInBackground;
    acc.headlessMode = layer.runInBackground !== "off";
  } else if (layer.headlessMode !== undefined) {
    acc.runInBackground = layer.headlessMode ? "on" : "off";
    acc.headlessMode = layer.headlessMode;
  }

  const nextAwake = layer.keepAwake ?? layer.awake;
  if (nextAwake !== undefined) {
    acc.keepAwake = nextAwake;
    acc.awake = nextAwake;
  }

  if (allowDaemonFlags && layer.autoUpdate !== undefined) {
    acc.autoUpdate = layer.autoUpdate;
  }

  if (layer.maxStagingFileBytes !== undefined) {
    acc.maxStagingFileBytes = layer.maxStagingFileBytes;
  }
  if (layer.stagingDiskReserveBytes !== undefined) {
    acc.stagingDiskReserveBytes = layer.stagingDiskReserveBytes;
  }
  if (layer.stagingRetentionMs !== undefined) {
    acc.stagingRetentionMs = layer.stagingRetentionMs;
  }
}

/**
 * Pure, deterministic resolver for `Global -> Device -> Profile -> Site / Client` controls.
 *
 * When sibling `Site` and `Client` scopes both define a control and disagree,
 * the **more restrictive** value ALWAYS wins (daemon-authoritative conflict resolution),
 * and the conflict is recorded in both `provenance` and `conflicts` for plain-language UI copy.
 */
export function resolvePolicyControls(
  controls: Controls,
  target: { profileId?: string; origin?: string; clientId?: string } = {},
): ResolvedPolicyControls {
  const resolved: ResolvedControls = { ...POLICY_DEFAULT_CONTROLS };
  const provenanceMutable = {} as Record<PolicyControlKey, ControlProvenanceEntry>;
  const conflicts: PolicySiblingConflict[] = [];

  for (const key of POLICY_CONTROL_KEYS) {
    provenanceMutable[key] = {
      value: POLICY_DEFAULT_CONTROLS[key],
      sourceScope: "default",
      conflict: null,
    };
  }

  const applySequentialLayer = (
    scope: Exclude<PolicyInheritanceScope, "default" | "site" | "client">,
    layer: ScopeFlags | undefined,
    allowDaemonFlags = false,
  ): void => {
    if (!layer) {
      return;
    }
    applyRuntimeControls(resolved, layer, allowDaemonFlags);
    const overrides = extractNormalizedOverrides(layer);
    for (const key of POLICY_CONTROL_KEYS) {
      const value = overrides[key];
      if (value !== undefined) {
        provenanceMutable[key] = { value, sourceScope: scope, conflict: null };
      }
    }
  };

  applySequentialLayer("global", controls.hub, true);
  applySequentialLayer("device", controls.node, true);
  if (target.profileId) {
    applySequentialLayer("profile", controls.profiles[target.profileId], false);
  }

  const siteMatch = findMatchingSiteEntry(controls.sites, target.origin);
  const clientLayer = target.clientId ? controls.clients?.[target.clientId] : undefined;

  const siteAutoLaunch =
    normalizeAutoLaunchBrowser(siteMatch?.layer?.autoLaunchBrowser) ??
    normalizeAutoLaunchBrowser(siteMatch?.layer?.autoLaunch);
  const clientAutoLaunch =
    normalizeAutoLaunchBrowser(clientLayer?.autoLaunchBrowser) ??
    normalizeAutoLaunchBrowser(clientLayer?.autoLaunch);
  if (siteAutoLaunch !== undefined && clientAutoLaunch !== undefined) {
    const winner =
      TRI_STATE_STRICTNESS[siteAutoLaunch] > TRI_STATE_STRICTNESS[clientAutoLaunch]
        ? siteAutoLaunch
        : clientAutoLaunch;
    resolved.autoLaunchBrowser = winner;
    resolved.autoLaunch = winner === "allow";
  } else if (siteAutoLaunch !== undefined || clientAutoLaunch !== undefined) {
    const next = siteAutoLaunch ?? clientAutoLaunch!;
    resolved.autoLaunchBrowser = next;
    resolved.autoLaunch = next === "allow";
  }

  applyRuntimeControls(resolved, siteMatch?.layer, false, true);
  applyRuntimeControls(resolved, clientLayer, false, true);

  const siteOverrides = extractNormalizedOverrides(siteMatch?.layer);
  const clientOverrides = extractNormalizedOverrides(clientLayer);

  for (const key of POLICY_CONTROL_KEYS) {
    const siteValue = siteOverrides[key];
    const clientValue = clientOverrides[key];

    if (siteValue !== undefined && clientValue !== undefined) {
      if (siteValue === clientValue) {
        provenanceMutable[key] = {
          value: siteValue,
          sourceScope: "client",
          conflict: null,
        };
      } else {
        const siteRank = strictnessRank(key, siteValue);
        const clientRank = strictnessRank(key, clientValue);
        // When strictly more restrictive, that sibling wins.
        // In the impossible equal-rank case for distinct values, client wins deterministically.
        const winner: "site" | "client" = siteRank > clientRank ? "site" : "client";
        const winningValue = winner === "site" ? siteValue : clientValue;
        const conflict: PolicySiblingConflict = {
          control: key,
          siteValue,
          clientValue,
          winningValue,
          winner,
        };
        conflicts.push(conflict);
        provenanceMutable[key] = {
          value: winningValue,
          sourceScope: winner,
          conflict,
        };
      }
    } else if (siteValue !== undefined) {
      provenanceMutable[key] = {
        value: siteValue,
        sourceScope: "site",
        conflict: null,
      };
    } else if (clientValue !== undefined) {
      provenanceMutable[key] = {
        value: clientValue,
        sourceScope: "client",
        conflict: null,
      };
    }
  }

  resolved.strictMode = provenanceMutable.strictMode.value as boolean;
  resolved.read = provenanceMutable.read.value as boolean;
  resolved.write = provenanceMutable.write.value as boolean;
  resolved.files = provenanceMutable.files.value as boolean;
  resolved.stagingEnabled = resolved.files;
  resolved.submitAndDelete = provenanceMutable.submitAndDelete.value as boolean;
  resolved.submitDelete = resolved.submitAndDelete;
  resolved.allowAgentsToAddSites = provenanceMutable.allowAgentsToAddSites.value as boolean;
  resolved.agentSecretsSignIn = provenanceMutable.agentSecretsSignIn.value as ResolvedControls["agentSecretsSignIn"];
  resolved.systemManagement = provenanceMutable.systemManagement.value as ResolvedControls["systemManagement"];
  resolved.securityConfig = provenanceMutable.securityConfig.value as ResolvedControls["securityConfig"];
  resolved.agentPayments = provenanceMutable.agentPayments.value as ResolvedControls["agentPayments"];
  resolved.internalPages = provenanceMutable.internalPages.value as ResolvedControls["internalPages"];

  resolved.permissionsPreset = derivePermissionsPreset(resolved);
  resolved.agentActionsPreset = deriveAgentActionsPreset(resolved);

  return {
    controls: resolved,
    matchedSiteKey: siteMatch?.key ?? null,
    provenance: provenanceMutable,
    conflicts,
  };
}
