import type { Controls } from "../../../src/contracts/controls";

type ScopeLayer = Controls["hub"];

/**
 * Keys added after v0.1.0-beta.15 that fail strict Zod validation on released <= beta.15 daemons.
 */
const POST_BETA15_KEYS = [
  "agentActionsPreset",
  "systemManagement",
  "securityConfig",
  "internalPages",
  "autoUpdate",
] as const;

/**
 * Advanced local staging allowance and payment keys added after v0.1.0-beta.17 that fail strict
 * Zod validation on released <= beta.17 daemons.
 */
const POST_BETA17_KEYS = [
  "maxStagingFileBytes",
  "stagingDiskReserveBytes",
  "stagingRetentionMs",
  "agentPayments",
] as const;

function parseDaemonVersion(daemonVersion?: string | null): {
  major: number;
  minor: number;
  patch: number;
  preTag?: string;
  preNum: number | null;
} | null {
  if (!daemonVersion) return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.(\d+))?/i.exec(daemonVersion.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    preTag: match[4]?.toLowerCase(),
    preNum: match[5] !== undefined ? Number(match[5]) : null,
  };
}

function isAtLeastBeta(daemonVersion: string | null | undefined, minBeta: number): boolean {
  const v = parseDaemonVersion(daemonVersion);
  if (!v) return false;
  if (v.major > 0) return true;
  if (v.minor > 1) return true;
  if (v.minor === 1 && v.patch > 0) return true;
  if (v.minor === 1 && v.patch === 0) {
    if (!v.preTag) return true; // Final 0.1.0 release
    if (v.preTag === "beta" && v.preNum !== null) return v.preNum >= minBeta;
    if (v.preTag === "rc") return true;
  }
  return false;
}

/**
 * Return true only when the reported daemon version is >= 0.1.0-beta.16 (or stable >= 0.1.0).
 * Unknown/missing versions conservatively return false so older daemons never drop desired state.
 */
export function supportsExtendedControls(daemonVersion?: string | null): boolean {
  return isAtLeastBeta(daemonVersion, 16);
}

/**
 * Return true only when the reported daemon version is >= 0.1.0-beta.18 (or stable >= 0.1.0)
 * and supports advanced local staging allowance controls (`maxStagingFileBytes`, etc.).
 */
export function supportsStagingAllowanceControls(daemonVersion?: string | null): boolean {
  return isAtLeastBeta(daemonVersion, 18);
}

function stripKeysFromScope<T extends Record<string, unknown>>(
  scope: T,
  keysToStrip: readonly string[],
): T {
  const next: Record<string, unknown> = { ...scope };
  for (const key of keysToStrip) {
    delete next[key];
  }
  return next as T;
}

/**
 * Return a control document guaranteed to validate cleanly against the target daemon version.
 * Sanitizes every scope layer (`hub`, `node`, `profiles`, `sites`, and `clients`).
 */
export function sanitizeControlsForDaemon(
  controls: Controls,
  daemonVersion?: string | null,
): Controls {
  const keysToStrip: string[] = [];
  if (!supportsExtendedControls(daemonVersion)) {
    keysToStrip.push(...POST_BETA15_KEYS);
  }
  if (!supportsStagingAllowanceControls(daemonVersion)) {
    keysToStrip.push(...POST_BETA17_KEYS);
  }
  if (keysToStrip.length === 0) {
    return controls;
  }

  const cleanProfiles: Record<string, ScopeLayer> = {};
  for (const [profileId, layer] of Object.entries(controls.profiles)) {
    cleanProfiles[profileId] = stripKeysFromScope(layer, keysToStrip);
  }
  const cleanSites = controls.sites
    ? Object.fromEntries(
        Object.entries(controls.sites).map(([origin, layer]) => [
          origin,
          stripKeysFromScope(layer, keysToStrip),
        ]),
      )
    : undefined;
  const cleanClients = controls.clients
    ? Object.fromEntries(
        Object.entries(controls.clients).map(([clientId, layer]) => [
          clientId,
          stripKeysFromScope(layer, keysToStrip),
        ]),
      )
    : undefined;
  const sanitized: Controls = {
    ...controls,
    hub: stripKeysFromScope(controls.hub, keysToStrip),
    node: stripKeysFromScope(controls.node, keysToStrip),
    profiles: cleanProfiles,
    ...(cleanSites ? { sites: cleanSites } : {}),
    ...(cleanClients ? { clients: cleanClients } : {}),
  };
  if (!supportsStagingAllowanceControls(daemonVersion) && "payments" in sanitized) {
    delete (sanitized as { payments?: unknown }).payments;
  }
  return sanitized;
}
