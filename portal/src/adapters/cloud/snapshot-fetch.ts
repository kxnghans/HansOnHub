import { providerActions, providerLabels, vaultIds, vaultStates, type LiveVault, type ProviderIssue } from "@hansonhub/contracts/provider-issues";
import {
  formatVisibilityNoticeMessage,
  sanitizeVisibilityProfileLabel,
} from "../../../../packages/contracts/src/visibility-recovery";
import type {
  PortalLiveChallenge,
  PortalNode,
  PortalProfile,
  PortalSubscriptionInfo,
  PortalVaultPluginProposal,
  PortalVisibilityNotice,
} from "../../types";
import { safeJsonParse, type StoredSession } from "./session";

export interface AnalyticsRawPayload {
  days?: number;
  daily?: Array<{
    day_index?: number;
    date?: string;
    prev_date?: string;
    current_calls?: number;
    prev_calls?: number;
  }>;
  decisions?: { auto_reads?: number; approved_writes?: number; blocked?: number };
  top_clients?: Array<{ client_id?: string; calls?: number }>;
  top_origins?: Array<{ origin?: string; calls?: number }>;
}

export interface SlowCacheEntry {
  gen: number;
  fetchedAt: number;
  providers: { googleEnabled: boolean; githubEnabled: boolean };
  waitlistRaw: Array<{ plan_tier?: string; created_at?: string }>;
  analyticsRaw: AnalyticsRawPayload | null;
  subRaw: PortalSubscriptionInfo | null;
  authUser?: StoredSession["user"];
}

export interface SnapshotRpcRawCore {
  accounts: Array<Record<string, unknown>>;
  nodes: Array<Record<string, unknown>>;
  profiles: Array<Record<string, unknown>>;
  clients: Array<Record<string, unknown>>;
  policies: Array<Record<string, unknown>>;
  pending_approvals: Array<Record<string, unknown>>;
  pending_proposals: Array<Record<string, unknown>>;
  pending_setting_proposals: Array<Record<string, unknown>>;
  owned_device_pairings: Array<Record<string, unknown>>;
}

export interface SnapshotRpcCacheEntry {
  gen: number;
  coreHash?: string;
  fullHash?: string;
  raw: SnapshotRpcRawCore;
}

export interface HistoryCacheEntry {
  gen: number;
  fetchedAt: number;
  profileDomainsRaw: Array<Record<string, unknown>>;
  reviewedApprovalsRaw: Array<Record<string, unknown>>;
  reviewedProposalsRaw: Array<Record<string, unknown>>;
  reviewedSettingProposalsRaw: Array<Record<string, unknown>>;
  blockedOriginsRaw: Array<Record<string, unknown>>;
  auditRaw: Array<Record<string, unknown>>;
  auditTotal?: number | null;
}

export interface BundledPortalSnapshotRpc {
  unchanged?: boolean;
  version_hash?: string;
  accounts?: Array<Record<string, unknown>>;
  nodes?: Array<Record<string, unknown>>;
  profiles?: Array<Record<string, unknown>>;
  clients?: Array<Record<string, unknown>>;
  policies?: Array<Record<string, unknown>>;
  pending_approvals?: Array<Record<string, unknown>>;
  pending_proposals?: Array<Record<string, unknown>>;
  pending_setting_proposals?: Array<Record<string, unknown>>;
  owned_device_pairings?: Array<Record<string, unknown>>;
  profile_domains?: Array<Record<string, unknown>>;
  reviewed_approvals?: Array<Record<string, unknown>>;
  reviewed_proposals?: Array<Record<string, unknown>>;
  reviewed_setting_proposals?: Array<Record<string, unknown>>;
  blocked_origins?: Array<Record<string, unknown>>;
  audit?: Array<Record<string, unknown>>;
}

export interface SnapshotCompatFlags {
  accountHubColumnsUnsupported: boolean;
  profileStreamColumnsUnsupported: boolean;
  nodePriorityColumnUnsupported: boolean;
  nodeExpiryColumnUnsupported: boolean;
  ownedPairingsRpcUnsupported: boolean;
  snapshotRpcUnsupported: boolean;
}

export type WatchStatus = Pick<PortalProfile, "watchHost" | "headless" | "tabCount">;

export interface SnapshotFetchHost {
  supa: <T>(path: string, init?: RequestInit) => Promise<T>;
  supaFallback: <T>(
    paths: readonly string[],
    onUnsupported?: { match: RegExp; mark: () => void },
    fallback?: () => T
  ) => Promise<T>;
  compat: SnapshotCompatFlags;
  historyCache: HistoryCacheEntry | null;
  snapshotRpcCache: SnapshotRpcCacheEntry | null;
  slowCache: SlowCacheEntry | null;
  getSessionUser: () => StoredSession["user"] | undefined;
}

export interface SnapshotFallbackRows {
  accounts: Array<Record<string, unknown>>;
  nodes: Array<Record<string, unknown>>;
  profiles: Array<Record<string, unknown>>;
  profileDomains: Array<Record<string, unknown>>;
  clients: Array<Record<string, unknown>>;
  policies: Array<Record<string, unknown>>;
  pendingApprovalsRaw: Array<Record<string, unknown>>;
  reviewedApprovalsRaw: Array<Record<string, unknown>>;
  pendingProposalsRaw: Array<Record<string, unknown>>;
  reviewedProposalsRaw: Array<Record<string, unknown>>;
  pendingSettingProposalsRaw: Array<Record<string, unknown>>;
  reviewedSettingProposalsRaw: Array<Record<string, unknown>>;
  blocked: Array<Record<string, unknown>>;
  audit: Array<Record<string, unknown>>;
  ownedPairingsRaw: Array<Record<string, unknown>>;
  inventoryUnavailable: boolean;
}

export async function fetchBundledPortalSnapshot(
  host: SnapshotFetchHost,
  gen: number,
  includeHistory: boolean,
  canReuseRpcRows: boolean,
  sinceHash: string | null
): Promise<{ bundledRpc: BundledPortalSnapshotRpc | null; bundledRpcUnchanged: boolean }> {
  let bundledRpc: BundledPortalSnapshotRpc | null = null;
  let bundledRpcUnchanged = false;
  if (!host.compat.snapshotRpcUnsupported) {
    try {
      const res = await host.supa<BundledPortalSnapshotRpc>("/rest/v1/rpc/get_portal_snapshot", {
        method: "POST",
        body: JSON.stringify({
          p_include_history: includeHistory,
          p_since_hash: sinceHash,
        }),
      });
      if (res && typeof res === "object" && typeof res.version_hash === "string") {
        if (res.unchanged === true && canReuseRpcRows) {
          bundledRpcUnchanged = true;
          if (includeHistory && host.historyCache && host.historyCache.gen === gen) {
            host.historyCache.fetchedAt = Date.now();
          }
          bundledRpc = {
            version_hash: res.version_hash,
            ...host.snapshotRpcCache!.raw,
            ...(includeHistory && host.historyCache
              ? {
                  profile_domains: host.historyCache.profileDomainsRaw,
                  reviewed_approvals: host.historyCache.reviewedApprovalsRaw,
                  reviewed_proposals: host.historyCache.reviewedProposalsRaw,
                  reviewed_setting_proposals: host.historyCache.reviewedSettingProposalsRaw,
                  blocked_origins: host.historyCache.blockedOriginsRaw,
                  audit: host.historyCache.auditRaw,
                }
              : {}),
          };
        } else if (Array.isArray(res.nodes) && Array.isArray(res.profiles)) {
          bundledRpc = res;
        }
      }
    } catch (err) {
      if (/404|PGRST202|get_portal_snapshot|not found/i.test(String(err))) {
        host.compat.snapshotRpcUnsupported = true;
      }
    }
  }
  return { bundledRpc, bundledRpcUnchanged };
}

export async function fetchSlowSnapshotData(
  host: SnapshotFetchHost,
  reuseSlow: boolean
): Promise<{
  authUser: StoredSession["user"] | undefined;
  waitlistRaw: Array<{ plan_tier?: string; created_at?: string }>;
  analyticsRaw: AnalyticsRawPayload | null;
}> {
  const [authUser, waitlistRaw, analyticsRaw] = await Promise.all([
    reuseSlow && host.slowCache!.authUser !== undefined
      ? Promise.resolve(host.slowCache!.authUser)
      : host.supa<StoredSession["user"]>("/auth/v1/user").catch(() => host.getSessionUser()),
    reuseSlow
      ? Promise.resolve(host.slowCache!.waitlistRaw)
      : host
          .supa<Array<{ plan_tier?: string; created_at?: string }>>(
            "/rest/v1/rpc/get_my_waitlist_status",
            { method: "POST", body: JSON.stringify({}) }
          )
          .catch(() => []),
    reuseSlow
      ? Promise.resolve(host.slowCache!.analyticsRaw)
      : host
          .supa<AnalyticsRawPayload>("/rest/v1/rpc/get_usage_analytics", {
            method: "POST",
            body: JSON.stringify({ p_days: 14 }),
          })
          .catch(() => null),
  ]);
  return { authUser, waitlistRaw, analyticsRaw };
}

export async function fetchFallbackSnapshotTables(
  host: SnapshotFetchHost,
  reuseHistory: boolean,
  nowIsoEncoded: string,
  recordNotificationFailure: (label: string) => void
): Promise<SnapshotFallbackRows> {
  let inventoryUnavailable = false;
  const failedInventory = (): Array<Record<string, unknown>> => {
    inventoryUnavailable = true;
    return [];
  };

  const accountPaths = [
    "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_headless_mode,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,hub_controls,hub_controls_revision,stripe_subscription_status,created_at&limit=1",
    "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_headless_mode,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,stripe_subscription_status,created_at&limit=1",
    "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,hub_auto_launch,hub_file_staging,hub_keep_awake,hub_headless_mode,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,stripe_subscription_status,created_at&limit=1",
    "/rest/v1/operator_accounts?select=id,display_name,username,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,stripe_subscription_status,created_at&limit=1",
    "/rest/v1/operator_accounts?select=id,display_name,plan_tier,max_active_nodes,max_profiles_per_node,monthly_relay_call_cap,monthly_relay_calls_used,relay_usage_period_start,nodes_paused,telemetry_enabled,stripe_subscription_status,created_at&limit=1",
  ];
  const nodePaths = [
    "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health,pairing_token_expires_at,priority&order=priority.asc,created_at.desc",
    "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health,pairing_token_expires_at&order=created_at.desc",
    "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake,vault_health&order=created_at.desc",
    "/rest/v1/nodes?select=transport,id,name,platform,daemon_version,status,last_seen_at,keep_awake&order=created_at.desc",
    "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at,keep_awake&order=created_at.desc",
    "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at&order=created_at.desc",
  ];
  const profilePaths = [
    "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,browser_running,browser_kind,stream_mode,runtime_state,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
    "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,browser_running,browser_kind,stream_mode,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
    "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled,health_changed_at,updated_at&order=updated_at.desc",
    "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled,updated_at&order=updated_at.desc",
    "/rest/v1/node_profiles?select=is_protected,node_id,profile_id,display_name,health_status,auto_launch,staging_enabled&order=updated_at.desc",
    "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status,auto_launch,staging_enabled&order=updated_at.desc",
    "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status&order=updated_at.desc",
  ];

  const [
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
  ] = await Promise.all([
    host.supaFallback(
      host.compat.accountHubColumnsUnsupported ? accountPaths.slice(1) : accountPaths,
      {
        match: /400|42703|hub_controls/i,
        mark: () => {
          host.compat.accountHubColumnsUnsupported = true;
        },
      },
      failedInventory
    ),
    host.supaFallback(
      host.compat.nodePriorityColumnUnsupported
        ? host.compat.nodeExpiryColumnUnsupported
          ? nodePaths.slice(2)
          : nodePaths.slice(1)
        : nodePaths,
      {
        match: /400|403|42501|42703|priority|pairing_token_expires_at/i,
        mark: () => {
          host.compat.nodePriorityColumnUnsupported = true;
        },
      },
      failedInventory
    ),
    host.supaFallback(
      host.compat.profileStreamColumnsUnsupported ? profilePaths.slice(1) : profilePaths,
      {
        match: /400|42703|browser_running|stream_mode/i,
        mark: () => {
          host.compat.profileStreamColumnsUnsupported = true;
        },
      },
      failedInventory
    ),
    reuseHistory
      ? Promise.resolve(host.historyCache!.profileDomainsRaw)
      : host
          .supa<Array<Record<string, unknown>>>(
            "/rest/v1/node_profile_domains?select=node_id,profile_id,origin,auth_state,last_seen_at&order=updated_at.desc&limit=500"
          )
          .catch(() => []),
    host
      .supa<Array<Record<string, unknown>>>(
        "/rest/v1/node_clients?select=node_id,client_id,name,scope_mode,revoked_at&order=updated_at.desc"
      )
      .catch(failedInventory),
    host.supaFallback(
      [
        "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,granted_by,expires_at,revoked_at&order=updated_at.desc&limit=500",
        "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,expires_at,revoked_at&order=updated_at.desc&limit=500",
        "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,expires_at,revoked_at&order=updated_at.desc&limit=500",
      ],
      undefined,
      failedInventory
    ),
    host.supaFallback(
      [
        `/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,challenge_kind,target_summary,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
        `/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
      ],
      undefined,
      () => {
        recordNotificationFailure("approvals");
        return [];
      }
    ),
    reuseHistory
      ? Promise.resolve(host.historyCache!.reviewedApprovalsRaw)
      : host.supaFallback(
          [
            "/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,challenge_kind,target_summary,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
            "/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
          ],
          undefined,
          () => []
        ),
    host.supaFallback(
      [
        `/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
        `/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`,
      ],
      undefined,
      () => {
        recordNotificationFailure("policy requests");
        return [];
      }
    ),
    reuseHistory
      ? Promise.resolve(host.historyCache!.reviewedProposalsRaw)
      : host.supaFallback(
          [
            "/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
            "/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50",
          ],
          undefined,
          () => []
        ),
    host
      .supa<Array<Record<string, unknown>>>(
        `/rest/v1/setting_change_requests?select=id,node_id,client_id,setting,profile_id,requested_value,reason,status,created_at,expires_at&status=eq.pending&expires_at=gt.${nowIsoEncoded}&order=created_at.desc&limit=50`
      )
      .catch(() => {
        recordNotificationFailure("setting requests");
        return [];
      }),
    reuseHistory
      ? Promise.resolve(host.historyCache!.reviewedSettingProposalsRaw)
      : host
          .supa<Array<Record<string, unknown>>>(
            "/rest/v1/setting_change_requests?select=id,node_id,client_id,setting,profile_id,requested_value,reason,status,created_at,expires_at&status=neq.pending&order=created_at.desc&limit=50"
          )
          .catch(() => []),
    reuseHistory
      ? Promise.resolve(host.historyCache!.blockedOriginsRaw)
      : host.supaFallback(
          [
            "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,is_tracker,hit_count,last_seen_at&order=last_seen_at.desc&limit=100",
            "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,hit_count,last_seen_at&order=last_seen_at.desc&limit=50",
            "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,hit_count,last_seen_at&order=last_seen_at.desc&limit=50",
          ],
          undefined,
          () => []
        ),
    reuseHistory
      ? Promise.resolve(host.historyCache!.auditRaw)
      : host
          .supa<Array<Record<string, unknown>>>(
            "/rest/v1/audit_events?select=id,node_id,profile_id,ts,action,origin,decision,reason_code,client_id&order=ts.desc,id.desc&limit=100"
          )
          .catch(() => []),
    host.compat.ownedPairingsRpcUnsupported
      ? Promise.resolve([])
      : host
          .supa<Array<Record<string, unknown>>>(
            "/rest/v1/rpc/list_owned_pending_device_pairings",
            { method: "POST", body: JSON.stringify({}) }
          )
          .catch((err) => {
            if (/404|PGRST202|list_owned_pending_device_pairings|not found/i.test(String(err))) {
              host.compat.ownedPairingsRpcUnsupported = true;
            }
            return [];
          }),
  ]);

  return {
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
  };
}

const VALID_VISIBILITY_STAGES = new Set<PortalVisibilityNotice["stage"]>([
  "opening",
  "ready",
  "human_check",
]);

/** Strictly validate and cap remote node visibility notices so malformed payloads cannot inject toast content. */
export function parseNodeVisibilityNotices(raw: unknown, nodeId: string): PortalVisibilityNotice[] {
  if (!Array.isArray(raw)) return [];
  const out: PortalVisibilityNotice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = rec.id;
    const profileId = rec.profileId;
    const profileLabel = rec.profileLabel;
    const stage = rec.stage;
    const createdAt = rec.createdAt;
    if (
      typeof id !== "string" || id.length === 0 || id.length > 128 ||
      typeof profileId !== "string" || profileId.length === 0 || profileId.length > 64 ||
      typeof profileLabel !== "string" || profileLabel.length > 80 ||
      typeof stage !== "string" || !VALID_VISIBILITY_STAGES.has(stage as PortalVisibilityNotice["stage"]) ||
      typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))
    ) {
      continue;
    }
    const safeLabel = sanitizeVisibilityProfileLabel(profileLabel);
    const typedStage = stage as PortalVisibilityNotice["stage"];
    out.push({
      id: `${nodeId}:${id}`,
      profileId,
      profileLabel: safeLabel,
      stage: typedStage,
      message: formatVisibilityNoticeMessage(safeLabel, typedStage),
      createdAt,
    });
  }
  return out.slice(-5);
}

export async function fetchNodeLiveChallenges(params: {
  onlineNodes: PortalNode[];
  relayUrl: string;
  freshToken: string;
  gen: number;
  getSessionToken: () => string | undefined;
  getRefreshToken: () => string | undefined;
  isCurrentGen: () => boolean;
  refreshSessionOnce: (refreshToken: string) => Promise<StoredSession | null>;
  recordNotificationFailure: (label: string) => void;
}): Promise<{
  liveChallenges: PortalLiveChallenge[];
  visibilityNotices: PortalVisibilityNotice[];
  vaultPluginProposals: PortalVaultPluginProposal[];
  watchHosts: Map<string, Map<string, WatchStatus>>;
}> {
  const visibilityNotices: PortalVisibilityNotice[] = [];
  const vaultPluginProposals: PortalVaultPluginProposal[] = [];
  const watchHosts = new Map<string, Map<string, WatchStatus>>();
  const liveChallengesByNode = await Promise.all(
    params.onlineNodes.map(async (node) => {
      const fetchNodeChallenges = async (token: string) =>
        fetch(`${params.relayUrl}/nodes/${encodeURIComponent(node.id)}/challenges`, {
          signal: AbortSignal.timeout(8_000),
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        });
      try {
        let tokenToUse = params.getSessionToken() ?? params.freshToken;
        let res = await fetchNodeChallenges(tokenToUse);
        const rt = params.getRefreshToken();
        if (res.status === 401 && rt && params.isCurrentGen()) {
          const refreshed = await params.refreshSessionOnce(rt);
          if (refreshed?.access_token && params.isCurrentGen()) {
            tokenToUse = refreshed.access_token;
            res = await fetchNodeChallenges(tokenToUse);
          }
        }
        if (!res.ok) {
          node.liveStatusUnavailable = true;
          params.recordNotificationFailure("live challenges");
          return [] as PortalLiveChallenge[];
        }
        const data = safeJsonParse(await res.text()) as {
          vaultStates?: LiveVault[];
          issues?: ProviderIssue[];
          serviceUpdate?: PortalNode["serviceUpdate"];
          loginService?: PortalNode["loginService"];
          watchHosts?: { profileId: string; host?: string; headless?: boolean; tabCount?: number }[];
          challenges?: PortalLiveChallenge[];
          visibilityNotices?: unknown;
          vaultPluginProposals?: PortalVaultPluginProposal[];
        } | null;
        if (!Array.isArray(data?.challenges)) {
          node.liveStatusUnavailable = true;
          params.recordNotificationFailure("live challenges");
        }
        if (Array.isArray(data?.vaultStates)) {
          node.vaultStates = data.vaultStates
            .flatMap((row) =>
              vaultIds.includes(row?.id) && vaultStates.includes(row.state)
                ? [{ id: row.id, state: row.state }]
                : []
            )
            .slice(0, vaultIds.length);
        }
        if (Array.isArray(data?.issues)) {
          node.issues = data.issues
            .filter(
              (item) =>
                typeof item?.id === "string" &&
                Object.hasOwn(providerLabels, item.id) &&
                typeof item.reason === "string" &&
                Object.hasOwn(providerActions, item.reason)
            )
            .slice(0, 6);
        }
        node.serviceUpdate = data?.serviceUpdate;
        if (
          data?.loginService === "installed" ||
          data?.loginService === "missing" ||
          data?.loginService === "opted_out"
        ) {
          node.loginService = data.loginService;
        }
        if (Array.isArray(data?.watchHosts)) {
          const hosts = new Map<string, WatchStatus>();
          for (const entry of data.watchHosts) {
            if (typeof entry?.profileId !== "string") continue;
            hosts.set(entry.profileId, {
              watchHost:
                typeof entry.host === "string" && /^[a-zA-Z0-9.-]{1,253}$/.test(entry.host)
                  ? entry.host
                  : undefined,
              headless: typeof entry.headless === "boolean" ? entry.headless : undefined,
              tabCount:
                typeof entry.tabCount === "number" &&
                Number.isSafeInteger(entry.tabCount) &&
                entry.tabCount >= 0
                  ? entry.tabCount
                  : undefined,
            });
          }
          watchHosts.set(node.id, hosts);
        }
        if (Array.isArray(data?.vaultPluginProposals)) {
          for (const item of data.vaultPluginProposals.slice(0, 64)) {
            if (
              item &&
              [item.id, item.adapterId, item.clientId, item.profileId, item.origin, item.expiresAt].every(
                (value) => typeof value === "string" && value.length <= 320
              )
            ) {
              vaultPluginProposals.push({ ...item, nodeId: node.id });
            }
          }
        }
        if (data?.visibilityNotices !== undefined) {
          visibilityNotices.push(...parseNodeVisibilityNotices(data.visibilityNotices, node.id));
        }
        return Array.isArray(data?.challenges)
          ? data.challenges.map((ch) => ({ ...ch, nodeId: node.id }))
          : [];
      } catch {
        node.liveStatusUnavailable = true;
        params.recordNotificationFailure("live challenges");
        return [] as PortalLiveChallenge[];
      }
    })
  );
  return { liveChallenges: liveChallengesByNode.flat(), visibilityNotices, vaultPluginProposals, watchHosts };
}
