import { useMemo, useState } from "react";
import type { KeepAwakeMode, PermissionsPreset, PopupDecision, RunInBackgroundMode, TriStateControlMode } from "../../../src/contracts/controls";
import { PERMISSION_PRESET_CONFIGS, resolveControls, type ResolvedControls } from "../../../src/contracts/resolve-controls";
import type { PortalSnapshot, ControlState } from "../types";
import { OsIdentityIcon, PortalIcon, type IconName } from "./Icons";
import { PortalModal } from "./Modals";

type CanonicalControlKey =
  | "autoLaunchBrowser"
  | "strictMode"
  | "read"
  | "write"
  | "files"
  | "submitAndDelete"
  | "allowAgentsToAddSites"
  | "agentSecretsSignIn"
  | "systemManagement"
  | "securityConfig"
  | "agentPayments"
  | "internalPages"
  | "popups"
  | "runInBackground";

export const labels: Record<CanonicalControlKey, string> = {
  autoLaunchBrowser: "Auto-launch",
  strictMode: "Strict mode",
  read: "Read",
  write: "Write",
  files: "Files",
  submitAndDelete: "Submit & delete",
  allowAgentsToAddSites: "Add sites",
  agentSecretsSignIn: "Secrets & sign-in",
  systemManagement: "System management",
  securityConfig: "Security config",
  agentPayments: "Payments",
  internalPages: "Internal browser pages",
  popups: "Pop-ups",
  runInBackground: "Run in background",
};

export const activeControlKeys: ReadonlyArray<CanonicalControlKey> = [
  "autoLaunchBrowser",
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
  "runInBackground",
];

type States = Record<string, ControlState>;
type Props = Pick<
  PortalSnapshot,
  "nodes" | "profiles" | "clients"
> & {
  draft: States;
  states: States;
  scope: string;
  scopeLabel?: string;
  busy: boolean;
  readOnly?: boolean;
  grantText: string;
  conflictError?: string | null;
  onReloadLatest?: () => void;
  close: () => void;
  save: (next: States) => void;
};

interface ChangeDelta {
  id: string;
  icon: IconName;
  label: string;
  fromValue?: string;
  value: string;
  tone: "allow" | "warn" | "deny" | "neutral";
}

function formatPresetLabel(preset: PermissionsPreset): string {
  switch (preset) {
    case "block": return "Block";
    case "ask": return "Ask";
    case "allow": return "Allow";
    case "custom": return "Custom";
  }
}

function deriveResolvedPermissionPreset(resolved: ResolvedControls): PermissionsPreset {
  for (const preset of ["block", "ask", "allow"] as const) {
    const cfg = PERMISSION_PRESET_CONFIGS[preset];
    if (
      resolved.strictMode === cfg.strictMode &&
      resolved.read === cfg.read &&
      resolved.write === cfg.write &&
      resolved.files === cfg.files &&
      resolved.submitAndDelete === cfg.submitAndDelete
    ) {
      return preset;
    }
  }
  return "custom";
}

type TriStateControlKey =
  | "agentSecretsSignIn"
  | "autoLaunchBrowser"
  | "systemManagement"
  | "securityConfig"
  | "agentPayments"
  | "internalPages";

const TRI_STATE_CONTROL_KEYS = new Set<CanonicalControlKey>([
  "agentSecretsSignIn",
  "autoLaunchBrowser",
  "systemManagement",
  "securityConfig",
  "agentPayments",
  "internalPages",
]);

function isTriStateControlKey(key: CanonicalControlKey): key is TriStateControlKey {
  return TRI_STATE_CONTROL_KEYS.has(key);
}

function formatControlValue(key: CanonicalControlKey, resolved: ResolvedControls): string {
  if (key === "runInBackground") return formatRunInBackgroundLabel(resolved.runInBackground);
  if (key === "popups") return formatPopupLabel(resolved.popups);
  if (isTriStateControlKey(key)) return formatTriStateLabel(resolved[key]);
  return resolved[key] ? "On" : "Off";
}

function formatPopupLabel(value: PopupDecision) {
  if (value === "auto") return "Auto";
  if (value === "allow") return "Allow";
  if (value === "ask") return "Ask";
  return "Block";
}

function formatAwakeLabel(value: KeepAwakeMode) {
  if (value === "running") return "While running";
  if (value === "always") return "Always";
  return "Off";
}

function formatRunInBackgroundLabel(value: RunInBackgroundMode) {
  if (value === "auto") return "Auto";
  if (value === "on") return "On";
  return "Off";
}

function formatTriStateLabel(value: TriStateControlMode) {
  if (value === "allow") return "Allow";
  if (value === "ask") return "Ask";
  return "Block";
}

function iconForControlKey(key: CanonicalControlKey): IconName {
  switch (key) {
    case "strictMode":
    case "securityConfig":
      return "shield";
    case "agentPayments":
      return "creditCard";
    case "agentSecretsSignIn":
      return "key";
    case "files":
      return "download";
    case "submitAndDelete":
      return "alert";
    case "autoLaunchBrowser":
    case "runInBackground":
      return "monitor";
    case "systemManagement":
    case "internalPages":
      return "sliders";
    case "popups":
      return "externalLink";
    case "allowAgentsToAddSites":
      return "globe";
    case "read":
      return "eye";
    case "write":
      return "zap";
  }
}

function deltaForControlKey(
  key: CanonicalControlKey,
  beforeResolved: ResolvedControls | undefined,
  resolved: ResolvedControls,
): ChangeDelta {
  const fromValue = beforeResolved ? formatControlValue(key, beforeResolved) : undefined;
  if (key === "runInBackground") {
    const val = resolved.runInBackground;
    return {
      id: `${key}:${fromValue ?? ""}:${val}`,
      icon: iconForControlKey(key),
      label: labels[key],
      fromValue,
      value: formatRunInBackgroundLabel(val),
      tone: val === "on" ? "allow" : val === "off" ? "deny" : "neutral",
    };
  }
  if (key === "popups") {
    const val = resolved.popups;
    return {
      id: `${key}:${fromValue ?? ""}:${val}`,
      icon: iconForControlKey(key),
      label: labels[key],
      fromValue,
      value: formatPopupLabel(val),
      tone: val === "allow" ? "allow" : val === "ask" ? "warn" : val === "block" ? "deny" : "neutral",
    };
  }
  if (isTriStateControlKey(key)) {
    const val = resolved[key];
    return {
      id: `${key}:${fromValue ?? ""}:${val}`,
      icon: iconForControlKey(key),
      label: labels[key],
      fromValue,
      value: formatTriStateLabel(val),
      tone: val === "allow" ? "allow" : val === "ask" ? "warn" : "deny",
    };
  }
  const on = resolved[key];
  return {
    id: `${key}:${fromValue ?? ""}:${on ? "1" : "0"}`,
    icon: iconForControlKey(key),
    label: labels[key],
    fromValue,
    value: on ? "On" : "Off",
    tone: key === "strictMode" ? (on ? "warn" : "allow") : on ? "allow" : "deny",
  };
}

const PERMISSION_PRESET_KEYS: ReadonlyArray<CanonicalControlKey> = [
  "strictMode",
  "read",
  "write",
  "files",
  "submitAndDelete",
  "allowAgentsToAddSites",
  "agentSecretsSignIn",
];

const AGENT_ACTIONS_PRESET_KEYS: ReadonlyArray<CanonicalControlKey> = [
  "allowAgentsToAddSites",
  "agentSecretsSignIn",
  "systemManagement",
  "securityConfig",
];

function writeLayerKeyFromResolved(
  layer: ControlState["controls"]["profiles"][string],
  key: CanonicalControlKey,
  resolved: ResolvedControls,
): void {
  if (key === "runInBackground") {
    layer.runInBackground = resolved.runInBackground;
  } else if (key === "popups") {
    layer.popups = resolved.popups;
  } else if (key === "agentSecretsSignIn") {
    layer.agentSecretsSignIn = resolved.agentSecretsSignIn;
  } else if (key === "systemManagement") {
    layer.systemManagement = resolved.systemManagement;
  } else if (key === "securityConfig") {
    layer.securityConfig = resolved.securityConfig;
  } else if (key === "agentPayments") {
    layer.agentPayments = resolved.agentPayments;
  } else if (key === "internalPages") {
    layer.internalPages = resolved.internalPages;
  } else if (key === "autoLaunchBrowser") {
    layer.autoLaunchBrowser = resolved.autoLaunchBrowser;
    delete layer.autoLaunch;
  } else {
    layer[key] = resolved[key];
  }
}

function clearLayerOverrideKeys(
  layer: ControlState["controls"]["profiles"][string],
  keys: readonly CanonicalControlKey[],
  options?: {
    preserveResolved?: ResolvedControls;
    parentResolved?: ResolvedControls;
    clearKeepAwake?: boolean;
    clearAutoUpdate?: boolean;
  },
): void {
  const clearingSet = new Set(keys);
  const preserve = options?.preserveResolved;
  const parent = options?.parentResolved;

  // Before dropping a preset field on this layer, materialize any unrelated keys governed by that
  // preset whose resolved value differs from the parent so adopting one key never widens another.
  if (layer.permissionsPreset && keys.some((k) => PERMISSION_PRESET_KEYS.includes(k))) {
    if (preserve && parent) {
      for (const other of PERMISSION_PRESET_KEYS) {
        if (!clearingSet.has(other) && preserve[other] !== parent[other]) {
          writeLayerKeyFromResolved(layer, other, preserve);
        }
      }
    }
    delete layer.permissionsPreset;
  }
  if (layer.agentActionsPreset && keys.some((k) => AGENT_ACTIONS_PRESET_KEYS.includes(k))) {
    if (preserve && parent) {
      for (const other of AGENT_ACTIONS_PRESET_KEYS) {
        if (!clearingSet.has(other) && preserve[other] !== parent[other]) {
          writeLayerKeyFromResolved(layer, other, preserve);
        }
      }
    }
    delete layer.agentActionsPreset;
  }

  for (const k of keys) {
    if (k === "autoLaunchBrowser") {
      delete layer.autoLaunchBrowser;
      delete layer.autoLaunch;
    } else if (k === "files") {
      delete layer.files;
      delete layer.filesAndStaging;
      delete layer.stagingEnabled;
    } else if (k === "submitAndDelete") {
      delete layer.submitAndDelete;
      delete layer.submitDelete;
      delete layer.submitAndDestructive;
      delete layer.destructive;
    } else if (k === "runInBackground") {
      delete layer.runInBackground;
      delete layer.headlessMode;
    } else {
      delete layer[k];
    }
  }
  if (options?.clearKeepAwake) {
    delete layer.keepAwake;
    delete layer.awake;
  }
  if (options?.clearAutoUpdate) {
    delete layer.autoUpdate;
  }
}

function getRequestedChangedKeysForScope(
  draft: States,
  states: States,
  scope: string,
  machine?: string,
): CanonicalControlKey[] {
  const changed = new Set<CanonicalControlKey>();
  const entries =
    scope === "hub"
      ? Object.entries(draft)
      : machine && draft[machine]
        ? ([[machine, draft[machine]!]] as Array<[string, ControlState]>)
        : Object.entries(draft);
  for (const [m, state] of entries) {
    const before = states[m]?.controls;
    if (!before) continue;
    const prevParent = resolveTargetParent(before, scope);
    const nextParent = resolveTargetParent(state.controls, scope);
    for (const k of activeControlKeys) {
      if (prevParent[k] !== nextParent[k]) {
        changed.add(k);
      }
    }
  }
  return activeControlKeys.filter((k) => changed.has(k));
}

function getNodeOverrideMask(
  before: ControlState["controls"],
  after: ControlState["controls"],
  requestedHubKeys?: readonly CanonicalControlKey[],
): { keys: CanonicalControlKey[]; keepAwake: boolean; autoUpdate: boolean } {
  const prevHub = resolveControls({ ...before, node: {}, profiles: {} });
  const nextHub = resolveControls({ ...after, node: {}, profiles: {} });
  const nextNode = resolveControls({ ...after, profiles: {} });
  const changedHubKeys =
    requestedHubKeys ?? activeControlKeys.filter((k) => prevHub[k] !== nextHub[k]);
  const maskedKeys = changedHubKeys.filter((k) => nextNode[k] !== nextHub[k]);
  const keepAwake = prevHub.keepAwake !== nextHub.keepAwake && nextNode.keepAwake !== nextHub.keepAwake;
  const autoUpdate = prevHub.autoUpdate !== nextHub.autoUpdate && nextNode.autoUpdate !== nextHub.autoUpdate;
  return { keys: maskedKeys, keepAwake, autoUpdate };
}

function resolveTargetParent(controls: ControlState["controls"], scope: string): ResolvedControls {
  return scope === "hub"
    ? resolveControls({ ...controls, node: {}, profiles: {} })
    : resolveControls({ ...controls, profiles: {} });
}

export function applyControlImpactSelection(params: {
  draft: States;
  states: States;
  profiles: PortalSnapshot["profiles"];
  scope: string;
  excluded: readonly string[];
  adoptOverrides: readonly string[];
  adoptNodeOverrides?: readonly string[];
}): States {
  const { draft, states, profiles, scope, excluded, adoptOverrides, adoptNodeOverrides = [] } = params;
  const next = structuredClone(draft);
  const globalChangedKeys =
    scope === "hub" ? getRequestedChangedKeysForScope(draft, states, "hub") : undefined;

  for (const [machine, state] of Object.entries(next)) {
    const before = states[machine]?.controls;
    if (!before) continue;
    const scopedChangedKeys =
      scope === "hub"
        ? (globalChangedKeys ?? [])
        : getRequestedChangedKeysForScope(draft, states, scope, machine);

    // Clear ONLY conflicting device-level overrides for keys changed in this Global edit.
    if (scope === "hub" && adoptNodeOverrides.includes(machine)) {
      const mask = getNodeOverrideMask(before, state.controls, scopedChangedKeys);
      if (mask.keys.length > 0 || mask.keepAwake || mask.autoUpdate) {
        const nodeBeforeAdopt = resolveControls({ ...state.controls, profiles: {} });
        const hubTarget = resolveControls({ ...state.controls, node: {}, profiles: {} });
        clearLayerOverrideKeys(state.controls.node, mask.keys, {
          preserveResolved: nodeBeforeAdopt,
          parentResolved: hubTarget,
          clearKeepAwake: mask.keepAwake,
          clearAutoUpdate: mask.autoUpdate,
        });
      }
    }

    const targetParent = resolveTargetParent(state.controls, scope);

    for (const p of profiles.filter((p) => p.nodeId === machine)) {
      const token = `${machine}:${p.id}`;

      // Clear ONLY conflicting profile overrides for keys actually changed in the requested edit,
      // preserving every unrelated profile override (e.g. Files stays Off when editing Write).
      if (adoptOverrides.includes(token) && !p.isProtected) {
        const existingLayer = state.controls.profiles[p.id];
        if (existingLayer) {
          const afterWithOverride = resolveControls(state.controls, { profileId: p.id, profileProtected: p.isProtected });
          const effectiveKeysToCheck =
            scopedChangedKeys.length > 0 ? scopedChangedKeys : activeControlKeys;
          const conflictingKeys = effectiveKeysToCheck.filter(
            (k) => afterWithOverride[k] !== targetParent[k],
          );
          if (conflictingKeys.length > 0) {
            clearLayerOverrideKeys(existingLayer, conflictingKeys, {
              preserveResolved: afterWithOverride,
              parentResolved: targetParent,
            });
            if (Object.keys(existingLayer).length === 0) {
              delete state.controls.profiles[p.id];
            }
          }
        }
        continue;
      }

      // Preserve prior values as a profile override when the user detaches an inheriting branch.
      if (p.isProtected || !excluded.includes(token)) continue;
      const old = resolveControls(before, { profileId: p.id, profileProtected: p.isProtected });
      const after = resolveControls(state.controls, { profileId: p.id, profileProtected: p.isProtected });
      for (const k of activeControlKeys) {
        if (old[k] !== after[k]) {
          const target = (state.controls.profiles[p.id] ??= {});
          writeLayerKeyFromResolved(target, k, old);
        }
      }
    }
  }
  return next;
}

export function ControlImpactBody({
  nodes,
  profiles,
  clients,
  draft,
  states,
  scope,
  busy,
  readOnly = false,
  grantText,
  conflictError,
  onReloadLatest,
  close,
  save,
}: Props) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const [adoptOverrides, setAdoptOverrides] = useState<string[]>([]);
  const [adoptNodeOverrides, setAdoptNodeOverrides] = useState<string[]>([]);

  // Single authoritative resolved selection driving Delta Ribbon, Topology preview, and Save.
  const resolvedSelection = useMemo(
    () =>
      applyControlImpactSelection({
        draft,
        states,
        profiles,
        scope,
        excluded,
        adoptOverrides,
        adoptNodeOverrides,
      }),
    [draft, states, profiles, scope, excluded, adoptOverrides, adoptNodeOverrides],
  );

  // Delta Ribbon: derives from the resolved selection + requested scope edit so every effective
  // permission change (including any adopted override) is surfaced accurately before saving.
  const deltaItems = useMemo<ChangeDelta[]>(() => {
    const seen = new Map<string, ChangeDelta>();
    const recordResolvedDiff = (beforeResolved: ResolvedControls, afterResolved: ResolvedControls) => {
      const prevPreset = deriveResolvedPermissionPreset(beforeResolved);
      const nextPreset = deriveResolvedPermissionPreset(afterResolved);
      if (prevPreset !== nextPreset) {
        const presetTone = nextPreset === "allow" ? "allow" : nextPreset === "block" ? "deny" : "warn";
        seen.set(`preset:${prevPreset}:${nextPreset}`, {
          id: `preset:${prevPreset}:${nextPreset}`,
          icon: "sliders",
          label: "Preset",
          fromValue: formatPresetLabel(prevPreset),
          value: formatPresetLabel(nextPreset),
          tone: presetTone,
        });
      }
      for (const k of activeControlKeys) {
        if (beforeResolved[k] !== afterResolved[k]) {
          const delta = deltaForControlKey(k, beforeResolved, afterResolved);
          seen.set(delta.id, delta);
        }
      }
    };

    for (const [machine, state] of Object.entries(resolvedSelection)) {
      const before = states[machine]?.controls;
      if (!before) continue;
      if (scope !== "profile") {
        const prevParent = resolveTargetParent(before, scope);
        const nextParent = resolveTargetParent(state.controls, scope);
        recordResolvedDiff(prevParent, nextParent);
      }
      for (const p of profiles.filter((item) => item.nodeId === machine)) {
        const old = resolveControls(before, { profileId: p.id, profileProtected: p.isProtected });
        const after = resolveControls(state.controls, { profileId: p.id, profileProtected: p.isProtected });
        recordResolvedDiff(old, after);
      }
      const beforeNode = resolveControls(before);
      const afterNode = resolveControls(state.controls);
      const beforeScope = scope !== "profile" ? resolveTargetParent(before, scope) : beforeNode;
      const afterScope = scope !== "profile" ? resolveTargetParent(state.controls, scope) : afterNode;
      if (beforeScope.keepAwake !== afterScope.keepAwake || beforeNode.keepAwake !== afterNode.keepAwake) {
        const fromRaw = beforeScope.keepAwake !== afterScope.keepAwake ? beforeScope.keepAwake : beforeNode.keepAwake;
        const toRaw = beforeScope.keepAwake !== afterScope.keepAwake ? afterScope.keepAwake : afterNode.keepAwake;
        const fromVal = formatAwakeLabel(fromRaw);
        const val = formatAwakeLabel(toRaw);
        seen.set(`keepAwake:${fromVal}:${val}`, {
          id: `keepAwake:${fromVal}:${val}`,
          icon: "clock",
          label: "Keep awake",
          fromValue: fromVal,
          value: val,
          tone: toRaw === "off" ? "deny" : "allow",
        });
      }
      if (beforeScope.autoUpdate !== afterScope.autoUpdate || beforeNode.autoUpdate !== afterNode.autoUpdate) {
        const fromRaw = beforeScope.autoUpdate !== afterScope.autoUpdate ? beforeScope.autoUpdate : beforeNode.autoUpdate;
        const toRaw = beforeScope.autoUpdate !== afterScope.autoUpdate ? afterScope.autoUpdate : afterNode.autoUpdate;
        const fromVal = fromRaw ? "On" : "Off";
        const val = toRaw ? "On" : "Off";
        seen.set(`autoUpdate:${fromVal}:${val}`, {
          id: `autoUpdate:${fromVal}:${val}`,
          icon: "refresh",
          label: "Update notifications",
          fromValue: fromVal,
          value: val,
          tone: toRaw ? "allow" : "deny",
        });
      }
      if (JSON.stringify(before.grants) !== JSON.stringify(state.controls.grants)) {
        seen.set("grants", {
          id: "grants",
          icon: "shield",
          label: grantText,
          value: "",
          tone: "neutral",
        });
      }
    }
    return Array.from(seen.values());
  }, [resolvedSelection, states, scope, profiles, grantText]);

  const topology = useMemo(() => {
    let totalSelectedProfiles = 0;
    const globalChangedKeys =
      scope === "hub" ? getRequestedChangedKeysForScope(draft, states, "hub") : undefined;

    const nodesPreview = Object.entries(draft).map(([machine, state]) => {
      const machineInfo = nodes.find((n) => n.id === machine);
      const before = states[machine]?.controls;
      const resolvedControlsState = resolvedSelection[machine]?.controls ?? state.controls;
      const isOffline = machineInfo?.status === "offline";
      const scopedChangedKeys =
        scope === "hub"
          ? (globalChangedKeys ?? [])
          : getRequestedChangedKeysForScope(draft, states, scope, machine);
      const nodeMask =
        scope === "hub" && before
          ? getNodeOverrideMask(before, state.controls, scopedChangedKeys)
          : { keys: [] as CanonicalControlKey[], keepAwake: false, autoUpdate: false };
      const hasNodeOverride = nodeMask.keys.length > 0 || nodeMask.keepAwake || nodeMask.autoUpdate;
      const nodeOverrideCleared = hasNodeOverride && adoptNodeOverrides.includes(machine);
      const previewBaseControls = {
        ...state.controls,
        node: nodeOverrideCleared ? resolvedControlsState.node : state.controls.node,
      };
      const targetParent = resolveTargetParent(previewBaseControls, scope);

      const deviceChanges: ChangeDelta[] = [];
      if (before) {
        const beforeNode = resolveControls(before);
        const afterNode = resolveControls(resolvedControlsState);
        if (beforeNode.keepAwake !== afterNode.keepAwake) {
          const fromVal = formatAwakeLabel(beforeNode.keepAwake);
          const val = formatAwakeLabel(afterNode.keepAwake);
          deviceChanges.push({
            id: `keepAwake-${machine}`,
            icon: "clock",
            label: "Keep awake",
            fromValue: fromVal,
            value: val,
            tone: afterNode.keepAwake === "off" ? "deny" : "allow",
          });
        }
        if (beforeNode.autoUpdate !== afterNode.autoUpdate) {
          const fromVal = beforeNode.autoUpdate ? "On" : "Off";
          const val = afterNode.autoUpdate ? "On" : "Off";
          deviceChanges.push({
            id: `autoUpdate-${machine}`,
            icon: "refresh",
            label: "Update notifications",
            fromValue: fromVal,
            value: val,
            tone: afterNode.autoUpdate ? "allow" : "deny",
          });
        }
      }
      for (const c of clients.filter(
        (c) =>
          c.nodeId === machine &&
          before?.advanced.includes(c.id) !== state.controls.advanced.includes(c.id),
      )) {
        const on = state.controls.advanced.includes(c.id);
        deviceChanges.push({
          id: `adv-${c.id}`,
          icon: "terminal",
          label: c.name,
          value: on ? "Advanced" : "Standard",
          tone: on ? "allow" : "neutral",
        });
      }
      for (const c of clients.filter(
        (c) =>
          c.nodeId === machine &&
          Boolean(before?.clients?.[c.id]?.disabled) !==
            Boolean(state.controls.clients?.[c.id]?.disabled),
      )) {
        const paused = Boolean(state.controls.clients?.[c.id]?.disabled);
        deviceChanges.push({
          id: `toggle-${c.id}`,
          icon: paused ? "pause" : "play",
          label: c.name,
          value: paused ? "Paused" : "Active",
          tone: paused ? "deny" : "allow",
        });
      }

      const machineProfiles = profiles.filter((p) => p.nodeId === machine);
      const profileEntries = machineProfiles.map((p) => {
        const token = `${machine}:${p.id}`;
        const afterBeforeProfileChoice = resolveControls(previewBaseControls, { profileId: p.id, profileProtected: p.isProtected });
        const afterResolved = resolveControls(resolvedControlsState, { profileId: p.id, profileProtected: p.isProtected });
        const old = before ? resolveControls(before, { profileId: p.id, profileProtected: p.isProtected }) : undefined;
        const changed = activeControlKeys.filter((k) => old?.[k] !== afterBeforeProfileChoice[k]);
        const hasProfileOverride = Boolean(
          before?.profiles[p.id] && Object.keys(before.profiles[p.id]!).length > 0,
        );
        const overrideCheckKeys =
          scopedChangedKeys.length > 0 ? scopedChangedKeys : activeControlKeys;
        const differsFromTargetOnEditedKeys =
          scope !== "profile" &&
          !p.isProtected &&
          hasProfileOverride &&
          overrideCheckKeys.some((k) => afterBeforeProfileChoice[k] !== targetParent[k]);
        const maskedByNodeOnly =
          !hasProfileOverride &&
          hasNodeOverride &&
          !nodeOverrideCleared &&
          !p.isProtected &&
          changed.length === 0;

        const canExclude = scope !== "profile" && changed.length > 0 && !p.isProtected;
        const canAdoptOverride = !canExclude && differsFromTargetOnEditedKeys;
        const isInteractive = canExclude || canAdoptOverride;
        const isSelected = canExclude
          ? !excluded.includes(token)
          : canAdoptOverride
            ? adoptOverrides.includes(token)
            : false;

        const effectiveChanged = activeControlKeys.some((k) => old?.[k] !== afterResolved[k]);
        const isUnchanged = !p.isProtected && !canExclude && !canAdoptOverride && !maskedByNodeOnly;

        const flowKind: "flowing" | "forked" | "locked" | "settled" = p.isProtected
          ? "locked"
          : isSelected
            ? "flowing"
            : canExclude || canAdoptOverride || maskedByNodeOnly
              ? "forked"
              : "settled";

        const statusMeta: { label: string; tone: "allow" | "warn" | "muted" | "locked" } = p.isProtected
          ? { label: "Protected", tone: "locked" }
          : canExclude
            ? isSelected
              ? { label: isOffline ? "Queued" : "Updating", tone: "allow" }
              : { label: "Keep current", tone: "warn" }
            : canAdoptOverride
              ? isSelected
                ? { label: effectiveChanged ? "Inheriting change" : "Clear override", tone: "allow" }
                : { label: "Override", tone: "warn" }
              : maskedByNodeOnly
                ? { label: "Device override", tone: "warn" }
                : { label: "Already set", tone: "muted" };

        return {
          profile: p,
          token,
          canExclude,
          canAdoptOverride,
          isInteractive,
          isSelected,
          isUnchanged,
          flowKind,
          statusMeta,
        };
      });

      const eligibleCount = profileEntries.filter((entry) => entry.isInteractive).length;
      const selectedCount = profileEntries.filter((entry) => entry.isInteractive && entry.isSelected).length;
      totalSelectedProfiles += selectedCount;

      return {
        machine,
        machineInfo,
        isOffline,
        hasNodeOverride,
        nodeOverrideCleared,
        deviceChanges,
        visibleEntries: profileEntries.filter((entry) => !entry.isUnchanged),
        unchangedEntries: profileEntries.filter((entry) => entry.isUnchanged),
        totalProfiles: profileEntries.length,
        eligibleCount,
        selectedCount,
      };
    });
    return { nodesPreview, totalSelectedProfiles };
  }, [draft, states, resolvedSelection, nodes, profiles, clients, scope, excluded, adoptOverrides, adoptNodeOverrides]);

  function apply() {
    if (readOnly) return;
    save(resolvedSelection);
  }

  const ctaLabel = busy
    ? "Saving…"
    : topology.totalSelectedProfiles > 0
      ? `Apply to ${topology.totalSelectedProfiles} ${topology.totalSelectedProfiles === 1 ? "profile" : "profiles"}`
      : "Apply change";

  return (
    <div className="modal-body impact-inspector">
      {conflictError && (
        <div className="impact-conflict-banner" role="alert">
          <div className="impact-conflict-copy">
            <PortalIcon name="alert" size={15} />
            <span>{conflictError}</span>
          </div>
          {onReloadLatest && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={busy}
              onClick={onReloadLatest}
            >
              <PortalIcon name="refresh" size={13} />
              <span>Reload latest controls</span>
            </button>
          )}
        </div>
      )}

      {deltaItems.length > 0 && (
        <section className="impact-delta-ribbon" aria-label="Changes">
          {deltaItems.map((delta) => (
            <div key={delta.id} className={`impact-delta-pill is-${delta.tone}`}>
              <span className="impact-delta-icon" aria-hidden="true">
                <PortalIcon name={delta.icon} size={13} />
              </span>
              <span className="impact-delta-label">{delta.label}</span>
              {delta.value && (
                <strong className="impact-delta-transition">
                  {delta.fromValue && delta.fromValue !== delta.value
                    ? `${delta.fromValue} → ${delta.value}`
                    : delta.value}
                </strong>
              )}
            </div>
          ))}
        </section>
      )}

      <div className="impact-topology">
        {topology.nodesPreview.map(({
          machine,
          machineInfo,
          isOffline,
          hasNodeOverride,
          nodeOverrideCleared,
          deviceChanges,
          visibleEntries,
          unchangedEntries,
          totalProfiles,
          eligibleCount,
          selectedCount,
        }) => {
          const countLabel =
            eligibleCount > 0
              ? `${selectedCount} of ${eligibleCount} ${eligibleCount === 1 ? "profile" : "profiles"}`
              : deviceChanges.length > 0
                ? `${deviceChanges.length} device ${deviceChanges.length === 1 ? "change" : "changes"}`
                : `0 of ${totalProfiles} ${totalProfiles === 1 ? "profile" : "profiles"}`;
          const nodeFlowActive = selectedCount > 0 || nodeOverrideCleared || deviceChanges.length > 0;

          const renderProfileBranch = (entry: (typeof visibleEntries)[number]) => {
            const {
              profile: p,
              token,
              canExclude,
              canAdoptOverride,
              isInteractive,
              isSelected,
              flowKind,
              statusMeta,
            } = entry;

            const toggle = () => {
              if (canExclude) {
                setExcluded((prev) =>
                  prev.includes(token) ? prev.filter((item) => item !== token) : [...prev, token],
                );
              } else if (canAdoptOverride) {
                setAdoptOverrides((prev) =>
                  prev.includes(token) ? prev.filter((item) => item !== token) : [...prev, token],
                );
              }
            };

            if (isInteractive) {
              return (
                <div key={p.id} className={`impact-topo-branch is-${flowKind}`}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-label={`${p.name} — ${statusMeta.label}`}
                    className={`impact-topo-row is-interactive is-${flowKind} ${isSelected ? "is-selected" : "is-unselected"}`}
                    onClick={toggle}
                  >
                    <span className={`impact-branch-node is-${flowKind}`} aria-hidden="true" />
                    <span className="impact-topo-copy">
                      <strong className="impact-topo-name">{p.name}</strong>
                      <span className={`impact-state-pill is-${statusMeta.tone}`}>
                        {statusMeta.label}
                      </span>
                    </span>
                    <span className="impact-topo-right">
                      {canAdoptOverride && !isSelected && (
                        <span className="impact-reset-cue">
                          <PortalIcon name="rotateCcw" size={11} />
                          <span>Reset to inherit</span>
                        </span>
                      )}
                      <span className="impact-topo-check" aria-hidden="true">
                        {isSelected && <PortalIcon name="check" size={11} />}
                      </span>
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <div key={p.id} className={`impact-topo-branch is-${flowKind}`}>
                <div className={`impact-topo-row is-static is-${flowKind}`}>
                  <span className={`impact-branch-node is-${flowKind}`} aria-hidden="true">
                    {p.isProtected && <PortalIcon name="lock" size={10} />}
                  </span>
                  <span className="impact-topo-copy">
                    <strong className="impact-topo-name">{p.name}</strong>
                    <span className={`impact-state-pill is-${statusMeta.tone}`}>
                      {statusMeta.label}
                    </span>
                  </span>
                  {p.isProtected && (
                    <span className="impact-lock-glyph" aria-hidden="true">
                      <PortalIcon name="lock" size={13} />
                    </span>
                  )}
                </div>
              </div>
            );
          };

          return (
            <section
              key={machine}
              className={nodeFlowActive ? "impact-topo-node is-flowing" : "impact-topo-node"}
              aria-label={machineInfo?.name ?? machine}
            >
              <header className="impact-topo-node-head">
                <div className="impact-device-title">
                  <span className="impact-device-icon" aria-hidden="true">
                    <OsIdentityIcon platform={machineInfo?.platform} size={14} decorative />
                  </span>
                  <strong>{machineInfo?.name ?? machine}</strong>
                </div>
                <div className="impact-device-meta">
                  {totalProfiles > 0 && (
                    <span className="impact-device-count">{countLabel}</span>
                  )}
                  <span className={isOffline ? "impact-device-status is-offline" : "impact-device-status is-online"}>
                    <span className="impact-status-dot" aria-hidden="true" />
                    {isOffline ? "Syncs online" : "Online"}
                  </span>
                </div>
              </header>

              {deviceChanges.length > 0 && (
                <div className="impact-device-deltas">
                  {deviceChanges.map((chip) => (
                    <span key={chip.id} className={`impact-delta-pill is-compact is-${chip.tone}`}>
                      <PortalIcon name={chip.icon} size={12} />
                      <span className="impact-delta-label">{chip.label}</span>
                      <strong className="impact-delta-transition">
                        {chip.fromValue && chip.fromValue !== chip.value
                          ? `${chip.fromValue} → ${chip.value}`
                          : chip.value}
                      </strong>
                    </span>
                  ))}
                </div>
              )}

              <div className="impact-topo-rail">
                {hasNodeOverride && (
                  <div className={nodeOverrideCleared ? "impact-topo-branch is-flowing" : "impact-topo-branch is-forked"}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={nodeOverrideCleared}
                      aria-label={`${machineInfo?.name ?? machine} — ${nodeOverrideCleared ? "Clear device override" : "Device override"}`}
                      className={`impact-topo-row impact-topo-gate is-interactive ${nodeOverrideCleared ? "is-flowing is-selected" : "is-forked is-unselected"}`}
                      onClick={() =>
                        setAdoptNodeOverrides((prev) =>
                          prev.includes(machine) ? prev.filter((item) => item !== machine) : [...prev, machine],
                        )
                      }
                    >
                      <span className={nodeOverrideCleared ? "impact-branch-node is-flowing" : "impact-branch-node is-forked"} aria-hidden="true" />
                      <span className="impact-topo-copy">
                        <strong className="impact-topo-name">Device override</strong>
                        <span className={`impact-state-pill ${nodeOverrideCleared ? "is-allow" : "is-warn"}`}>
                          {nodeOverrideCleared ? "Clear override" : "Overrides global"}
                        </span>
                      </span>
                      <span className="impact-topo-right">
                        {!nodeOverrideCleared && (
                          <span className="impact-reset-cue">
                            <PortalIcon name="rotateCcw" size={11} />
                            <span>Reset to inherit</span>
                          </span>
                        )}
                        <span className="impact-topo-check" aria-hidden="true">
                          {nodeOverrideCleared && <PortalIcon name="check" size={11} />}
                        </span>
                      </span>
                    </button>
                  </div>
                )}

                {visibleEntries.length > 0 && (
                  <div className="impact-topo-group" role="group" aria-label={`${machineInfo?.name ?? machine} profiles`}>
                    {visibleEntries.map(renderProfileBranch)}
                  </div>
                )}

                {unchangedEntries.length > 0 && (
                  <details className="impact-unchanged-disclosure">
                    <summary className="impact-unchanged-summary-btn">
                      <span className="impact-unchanged-label">
                        <span className="impact-branch-node is-settled" aria-hidden="true" />
                        <span>{unchangedEntries.length} unchanged · Already set</span>
                      </span>
                      <PortalIcon name="chevronDown" size={13} className="disclosure-caret" />
                    </summary>
                    <div className="impact-topo-group">
                      {unchangedEntries.map(renderProfileBranch)}
                    </div>
                  </details>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div className="impact-modal-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={busy || readOnly} onClick={apply}>
          {ctaLabel}
        </button>
      </div>
    </div>
  );
}

export function ControlImpact(props: Props) {
  const chipLabel = props.scopeLabel
    ? props.scopeLabel
    : props.scope === "hub"
      ? "Global"
      : props.scope === "node"
        ? "Device"
        : "Profile";

  return (
    <PortalModal
      open
      wide
      className="impact-sheet"
      title="Apply changes"
      icon="shield"
      headerActions={<span className="impact-scope-chip">{chipLabel}</span>}
      onClose={props.close}
    >
      <ControlImpactBody {...props} />
    </PortalModal>
  );
}
