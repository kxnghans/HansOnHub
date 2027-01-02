import { ProfileRuntimeStateSchema } from "@hansonhub/contracts/profile-runtime-state";
import { RELAY_MAX } from "../../data/catalog";
import type {
  CloudEnvKey,
  ControlState,
  DomainAuthState,
  PermissionTier,
  PortalAuditCounts,
  PortalAuditEvent,
  PortalHubControls,
  PortalLiveChallenge,
  PortalNode,
  PortalSettingKey,
  PortalSnapshot,
  PortalSubscriptionInfo,
  PortalUsageAnalytics,
  PortalVaultPluginProposal,
  PortalVisibilityNotice,
} from "../../types";
import {
  buildAnalyticsFromAudit,
  emptySubscription,
  mapCloudAuditRow,
  parseActionRules,
} from "./audit";
import { mergeNodeVaultAndPaymentHealth, nodePresence } from "./health-projection";
import {
  readCachedWaitlist,
  rememberAccountDirectory,
  type StoredSession,
} from "./session";
import type { AnalyticsRawPayload, WatchStatus } from "./snapshot-fetch";

export function projectSignedOutSnapshot(params: {
  env: CloudEnvKey;
  relayUrl: string;
  version: string;
  prefillEmail: string | null;
  providers: { googleEnabled: boolean; githubEnabled: boolean };
}): PortalSnapshot {
  return {
    status: {
      connected: false,
      mode: "cloud",
      version: params.version,
      endpoint: `${params.relayUrl}/mcp`,
      paused: false,
      telemetryEnabled: true,
    },
    hubControls: {
      autoLaunch: false,
      headlessMode: true,
      fileStaging: false,
      keepAwake: false,
      agentAutoApprove: false,
      agentAutoApproveExpiresAt: null,
    },
    auth: {
      requiresSignIn: true,
      email: null,
      prefillEmail: params.prefillEmail,
      env: params.env,
      googleEnabled: params.providers.googleEnabled,
      githubEnabled: params.providers.githubEnabled,
    },
    account: {
      id: null,
      email: null,
      displayName: "",
      username: "",
      providers: [],
      hasPassword: false,
      createdAt: null,
    },
    subscription: emptySubscription(),
    waitlist: [],
    usageAnalytics: buildAnalyticsFromAudit([], 14),
    nodes: [],
    profiles: [],
    profileDomains: [],
    clients: [],
    policies: [],
    approvals: [],
    proposals: [],
    settingProposals: [],
    blockedOrigins: [],
    audit: [],
  };
}

export function projectPortalNodes(params: {
  nodes: Array<Record<string, unknown>>;
  accountPaused: boolean;
  now: number;
  nodeVersions: Map<string, string>;
}): {
  pairedNodes: Array<Record<string, unknown>>;
  portalNodes: PortalNode[];
  pairedIds: Set<string>;
  revokedIds: Set<string>;
} {
  const pairedNodes = params.nodes.filter((n) => n.status !== "revoked");
  const pairedIds = new Set(pairedNodes.map((n) => String(n.id)));
  const revokedIds = new Set(
    params.nodes.filter((n) => n.status === "revoked").map((n) => String(n.id))
  );
  const portalNodes: PortalNode[] = pairedNodes
    .map((n) => {
      const nodeId = String(n.id);
      const version = String(n.daemon_version || "");
      params.nodeVersions.set(nodeId, version);
      const priority =
        typeof n.priority === "number" && Number.isFinite(n.priority) ? n.priority : undefined;
      return {
        id: nodeId,
        name: String(n.name || n.id),
        platform: String(n.platform || "unknown"),
        daemonVersion: version,
        status: nodePresence(n.status, n.last_seen_at, params.accountPaused, params.now),
        transport: typeof n.transport === "string" ? n.transport : "relay",
        lastSeenAt: typeof n.last_seen_at === "string" ? n.last_seen_at : null,
        pairingTokenExpiresAt:
          typeof n.pairing_token_expires_at === "string" ? n.pairing_token_expires_at : null,
        keepAwake: n.keep_awake === true,
        ...(priority !== undefined ? { priority } : {}),
      };
    })
    .sort((a, b) => (a.priority ?? 1000) - (b.priority ?? 1000));
  return { pairedNodes, portalNodes, pairedIds, revokedIds };
}

export function projectCloudSnapshot(params: {
  env: CloudEnvKey;
  relayUrl: string;
  version: string;
  providers: { googleEnabled: boolean; githubEnabled: boolean };
  accountRow: Record<string, unknown> | undefined;
  authUser: StoredSession["user"] | undefined;
  sessionUser: StoredSession["user"] | undefined;
  waitlistRaw: Array<{ plan_tier?: string; created_at?: string }>;
  analyticsRaw: AnalyticsRawPayload | null;
  subRaw: PortalSubscriptionInfo | null;
  nodes: Array<Record<string, unknown>>;
  pairedNodes: Array<Record<string, unknown>>;
  portalNodes: PortalNode[];
  pairedIds: Set<string>;
  revokedIds: Set<string>;
  profiles: Array<Record<string, unknown>>;
  profileDomains: Array<Record<string, unknown>>;
  clients: Array<Record<string, unknown>>;
  policies: Array<Record<string, unknown>>;
  approvals: Array<Record<string, unknown>>;
  proposals: Array<Record<string, unknown>>;
  settingProposals: Array<Record<string, unknown>>;
  blocked: Array<Record<string, unknown>>;
  audit: Array<Record<string, unknown>>;
  auditTotal: number | null | undefined;
  ownedPairingsRaw: Array<Record<string, unknown>>;
  liveChallenges: PortalLiveChallenge[];
  visibilityNotices?: PortalVisibilityNotice[];
  vaultPluginProposals: PortalVaultPluginProposal[];
  watchHosts: Map<string, Map<string, WatchStatus>>;
  notificationSyncWarning: string | null;
}): PortalSnapshot {
  const account = params.accountRow ?? {};
  const keepForActiveNode = (nodeId: unknown): boolean =>
    typeof nodeId !== "string" || !params.revokedIds.has(nodeId);

  const email = params.authUser?.email ?? params.sessionUser?.email ?? null;
  const identityProviders = Array.from(
    new Set([
      ...(params.authUser?.app_metadata?.providers ?? []),
      ...(params.authUser?.identities?.map((i) => i.provider).filter((p): p is string => Boolean(p)) ??
        []),
      ...(params.authUser?.app_metadata?.provider ? [params.authUser.app_metadata.provider] : []),
    ])
  );

  const displayName = String(
    account.display_name ||
      params.authUser?.user_metadata?.display_name ||
      params.authUser?.user_metadata?.full_name ||
      ""
  );
  const fallbackHandle = email ? (email.split("@")[0] ?? "") : "";
  const username = String(
    account.username || params.authUser?.user_metadata?.username || fallbackHandle
  );
  const planTier = String(account.plan_tier ?? "free");
  const paidTierLabel =
    planTier === "relay" || planTier === "pro"
      ? "HansOn Relay"
      : planTier === "cloud"
        ? "HansOn Cloud"
        : planTier === "team" || planTier === "teams"
          ? "HansOn Teams"
          : "Personal Workspace";
  if (email) {
    rememberAccountDirectory(email, username, paidTierLabel);
  }

  const mappedAudit: PortalAuditEvent[] = params.audit.map(mapCloudAuditRow);

  const usageAnalytics: PortalUsageAnalytics = params.analyticsRaw?.daily?.length
    ? {
        days: Number(params.analyticsRaw.days ?? 14),
        daily: params.analyticsRaw.daily.map((d, idx) => ({
          dayIndex: Number(d.day_index ?? idx + 1),
          date: String(d.date ?? `D${idx + 1}`),
          prevDate: String(d.prev_date ?? `P${idx + 1}`),
          currentCalls: Number(d.current_calls ?? 0),
          prevCalls: Number(d.prev_calls ?? 0),
        })),
        decisions: {
          autoReads: Number(params.analyticsRaw.decisions?.auto_reads ?? 0),
          approvedWrites: Number(params.analyticsRaw.decisions?.approved_writes ?? 0),
          blocked: Number(params.analyticsRaw.decisions?.blocked ?? 0),
        },
        topClients: (params.analyticsRaw.top_clients ?? []).map((c) => ({
          clientId: String(c.client_id ?? "unknown"),
          calls: Number(c.calls ?? 0),
        })),
        topOrigins: (params.analyticsRaw.top_origins ?? []).map((o) => ({
          origin: String(o.origin ?? ""),
          calls: Number(o.calls ?? 0),
        })),
      }
    : buildAnalyticsFromAudit(mappedAudit, 14);

  const hubControls: PortalHubControls = {
    agentAutoApprove: account.hub_agent_auto_approve === true,
    agentAutoApproveExpiresAt:
      typeof account.hub_agent_auto_approve_expires_at === "string"
        ? account.hub_agent_auto_approve_expires_at
        : null,
    autoLaunch:
      typeof account.hub_auto_launch === "boolean"
        ? account.hub_auto_launch
        : params.profiles.some((p) => p.auto_launch === true),
    headlessMode: account.hub_headless_mode !== false,
    fileStaging:
      typeof account.hub_file_staging === "boolean"
        ? account.hub_file_staging
        : params.profiles.some((p) => p.staging_enabled === true),
    keepAwake:
      typeof account.hub_keep_awake === "boolean"
        ? account.hub_keep_awake
        : params.nodes.some((n) => n.keep_awake === true),
  };

  const { detectedVaults, detectedPayments } = mergeNodeVaultAndPaymentHealth(
    params.pairedNodes,
    params.portalNodes
  );

  return {
    status: {
      connected: params.portalNodes.some((node) => node.status === "online"),
      mode: "cloud",
      version: params.version,
      endpoint: `${params.relayUrl}/mcp`,
      paused: account.nodes_paused === true,
      telemetryEnabled: account.telemetry_enabled !== false,
      planTier,
      maxActiveNodes: Number(
        account.max_active_nodes ??
          (planTier === "relay" || planTier === "pro"
            ? RELAY_MAX
            : planTier === "cloud" || planTier === "team" || planTier === "teams"
              ? 25
              : 1)
      ),
      maxProfilesPerNode: Number(
        account.max_profiles_per_node ?? (planTier === "free" ? 2 : 20)
      ),
      monthlyCallsUsed: Number(account.monthly_relay_calls_used ?? 0),
      monthlyCallCap:
        planTier === "free"
          ? Number(account.monthly_relay_call_cap ?? 3000)
          : undefined,
      relayPeriodStart:
        typeof account.relay_usage_period_start === "string"
          ? account.relay_usage_period_start
          : null,
      stripeStatus:
        typeof account.stripe_subscription_status === "string"
          ? account.stripe_subscription_status
          : null,
      ...(detectedVaults ? { detectedVaults } : {}),
      ...(detectedPayments ? { detectedPayments } : {}),
      ...(account.hub_controls && typeof account.hub_controls === "object"
        ? { accountHubControls: account.hub_controls as ControlState["controls"]["hub"] }
        : {}),
      ...(typeof account.hub_controls_revision === "number"
        ? { accountHubControlsRevision: account.hub_controls_revision }
        : {}),
      notificationSyncWarning: params.notificationSyncWarning,
    },
    hubControls,
    auth: {
      requiresSignIn: false,
      email,
      prefillEmail: null,
      env: params.env,
      googleEnabled: params.providers.googleEnabled,
      githubEnabled: params.providers.githubEnabled,
    },
    account: {
      id: typeof account.id === "string" ? account.id : (params.authUser?.id ?? null),
      email,
      displayName,
      username,
      providers: identityProviders,
      hasPassword: identityProviders.includes("email"),
      createdAt:
        typeof account.created_at === "string"
          ? account.created_at
          : (params.authUser?.created_at ?? null),
    },
    subscription: params.subRaw ?? {
      stateKnown: typeof account.stripe_subscription_status === "string",
      active:
        account.stripe_subscription_status === "active" ||
        account.stripe_subscription_status === "trialing",
      status:
        typeof account.stripe_subscription_status === "string"
          ? account.stripe_subscription_status
          : null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pauseResumesAt: null,
    },
    waitlist: (() => {
      const remoteRows = (Array.isArray(params.waitlistRaw) ? params.waitlistRaw : [])
        .filter((w) => typeof w.plan_tier === "string")
        .map((w) => ({
          planTier: String(w.plan_tier),
          createdAt: String(w.created_at ?? ""),
        }));
      if (remoteRows.length > 0) {
        return remoteRows;
      }
      return readCachedWaitlist(email);
    })(),
    usageAnalytics,
    nodes: params.portalNodes,
    ownedDevicePairings: (Array.isArray(params.ownedPairingsRaw) ? params.ownedPairingsRaw : [])
      .filter(
        (row) =>
          typeof row.id === "string" &&
          typeof row.node_id === "string" &&
          typeof row.expires_at === "string" &&
          params.pairedIds.has(String(row.node_id))
      )
      .map((row) => ({
        id: String(row.id),
        nodeId: String(row.node_id),
        nodeName: String(row.node_name || row.node_id),
        ...(typeof row.requested_node_name === "string"
          ? { requestedNodeName: row.requested_node_name }
          : {}),
        platform: String(row.platform || "unknown"),
        daemonVersion: String(row.daemon_version || "0.1.0"),
        clientIp: typeof row.client_ip === "string" ? row.client_ip : null,
        clientGeo: typeof row.client_geo === "string" ? row.client_geo : null,
        codeHint: typeof row.code_hint === "string" ? row.code_hint : null,
        createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
        expiresAt: String(row.expires_at),
      })),
    profiles: params.profiles
      .filter((p) => params.pairedIds.has(String(p.node_id)))
      .map((p) => {
        const nodeId = String(p.node_id);
        const nodeOnline = params.portalNodes.some((n) => n.id === nodeId && n.status === "online");
        const state = ProfileRuntimeStateSchema.safeParse(p.runtime_state);
        const healthStatus = String(p.health_status || "unknown");
        // Heartbeat data may outlive a disconnected browser. Only active devices can be live.
        const browserRunning =
          nodeOnline &&
          (typeof p.browser_running === "boolean"
            ? p.browser_running
            : healthStatus === "unknown" || healthStatus === "authenticated");
        const streamMode =
          browserRunning && (p.stream_mode === "watch" || p.stream_mode === "control")
            ? p.stream_mode
            : null;
        return {
          id: String(p.profile_id),
          nodeId,
          name: String(p.display_name || p.profile_id),
          ...(state.success && state.data.profileId === p.profile_id
            ? { runtimeState: state.data }
            : {}),
          healthStatus,
          browserRunning,
          ...(!nodeOnline && p.browser_running === true ? { lastReportedRunning: true } : {}),
          ...(browserRunning && !p.is_protected
            ? params.watchHosts.get(nodeId)?.get(String(p.profile_id))
            : {}),
          browserKind: typeof p.browser_kind === "string" ? p.browser_kind : undefined,
          streamMode,
          updatedAt:
            typeof p.health_changed_at === "string"
              ? p.health_changed_at
              : typeof p.updated_at === "string"
                ? p.updated_at
                : null,
          autoLaunch: p.auto_launch === true,
          stagingEnabled: p.staging_enabled === true,
          isProtected: typeof p.is_protected === "boolean" ? p.is_protected : undefined,
        };
      }),
    profileDomains: params.profileDomains
      .filter((d) => keepForActiveNode(d.node_id))
      .map((d) => ({
        nodeId: String(d.node_id),
        profileId: String(d.profile_id),
        origin: String(d.origin),
        authState: (d.auth_state as DomainAuthState) || "unknown",
        lastSeenAt: typeof d.last_seen_at === "string" ? d.last_seen_at : null,
      })),
    clients: params.clients
      .filter((c) => params.pairedIds.has(String(c.node_id)))
      .map((c) => ({
        id: String(c.client_id),
        nodeId: String(c.node_id),
        name: String(c.name || c.client_id),
        revokedAt: typeof c.revoked_at === "string" ? c.revoked_at : null,
      })),
    policies: params.policies
      .filter((p) => keepForActiveNode(p.node_id))
      .map((p) => ({
        id: String(p.id),
        nodeId: String(p.node_id),
        clientId: String(p.client_id),
        profileId: String(p.profile_id),
        origin: String(p.origin),
        grantedBy: p.granted_by === "agent" ? "agent" : "operator",
        readAllowed: p.read_allowed !== false,
        interactMode: (p.interact_mode as "deny" | "approve" | "allow") || "approve",
        actionRules: parseActionRules(p.action_rules),
        expiresAt: typeof p.expires_at === "string" ? p.expires_at : null,
        revokedAt: typeof p.revoked_at === "string" ? p.revoked_at : null,
      })),
    approvals: params.approvals
      .filter((a) => keepForActiveNode(a.node_id))
      .map((a) => ({
        id: String(a.id),
        nodeId: String(a.node_id),
        clientId: String(a.client_id),
        profileId: String(a.profile_id),
        origin: String(a.origin),
        actionType: String(a.action_type),
        challengeKind: typeof a.challenge_kind === "string" ? a.challenge_kind : null,
        targetSummary: String(a.target_summary),
        status: String(a.status),
        createdAt: typeof a.created_at === "string" ? a.created_at : null,
        expiresAt: String(a.expires_at),
      })),
    challenges: params.liveChallenges,
    visibilityNotices: params.visibilityNotices ?? [],
    vaultPluginProposals: params.vaultPluginProposals,
    proposals: params.proposals
      .filter((pr) => keepForActiveNode(pr.node_id))
      .map((pr) => ({
        id: String(pr.id),
        nodeId: String(pr.node_id),
        clientId: String(pr.client_id),
        profileId: String(pr.profile_id),
        origin: String(pr.origin),
        actionCategory: typeof pr.action_category === "string" ? pr.action_category : null,
        requestedTier: pr.requested_tier as PermissionTier,
        decidedTier:
          pr.decided_tier === "auto" || pr.decided_tier === "ask" || pr.decided_tier === "block"
            ? pr.decided_tier
            : null,
        reason: String(pr.reason),
        status: String(pr.status),
        createdAt: typeof pr.created_at === "string" ? pr.created_at : null,
        expiresAt: String(pr.expires_at),
      })),
    settingProposals: params.settingProposals
      .filter((sp) => keepForActiveNode(sp.node_id))
      .map((sp) => ({
        id: String(sp.id),
        nodeId: typeof sp.node_id === "string" ? sp.node_id : null,
        clientId: String(sp.client_id),
        setting: sp.setting as PortalSettingKey,
        profileId: typeof sp.profile_id === "string" ? sp.profile_id : null,
        requestedValue: sp.requested_value === true,
        reason: String(sp.reason ?? ""),
        status: String(sp.status),
        createdAt: typeof sp.created_at === "string" ? sp.created_at : null,
        expiresAt: String(sp.expires_at),
      })),
    blockedOrigins: params.blocked
      .filter((b) => keepForActiveNode(b.node_id))
      .map((b) => ({
        nodeId: String(b.node_id),
        clientId: String(b.client_id),
        profileId: String(b.profile_id),
        origin: String(b.origin),
        resourceTypes: Array.isArray(b.resource_types)
          ? b.resource_types.filter((t): t is string => typeof t === "string")
          : undefined,
        isTracker: b.is_tracker === true,
        count: Number(b.hit_count ?? 1),
        lastSeenAt: String(b.last_seen_at),
      })),
    audit: mappedAudit,
    auditCounts: (() => {
      if (mappedAudit.length < 100) {
        let allowed = 0;
        let pending = 0;
        let blocked = 0;
        for (const ev of mappedAudit) {
          const d = ev.decision.toLowerCase();
          if (d === "allow" || d === "allowed" || d === "approved") allowed += 1;
          else if (d === "pending" || d === "pending_approval" || d === "ask") pending += 1;
          else if (
            d === "deny" ||
            d === "denied" ||
            d === "block" ||
            d === "blocked" ||
            d === "error"
          ) {
            blocked += 1;
          }
        }
        return { all: mappedAudit.length, allowed, pending, blocked } satisfies PortalAuditCounts;
      }
      return typeof params.auditTotal === "number" && params.auditTotal >= mappedAudit.length
        ? ({ all: params.auditTotal } satisfies PortalAuditCounts)
        : undefined;
    })(),
  };
}
