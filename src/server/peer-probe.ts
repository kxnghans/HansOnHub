import { liveVaultStates } from "@hansonhub/contracts/provider-issues";
import { classifyDirectPeerUrl, resolveDirectPeerRoute } from "../cloud/peer-direct";
import type {
  DetectedVaultSummary,
  LocalPeerNodeConfig,
  LocalPeerNodeStatus,
} from "../contracts/types";
import {
  listLocalPeerNodes,
  peerAdminTokenKey,
  resolveKeychainBackend,
  updateLocalPeerNodeSnapshot,
  type KeychainBackend,
} from "../core/config-store";
import { ADMIN_TOKEN_HEADER } from "./http";

const PEER_PROBE_TIMEOUT_MS = 2_500;
const PEER_CACHE_TTL_MS = 5_000;
const SNAPSHOT_PERSIST_MIN_INTERVAL_MS = 30_000;
export const PEER_PROBE_HEADER = "x-hansonhub-peer-probe";

export type PeerTransportRoute = "direct_lan" | "direct_tailscale" | "relay";

export interface ProbedPeerNodeStatus extends LocalPeerNodeStatus {
  transportRoute?: PeerTransportRoute;
}

export function classifyPeerTransportRoute(url: string): PeerTransportRoute {
  const kind = classifyDirectPeerUrl(url);
  if (kind === "lan") return "direct_lan";
  if (kind === "tailscale") return "direct_tailscale";
  return "relay";
}

export async function resolvePeerPreferredRoute(
  config: Parameters<typeof resolveDirectPeerRoute>[0],
  options?: Parameters<typeof resolveDirectPeerRoute>[1],
): Promise<{
  transportRoute: PeerTransportRoute;
  url: string;
  latencyMs: number | null;
  cached: boolean;
  fallbackReason?: string;
}> {
  const resolved = await resolveDirectPeerRoute(config, options);
  const transportRoute: PeerTransportRoute =
    resolved.kind === "lan"
      ? "direct_lan"
      : resolved.kind === "tailscale"
        ? "direct_tailscale"
        : "relay";
  return {
    transportRoute,
    url: resolved.url,
    latencyMs: resolved.latencyMs,
    cached: resolved.cached,
    ...(resolved.fallbackReason ? { fallbackReason: resolved.fallbackReason } : {}),
  };
}

interface CachedPeerProbe {
  probedAt: number;
  peers: ProbedPeerNodeStatus[];
}

const probeCache = new Map<string, CachedPeerProbe>();
const inFlightProbes = new Map<string, Promise<ProbedPeerNodeStatus[]>>();
const cacheGeneration = new Map<string, number>();
const lastPersistedByPeer = new Map<string, number>();

export function invalidatePeerProbeCache(homeDir: string): void {
  probeCache.delete(homeDir);
  inFlightProbes.delete(homeDir);
  cacheGeneration.set(homeDir, (cacheGeneration.get(homeDir) ?? 0) + 1);
}

function toOfflinePeerStatus(peer: LocalPeerNodeConfig, hasAdminToken: boolean): ProbedPeerNodeStatus {
  return {
    id: peer.id,
    name: peer.name,
    url: peer.url,
    transport: peer.transport,
    transportRoute: classifyPeerTransportRoute(peer.url),
    status: "offline",
    platform: peer.lastPlatform ?? "unknown",
    version: peer.lastVersion ?? "",
    lastSeenAt: peer.lastSeenAt ?? null,
    hasAdminToken,
    ...(peer.lastProfilesCount !== undefined ? { profilesCount: peer.lastProfilesCount } : {}),
    ...(peer.lastClientsCount !== undefined ? { clientsCount: peer.lastClientsCount } : {}),
  };
}

async function probeSinglePeer(
  homeDir: string,
  peer: LocalPeerNodeConfig,
  adminToken: string | null,
  fetchImpl: typeof fetch,
  expectedGen: number,
): Promise<ProbedPeerNodeStatus> {
  const hasAdminToken = Boolean(adminToken);
  const transportRoute = classifyPeerTransportRoute(peer.url);
  const nowIso = new Date().toISOString();

  // When an admin token is stored locally in the OS Keychain, query /api/status server-side
  // so the local Guest Console receives real platform, version, pause state, counts, and live vaults
  // without ever exposing the token to the browser.
  if (adminToken) {
    try {
      const statusRes = await fetchImpl(`${peer.url}/api/status?includePeers=0`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          [ADMIN_TOKEN_HEADER]: adminToken,
          [PEER_PROBE_HEADER]: "1",
        },
        redirect: "error",
        signal: AbortSignal.timeout(PEER_PROBE_TIMEOUT_MS),
      });
      if (statusRes.ok) {
        const body = (await statusRes.json().catch(() => null)) as {
          ok?: boolean;
          version?: string;
          platform?: string;
          paused?: boolean;
          profilesCount?: number;
          clientsCount?: number;
          detectedVaults?: DetectedVaultSummary[];
        } | null;
        if (body && body.ok !== false) {
          const version = typeof body.version === "string" ? body.version : (peer.lastVersion ?? "");
          const platform = typeof body.platform === "string" ? body.platform : (peer.lastPlatform ?? "unknown");
          const profilesCount = typeof body.profilesCount === "number" ? body.profilesCount : peer.lastProfilesCount;
          const clientsCount = typeof body.clientsCount === "number" ? body.clientsCount : peer.lastClientsCount;
          const vaultStates = Array.isArray(body.detectedVaults)
            ? liveVaultStates(body.detectedVaults)
            : undefined;
          const persistKey = `${homeDir}::${peer.id}::${peer.url}`;
          const lastWrite = lastPersistedByPeer.get(persistKey) ?? 0;
          if (
            (cacheGeneration.get(homeDir) ?? 0) === expectedGen &&
            (Date.now() - lastWrite >= SNAPSHOT_PERSIST_MIN_INTERVAL_MS || !peer.lastSeenAt)
          ) {
            lastPersistedByPeer.set(persistKey, Date.now());
            try {
              updateLocalPeerNodeSnapshot(
                homeDir,
                peer.id,
                {
                  lastSeenAt: nowIso,
                  ...(platform ? { lastPlatform: platform } : {}),
                  ...(version ? { lastVersion: version } : {}),
                  ...(profilesCount !== undefined ? { lastProfilesCount: profilesCount } : {}),
                  ...(clientsCount !== undefined ? { lastClientsCount: clientsCount } : {}),
                  ...(vaultStates ? { lastVaultStates: vaultStates } : {}),
                },
                peer.url,
              );
            } catch {
              // Keep live status non-fatal if config snapshot write fails.
            }
          }
          return {
            id: peer.id,
            name: peer.name,
            url: peer.url,
            transport: peer.transport,
            transportRoute,
            status: body.paused === true ? "paused" : "online",
            platform,
            version,
            lastSeenAt: nowIso,
            hasAdminToken: true,
            ...(profilesCount !== undefined ? { profilesCount } : {}),
            ...(clientsCount !== undefined ? { clientsCount } : {}),
            ...(vaultStates ? { vaultStates } : {}),
          };
        }
      }
    } catch {
      // Fall through to unauthenticated /api/health probe before reporting offline.
    }
  }

  // Unauthenticated reachability probe via /api/health (zero sensitive data exposed).
  try {
    const healthRes = await fetchImpl(`${peer.url}/api/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(PEER_PROBE_TIMEOUT_MS),
    });
    if (healthRes.ok) {
      const body = (await healthRes.json().catch(() => null)) as {
        ok?: boolean;
        version?: string;
      } | null;
      if (body && body.ok === true) {
        const version = typeof body.version === "string" ? body.version : (peer.lastVersion ?? "");
        const persistKey = `${homeDir}::${peer.id}::${peer.url}`;
        const lastWrite = lastPersistedByPeer.get(persistKey) ?? 0;
        if (
          (cacheGeneration.get(homeDir) ?? 0) === expectedGen &&
          (Date.now() - lastWrite >= SNAPSHOT_PERSIST_MIN_INTERVAL_MS || !peer.lastSeenAt)
        ) {
          lastPersistedByPeer.set(persistKey, Date.now());
          try {
            updateLocalPeerNodeSnapshot(
              homeDir,
              peer.id,
              {
                lastSeenAt: nowIso,
                ...(version ? { lastVersion: version } : {}),
              },
              peer.url,
            );
          } catch {
            // Non-fatal.
          }
        }
        return {
          id: peer.id,
          name: peer.name,
          url: peer.url,
          transport: peer.transport,
          transportRoute,
          status: "online",
          platform: peer.lastPlatform ?? "unknown",
          version,
          lastSeenAt: nowIso,
          hasAdminToken,
          ...(peer.lastProfilesCount !== undefined ? { profilesCount: peer.lastProfilesCount } : {}),
          ...(peer.lastClientsCount !== undefined ? { clientsCount: peer.lastClientsCount } : {}),
        };
      }
    }
  } catch {
    // Peer unreachable or timed out; preserve last-known metadata offline.
  }

  return toOfflinePeerStatus(peer, hasAdminToken);
}

/**
 * Probe all persisted off-the-grid peer devices for this local daemon with bounded timeouts
 * and a 5-second cache. Returns `[]` immediately (zero I/O or keychain reads) when no peers exist.
 */
export async function probeLocalPeerNodes(
  homeDir: string,
  options?: {
    force?: boolean;
    fetchImpl?: typeof fetch;
    keychain?: KeychainBackend;
  },
): Promise<ProbedPeerNodeStatus[]> {
  const peers = listLocalPeerNodes(homeDir);
  if (peers.length === 0) {
    probeCache.delete(homeDir);
    return [];
  }

  const now = Date.now();
  const cached = probeCache.get(homeDir);
  if (!options?.force && cached && now - cached.probedAt < PEER_CACHE_TTL_MS) {
    return cached.peers;
  }

  // Coalesce concurrent probes for the same homeDir so overlapping status/snapshot polls
  // never fan out duplicate HTTP requests or Keychain reads.
  const canCoalesce = !options?.force && !options?.fetchImpl && !options?.keychain;
  if (canCoalesce) {
    const pending = inFlightProbes.get(homeDir);
    if (pending) {
      return pending;
    }
  }

  const gen = cacheGeneration.get(homeDir) ?? 0;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const keychain = options?.keychain ?? resolveKeychainBackend(homeDir);
  const runProbe = Promise.all(
    peers.map((peer) => {
      let token: string | null = null;
      try {
        token = keychain.getSecret(peerAdminTokenKey(peer.id, peer.url));
      } catch {
        token = null;
      }
      return probeSinglePeer(homeDir, peer, token, fetchImpl, gen);
    }),
  ).then((results) => {
    if ((cacheGeneration.get(homeDir) ?? 0) === gen) {
      probeCache.set(homeDir, { probedAt: Date.now(), peers: results });
    }
    return results;
  }).finally(() => {
    if (canCoalesce && inFlightProbes.get(homeDir) === runProbe) {
      inFlightProbes.delete(homeDir);
    }
  });

  if (canCoalesce) {
    inFlightProbes.set(homeDir, runProbe);
  }
  return runProbe;
}
