import type {
  AgentPaymentsMode,
  Controls,
  KeepAwakeMode,
  PermissionsPreset,
  PopupDecision,
  RunInBackgroundMode,
  ScopeFlags,
  SecurityConfigMode,
  TriStateControlMode,
} from "./controls";
import { matchesPolicyOrigin } from "./origin-scope-pure";

/** The 7 permission controls governed by `permissionsPreset` (isolated from runtime controls). */
export interface PermissionControlSet {
  strictMode: boolean;
  read: boolean;
  write: boolean;
  files: boolean;
  submitAndDelete: boolean;
  allowAgentsToAddSites: boolean;
  agentSecretsSignIn: TriStateControlMode;
}

export const PERMISSION_PRESET_CONFIGS: Readonly<
  Record<Exclude<PermissionsPreset, "custom">, PermissionControlSet>
> = {
  block: {
    strictMode: true,
    read: true,
    write: false,
    files: false,
    submitAndDelete: false,
    allowAgentsToAddSites: false,
    agentSecretsSignIn: "block",
  },
  ask: {
    strictMode: false,
    read: true,
    write: true,
    files: false,
    submitAndDelete: false,
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "ask",
  },
  allow: {
    strictMode: false,
    read: true,
    write: true,
    files: true,
    submitAndDelete: true,
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "allow",
  },
};

/** The 4 Agent Actions sub-controls governed by `agentActionsPreset`. */
export interface AgentActionControlSet {
  allowAgentsToAddSites: boolean;
  agentSecretsSignIn: TriStateControlMode;
  systemManagement: TriStateControlMode;
  securityConfig: SecurityConfigMode;
}

export const AGENT_ACTIONS_PRESET_CONFIGS: Readonly<
  Record<Exclude<PermissionsPreset, "custom">, AgentActionControlSet>
> = {
  block: {
    allowAgentsToAddSites: false,
    agentSecretsSignIn: "block",
    systemManagement: "block",
    securityConfig: "block",
  },
  ask: {
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "ask",
    systemManagement: "ask",
    securityConfig: "ask",
  },
  allow: {
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "allow",
    systemManagement: "allow",
    securityConfig: "ask",
  },
};

export interface ResolvedControls extends PermissionControlSet {
  // Canonical Runtime Controls (never altered by permissionsPreset)
  autoLaunch: boolean;
  autoLaunchBrowser: TriStateControlMode;
  runInBackground: RunInBackgroundMode;
  keepAwake: KeepAwakeMode;
  /** Daemon-level idle auto-update toggle (Global -> Device scope only). */
  autoUpdate: boolean;

  // Derived/synced Permissions Preset & Agent Actions Preset
  permissionsPreset: PermissionsPreset;
  agentActionsPreset: PermissionsPreset;
  systemManagement: TriStateControlMode;
  securityConfig: SecurityConfigMode;
  agentPayments: AgentPaymentsMode;
  internalPages: TriStateControlMode;
  /** 4-state browser pop-up governance (`auto | allow | ask | block`; default `auto`). */
  popups: PopupDecision;

  // Shorthand mirror for submitAndDelete
  submitDelete: boolean;

  // Backward-compatible legacy mirrors
  headlessMode: boolean;
  awake: KeepAwakeMode;
  stagingEnabled: boolean;
  groupSubdomains: boolean;

  // Advanced local file staging allowances (never alter permissionsPreset; null = unlimited, disk-reserve-bounded)
  maxStagingFileBytes: number | null;
  stagingDiskReserveBytes: number;
  stagingRetentionMs: number;
}

export interface ControlScopeTarget {
  profileProtected?: boolean;
  profileId?: string;
  origin?: string;
  clientId?: string;
}

export const defaults: ResolvedControls = {
  // Runtime defaults
  autoLaunch: true,
  autoLaunchBrowser: "allow",
  runInBackground: "auto",
  keepAwake: "running",
  autoUpdate: true,

  // Permission defaults (matches `ask` preset)
  permissionsPreset: "ask",
  strictMode: false,
  read: true,
  write: true,
  files: false,
  submitAndDelete: false,
  submitDelete: false,
  allowAgentsToAddSites: true,
  agentSecretsSignIn: "ask",

  // Unified Agent Actions & internal page defaults
  agentActionsPreset: "ask",
  systemManagement: "ask",
  securityConfig: "ask",
  agentPayments: "ask",
  internalPages: "block",
  popups: "auto",

  // Legacy mirrors
  headlessMode: true,
  awake: "running",
  stagingEnabled: false,
  groupSubdomains: false,

  // Advanced local file staging allowances (5 GiB default auto-allow threshold, 2 GiB free-disk reserve, 24h TTL)
  maxStagingFileBytes: 5 * 1024 * 1024 * 1024,
  stagingDiskReserveBytes: 2 * 1024 * 1024 * 1024,
  stagingRetentionMs: 24 * 60 * 60 * 1000,
};

function normalizeKeepAwake(value: unknown): KeepAwakeMode | undefined {
  if (value === "job" || value === "running") return "running";
  if (value === "always" || value === "off") return value;
  return undefined;
}

function normalizeRunInBackground(value: unknown): RunInBackgroundMode | undefined {
  if (typeof value === "boolean") return value ? "on" : "off";
  if (value === "off" || value === "auto" || value === "on") return value;
  return undefined;
}

/** Normalize 3-state `autoLaunchBrowser` or legacy boolean `autoLaunch` (`true -> allow`, `false -> block`). */
export function normalizeAutoLaunchBrowser(value: unknown): TriStateControlMode | undefined {
  if (typeof value === "boolean") return value ? "allow" : "block";
  if (value === "block" || value === "ask" || value === "allow") return value;
  return undefined;
}

/** Normalize 3-state `agentSecretsSignIn` (`block | ask | allow`). */
export function normalizeAgentSecretsSignIn(value: unknown): TriStateControlMode | undefined {
  if (value === "block" || value === "ask" || value === "allow") return value;
  return undefined;
}

/** Normalize 3-state `agentPayments` (`block | ask | allow`; defaults to `ask`). */
export function normalizeAgentPayments(value: unknown): AgentPaymentsMode | undefined {
  if (value === "block" || value === "ask" || value === "allow") return value;
  return undefined;
}

/** Normalize 2-state `securityConfig` (`block | ask`; coerce legacy `"allow"` to `"ask"`). */
export function normalizeSecurityConfig(value: unknown): SecurityConfigMode | undefined {
  if (value === "block" || value === "ask") return value;
  if (value === "allow") return "ask";
  return undefined;
}

/** Normalize 4-state `popups` (`auto | allow | ask | block`). */
export function normalizePopupDecision(value: unknown): PopupDecision | undefined {
  if (value === "auto" || value === "allow" || value === "ask" || value === "block") return value;
  return undefined;
}

function matchesPreset(
  controls: PermissionControlSet,
  preset: Exclude<PermissionsPreset, "custom">,
): boolean {
  const expected = PERMISSION_PRESET_CONFIGS[preset];
  return (
    controls.strictMode === expected.strictMode &&
    controls.read === expected.read &&
    controls.write === expected.write &&
    controls.files === expected.files &&
    controls.submitAndDelete === expected.submitAndDelete &&
    controls.allowAgentsToAddSites === expected.allowAgentsToAddSites &&
    controls.agentSecretsSignIn === expected.agentSecretsSignIn
  );
}

/**
 * Derive `permissionsPreset` from the 7 permission controls.
 * Returns `'block'`, `'ask'`, or `'allow'` when all 7 match that preset; otherwise `'custom'`.
 * Runtime controls (`autoLaunchBrowser`, `runInBackground`, `keepAwake`) are intentionally ignored.
 */
export function derivePermissionsPreset(
  controls: Pick<
    PermissionControlSet,
    "strictMode" | "read" | "write" | "files" | "allowAgentsToAddSites" | "agentSecretsSignIn"
  > & { submitAndDelete?: boolean; submitDelete?: boolean },
): PermissionsPreset {
  const normalized: PermissionControlSet = {
    strictMode: controls.strictMode,
    read: controls.read,
    write: controls.write,
    files: controls.files,
    submitAndDelete: controls.submitAndDelete ?? controls.submitDelete ?? false,
    allowAgentsToAddSites: controls.allowAgentsToAddSites,
    agentSecretsSignIn: controls.agentSecretsSignIn,
  };
  if (matchesPreset(normalized, "block")) return "block";
  if (matchesPreset(normalized, "ask")) return "ask";
  if (matchesPreset(normalized, "allow")) return "allow";
  return "custom";
}

/**
 * Apply a `permissionsPreset` (`block | ask | allow | custom`) to a scope flags object.
 * Strictly updates ONLY the 7 permission controls and `permissionsPreset` — never modifies
 * runtime controls (`autoLaunch`, `autoLaunchBrowser`, `runInBackground`, `keepAwake`).
 */
export function applyPermissionsPreset<T extends ScopeFlags>(
  scope: T,
  preset: PermissionsPreset,
): T & ScopeFlags {
  if (preset === "custom") {
    return { ...scope, permissionsPreset: "custom" };
  }
  const presetValues = PERMISSION_PRESET_CONFIGS[preset];
  return {
    ...scope,
    permissionsPreset: preset,
    strictMode: presetValues.strictMode,
    read: presetValues.read,
    write: presetValues.write,
    files: presetValues.files,
    submitAndDelete: presetValues.submitAndDelete,
    allowAgentsToAddSites: presetValues.allowAgentsToAddSites,
    agentSecretsSignIn: presetValues.agentSecretsSignIn,
  };
}

/**
 * Derive `agentActionsPreset` from the 4 Agent Actions controls.
 */
export function deriveAgentActionsPreset(controls: AgentActionControlSet): PermissionsPreset {
  for (const preset of ["block", "ask", "allow"] as const) {
    const target = AGENT_ACTIONS_PRESET_CONFIGS[preset];
    if (
      controls.allowAgentsToAddSites === target.allowAgentsToAddSites &&
      controls.agentSecretsSignIn === target.agentSecretsSignIn &&
      controls.systemManagement === target.systemManagement &&
      controls.securityConfig === target.securityConfig
    ) {
      return preset;
    }
  }
  return "custom";
}

/**
 * Apply an `agentActionsPreset` (`block | ask | allow | custom`) to a scope flags object.
 */
export function applyAgentActionsPreset<T extends ScopeFlags>(
  scope: T,
  preset: PermissionsPreset,
): T & ScopeFlags {
  if (preset === "custom") {
    return { ...scope, agentActionsPreset: "custom" };
  }
  const presetValues = AGENT_ACTIONS_PRESET_CONFIGS[preset];
  return {
    ...scope,
    agentActionsPreset: preset,
    allowAgentsToAddSites: presetValues.allowAgentsToAddSites,
    agentSecretsSignIn: presetValues.agentSecretsSignIn,
    systemManagement: presetValues.systemManagement,
    securityConfig: presetValues.securityConfig,
  };
}

/** Recompute and synchronize `permissionsPreset` on a resolved controls snapshot. */
export function syncPermissionsPreset(resolved: ResolvedControls): ResolvedControls {
  return {
    ...resolved,
    submitDelete: resolved.submitAndDelete,
    permissionsPreset: derivePermissionsPreset(resolved),
    agentActionsPreset: deriveAgentActionsPreset(resolved),
  };
}

function applyScopeLayer(acc: ResolvedControls, layer?: ScopeFlags, daemon = false): void {
  if (!layer) return;
  Object.assign(acc, controlOverrides(layer));
  if (daemon && layer.autoUpdate !== undefined) acc.autoUpdate = layer.autoUpdate;
  acc.autoLaunch = acc.autoLaunchBrowser === "allow";
  acc.headlessMode = acc.runInBackground !== "off";
  acc.awake = acc.keepAwake;
  acc.stagingEnabled = acc.files;
  acc.submitDelete = acc.submitAndDelete;
}

const TRI_STATE_STRICTNESS = {
  block: 3,
  ask: 2,
  allow: 1,
} as const;

const POPUP_STRICTNESS: Readonly<Record<PopupDecision, number>> = {
  block: 4,
  ask: 3,
  auto: 2,
  allow: 1,
};

/** Control keys added in Beta.3; strip cleanly before syncing to older daemon versions. */
export const BETA3_CONTROL_KEYS = ["popups"] as const;

function stripKeysFromScope(
  layer: ScopeFlags | undefined,
  keys: readonly string[],
): ScopeFlags | undefined {
  if (!layer) return layer;
  const copy: Record<string, unknown> = { ...layer };
  let changed = false;
  for (const key of keys) {
    if (key in copy) {
      delete copy[key];
      changed = true;
    }
  }
  return changed ? (copy as ScopeFlags) : layer;
}

/** Return a copy of `controls` with version-gated keys stripped from every scope for legacy daemons. */
export function stripControlsForLegacyDaemon(
  controls: Controls,
  keysToStrip: readonly string[] = BETA3_CONTROL_KEYS,
): Controls {
  if (keysToStrip.length === 0) return controls;
  const stripRecord = <T extends ScopeFlags>(
    record: Record<string, T> | undefined,
  ): Record<string, T> | undefined => {
    if (!record) return undefined;
    const out: Record<string, T> = {};
    for (const [id, layer] of Object.entries(record)) {
      out[id] = (stripKeysFromScope(layer, keysToStrip) ?? {}) as T;
    }
    return out;
  };
  return {
    ...controls,
    hub: stripKeysFromScope(controls.hub, keysToStrip) ?? {},
    node: stripKeysFromScope(controls.node, keysToStrip) ?? {},
    profiles: stripRecord(controls.profiles) ?? {},
    ...(controls.sites ? { sites: stripRecord(controls.sites) } : {}),
    ...(controls.clients ? { clients: stripRecord(controls.clients) } : {}),
  };
}

/**
 * Deterministic specificity-ordered site override lookup matching `@hansonhub/policy`:
 * 1. Exact origin match wins first.
 * 2. Matching wildcard origin (`https://*.example.com`) with longest pattern wins.
 * 3. Lexicographical tie-break guarantees determinism across object insertion order.
 */
export function matchingSiteKey(
  sites: Controls["sites"],
  origin: string | undefined,
): string | undefined {
  if (!sites || !origin) return undefined;
  const exact = sites[origin];
  if (exact) return origin;

  // One pass, with no cached decisions across mutable control snapshots.
  let best: string | undefined;
  for (const key in sites) {
    if (!Object.hasOwn(sites, key) || !key.includes("*")) continue;
    if (best && (key.length < best.length || (key.length === best.length && key.localeCompare(best) >= 0))) continue;
    if (matchesPolicyOrigin(key, origin)) best = key;
  }
  return best;
}

interface ControlOverrides {
  autoLaunchBrowser?: TriStateControlMode;
  runInBackground?: RunInBackgroundMode;
  keepAwake?: KeepAwakeMode;
  strictMode?: boolean;
  read?: boolean;
  write?: boolean;
  files?: boolean;
  maxStagingFileBytes?: number | null;
  stagingDiskReserveBytes?: number;
  stagingRetentionMs?: number;
  submitAndDelete?: boolean;
  allowAgentsToAddSites?: boolean;
  agentSecretsSignIn?: TriStateControlMode;
  systemManagement?: TriStateControlMode;
  securityConfig?: SecurityConfigMode;
  agentPayments?: AgentPaymentsMode;
  internalPages?: TriStateControlMode;
  popups?: PopupDecision;
}

export function controlOverrides(layer?: ScopeFlags): ControlOverrides {
  const out: ControlOverrides = {};
  if (!layer) return out;

  const nextAutoLaunchBrowser =
    normalizeAutoLaunchBrowser(layer.autoLaunchBrowser) ??
    normalizeAutoLaunchBrowser(layer.autoLaunch);
  if (nextAutoLaunchBrowser !== undefined) out.autoLaunchBrowser = nextAutoLaunchBrowser;

  const nextBg =
    normalizeRunInBackground(layer.runInBackground) ??
    (layer.headlessMode !== undefined ? (layer.headlessMode ? "on" : "off") : undefined);
  if (nextBg !== undefined) out.runInBackground = nextBg;

  const nextAwake = normalizeKeepAwake(layer.keepAwake ?? layer.awake);
  if (nextAwake !== undefined) out.keepAwake = nextAwake;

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

  if (layer.strictMode !== undefined) out.strictMode = layer.strictMode;
  if (layer.read !== undefined) out.read = layer.read;
  if (layer.write !== undefined) out.write = layer.write;

  const nextFiles = layer.files ?? layer.filesAndStaging ?? layer.stagingEnabled;
  if (nextFiles !== undefined) out.files = nextFiles;

  if (layer.maxStagingFileBytes !== undefined) out.maxStagingFileBytes = layer.maxStagingFileBytes;
  if (layer.stagingDiskReserveBytes !== undefined) {
    out.stagingDiskReserveBytes = layer.stagingDiskReserveBytes;
  }
  if (layer.stagingRetentionMs !== undefined) out.stagingRetentionMs = layer.stagingRetentionMs;

  const nextSubmitAndDelete =
    layer.submitAndDelete ??
    layer.submitDelete ??
    layer.submitAndDestructive ??
    layer.destructive;
  if (nextSubmitAndDelete !== undefined) out.submitAndDelete = nextSubmitAndDelete;

  if (layer.allowAgentsToAddSites !== undefined) {
    out.allowAgentsToAddSites = layer.allowAgentsToAddSites;
  }

  const nextSecretsSignIn = normalizeAgentSecretsSignIn(layer.agentSecretsSignIn);
  if (nextSecretsSignIn !== undefined) out.agentSecretsSignIn = nextSecretsSignIn;

  const nextSystemManagement = normalizeAgentSecretsSignIn(layer.systemManagement);
  if (nextSystemManagement !== undefined) out.systemManagement = nextSystemManagement;

  const nextSecurityConfig = normalizeSecurityConfig(layer.securityConfig);
  if (nextSecurityConfig !== undefined) out.securityConfig = nextSecurityConfig;

  const nextAgentPayments = normalizeAgentPayments(layer.agentPayments);
  if (nextAgentPayments !== undefined) out.agentPayments = nextAgentPayments;

  const nextInternalPages = normalizeAgentSecretsSignIn(layer.internalPages);
  if (nextInternalPages !== undefined) out.internalPages = nextInternalPages;

  const nextPopups = normalizePopupDecision(layer.popups);
  if (nextPopups !== undefined) out.popups = nextPopups;

  return out;
}

/** Materialize aliases and presets before editing so unrelated choices survive a save. */
export function canonicalLayer(layer: ScopeFlags): ScopeFlags {
  const output = { ...layer, ...controlOverrides(layer) };
  for (const key of [
    "autoLaunch", "headlessMode", "awake", "stagingEnabled", "filesAndStaging",
    "submitDelete", "submitAndDestructive", "destructive", "permissionsPreset", "agentActionsPreset",
  ] as const) delete output[key];
  return output;
}

function mergeRestrictiveTriState<T extends TriStateControlMode>(
  siteVal: T | undefined,
  clientVal: T | undefined,
): T | undefined {
  if (siteVal !== undefined && clientVal !== undefined) {
    return TRI_STATE_STRICTNESS[siteVal] > TRI_STATE_STRICTNESS[clientVal] ? siteVal : clientVal;
  }
  return siteVal ?? clientVal;
}

function mergeRestrictivePopupDecision(
  siteVal: PopupDecision | undefined,
  clientVal: PopupDecision | undefined,
): PopupDecision | undefined {
  if (siteVal !== undefined && clientVal !== undefined) {
    return POPUP_STRICTNESS[siteVal] > POPUP_STRICTNESS[clientVal] ? siteVal : clientVal;
  }
  return siteVal ?? clientVal;
}

function mergeRestrictiveBool(
  siteVal: boolean | undefined,
  clientVal: boolean | undefined,
  stricterValue: boolean,
): boolean | undefined {
  if (siteVal !== undefined && clientVal !== undefined) {
    return siteVal === stricterValue || clientVal === stricterValue ? stricterValue : siteVal;
  }
  return siteVal ?? clientVal;
}

function applyMergedSiteAndClient(
  acc: ResolvedControls,
  siteLayer?: ScopeFlags,
  clientLayer?: ScopeFlags,
): void {
  if (!siteLayer && !clientLayer) return;

  const site = controlOverrides(siteLayer);
  const client = controlOverrides(clientLayer);

  // Security & capability controls: deny-wins across sibling Site / Client scopes.
  const autoLaunchBrowser = mergeRestrictiveTriState(site.autoLaunchBrowser, client.autoLaunchBrowser);
  if (autoLaunchBrowser !== undefined) {
    acc.autoLaunchBrowser = autoLaunchBrowser;
    acc.autoLaunch = autoLaunchBrowser === "allow";
  }

  // Non-security runtime preferences: deterministic tie-break favors client.
  const runInBackground = client.runInBackground ?? site.runInBackground;
  if (runInBackground !== undefined) {
    acc.runInBackground = runInBackground;
    acc.headlessMode = runInBackground !== "off";
  }

  const keepAwake = client.keepAwake ?? site.keepAwake;
  if (keepAwake !== undefined) {
    acc.keepAwake = keepAwake;
    acc.awake = keepAwake;
  }

  const strictMode = mergeRestrictiveBool(site.strictMode, client.strictMode, true);
  if (strictMode !== undefined) acc.strictMode = strictMode;

  const read = mergeRestrictiveBool(site.read, client.read, false);
  if (read !== undefined) acc.read = read;

  const write = mergeRestrictiveBool(site.write, client.write, false);
  if (write !== undefined) acc.write = write;

  const files = mergeRestrictiveBool(site.files, client.files, false);
  if (files !== undefined) {
    acc.files = files;
    acc.stagingEnabled = files;
  }

  // Security/resource caps: deny-wins across sibling Site / Client scopes
  // (smaller finite file threshold is stricter than larger or null/unlimited; larger disk reserve is stricter).
  if (site.maxStagingFileBytes !== undefined || client.maxStagingFileBytes !== undefined) {
    if (site.maxStagingFileBytes !== undefined && client.maxStagingFileBytes !== undefined) {
      if (site.maxStagingFileBytes === null) {
        acc.maxStagingFileBytes = client.maxStagingFileBytes;
      } else if (client.maxStagingFileBytes === null) {
        acc.maxStagingFileBytes = site.maxStagingFileBytes;
      } else {
        acc.maxStagingFileBytes = Math.min(site.maxStagingFileBytes, client.maxStagingFileBytes);
      }
    } else {
      acc.maxStagingFileBytes =
        site.maxStagingFileBytes !== undefined ? site.maxStagingFileBytes : client.maxStagingFileBytes!;
    }
  }

  if (site.stagingDiskReserveBytes !== undefined || client.stagingDiskReserveBytes !== undefined) {
    if (site.stagingDiskReserveBytes !== undefined && client.stagingDiskReserveBytes !== undefined) {
      acc.stagingDiskReserveBytes = Math.max(site.stagingDiskReserveBytes, client.stagingDiskReserveBytes);
    } else {
      acc.stagingDiskReserveBytes =
        site.stagingDiskReserveBytes !== undefined
          ? site.stagingDiskReserveBytes
          : client.stagingDiskReserveBytes!;
    }
  }

  const stagingRetentionMs =
    client.stagingRetentionMs !== undefined ? client.stagingRetentionMs : site.stagingRetentionMs;
  if (stagingRetentionMs !== undefined) acc.stagingRetentionMs = stagingRetentionMs;

  const submitAndDelete = mergeRestrictiveBool(site.submitAndDelete, client.submitAndDelete, false);
  if (submitAndDelete !== undefined) {
    acc.submitAndDelete = submitAndDelete;
    acc.submitDelete = submitAndDelete;
  }

  const allowAgentsToAddSites = mergeRestrictiveBool(
    site.allowAgentsToAddSites,
    client.allowAgentsToAddSites,
    false,
  );
  if (allowAgentsToAddSites !== undefined) acc.allowAgentsToAddSites = allowAgentsToAddSites;

  const agentSecretsSignIn = mergeRestrictiveTriState(
    site.agentSecretsSignIn,
    client.agentSecretsSignIn,
  );
  if (agentSecretsSignIn !== undefined) acc.agentSecretsSignIn = agentSecretsSignIn;

  const systemManagement = mergeRestrictiveTriState(site.systemManagement, client.systemManagement);
  if (systemManagement !== undefined) acc.systemManagement = systemManagement;

  const securityConfig = mergeRestrictiveTriState(site.securityConfig, client.securityConfig);
  if (securityConfig !== undefined) acc.securityConfig = securityConfig;

  const agentPayments = mergeRestrictiveTriState(site.agentPayments, client.agentPayments);
  if (agentPayments !== undefined) acc.agentPayments = agentPayments;

  const internalPages = mergeRestrictiveTriState(site.internalPages, client.internalPages);
  if (internalPages !== undefined) acc.internalPages = internalPages;

  const popups = mergeRestrictivePopupDecision(site.popups, client.popups);
  if (popups !== undefined) acc.popups = popups;
}

/**
 * Resolve effective controls down the unified inheritance chain:
 * Global (`hub`) -> Device (`node`) -> Profile -> Site / Client.
 * `Site` and `Client` are siblings: when both override a security or capability control
 * and disagree, the more restrictive value wins (deny-wins), matching `@hansonhub/policy`.
 * Accepts either a legacy `profileId` string or a structured `ControlScopeTarget`.
 */
export function resolveControls(
  c: Controls,
  target?: string | ControlScopeTarget,
): ResolvedControls {
  const scopeTarget: ControlScopeTarget =
    typeof target === "string" ? { profileId: target } : (target ?? {});

  return resolveControlsWithSite(c, scopeTarget).resolved;
}

export function resolveControlsWithSite(c: Controls, scopeTarget: ControlScopeTarget) {
  const resolved: ResolvedControls = { ...defaults };
  applyScopeLayer(resolved, c.hub, true);
  applyScopeLayer(resolved, c.node, true);
  if (scopeTarget.profileId) {
    applyScopeLayer(resolved, c.profiles[scopeTarget.profileId]);
  }
  const siteKey = matchingSiteKey(c.sites, scopeTarget.origin);
  const siteLayer = siteKey ? c.sites?.[siteKey] : undefined;
  const clientLayer = scopeTarget.clientId && c.clients ? c.clients[scopeTarget.clientId] : undefined;
  applyMergedSiteAndClient(resolved, siteLayer, clientLayer);
  if (scopeTarget.profileProtected) {
    // Only a profile opt-in can enable Files or browser launch. Siblings can narrow it.
    const profile = controlOverrides(scopeTarget.profileId ? c.profiles[scopeTarget.profileId] : undefined);
    resolved.files = resolved.stagingEnabled = profile.files === true && resolved.files;
    resolved.autoLaunchBrowser = mergeRestrictiveTriState(
      profile.autoLaunchBrowser ?? "block", resolved.autoLaunchBrowser,
    )!;
    resolved.autoLaunch = resolved.autoLaunchBrowser === "allow";
  }
  resolved.permissionsPreset = derivePermissionsPreset(resolved);
  resolved.agentActionsPreset = deriveAgentActionsPreset(resolved);
  return { resolved, matchedSiteKey: siteKey ?? null };
}
