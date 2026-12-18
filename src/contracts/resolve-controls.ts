import type { Controls, KeepAwakeMode, RunInBackgroundMode, ScopeFlags } from "./controls";

export interface ResolvedControls {
  // Canonical Runtime Controls
  autoLaunch: boolean;
  runInBackground: RunInBackgroundMode;
  keepAwake: KeepAwakeMode;

  // Canonical Permission Controls (Opt-out default)
  strictMode: boolean;
  read: boolean;
  write: boolean;
  files: boolean;
  submitAndDelete: boolean;
  allowAgentsToAddSites: boolean;

  // Backward-compatible legacy mirrors
  headlessMode: boolean;
  awake: KeepAwakeMode;
  stagingEnabled: boolean;
  groupSubdomains: boolean;
}

export interface ControlScopeTarget {
  profileId?: string;
  origin?: string;
  clientId?: string;
}

export const defaults: ResolvedControls = {
  autoLaunch: true,
  runInBackground: "auto",
  keepAwake: "running",
  strictMode: false,
  read: true,
  write: true,
  files: false,
  submitAndDelete: false,
  allowAgentsToAddSites: true,

  // Legacy mirrors
  headlessMode: true,
  awake: "running",
  stagingEnabled: false,
  groupSubdomains: false,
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

function applyScopeLayer(acc: ResolvedControls, layer?: ScopeFlags): void {
  if (!layer) return;

  if (layer.autoLaunch !== undefined) {
    acc.autoLaunch = layer.autoLaunch;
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

  const nextSubmitAndDelete =
    layer.submitAndDelete ?? layer.submitAndDestructive ?? layer.destructive;
  if (nextSubmitAndDelete !== undefined) {
    acc.submitAndDelete = nextSubmitAndDelete;
  }

  if (layer.allowAgentsToAddSites !== undefined) {
    acc.allowAgentsToAddSites = layer.allowAgentsToAddSites;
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
  applyScopeLayer(resolved, c.hub);
  applyScopeLayer(resolved, c.node);
  if (scopeTarget.profileId) {
    applyScopeLayer(resolved, c.profiles[scopeTarget.profileId]);
  }
  if (scopeTarget.origin && c.sites) {
    applyScopeLayer(resolved, c.sites[scopeTarget.origin]);
  }
  if (scopeTarget.clientId && c.clients) {
    applyScopeLayer(resolved, c.clients[scopeTarget.clientId]);
  }
  return resolved;
}
