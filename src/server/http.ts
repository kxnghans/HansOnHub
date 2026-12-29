import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { HansonError, isHansonError } from "../contracts/index.ts";
import {
  EMBEDDED_DASHBOARD_ASSETS,
  type EmbeddedDashboardAssetName,
} from "../dashboard/embedded-assets.ts";

export const ADMIN_COOKIE_NAME = "hansonhub_admin";
export const ADMIN_TOKEN_HEADER = "x-hansonhub-admin-token";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const LOOPBACK_HOST_HEADER_PATTERN = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;
const EXTRA_HOST_HEADER_PATTERN = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::(\d{1,5}))?$/i;
const DEFAULT_MAX_JSON_BODY_BYTES = 256 * 1024;

export const DASHBOARD_CSP =
  "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'";

const embeddedGzipCache = new Map<EmbeddedDashboardAssetName, Uint8Array<ArrayBuffer>>();
const embeddedRawCache = new Map<EmbeddedDashboardAssetName, Uint8Array<ArrayBuffer>>();
const diskGzipCache = new Map<string, { mtimeMs: number; size: number; gzip: Uint8Array<ArrayBuffer> }>();

function toOwnedUint8Array(buf: Buffer): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
}

function getEmbeddedGzipBytes(fileName: EmbeddedDashboardAssetName): Uint8Array<ArrayBuffer> {
  let cached = embeddedGzipCache.get(fileName);
  if (!cached) {
    cached = toOwnedUint8Array(Buffer.from(EMBEDDED_DASHBOARD_ASSETS[fileName].gzipBase64, "base64"));
    embeddedGzipCache.set(fileName, cached);
  }
  return cached;
}

function getEmbeddedRawBytes(fileName: EmbeddedDashboardAssetName): Uint8Array<ArrayBuffer> {
  let cached = embeddedRawCache.get(fileName);
  if (!cached) {
    cached = toOwnedUint8Array(zlib.gunzipSync(getEmbeddedGzipBytes(fileName)));
    embeddedRawCache.set(fileName, cached);
  }
  return cached;
}

function acceptsGzip(acceptEncoding: string | null): boolean {
  if (!acceptEncoding) {
    return false;
  }
  for (const part of acceptEncoding.split(",")) {
    const segments = part.trim().toLowerCase().split(";");
    const coding = segments[0]?.trim();
    if (coding !== "gzip") {
      continue;
    }
    let quality = 1;
    for (let i = 1; i < segments.length; i += 1) {
      const param = segments[i]?.trim();
      if (param?.startsWith("q=")) {
        const parsed = Number(param.slice(2).trim());
        if (Number.isFinite(parsed)) {
          quality = parsed;
        }
      }
    }
    return quality > 0;
  }
  return false;
}

const STATIC_DASHBOARD_FILES: Record<
  string,
  { fileName: EmbeddedDashboardAssetName; contentType: string }
> = {
  "/": {
    fileName: "index.html",
    contentType: "text/html; charset=utf-8",
  },
  "/index.html": {
    fileName: "index.html",
    contentType: "text/html; charset=utf-8",
  },
  "/styles.css": {
    fileName: "styles.css",
    contentType: "text/css; charset=utf-8",
  },
  "/app.js": {
    fileName: "app.js",
    contentType: "application/javascript; charset=utf-8",
  },
  "/artwork/logo.svg": {
    fileName: "logo.svg",
    contentType: "image/svg+xml; charset=utf-8",
  },
  "/favicon.ico": {
    fileName: "logo.svg",
    contentType: "image/svg+xml; charset=utf-8",
  },
};

/**
 * Enforce loopback-only binding so local browser control is never exposed on LAN/WAN interfaces.
 */
export function assertLoopbackHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(normalized)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Refusing to bind non-loopback host "${host}". Only 127.0.0.1, localhost, or ::1 are permitted.`
    );
  }
  return normalized;
}

/**
 * Validate HTTP Host header against loopback hostnames (plus optional explicit operator-allowed
 * reverse-proxy hostnames such as Tailscale Serve `*.ts.net`) to mitigate DNS rebinding attacks.
 */
export function isAllowedLoopbackHostHeader(
  hostHeader: string | null,
  extraAllowedHosts?: ReadonlySet<string>
): boolean {
  if (!hostHeader) {
    return false;
  }

  const trimmed = hostHeader.trim();
  const match = LOOPBACK_HOST_HEADER_PATTERN.exec(trimmed);
  if (match) {
    const portText = match[1];
    if (portText !== undefined) {
      const port = Number(portText);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return false;
      }
    }
    return true;
  }

  if (!extraAllowedHosts || extraAllowedHosts.size === 0) {
    return false;
  }

  const extraMatch = EXTRA_HOST_HEADER_PATTERN.exec(trimmed);
  if (!extraMatch) {
    return false;
  }
  const hostname = (extraMatch[1] ?? "").toLowerCase();
  const portText = extraMatch[2];
  if (portText !== undefined) {
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return false;
    }
  }
  return extraAllowedHosts.has(hostname);
}

/**
 * Validate an Origin header against the exact bound loopback origin (scheme + host + port)
 * to block cross-port loopback CSRF attacks against host-scoped SameSite=Strict cookies.
 */
export function isAllowedExactOriginHeader(
  originHeader: string | null,
  expectedOrigin: string,
  requirePresent: boolean
): boolean {
  if (!originHeader) {
    return !requirePresent;
  }

  try {
    const parsed = new URL(originHeader.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    return parsed.origin.toLowerCase() === expectedOrigin.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Validate an admin mutation's Origin header for both local loopback (`http://<loopback>:<port>`)
 * and explicitly allowlisted remote reverse-proxy hostnames (e.g. Tailscale Serve / tunnel `https://<allowedHost>[:port]`).
 * Loopback hosts remain strictly HTTP exact-host-and-port; remote allowlisted hosts require HTTPS exact-host-and-port.
 */
export function isAllowedAdminOriginHeader(
  originHeader: string | null,
  hostHeader: string | null,
  fallbackLoopbackOrigin: string,
  extraAllowedHosts: ReadonlySet<string> | undefined,
  requirePresent: boolean
): boolean {
  if (!originHeader) {
    return !requirePresent;
  }

  const trimmedHost = hostHeader?.trim() ?? "";
  if (!trimmedHost) {
    return isAllowedExactOriginHeader(originHeader, fallbackLoopbackOrigin, requirePresent);
  }

  if (LOOPBACK_HOST_HEADER_PATTERN.test(trimmedHost)) {
    return isAllowedExactOriginHeader(originHeader, `http://${trimmedHost}`, requirePresent);
  }

  if (extraAllowedHosts && extraAllowedHosts.size > 0 && isAllowedLoopbackHostHeader(trimmedHost, extraAllowedHosts)) {
    try {
      const expected = new URL(`https://${trimmedHost}`).origin;
      const parsed = new URL(originHeader.trim());
      if (parsed.protocol !== "https:") {
        return false;
      }
      return parsed.origin.toLowerCase() === expected.toLowerCase();
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Reject cross-site or same-site (cross-port) browser fetch metadata headers on admin mutations.
 */
export function isAllowedSecFetchSiteHeader(secFetchSite: string | null): boolean {
  if (!secFetchSite) {
    return true;
  }
  const normalized = secFetchSite.trim().toLowerCase();
  return normalized === "same-origin" || normalized === "none";
}

/**
 * Constant-time token comparison over fixed-length SHA-256 digests to avoid length/timing leaks.
 */
export function constantTimeTokenEquals(candidate: string, expected: string): boolean {
  if (!candidate || !expected) {
    return false;
  }

  const digestA = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Extract a named cookie value from the Cookie header without regex backtracking.
 */
export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    if (key === name) {
      const rawValue = part.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

/**
 * Extract a Bearer token from an Authorization header.
 */
export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const trimmed = authorizationHeader.trim();
  const spaceIndex = trimmed.indexOf(" ");
  if (spaceIndex <= 0) {
    return null;
  }

  const scheme = trimmed.slice(0, spaceIndex).toLowerCase();
  if (scheme !== "bearer") {
    return null;
  }

  const token = trimmed.slice(spaceIndex + 1).trim();
  return token.length > 0 ? token : null;
}

/**
 * Build a Set-Cookie header string for the HttpOnly loopback dashboard session cookie.
 * The value is the daemon's in-memory session secret, never the persistent admin token.
 */
export function buildAdminSessionCookie(token: string): string {
  return `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`;
}

export function buildClearedAdminSessionCookie(): string {
  return `${ADMIN_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

/**
 * Apply baseline security headers shared across API and dashboard responses.
 */
export function baseSecurityHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers(extra);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  return headers;
}

export function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = baseSecurityHeaders(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(payload), { status, headers });
}

/**
 * Serialize domain errors safely while masking unexpected internal exceptions.
 */
export function errorResponse(err: unknown): Response {
  if (isHansonError(err)) {
    const body: {
      error: {
        code: string;
        message: string;
        details?: typeof err.details;
      };
    } = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    return jsonResponse(body, err.httpStatus);
  }

  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    },
    500
  );
}

/**
 * Read and parse a bounded JSON request body. Allows empty body when optional is true.
 */
export async function readJsonBody(
  request: Request,
  options?: { allowEmpty?: boolean; maxBytes?: number }
): Promise<unknown> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new HansonError("VALIDATION_ERROR", "Request payload exceeds maximum allowed size");
    }
  }

  const rawText = await request.text();
  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    throw new HansonError("VALIDATION_ERROR", "Request payload exceeds maximum allowed size");
  }

  if (rawText.trim().length === 0) {
    if (options?.allowEmpty) {
      return {};
    }
    throw new HansonError("VALIDATION_ERROR", "Expected JSON request body");
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Malformed JSON request body");
  }
}

/**
 * Resolve the static dashboard directory relative to this module.
 */
export function getDashboardDir(): string {
  return path.resolve(import.meta.dir, "../dashboard");
}

/**
 * Serve allowlisted static dashboard assets with strict CSP and anti-framing headers.
 * Reads from disk when available during source execution, and falls back to pre-gzipped
 * embedded assets so standalone compiled binaries serve the dashboard without external files.
 */
export function serveDashboardStatic(
  pathname: string,
  dashboardDir = getDashboardDir(),
  acceptEncoding: string | null = null
): Response | null {
  const entry = STATIC_DASHBOARD_FILES[pathname];
  if (!entry) {
    return null;
  }

  const fullPath = path.join(dashboardDir, entry.fileName);
  const headers = baseSecurityHeaders({
    "Content-Type": entry.contentType,
    "Content-Security-Policy": DASHBOARD_CSP,
    "Cache-Control": "no-store",
  });

  if (fs.existsSync(fullPath)) {
    if (acceptsGzip(acceptEncoding)) {
      const stat = fs.statSync(fullPath);
      if (stat.size >= 1024) {
        let cached = diskGzipCache.get(fullPath);
        if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
          cached = {
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            gzip: toOwnedUint8Array(zlib.gzipSync(fs.readFileSync(fullPath), { level: 6 })),
          };
          diskGzipCache.set(fullPath, cached);
        }
        headers.set("Vary", "Accept-Encoding");
        headers.set("Content-Encoding", "gzip");
        return new Response(cached.gzip, { status: 200, headers });
      }
    }
    return new Response(fs.readFileSync(fullPath, "utf8"), { status: 200, headers });
  }

  headers.set("Vary", "Accept-Encoding");
  if (acceptsGzip(acceptEncoding)) {
    headers.set("Content-Encoding", "gzip");
    return new Response(getEmbeddedGzipBytes(entry.fileName), { status: 200, headers });
  }

  return new Response(getEmbeddedRawBytes(entry.fileName), { status: 200, headers });
}
