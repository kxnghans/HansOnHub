import {
  parseCanonicalOrigin as parseCanonicalOriginPure,
} from "@hansonhub/contracts/schemas";
import {
  parsePolicyOrigin as parsePolicyOriginPure,
} from "@hansonhub/contracts/origin-scope";

export {
  deriveWildcardBaseOrigin,
  isMultiTenantBaseDomain,
  isSafeSameSiteHttpsOrigin,
  isWildcardPolicyOrigin,
  matchSafeSameSiteVaultOrigin,
  matchesPolicyOrigin,
} from "@hansonhub/contracts/origin-scope";

/**
 * Daemon-side wrapper preserving `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` opt-in for exact
 * origins while keeping wildcard policy origins strictly blocked on localhost/shared hosts.
 */
export function parsePolicyOrigin(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes("*")) {
    return parsePolicyOriginPure(raw);
  }
  const allowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS?.trim() === "1";
  return parseCanonicalOriginPure(raw, { allowLoopback });
}
