import crypto from "node:crypto";
import path from "node:path";
import packageJson from "../../package.json";
import { unlockBitwarden } from "../browser/vault/bitwarden-unlock";
import { managedService } from "../cli/service-release";
import type { DaemonUpdateRequest } from "@hansonhub/contracts/relay-protocol";
import { ServiceUpdate, validateUpdateIdentity } from "./service-update";
import { clearEnableIntent, enableManagedStartup, readEnableIntent, startupFacts, type StartupFacts } from "./managed-startup";
import { deviceId, resolveUpdateLane } from "./update-lane";
import { checkForUpdates, type UpdateCheckResult } from "../cli/update.ts";
import {
  resolveCloudSyncCredentials,
  type CloudCoordinatorStatus,
  type CloudSyncCoordinator,
  type NodeRelayClient,
} from "../cloud/index.ts";
import { resolveControls } from "../contracts/controls";
import {
  HANSON_DEFAULT_HOST,
  HANSON_DEFAULT_PORT,
  createDisabledRelayStatus,
  parseRelayConfig,
  type CloudConfig,
  type IBrowserRuntime,
  type IDaemonServer,
  type IPolicyEvaluator,
  type IStateStore,
  type RelayConfig,
  type RelayStatusSummary,
} from "../contracts/index.ts";
import {
  KeepAwakeController,
  mergeConfigIntoEnv,
  parseAllowedHostsList,
  parseApprovalWebhookUrl,
  resolveKeychainBackend,
  type KeychainBackend,
} from "../core/index.ts";
import type { AdminApiHandler } from "./admin-api.ts";
import { LocalNotificationEventBus } from "./event-bus";
import {
  assertLoopbackHost,
  constantTimeTokenEquals,
  isAllowedLoopbackHostHeader,
  jsonResponse,
  serveDashboardStatic,
} from "./http.ts";
import { IdleAutoUpdater, daemonUpdateGuidance } from "./idle-updater.ts";
import type { McpHttpHandler } from "./mcp-http.ts";
import { RuntimeHealth } from "./runtime-health";
import { ProfileLifecycleGate } from "./takeover-guard.ts";
import { VaultHealthMonitor } from "./vault-health-monitor";
import { VaultSetupEnrollment } from "./vault-setup";
import { boundedShutdown, type IdleRssWatchdog } from "./watchdog.ts";
import {
  PASSIVE_POLLING_GET_PATHS,
  ensureAdminToken,
  removeDaemonState,
  writeDaemonState,
  type DaemonServerOptions,
  type DaemonStopReason,
} from "./daemon/state.ts";
import {
  TakeoverStreamTicketStore,
  createLocalTakeoverWebSocketHandlers,
  type LocalTakeoverWsData,
} from "./daemon/takeover-stream.ts";
import {
  createDaemonAdminHandler,
  createDaemonCloudSync,
  createDaemonMcpHandler,
  createDaemonRelayClient,
  createDaemonRssWatchdog,
  handleDashboardBootstrapRedirect,
  handleTakeoverWsUpgrade,
  recoverDaemonOnBoot,
  startDaemonPruneTimer,
} from "./daemon/subsystems.ts";

export const DAEMON_VERSION: string = packageJson.version;
export const DEFAULT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type { DaemonServerOptions, DaemonStopReason } from "./daemon/state.ts";

/**
 * Local loopback HTTP daemon hosting the Streamable HTTP MCP endpoint (/mcp),
 * Admin REST API (/api/*), and static local Guest Dashboard (/).
 */
export class DaemonServer implements IDaemonServer {
  public readonly host: string;
  public readonly homeDir: string;
  public readonly adminToken: string;
  // Regenerated per daemon process so a leaked dashboard cookie dies with the daemon.
  private readonly dashboardSessionSecret = crypto.randomBytes(32).toString("hex");
  // Non-secret per-boot ID persisted to 0600 daemon.json and echoed on /api/health.
  private readonly instanceId = crypto.randomBytes(16).toString("hex");

  private readonly configuredPort: number;
  private readonly store: IStateStore;
  private readonly policy: IPolicyEvaluator;
  private readonly browser: IBrowserRuntime;
  private readonly version: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly keychainBackend?: KeychainBackend;
  private readonly relayConfig: RelayConfig | null;
  private readonly cloudSyncCredentials: { config: CloudConfig; accessToken: string } | null;
  private readonly cloudSyncIntervalMs?: number;
  private readonly cloudFetchImpl?: typeof fetch;
  private readonly approvalWebhookUrl: string | null;
  private readonly webhookFetchImpl?: typeof fetch;
  private readonly allowedHosts: ReadonlySet<string>;
  private readonly onRequestStopHook?: (options?: {
    stopBrowsers?: boolean;
    reason?: DaemonStopReason;
  }) => Promise<void>;

  private boundPort: number;
  private startedAt: string | null = null;
  private bunServer: ReturnType<typeof Bun.serve<LocalTakeoverWsData>> | null = null;
  private readonly streamTickets: TakeoverStreamTicketStore;
  private mcpHandler: McpHttpHandler | null = null;
  private adminHandler: AdminApiHandler | null = null;
  private relayClient: NodeRelayClient | null = null;
  private cloudSyncCoordinator: CloudSyncCoordinator | null = null;
  private rssWatchdog: IdleRssWatchdog | null = null;
  private loginLifetime = new AbortController();
  private serviceUpdate?: ServiceUpdate;
  private idleUpdater: IdleAutoUpdater | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private readonly keepAwake = new KeepAwakeController();
  private readonly lifecycleGate = new ProfileLifecycleGate();
  private readonly eventBus = new LocalNotificationEventBus();
  private inFlightRequests = 0;
  private readonly health: RuntimeHealth;
  private lastActivityAt = Date.now();
  private readonly enableRssWatchdog: boolean;
  private readonly rssWatchdogThresholdBytes?: number;
  private readonly rssWatchdogHardThresholdBytes?: number;
  private readonly rssWatchdogMinIdleDurationMs?: number;
  private readonly rssWatchdogHardMinIdleDurationMs?: number;
  private readonly rssWatchdogIntervalMs?: number;
  private readonly getRssBytes?: () => number;
  private readonly enableAutoUpdater: boolean;
  private readonly autoUpdateIntervalMs?: number;
  private readonly autoUpdateInitialDelayMs?: number;
  private readonly checkForUpdatesImpl?: () => Promise<UpdateCheckResult>;
  private readonly pruneIntervalMs: number;
  private stoppingPromise: Promise<void> | null = null;
  private vaultHealth: VaultHealthMonitor | undefined;
  private updatingBitwarden = false;
  private activeJob = false;
  private unwatchControls?: () => void;

  constructor(options: DaemonServerOptions) {
    // Reject non-loopback hosts immediately before allocating any server resources.
    this.host = assertLoopbackHost(options.host ?? HANSON_DEFAULT_HOST);
    this.configuredPort = options.port ?? HANSON_DEFAULT_PORT;
    this.boundPort = this.configuredPort;
    this.homeDir = path.resolve(options.homeDir);
    this.health = new RuntimeHealth(this.homeDir);
    this.store = options.store;
    this.policy = options.policy;
    this.browser = options.browser;
    this.streamTickets = new TakeoverStreamTicketStore(this.store, this.browser);
    this.version = options.version ?? DAEMON_VERSION;
    this.env = options.env ?? process.env;
    this.keychainBackend = options.keychainBackend;

    // Merge local config.json + OS Keychain values when env vars are unset (0 keychain prompts in Guest Mode).
    const effectiveEnv = mergeConfigIntoEnv(this.homeDir, this.env, this.keychainBackend);

    // Stay 100% offline in Guest Mode when relayConfig is unset and HANSONHUB_RELAY_URL is absent.
    this.relayConfig =
      options.relayConfig !== undefined ? options.relayConfig : parseRelayConfig(effectiveEnv);
    this.cloudSyncCredentials = resolveCloudSyncCredentials(effectiveEnv);
    this.cloudSyncIntervalMs = options.cloudSyncIntervalMs;
    this.cloudFetchImpl = options.cloudFetchImpl;

    const rawWebhookUrl =
      options.approvalWebhookUrl !== undefined
        ? (options.approvalWebhookUrl ?? "").trim()
        : (effectiveEnv.HANSONHUB_APPROVAL_WEBHOOK_URL ?? "").trim();
    this.approvalWebhookUrl = rawWebhookUrl.length > 0 ? parseApprovalWebhookUrl(rawWebhookUrl) : null;
    this.webhookFetchImpl = options.webhookFetchImpl;

    // Opt-in extra Host header allowlist for local reverse proxies (such as Tailscale Serve).
    if (options.allowedHosts !== undefined) {
      const joined = options.allowedHosts.map((h) => h.trim()).filter(Boolean).join(",");
      this.allowedHosts = new Set(joined.length > 0 ? parseAllowedHostsList(joined) : []);
    } else {
      const rawAllowedHosts = (effectiveEnv.HANSONHUB_ALLOWED_HOSTS ?? "").trim();
      this.allowedHosts = new Set(
        rawAllowedHosts.length > 0 ? parseAllowedHostsList(rawAllowedHosts) : [],
      );
    }

    this.onRequestStopHook = options.onRequestStop;
    this.enableRssWatchdog = options.enableRssWatchdog ?? true;
    this.rssWatchdogThresholdBytes = options.rssWatchdogThresholdBytes;
    this.rssWatchdogHardThresholdBytes = options.rssWatchdogHardThresholdBytes;
    this.rssWatchdogMinIdleDurationMs = options.rssWatchdogMinIdleDurationMs;
    this.rssWatchdogHardMinIdleDurationMs = options.rssWatchdogHardMinIdleDurationMs;
    this.rssWatchdogIntervalMs = options.rssWatchdogIntervalMs;
    this.getRssBytes = options.getRssBytes;
    // Skip outbound update checks on ephemeral port 0 (test daemons) unless explicitly enabled.
    // Background auto-install is permanently disabled (notify-only per Principle #4).
    this.enableAutoUpdater = options.enableAutoUpdater ?? this.configuredPort !== 0;
    const rawAutoInstall = (effectiveEnv.HANSONHUB_AUTO_UPDATE ?? "").trim().toLowerCase();
    if (options.autoUpdateInstall === true || rawAutoInstall === "1" || rawAutoInstall === "true") {
      console.warn(
        "[hansonhub] HANSONHUB_AUTO_UPDATE / autoUpdateInstall is disabled (notify-only mode). Run `hansonhub update` explicitly.",
      );
    }
    this.autoUpdateIntervalMs = options.autoUpdateIntervalMs;
    this.autoUpdateInitialDelayMs = options.autoUpdateInitialDelayMs;
    this.checkForUpdatesImpl = options.checkForUpdatesImpl;
    this.pruneIntervalMs = Math.max(10, Math.floor(options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS));
    this.adminToken = ensureAdminToken(this.homeDir, options.adminToken);
  }

  public get port(): number {
    return this.boundPort;
  }

  private async connectBitwarden(
    input: { email?: string; password: string },
    current: () => boolean,
  ): Promise<void> {
    if (this.updatingBitwarden) throw new Error("Bitwarden setup is already running.");
    this.updatingBitwarden = true;
    try {
      const backend = this.keychainBackend ?? resolveKeychainBackend(this.homeDir, this.env);
      await unlockBitwarden(this.homeDir, backend, input, current);
    } finally {
      this.updatingBitwarden = false;
    }
  }

  private async refreshVaultHealth(): Promise<void> {
    await this.vaultHealth?.refreshAfterChange();
    this.cloudSyncCoordinator?.nudgeSync(0);
  }

  public getRelayStatus(): RelayStatusSummary {
    return this.relayClient ? this.relayClient.getStatus() : createDisabledRelayStatus();
  }

  public getCloudSyncStatus(): CloudCoordinatorStatus | null {
    return this.cloudSyncCoordinator ? this.cloudSyncCoordinator.getStatus() : null;
  }

  private syncKeepAwake(): void {
    const state = this.store.controls?.read().controls;
    const resolved = state && resolveControls(state);
    const mode = resolved?.keepAwake;
    const hasExplicitAwake = Boolean(
      state?.hub.keepAwake || state?.hub.awake || state?.node.keepAwake || state?.node.awake,
    );
    if (hasExplicitAwake) {
      const legacyKeepAwake = mode !== "off";
      if (this.store.getKeepAwake() !== legacyKeepAwake) {
        this.store.setKeepAwake(legacyKeepAwake);
      }
    }
    const enabled =
      mode === "always" ||
      (mode === "running" && this.activeJob) ||
      (!hasExplicitAwake && this.store.getKeepAwake());
    this.keepAwake.sync(enabled, this.store.getPaused());
  }

  public async start(): Promise<void> {
    if (this.bunServer) {
      return;
    }
    await recoverDaemonOnBoot(this.homeDir, this.store, this.browser);

    this.browser.onActivity = (active) => {
      this.activeJob = active;
      this.lastActivityAt = Date.now();
      this.syncKeepAwake();
    };
    this.unwatchControls = this.store.controls?.subscribe(() => this.syncKeepAwake());
    this.startedAt = new Date().toISOString();
    this.pruneTimer = startDaemonPruneTimer(
      this.homeDir,
      this.store,
      this.pruneIntervalMs,
      () => this.mcpHandler,
    );
    this.syncKeepAwake();

    this.bunServer = Bun.serve<LocalTakeoverWsData>({
      hostname: this.host,
      port: this.configuredPort,
      // Prevent Bun's 10s default idleTimeout from prematurely aborting SSE `/api/events`
      // or long-running local MCP calls (e.g. 15s navigate / 30s wait).
      idleTimeout: 120,
      fetch: (request, server) => this.handleServerFetch(request, server),
      websocket: createLocalTakeoverWebSocketHandlers(this.browser),
    });

    this.boundPort = this.bunServer.port ?? this.configuredPort;

    this.mcpHandler = createDaemonMcpHandler({
      store: this.store,
      policy: this.policy,
      browser: this.browser,
      homeDir: this.homeDir,
      host: this.host,
      port: this.boundPort,
      version: this.version,
      env: this.env,
      approvalWebhookUrl: this.approvalWebhookUrl,
      webhookFetchImpl: this.webhookFetchImpl,
      health: this.health,
      eventBus: this.eventBus,
      getStartedAt: () => this.startedAt,
      getVaultHealth: () => this.vaultHealth,
      getRelayStatus: () => this.getRelayStatus(),
      getCloudSyncStatus: () => this.getCloudSyncStatus(),
      nudgeCloudSync: () => this.cloudSyncCoordinator?.nudgeSync(),
    });

    this.serviceUpdate = new ServiceUpdate(this.homeDir,
      () => Boolean(this.onRequestStopHook && !this.store.getPaused() && managedService(this.homeDir,this.version) &&
        (!this.store.controls || resolveControls(this.store.controls.read().controls).autoUpdate)),
      () => this.isDaemonIdle() && this.store.listAgentTabs?.().length === 0 &&
        !this.store.listApprovals({status:"pending"}).length && !this.browser.listAuthChallenges?.().length,
      () => this.onRequestStopHook!({stopBrowsers:false, reason:"update"}),
      undefined, {
        identity: () => this.updateIdentity(),
        requiresRelayReconnect: () => Boolean(this.relayConfig || this.relayClient),
      });
    const getServiceUpdate = () => this.serviceUpdate?.snapshot(this.store.listAgentTabs?.().length ?? 0);
    const vaultSetupEnrollment = this.relayConfig
      ? new VaultSetupEnrollment(this.relayConfig.nodeId)
      : undefined;
    if (this.relayConfig) {
      this.relayClient = await createDaemonRelayClient({
        homeDir: this.homeDir,
        port: this.boundPort,
        version: this.version,
        store: this.store,
        policy: this.policy,
        browser: this.browser,
        eventBus: this.eventBus,
        relayConfig: this.relayConfig,
        keychainBackend: this.keychainBackend,
        vaultSetupEnrollment,
        lifecycleGate: this.lifecycleGate,
        getMcpHandler: () => this.mcpHandler,
        isRelayActive: () => this.relayClient !== null,
        getVaultHealth: () => this.vaultHealth,
        refreshVaultHealth: () => this.refreshVaultHealth(),
        connectBitwarden: (input, current) => this.connectBitwarden(input, current),
        getServiceUpdate,
        onRelayConnected: () => this.serviceUpdate?.confirmRelayConnected(),
        triggerDaemonUpdate: (source, target, current, request) => this.triggerDaemonUpdate(source, target, current, request),
        nudgeCloudSync: (delayMs) => this.cloudSyncCoordinator?.nudgeSync(delayMs),
        trackInFlight: (fn, opts) => this.trackInFlight(fn, opts),
      });
      this.relayClient.start();
    }

    this.vaultHealth = new VaultHealthMonitor(this.homeDir);
    this.vaultHealth.start();

    if (this.cloudSyncCredentials) {
      this.cloudSyncCoordinator = createDaemonCloudSync({
        credentials: this.cloudSyncCredentials,
        hasRelayConfig: Boolean(this.relayConfig),
        homeDir: this.homeDir,
        version: this.version,
        env: this.env,
        keychainBackend: this.keychainBackend,
        store: this.store,
        browser: this.browser,
        intervalMs: this.cloudSyncIntervalMs,
        fetchImpl: this.cloudFetchImpl,
        getRelayStatus: () => this.getRelayStatus(),
        getRelayClient: () => this.relayClient,
        getVaultHealth: () => this.vaultHealth,
        syncKeepAwake: () => this.syncKeepAwake(),
      });
      this.cloudSyncCoordinator.start();
    }

    // Wire pending-request notifications unconditionally so both local SSE (Guest Mode)
    // and optional Cloud Sync nudge fire instantaneously when approvals/challenges are created.
    this.browser.setPendingRequestHandler?.(() => {
      this.eventBus.publish("challenge");
      this.cloudSyncCoordinator?.nudgeSync();
    });

    if (this.loginLifetime.signal.aborted) this.loginLifetime = new AbortController();
    this.adminHandler = createDaemonAdminHandler({
      loginSignal: this.loginLifetime.signal,
      homeDir: this.homeDir,
      version: this.version,
      instanceId: this.instanceId,
      host: this.host,
      getPort: () => this.boundPort,
      getStartedAt: () => this.startedAt ?? new Date().toISOString(),
      adminToken: this.adminToken,
      dashboardSessionSecret: this.dashboardSessionSecret,
      store: this.store,
      browser: this.browser,
      vaultSetupEnrollment,
      lifecycleGate: this.lifecycleGate,
      eventBus: this.eventBus,
      health: this.health,
      keepAwake: this.keepAwake,
      getRelayStatus: () => this.getRelayStatus(),
      getCloudSyncStatus: () => this.getCloudSyncStatus(),
      getVaultHealth: () => this.vaultHealth,
      getIdleUpdater: () => this.idleUpdater,
      getServiceUpdate,
      refreshVaultHealth: () => this.refreshVaultHealth(),
      connectBitwarden: (input, current) => this.connectBitwarden(input, current),
      triggerDaemonUpdate: (target, request) => this.triggerDaemonUpdate("local", target, undefined, request),
      issueTakeoverStreamTicket: (profileId) => this.streamTickets.issue(profileId),
      nudgeCloudSync: () => this.cloudSyncCoordinator?.nudgeSync(),
      syncKeepAwake: () => this.syncKeepAwake(),
      onRequestStop: (stopOpts) =>
        this.onRequestStopHook
          ? this.onRequestStopHook({ ...stopOpts, reason: "operator" })
          : this.stop({ stopBrowsers: stopOpts?.stopBrowsers ?? false }),
    });

    if (this.enableRssWatchdog) {
      this.rssWatchdog = createDaemonRssWatchdog({
        homeDir: this.homeDir,
        store: this.store,
        health: this.health,
        thresholdBytes: this.rssWatchdogThresholdBytes,
        hardThresholdBytes: this.rssWatchdogHardThresholdBytes,
        minIdleDurationMs: this.rssWatchdogMinIdleDurationMs,
        hardMinIdleDurationMs: this.rssWatchdogHardMinIdleDurationMs,
        checkIntervalMs: this.rssWatchdogIntervalMs,
        getRssBytes: this.getRssBytes,
        getLastActivityAt: () => this.lastActivityAt,
        isIdle: () => this.isDaemonIdle(),
        getMcpHandler: () => this.mcpHandler,
        onWatchdogRestart: async () => {
          // Preserve detached Chromium processes AND durable agent tabs across idle memory recycle.
          if (this.onRequestStopHook) {
            await this.onRequestStopHook({ stopBrowsers: false, reason: "watchdog" });
          } else {
            await this.stop({ stopBrowsers: false, reason: "watchdog" });
          }
        },
      });
      this.rssWatchdog.start();
    }

    if (this.enableAutoUpdater) {
      this.idleUpdater = new IdleAutoUpdater({
        currentVersion: this.version,
        autoInstall: false,
        isAutoInstallEnabled: () => false,
        isGuestMode: () => !this.relayConfig && !this.cloudSyncCredentials,
        isUpdateChecksEnabled: () =>
          this.store.controls ? resolveControls(this.store.controls.read().controls).autoUpdate : true,
        checkIntervalMs: this.autoUpdateIntervalMs,
        initialDelayMs: this.autoUpdateInitialDelayMs,
        checkImpl: this.checkForUpdatesImpl,
        isIdle: () => this.isDaemonIdle(),
      });
      this.idleUpdater.start();
    }

    writeDaemonState(this.homeDir, {
      pid: process.pid,
      host: this.host,
      port: this.boundPort,
      startedAt: this.startedAt,
      version: this.version,
      homeDir: this.homeDir,
      instanceId: this.instanceId,
    });
    this.serviceUpdate?.ready(this.version);
    void this.resumeEnableIntent().catch(() => undefined);
  }

  private async whenIdle() {
    while (!this.stoppingPromise && !(this.isDaemonIdle() && this.store.listAgentTabs?.().length === 0)) await Bun.sleep(3000);
  }

  public async stop(options?: { stopBrowsers?: boolean; reason?: DaemonStopReason }): Promise<void> {
    if (this.stoppingPromise) {
      return this.stoppingPromise;
    }

    this.serviceUpdate?.stop();
    const preserveTabs = options?.reason === "update" || options?.reason === "watchdog" || options?.reason === "signal";

    this.stoppingPromise = (async () => {
      try {
        this.loginLifetime.abort();
        this.vaultHealth?.stop();
        this.vaultHealth = undefined;
        if (this.pruneTimer !== null) {
          clearInterval(this.pruneTimer);
          this.pruneTimer = null;
        }
        if (this.rssWatchdog) {
          this.rssWatchdog.stop();
          this.rssWatchdog = null;
        }
        if (this.idleUpdater) {
          this.idleUpdater.stop();
          this.idleUpdater = null;
        }
        this.browser.setPendingRequestHandler?.(undefined);
        this.eventBus.closeAll();
        if (this.cloudSyncCoordinator) {
          this.cloudSyncCoordinator.stop();
          this.cloudSyncCoordinator = null;
        }
        if (this.relayClient) {
          const relay = this.relayClient;
          this.relayClient = null;
          relay.stop();
        }
        if (this.mcpHandler) {
          await boundedShutdown(this.mcpHandler.closeAll());
          this.mcpHandler = null;
        }
        if (this.bunServer) {
          this.bunServer.stop(true);
          this.bunServer = null;
        }
        this.adminHandler = null;
        if (options?.stopBrowsers) {
          const activeIds = await this.browser.listActiveProfileIds();
          await Promise.allSettled(
            activeIds.map((profileId) => this.browser.stopProfileBrowser(profileId)),
          );
        } else {
          // Default shutdown detaches CDP clients cleanly while keeping Chromium browsers alive.
          // On idle memory recycle (watchdog), also preserve open agent tabs & SQLite ownership rows.
          await boundedShutdown(
            this.browser.detachAll(preserveTabs ? { preserveTabs: true } : undefined),
          );
        }
      } finally {
        removeDaemonState(this.homeDir, this.instanceId);
        this.unwatchControls?.();
        this.browser.onActivity = undefined;
        this.keepAwake.release();
        this.stoppingPromise = null;
      }
    })();

    return this.stoppingPromise;
  }

  private isDaemonIdle(): boolean {
    return (
      this.inFlightRequests === 0 &&
      !this.activeJob &&
      !(this.browser.hasActiveTakeover?.() ?? false) &&
      !(this.browser.hasActiveBackgroundWork?.() ?? false)
    );
  }

  private async trackInFlight<T>(
    fn: () => Promise<T>,
    options?: { countsAsActivity?: boolean },
  ): Promise<T> {
    const countsAsActivity = options?.countsAsActivity !== false;
    if (countsAsActivity) this.lastActivityAt = Date.now();
    this.inFlightRequests += 1;
    try {
      return await fn();
    } finally {
      this.inFlightRequests = Math.max(0, this.inFlightRequests - 1);
      if (countsAsActivity) this.lastActivityAt = Date.now();
    }
  }

  private isPassivePollingRequest(request: Request): boolean {
    if (request.method.toUpperCase() !== "GET") return false;
    try {
      return PASSIVE_POLLING_GET_PATHS.has(new URL(request.url).pathname);
    } catch {
      return false;
    }
  }

  private async handleServerFetch(
    request: Request,
    server: { upgrade: (req: Request, opts: { data: LocalTakeoverWsData }) => boolean },
  ): Promise<Response | undefined> {
    if (
      request.method.toUpperCase() === "GET" &&
      request.headers.get("upgrade")?.toLowerCase() === "websocket"
    ) {
      return handleTakeoverWsUpgrade(request, server, this.allowedHosts, this.streamTickets);
    }
    return this.handleFetch(request);
  }

  private async handleFetch(request: Request): Promise<Response> {
    // Long-lived local notification SSE streams must never hold inFlightRequests or defeat idle detection.
    if (request.method.toUpperCase() === "GET") {
      try {
        if (new URL(request.url).pathname === "/api/events") {
          return this.handleFetchInner(request);
        }
      } catch {
        // Fall through to standard request handling.
      }
    }
    return this.trackInFlight(() => this.handleFetchInner(request), {
      countsAsActivity: !this.isPassivePollingRequest(request),
    });
  }

  private async handleFetchInner(request: Request): Promise<Response> {
    // Reject non-loopback Host headers (unless explicitly allowlisted via allowedHosts)
    // on every route to defend against DNS rebinding.
    const hostHeader = request.headers.get("host");
    if (!isAllowedLoopbackHostHeader(hostHeader, this.allowedHosts)) {
      return jsonResponse({ error: { code: "FORBIDDEN", message: "Forbidden Host header" } }, 403);
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // Streamable HTTP MCP endpoint
    if (pathname === "/mcp") {
      if (!this.mcpHandler) {
        return jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "MCP handler unavailable" } },
          503,
        );
      }
      let trustedLocalClientId: string | undefined;
      const stdioClientHeader = request.headers.get("x-hansonhub-stdio-client-id")?.trim();
      const adminTokenHeader = request.headers.get("x-hansonhub-admin-token")?.trim();
      if (stdioClientHeader && adminTokenHeader && isAllowedLoopbackHostHeader(hostHeader)) {
        if (constantTimeTokenEquals(adminTokenHeader, this.adminToken)) {
          trustedLocalClientId = stdioClientHeader;
        }
      }
      return this.mcpHandler.handleRequest(
        request,
        trustedLocalClientId ? { trustedLocalClientId } : undefined,
      );
    }

    // Loopback Admin REST API
    if (pathname.startsWith("/api/")) {
      if (!this.adminHandler) {
        return jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "Admin API unavailable" } },
          503,
        );
      }
      return this.adminHandler.handleRequest(request, url);
    }

    // Bootstrap ?token=... redirect: exchange token into an HttpOnly cookie and strip from URL bar.
    if (
      (pathname === "/" || pathname === "/index.html") &&
      request.method.toUpperCase() === "GET" &&
      url.searchParams.get("token") !== null
    ) {
      return handleDashboardBootstrapRedirect(
        url,
        this.adminToken,
        this.dashboardSessionSecret,
        this.store,
      );
    }

    // Static local Guest Dashboard assets
    if (request.method.toUpperCase() === "GET") {
      const staticResponse = serveDashboardStatic(
        pathname,
        undefined,
        request.headers.get("accept-encoding"),
      );
      if (staticResponse) return staticResponse;
    }

    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "Not found" } }, 404);
  }

  private startupCache?: {at: number; facts: StartupFacts};
  private updateIdentity() {
    const lane = resolveUpdateLane(this.homeDir, this.relayConfig?.relayUrl, this.version);
    if (!this.startupCache || Date.now() - this.startupCache.at > 30_000) {
      this.startupCache = {at: Date.now(), facts: startupFacts(this.homeDir, this.boundPort, this.version)};
    }
    const status = this.idleUpdater?.getStatus();
    const fresh = status?.checkedAt && Date.now() - Date.parse(status.checkedAt) < 48 * 3600_000;
    return {installationId: this.relayConfig?.nodeId, deviceId: deviceId(), ...lane,
      serviceState: this.startupCache.facts.state, canEnableManaged: this.startupCache.facts.canEnable,
      latestVersion: lane.channel && fresh && status?.latestVersion ? status.latestVersion : undefined};
  }

  /** Continue a reviewed "enable managed startup + update" once the supervised service is up. */
  private async resumeEnableIntent() {
    const intent = readEnableIntent(this.homeDir);
    if (!intent || !this.serviceUpdate) return;
    clearEnableIntent(this.homeDir);
    const lane = resolveUpdateLane(this.homeDir, this.relayConfig?.relayUrl, this.version);
    if (!lane.channel || intent.expected !== this.version || intent.installationId !== this.relayConfig?.nodeId) return;
    const check = await (this.checkForUpdatesImpl?.() ?? checkForUpdates({ currentVersion: this.version, channel: lane.channel }));
    this.serviceUpdate.request(check, {targetVersion: intent.target, updateId: intent.updateId, installationId: intent.installationId,
      environment: lane.environment, channel: lane.channel, expectedVersion: intent.expected});
  }

  public async triggerDaemonUpdate(source: "local" | "relay" = "local", target?: string, current?: () => boolean, request?: DaemonUpdateRequest): Promise<{
    ok: boolean;
    status: string;
    currentVersion: string;
    latestVersion: string | null;
    installSource: string;
    updateCommand: string;
    message: string;
    restarting: boolean;
  }> {
    const lane = resolveUpdateLane(this.homeDir, this.relayConfig?.relayUrl, this.version);
    const check = await (this.checkForUpdatesImpl?.() ??
      checkForUpdates({ currentVersion: this.version, channel: lane.channel }));
    const enabling = request?.enableManaged && target && target === check.latestVersion && current?.() !== false && this.onRequestStopHook
      ? validateUpdateIdentity(check, this.updateIdentity(), request)
        ?? enableManagedStartup({home: this.homeDir, port: this.boundPort, version: this.version, request: {...request, targetVersion: target},
          restart: () => this.onRequestStopHook!({stopBrowsers:false, reason:"update"}), whenIdle: () => this.whenIdle()})
      : undefined;
    const result = (enabling ? {currentVersion: check.currentVersion, latestVersion: check.latestVersion, installSource:"managed", updateCommand:"", restarting:false, ...enabling}
      : target && target === check.latestVersion && current?.() !== false ? this.serviceUpdate?.request(check, request) : undefined)
      ?? daemonUpdateGuidance(check);
    this.store.appendAudit({
      action: source === "relay" ? "relay.daemon.update" : "admin.daemon.update",
      decision: result.ok ? "allow" : "deny",
      reasonCode: result.status.toUpperCase(),
    });
    return result;
  }
}
