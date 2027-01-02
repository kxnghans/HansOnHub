import { pendingRecoveryDetails, type PendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import type { VaultSetupPurpose } from "../../../src/contracts/vault-setup";
import type { ProviderIssue } from "@hansonhub/contracts/provider-issues";
import type { CompanionPreset } from "../../../src/contracts/presets";
import type {
  PermissionTier,
  PortalAdapter,
  ApprovalReviewScreenshot,
  ChallengeResponsePayload,
  PortalApproval,
  PortalLiveChallenge,
  PortalAuditCounts,
  PortalAuditEvent,
  PortalAuditPageOptions,
  PortalAuditPageResult,
  PortalBlockedOrigin,
  PortalClient,
  PortalHubControls,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
  PortalSettingProposal,
  PortalSnapshot,
  PresetSelection,
} from "../types";
import { buildAnalyticsFromAudit } from "./cloud";

class LocalFetchError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: PendingRecoveryDetails;

  public constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "LocalFetchError";
    this.status = status;
    this.code = code;
    this.details = pendingRecoveryDetails(code, details);
  }
}

async function localFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Preserve HTTP status on non-JSON proxy/gateway error bodies.
      if (!res.ok) {
        throw new LocalFetchError(`Local daemon request failed (${res.status})`, res.status);
      }
    }
  }
  if (!res.ok) {
    const errObj = data?.error as { message?: string; code?: string; details?: unknown } | undefined;
    if (res.status === 401) {
      throw new LocalFetchError(
        "Session cookie required. Run `hansonhub up` on this device and open its printed Dashboard bootstrap URL.",
        res.status,
        errObj?.code ?? "UNAUTHORIZED"
      );
    }
    throw new LocalFetchError(
      errObj?.message || `Local daemon request failed (${res.status})`,
      res.status,
      errObj?.code,
      errObj?.details
    );
  }
  return data as T;
}

export class LocalDaemonAdapter implements PortalAdapter {
  readControls(node?: string) {
    if (node && node !== "local-node") {
      return Promise.resolve(null);
    }
    return localFetch<import("../types").ControlState>("/api/controls");
  }
  saveControls(node: string, state: import("../types").ControlState) {
    if (node !== "local-node") {
      return Promise.reject(new Error("Manage peer device controls directly on that device's Guest Console."));
    }
    return localFetch("/api/controls", { method: "PUT", body: JSON.stringify(state) });
  }
  resolveTakeoverStreamUrl(streamPath: string, streamTicket: string): string | null {
    if (typeof window === "undefined" || !streamPath || !streamTicket) return null;
    try {
      const url = new URL(streamPath, window.location.origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("ticket", streamTicket);
      return url.toString();
    } catch {
      return null;
    }
  }
  async takeover(
    id: string,
    action: import("../types").TakeoverAction,
    input: import("../types").TakeoverCallInput = {},
  ): Promise<import("../types").TakeoverCallResult> {
    const base = "/api/profiles/" + encodeURIComponent(id);
    if (action === "close_session" || action === "ack_fence") {
      return localFetch(base + "/takeover/" + action, {
        method: "POST", body: JSON.stringify({ targetId: input.targetId }),
      });
    }
    if (action === "start") {
      return localFetch(base + "/takeover", {
        method: "POST",
        body: JSON.stringify({
          remote: input.remote ?? true,
          confirm: input.confirm ?? true,
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.bandwidthProfile ? { bandwidthProfile: input.bandwidthProfile } : {}),
          ...(input.origin ? { origin: input.origin } : {}),
          ...(input.handoffId ? { handoffId: input.handoffId } : {}),
          ...(input.viewport ? { viewport: input.viewport } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.force ? { force: true } : {}),
        }),
      });
    }
    if (action === "frame") {
      const qs =
        typeof input.ifNoneMatch === "string" && input.ifNoneMatch.length > 0
          ? `?ifNoneMatch=${encodeURIComponent(input.ifNoneMatch)}`
          : "";
      return localFetch(base + "/takeover/frame" + qs, {
        method: "GET",
        signal: input.signal,
        headers: {
          ...(input.ifNoneMatch ? { "If-None-Match": input.ifNoneMatch } : {}),
          ...(input.lockId && input.sessionId
            ? { "X-Takeover-Lock": input.lockId, "X-Takeover-Session": input.sessionId,
                "X-Takeover-Renew": input.renewStream ? "1" : "0" } : {}),
        },
      });
    }
    if (action === "set_mode" || action === "take_control" || action === "release_control") {
      const nextMode =
        action === "take_control"
          ? "control"
          : action === "release_control"
            ? "watch"
            : (input.mode ?? "control");
      return localFetch(base + "/takeover/mode", {
        method: "POST",
        body: JSON.stringify({
          mode: nextMode,
          ...(input.force ? { force: true } : {}),
          ...(input.lockId ? { lockId: input.lockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.viewport ? { viewport: input.viewport } : {}),
        }),
      });
    }
    if (action === "set_bandwidth") {
      return localFetch(base + "/takeover/bandwidth", {
        method: "POST",
        body: JSON.stringify({
          bandwidthProfile: input.bandwidthProfile ?? "balanced",
          ...(input.lockId ? { lockId: input.lockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        }),
      });
    }
    if (action === "input") {
      return localFetch(base + "/takeover/input", {
        method: "POST",
        body: JSON.stringify({
          ...(input.event ?? {}),
          ...(input.lockId ? { lockId: input.lockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        }),
      });
    }
    if (action === "stop") {
      return localFetch(base + "/takeover/stop", {
        keepalive: true,
        method: "POST",
        body: JSON.stringify({
          ...(input.lockId ? { lockId: input.lockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.force ? { force: true } : {}),
        }),
      });
    }
    if (action === "autofill" || action === "list_vault_accounts" || action === "reveal_vault_secret") {
      return localFetch(base + (action === "autofill" ? "/autofill" : "/takeover/" + action), {
        method: "POST",
        body: JSON.stringify({
          origin: input.origin, sessionId: input.sessionId, lockId: input.lockId,
          accountId: input.accountId, fillMode: input.fillMode, publicKeyJwk: input.publicKeyJwk,
          ...(input.query !== undefined ? { query: input.query } : {}),
          ...(input.scope ? { scope: input.scope } : {}),
        }),
      });
    }
    return localFetch(base + "/resume", {
      method: "POST",
      body: JSON.stringify({
        pending: input.pending ?? null,
        lockId: input.lockId,
        sessionId: input.sessionId,
        ...(input.origin ? { origin: input.origin } : {}),
        ...(input.force ? { force: true } : {}),
      }),
    });
  }
  public async getApprovalReviewScreenshot(
    approvalId: string,
  ): Promise<ApprovalReviewScreenshot | null> {
    try {
      const res = await localFetch<
        ApprovalReviewScreenshot | { screenshot?: ApprovalReviewScreenshot | null; data?: ApprovalReviewScreenshot | null }
      >(`/api/approvals/${encodeURIComponent(approvalId)}/review-screenshot`, { method: "GET" });
      if (res && "base64" in res && typeof res.base64 === "string" && res.base64.length > 0) {
        return res;
      }
      if (res && "screenshot" in res && res.screenshot?.base64) return res.screenshot;
      if (res && "data" in res && res.data?.base64) return res.data;
      return null;
    } catch (err) {
      if (err instanceof LocalFetchError && err.status === 404) return null;
      throw err;
    }
  }

  public async respondChallenge(
    challengeId: string,
    payload: ChallengeResponsePayload,
  ): Promise<void | "stale" | "saved" | "unsaved"> {
    const endpoint =
      payload.decision === "cancel" || payload.decision === "deny"
        ? `/api/challenges/${encodeURIComponent(challengeId)}/cancel`
        : `/api/challenges/${encodeURIComponent(challengeId)}/respond`;
    try {
      const result = await localFetch<{ canceled?: boolean; saved?: boolean }>(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (result.canceled === false) return "stale";
      if (typeof result.saved === "boolean") return result.saved ? "saved" : "unsaved";
    } catch (error) {
      if (error instanceof LocalFetchError && error.status === 404) return "stale";
      throw error;
    }
  }

  public async verifyVaultHealth() {
    await localFetch("/api/vaults/verify", { method: "POST", body: "{}" });
  }

  public async connectBitwarden(input: { prepare: true } | { email?: string; password: string }) {
    await localFetch("/api/vaults/bitwarden", { method: "POST", body: JSON.stringify(input), redirect: "error" });
  }

  public async createVaultSetupTicket(purpose: VaultSetupPurpose): Promise<unknown> {
    return localFetch("/api/vaults/setup-ticket", { method: "POST", body: JSON.stringify({ purpose }) });
  }

  public async listVaultKeys() {
    try {
      const res = await localFetch<{ keys?: Array<{ vault: string; key: string; folder?: string; boundOrigins: string[]; canBind?: true }> }>(
        "/api/vaults/keys",
        { method: "GET" },
      );
      return Array.isArray(res.keys) ? res.keys : [];
    } catch {
      return [];
    }
  }

  public async listSkills(): Promise<import("../types").PortalSkillItem[]> {
    try {
      const res = await localFetch<{ skills?: import("../types").PortalSkillItem[] }>(
        "/api/skills",
        { method: "GET" },
      );
      return Array.isArray(res.skills) ? res.skills : [];
    } catch {
      return [];
    }
  }

  public async bindVaultKey(input: {
    profileId: string;
    origin: string;
    vault: string;
    key: string;
    kind?: "secret" | "login";
    username?: string;
    label?: string;
  }) {
    return localFetch<{ bound: true; created: boolean }>("/api/vaults/bindings", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  public async triggerNodeUpdate(_nodeId?: string, targetVersion?: string) {
    return localFetch<import("../types").PortalNodeUpdateResult>("/api/daemon/update", {
      method: "POST",
      body: JSON.stringify({targetVersion}),
    });
  }

  public async getInfisicalScope() {
    return localFetch<import("../types").PortalInfisicalScopeMetadata>("/api/vaults/infisical-scope");
  }

  public async discoverInfisicalProjects(input: {
    apiUrl?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  }) {
    return localFetch<{ projects: import("../types").PortalInfisicalDiscoveredProject[] }>(
      "/api/vaults/infisical-discover",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  }

  public async startInfisicalCliLogin(input?: { apiUrl?: string }) {
    return localFetch<{ started: true; authUrl?: string }>("/api/vaults/infisical-cli-login", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    });
  }

  public async configureInfisicalCli(input: {
    projectId: string;
    environment: string;
    folder?: string;
  }) {
    return localFetch<{ configured: true; folder: string }>("/api/vaults/infisical-cli", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  public async listVaultPluginProposals() {
    const result = await localFetch<{ proposals: import("../types").PortalVaultPluginProposal[] }>("/api/vaults/plugin-proposals");
    return result.proposals;
  }

  public async decideVaultPluginProposal(id: string, decision: "approve" | "deny") {
    await localFetch(`/api/vaults/plugin-proposals/${encodeURIComponent(id)}/${decision}`, { method: "POST" });
  }

  public async configureInfisicalApi(input: {
    apiUrl?: string;
    projectId: string;
    environment: string;
    folder?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  }) {
    return localFetch<{ configured: true; authMode: "token" | "universal_auth"; folder: string }>(
      "/api/vaults/infisical-api",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
  }

  public readonly mode = "local" as const;
  private lastKnownProfileIds: string[] = [];
  private snapshotRouteUnsupported = false;

  public async loadSnapshot(): Promise<PortalSnapshot> {
    const failedSources: string[] = [];
    const recordFailure = (label: string) => {
      if (!failedSources.includes(label)) failedSources.push(label);
    };

    type LocalStatusRes = {
      version: string;
      host: string;
      port: number;
      nodeName?: string;
      platform?: string;
      transport?: string;
      settings?: { paused?: boolean; telemetryEnabled?: boolean; keepAwake?: boolean };
      paused?: boolean;
      keepAwake?: boolean;
      issues?: ProviderIssue[];
      detectedVaults?: Array<{ id: string; label: string; installed: boolean }>;
      detectedPayments?: import("../types").PortalDetectedPayment[];
      nodeOrder?: string[];
      peers?: Array<{
        id: string;
        name: string;
        url: string;
        transport: string;
        status: string;
        platform: string;
        version: string;
        lastSeenAt: string | null;
        hasAdminToken: boolean;
        profilesCount?: number;
        clientsCount?: number;
        vaultStates?: import("@hansonhub/contracts/provider-issues").LiveVault[];
      }>;
      runtimeWarning?: string;
      serviceUpdate?: import("../types").PortalNode["serviceUpdate"];
      loginService?: import("../types").PortalNode["loginService"];
      update?: { latestVersion: string | null; updateAvailable: boolean; releaseUrl: string | null } | null;
    };
    type LocalHubControlsRes = Pick<
      PortalHubControls,
      "agentAutoApprove" | "agentAutoApproveExpiresAt" | "headlessMode"
    >;
    type LocalProfileRow = {
      id: string;
      name: string;
      isProtected?: boolean;
      browseMode?: string;
      running?: boolean;
      groupSubdomains?: boolean;
      loginOrigin?: string;
      unmanaged?: boolean;
      browserKind?: string;
      fallback?: boolean;
      consoleErrors?: number;
      networkErrors?: number;
      recovery?: PortalProfile["recovery"];
      runtimeState?: PortalProfile["runtimeState"];
      streamMode?: PortalProfile["streamMode"];
      browserRunning?: boolean;
      watchHost?: string;
      headless?: boolean | null;
      tabCount?: number;
      autoLaunch?: boolean;
      stagingEnabled?: boolean;
    };
    type LocalClientRow = { id: string; name: string; tokenPrefix?: string; revokedAt: string | null };
    type LocalSnapshotBundle = {
      status: LocalStatusRes;
      hubControls: LocalHubControlsRes;
      profiles: LocalProfileRow[];
      clients: LocalClientRow[];
      policies: PortalOriginPolicy[];
      approvals: PortalApproval[];
      challenges?: PortalLiveChallenge[];
      visibilityNotices?: import("../types").PortalVisibilityNotice[];
      proposals?: PortalPolicyProposal[];
      settingProposals?: PortalSettingProposal[];
      blockedOrigins?: PortalBlockedOrigin[];
      auditLogs?: PortalAuditEvent[];
      auditCounts?: PortalAuditCounts;
      vaultPluginProposals?: import("../types").PortalVaultPluginProposal[];
    };

    let statusRes!: LocalStatusRes;
    let agentControls!: LocalHubControlsRes;
    let profilesRes!: { profiles: LocalProfileRow[] };
    let clientsRes!: { clients: LocalClientRow[] };
    let policiesRes!: { policies: PortalOriginPolicy[] };
    let approvalsRes!: { approvals: PortalApproval[] };
    let challengesRes!: { challenges: PortalLiveChallenge[] };
    let visibilityNoticesRes: import("../types").PortalVisibilityNotice[] = [];
    let proposalsRes!: { proposals: PortalPolicyProposal[] };
    let settingProposalsRes!: { proposals: PortalSettingProposal[] };
    let blockedRes!: { blockedOrigins: PortalBlockedOrigin[] };
    let auditRes!: { auditLogs: PortalAuditEvent[] };
    let auditCountsRes: PortalAuditCounts | undefined;
    let vaultPluginProposalsRes!: { proposals: import("../types").PortalVaultPluginProposal[] };

    let loadedAggregate = false;
    if (!this.snapshotRouteUnsupported) {
      try {
        const res = await fetch("/api/snapshot", {
          credentials: "same-origin",
          signal: AbortSignal.timeout(10_000),
          headers: { "Content-Type": "application/json" },
        });
        if (res.status === 404) {
          this.snapshotRouteUnsupported = true;
        } else if (res.ok) {
          const bundle = (await res.json()) as Partial<LocalSnapshotBundle> | null;
          if (bundle?.status && Array.isArray(bundle.profiles) && Array.isArray(bundle.clients)) {
            statusRes = bundle.status;
            agentControls = bundle.hubControls ?? {
              agentAutoApprove: false,
              agentAutoApproveExpiresAt: null,
              headlessMode: true,
            };
            profilesRes = { profiles: bundle.profiles };
            clientsRes = { clients: bundle.clients };
            policiesRes = { policies: bundle.policies ?? [] };
            approvalsRes = { approvals: bundle.approvals ?? [] };
            challengesRes = { challenges: bundle.challenges ?? [] };
            visibilityNoticesRes = Array.isArray(bundle.visibilityNotices) ? bundle.visibilityNotices : [];
            proposalsRes = { proposals: bundle.proposals ?? [] };
            settingProposalsRes = { proposals: bundle.settingProposals ?? [] };
            blockedRes = { blockedOrigins: bundle.blockedOrigins ?? [] };
            auditRes = { auditLogs: bundle.auditLogs ?? [] };
            auditCountsRes = bundle.auditCounts;
            vaultPluginProposalsRes = { proposals: bundle.vaultPluginProposals ?? [] };
            loadedAggregate = true;
          }
        }
      } catch {
        // Fall through to per-endpoint requests (preserves compatibility with legacy daemons and mocks).
      }
    }

    if (!loadedAggregate) {
      [
        statusRes,
        agentControls,
        profilesRes,
        clientsRes,
        policiesRes,
        approvalsRes,
        challengesRes,
        proposalsRes,
        settingProposalsRes,
        blockedRes,
        auditRes,
        vaultPluginProposalsRes,
      ] = await Promise.all([
        localFetch<LocalStatusRes>("/api/status"),
        localFetch<LocalHubControlsRes>("/api/hub-controls"),
        localFetch<{ profiles: LocalProfileRow[] }>("/api/profiles"),
        localFetch<{ clients: LocalClientRow[] }>("/api/clients"),
        localFetch<{ policies: PortalOriginPolicy[] }>("/api/policies?activeOnly=false"),
        localFetch<{ approvals: PortalApproval[] }>("/api/approvals"),
        localFetch<{ challenges: PortalLiveChallenge[] }>("/api/challenges").catch(() => {
          recordFailure("live challenges");
          return { challenges: [] };
        }),
        localFetch<{ proposals: PortalPolicyProposal[] }>("/api/policy-proposals").catch(() => {
          recordFailure("policy requests");
          return { proposals: [] };
        }),
        localFetch<{ proposals: PortalSettingProposal[] }>("/api/setting-proposals").catch(() => {
          recordFailure("setting requests");
          return { proposals: [] };
        }),
        localFetch<{ blockedOrigins: PortalBlockedOrigin[] }>(
          "/api/blocked-origins?includeTrackers=1"
        ).catch(() => ({ blockedOrigins: [] })),
        localFetch<{ auditLogs: PortalAuditEvent[] }>("/api/privacy/audit?limit=100").catch(() => ({ auditLogs: [] })),
        localFetch<{ proposals: import("../types").PortalVaultPluginProposal[] }>("/api/vaults/plugin-proposals").catch(
          () => ({ proposals: [] }),
        ),
      ]);
    }

    let guest = {displayName:"Local Guest Operator",username:"localhost"};
    try {
      const saved=JSON.parse(localStorage.getItem("hansonhub.operator")??"null");
      if(typeof saved?.displayName==="string"&&typeof saved.username==="string")guest=saved;
    }catch { /* Offline storage can be unavailable. */ }
    const endpoint = `http://${statusRes.host}:${statusRes.port}/mcp`;

    const profiles: PortalProfile[] = (profilesRes.profiles ?? []).map((p) => ({
      id: p.id,
      nodeId: "local-node",
      name: p.name,
      groupSubdomains:p.groupSubdomains,
      loginOrigin:p.loginOrigin,
      local:{unmanaged:!!p.unmanaged, browserKind:p.browserKind, fallback:p.fallback,
        consoleErrors:p.consoleErrors ?? 0, networkErrors:p.networkErrors ?? 0},
      recovery:p.recovery,
      runtimeState: p.runtimeState,
      watchHost: p.watchHost,
      headless: !p.unmanaged && !p.isProtected && (p.running || p.browserRunning) ? p.headless ?? undefined : undefined,
      tabCount: p.tabCount,
      browserRunning: Boolean(p.running || p.browserRunning),
      streamMode: p.streamMode ?? null,
      healthStatus: p.recovery?.paused ? "needs_reauth" : p.running || p.browserRunning ? "unknown" : "browser_stopped",
      isProtected: p.isProtected,
      browseMode: p.browseMode,
      autoLaunch: p.autoLaunch === true,
      stagingEnabled: p.stagingEnabled === true,
    }));

    const clients: PortalClient[] = (clientsRes.clients ?? []).map((c) => ({
      id: c.id,
      nodeId: "local-node",
      name: c.name,
      tokenPrefix: c.tokenPrefix,
      revokedAt: c.revokedAt,
    }));

    // Keep expired grants reviewable without resurfacing revoked clients or policies.
    const activeClientIds = new Set(clients.filter((client) => !client.revokedAt).map((client) => client.id));
    const policies = (policiesRes.policies ?? [])
      .filter((policy) => !policy.revokedAt && activeClientIds.has(policy.clientId))
      .map((policy) => ({ ...policy, nodeId: "local-node" }));

    const audit = (auditRes.auditLogs ?? []).map((event) => ({ ...event, nodeId: "local-node" }));
    this.lastKnownProfileIds = profiles.map((p) => p.id);

    const keepAwake = (statusRes.settings?.keepAwake ?? statusRes.keepAwake) === true;
    const hubControls: PortalHubControls = {
      agentAutoApprove: agentControls.agentAutoApprove === true,
      agentAutoApproveExpiresAt: agentControls.agentAutoApproveExpiresAt ?? null,
      autoLaunch: profiles.some((p) => p.autoLaunch === true),
      headlessMode: agentControls.headlessMode !== false,
      fileStaging: profiles.some((p) => p.stagingEnabled === true),
      keepAwake,
    };

    return {
      status: {
        connected: true,
        mode: "local",
        version: statusRes.version,
        endpoint,
        paused: (statusRes.paused ?? statusRes.settings?.paused) === true,
        telemetryEnabled: statusRes.settings?.telemetryEnabled === true,
        planTier: "local",
        detectedVaults: statusRes.detectedVaults,
        detectedPayments: statusRes.detectedPayments,
        runtimeWarning: statusRes.runtimeWarning,
        notificationSyncWarning:
          failedSources.length === 0
            ? null
            : failedSources.length === 1 && failedSources[0] === "live challenges"
              ? "Live alerts unavailable — retrying."
              : "Sync delayed — retrying.",
        update: statusRes.update ?? null,
      },
      hubControls,
      auth: {
        requiresSignIn: false,
        email: null,
        env: "prod",
        googleEnabled: false,
        githubEnabled: false,
      },
      account: {
        id: "local-guest",
        email: null,
        displayName: guest.displayName,
        username: guest.username,
        providers: [],
        hasPassword: false,
        createdAt: null,
      },
      subscription: {
        active: false,
        status: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        pauseResumesAt: null,
      },
      waitlist: [],
      usageAnalytics: buildAnalyticsFromAudit(audit, 14),
      nodes: (() => {
        const rawNodes: import("../types").PortalNode[] = [
          {
            id: "local-node",
            name: statusRes.nodeName || "This device (Guest Mode)",
            issues: statusRes.issues,
            platform: statusRes.platform || "local",
            daemonVersion: statusRes.version,
            serviceUpdate: statusRes.serviceUpdate,
            status: (statusRes.paused ?? statusRes.settings?.paused) ? "paused" : "online",
            transport: statusRes.transport || "local",
            lastSeenAt: new Date().toISOString(),
            ...(statusRes.loginService ? { loginService: statusRes.loginService } : {}),
            keepAwake,
            profilesCount: profiles.length,
            clientsCount: activeClientIds.size,
          },
          ...(statusRes.peers ?? []).map((peer) => ({
            id: `peer:${peer.id}`,
            name: peer.name,
            platform: peer.platform || "unknown",
            daemonVersion: peer.version || "",
            status: peer.status,
            transport: peer.transport,
            lastSeenAt: peer.lastSeenAt,
            isPeer: true,
            peerUrl: peer.url,
            profilesCount: peer.profilesCount,
            clientsCount: peer.clientsCount,
            hasAdminToken: peer.hasAdminToken,
            ...(peer.vaultStates ? { vaultStates: peer.vaultStates } : {}),
          })),
        ];
        const savedOrder = statusRes.nodeOrder ?? [];
        if (savedOrder.length > 0) {
          const rankMap = new Map<string, number>();
          savedOrder.forEach((id, idx) => rankMap.set(id, idx));
          rawNodes.sort((a, b) => {
            const ra = rankMap.get(a.id) ?? 1000;
            const rb = rankMap.get(b.id) ?? 1000;
            return ra - rb;
          });
        }
        return rawNodes.map((node, idx) => ({ ...node, priority: idx + 1 }));
      })(),
      profiles,
      profileDomains: [],
      clients,
      policies,
      approvals: (approvalsRes.approvals ?? []).map((a) => ({ ...a, nodeId: a.nodeId ?? "local-node" })),
      challenges: (challengesRes.challenges ?? []).map((ch) => ({ ...ch, nodeId: ch.nodeId ?? "local-node" })),
      visibilityNotices: visibilityNoticesRes,
      vaultPluginProposals: vaultPluginProposalsRes.proposals ?? [],
      proposals: (proposalsRes.proposals ?? []).map((pr) => ({ ...pr, nodeId: "local-node" })),
      settingProposals: (settingProposalsRes.proposals ?? []).map((sp) => ({
        ...sp,
        nodeId: sp.nodeId ?? "local-node",
      })),
      blockedOrigins: (blockedRes.blockedOrigins ?? []).map((b) => ({
        ...b,
        nodeId: b.nodeId ?? "local-node",
      })),
      audit,
      ...(auditCountsRes ? { auditCounts: auditCountsRes } : {}),
    };
  }

  public async setPaused(paused: boolean): Promise<void> {
    await localFetch("/api/pause", {
      method: "POST",
      body: JSON.stringify({ paused }),
    });
  }

  public async setTelemetryEnabled(enabled: boolean): Promise<void> {
    await localFetch("/api/privacy/settings", {
      method: "PATCH",
      body: JSON.stringify({ telemetryEnabled: enabled }),
    });
  }

  public async discoverProfiles() {
    const {profiles} = await localFetch<{profiles: import("../types").LocalProfileChoice[]}>("/api/profiles/discover");
    return profiles;
  }

  public async attachProfile(choice: import("../types").LocalProfileChoice) {
    await localFetch("/api/profiles/attach", {
      method: "POST",
      body: JSON.stringify({
        name: choice.name,
        ...(choice.cdpUrl ? { cdpUrl: choice.cdpUrl } : {}),
        ...(choice.userDataDir ? { userDataDir: choice.userDataDir } : {}),
        ...(choice.profileDirectory ? { profileDirectory: choice.profileDirectory } : {}),
        isProtected: true,
      }),
    });
  }

  public async renameProfile(id:string, name:string) {
    await localFetch("/api/profiles/" + encodeURIComponent(id), {method:"PATCH", body:JSON.stringify({name})});
  }

  public async deleteProfile(id:string) {
    await localFetch("/api/profiles/" + encodeURIComponent(id), {method:"DELETE"});
  }

  public async createProfile(name: string): Promise<void> {
    await localFetch("/api/profiles", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  }

  public async addLocalPeer(input: {
    name: string;
    url: string;
    transport?: "tailscale" | "tunnel" | "lan";
    adminToken?: string;
  }): Promise<void> {
    await localFetch("/api/peers", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  public async removeLocalPeer(peerId: string): Promise<void> {
    const cleanId = peerId.startsWith("peer:") ? peerId.slice(5) : peerId;
    await localFetch(`/api/peers/${encodeURIComponent(cleanId)}`, {
      method: "DELETE",
    });
  }

  public async setNodePriorities(nodeIds: string[]): Promise<void> {
    await localFetch("/api/nodes/order", {
      method: "PUT",
      body: JSON.stringify({ nodeIds }),
    });
  }

  public async createClient(name: string): Promise<{ token?: string }> {
    const res = await localFetch<{ token?: string }>("/api/clients", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    return { token: res.token };
  }

  public async updateAccountProfile(input: { displayName: string; username: string }): Promise<void> {
    localStorage.setItem("hansonhub.operator", JSON.stringify(input));
  }

  public async revokeClient(clientId: string): Promise<void> {
    await localFetch(`/api/clients/${encodeURIComponent(clientId)}`, {
      method: "DELETE",
    });
  }

  public async listPresets() {
    const { presets } = await localFetch<{ presets: CompanionPreset[] }>("/api/companion-presets");
    return presets;
  }

  public async applyPreset({ clientIds, profileId, preset, interactMode }: PresetSelection) {
    await localFetch("/api/policies/apply-preset", {
      method: "POST",
      body: JSON.stringify({
        clientIds, profileId, presetId: preset.id, interactMode,
        readAllowed: true, companionInteractMode: "deny",
      }),
    });
  }

  public async addReviewedSite(input: import("../types").ReviewedSite) {
    if (input.targets.some((target) => target.nodeId !== "local-node")) throw new Error("Select this device.");
    await localFetch("/api/policies/add-site", { method: "POST", body: JSON.stringify(input) });
  }

  public async grantOrigin(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
  }): Promise<void> {
    await localFetch("/api/policies", {
      method: "POST",
      body: JSON.stringify({
        clientId: params.clientId,
        profileId: params.profileId,
        origin: params.origin,
        readAllowed: params.interactMode !== "deny",
        interactMode: params.interactMode,
        ...(params.actionRules !== undefined ? { actionRules: params.actionRules } : {}),
      }),
    });
  }

  /* Partially update an existing local policy tier to preserve action rules and expiry. */
  public async updatePolicyTier(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
    existingPolicyId?: string;
  }): Promise<void> {
    if (params.existingPolicyId) {
      try {
        await localFetch(`/api/policies/${encodeURIComponent(params.existingPolicyId)}`, {
          method: "PATCH",
          body: JSON.stringify({
            interactMode: params.interactMode,
            readAllowed: params.interactMode !== "deny",
            ...(params.actionRules !== undefined ? { actionRules: params.actionRules } : {}),
          }),
        });
        return;
      } catch (err) {
        if (!(err instanceof LocalFetchError) || (err.status !== 404 && err.status !== 405)) {
          throw err;
        }
      }
    }
    await this.grantOrigin(params);
  }

  public async revokePolicy(policyId: string): Promise<void> {
    await localFetch(`/api/policies/${encodeURIComponent(policyId)}`, { method: "DELETE" });
  }

  public async convertPolicyScope(params: {
    nodeId?: string;
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): Promise<void> {
    await localFetch("/api/policies/convert-scope", {
      method: "POST",
      body: JSON.stringify({
        profileId: params.profileId,
        fromOrigin: params.fromOrigin,
        toOrigin: params.toOrigin,
        ...(params.clientIds ? { clientIds: params.clientIds } : {}),
      }),
    });
  }

  public async decideApproval(approvalId: string, decision: "approved" | "denied", remember?: boolean): Promise<void> {
    const verb = remember ? "remember" : decision === "approved" ? "approve" : "deny";
    await localFetch(`/api/approvals/${encodeURIComponent(approvalId)}/${verb}`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  public async decideProposal(
    proposalId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier
  ): Promise<void> {
    const verb = decision === "approved" ? "approve" : "deny";
    await localFetch(`/api/policy-proposals/${encodeURIComponent(proposalId)}/${verb}`, {
      method: "POST",
      body: JSON.stringify(grantedTier ? { grantedTier } : {}),
    });
  }

  public async decideSettingProposal(
    proposalId: string,
    decision: "approved" | "denied"
  ): Promise<void> {
    const verb = decision === "approved" ? "approve" : "deny";
    await localFetch(`/api/setting-proposals/${encodeURIComponent(proposalId)}/${verb}`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  public async setHubControls(patch: Partial<PortalHubControls>): Promise<void> {
    const tasks: Array<Promise<void>> = [];
    const { agentAutoApprove, agentAutoApproveExpiresAt, headlessMode } = patch;
    if (
      agentAutoApprove !== undefined ||
      agentAutoApproveExpiresAt !== undefined ||
      headlessMode !== undefined
    ) {
      tasks.push(localFetch<void>("/api/hub-controls", {
        method: "PATCH",
        body: JSON.stringify({ agentAutoApprove, agentAutoApproveExpiresAt, headlessMode }),
      }));
    }
    if (patch.autoLaunch !== undefined || patch.fileStaging !== undefined) {
      for (const profileId of this.lastKnownProfileIds) {
        tasks.push(
          this.setProfileControls("local-node", profileId, {
            autoLaunch: patch.autoLaunch,
            stagingEnabled: patch.fileStaging,
          })
        );
      }
    }
    if (patch.keepAwake !== undefined) {
      tasks.push(this.setNodeKeepAwake("local-node", patch.keepAwake));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  public async setProfileControls(
    _nodeId: string | undefined,
    profileId: string,
    patch: { autoLaunch?: boolean; stagingEnabled?: boolean }
  ): Promise<void> {
    await localFetch(`/api/profiles/${encodeURIComponent(profileId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  public async setNodeKeepAwake(_nodeId: string, keepAwake: boolean): Promise<void> {
    await localFetch("/api/privacy/settings", {
      method: "PATCH",
      body: JSON.stringify({ keepAwake }),
    });
  }

  public async loadAuditPage(options: PortalAuditPageOptions = {}): Promise<PortalAuditPageResult> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
    const params = new URLSearchParams();
    params.set("limit", String(safeLimit));
    if (options.cursor?.ts) {
      params.set("beforeTs", options.cursor.ts);
      if (options.cursor.id) {
        params.set("beforeId", options.cursor.id);
      }
    }
    if (options.filter && options.filter !== "all") {
      params.set("decision", options.filter);
    }
    const res = await localFetch<{
      auditLogs?: PortalAuditEvent[];
      nextCursor?: { ts: string; id: string } | null;
      hasMore?: boolean;
    }>(`/api/privacy/audit?${params.toString()}`, {
      method: "GET",
      signal: options.signal,
    });
    const entries = (res.auditLogs ?? []).map((event) => ({ ...event, nodeId: "local-node" }));
    return {
      entries,
      nextCursor: res.nextCursor ?? null,
      hasMore: Boolean(res.hasMore),
    };
  }

  public async exportPrivacyData(): Promise<unknown> {
    return localFetch("/api/privacy/export");
  }

  public async purgeOrResetData(): Promise<void> {
    await localFetch("/api/privacy/reset", {
      method: "POST",
      body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
    });
  }
}
