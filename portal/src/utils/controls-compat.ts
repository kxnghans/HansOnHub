import type { Controls } from "../../../src/contracts/controls";

type ScopeLayer = Controls["hub"];

/**
 * Keys added after v0.1.0-beta.15 that fail strict Zod validation on released <= beta.15 daemons.
 * Stripping these keys for older daemons ensures existing installations still apply every
 * compatible permission and runtime control instead of discarding the entire control document.
 */
const POST_BETA15_KEYS = [
  "agentActionsPreset",
  "systemManagement",
  "securityConfig",
  "internalPages",
  "autoUpdate",
] as const;

/**
 * Return true only when the reported daemon version is >= 0.1.0-beta.16 (or stable >= 0.1.0).
 * Unknown/missing versions conservatively return false so older daemons never drop desired state.
 */
export function supportsExtendedControls(daemonVersion?: string | null): boolean {
  if (!daemonVersion) return false;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.(\d+))?/i.exec(daemonVersion.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const preTag = match[4]?.toLowerCase();
  const preNum = match[5] !== undefined ? Number(match[5]) : null;

  if (major > 0) return true;
  if (minor > 1) return true;
  if (minor === 1 && patch > 0) return true;
  if (minor === 1 && patch === 0) {
    // Final 0.1.0 (no prerelease) or >= beta.16 supports extended controls.
    if (!preTag) return true;
    if (preTag === "beta" && preNum !== null) return preNum >= 16;
    if (preTag === "rc") return true;
  }
  return false;
}

function stripPostBeta15Scope<T extends Record<string, unknown>>(scope: T): T {
  const next: Record<string, unknown> = { ...scope };
  for (const key of POST_BETA15_KEYS) {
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
  if (supportsExtendedControls(daemonVersion)) {
    return controls;
  }
  const cleanProfiles: Record<string, ScopeLayer> = {};
  for (const [profileId, layer] of Object.entries(controls.profiles)) {
    cleanProfiles[profileId] = stripPostBeta15Scope(layer);
  }
  const cleanSites = controls.sites
    ? Object.fromEntries(
        Object.entries(controls.sites).map(([origin, layer]) => [origin, stripPostBeta15Scope(layer)]),
      )
    : undefined;
  const cleanClients = controls.clients
    ? Object.fromEntries(
        Object.entries(controls.clients).map(([clientId, layer]) => [clientId, stripPostBeta15Scope(layer)]),
      )
    : undefined;
  return {
    ...controls,
    hub: stripPostBeta15Scope(controls.hub),
    node: stripPostBeta15Scope(controls.node),
    profiles: cleanProfiles,
    ...(cleanSites ? { sites: cleanSites } : {}),
    ...(cleanClients ? { clients: cleanClients } : {}),
  };
}
