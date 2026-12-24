import type {
  AgentPaymentsMode,
  Controls,
  KeepAwakeMode,
  PermissionsPreset,
  RunInBackgroundMode,
  ScopeFlags,
  TriStateControlMode,
} from "./controls";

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
  securityConfig: TriStateControlMode;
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
  securityConfig: TriStateControlMode;
  agentPayments: AgentPaymentsMode;
  internalPages: TriStateControlMode;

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
  autoUpdate: false,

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
  internalPages: "ask",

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

/** Normalize 2-state `agentPayments` (`block | ask`; never `allow`). */
export function normalizeAgentPayments(value: unknown): AgentPaymentsMode | undefined {
  if (value === "block" || value === "ask") return value;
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

function applyScopeLayer(
  acc: ResolvedControls,
  layer?: ScopeFlags,
  options?: { allowDaemonFlags?: boolean },
): void {
  if (!layer) return;

  // --- Runtime Controls (isolated from permissionsPreset) ---
  const nextAutoLaunchBrowser =
    normalizeAutoLaunchBrowser(layer.autoLaunchBrowser) ??
    normalizeAutoLaunchBrowser(layer.autoLaunch);
  if (nextAutoLaunchBrowser !== undefined) {
    acc.autoLaunchBrowser = nextAutoLaunchBrowser;
    acc.autoLaunch = nextAutoLaunchBrowser === "allow";
  }

  const nextBg =
    normalizeRunInBackground(layer.runInBackground) ??
    (layer.headlessMode !== undefined ? (layer.headlessMode ? "on" : "off") : undefined);
  if (nextBg !== undefined) {
    acc.runInBackground = nextBg;
    acc.headlessMode = nextBg !== "off";
  }

  const nextAwake = normalizeKeepAwake(layer.keepAwake ?? layer.awake);
  if (nextAwake !== undefined) {
    acc.keepAwake = nextAwake;
    acc.awake = nextAwake;
  }

  if (options?.allowDaemonFlags && layer.autoUpdate !== undefined) {
    acc.autoUpdate = layer.autoUpdate;
  }

  // --- Permission Preset (applied before explicit per-control overrides in the same layer) ---
  if (
    layer.permissionsPreset === "block" ||
    layer.permissionsPreset === "ask" ||
    layer.permissionsPreset === "allow"
  ) {
    const presetValues = PERMISSION_PRESET_CONFIGS[layer.permissionsPreset];
    acc.strictMode = presetValues.strictMode;
    acc.read = presetValues.read;
    acc.write = presetValues.write;
    acc.files = presetValues.files;
    acc.stagingEnabled = presetValues.files;
    acc.submitAndDelete = presetValues.submitAndDelete;
    acc.submitDelete = presetValues.submitAndDelete;
    acc.allowAgentsToAddSites = presetValues.allowAgentsToAddSites;
    acc.agentSecretsSignIn = presetValues.agentSecretsSignIn;
  }

  // --- Agent Actions Preset (applied before explicit per-control overrides in the same layer) ---
  if (
    layer.agentActionsPreset === "block" ||
    layer.agentActionsPreset === "ask" ||
    layer.agentActionsPreset === "allow"
  ) {
    const presetValues = AGENT_ACTIONS_PRESET_CONFIGS[layer.agentActionsPreset];
    acc.allowAgentsToAddSites = presetValues.allowAgentsToAddSites;
    acc.agentSecretsSignIn = presetValues.agentSecretsSignIn;
    acc.systemManagement = presetValues.systemManagement;
    acc.securityConfig = presetValues.securityConfig;
  }

  // --- Explicit Permission Control Overrides ---
  if (layer.strictMode !== undefined) {
    acc.strictMode = layer.strictMode;
  }
  if (layer.read !== undefined) {
    acc.read = layer.read;
  }
  if (layer.write !== undefined) {
    acc.write = layer.write;
  }

  const nextFiles = layer.files ?? layer.filesAndStaging ?? layer.stagingEnabled;
  if (nextFiles !== undefined) {
    acc.files = nextFiles;
    acc.stagingEnabled = nextFiles;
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

  const nextSubmitAndDelete =
    layer.submitAndDelete ??
    layer.submitDelete ??
    layer.submitAndDestructive ??
    layer.destructive;
  if (nextSubmitAndDelete !== undefined) {
    acc.submitAndDelete = nextSubmitAndDelete;
    acc.submitDelete = nextSubmitAndDelete;
  }

  if (layer.allowAgentsToAddSites !== undefined) {
    acc.allowAgentsToAddSites = layer.allowAgentsToAddSites;
  }

  const nextSecretsSignIn = normalizeAgentSecretsSignIn(layer.agentSecretsSignIn);
  if (nextSecretsSignIn !== undefined) {
    acc.agentSecretsSignIn = nextSecretsSignIn;
  }

  const nextSystemManagement = normalizeAgentSecretsSignIn(layer.systemManagement);
  if (nextSystemManagement !== undefined) {
    acc.systemManagement = nextSystemManagement;
  }

  const nextSecurityConfig = normalizeAgentSecretsSignIn(layer.securityConfig);
  if (nextSecurityConfig !== undefined) {
    acc.securityConfig = nextSecurityConfig;
  }

  const nextAgentPayments = normalizeAgentPayments(layer.agentPayments);
  if (nextAgentPayments !== undefined) {
    acc.agentPayments = nextAgentPayments;
  }

  const nextInternalPages = normalizeAgentSecretsSignIn(layer.internalPages);
  if (nextInternalPages !== undefined) {
    acc.internalPages = nextInternalPages;
  }
}

/**
 * Resolve effective controls down the unified inheritance chain:
 * Global (`hub`) -> Device (`node`) -> Profile -> Site -> Client.
 * Accepts either a legacy `profileId` string or a structured `ControlScopeTarget`.
 */
export function resolveControls(
  c: Controls,
  target?: string | ControlScopeTarget,
): ResolvedControls {
  const scopeTarget: ControlScopeTarget =
    typeof target === "string" ? { profileId: target } : (target ?? {});

  const resolved: ResolvedControls = { ...defaults };
  applyScopeLayer(resolved, c.hub, { allowDaemonFlags: true });
  applyScopeLayer(resolved, c.node, { allowDaemonFlags: true });
  if (scopeTarget.profileId) {
    applyScopeLayer(resolved, c.profiles[scopeTarget.profileId]);
  }
  if (scopeTarget.origin && c.sites) {
    applyScopeLayer(resolved, c.sites[scopeTarget.origin]);
  }
  if (scopeTarget.clientId && c.clients) {
    applyScopeLayer(resolved, c.clients[scopeTarget.clientId]);
  }
  resolved.permissionsPreset = derivePermissionsPreset(resolved);
  resolved.agentActionsPreset = deriveAgentActionsPreset(resolved);
  return resolved;
}
