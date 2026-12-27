/**
 * Boundary redaction utilities to keep secrets, tokens, cookies, credentials,
 * URL query strings, and page payloads out of logs, diagnostics, and audit data.
 */

const REDACTED = "[REDACTED]";
const REDACTED_TOKEN = "[REDACTED_TOKEN]";
const REDACTED_SECRET = "[REDACTED_SECRET]";

const SENSITIVE_KEY_TOKENS = new Set([
  "token",
  "cookie",
  "cookies",
  "authorization",
  "password",
  "passwd",
  "secret",
  "secrets",
  "setcookie",
  "body",
  "html",
  "text",
  "apikey",
  "credential",
  "credentials",
]);

const HEADER_VALUE_PATTERN =
  /\b(authorization|cookie|set-cookie|x-hansonhub-admin-token|x-hansonhub-relay-secret|x-api-key)\s*:\s*([^\r\n]+)/gi;
const BEARER_PATTERN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi;
const HSN_TOKEN_PATTERN = /\bhsn_[A-Za-z0-9_-]{8,}\b/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const KEY_VALUE_SECRET_PATTERN =
  /\b(password|passwd|secret|token|api[_-]?key|cookie)\s*([=:])\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s,;'"&]+))/gi;
const URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi;
const LONG_HEX_PATTERN = /\b[0-9a-fA-F]{32,}\b/g;
const LONG_BASE64_CANDIDATE_PATTERN =
  /(?<![A-Za-z0-9_./:-])[A-Za-z0-9+/_-]{32,}={0,2}(?![A-Za-z0-9_./:-])/g;

/**
 * Strip credentials, query strings, and fragments from HTTP(S) URLs embedded in text
 * so session tokens or PII carried in query parameters never leak into diagnostics.
 */
function redactUrlMatch(rawUrl: string): string {
  // Preserve trailing sentence punctuation that is not part of the URL itself.
  const trailingPunctuationMatch = rawUrl.match(/[),.;:!?]+$/);
  const trailing = trailingPunctuationMatch ? trailingPunctuationMatch[0] : "";
  const candidate = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;

  try {
    const parsed = new URL(candidate);
    const hasCredentials = Boolean(parsed.username || parsed.password);
    const hasQuery = Boolean(parsed.search);
    const hasHash = Boolean(parsed.hash);

    // Leave clean URLs untouched so canonical origins do not gain spurious trailing slashes.
    if (!hasCredentials && !hasQuery && !hasHash) {
      return rawUrl;
    }

    const authSegment = hasCredentials ? `${REDACTED}@` : "";
    const querySegment = hasQuery ? `?${REDACTED}` : "";
    const hashSegment = hasHash ? `#${REDACTED}` : "";

    return `${parsed.protocol}//${authSegment}${parsed.host}${parsed.pathname}${querySegment}${hashSegment}${trailing}`;
  } catch {
    return `${REDACTED}${trailing}`;
  }
}

/**
 * Heuristic check to avoid redacting ordinary lowercase slugs or paths while catching
 * high-entropy base64/base64url secrets (mixed case + digits, padding, or '+' characters).
 */
function looksLikeBase64Secret(candidate: string): boolean {
  if (candidate.endsWith("=")) {
    return true;
  }
  const hasLower = /[a-z]/.test(candidate);
  const hasUpper = /[A-Z]/.test(candidate);
  const hasDigit = /[0-9]/.test(candidate);
  const hasBase64Plus = candidate.includes("+");
  const hasSlash = candidate.includes("/");

  // Avoid treating plain URL/filesystem paths as base64 unless they carry secret-like entropy.
  if (hasSlash && !(hasUpper && hasDigit)) {
    return false;
  }

  return (hasUpper && hasLower && hasDigit) || (hasBase64Plus && hasDigit);
}

/**
 * Redact bearer tokens, cookies, auth headers, hsn_* tokens, JWTs,
 * URL credentials/query strings, and long hex/base64 secrets from arbitrary strings.
 */
export function redactSensitiveValue(input: string): string {
  if (!input) {
    return input;
  }

  let output = input;

  // Redact structured headers first so multi-word cookie/auth values are fully scrubbed.
  output = output.replace(HEADER_VALUE_PATTERN, (_match, headerName: string) => {
    return `${headerName}: ${REDACTED}`;
  });

  // Redact embedded URL credentials, query strings, and fragments before generic token sweeps.
  output = output.replace(URL_PATTERN, redactUrlMatch);

  output = output.replace(BEARER_PATTERN, (_match, scheme: string) => `${scheme} ${REDACTED}`);
  output = output.replace(HSN_TOKEN_PATTERN, REDACTED_TOKEN);
  output = output.replace(JWT_PATTERN, REDACTED_SECRET);

  output = output.replace(
    KEY_VALUE_SECRET_PATTERN,
    (match, key: string, separator: string, q1?: string, q2?: string, bare?: string) => {
      const value = q1 ?? q2 ?? bare ?? "";
      if (value.startsWith("[REDACTED")) {
        return match;
      }
      const spacing = separator === ":" ? ": " : "=";
      return `${key}${spacing}${REDACTED}`;
    }
  );

  output = output.replace(LONG_HEX_PATTERN, REDACTED_SECRET);

  output = output.replace(LONG_BASE64_CANDIDATE_PATTERN, (candidate) => {
    return looksLikeBase64Secret(candidate) ? REDACTED_SECRET : candidate;
  });

  return output;
}

/**
 * Determine whether an object property name refers to a sensitive field.
 * Splits camelCase, snake_case, and kebab-case so keys like `accessToken` or `set-cookie` match.
 */
function isSensitiveKey(key: string): boolean {
  const collapsed = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (SENSITIVE_KEY_TOKENS.has(collapsed)) {
    return true;
  }

  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  return parts.some((part) => SENSITIVE_KEY_TOKENS.has(part));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function redactUnknown(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") {
    return redactSensitiveValue(value);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }

  if (Array.isArray(value)) {
    seen.add(value);
    const redactedArray = value.map((item) => redactUnknown(item, seen));
    seen.delete(value);
    return redactedArray;
  }

  if (isPlainObject(value)) {
    seen.add(value);
    const result: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        result[key] = REDACTED;
      } else {
        result[key] = redactUnknown(entryValue, seen);
      }
    }
    seen.delete(value);
    return result;
  }

  return value;
}

/**
 * Recursively redact sensitive keys and sensitive string values from structured objects/arrays.
 * Returns a fresh copy without mutating the caller's input.
 */
export function redactRecord<T>(value: T): T {
  const seen = new WeakSet<object>();
  return redactUnknown(value, seen) as T;
}

/** Keep ordinary routes useful while excluding bearer links from evidence and diagnostics. */
export function diagnosticPath(pathname: string): string {
  let sensitive = false;
  return pathname.split("/").map(part => {
    if (!part) return "";
    let value: string;
    try { value = decodeURIComponent(part); } catch { return REDACTED; }
    if (sensitive || /[/?#]/.test(value) || /[a-z0-9_-]{24,}/i.test(value)) return REDACTED;
    sensitive = /^(invite|invitation|invitations|access|reset|verify|magic-link|token|join|share)$/i.test(value);
    return redactSensitiveValue(value) === value ? part : REDACTED;
  }).join("/");
}
