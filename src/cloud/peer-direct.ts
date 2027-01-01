import { isIP } from "node:net";

/**
 * Direct LAN / Tailscale peer reachability preference with bounded-latency probe,
 * TTL caching, and transparent fallback to the hosted Relay.
 */

export type PeerRouteKind = "lan" | "tailscale" | "relay";

export interface PeerRouteCandidate {
  kind: "lan" | "tailscale";
  url: string;
}

export interface PeerDirectConfig {
  lanUrl?: string | null;
  tailscaleUrl?: string | null;
  relayUrl: string;
  probePath?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export interface ResolvedPeerRoute {
  kind: PeerRouteKind;
  url: string;
  latencyMs: number | null;
  cached: boolean;
  fallbackReason?: string;
}

export interface DirectPeerProbeResult {
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
}

export type DirectPeerFetch = (input: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_PROBE_TIMEOUT_MS = 250;
const DEFAULT_CACHE_TTL_MS = 30_000;
const DEFAULT_PROBE_PATH = "/api/health";

function isPrivateLanIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  // RFC 6598 CGNAT range used by Tailscale (100.64.0.0/10).
  return a === 100 && b >= 64 && b <= 127;
}

function isTailscaleIpv6(ip: string): boolean {
  return ip.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

/**
 * Classify a candidate peer URL strictly as `"lan"`, `"tailscale"`, or `null`.
 * Rejects embedded credentials and non-HTTP(S) schemes.
 */
export function classifyDirectPeerUrl(rawUrl: string): "lan" | "tailscale" | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return null;

  if (host.endsWith(".ts.net")) return "tailscale";
  if (host.endsWith(".local")) return "lan";

  const ipVersion = isIP(host);
  if (ipVersion === 4) {
    if (isTailscaleIpv4(host)) return "tailscale";
    if (isPrivateLanIpv4(host)) return "lan";
  } else if (ipVersion === 6) {
    if (isTailscaleIpv6(host)) return "tailscale";
  }
  return null;
}

function normalizeBaseOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Bounded-latency reachability probe for a direct LAN or Tailscale peer URL. */
export async function probeDirectPeerReachability(
  peerUrl: string,
  options?: {
    probePath?: string;
    timeoutMs?: number;
    fetchImpl?: DirectPeerFetch;
  },
): Promise<DirectPeerProbeResult> {
  const origin = normalizeBaseOrigin(peerUrl);
  if (!origin || !classifyDirectPeerUrl(origin)) {
    return { reachable: false, latencyMs: null, error: "INVALID_DIRECT_PEER_URL" };
  }

  const probePath = options?.probePath ?? DEFAULT_PROBE_PATH;
  const timeoutMs = Math.max(25, Math.min(5_000, options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS));
  const fetchFn = options?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  const startedAt = Date.now();
  try {
    const url = `${origin}${probePath.startsWith("/") ? probePath : `/${probePath}`}`;
    const response = await fetchFn(url, {
      method: "GET",
      signal: controller.signal,
      redirect: "manual",
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (response.status >= 200 && response.status < 400) {
      return { reachable: true, latencyMs };
    }
    return { reachable: false, latencyMs, error: `HTTP_${response.status}` };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      reachable: false,
      latencyMs: null,
      error: isAbort ? "TIMEOUT" : "UNREACHABLE",
    };
  } finally {
    clearTimeout(timer);
  }
}

interface CacheEntry {
  route: Omit<ResolvedPeerRoute, "cached">;
  expiresAt: number;
}

const MAX_ROUTE_CACHE_ENTRIES = 128;
const routeCache = new Map<string, CacheEntry>();

function setRouteCache(key: string, entry: CacheEntry, nowMs: number): void {
  for (const [k, v] of routeCache) {
    if (v.expiresAt <= nowMs) routeCache.delete(k);
  }
  routeCache.delete(key);
  while (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
    const oldest = routeCache.keys().next().value;
    if (!oldest) break;
    routeCache.delete(oldest);
  }
  routeCache.set(key, entry);
}

export function clearDirectPeerRouteCache(key?: string): void {
  if (key) {
    routeCache.delete(key);
  } else {
    routeCache.clear();
  }
}

function cacheKeyFor(config: PeerDirectConfig): string {
  return JSON.stringify([config.lanUrl ?? "", config.tailscaleUrl ?? "", config.relayUrl]);
}

/**
 * Resolve the preferred route to a paired node:
 *   1. Direct LAN (`192.168.*`, `10.*`, `172.16-31.*`, `*.local`) when reachable within budget.
 *   2. Direct Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::`, `*.ts.net`) when reachable within budget.
 *   3. Hosted Relay fallback when neither direct peer is configured or reachable.
 */
export async function resolveDirectPeerRoute(
  config: PeerDirectConfig,
  options?: {
    fetchImpl?: DirectPeerFetch;
    nowMs?: number;
    bypassCache?: boolean;
  },
): Promise<ResolvedPeerRoute> {
  const now = options?.nowMs ?? Date.now();
  const key = cacheKeyFor(config);
  const ttlMs = Math.max(0, config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);

  if (!options?.bypassCache && ttlMs > 0) {
    const cached = routeCache.get(key);
    if (cached && cached.expiresAt > now) {
      return { ...cached.route, cached: true };
    }
  }

  const candidates: PeerRouteCandidate[] = [];
  if (config.lanUrl && classifyDirectPeerUrl(config.lanUrl) === "lan") {
    const origin = normalizeBaseOrigin(config.lanUrl);
    if (origin) candidates.push({ kind: "lan", url: origin });
  }
  if (config.tailscaleUrl && classifyDirectPeerUrl(config.tailscaleUrl) === "tailscale") {
    const origin = normalizeBaseOrigin(config.tailscaleUrl);
    if (origin) candidates.push({ kind: "tailscale", url: origin });
  }

  let lastError: string | undefined;
  for (const candidate of candidates) {
    const probe = await probeDirectPeerReachability(candidate.url, {
      probePath: config.probePath,
      timeoutMs: config.timeoutMs,
      fetchImpl: options?.fetchImpl,
    });
    if (probe.reachable) {
      const resolved: Omit<ResolvedPeerRoute, "cached"> = {
        kind: candidate.kind,
        url: candidate.url,
        latencyMs: probe.latencyMs,
      };
      if (ttlMs > 0) {
        setRouteCache(key, { route: resolved, expiresAt: now + ttlMs }, now);
      }
      return { ...resolved, cached: false };
    }
    lastError = probe.error ?? "UNREACHABLE";
  }

  const relayOrigin = normalizeBaseOrigin(config.relayUrl) ?? config.relayUrl.trim();
  const fallback: Omit<ResolvedPeerRoute, "cached"> = {
    kind: "relay",
    url: relayOrigin,
    latencyMs: null,
    fallbackReason: candidates.length === 0 ? "NO_DIRECT_PEER" : (lastError ?? "DIRECT_PEER_UNREACHABLE"),
  };
  if (ttlMs > 0) {
    setRouteCache(key, { route: fallback, expiresAt: now + ttlMs }, now);
  }
  return { ...fallback, cached: false };
}
