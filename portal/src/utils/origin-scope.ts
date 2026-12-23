/**
 * Portal-side canonical wildcard base-domain helpers delegating to `packages/contracts/src/origin-scope.ts`.
 * Keeps wildcard scope derivation, formatting, and multi-tenant safety checks single-source
 * between the browser UI and local/cloud policy engines.
 */

import {
  deriveWildcardBaseOrigin as deriveWildcardBaseOriginPure,
  isMultiTenantBaseDomain,
  isWildcardPolicyOrigin,
  matchesPolicyOrigin,
} from "../../../packages/contracts/src/origin-scope-pure";

export { isMultiTenantBaseDomain, isWildcardPolicyOrigin as isWildcardOrigin, matchesPolicyOrigin };

const WILDCARD_ORIGIN_RE =
  /^(https?):\/\/\*\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;

/** Format `https://*.google.com` as `*.google.com` and `https://github.com` as `github.com`. */
export function formatSiteDisplayHost(origin: string): string {
  const trimmed = origin.trim();
  const wildcard = WILDCARD_ORIGIN_RE.exec(trimmed.toLowerCase());
  if (wildcard) {
    return `*.${wildcard[2]}`;
  }
  try {
    return new URL(trimmed).host || trimmed;
  } catch {
    return trimmed.replace(/^https?:\/\//i, "");
  }
}

/**
 * Derive a safe wildcard base-domain origin (`https://*.google.com`) from a concrete origin.
 * Returns null for localhost, IP addresses, non-standard ports, existing wildcards, or shared hosts.
 */
export function deriveWildcardBaseOrigin(origin: string): string | null {
  if (isWildcardPolicyOrigin(origin)) return null;
  return deriveWildcardBaseOriginPure(origin);
}

/** Convert a wildcard origin (`https://*.google.com`) to its apex exact origin (`https://google.com`). */
export function unwrapWildcardOrigin(origin: string): string | null {
  const match = WILDCARD_ORIGIN_RE.exec(origin.trim().toLowerCase());
  if (!match) return null;
  return `${match[1]}://${match[2]}`;
}
