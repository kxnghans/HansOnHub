/*
 * Zero-dependency control-plane API client, sessionStorage helpers, pathname/hash
 * route parsers, Google OAuth callback helpers, and strict parameter validators
 * for the HansOnHub Control Portal, Sign-In page, and OAuth 2.1 + PKCE flow.
 */

export const CLOUD_ENVIRONMENTS = Object.freeze({
  prod: Object.freeze({
    label: "Production",
    url: "https://apunsfabsndizoedcbuv.supabase.co",
    publishableKey: "sb_publishable_rbvVPVOsVbUpLjIfhznhhQ_uQ0EalDq",
  }),
  qa: Object.freeze({
    label: "QA",
    url: "https://mlsvewqfkhqfktwiaebn.supabase.co",
    publishableKey: "sb_publishable_fKBS3o9pxugot8RflQRfZw_LeLlo4kq",
  }),
});

export const RELAY_BASE_URL = "https://relay.hansonhub.dev";
export const RELAY_HEALTH_URL = `${RELAY_BASE_URL}/health`;
export const RELAY_MCP_URL = `${RELAY_BASE_URL}/mcp`;
export const CLI_LOGIN_COMMAND = "hansonhub login";

export const BYO_TUNNEL_PRESETS = Object.freeze([
  {
    key: "relay",
    label: "HansOn Relay",
    badge: "Managed",
    command: "hansonhub login",
    summary: "Zero-retention Cloudflare Workers tunnel with remote approvals and OAuth 2.1.",
    featured: true,
  },
  {
    key: "tailscale",
    label: "Tailscale",
    badge: "BYO Free",
    command: "hansonhub up --tunnel tailscale",
    summary: "Private tailnet HTTPS endpoint with zero relay quota usage.",
    featured: false,
  },
  {
    key: "cloudflared",
    label: "Cloudflare Tunnel",
    badge: "BYO Free",
    command: "hansonhub up --tunnel cloudflared",
    summary: "Expose your local daemon through your own Cloudflare Quick or Named Tunnel.",
    featured: false,
  },
  {
    key: "ngrok",
    label: "ngrok",
    badge: "BYO Free",
    command: "hansonhub up --tunnel ngrok",
    summary: "Instant ephemeral HTTPS URL auto-registered in allowedHosts.",
    featured: false,
  },
  {
    key: "public-url",
    label: "Custom Public URL",
    badge: "BYO Free",
    command: "hansonhub up --public-url https://mcp.example.com",
    summary: "Bring your own reverse proxy or Caddy/Nginx HTTPS ingress.",
    featured: false,
  },
]);

/* Auth sessions and custom publishable keys live strictly in sessionStorage, never localStorage. */
const PORTAL_ENV_SESSION_KEY = "hansonhub.portal.env";
const PORTAL_AUTH_SESSION_PREFIX = "hansonhub.portal.session.";
const PORTAL_PUBKEY_SESSION_PREFIX = "hansonhub.portal.pubkey.";
const LEGACY_ENV_SESSION_KEY = "hansonhub.beta.env";
const LEGACY_AUTH_SESSION_PREFIX = "hansonhub.beta.session.";
const LEGACY_PUBKEY_SESSION_PREFIX = "hansonhub.beta.pubkey.";
const OAUTH_RETURN_SESSION_KEY = "hansonhub.portal.oauth_return";
const FETCH_TIMEOUT_MS = 10000;

export const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const CLI_STATE_PATTERN = /^[A-Za-z0-9]{1,256}$/;
export const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
export const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
export const CANONICAL_ORIGIN_PATTERN =
  /^https?:\/\/(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$/;

const PATHNAME_ROUTES = new Set(["signin", "oauth", "console"]);

/* Detect whether the internal QA environment switcher should be exposed (loopback or ?env=qa). */
export function isQaEnvRequested() {
  try {
    const searchParams = new URLSearchParams(window.location.search || "");
    if (searchParams.get("env") === "qa") {
      return true;
    }
    const rawHash = String(window.location.hash || "");
    const qIdx = rawHash.indexOf("?");
    if (qIdx >= 0) {
      const hashParams = new URLSearchParams(rawHash.slice(qIdx + 1));
      if (hashParams.get("env") === "qa") {
        return true;
      }
    }
  } catch {
    // Ignore URL parsing issues.
  }
  return false;
}

export function shouldShowQaEnvSwitcher(activeEnv = "prod") {
  if (activeEnv === "qa" || isQaEnvRequested()) {
    return true;
  }
  try {
    const host = String(window.location.hostname || "").toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    return false;
  }
}

/* Load and persist active Supabase environment strictly in tab-scoped sessionStorage. */
export function loadConsoleEnv() {
  if (isQaEnvRequested()) {
    return "qa";
  }
  try {
    const saved =
      window.sessionStorage.getItem(PORTAL_ENV_SESSION_KEY) ||
      window.sessionStorage.getItem(LEGACY_ENV_SESSION_KEY);
    if (saved && Object.hasOwn(CLOUD_ENVIRONMENTS, saved)) {
      return saved;
    }
  } catch {
    // Ignore storage restrictions in private browsing modes.
  }
  return "prod";
}

export function saveConsoleEnv(envKey) {
  try {
    window.sessionStorage.setItem(PORTAL_ENV_SESSION_KEY, envKey);
  } catch {
    // Ignore storage write errors.
  }
}

export function loadStoredSession(envKey) {
  try {
    const raw =
      window.sessionStorage.getItem(`${PORTAL_AUTH_SESSION_PREFIX}${envKey}`) ||
      window.sessionStorage.getItem(`${LEGACY_AUTH_SESSION_PREFIX}${envKey}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.access_token === "string" &&
      parsed.access_token.length > 0 &&
      parsed.user &&
      typeof parsed.user.email === "string"
    ) {
      return parsed;
    }
  } catch {
    // Ignore malformed session records.
  }
  return null;
}

export function saveStoredSession(envKey, session) {
  try {
    const key = `${PORTAL_AUTH_SESSION_PREFIX}${envKey}`;
    const legacyKey = `${LEGACY_AUTH_SESSION_PREFIX}${envKey}`;
    if (!session) {
      window.sessionStorage.removeItem(key);
      window.sessionStorage.removeItem(legacyKey);
      return;
    }
    window.sessionStorage.setItem(key, JSON.stringify(session));
  } catch {
    // Ignore storage write errors.
  }
}

/* Read any tab-scoped custom publishable key override or fall back to built-in config. */
export function getSessionPublishableKey(envKey) {
  try {
    return (
      window.sessionStorage.getItem(`${PORTAL_PUBKEY_SESSION_PREFIX}${envKey}`)?.trim() ||
      window.sessionStorage.getItem(`${LEGACY_PUBKEY_SESSION_PREFIX}${envKey}`)?.trim() ||
      ""
    );
  } catch {
    return "";
  }
}

export function getConfiguredPublishableKey(envKey) {
  const override = getSessionPublishableKey(envKey);
  if (override) {
    return override;
  }
  return CLOUD_ENVIRONMENTS[envKey]?.publishableKey?.trim() || "";
}

export function saveSessionPublishableKey(envKey, value) {
  try {
    const key = `${PORTAL_PUBKEY_SESSION_PREFIX}${envKey}`;
    const legacyKey = `${LEGACY_PUBKEY_SESSION_PREFIX}${envKey}`;
    if (!value) {
      window.sessionStorage.removeItem(key);
      window.sessionStorage.removeItem(legacyKey);
      return;
    }
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage write errors.
  }
}

/* Save and consume post-OAuth return destination (e.g. /oauth?... or #console?cli_port=...). */
export function saveOAuthReturnTarget(targetUrl) {
  try {
    if (!targetUrl) {
      window.sessionStorage.removeItem(OAUTH_RETURN_SESSION_KEY);
      return;
    }
    window.sessionStorage.setItem(OAUTH_RETURN_SESSION_KEY, String(targetUrl));
  } catch {
    // Ignore storage write errors.
  }
}

export function consumeOAuthReturnTarget() {
  try {
    const value = window.sessionStorage.getItem(OAUTH_RETURN_SESSION_KEY) || "";
    window.sessionStorage.removeItem(OAUTH_RETURN_SESSION_KEY);
    return value;
  } catch {
    return "";
  }
}

/* Reject Supabase secret or service_role keys before sending them from a browser tab. */
export function isForbiddenSecretKey(rawKey) {
  const trimmed = String(rawKey || "").trim();
  if (/^sb_secret_/i.test(trimmed)) {
    return true;
  }
  const parts = trimmed.split(".");
  if (parts.length === 3) {
    try {
      const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const decoded = JSON.parse(window.atob(padded));
      if (decoded && decoded.role === "service_role") {
        return true;
      }
    } catch {
      // Non-JWT publishable keys (sb_publishable_...) are valid.
    }
  }
  return false;
}

export function getEnvConfig(envKey) {
  const safeKey = Object.hasOwn(CLOUD_ENVIRONMENTS, envKey) ? envKey : "prod";
  const envConfig = CLOUD_ENVIRONMENTS[safeKey];
  const sessionOverride = getSessionPublishableKey(safeKey);
  return {
    env: safeKey,
    label: envConfig.label,
    url: envConfig.url,
    publishableKey: sessionOverride || envConfig.publishableKey.trim(),
    hasBuiltInKey: Boolean(envConfig.publishableKey && envConfig.publishableKey.trim()),
    hasSessionOverride: Boolean(sessionOverride),
  };
}

/* Detect Supabase Auth implicit/error callback fragments before treating hash as a route name. */
function isSupabaseAuthFragment(rawHash) {
  return /(?:^|&)(access_token|refresh_token|error|error_code|error_description)=/.test(rawHash);
}

/* Hash + pathname routing preserving fragment-free /signin, /oauth, /console and #route?params. */
export function parseLocationHash() {
  const raw = String(window.location.hash || "").replace(/^#/, "");
  if (raw && !isSupabaseAuthFragment(raw)) {
    const queryIndex = raw.indexOf("?");
    if (queryIndex === -1) {
      return { routeName: raw.replace(/^\/+/, "").toLowerCase(), hashParams: new URLSearchParams() };
    }
    return {
      routeName: raw.slice(0, queryIndex).replace(/^\/+/, "").toLowerCase(),
      hashParams: new URLSearchParams(raw.slice(queryIndex + 1)),
    };
  }

  const pathname = String(window.location.pathname || "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  if (PATHNAME_ROUTES.has(pathname)) {
    return { routeName: pathname, hashParams: new URLSearchParams() };
  }

  return { routeName: "", hashParams: new URLSearchParams() };
}

export function getMergedRouteParams() {
  const merged = new URLSearchParams(window.location.search);
  const { hashParams } = parseLocationHash();
  for (const [key, value] of hashParams.entries()) {
    merged.set(key, value);
  }
  return merged;
}

/* Build Supabase Google OAuth authorize URL targeting /signin cleanly. */
export function buildGoogleOAuthUrl(envConfig) {
  const origin = window.location.origin;
  const redirectTo = `${origin}/signin`;
  const params = new URLSearchParams({
    provider: "google",
    redirect_to: redirectTo,
  });
  return `${envConfig.url}/auth/v1/authorize?${params.toString()}`;
}

/* Extract Supabase OAuth callback tokens or errors from hash or query string. */
export function parseSupabaseOAuthCallback() {
  const rawHash = String(window.location.hash || "").replace(/^#/, "");
  const hashParams = isSupabaseAuthFragment(rawHash) ? new URLSearchParams(rawHash) : null;
  const queryParams = new URLSearchParams(window.location.search || "");

  const accessToken = hashParams?.get("access_token") || "";
  const refreshToken = hashParams?.get("refresh_token") || "";
  const expiresIn = Number(hashParams?.get("expires_in") || 0);
  const expiresAt = Number(hashParams?.get("expires_at") || 0);
  const errorCode =
    hashParams?.get("error_code") ||
    hashParams?.get("error") ||
    queryParams.get("error_code") ||
    queryParams.get("error") ||
    "";
  const errorDescription =
    hashParams?.get("error_description") || queryParams.get("error_description") || "";

  if (accessToken) {
    return {
      kind: "token",
      accessToken,
      refreshToken,
      expiresAt:
        Number.isFinite(expiresAt) && expiresAt > 0
          ? expiresAt
          : Math.floor(Date.now() / 1000) + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600),
    };
  }
  if (errorCode || errorDescription) {
    return {
      kind: "error",
      errorCode,
      errorDescription,
    };
  }
  return null;
}

export function detectBrowserPlatform() {
  const ua = String(navigator.userAgent || "").toLowerCase();
  if (ua.includes("windows")) {
    return "windows";
  }
  if (ua.includes("mac os") || ua.includes("macintosh")) {
    return "macos";
  }
  if (ua.includes("linux")) {
    return "linux";
  }
  return "unknown";
}

export function sanitizeSuggestedNodeId(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 64);
  return NODE_ID_PATTERN.test(cleaned) ? cleaned : "workstation-main";
}

/* Validate ephemeral loopback CLI pairing parameters matching src/cli/login.ts. */
export function parseCliPairingParams() {
  const params = getMergedRouteParams();
  const rawPort = params.get("cli_port");
  const rawState = params.get("cli_state");
  if (rawPort === null && rawState === null) {
    return null;
  }
  const portStr = String(rawPort || "").trim();
  const stateStr = String(rawState || "").trim();
  if (!/^\d{4,5}$/.test(portStr)) {
    return {
      valid: false,
      error: "CLI pairing link has an invalid cli_port (expected an integer between 1024 and 65535).",
    };
  }
  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return {
      valid: false,
      error: "CLI pairing link port must be between 1024 and 65535.",
    };
  }
  if (!CLI_STATE_PATTERN.test(stateStr)) {
    return {
      valid: false,
      error: "CLI pairing link has an invalid or missing cli_state token.",
    };
  }
  return {
    valid: true,
    port,
    state: stateStr,
    suggestedNodeId: sanitizeSuggestedNodeId(params.get("node_id") || ""),
  };
}

export function isValidOAuthRedirectUri(rawUri) {
  const trimmed = String(rawUri || "").trim();
  if (!trimmed) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return Boolean(parsed.hostname);
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  }
  return false;
}

export function inferOAuthClientLabel(clientNameParam, redirectUri) {
  const explicit = String(clientNameParam || "").trim().slice(0, 80);
  if (explicit) {
    return explicit;
  }
  try {
    const host = new URL(redirectUri).hostname.toLowerCase();
    if (host.includes("claude")) {
      return "Claude";
    }
    if (host.includes("cursor")) {
      return "Cursor";
    }
    if (host.includes("executor")) {
      return "Executor";
    }
    if (host.includes("openai") || host.includes("chatgpt")) {
      return "Codex";
    }
    if (host.includes("gemini") || host.includes("google")) {
      return "Gemini";
    }
    if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") {
      return "Local MCP Client";
    }
    return host.slice(0, 80);
  } catch {
    return "MCP Client";
  }
}

/* Validate OAuth 2.1 + PKCE S256 authorization parameters from query/hash. */
export function parseOAuthRequestParams() {
  const params = getMergedRouteParams();
  const responseType = (params.get("response_type") || "").trim();
  const clientId = (params.get("client_id") || "").trim();
  const redirectUri = (params.get("redirect_uri") || "").trim();
  const state = params.get("state") || "";
  const codeChallenge = (params.get("code_challenge") || "").trim();
  const codeChallengeMethod = (params.get("code_challenge_method") || "").trim();
  const scope = (params.get("scope") || "mcp").trim() || "mcp";

  if (responseType && responseType !== "code") {
    return { valid: false, error: 'Unsupported response_type. Only "code" is accepted.' };
  }
  if (!clientId || clientId.length > 128) {
    return { valid: false, error: "Missing or invalid client_id parameter." };
  }
  if (codeChallengeMethod !== "S256") {
    return { valid: false, error: "PKCE code_challenge_method must be S256." };
  }
  if (!PKCE_CHALLENGE_PATTERN.test(codeChallenge)) {
    return {
      valid: false,
      error: "Missing or invalid PKCE code_challenge (expected 43 to 128 base64url characters).",
    };
  }
  if (!isValidOAuthRedirectUri(redirectUri)) {
    return {
      valid: false,
      error: "Invalid redirect_uri. Only https:// or loopback http:// redirect URIs are allowed.",
    };
  }

  return {
    valid: true,
    clientId,
    redirectUri,
    state,
    codeChallenge,
    codeChallengeMethod: "S256",
    scope,
    suggestedClientName: inferOAuthClientLabel(params.get("client_name"), redirectUri),
  };
}

/* Validate canonical origin only (scheme + host + non-default port; zero path, query, or auth). */
export function parseCanonicalOrigin(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  if (parsed.pathname && parsed.pathname !== "/") {
    return null;
  }
  const canonical = parsed.origin.toLowerCase();
  if (!CANONICAL_ORIGIN_PATTERN.test(canonical)) {
    return null;
  }
  if (
    (parsed.protocol === "http:" && canonical.endsWith(":80")) ||
    (parsed.protocol === "https:" && canonical.endsWith(":443"))
  ) {
    return null;
  }
  return canonical;
}

export function generateCloudPolicyId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `pol_cloud_${window.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  const bytes = new Uint8Array(8);
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `pol_cloud_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function isSchemaUnavailableError(error) {
  if (!(error instanceof Error)) {
    return false;
  }
  return /does not exist|schema cache|404|could not find the table/i.test(error.message);
}

/* Abortable fetch helper with consistent 10s network timeout. */
export async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await window.fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export function extractApiError(payload, status) {
  if (payload && typeof payload === "object") {
    if (typeof payload.error_description === "string" && payload.error_description) {
      return payload.error_description;
    }
    if (typeof payload.msg === "string" && payload.msg) {
      return payload.msg;
    }
    if (typeof payload.message === "string" && payload.message) {
      return payload.message;
    }
    if (typeof payload.hint === "string" && payload.hint) {
      return payload.hint;
    }
  }
  return `Request failed (HTTP ${status}).`;
}

export async function parseJsonSafe(response) {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

/* Probe live Cloudflare Workers relay health with graceful no-cors fallback. */
export async function probeRelayHealth() {
  const started = performance.now();
  try {
    const response = await fetchWithTimeout(RELAY_HEALTH_URL, {
      method: "GET",
      cache: "no-store",
    });
    const elapsedMs = Math.max(1, Math.round(performance.now() - started));
    if (response.ok) {
      const data = await parseJsonSafe(response);
      const service = data && typeof data.service === "string" ? data.service : "hansonhub-relay";
      return {
        status: "online",
        label: `Relay online (${elapsedMs} ms)`,
        detail: `${service} returned HTTP ${response.status}.`,
        tone: "good",
      };
    }
    return {
      status: "degraded",
      label: `Relay HTTP ${response.status}`,
      detail: "Relay responded with a non-200 status.",
      tone: "warn",
    };
  } catch {
    try {
      await fetchWithTimeout(RELAY_HEALTH_URL, {
        method: "GET",
        mode: "no-cors",
        cache: "no-store",
      });
      const elapsedMs = Math.max(1, Math.round(performance.now() - started));
      return {
        status: "reachable",
        label: `Relay reachable (${elapsedMs} ms)`,
        detail: "HTTPS endpoint answered; browser CORS hides the JSON body.",
        tone: "good",
      };
    } catch {
      return {
        status: "offline",
        label: "Relay unreachable",
        detail: "Could not reach relay.hansonhub.dev.",
        tone: "danger",
      };
    }
  }
}

/* Build copyable local daemon configuration snippets from an in-memory pairing reveal. */
export function buildPairingConfigSnippet(reveal) {
  return [
    `hansonhub config set relayUrl ${RELAY_BASE_URL}`,
    `hansonhub config set relayNodeId ${reveal.nodeId}`,
    `hansonhub config set relaySecret ${reveal.token}`,
    "hansonhub up",
  ].join("\n");
}

export function buildPairingCliSnippet(reveal) {
  const safeName = reveal.name.replace(/"/g, '\\"');
  return `hansonhub pair --node-id ${reveal.nodeId} --name "${safeName}" --relay-url ${RELAY_BASE_URL}`;
}
