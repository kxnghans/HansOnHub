import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
} from "@hansonhub/contracts/protocol-version";
import { RELAY_PROTOCOL_CAPABILITIES_HEADER } from "../node-relay-do";
import {
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  RELAY_SECRET_HEADER,
} from "../protocol";

export const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;

const TAKEOVER_CORS_ALLOWED_ORIGINS = new Set([
  "https://hansonhub.dev",
  "https://app.hansonhub.dev",
  "https://beta.hansonhub.dev",
  "https://qa.hansonhub.dev",
]);
const BETA_RELAY_HOSTS = new Set(["beta-relay.hansonhub.dev", "qa-relay.hansonhub.dev"]);
const BETA_WORKER_PREVIEW_HOST_RE =
  /^[a-z0-9][a-z0-9-]{0,62}-hansonhub-cloud-beta\.hansoncreation\.workers\.dev$/i;
const BETA_TAILSCALE_DEV_HOST_RE = /^[a-z0-9][a-z0-9.-]{0,126}\.ts\.net$/i;

export function resolveTakeoverCorsOrigin(request: Request): string | null {
  const rawOrigin = request.headers.get("origin")?.trim();
  if (!rawOrigin) return null;
  if (TAKEOVER_CORS_ALLOWED_ORIGINS.has(rawOrigin)) return rawOrigin;
  try {
    const parsed = new URL(rawOrigin);
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return parsed.origin;
    }
    if (
      parsed.protocol === "https:" &&
      (BETA_WORKER_PREVIEW_HOST_RE.test(parsed.hostname) ||
        BETA_TAILSCALE_DEV_HOST_RE.test(parsed.hostname))
    ) {
      const reqHost = new URL(request.url).hostname.toLowerCase();
      if (BETA_RELAY_HOSTS.has(reqHost)) {
        return parsed.origin;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function withTakeoverCors(request: Request, response: Response): Response {
  const allowedOrigin = resolveTakeoverCorsOrigin(request);
  if (!allowedOrigin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", allowedOrigin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-HansonHub-Relay-Secret");
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Strip every internal relay/OAuth trust header from untrusted external ingress requests. */
export function stripInternalRelayHeaders(headers: Headers): void {
  headers.delete(RELAY_SECRET_HEADER);
  headers.delete(RELAY_INTERNAL_TIER_HEADER);
  headers.delete("x-hansonhub-internal-vault-setup");
  headers.delete(RELAY_CATALOG_CAPABILITY_HEADER);
  headers.delete(RELAY_OAUTH_CLIENT_ID_HEADER);
  headers.delete(RELAY_OAUTH_CLIENT_NAME_HEADER);
}

/** Parse comma-separated peer capabilities from connect requests without failing legacy daemons. */
export function parsePeerCapabilities(request: Request): string[] {
  const caps = new Set<string>(["relay_framing"]);
  const raw = request.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER);
  if (raw) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && trimmed.length <= 64) {
        caps.add(trimmed);
      }
    }
  }
  if (request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1") {
    caps.add("catalog_listen");
  }
  return [...caps];
}

/** Parse `x-hansonhub-protocol-version`, defaulting missing values to `MIN_COMPATIBLE_PROTOCOL_VERSION`. */
export function parsePeerProtocolVersion(request: Request): number {
  const raw = request.headers.get(PROTOCOL_VERSION_HEADER)?.trim() ?? "";
  if (raw.length === 0) {
    return MIN_COMPATIBLE_PROTOCOL_VERSION;
  }
  if (!/^\d+$/.test(raw)) {
    return 0;
  }
  return Number(raw);
}

/** Attach negotiated protocol headers to non-101 connect responses (Workers 101 sets them in DO). */
export function withProtocolHeaders(
  response: Response,
  protocolVersion: number,
  sharedCapabilities: readonly string[]
): Response {
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set(PROTOCOL_VERSION_HEADER, String(protocolVersion));
  if (sharedCapabilities.length > 0) {
    headers.set(RELAY_PROTOCOL_CAPABILITIES_HEADER, sharedCapabilities.join(","));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
