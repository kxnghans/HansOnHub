import {
  type Controls,
  resolveControls,
  type IPolicyEvaluator,
  type IStateStore,
  type ProfileRecord,
} from "../contracts";
import { controlOverrides } from "@hansonhub/contracts/resolve-controls";
import { DEFAULT_MAX_STAGING_FILE_BYTES } from "./staging";

export interface EffectiveFilePolicy {
  enabled: boolean;
  /** Auto-allow per-transfer byte threshold (defaults to 5 GiB; `null` = unlimited, bounded only by disk reserve). */
  maxFileBytes: number | null;
  diskReserveBytes?: number;
  retentionMs?: number;
}

function normalizeOriginKey(origin?: string): string | undefined {
  if (!origin) return undefined;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Fall back to trimmed value if non-URL string was passed.
  }
  return origin.trim();
}

export function resolveEffectiveFilePolicy(params: {
  store?: IStateStore;
  profileId: string;
  clientId?: string;
  origin?: string;
}): EffectiveFilePolicy {
  const { store, profileId, clientId } = params;
  return filePolicyForSnapshot(store?.getProfile(profileId), store?.controls?.read().controls,
    clientId, normalizeOriginKey(params.origin));
}

function filePolicyForSnapshot(
  profile: ProfileRecord | null | undefined,
  controls: Controls | undefined,
  clientId?: string,
  origin?: string,
): EffectiveFilePolicy {
  if (!profile || !controls) {
    return { enabled: profile?.stagingEnabled === true, maxFileBytes: DEFAULT_MAX_STAGING_FILE_BYTES };
  }
  const resolved = resolveControls(controls, {
    profileId: profile.id, profileProtected: profile.isProtected, clientId, origin,
  });
  return {
    enabled: resolved.files,
    maxFileBytes: resolved.maxStagingFileBytes,
    diskReserveBytes: resolved.stagingDiskReserveBytes,
    retentionMs: resolved.stagingRetentionMs,
  };
}

/**
 * Return true if `clientId` has effective file staging enabled on `profileId` either at the
 * profile/client scope OR on at least one configured site override (including `permissionsPreset: "allow"`
 * or legacy `stagingEnabled` / `filesAndStaging`) that is not denied at the client scope.
 */
export function hasAnyEffectiveFileAccess(params: {
  store?: IStateStore;
  policy?: IPolicyEvaluator;
  profileId: string;
  clientId?: string;
}): boolean {
  const { store, policy, profileId, clientId } = params;
  const profile = store?.getProfile(profileId);
  const controls = store?.controls?.read().controls;
  if (filePolicyForSnapshot(profile, controls, clientId).enabled) return true;
  if (!profile || profile.isProtected || !controls?.sites ||
      (clientId && controlOverrides(controls.clients?.[clientId]).files === false)) return false;

  const sites = Object.entries(controls.sites);
  // In Strict Mode a wildcard may be usable only on an explicitly granted host.
  if (store && policy && clientId && sites.some(([key, layer]) => key.includes("*.") && controlOverrides(layer).files === true)) {
    for (const grant of store.listPolicies({ clientId, profileId: profile.id, activeOnly: true })) {
      const origin = grant.origin.replace("*.", "sub.");
      if (filePolicyForSnapshot(profile, controls, clientId, origin).enabled &&
          policy.evaluateNavigation(clientId, profile.id, origin).allowed) return true;
    }
  }

  for (const [siteOrigin, layer] of sites) {
    if (controlOverrides(layer).files !== true) continue;
    // A more specific exception may cover the first probe hostname.
    let probeOrigin = siteOrigin;
    if (siteOrigin.includes("*.")) {
      let index = 0;
      do {
        probeOrigin = siteOrigin.replace("*.", index ? `sub${index}.` : "sub.");
        index++;
      } while (Object.hasOwn(controls.sites, probeOrigin));
    }
    if (!filePolicyForSnapshot(profile, controls, clientId, probeOrigin).enabled) continue;
    if (!policy || !clientId || policy.evaluateNavigation(clientId, profileId, probeOrigin).allowed) {
      return true;
    }
  }
  return false;
}
