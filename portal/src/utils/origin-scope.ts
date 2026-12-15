/**
 * Portal-side canonical wildcard base-domain helpers mirroring `src/contracts/origin-scope.ts`.
 * Keeps wildcard scope derivation, formatting, and multi-tenant safety checks consistent
 * between the browser UI and local/cloud policy engines.
 */

const SHARED_MULTI_TENANT_SUFFIXES: ReadonlySet<string> = new Set([
  "github.io",
  "gitlab.io",
  "pages.dev",
  "workers.dev",
  "vercel.app",
  "netlify.app",
  "herokuapp.com",
  "fly.dev",
  "onrender.com",
  "railway.app",
  "web.app",
  "firebaseapp.com",
  "appspot.com",
  "cloudfront.net",
  "amazonaws.com",
  "s3.amazonaws.com",
  "azurewebsites.net",
  "supabase.co",
  "ngrok.io",
  "ngrok-free.app",
  "ts.net",
  "repl.co",
  "glitch.me",
  "surge.sh",
  "bitbucket.io",
  "myshopify.com",
  "blogspot.com",
  "wordpress.com",
  "wixsite.com",
  "webflow.io",
  "notion.site",
  "gitbook.io",
  "readthedocs.io",
]);

const GEO_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.br",
  "com.mx",
  "co.nz",
  "co.in",
  "com.cn",
  "com.tw",
  "com.sg",
  "co.kr",
  "com.tr",
]);

const CCTLD_SECOND_LEVEL_CATEGORIES: ReadonlySet<string> = new Set([
  "co",
  "com",
  "org",
  "net",
  "gov",
  "gob",
  "govt",
  "edu",
  "ac",
  "mil",
  "sch",
  "ne",
  "or",
  "go",
  "gr",
  "ed",
  "ad",
  "lg",
  "re",
  "ltd",
  "plc",
  "me",
  "nom",
  "asso",
  "tm",
  "presse",
  "in",
  "gen",
  "ind",
  "firm",
  "web",
  "info",
  "biz",
  "id",
  "priv",
  "nic",
  "pro",
  "int",
  "mod",
  "nhs",
  "police",
  "parliament",
]);

function isTwoPartPublicSuffix(twoLabelDomain: string): boolean {
  if (GEO_PUBLIC_SUFFIXES.has(twoLabelDomain)) return true;
  const dot = twoLabelDomain.indexOf(".");
  if (dot <= 0) return false;
  const sld = twoLabelDomain.slice(0, dot);
  const tld = twoLabelDomain.slice(dot + 1);
  return tld.length === 2 && CCTLD_SECOND_LEVEL_CATEGORIES.has(sld);
}

const WILDCARD_ORIGIN_RE =
  /^(https?):\/\/\*\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isMultiTenantBaseDomain(baseDomain: string): boolean {
  const lower = baseDomain.trim().toLowerCase();
  if (!lower) return true;
  const parts = lower.split(".");
  if (parts.length < 2) return true;
  if (SHARED_MULTI_TENANT_SUFFIXES.has(lower)) return true;
  if (parts.length === 2 && isTwoPartPublicSuffix(lower)) return true;
  const lastTwo = parts.slice(-2).join(".");
  const lastThree = parts.length >= 3 ? parts.slice(-3).join(".") : "";
  return (
    SHARED_MULTI_TENANT_SUFFIXES.has(lastTwo) ||
    (lastThree !== "" && SHARED_MULTI_TENANT_SUFFIXES.has(lastThree))
  );
}

export function isWildcardOrigin(origin: string): boolean {
  return WILDCARD_ORIGIN_RE.test(origin.trim().toLowerCase());
}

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
  const trimmed = origin.trim();
  if (isWildcardOrigin(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || IPV4_RE.test(host) || host.includes(":")) return null;

  const parts = host.split(".");
  if (parts.length < 2) return null;
  const baseTwo = parts.slice(-2).join(".");
  if (SHARED_MULTI_TENANT_SUFFIXES.has(baseTwo)) return null;
  if (isTwoPartPublicSuffix(baseTwo)) {
    if (parts.length < 3) return null;
    const baseThree = parts.slice(-3).join(".");
    if (SHARED_MULTI_TENANT_SUFFIXES.has(baseThree)) return null;
    return `${parsed.protocol}//*.${baseThree}`;
  }
  const baseThree = parts.length >= 3 ? parts.slice(-3).join(".") : "";
  if (baseThree && SHARED_MULTI_TENANT_SUFFIXES.has(baseThree)) return null;
  return `${parsed.protocol}//*.${baseTwo}`;
}

/** Convert a wildcard origin (`https://*.google.com`) to its apex exact origin (`https://google.com`). */
export function unwrapWildcardOrigin(origin: string): string | null {
  const match = WILDCARD_ORIGIN_RE.exec(origin.trim().toLowerCase());
  if (!match) return null;
  return `${match[1]}://${match[2]}`;
}

/** Check whether a policy origin (exact or `https://*.domain.com`) covers a concrete origin. */
export function matchesPolicyOrigin(policyOrigin: string, targetOrigin: string): boolean {
  if (policyOrigin === targetOrigin) return true;
  const match = WILDCARD_ORIGIN_RE.exec(policyOrigin.trim().toLowerCase());
  if (!match) return false;
  const [, scheme, baseDomain] = match;
  try {
    const parsed = new URL(targetOrigin);
    if (parsed.protocol !== `${scheme}:` || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    return host === baseDomain || host.endsWith(`.${baseDomain}`);
  } catch {
    return false;
  }
}
