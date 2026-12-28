const RETURN_STORAGE_KEY = "hansonhub.portal.auth_return_to";
const PENDING_OAUTH_KEY = "hansonhub.portal.pending_oauth";
const PENDING_PAIR_KEY = "hansonhub.portal.pending_device_pair";

/** Allow only same-origin relative portal paths for post-auth return handoff. */
export function sanitizePortalReturnPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || /[\r\n]/.test(trimmed)) return null;
  return trimmed;
}

export function savePendingAuthReturn(pathWithSearch: string): void {
  const safe = sanitizePortalReturnPath(pathWithSearch);
  if (!safe) return;
  try {
    window.sessionStorage.setItem(RETURN_STORAGE_KEY, safe);
  } catch {
    // Ignore storage restrictions.
  }
}

export function consumePendingAuthReturn(): string | null {
  try {
    const val = sanitizePortalReturnPath(window.sessionStorage.getItem(RETURN_STORAGE_KEY));
    window.sessionStorage.removeItem(RETURN_STORAGE_KEY);
    return val;
  } catch {
    return null;
  }
}

export interface PendingOAuthRequest {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  responseType: "code";
  previousToken?: string;
}

export type ParsedOAuthRequest =
  | { valid: true; request: PendingOAuthRequest }
  | { valid: false; error: string };

const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const SCOPE_RE = /^[A-Za-z0-9_.: -]{1,64}$/;
const ALLOWED_DESKTOP_REDIRECT_SCHEMES = new Set([
  "cursor:",
  "vscode:",
  "vscode-insiders:",
  "windsurf:",
  "claude:",
  "t3:",
]);

export function isAllowedOAuthRedirectUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hash.length > 0 || parsed.username.length > 0 || parsed.password.length > 0) {
      return false;
    }
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === "https:") return true;
    if (
      protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
    ) {
      return true;
    }
    return ALLOWED_DESKTOP_REDIRECT_SCHEMES.has(protocol);
  } catch {
    return false;
  }
}

/**
 * Only redirect on Deny without backend client_id verification for loopback or allowlisted
 * local desktop custom schemes; never redirect unverified external HTTPS URLs (RFC 6749 §4.1.2.1).
 */
export function isSafeUnverifiedDenyRedirectUri(raw: string): boolean {
  if (!isAllowedOAuthRedirectUri(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    const protocol = parsed.protocol.toLowerCase();
    if (
      protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
    ) {
      return true;
    }
    return ALLOWED_DESKTOP_REDIRECT_SCHEMES.has(protocol);
  } catch {
    return false;
  }
}

export function parseOAuthRequestFromParams(params: URLSearchParams): ParsedOAuthRequest {
  const clientId = (params.get("client_id") ?? "").trim();
  const redirectUri = (params.get("redirect_uri") ?? "").trim();
  const responseType = (params.get("response_type") ?? "code").trim();
  const scope = (params.get("scope") ?? "mcp").trim() || "mcp";
  const state = (params.get("state") ?? "").trim();
  const codeChallenge = (params.get("code_challenge") ?? "").trim();
  const codeChallengeMethod = (params.get("code_challenge_method") ?? "S256").trim().toUpperCase();
  const previousToken = (params.get("previous_token") ?? "").trim() || undefined;

  if (responseType !== "code") {
    return { valid: false, error: "Unsupported response_type. Expected 'code'." };
  }
  if (!clientId || clientId.length > 128) {
    return { valid: false, error: "Missing or invalid client_id." };
  }
  if (!redirectUri || !isAllowedOAuthRedirectUri(redirectUri)) {
    return { valid: false, error: "Missing or invalid redirect_uri." };
  }
  if (codeChallengeMethod !== "S256") {
    return { valid: false, error: "PKCE code_challenge_method must be S256." };
  }
  if (!PKCE_CHALLENGE_RE.test(codeChallenge)) {
    return { valid: false, error: "Missing or invalid PKCE code_challenge." };
  }
  if (!SCOPE_RE.test(scope)) {
    return { valid: false, error: "Invalid OAuth scope requested." };
  }

  return {
    valid: true,
    request: {
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      responseType: "code",
      ...(previousToken ? { previousToken } : {}),
    },
  };
}

export function savePendingOAuthRequest(req: PendingOAuthRequest): void {
  try {
    window.sessionStorage.setItem(PENDING_OAUTH_KEY, JSON.stringify(req));
  } catch {
    // Ignore storage restrictions.
  }
}

export function loadPendingOAuthRequest(): PendingOAuthRequest | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_OAUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingOAuthRequest>;
    const params = new URLSearchParams();
    if (parsed.clientId) params.set("client_id", parsed.clientId);
    if (parsed.redirectUri) params.set("redirect_uri", parsed.redirectUri);
    if (parsed.scope) params.set("scope", parsed.scope);
    if (parsed.state) params.set("state", parsed.state);
    if (parsed.codeChallenge) params.set("code_challenge", parsed.codeChallenge);
    if (parsed.codeChallengeMethod) params.set("code_challenge_method", parsed.codeChallengeMethod);
    if (parsed.responseType) params.set("response_type", parsed.responseType);
    if (parsed.previousToken) params.set("previous_token", parsed.previousToken);
    const validated = parseOAuthRequestFromParams(params);
    return validated.valid ? validated.request : null;
  } catch {
    return null;
  }
}

export function clearPendingOAuthRequest(): void {
  try {
    window.sessionStorage.removeItem(PENDING_OAUTH_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

export function buildOAuthRedirectUrl(
  redirectUri: string,
  params: { code?: string; error?: string; errorDescription?: string; state?: string }
): string {
  const target = new URL(redirectUri);
  if (params.code) target.searchParams.set("code", params.code);
  if (params.error) target.searchParams.set("error", params.error);
  if (params.errorDescription) target.searchParams.set("error_description", params.errorDescription);
  if (params.state) target.searchParams.set("state", params.state);
  return target.toString();
}

const USER_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const STRICT_RAW_USER_CODE_RE = /^[A-Za-z0-9\s-]+$/;

/**
 * Format operator-entered RFC 8628 user codes into `XXXX-XXXX` while typing,
 * without silently truncating malformed or overlong pasted codes into a valid-looking code.
 */
export function normalizeDeviceUserCode(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return "";
  if (!STRICT_RAW_USER_CODE_RE.test(trimmed)) {
    return trimmed.slice(0, 24);
  }
  const cleaned = trimmed.replace(/[^A-Z0-9]/g, "");
  if (cleaned.length > 8) {
    return trimmed.slice(0, 24);
  }
  if (cleaned.length <= 4) return cleaned;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

/** Strictly parse a complete 8-character RFC 8628 user code without silently truncating extra characters. */
export function parseStrictDeviceUserCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !STRICT_RAW_USER_CODE_RE.test(trimmed)) return null;
  const cleaned = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length !== 8) return null;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

export function isValidDeviceUserCode(raw: string): boolean {
  return USER_CODE_RE.test(raw.trim().toUpperCase());
}

export function savePendingDevicePairCode(code: string): void {
  const normalized = parseStrictDeviceUserCode(code);
  if (!normalized) return;
  try {
    window.sessionStorage.setItem(PENDING_PAIR_KEY, normalized);
  } catch {
    // Ignore storage restrictions.
  }
}

export function loadPendingDevicePairCode(): string | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_PAIR_KEY);
    if (!raw) return null;
    return parseStrictDeviceUserCode(raw);
  } catch {
    return null;
  }
}

export function clearPendingDevicePairCode(): void {
  try {
    window.sessionStorage.removeItem(PENDING_PAIR_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

export function isDevicePairLocation(pathname: string, search: string): boolean {
  const cleanPath = pathname.toLowerCase();
  if (cleanPath === "/pair" || cleanPath.endsWith("/pair") || cleanPath.endsWith("/pair/")) {
    return true;
  }
  const codeParam = new URLSearchParams(search).get("code");
  return parseStrictDeviceUserCode(codeParam) !== null;
}
