/**
 * Zero-dependency origin wildcard & multi-tenant suffix helpers shared across daemon and Portal UI.
 * Kept free of `zod` / `./schemas` imports so browser bundles never pull schema validators in.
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

/** Common 2-part geographic public suffixes plus universal 2-letter ccTLD registry second-level categories. */
const GEO_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "go.jp",
  "ac.jp",
  "com.br",
  "org.br",
  "gov.br",
  "com.mx",
  "com.sg",
  "com.hk",
  "com.tw",
  "com.cn",
  "co.in",
  "co.kr",
  "co.nz",
  "co.za",
  "com.tr",
  "com.ar",
  "com.co",
  "com.pe",
  "com.my",
  "com.ph",
  "com.vn",
  "com.ua",
  "com.pl",
  "com.es",
  "com.fr",
  "com.de",
  "com.it",
  "com.nl",
  "com.se",
  "com.ch",
  "co.il",
  "co.id",
  "co.th",
  "co.ke",
  "com.ng",
  "com.gh",
  "com.eg",
  "com.sa",
  "com.ae",
  "com.pk",
  "com.bd",
  "com.lk",
  "com.np",
]);

/** Standard second-level registry labels under any 2-letter ccTLD (e.g. `*.co.gh`, `*.gov.zm`, `*.ac.ke`). */
const CCTLD_SECOND_LEVEL_CATEGORIES: ReadonlySet<string> = new Set([
  "co",
  "com",
  "org",
  "net",
  "gov",
  "edu",
  "ac",
  "mil",
  "sch",
  "go",
  "or",
  "ne",
  "ed",
  "gr",
  "lg",
  "ad",
  "gob",
  "gouv",
  "nom",
  "ltd",
  "plc",
  "me",
  "biz",
  "info",
  "name",
  "tv",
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

export const WILDCARD_BASE_RE =
  /^(https?):\/\/\*\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
export const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Return true when `baseDomain` is a public suffix or sits under a shared multi-tenant host. */
export function isMultiTenantBaseDomain(baseDomain: string): boolean {
  const lower = baseDomain.trim().toLowerCase();
  if (!lower) return true;
  const parts = lower.split(".");
  if (parts.length < 2) return true;
  if (SHARED_MULTI_TENANT_SUFFIXES.has(lower)) return true;
  if (parts.length === 2 && isTwoPartPublicSuffix(lower)) return true;
  const lastTwo = parts.slice(-2).join(".");
  const lastThree = parts.length >= 3 ? parts.slice(-3).join(".") : "";
  if (SHARED_MULTI_TENANT_SUFFIXES.has(lastTwo)) return true;
  if (lastThree && SHARED_MULTI_TENANT_SUFFIXES.has(lastThree)) return true;
  return false;
}

/** Return true when `origin` is a canonical wildcard base-domain policy origin (`https://*.example.com`). */
export function isWildcardPolicyOrigin(origin: string): boolean {
  return WILDCARD_BASE_RE.test(origin.trim().toLowerCase());
}

/**
 * Derive a safe wildcard base-domain origin (`https://*.google.com`) from a concrete origin.
 * Returns null for localhost, IPs, non-standard ports, or multi-tenant hosts (`*.pages.dev`, `*.github.io`).
 */
export function deriveWildcardBaseOrigin(origin: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(origin);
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

/**
 * Return true when `policyOrigin` (exact or `https://*.domain.com`) matches concrete `targetOrigin`.
 * Enforces identical scheme and strict label boundaries (so `*.google.com` never matches `evilgoogle.com`).
 */
export function matchesPolicyOrigin(policyOrigin: string, targetOrigin: string): boolean {
  if (policyOrigin === targetOrigin) return true;
  const match = WILDCARD_BASE_RE.exec(policyOrigin.toLowerCase());
  if (!match) return false;
  const [, policyScheme, baseDomain] = match;
  let parsedTarget: URL;
  try {
    parsedTarget = new URL(targetOrigin);
  } catch {
    return false;
  }
  if (parsedTarget.protocol !== `${policyScheme}:`) return false;
  if (parsedTarget.port) return false;
  const targetHost = parsedTarget.hostname.toLowerCase();
  return targetHost === baseDomain || targetHost.endsWith(`.${baseDomain}`);
}
