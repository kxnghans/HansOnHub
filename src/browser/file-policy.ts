import {
  PERMISSION_PRESET_CONFIGS,
  resolveControls,
  type IPolicyEvaluator,
  type IStateStore,
  type ScopeFlags,
} from "../contracts";
import { matchingSiteKey } from "@hansonhub/contracts/resolve-controls";
import { DEFAULT_MAX_STAGING_FILE_BYTES } from "./staging";

export interface EffectiveFilePolicy {
  enabled: boolean;
  /** Auto-allow per-transfer byte threshold (defaults to 5 GiB; `null` = unlimited, bounded only by disk reserve). */
  maxFileBytes: number | null;
  diskReserveBytes?: number;
  retentionMs?: number;
}

/**
 * Determine whether a single scope layer (`sites[origin]` or `clients[clientId]`) explicitly
 * sets `files` — honoring canonical `files`, legacy aliases (`filesAndStaging`, `stagingEnabled`),
 * AND preset-derived `permissionsPreset` (`block`/`ask` -> false, `allow` -> true).
 */
function resolveExplicitLayerFiles(layer?: ScopeFlags): boolean | undefined {
  if (!layer) return undefined;
  const direct = layer.files ?? layer.filesAndStaging ?? layer.stagingEnabled;
  if (direct !== undefined) {
    return direct;
  }
  if (
    layer.permissionsPreset === "block" ||
    layer.permissionsPreset === "ask" ||
    layer.permissionsPreset === "allow"
  ) {
    return PERMISSION_PRESET_CONFIGS[layer.permissionsPreset].files;
  }
  return undefined;
}

/**
 * Single authoritative resolver for file staging governance across the 4-tier inheritance chain
 * (`Global -> Device -> Profile -> Site / Client`).
 *
 * Rules:
 * - Protected profiles require `profile.stagingEnabled === true`, and narrower explicit denials
 *   (`sites[origin]` or `clients[clientId]` resolving `files` to `false` directly, via legacy
 *   aliases, or via `permissionsPreset: "block" | "ask"`) still block.
 * - Unprotected profiles resolve via `resolveControls({ profileId, clientId, origin })` when
 *   Hub Controls are present, supporting both site/client-only enablement (`profile.files=false`,
 *   `site.files=true` or `site.permissionsPreset="allow"`) and site/client-only revocation.
 * - Legacy stores without `store.controls` fall back to `profile.stagingEnabled === true`.
 */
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
  const origin = normalizeOriginKey(params.origin);
  const profile = store?.getProfile(profileId);
  if (!profile) {
    return {
      enabled: false,
      maxFileBytes: DEFAULT_MAX_STAGING_FILE_BYTES,
    };
  }

  const controls = store?.controls?.read().controls;
  if (!controls) {
    return {
      enabled: profile.stagingEnabled === true,
      maxFileBytes: DEFAULT_MAX_STAGING_FILE_BYTES,
    };
  }

  const resolved = resolveControls(controls, {
    profileId,
    ...(clientId ? { clientId } : {}),
    ...(origin ? { origin } : {}),
  });

  if (profile.isProtected) {
    // Protected profiles never widen via inherited Global/Device opt-out flags, but honor
    // explicit profile-level opt-in/denial and narrower site (including wildcard) or client denials.
    const profileExplicit = resolveExplicitLayerFiles(controls.profiles?.[profileId]);
    const matchedSite = origin ? matchingSiteKey(controls.sites, origin) : undefined;
    const siteExplicit = matchedSite ? resolveExplicitLayerFiles(controls.sites?.[matchedSite]) : undefined;
    const clientExplicit = clientId ? resolveExplicitLayerFiles(controls.clients?.[clientId]) : undefined;
    const deniedByNarrowerScope =
      profileExplicit === false || siteExplicit === false || clientExplicit === false;
    const explicitlyEnabled = profileExplicit === true || profile.stagingEnabled === true;
    return {
      enabled: explicitlyEnabled && !deniedByNarrowerScope,
      maxFileBytes: resolved.maxStagingFileBytes,
      diskReserveBytes: resolved.stagingDiskReserveBytes,
      retentionMs: resolved.stagingRetentionMs,
    };
  }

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
  const base = resolveEffectiveFilePolicy({ store, profileId, clientId });
  if (base.enabled) {
    return true;
  }

  const profile = store?.getProfile(profileId);
  const controls = store?.controls?.read().controls;
  if (!profile || profile.isProtected || !controls?.sites) {
    return false;
  }

  for (const siteOrigin of Object.keys(controls.sites)) {
    const probeOrigin = siteOrigin.includes("*.") ? siteOrigin.replace("*.", "sub.") : siteOrigin;
    const siteEffective = resolveEffectiveFilePolicy({
      store,
      profileId,
      clientId,
      origin: probeOrigin,
    });
    if (!siteEffective.enabled) continue;
    if (!policy || !clientId || policy.evaluateNavigation(clientId, profileId, probeOrigin).allowed) {
      return true;
    }
  }
  return false;
}
