import type {
  ControlState,
  PermissionsPreset,
  PortalNode,
  PortalProfile,
  TriStatePermission,
} from "../../types";
import type { Scope } from "../ScopePicker";
import type {
  KeepAwakeMode,
  PopupDecision,
  RunInBackgroundMode,
} from "../../../../src/contracts/controls";
import {
  PERMISSION_PRESET_CONFIGS,
  resolveControls,
  type ResolvedControls,
} from "../../../../src/contracts/resolve-controls";
import {
  agentActionsPreset,
  writeAgentActions,
  type AgentActionsPreset,
} from "../../utils/agent-actions";
import {
  supportsExtendedControls,
  supportsStagingAllowanceControls,
} from "../../utils/controls-compat";

export type PermissionBooleanKey =
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete";

export interface PermissionBundle {
  strictMode: boolean;
  read: boolean;
  write: boolean;
  files: boolean;
  submitAndDelete: boolean;
}

function toPermissionBundle(preset: Exclude<PermissionsPreset, "custom">): PermissionBundle {
  const cfg = PERMISSION_PRESET_CONFIGS[preset];
  return {
    strictMode: cfg.strictMode,
    read: cfg.read,
    write: cfg.write,
    files: cfg.files,
    submitAndDelete: cfg.submitAndDelete,
  };
}

export const PRESET_BUNDLES: Record<Exclude<PermissionsPreset, "custom">, PermissionBundle> = {
  block: toPermissionBundle("block"),
  ask: toPermissionBundle("ask"),
  allow: toPermissionBundle("allow"),
};

export function matchesBundle(current: PermissionBundle, target: PermissionBundle): boolean {
  return (
    current.strictMode === target.strictMode &&
    current.read === target.read &&
    current.write === target.write &&
    current.files === target.files &&
    current.submitAndDelete === target.submitAndDelete
  );
}

export function derivePreset(current: PermissionBundle, forcedCustom: boolean): PermissionsPreset {
  if (forcedCustom) return "custom";
  if (matchesBundle(current, PRESET_BUNDLES.block)) return "block";
  if (matchesBundle(current, PRESET_BUNDLES.ask)) return "ask";
  if (matchesBundle(current, PRESET_BUNDLES.allow)) return "allow";
  return "custom";
}

export interface HubEntry {
  nodeKey: string;
  online: boolean;
  extended: boolean;
  paymentsSupported: boolean;
  resolved: ReturnType<typeof resolveControls>;
}

export interface HubDriftSummary {
  hubEntries: HubEntry[];
  hubPermDrift: boolean;
  hubAgentDrift: boolean;
  hubAddSitesDrift: boolean;
  hubSecretsDrift: boolean;
  hubSysMgmtDrift: boolean;
  hubSecConfigDrift: boolean;
  hubPaymentsDrift: boolean;
  hubAutoLaunchDrift: boolean;
  hubRunInBgDrift: boolean;
  hubPopupsDrift: boolean;
  hubKeepAwakeDrift: boolean;
  hubAutoUpdateDrift: boolean;
  displayedPermEffective: ResolvedControls;
  displayedAgentEffective: ResolvedControls;
}

export function computeHubDrift(
  scope: Scope["level"],
  sourceStates: Record<string, ControlState>,
  nodes: PortalNode[],
  local: boolean,
  effective: ResolvedControls,
): HubDriftSummary {
  const hubEntries: HubEntry[] =
    scope === "hub"
      ? Object.entries(sourceStates).map(([nodeKey, s]) => ({
          nodeKey,
          online: nodes.find((n) => n.id === nodeKey)?.status === "online",
          extended: local || supportsExtendedControls(nodes.find((n) => n.id === nodeKey)?.daemonVersion),
          paymentsSupported: local || supportsStagingAllowanceControls(nodes.find((n) => n.id === nodeKey)?.daemonVersion),
          resolved: resolveControls({ ...s.controls, node: {}, profiles: {} }),
        }))
      : [];

  const hubDriftFor = <T,>(
    pick: (r: ReturnType<typeof resolveControls>) => T,
    options?: { extendedOnly?: boolean; paymentsOnly?: boolean },
  ): boolean => {
    if (scope !== "hub") return false;
    const pool = options?.paymentsOnly
      ? hubEntries.filter((e) => e.paymentsSupported)
      : options?.extendedOnly
        ? hubEntries.filter((e) => e.extended)
        : hubEntries;
    return pool.length > 1 && new Set(pool.map((e) => pick(e.resolved))).size > 1;
  };

  // Prefer capability-compatible nodes when checking Global permission drift so an offline or
  // older <= beta.16 node with stripped fields never locks the Global selector on "Custom".
  const capablePermEntries = hubEntries.filter((e) => e.paymentsSupported);
  const permDriftPool = capablePermEntries.length > 0 ? capablePermEntries : hubEntries;
  const hubPermDrift =
    scope === "hub" &&
    permDriftPool.length > 1 &&
    new Set(
      permDriftPool.map(({ resolved: eff }) =>
        derivePreset(
          {
            strictMode: eff.strictMode,
            read: eff.read,
            write: eff.write,
            files: eff.files,
            submitAndDelete: eff.submitAndDelete,
          },
          false,
        ),
      ),
    ).size > 1;

  const hubAgentDrift =
    scope === "hub" &&
    hubEntries.length > 1 &&
    new Set(
      hubEntries.map(({ extended, resolved: eff }) =>
        extended
          ? agentActionsPreset(eff)
          : !eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "block"
            ? "block"
            : eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "ask"
              ? "ask"
              : eff.allowAgentsToAddSites && eff.agentSecretsSignIn === "allow"
                ? "allow"
                : "custom",
      ),
    ).size > 1;

  // Prefer an online, capability-current node as Global baseline so older/offline nodes never
  // force stripped post-beta.15/16 controls to stick on Custom.
  const primaryHubPerm =
    scope === "hub"
      ? (hubEntries.find((e) => e.paymentsSupported && e.online) ??
          hubEntries.find((e) => e.paymentsSupported) ??
          hubEntries.find((e) => e.online))?.resolved ?? effective
      : effective;
  const primaryHubExtended =
    scope === "hub"
      ? (hubEntries.find((e) => e.extended && e.online) ??
          hubEntries.find((e) => e.extended) ??
          hubEntries.find((e) => e.online))?.resolved ?? effective
      : effective;

  return {
    hubEntries,
    hubPermDrift,
    hubAgentDrift,
    hubAddSitesDrift: hubDriftFor((eff) => eff.allowAgentsToAddSites),
    hubSecretsDrift: hubDriftFor((eff) => eff.agentSecretsSignIn),
    hubSysMgmtDrift: hubDriftFor((eff) => eff.systemManagement, { extendedOnly: true }),
    hubSecConfigDrift: hubDriftFor((eff) => eff.securityConfig, { extendedOnly: true }),
    hubPaymentsDrift: hubDriftFor((eff) => eff.agentPayments, { paymentsOnly: true }),
    hubAutoLaunchDrift: hubDriftFor((eff) => eff.autoLaunchBrowser),
    hubRunInBgDrift: hubDriftFor((eff) => eff.runInBackground),
    hubPopupsDrift: hubDriftFor((eff) => eff.popups, { extendedOnly: true }),
    hubKeepAwakeDrift: hubDriftFor((eff) => eff.keepAwake),
    hubAutoUpdateDrift: hubDriftFor((eff) => eff.autoUpdate, { extendedOnly: true }),
    displayedPermEffective: scope === "hub" ? primaryHubPerm : effective,
    displayedAgentEffective: scope === "hub" ? primaryHubExtended : effective,
  };
}

export function getControlLayer(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
) {
  return scope === "profile" && profile
    ? (c.profiles[profile.id] ??= {})
    : scope === "node"
      ? c.node
      : c.hub;
}

export function cleanupEmptyProfileLayer(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
) {
  if (scope === "profile" && profile && c.profiles[profile.id] && Object.keys(c.profiles[profile.id]!).length === 0) {
    delete c.profiles[profile.id];
  }
}

function parentOfScope(c: ControlState["controls"], scope: Scope["level"]) {
  return scope === "profile"
    ? resolveControls({ ...c, profiles: {} })
    : resolveControls({ ...c, node: {}, profiles: {} });
}

export function resolveAtScope(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
) {
  return scope === "profile" && profile
    ? resolveControls(c, { profileId: profile.id, profileProtected: profile.isProtected })
    : resolveControls(scope === "node" ? { ...c, profiles: {} } : { ...c, node: {}, profiles: {} });
}

export function applyPermissionPresetToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  preset: Exclude<PermissionsPreset, "custom">,
) {
  const bundle = PRESET_BUNDLES[preset];
  const before = resolveAtScope(c, scope, profile);
  const target = getControlLayer(c, scope, profile);
  const parent = parentOfScope(c, scope);
  delete target.stagingEnabled;
  delete target.filesAndStaging;
  delete target.destructive;
  delete target.submitAndDestructive;
  // Do not keep the legacy combined preset: it would alter agent-action defaults at this layer.
  if (target.permissionsPreset && target.permissionsPreset !== "custom") {
    writeAgentActions(target, before);
  }
  delete target.permissionsPreset;

  const permKeys: readonly PermissionBooleanKey[] = [
    "strictMode",
    "read",
    "write",
    "files",
    "submitAndDelete",
  ];
  for (const k of permKeys) {
    if (scope !== "hub" && bundle[k] === parent[k]) {
      delete target[k];
    } else {
      target[k] = bundle[k];
    }
  }
  cleanupEmptyProfileLayer(c, scope, profile);
}

export function applyPermissionBoolFlagToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  field: PermissionBooleanKey,
  nextValue: boolean,
) {
  const before = resolveAtScope(c, scope, profile);
  const target = getControlLayer(c, scope, profile);
  const parent = parentOfScope(c, scope);
  if (field === "files") {
    delete target.stagingEnabled;
    delete target.filesAndStaging;
  }
  if (field === "submitAndDelete") {
    delete target.destructive;
    delete target.submitAndDestructive;
  }
  // Materialize legacy combined preset before mutating an individual flag so sibling flags stay intact.
  if (target.permissionsPreset && target.permissionsPreset !== "custom") {
    writeAgentActions(target, before);
    const permKeys: readonly PermissionBooleanKey[] = [
      "strictMode",
      "read",
      "write",
      "files",
      "submitAndDelete",
    ];
    for (const k of permKeys) {
      if (k !== field) {
        if (scope !== "hub" && before[k] === parent[k]) delete target[k];
        else target[k] = before[k];
      }
    }
    delete target.permissionsPreset;
  }
  if (scope !== "hub" && nextValue === parent[field]) {
    delete target[field];
  } else {
    target[field] = nextValue;
  }
  cleanupEmptyProfileLayer(c, scope, profile);
}

export function applyAgentPresetToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  preset: Exclude<AgentActionsPreset, "custom">,
) {
  const target = getControlLayer(c, scope, profile);
  const parent = parentOfScope(c, scope);
  writeAgentActions(target, preset);
  if (scope !== "hub") {
    delete target.agentActionsPreset;
    if (target.allowAgentsToAddSites === parent.allowAgentsToAddSites) delete target.allowAgentsToAddSites;
    if (target.agentSecretsSignIn === parent.agentSecretsSignIn) delete target.agentSecretsSignIn;
    if (target.systemManagement === parent.systemManagement) delete target.systemManagement;
    if (target.securityConfig === parent.securityConfig) delete target.securityConfig;
  }
  cleanupEmptyProfileLayer(c, scope, profile);
}

export function applyAgentActionToControls<
  K extends "allowAgentsToAddSites" | "agentSecretsSignIn" | "systemManagement" | "securityConfig" | "agentPayments",
>(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  field: K,
  value: ResolvedControls[K],
) {
  const before = resolveAtScope(c, scope, profile);
  const target = getControlLayer(c, scope, profile);
  const parent = parentOfScope(c, scope);
  if (field !== "agentPayments") {
    if (target.agentActionsPreset && target.agentActionsPreset !== "custom") {
      writeAgentActions(target, before);
    }
    delete target.agentActionsPreset;
  }
  if (
    scope !== "hub" &&
    value === parent[field] &&
    (field === "agentPayments" || !target.permissionsPreset || target.permissionsPreset === "custom")
  ) {
    delete target[field];
  } else if (field === "allowAgentsToAddSites" && typeof value === "boolean") {
    target.allowAgentsToAddSites = value;
  } else if (field === "agentSecretsSignIn" && typeof value === "string") {
    target.agentSecretsSignIn = value as TriStatePermission;
  } else if (field === "systemManagement" && typeof value === "string") {
    target.systemManagement = value as TriStatePermission;
  } else if (field === "securityConfig" && (value === "block" || value === "ask")) {
    target.securityConfig = value;
  } else if (field === "agentPayments" && (value === "block" || value === "ask" || value === "allow")) {
    target.agentPayments = value;
  }
  cleanupEmptyProfileLayer(c, scope, profile);
}

export function applyAutoUpdateToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  parentAutoUpdate: boolean,
  enabled: boolean,
) {
  const target = scope === "node" ? c.node : c.hub;
  if (scope === "node" && parentAutoUpdate === enabled) {
    delete target.autoUpdate;
  } else {
    target.autoUpdate = enabled;
  }
}

export function applyAutoLaunchToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  parentAutoLaunch: TriStatePermission,
  nextMode: TriStatePermission,
) {
  const target = getControlLayer(c, scope, profile);
  if (scope !== "hub" && nextMode === parentAutoLaunch) {
    delete target.autoLaunchBrowser;
    delete target.autoLaunch;
  } else {
    target.autoLaunchBrowser = nextMode;
    delete target.autoLaunch;
  }
}

export function applyRunInBgToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  parentRunInBg: RunInBackgroundMode,
  mode: RunInBackgroundMode,
) {
  const target = getControlLayer(c, scope, profile);
  delete target.headlessMode;
  if (scope !== "hub" && mode === parentRunInBg) {
    delete target.runInBackground;
  } else {
    target.runInBackground = mode;
  }
}

export function applyPopupsToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  profile: PortalProfile | undefined,
  parentPopups: PopupDecision,
  mode: PopupDecision,
) {
  const target = getControlLayer(c, scope, profile);
  if (scope !== "hub" && mode === parentPopups) {
    delete target.popups;
  } else {
    target.popups = mode;
  }
  cleanupEmptyProfileLayer(c, scope, profile);
}

export function applyKeepAwakeToControls(
  c: ControlState["controls"],
  scope: Scope["level"],
  parentKeepAwake: KeepAwakeMode,
  mode: KeepAwakeMode,
) {
  const target = scope === "node" ? c.node : c.hub;
  delete target.awake;
  if (scope === "node" && parentKeepAwake === mode) {
    delete target.keepAwake;
  } else {
    target.keepAwake = mode;
  }
}
