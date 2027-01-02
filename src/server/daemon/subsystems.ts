import type { DaemonUpdateRequest, ServiceUpdateSnapshot } from "@hansonhub/contracts/relay-protocol";
import { sweepAllExpiredStagingProfiles } from "../../browser/staging";
import { TakeoverFrameWindow } from "@hansonhub/contracts/relay-protocol";
import {
  CloudSyncCoordinator,
  NodeRelayClient,
  type CloudCoordinatorStatus,
} from "../../cloud/index.ts";
import { resolveControls } from "../../contracts/controls";
import {
  SafeIdentifierSchema,
  formatLoopbackUrl,
  type CloudConfig,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type RelayConfig,
  type RelayStatusSummary,
} from "../../contracts/index.ts";
import {
  readLocalConfig,
  resolveKeychainBackend,
  type KeepAwakeController,
  type KeychainBackend,
} from "../../core/index.ts";
import { createAdminApiHandler, type AdminApiHandler } from "../admin-api.ts";
import { dispatchApprovalWebhook } from "../approval-webhook.ts";
import { logDaemonEvent, rotateDaemonLogIfNeeded } from "../daemon-log";
import type { LocalNotificationEventBus } from "../event-bus";
import {
  baseSecurityHeaders,
  buildAdminSessionCookie,
  constantTimeTokenEquals,
  isAllowedLoopbackHostHeader,
  jsonResponse,
} from "../http.ts";
import type { IdleAutoUpdater } from "../idle-updater.ts";
import {
  createMcpHttpHandler,
  isRelayCatalogListenRequest,
  type McpHttpHandler,
} from "../mcp-http.ts";
import { runtimeWarning, type RuntimeHealth } from "../runtime-health";
import type { ProfileLifecycleGate } from "../takeover-guard.ts";
import type { VaultHealthMonitor } from "../vault-health-monitor";
import type { VaultSetupEnrollment } from "../vault-setup";
import { IdleRssWatchdog } from "../watchdog.ts";
import { createRelayTakeoverDispatcher } from "./relay-dispatch.ts";
import {
  createRelayTakeoverStreamBridge,
  type LocalTakeoverWsData,
  type TakeoverStreamTicketStore,
} from "./takeover-stream.ts";

export interface DaemonMcpDeps {
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  homeDir: string;
  host: string;
  port: number;
  version: string;
  env: NodeJS.ProcessEnv;
  approvalWebhookUrl: string | null;
  webhookFetchImpl?: typeof fetch;
  health: RuntimeHealth;
  eventBus: LocalNotificationEventBus;
  getStartedAt: () => string | null;
  getVaultHealth: () => VaultHealthMonitor | undefined;
  getRelayStatus: () => RelayStatusSummary;
  getCloudSyncStatus: () => CloudCoordinatorStatus | null;
  nudgeCloudSync: () => void;
}

export function createDaemonMcpHandler(deps: DaemonMcpDeps): McpHttpHandler {
  return createMcpHttpHandler({
    store: deps.store,
    policy: deps.policy,
    browser: deps.browser,
    homeDir: deps.homeDir,
    dashboardBaseUrl: formatLoopbackUrl(deps.host, deps.port),
    trustedElicitationClients: new Set(
      deps.env.HANSONHUB_TRUSTED_ELICITATION_CLIENTS?.split(",").map((id) => id.trim()),
    ),
    onPendingRequestCreated: () => {
      deps.eventBus.publish("proposal");
      deps.nudgeCloudSync();
    },
    getVaultHealth: () => deps.getVaultHealth()?.snapshot() ?? [],
    getDiagnosticsContext: () => {
      const relayStatus = deps.getRelayStatus();
      const cloudStatus = deps.getCloudSyncStatus();
      return {
        daemonVersion: deps.version,
        runtimeHealth: () => deps.health.sample(deps.store),
        nodeId: cloudStatus?.nodeId ?? relayStatus.nodeId,
        startedAt: deps.getStartedAt(),
        relayStatus,
        cloudSync: cloudStatus
          ? {
              enabled: cloudStatus.enabled,
              running: cloudStatus.running,
              nodeId: cloudStatus.nodeId,
              lastSyncedAt: cloudStatus.lastSyncedAt,
              lastError: cloudStatus.lastError,
              syncGap: cloudStatus.syncGap,
              syncGapHint: cloudStatus.syncGapHint,
            }
          : null,
      };
    },
    onApprovalCreated: (approval) => {
      deps.eventBus.publish("approval");
      deps.nudgeCloudSync();
      if (!deps.approvalWebhookUrl) {
        return;
      }
      void dispatchApprovalWebhook({
        webhookUrl: deps.approvalWebhookUrl,
        approval,
        fetchImpl: deps.webhookFetchImpl,
      });
    },
  });
}

export interface DaemonRelayDeps {
  homeDir: string;
  port: number;
  version: string;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  eventBus: LocalNotificationEventBus;
  relayConfig: RelayConfig;
  keychainBackend?: KeychainBackend;
  vaultSetupEnrollment?: VaultSetupEnrollment;
  lifecycleGate: ProfileLifecycleGate;
  getMcpHandler: () => McpHttpHandler | null;
  isRelayActive: () => boolean;
  getVaultHealth: () => VaultHealthMonitor | undefined;
  refreshVaultHealth: () => Promise<void>;
  connectBitwarden: (input: { email?: string; password: string }, current: () => boolean) => Promise<void>;
  getServiceUpdate?: () => ServiceUpdateSnapshot | undefined;
  onRelayConnected?: () => void;
  triggerDaemonUpdate: (source: "local" | "relay", target?: string, current?: () => boolean, request?: DaemonUpdateRequest) => Promise<unknown>;
  nudgeCloudSync: (delayMs?: number) => void;
  trackInFlight: <T>(fn: () => Promise<T>, options?: { countsAsActivity?: boolean }) => Promise<T>;
}

export async function createDaemonRelayClient(deps: DaemonRelayDeps): Promise<NodeRelayClient> {
  // Forward tunneled MCP frames straight into the local MCP handler so bearer auth,
  // trusted relay OAuth identity, origin policies, tab ownership, and write approvals remain strictly local.
  let relayDisconnects = 0;
  let outageStartedAt = 0;
  const { loginServiceState } = await import("../../cli/service");
  const loginService = loginServiceState({ homeDir: deps.homeDir, port: deps.port });
  const streamBridge = createRelayTakeoverStreamBridge(deps.store, deps.browser);

  return new NodeRelayClient({
    daemonVersion: deps.version,
    config: deps.relayConfig,
    onConnected: () => {
      if (!deps.isRelayActive()) return;
      deps.onRelayConnected?.();
    },
    onStatusChange: (relayStatus) => {
      if (!deps.isRelayActive()) return; // Intentional daemon shutdown.
      deps.nudgeCloudSync(0);
      const { state } = relayStatus;
      if (state === "disconnected" || state === "error") {
        if (relayDisconnects === 0) outageStartedAt = Date.now();
        logDaemonEvent(deps.homeDir, {
          level: state === "error" ? "error" : "warn",
          event: state === "error" ? "relay.error" : "relay.disconnected",
          attempt: ++relayDisconnects,
        });
      } else if (state === "connected" && relayDisconnects > 0) {
        // Every retry passes through "connecting" before recovery.
        logDaemonEvent(deps.homeDir, {
          level: "info",
          event: "relay.connected",
          attempt: relayDisconnects,
          durationMs: Math.max(0, Date.now() - outageStartedAt),
        });
        relayDisconnects = 0;
      }
    },
    dispatchLocalMcp: async (request, relayConnectionGeneration) => {
      const dispatch = async (): Promise<Response> => {
        const mcpHandler = deps.getMcpHandler();
        if (!mcpHandler) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "MCP handler unavailable" } },
            503,
          );
        }
        return mcpHandler.handleRequest(request, {
          trustedRelayOAuth: true,
          relayConnectionGeneration,
        });
      };
      // A leased notification listener does not perform work or own a browser.
      // Counting it as busy would make the idle watchdog and updater starvation-prone.
      return isRelayCatalogListenRequest(request) ? dispatch() : deps.trackInFlight(dispatch);
    },
    dispatchTakeover: createRelayTakeoverDispatcher({
      homeDir: deps.homeDir,
      store: deps.store,
      policy: deps.policy,
      browser: deps.browser,
      eventBus: deps.eventBus,
      relayConfig: deps.relayConfig,
      keychainBackend: deps.keychainBackend,
      vaultSetupEnrollment: deps.vaultSetupEnrollment,
      lifecycleGate: deps.lifecycleGate,
      getVaultHealth: deps.getVaultHealth,
      refreshVaultHealth: deps.refreshVaultHealth,
      connectBitwarden: deps.connectBitwarden,
      getServiceUpdate: deps.getServiceUpdate,
      triggerDaemonUpdate: deps.triggerDaemonUpdate,
      nudgeCloudSync: () => deps.nudgeCloudSync(),
      trackInFlight: deps.trackInFlight,
      loginService,
    }),
    ...streamBridge,
  });
}

export interface DaemonCloudSyncDeps {
  credentials: { config: CloudConfig; accessToken: string };
  hasRelayConfig: boolean;
  homeDir: string;
  version: string;
  env: NodeJS.ProcessEnv;
  keychainBackend?: KeychainBackend;
  store: IStateStore;
  browser: IBrowserRuntime;
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  getRelayStatus: () => RelayStatusSummary;
  getRelayClient: () => NodeRelayClient | null;
  getVaultHealth: () => VaultHealthMonitor | undefined;
  syncKeepAwake: () => void;
}

export function createDaemonCloudSync(deps: DaemonCloudSyncDeps): CloudSyncCoordinator {
  // Opt-in control-plane metadata sync, blocked companion sync, & remote policy/approval reconciliation.
  const configuredNodeName = readLocalConfig(deps.homeDir).nodeName;
  return new CloudSyncCoordinator({
    config: deps.credentials.config,
    ...(configuredNodeName ? { nodeName: configuredNodeName } : {}),
    isRelayConnected: () => !deps.hasRelayConfig || deps.getRelayStatus().state === "connected",
    accessToken: deps.credentials.accessToken,
    store: deps.store,
    browser: deps.browser,
    homeDir: deps.homeDir,
    daemonVersion: deps.version,
    intervalMs: deps.intervalMs,
    fetchImpl: deps.fetchImpl,
    getBlockedOrigins: () => deps.browser.listBlockedOrigins?.({ includeTrackers: true }) ?? [],
    getVaultHealth: () => deps.getVaultHealth()?.snapshot() ?? [],
    getPaymentHealth: () => deps.getVaultHealth()?.paymentSnapshot() ?? [],
    onRemotePauseChange: () => {
      deps.syncKeepAwake();
    },
    onRemoteKeepAwakeChange: () => {
      deps.syncKeepAwake();
    },
    onSecretRotated: async (newSecret) => {
      // Persist the rotated secret before rotating the live relay socket so a failed
      // keychain write never leaves the relay silently diverged from persisted credentials.
      const backend = deps.keychainBackend ?? resolveKeychainBackend(deps.homeDir, deps.env);
      backend.setSecret("relaySecret", newSecret);
      deps.getRelayClient()?.replacePairingSecret(newSecret);
    },
  });
}

export interface DaemonAdminDeps {
  loginSignal: AbortSignal;
  homeDir: string;
  version: string;
  instanceId: string;
  host: string;
  getPort: () => number;
  getStartedAt: () => string;
  adminToken: string;
  dashboardSessionSecret: string;
  store: IStateStore;
  browser: IBrowserRuntime;
  vaultSetupEnrollment?: VaultSetupEnrollment;
  lifecycleGate: ProfileLifecycleGate;
  eventBus: LocalNotificationEventBus;
  health: RuntimeHealth;
  keepAwake: KeepAwakeController;
  getRelayStatus: () => RelayStatusSummary;
  getCloudSyncStatus: () => CloudCoordinatorStatus | null;
  getVaultHealth: () => VaultHealthMonitor | undefined;
  getIdleUpdater: () => IdleAutoUpdater | null;
  refreshVaultHealth: () => Promise<void>;
  connectBitwarden: (input: { email?: string; password: string }, current: () => boolean) => Promise<void>;
  getServiceUpdate?: () => ServiceUpdateSnapshot | undefined;
  triggerDaemonUpdate: (target?: string, request?: DaemonUpdateRequest) => Promise<{
    ok: boolean;
    status: string;
    currentVersion: string;
    latestVersion: string | null;
    installSource: string;
    updateCommand: string;
    message: string;
    restarting: boolean;
  }>;
  issueTakeoverStreamTicket: (profileId: string) => {
    streamTicket: string;
    streamPath: string;
    wsInput: true;
    wsProbe: true;
  };
  nudgeCloudSync: () => void;
  syncKeepAwake: () => void;
  onRequestStop: (stopOpts?: { stopBrowsers?: boolean }) => Promise<void>;
}

export function createDaemonAdminHandler(deps: DaemonAdminDeps): AdminApiHandler {
  return createAdminApiHandler({
    loginSignal: deps.loginSignal,
    homeDir: deps.homeDir,
    version: deps.version,
    instanceId: deps.instanceId,
    getHost: () => deps.host,
    getPort: deps.getPort,
    getStartedAt: deps.getStartedAt,
    getAdminToken: () => deps.adminToken,
    getDashboardSessionSecret: () => deps.dashboardSessionSecret,
    store: deps.store,
    browser: deps.browser,
    getRelayStatus: deps.getRelayStatus,
    vaultSetupEnrollment: deps.vaultSetupEnrollment,
    refreshVaultHealth: deps.refreshVaultHealth,
    bitwardenSession: deps.connectBitwarden,
    getVaultHealth: () => deps.getVaultHealth()?.snapshot() ?? [],
    getPaymentHealth: () => deps.getVaultHealth()?.paymentSnapshot() ?? [],
    getKeepAwakeStatus: () => deps.keepAwake.getStatus(),
    getRuntimeWarning: () => runtimeWarning(deps.health.sample(deps.store)),
    getServiceUpdate: deps.getServiceUpdate,
    getUpdateStatus: () => deps.getIdleUpdater()?.getStatus() ?? null,
    triggerDaemonUpdate: deps.triggerDaemonUpdate,
    lifecycleGate: deps.lifecycleGate,
    eventBus: deps.eventBus,
    issueTakeoverStreamTicket: deps.issueTakeoverStreamTicket,
    onPendingRequestCreated: deps.nudgeCloudSync,
    onKeepAwakeChange: () => {
      if (deps.store.controls) {
        const target = deps.store.getKeepAwake() ? "always" : "off";
        const { revision, controls } = deps.store.controls.read();
        if (resolveControls(controls).keepAwake !== target) {
          deps.store.controls.save(revision, {
            ...controls,
            node: { ...controls.node, keepAwake: target },
          });
          return;
        }
      }
      deps.syncKeepAwake();
    },
    onPauseChange: deps.syncKeepAwake,
    getCloudSyncStatus: () => {
      const status = deps.getCloudSyncStatus();
      return status && { syncGap: status.syncGap, syncGapHint: status.syncGapHint };
    },
    onRequestStop: deps.onRequestStop,
  });
}

export interface DaemonWatchdogDeps {
  homeDir: string;
  store: IStateStore;
  health: RuntimeHealth;
  thresholdBytes?: number;
  hardThresholdBytes?: number;
  minIdleDurationMs?: number;
  hardMinIdleDurationMs?: number;
  checkIntervalMs?: number;
  getRssBytes?: () => number;
  getLastActivityAt: () => number;
  isIdle: () => boolean;
  getMcpHandler: () => McpHttpHandler | null;
  onWatchdogRestart: () => Promise<void>;
}

export function createDaemonRssWatchdog(deps: DaemonWatchdogDeps): IdleRssWatchdog {
  deps.health.sweep();
  const recent = deps.store.runtimeCounts?.();
  // Survives both supervisor and standalone restarts. Hard pressure still wins.
  const recycleAfter = recent?.lastRestart
    ? Date.parse(recent.lastRestart) +
      Math.min(30, 5 * 2 ** (recent.watchdogRestartsLastHour - 1)) * 60_000
    : 0;

  return new IdleRssWatchdog({
    recycleAfter,
    onCheck: (bytes) => deps.health.sweep(bytes),
    thresholdBytes: deps.thresholdBytes,
    hardThresholdBytes: deps.hardThresholdBytes,
    minIdleDurationMs: deps.minIdleDurationMs,
    hardMinIdleDurationMs: deps.hardMinIdleDurationMs,
    checkIntervalMs: deps.checkIntervalMs,
    getRssBytes: deps.getRssBytes,
    getLastActivityAt: deps.getLastActivityAt,
    isIdle: deps.isIdle,
    onIdleMaintenance: () => {
      void deps.getMcpHandler()?.evictIdleSessions().catch(() => undefined);
      deps.store.pruneExpiredRequests?.();
      deps.store.checkpointWal?.();
      rotateDaemonLogIfNeeded(deps.homeDir);
    },
    onTrigger: async (rssBytes, { thresholdBytes, memoryUsage }, meta) => {
      // Local service log only: numeric process-memory metrics, not page data or telemetry.
      console.warn(
        JSON.stringify({
          event: "daemon.watchdog.restart",
          timestamp: new Date().toISOString(),
          rssBytes,
          thresholdBytes,
          hardThresholdBytes: meta?.hardThresholdBytes,
          idleForMs: meta?.idleForMs,
          triggerReason: meta?.triggerReason,
          rssLast15m: deps.health.rssLast15m,
          memoryUsage,
        }),
      );
      deps.store.appendAudit({
        action: "daemon.watchdog.restart",
        decision: "allow",
        reasonCode: "IDLE_RSS_THRESHOLD",
      });
      await deps.onWatchdogRestart();
    },
  });
}

export function handleTakeoverWsUpgrade(
  request: Request,
  server: { upgrade: (req: Request, opts: { data: LocalTakeoverWsData }) => boolean },
  allowedHosts: ReadonlySet<string>,
  streamTickets: TakeoverStreamTicketStore,
): Response | undefined {
  const hostHeader = request.headers.get("host");
  if (!isAllowedLoopbackHostHeader(hostHeader, allowedHosts)) {
    return jsonResponse({ error: { code: "FORBIDDEN", message: "Forbidden Host header" } }, 403);
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Invalid URL" } }, 400);
  }
  const match = /^\/api\/profiles\/([^/]+)\/takeover\/stream$/.exec(url.pathname);
  if (!match) {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Not found" } }, 404);
  }
  const decoded = SafeIdentifierSchema.safeParse(decodeURIComponent(match[1]!));
  const ticket = url.searchParams.get("ticket")?.trim() ?? "";
  if (!decoded.success || !ticket || !streamTickets.consume(ticket, decoded.data)) {
    return jsonResponse(
      { error: { code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" } },
      401,
    );
  }
  const upgraded = server.upgrade(request, {
    data: {
      profileId: decoded.data,
      frames: new TakeoverFrameWindow(),
      unsub: null,
    },
  });
  if (upgraded) return undefined;
  return jsonResponse(
    { error: { code: "INTERNAL_ERROR", message: "WebSocket upgrade failed" } },
    500,
  );
}

export async function recoverDaemonOnBoot(
  homeDir: string,
  store: IStateStore,
  browser: IBrowserRuntime,
): Promise<void> {
  rotateDaemonLogIfNeeded(homeDir);
  try {
    await browser.cleanupStaleLocks?.();
  } catch {
    logDaemonEvent(homeDir, {
      level: "warn",
      event: "daemon.recovered",
      reasonCode: "LOCK_INSPECTION_FAILED",
    });
  }
  try {
    const clearedPauses = store.recovery?.clearOrphanedPauses() ?? [];
    if (clearedPauses.length > 0) {
      logDaemonEvent(homeDir, {
        level: "info",
        event: "daemon.recovered",
        reasonCode: "ORPHANED_PAUSES_CLEARED",
      });
    }
  } catch {
    // Non-fatal; interrupted-write recovery remains intact.
  }
  store.pruneExpiredRequests?.(14);
  try {
    sweepAllExpiredStagingProfiles(homeDir);
  } catch {
    // Keep startup staging sweep non-fatal to daemon boot.
  }
}

export function startDaemonPruneTimer(
  homeDir: string,
  store: IStateStore,
  pruneIntervalMs: number,
  getMcpHandler: () => McpHttpHandler | null,
): ReturnType<typeof setInterval> | null {
  if (!store.pruneExpiredRequests) {
    return null;
  }
  const timer = setInterval(() => {
    try {
      store.pruneExpiredRequests?.(14);
    } catch {
      // Keep background retention sweeps non-fatal to the live daemon.
    }
    try {
      sweepAllExpiredStagingProfiles(homeDir);
    } catch {
      // Keep inactive-profile staging sweep non-fatal.
    }
    void getMcpHandler()?.evictIdleSessions().catch(() => undefined);
    rotateDaemonLogIfNeeded(homeDir);
  }, pruneIntervalMs);
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as NodeJS.Timeout).unref();
  }
  return timer;
}

export function handleDashboardBootstrapRedirect(
  url: URL,
  adminToken: string,
  dashboardSessionSecret: string,
  store: IStateStore,
): Response {
  const bootstrapToken = url.searchParams.get("token") ?? "";
  const headers = baseSecurityHeaders({
    Location: "/",
    "Cache-Control": "no-store",
  });

  if (constantTimeTokenEquals(bootstrapToken.trim(), adminToken)) {
    const vaultSetup = url.searchParams.get("vaultSetup");
    if (
      vaultSetup &&
      /^(1password|bitwarden|infisical|infisical-direct|keepassxc)$/.test(vaultSetup)
    ) {
      headers.set("Location", `/?vaultSetup=${vaultSetup}#account`);
    }
    headers.set("Set-Cookie", buildAdminSessionCookie(dashboardSessionSecret));
    store.appendAudit({
      action: "admin.auth.bootstrap",
      decision: "allow",
      reasonCode: "OK",
    });
  } else {
    store.appendAudit({
      action: "admin.auth.bootstrap",
      decision: "deny",
      reasonCode: "UNAUTHORIZED",
    });
  }

  return new Response(null, { status: 302, headers });
}
