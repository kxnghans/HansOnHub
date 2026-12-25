import { parseCanonicalOrigin } from "./schemas";
import {
  IPV4_RE,
  WILDCARD_BASE_RE,
  deriveWildcardBaseOrigin,
  isMultiTenantBaseDomain,
  isSafeSameSiteHttpsOrigin,
  isWildcardPolicyOrigin,
  matchSafeSameSiteVaultOrigin,
  matchesPolicyOrigin,
} from "./origin-scope-pure";

export {
  deriveWildcardBaseOrigin,
  isMultiTenantBaseDomain,
  isSafeSameSiteHttpsOrigin,
  isWildcardPolicyOrigin,
  matchSafeSameSiteVaultOrigin,
  matchesPolicyOrigin,
};

/**
 * Parse either an exact canonical origin (`https://docs.google.com`) or a canonical wildcard
 * base-domain origin (`https://*.google.com`), rejecting multi-tenant wildcards, IPs, and ports.
 */
export function parsePolicyOrigin(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes("*")) {
    const wildcardMatch = WILDCARD_BASE_RE.exec(trimmed);
    if (!wildcardMatch) {
      throw new Error("Wildcard policy origin must use canonical format https://*.domain.com without ports or paths.");
    }
    const scheme = wildcardMatch[1];
    const baseDomain = wildcardMatch[2];
    if (!baseDomain || IPV4_RE.test(baseDomain) || baseDomain.includes(":")) {
      throw new Error("Wildcard policy origin must use a public domain name.");
    }
    if (isMultiTenantBaseDomain(baseDomain)) {
      throw new Error(`Wildcard grouping is disabled for shared host ${baseDomain}.`);
    }
    // Validate base domain through canonical origin parser (catches SSRF/localhost/malformed hosts).
    parseCanonicalOrigin(`${scheme}://${baseDomain}`);
    return `${scheme}://*.${baseDomain}`;
  }
  return parseCanonicalOrigin(raw);
}
