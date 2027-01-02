import type { CloudEnvKey, PortalSnapshot, PortalSubscriptionInfo } from "../../types";
import {
  fetchAuthProviders,
  mergeUniqueById,
  StaleSessionError,
  type CloudEndpointConfig,
  type StoredSession,
} from "./session";
import {
  fetchBundledPortalSnapshot,
  fetchFallbackSnapshotTables,
  fetchNodeLiveChallenges,
  fetchSlowSnapshotData,
  type HistoryCacheEntry,
  type SlowCacheEntry,
  type SnapshotFetchHost,
  type SnapshotRpcCacheEntry,
} from "./snapshot-fetch";
import { projectCloudSnapshot, projectPortalNodes } from "./snapshot-project";

export interface SnapshotLoaderHost extends SnapshotFetchHost {
  env: CloudEnvKey;
  gen: number;
  version: string;
  cfg: CloudEndpointConfig;
  billingUnavailableUntil: number;
  setBillingUnavailableUntil: (until: number) => void;
  nodeVersions: Map<string, string>;
  getSession: () => StoredSession | null;
  isCurrentGen: () => boolean;
  signedOutSnapshot: (
    env: CloudEnvKey,
    providers: { googleEnabled: boolean; githubEnabled: boolean }
  ) => PortalSnapshot;
  refreshSessionOnce: (refreshToken: string) => Promise<StoredSession | null>;
  countAllAudit: () => Promise<number | null>;
  setSlowCache: (entry: SlowCacheEntry) => void;
  setHistoryCache: (entry: HistoryCacheEntry) => void;
  setSnapshotRpcCache: (entry: SnapshotRpcCacheEntry) => void;
  setAccountTelemetryEnabled: (enabled: boolean | null) => void;
  setLastKnownInventory: (
    nodeIds: string[],
    profiles: Array<{ nodeId: string; profileId: string }>
  ) => void;
}

export async function loadCloudSnapshot(
  host: SnapshotLoaderHost,
  options?: { force?: boolean }
): Promise<PortalSnapshot> {
  const { env, gen } = host;
  const nowMs = Date.now();
  const reuseSlow =
    options?.force !== true &&
    host.slowCache !== null &&
    host.slowCache.gen === gen &&
    nowMs - host.slowCache.fetchedAt < 60_000;
  const reuseHistory =
    options?.force !== true &&
    host.historyCache !== null &&
    host.historyCache.gen === gen &&
    nowMs - host.historyCache.fetchedAt < 30_000;

  const providers = reuseSlow ? host.slowCache!.providers : await fetchAuthProviders(host.cfg);
  if (!host.isCurrentGen()) throw new StaleSessionError();
  if (!host.getSession()?.access_token) return host.signedOutSnapshot(env, providers);

  // Run retention sweep on forced loads or every 60s instead of every background poll (HH-49).
  if (!reuseSlow) {
    await host
      .supa("/rest/v1/rpc/sweep_expired_requests", {
        method: "POST",
        body: JSON.stringify({ p_retention_days: 14 }),
      })
      .catch(() => undefined);
  }
  if (!host.isCurrentGen()) throw new StaleSessionError();
  if (!host.getSession()?.access_token) return host.signedOutSnapshot(env, providers);

  const failedNotificationSources: string[] = [];
  const recordNotificationFailure = (label: string) => {
    if (!failedNotificationSources.includes(label)) failedNotificationSources.push(label);
  };

  const includeHistory = !reuseHistory;
  const canReuseRpcRows =
    options?.force !== true &&
    host.snapshotRpcCache !== null &&
    host.snapshotRpcCache.gen === gen &&
    (!includeHistory || (host.historyCache !== null && host.historyCache.gen === gen));
  const sinceHash = canReuseRpcRows
    ? includeHistory
      ? (host.snapshotRpcCache!.fullHash ?? null)
      : (host.snapshotRpcCache!.coreHash ?? null)
    : null;

  const { bundledRpc, bundledRpcUnchanged } = await fetchBundledPortalSnapshot(
    host,
    gen,
    includeHistory,
    canReuseRpcRows,
    sinceHash
  );
  if (!host.isCurrentGen()) throw new StaleSessionError();
  if (!host.getSession()?.access_token) return host.signedOutSnapshot(env, providers);

  const { authUser, waitlistRaw, analyticsRaw } = await fetchSlowSnapshotData(host, reuseSlow);

  let accounts: Array<Record<string, unknown>>;
  let nodes: Array<Record<string, unknown>>;
  let profiles: Array<Record<string, unknown>>;
  let profileDomains: Array<Record<string, unknown>>;
  let clients: Array<Record<string, unknown>>;
  let policies: Array<Record<string, unknown>>;
  let pendingApprovalsRaw: Array<Record<string, unknown>>;
  let reviewedApprovalsRaw: Array<Record<string, unknown>>;
  let pendingProposalsRaw: Array<Record<string, unknown>>;
  let reviewedProposalsRaw: Array<Record<string, unknown>>;
  let pendingSettingProposalsRaw: Array<Record<string, unknown>>;
  let reviewedSettingProposalsRaw: Array<Record<string, unknown>>;
  let blocked: Array<Record<string, unknown>>;
  let audit: Array<Record<string, unknown>>;
  let ownedPairingsRaw: Array<Record<string, unknown>>;
  let inventoryUnavailable = false;

  if (bundledRpc) {
    accounts = bundledRpc.accounts ?? [];
    nodes = bundledRpc.nodes ?? [];
    profiles = bundledRpc.profiles ?? [];
    clients = bundledRpc.clients ?? [];
    policies = bundledRpc.policies ?? [];
    pendingApprovalsRaw = bundledRpc.pending_approvals ?? [];
    pendingProposalsRaw = bundledRpc.pending_proposals ?? [];
    pendingSettingProposalsRaw = bundledRpc.pending_setting_proposals ?? [];
    ownedPairingsRaw = bundledRpc.owned_device_pairings ?? [];
    profileDomains = includeHistory
      ? (bundledRpc.profile_domains ?? [])
      : host.historyCache!.profileDomainsRaw;
    reviewedApprovalsRaw = includeHistory
      ? (bundledRpc.reviewed_approvals ?? [])
      : host.historyCache!.reviewedApprovalsRaw;
    reviewedProposalsRaw = includeHistory
      ? (bundledRpc.reviewed_proposals ?? [])
      : host.historyCache!.reviewedProposalsRaw;
    reviewedSettingProposalsRaw = includeHistory
      ? (bundledRpc.reviewed_setting_proposals ?? [])
      : host.historyCache!.reviewedSettingProposalsRaw;
    blocked = includeHistory
      ? (bundledRpc.blocked_origins ?? [])
      : host.historyCache!.blockedOriginsRaw;
    audit = includeHistory ? (bundledRpc.audit ?? []) : host.historyCache!.auditRaw;
  } else {
    ({
      accounts,
      nodes,
      profiles,
      profileDomains,
      clients,
      policies,
      pendingApprovalsRaw,
      reviewedApprovalsRaw,
      pendingProposalsRaw,
      reviewedProposalsRaw,
      pendingSettingProposalsRaw,
      reviewedSettingProposalsRaw,
      blocked,
      audit,
      ownedPairingsRaw,
      inventoryUnavailable,
    } = await fetchFallbackSnapshotTables(
      host,
      reuseHistory,
      encodeURIComponent(new Date().toISOString()),
      recordNotificationFailure
    ));
  }

  if (!host.isCurrentGen()) throw new StaleSessionError();
  const activeSession = host.getSession();
  if (!activeSession?.access_token) return host.signedOutSnapshot(env, providers);
  if (
    inventoryUnavailable ||
    ![accounts, nodes, profiles, clients, policies].every(Array.isArray)
  ) {
    throw new Error("Could not refresh devices, profiles or clients.");
  }

  // Read the freshest JWT AFTER parallel this.supa() calls so a rotated token is always used.
  const freshToken = activeSession.access_token;
  const subRaw = reuseSlow
    ? host.slowCache!.subRaw
    : Date.now() < host.billingUnavailableUntil
      ? null
      : await fetch("/api/billing/subscription", {
          signal: AbortSignal.timeout(8_000),
          headers: { Authorization: `Bearer ${freshToken}` },
        })
          .then((r) => {
            if (r.ok) {
              host.setBillingUnavailableUntil(0);
              return r.json() as Promise<PortalSubscriptionInfo>;
            }
            if (r.status === 503 || r.status === 404) {
              host.setBillingUnavailableUntil(Date.now() + 5 * 60_000);
            }
            return null;
          })
          .catch(() => {
            host.setBillingUnavailableUntil(Date.now() + 60_000);
            return null;
          });

  if (!reuseSlow && host.isCurrentGen()) {
    host.setSlowCache({
      gen,
      fetchedAt: Date.now(),
      providers,
      waitlistRaw,
      analyticsRaw,
      subRaw,
      authUser,
    });
  }

  let auditTotal: number | null | undefined = reuseHistory
    ? host.historyCache?.auditTotal
    : undefined;
  if (!reuseHistory && audit.length >= 100 && host.isCurrentGen()) {
    auditTotal = await host.countAllAudit().catch(() => null);
  }
  if (!reuseHistory && host.isCurrentGen()) {
    host.setHistoryCache({
      gen,
      fetchedAt: Date.now(),
      profileDomainsRaw: profileDomains,
      reviewedApprovalsRaw,
      reviewedProposalsRaw,
      reviewedSettingProposalsRaw,
      blockedOriginsRaw: blocked,
      auditRaw: audit,
      auditTotal,
    });
  }

  if (!host.isCurrentGen()) throw new StaleSessionError();
  if (!host.getSession()?.access_token) return host.signedOutSnapshot(env, providers);

  const accountRow = accounts[0];
  host.setAccountTelemetryEnabled(
    accountRow && typeof accountRow.telemetry_enabled === "boolean"
      ? accountRow.telemetry_enabled
      : null
  );
  host.setLastKnownInventory(
    nodes.map((n) => String(n.id)),
    profiles.map((p) => ({ nodeId: String(p.node_id), profileId: String(p.profile_id) }))
  );

  const { pairedNodes, portalNodes, pairedIds, revokedIds } = projectPortalNodes({
    nodes,
    accountPaused: accountRow?.nodes_paused === true,
    now: Date.now(),
    nodeVersions: host.nodeVersions,
  });

  const { liveChallenges, visibilityNotices, vaultPluginProposals, watchHosts } = await fetchNodeLiveChallenges({
    onlineNodes: portalNodes.filter((node) => node.status === "online"),
    relayUrl: host.cfg.relayUrl,
    freshToken,
    gen,
    getSessionToken: () => host.getSession()?.access_token,
    getRefreshToken: () => host.getSession()?.refresh_token,
    isCurrentGen: host.isCurrentGen,
    refreshSessionOnce: host.refreshSessionOnce,
    recordNotificationFailure,
  });
  if (!host.isCurrentGen()) throw new StaleSessionError();
  if (!host.getSession()?.access_token) return host.signedOutSnapshot(env, providers);

  const notificationSyncWarning =
    failedNotificationSources.length === 0
      ? null
      : failedNotificationSources.length === 1 && failedNotificationSources[0] === "live challenges"
        ? "Live alerts temporarily unavailable — retrying."
        : "Sync delayed — retrying.";

  const builtSnapshot = projectCloudSnapshot({
    env,
    relayUrl: host.cfg.relayUrl,
    version: host.version,
    providers,
    accountRow,
    authUser,
    sessionUser: host.getSession()?.user,
    waitlistRaw,
    analyticsRaw,
    subRaw,
    nodes,
    pairedNodes,
    portalNodes,
    pairedIds,
    revokedIds,
    profiles,
    profileDomains,
    clients,
    policies,
    approvals: mergeUniqueById(pendingApprovalsRaw, reviewedApprovalsRaw),
    proposals: mergeUniqueById(pendingProposalsRaw, reviewedProposalsRaw),
    settingProposals: mergeUniqueById(pendingSettingProposalsRaw, reviewedSettingProposalsRaw),
    blocked,
    audit,
    auditTotal,
    ownedPairingsRaw,
    liveChallenges,
    visibilityNotices,
    vaultPluginProposals,
    watchHosts,
    notificationSyncWarning,
  });

  if (bundledRpc?.version_hash && host.isCurrentGen() && !bundledRpcUnchanged) {
    host.setSnapshotRpcCache({
      gen,
      coreHash: includeHistory ? undefined : bundledRpc.version_hash,
      fullHash: includeHistory ? bundledRpc.version_hash : undefined,
      raw: {
        accounts,
        nodes,
        profiles,
        clients,
        policies,
        pending_approvals: pendingApprovalsRaw,
        pending_proposals: pendingProposalsRaw,
        pending_setting_proposals: pendingSettingProposalsRaw,
        owned_device_pairings: ownedPairingsRaw,
      },
    });
  }
  return builtSnapshot;
}
