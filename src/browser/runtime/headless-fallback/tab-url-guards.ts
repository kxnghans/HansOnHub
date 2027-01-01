const SENSITIVE_CALLBACK_PATH_RE = /\/(?:oauth|auth|sso|oidc|saml|login)\/callback\b|\/signin-oidc\b/i;
const SENSITIVE_CALLBACK_PARAMS = new Set([
  "code",
  "token",
  "id_token",
  "access_token",
  "refresh_token",
  "oauth_token",
  "oauth_verifier",
  "samlresponse",
]);

/**
 * Determine whether an owned tab URL is safe to reopen automatically after a mode transition.
 * Excludes blank/internal URLs and single-use OAuth/auth callback URLs so mode switching never
 * replays an authentication callback.
 */
export function isSafeRestorableTabUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || rawUrl === "about:blank") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (SENSITIVE_CALLBACK_PATH_RE.test(parsed.pathname)) return false;
  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_CALLBACK_PARAMS.has(key.toLowerCase())) return false;
  }
  if (parsed.hash) {
    const hashLower = parsed.hash.toLowerCase();
    if (
      hashLower.includes("access_token=") ||
      hashLower.includes("id_token=") ||
      hashLower.includes("code=")
    ) {
      return false;
    }
  }
  return true;
}

const TASK_PREFIX_RE = /^(t[0-9a-f]{24}_)/;

export function extractTaskPrefix(tabId: string): string | undefined {
  return TASK_PREFIX_RE.exec(tabId)?.[1];
}
