import { parseVaultRequest } from "../browser/takeover-vault";
import { TakeoverFrameWindow, parseTakeoverMotionEvent } from "@hansonhub/contracts/relay-protocol";
import { unlockBitwarden } from "../browser/vault/bitwarden-unlock";
import { liveVaultStates, providerIssues } from "@hansonhub/contracts/provider-issues";
import { VaultPluginDecisionSchema } from "../contracts/vault-setup";
import { allowedVaultPluginScope, decideVaultPluginProposal, listVaultPluginProposals } from "../browser/vault-plugin-proposals";
import { bindScopedInfisicalKey, configureInfisicalApiProvider } from "../browser/credential-provider";
import { logDaemonEvent, rotateDaemonLogIfNeeded } from "./daemon-log";
import { checkForUpdates } from "../cli/update.ts";
import { VaultSetupEnrollment } from "./vault-setup";
import { resolveControls } from "../contracts/controls";
import { sweepAllExpiredStagingProfiles } from "../browser/staging";
import {
  TakeoverInputEventSchema,
  snapshotToStreamPacket,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverUnchangedFrame,
} from "../browser/takeover-session";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import packageJson from "../../package.json";
import {
  CloudSyncCoordinator,
  NodeRelayClient,
  resolveCloudSyncCredentials,
  type CloudCoordinatorStatus,
} from "../cloud/index.ts";
import {
  HansonError,
  SafeIdentifierSchema,
  HANSON_DEFAULT_HOST,
  HANSON_DEFAULT_PORT,
  createDisabledRelayStatus,
  formatLoopbackUrl,
  getAdminTokenPath,
  getDaemonStatePath,
  parseRelayConfig,
  type CloudConfig,
  type DaemonState,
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
  readLocalConfig,
  resolveKeychainBackend,
  type KeychainBackend,
} from "../core/index.ts";
import { createAdminApiHandler, type AdminApiHandler } from "./admin-api.ts";
import { LocalNotificationEventBus } from "./event-bus";
import { VaultHealthMonitor } from "./vault-health-monitor";
import { dispatchApprovalWebhook } from "./approval-webhook.ts";
import {
  assertLoopbackHost,
  baseSecurityHeaders,
  buildAdminSessionCookie,
  constantTimeTokenEquals,
  isAllowedLoopbackHostHeader,
  jsonResponse,
  serveDashboardStatic,
} from "./http.ts";
import { createMcpHttpHandler, isRelayCatalogListenRequest, type McpHttpHandler } from "./mcp-http.ts";
import { IdleAutoUpdater, daemonUpdateGuidance } from "./idle-updater.ts";
import {
  ProfileLifecycleGate,
  checkTakeoverDispatchFreshness,
  relayTakeoverFailure,
  takeoverOptionsSchema,
  validateTakeoverOrigin,
} from "./takeover-guard.ts";
import { RuntimeHealth, runtimeWarning } from "./runtime-health";
import { boundedShutdown, IdleRssWatchdog } from "./watchdog.ts";
import type { UpdateCheckResult } from "../cli/update.ts";

export const DAEMON_VERSION: string = packageJson.version;
export const DEFAULT_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type DaemonStopReason = "operator" | "watchdog" | "signal";

export interface DaemonServerOptions {
  homeDir: string;
  host?: string;
  port?: number;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  adminToken?: string;
  version?: string;
  env?: NodeJS.ProcessEnv;
  keychainBackend?: KeychainBackend;
  relayConfig?: RelayConfig | null;
  cloudSyncIntervalMs?: number;
  cloudFetchImpl?: typeof fetch;
  approvalWebhookUrl?: string | null;
  webhookFetchImpl?: typeof fetch;
  allowedHosts?: readonly string[];
  onRequestStop?: (options?: { stopBrowsers?: boolean; reason?: DaemonStopReason }) => Promise<void>;
  enableRssWatchdog?: boolean;
  rssWatchdogThresholdBytes?: number;
  rssWatchdogHardThresholdBytes?: number;
  rssWatchdogMinIdleDurationMs?: number;
  rssWatchdogHardMinIdleDurationMs?: number;
  rssWatchdogIntervalMs?: number;
  getRssBytes?: () => number;
  enableAutoUpdater?: boolean;
  autoUpdateInstall?: boolean;
  autoUpdateIntervalMs?: number;
  autoUpdateInitialDelayMs?: number;
  checkForUpdatesImpl?: () => Promise<UpdateCheckResult>;
  installUpdateImpl?: (latestVersion: string) => Promise<boolean>;
  pruneIntervalMs?: number;
}

/**
 * Load an existing admin bootstrap token or create and persist a new random token with 0600 mode.
 */
function ensureAdminToken(homeDir: string, explicitToken?: string): string {
  const provided = explicitToken?.trim();
  if (provided) {
    return provided;
  }

  fs.mkdirSync(homeDir, { recursive: true });
  const tokenPath = getAdminTokenPath(homeDir);

  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length > 0) {
      return existing;
    }
  }

  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(tokenPath, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  return generated;
}

/**
 * Atomically write daemon runtime state so CLI commands can discover the running loopback daemon.
 */
function writeDaemonState(homeDir: string, state: DaemonState): void {
  fs.mkdirSync(homeDir, { recursive: true });
  const statePath = getDaemonStatePath(homeDir);
  const tempPath = path.join(homeDir, `.daemon.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tempPath, statePath);
}

function removeDaemonState(homeDir: string, instanceId: string): void {
  const statePath = getDaemonStatePath(homeDir);
  if (fs.existsSync(statePath)) {
    try {
      if (JSON.parse(fs.readFileSync(statePath, "utf8")).instanceId === instanceId) fs.unlinkSync(statePath);
    } catch {
      // Ignore race if state file was already removed.
    }
  }
}

interface LocalTakeoverWsData {
  profileId: string;
  frames: TakeoverFrameWindow;
  unsub: (() => void) | null;
}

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
  private readonly takeoverStreamTickets = new Map<
    string,
    { profileId: string; sessionGen: number; expiresAt: number }
  >();
  private mcpHandler: McpHttpHandler | null = null;
  private adminHandler: AdminApiHandler | null = null;
  private relayClient: NodeRelayClient | null = null;
  private cloudSyncCoordinator: CloudSyncCoordinator | null = null;
  private rssWatchdog: IdleRssWatchdog | null = null;
  private loginLifetime = new AbortController();
  private idleUpdater: IdleAutoUpdater | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private readonly keepAwake = new KeepAwakeController();
  private readonly lifecycleGate = new ProfileLifecycleGate();
  private readonly eventBus = new LocalNotificationEventBus();
  private static readonly PASSIVE_POLLING_GET_PATHS = new Set([
    "/api/health",
    "/api/status",
    "/api/snapshot",
    "/api/peers",
    "/api/events",
    "/api/challenges",
    "/api/approvals",
    "/api/policies",
    "/api/policies/defaults",
    "/api/policy-cascade",
    "/api/clients",
    "/api/hub-controls",
    "/api/blocked-origins",
    "/api/companion-presets",
    "/api/vaults/keys",
    "/api/vaults/plugin-proposals",
    "/api/policy-proposals",
    "/api/setting-proposals",
    "/api/profiles",
    "/api/privacy/audit",
    "/api/controls",
  ]);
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
        rawAllowedHosts.length > 0 ? parseAllowedHostsList(rawAllowedHosts) : []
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
        "[hansonhub] HANSONHUB_AUTO_UPDATE / autoUpdateInstall is disabled (notify-only mode). Run `hansonhub update` explicitly."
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

  private updatingBitwarden = false;

  private async connectBitwarden(input: { email?: string; password: string }, current: () => boolean) {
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

  /** Return a secret-free relay status summary for diagnostics and /api/status. */
  public getRelayStatus(): RelayStatusSummary {
    return this.relayClient ? this.relayClient.getStatus() : createDisabledRelayStatus();
  }

  /** Return a secret-free cloud sync coordinator status summary. */
  public getCloudSyncStatus(): CloudCoordinatorStatus | null {
    return this.cloudSyncCoordinator ? this.cloudSyncCoordinator.getStatus() : null;
  }

  private activeJob=false;
  private unwatchControls?:()=>void;
  private syncKeepAwake(): void {
    const state=this.store.controls?.read().controls;
    const resolved=state && resolveControls(state);
    const mode=resolved?.keepAwake;
    const hasExplicitAwake=Boolean(state?.hub.keepAwake || state?.hub.awake || state?.node.keepAwake || state?.node.awake);
    if (hasExplicitAwake) {
      const legacyKeepAwake = mode !== "off";
      if (this.store.getKeepAwake() !== legacyKeepAwake) {
        this.store.setKeepAwake(legacyKeepAwake);
      }
    }
    const enabled=mode==="always" || (mode==="running" && this.activeJob) ||
      (!hasExplicitAwake && this.store.getKeepAwake());
    this.keepAwake.sync(enabled,this.store.getPaused());
  }

  public async start(): Promise<void> {
    if (this.bunServer) {
      return;
    }
    rotateDaemonLogIfNeeded(this.homeDir);

    try {
      await this.browser.cleanupStaleLocks?.();
    } catch {
      logDaemonEvent(this.homeDir, { level: "warn", event: "daemon.recovered", reasonCode: "LOCK_INSPECTION_FAILED" });
    }
    try {
      const clearedPauses = this.store.recovery?.clearOrphanedPauses() ?? [];
      if (clearedPauses.length > 0) {
        logDaemonEvent(this.homeDir, {
          level: "info",
          event: "daemon.recovered",
          reasonCode: "ORPHANED_PAUSES_CLEARED",
        });
      }
    } catch {
      // Non-fatal; interrupted-write recovery remains intact.
    }

    this.browser.onActivity = (active) => {
      this.activeJob = active;
      this.lastActivityAt = Date.now();
      this.syncKeepAwake();
    };
    this.unwatchControls=this.store.controls?.subscribe(()=>this.syncKeepAwake());
    this.startedAt = new Date().toISOString();
    this.store.pruneExpiredRequests?.(14);
    try {
      sweepAllExpiredStagingProfiles(this.homeDir);
    } catch {
      // Keep startup staging sweep non-fatal to daemon boot.
    }
    if (this.store.pruneExpiredRequests) {
      this.pruneTimer = setInterval(() => {
        try {
          this.store.pruneExpiredRequests?.(14);
        } catch {
          // Keep background retention sweeps non-fatal to the live daemon.
        }
        try {
          sweepAllExpiredStagingProfiles(this.homeDir);
        } catch {
          // Keep inactive-profile staging sweep non-fatal.
        }
        void this.mcpHandler?.evictIdleSessions().catch(() => undefined);
        rotateDaemonLogIfNeeded(this.homeDir);
      }, this.pruneIntervalMs);
      if (typeof this.pruneTimer === "object" && this.pruneTimer !== null && "unref" in this.pruneTimer) {
        (this.pruneTimer as NodeJS.Timeout).unref();
      }
    }
    this.syncKeepAwake();

    this.bunServer = Bun.serve<LocalTakeoverWsData>({
      hostname: this.host,
      port: this.configuredPort,
      // Prevent Bun's 10s default idleTimeout from prematurely aborting SSE `/api/events`
      // or long-running local MCP calls (e.g. 15s navigate / 30s wait).
      idleTimeout: 120,
      fetch: (request, server) => this.handleServerFetch(request, server),
      websocket: {
        open: (ws) => {
          const { profileId } = ws.data;
          const browserExt = this.browser as typeof this.browser & {
            subscribeTakeoverFrames?: (
              id: string,
              listener: (frame: TakeoverFrameSnapshot) => void,
              options?: { onClose?: () => void },
            ) => () => void;
          };
          if (!browserExt.subscribeTakeoverFrames) {
            ws.close(1011, "Streaming unavailable");
            return;
          }
          try {
            ws.data.unsub = browserExt.subscribeTakeoverFrames(
              profileId,
              (snap) => {
                ws.data.frames.push(snapshotToStreamPacket(snap).buffer, Date.now(), bytes => ws.sendBinary(bytes));
              },
              {
                onClose: () => {
                  ws.data.frames.clear();
                  try {
                    ws.close(1000, "Session ended");
                  } catch {
                    // Ignore already-closed WebSocket.
                  }
                },
              },
            );
          } catch {
            ws.close(1008, "Takeover stream forbidden");
          }
        },
        message: (ws, message) => {
          if ((typeof message === "string" ? message.length : message.byteLength) > 512) return;
          if (message === "ping") {
            ws.send("pong");
            return;
          }
          const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return;
          }
          if (!parsed || typeof parsed !== "object") {
            return;
          }
          const rec = parsed as Record<string, unknown>;
          if (rec.type === "input") {
            const event = parseTakeoverMotionEvent(rec.event);
            if (!event || !this.browser.sendTakeoverInput) return;
            const lockId =
              typeof rec.lockId === "string" && rec.lockId.length > 0 && rec.lockId.length <= 128
                ? rec.lockId
                : undefined;
            const sessionId =
              typeof rec.sessionId === "string" && rec.sessionId.length > 0 && rec.sessionId.length <= 128
                ? rec.sessionId
                : undefined;
            const inputEvent = event.type === "move" ? { ...event, buttons: event.buttons ?? 0 } : event;
            void this.browser
              .sendTakeoverInput(ws.data.profileId, inputEvent, {
                ...(lockId ? { lockId } : {}),
                ...(sessionId ? { sessionId } : {}),
              })
              .catch(() => {});
            return;
          }
          if (rec.type !== "ack") {
            return;
          }
          const browserExt = this.browser as typeof this.browser & {
            touchTakeoverViewer?: (id: string) => boolean;
            reportTakeoverViewerRtt?: (id: string, rttMs: number) => void;
          };
          const alive = browserExt.touchTakeoverViewer?.(ws.data.profileId) ?? true;
          if (!alive) {
            ws.close(1000, "Session ended");
            return;
          }
          const rttMs = ws.data.frames.ack(Date.now(), bytes => ws.sendBinary(bytes));
          if (rttMs !== undefined) browserExt.reportTakeoverViewerRtt?.(ws.data.profileId, rttMs);
        },
        close: (ws) => {
          ws.data.frames.clear();
          ws.data.unsub?.();
          ws.data.unsub = null;
        },
      },
    });

    this.boundPort = this.bunServer.port ?? this.configuredPort;
    const dashboardBaseUrl = formatLoopbackUrl(this.host, this.boundPort);

    this.mcpHandler = createMcpHttpHandler({
      store: this.store,
      policy: this.policy,
      browser: this.browser,
      homeDir: this.homeDir,
      dashboardBaseUrl,
      trustedElicitationClients: new Set(
        this.env.HANSONHUB_TRUSTED_ELICITATION_CLIENTS?.split(",").map((id) => id.trim())
      ),
      onPendingRequestCreated: () => {
        this.eventBus.publish("proposal");
        this.cloudSyncCoordinator?.nudgeSync();
      },
      getVaultHealth: () => this.vaultHealth?.snapshot() ?? [],
      getDiagnosticsContext: () => {
        const relayStatus = this.getRelayStatus();
        const cloudStatus = this.getCloudSyncStatus();
        return {
          daemonVersion: this.version,
          runtimeHealth: () => this.health.sample(this.store),
          nodeId: cloudStatus?.nodeId ?? relayStatus.nodeId,
          startedAt: this.startedAt,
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
        this.eventBus.publish("approval");
        this.cloudSyncCoordinator?.nudgeSync();
        if (!this.approvalWebhookUrl) {
          return;
        }
        void dispatchApprovalWebhook({
          webhookUrl: this.approvalWebhookUrl,
          approval,
          fetchImpl: this.webhookFetchImpl,
        });
      },
    });

    const vaultSetupEnrollment = this.relayConfig ? new VaultSetupEnrollment(this.relayConfig.nodeId) : undefined;
    if (this.relayConfig) {
      // Forward tunneled MCP frames straight into the local MCP handler so bearer auth,
      // trusted relay OAuth identity, origin policies, tab ownership, and write approvals remain strictly local.
      let relayDisconnects = 0;
      let outageStartedAt = 0;
      const { loginServiceState } = await import("../cli/service");
      const loginService = loginServiceState({ homeDir: this.homeDir, port: this.boundPort });
      this.relayClient = new NodeRelayClient({
        daemonVersion: this.version,
        config: this.relayConfig,
        onStatusChange: (relayStatus) => {
          if (!this.relayClient) return; // Intentional daemon shutdown.
          this.cloudSyncCoordinator?.nudgeSync(0);
          const { state } = relayStatus;
          if (state === "disconnected" || state === "error") {
            if (relayDisconnects === 0) outageStartedAt = Date.now();
            logDaemonEvent(this.homeDir, {
              level: state === "error" ? "error" : "warn",
              event: state === "error" ? "relay.error" : "relay.disconnected",
              attempt: ++relayDisconnects,
            });
          } else if (state === "connected" && relayDisconnects > 0) {
            // Every retry passes through "connecting" before recovery.
            logDaemonEvent(this.homeDir, {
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
            if (!this.mcpHandler) {
              return jsonResponse(
                { error: { code: "INTERNAL_ERROR", message: "MCP handler unavailable" } },
                503
              );
            }
            return this.mcpHandler.handleRequest(request, { trustedRelayOAuth: true, relayConnectionGeneration });
          };
          // A leased notification listener does not perform work or own a browser.
          // Counting it as busy would make the idle watchdog and updater starvation-prone.
          return isRelayCatalogListenRequest(request) ? dispatch() : this.trackInFlight(dispatch);
        },
        dispatchTakeover: async (frame, dispatchMeta) =>
          this.trackInFlight(async () => {
            const { action, payload } = frame;
            const frameDeadlineMs = dispatchMeta?.deadlineMs ?? frame.deadlineMs;
            const checkFresh = () =>
              checkTakeoverDispatchFreshness({
                deadlineMs: frameDeadlineMs,
                isSocketCurrent: dispatchMeta?.isConnectionFresh,
              });
            const preCheck = checkFresh();
            if (preCheck) {
              return {
                status: 504,
                ok: false,
                data: { outcome: preCheck.outcome },
                error: { code: preCheck.code, message: preCheck.message },
              };
            }
            // Handle beta.13 operator relay actions (review screenshots & live auth challenges)
            if (action === "vault_setup") {
              const denied = { status: 403, ok: false, error: { code: "FORBIDDEN", message: "Vault setup code unavailable or expired." } };
              if (!vaultSetupEnrollment || !this.relayConfig || frame.profileId !== "vault-setup" || this.store.getSettings().paused) return denied;
              try {
                const result = await vaultSetupEnrollment.receive(payload, async (operation, current) => {
                  if (this.store.getSettings().paused) throw new Error("paused");
                  if (operation.action === "unlock_bitwarden") {
                    const eligible = () => current() && !checkFresh() && !this.store.getSettings().paused &&
                      !this.store.controls?.read().controls.vaults?.some(v => v.id.toLowerCase() === "bitwarden" && !v.enabled);
                    await this.connectBitwarden(operation.input, eligible);
                  } else if (operation.action === "connect") {
                    configureInfisicalApiProvider(this.homeDir, operation.input, this.keychainBackend);
                  } else {
                    const { login, profileId, origin, vault } = operation.input;
                    const requireProfile = () => {
                      const profile = this.store.getProfile(operation.input.profileId);
                      if (!current() || checkFresh() || !profile || profile.isProtected || this.store.getSettings().paused ||
                          this.store.controls?.read().controls.vaults?.some(v => v.id.toLowerCase() === vault.toLowerCase() && !v.enabled)) {
                        throw new Error("unavailable");
                      }
                      if (login) {
                        const mode = this.policy.evaluateAgentSecretsSignIn?.(login.clientId, profileId, origin).mode;
                        if ((mode !== "ask" && mode !== "allow") ||
                            !this.policy.evaluateNavigation(login.clientId, profileId, origin).allowed) throw new Error("denied");
                      }
                    };
                    requireProfile();
                    await bindScopedInfisicalKey(this.homeDir, {
                      ...operation.input, kind: login ? "login" : "secret", username: login?.username,
                    }, undefined, requireProfile, login ? async (binding, eligible) =>
                      await this.browser.verifyVaultLogin?.(login.clientId, profileId, binding, eligible) ?? false : undefined);
                  }
                  const refreshBudgetMs = Math.max(
                    0,
                    Math.min(4_000, (frameDeadlineMs ?? Date.now() + 4_000) - Date.now() - 500),
                  );
                  if (refreshBudgetMs > 0) {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    try {
                      await Promise.race([
                        this.refreshVaultHealth().catch(() => undefined),
                        new Promise<void>((resolve) => {
                          timer = setTimeout(resolve, refreshBudgetMs);
                          timer.unref?.();
                        }),
                      ]);
                    } finally {
                      if (timer !== undefined) clearTimeout(timer);
                    }
                  } else {
                    void this.refreshVaultHealth().catch(() => undefined);
                  }
                  this.store.appendAudit({
                    action: "relay.vault.setup",
                    decision: "allow",
                    reasonCode: "OK",
                  });
                });
                return result ? { status: 200, ok: true, data: result } : denied;
              } catch {
                return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Local vault setup failed. Check the selected profile and keychain on the device; generate a fresh code to retry." } };
              }
            }
            if (action === "review_screenshot") {
              const approvalId = typeof payload?.approvalId === "string" ? payload.approvalId.trim() : "";
              if (!approvalId) {
                return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Approval ID is required" } };
              }
              const existing = this.store.getApproval(approvalId);
              if (!existing) {
                return { status: 404, ok: false, error: { code: "APPROVAL_INVALID", message: "Approval not found" } };
              }
              const expired = Number.isFinite(Date.parse(existing.expiresAt)) && Date.parse(existing.expiresAt) <= Date.now();
              if (existing.status !== "pending" || expired) {
                return { status: 400, ok: false, error: { code: "APPROVAL_INVALID", message: "Approval is no longer pending" } };
              }
              if (!this.browser.captureApprovalReviewScreenshot) {
                return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Review screenshot unavailable" } };
              }
              try {
                const screenshot = await this.browser.captureApprovalReviewScreenshot(
                  existing.clientId,
                  existing.profileId,
                  existing.origin,
                  existing.id
                );
                this.store.appendAudit({
                  clientId: existing.clientId,
                  profileId: existing.profileId,
                  action: "relay.approval.review_screenshot",
                  origin: screenshot.origin,
                  decision: "allow",
                  reasonCode: "OK",
                });
                return { status: 200, ok: true, data: { ...screenshot, screenshot } };
              } catch (err) {
                return {
                  status: 503,
                  ok: false,
                  error: {
                    code: "BROWSER_UNAVAILABLE",
                    message: err instanceof Error ? err.message : "Could not capture review screenshot",
                  },
                };
              }
            }
            if (action === "challenges_list") {
              const challenges = this.browser.listAuthChallenges?.() ?? [];
              const vaultPluginProposals = listVaultPluginProposals(this.homeDir,
                scope => allowedVaultPluginScope(this.store, this.policy, scope));
              // Live operator metadata travels with the existing authenticated poll, never in stored history.
              // Refresh bounded 15s-cached detached CDP tab status so Cloud Portal favicons populate on boot.
              const profiles = this.store.listProfiles();
              const watchHosts = (
                await Promise.all(
                  profiles.map(async (profile) => {
                    try {
                      await this.browser.getProfileRuntimeStatus(profile.id);
                    } catch {
                      // Best-effort passive liveness probe only.
                    }
                    const live = this.browser.getWatchStatus?.(profile.id);
                    return live ? { profileId: profile.id, ...live } : null;
                  }),
                )
              ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
              const controls = this.store.controls?.read().controls;
              const vaults = this.vaultHealth?.snapshot() ?? [];
              const vaultStates = liveVaultStates(vaults, controls?.vaults);
              const issues = providerIssues(vaults, controls?.vaults,
                this.vaultHealth?.paymentSnapshot(), controls?.payments);
              return { status: 200, ok: true, data: { challenges, vaultPluginProposals, watchHosts, vaultStates, issues, loginService } };
            }
            if (action === "vault_plugin_decision") {
              const parsed = VaultPluginDecisionSchema.safeParse(payload);
              if (parsed.success && frame.profileId === "vault-setup" && this.relayConfig) {
                try {
                  const { id, decision } = parsed.data;
                  const proposal = decideVaultPluginProposal(this.homeDir, id, decision === "approve",
                    scope => allowedVaultPluginScope(this.store, this.policy, scope));
                  this.store.appendAudit({
                    clientId: proposal.clientId, profileId: proposal.profileId, origin: proposal.origin,
                    action: "relay.vault_plugin.decision", decision: decision === "approve" ? "allow" : "deny",
                    reasonCode: decision.toUpperCase(),
                  });
                  return { status: 200, ok: true, data: { complete: true } };
                } catch { /* Do not expose adapter details or the reason a scope was revoked. */ }
              }
              return { status: 403, ok: false, error: { code: "FORBIDDEN", message: "Vault request unavailable." } };
            }
            if (action === "daemon_update") {
              if (frame.profileId !== "daemon-update" || this.store.getSettings().paused) {
                return { status: 403, ok: false, error: { code: "FORBIDDEN", message: "Daemon update unavailable while paused." } };
              }
              const result = await this.triggerDaemonUpdate("relay");
              return { status: 200, ok: true, data: result };
            }
            if (action === "challenge_respond") {
              const challengeId = typeof payload?.challengeId === "string" ? payload.challengeId.trim() : "";
              if (!challengeId) {
                return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Challenge ID is required" } };
              }
              const result = await this.browser.respondAuthChallenge?.(challengeId, {
                action: typeof payload?.action === "string" ? payload.action : (typeof payload?.decision === "string" ? payload.decision : undefined),
                code: typeof payload?.code === "string" ? payload.code : undefined,
                encryptedCode: typeof payload?.encryptedCode === "string" ? payload.encryptedCode : undefined,
                viaRelay: true,
                rememberAccount: payload?.rememberAccount === true,
                accountHandle:
                  typeof payload?.accountHandle === "string"
                    ? payload.accountHandle
                    : typeof payload?.selectedId === "string"
                      ? payload.selectedId
                      : undefined,
                accountHandles: Array.isArray(payload?.accountHandles)
                  ? payload.accountHandles.filter((x): x is string => typeof x === "string")
                  : Array.isArray(payload?.selectedIds)
                    ? payload.selectedIds.filter((x): x is string => typeof x === "string")
                    : undefined,
                secretHandle:
                  typeof payload?.secretHandle === "string"
                    ? payload.secretHandle
                    : typeof payload?.selectedId === "string"
                      ? payload.selectedId
                      : undefined,
              });
              this.store.appendAudit({
                action: "relay.challenge.respond",
                decision: result?.ok ? "allow" : "deny",
                reasonCode: result?.status?.toUpperCase() ?? "CHALLENGE_NOT_FOUND",
              });
              if (result?.ok) {
                this.eventBus.publish("challenge");
              }
              const failStatus = !result || result.status === "not_found" ? 404 : 400;
              return result?.ok
                ? { status: 200, ok: true, data: result }
                : {
                    status: failStatus,
                    ok: false,
                    error: {
                      code: failStatus === 400 ? "VALIDATION_ERROR" : "CHALLENGE_NOT_FOUND",
                      message:
                        failStatus === 400
                          ? "Invalid challenge response action or selection"
                          : "Challenge not found or expired",
                    },
                  };
            }
            if (action === "challenge_cancel") {
              const challengeId = typeof payload?.challengeId === "string" ? payload.challengeId.trim() : "";
              if (!challengeId) {
                return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Challenge ID is required" } };
              }
              const canceled = this.browser.cancelAuthChallenge?.(challengeId) ?? false;
              this.store.appendAudit({
                action: "relay.challenge.cancel",
                decision: "allow",
                reasonCode: canceled ? "CHALLENGE_CANCELED" : "CHALLENGE_NOT_FOUND",
              });
              if (canceled) {
                this.eventBus.publish("challenge");
              }
              return { status: 200, ok: true, data: { canceled, challengeId } };
            }

            const id = SafeIdentifierSchema.safeParse(frame.profileId);
            const input = takeoverOptionsSchema.safeParse(payload ?? {});
            if (!id.success || !input.success) {
              return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid takeover request" } };
            }
            const profileId = id.data;
            const browserExt = this.browser as typeof this.browser & {
              getTakeoverFrame?: (
                id: string,
                options?: TakeoverFrameQueryOptions,
              ) => Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
              getTakeoverPublicKeyPem?: (id: string) => string | null;
            };
            const expiredResponse = (rejected: NonNullable<ReturnType<typeof checkFresh>>) => ({
              status: 504,
              ok: false,
              data: { outcome: rejected.outcome },
              error: { code: rejected.code, message: rejected.message },
            });
            const ownershipOpts: { lockId?: string; sessionId?: string; force?: boolean } = {
              ...(input.data.lockId ? { lockId: input.data.lockId } : {}),
              ...(input.data.sessionId ? { sessionId: input.data.sessionId } : {}),
              ...(input.data.force !== undefined ? { force: input.data.force } : {}),
            };
            const hasOwnershipOpts =
              ownershipOpts.lockId !== undefined ||
              ownershipOpts.sessionId !== undefined ||
              ownershipOpts.force !== undefined;
            try {
              if (action === "start") {
                if (!this.browser.takeOver) {
                  return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Takeover unavailable" } };
                }
                return await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return expiredResponse(gateCheck);
                  const confirm = input.data.confirm === true;
                  const requestedMode = input.data.mode ?? "control";
                  const origin = validateTakeoverOrigin(this.store, profileId, input.data.origin, "takeover");
                  const priorGeneration = this.browser.getTakeoverSessionGeneration?.(profileId);
                  const startedFrame = await this.browser.takeOver!(profileId, confirm, origin, {
                    remote: true,
                    handoffId: input.data.handoffId,
                    mode: requestedMode,
                    ...ownershipOpts,
                    ...(input.data.bandwidthProfile ? { bandwidthProfile: input.data.bandwidthProfile } : {}),
                    ...(input.data.viewport ? { viewport: input.data.viewport } : {}),
                  });
                  const snapshot =
                    startedFrame !== undefined
                      ? startedFrame
                      : ((await this.browser.getTakeoverFrame?.(profileId)) ?? null);
                  const publicKeyPem =
                    (snapshot && typeof snapshot === "object" && "publicKeyPem" in snapshot
                      ? (snapshot as { publicKeyPem?: string }).publicKeyPem
                      : undefined) ??
                    browserExt.getTakeoverPublicKeyPem?.(profileId) ??
                    null;
                  const frameLockId =
                    snapshot && typeof snapshot === "object" && "lockId" in snapshot && typeof (snapshot as { lockId?: unknown }).lockId === "string"
                      ? (snapshot as { lockId: string }).lockId
                      : undefined;
                  const frameLockExpiresAt =
                    snapshot && typeof snapshot === "object" && "lockExpiresAt" in snapshot && typeof (snapshot as { lockExpiresAt?: unknown }).lockExpiresAt === "string"
                      ? (snapshot as { lockExpiresAt: string }).lockExpiresAt
                      : undefined;
                  const activeMode = requestedMode === "watch" ? "watch" : this.browser.getTakeoverStreamMode?.(profileId) ?? requestedMode;
                  this.store.appendAudit({ profileId, origin, action: "relay.profile.takeover", decision: "allow", reasonCode: "OK" });
                  this.eventBus.publish("takeover");
                  this.cloudSyncCoordinator?.nudgeSync();
                  return {
                    status: 200,
                    ok: true,
                    data: {
                      profileId,
                      mode: activeMode,
                      ...(priorGeneration != null && this.browser.getTakeoverSessionGeneration?.(profileId) === priorGeneration
                        ? { streamReused: true } : {}),
                      suspendedAgents: activeMode === "control",
                      paused: this.store.recovery?.state(profileId).paused ?? activeMode === "control",
                      origin: this.store.recovery?.state(profileId).origin ?? origin,
                      pending: this.store.recovery?.state(profileId).pending ?? null,
                      ...(frameLockId ? { lockId: frameLockId } : {}),
                      ...(frameLockExpiresAt ? { lockExpiresAt: frameLockExpiresAt } : {}),
                      ...(publicKeyPem ? { publicKeyPem } : {}),
                      frame: snapshot,
                    },
                  };
                });
              }
              if (action === "frame") {
                const gateCheck = checkFresh();
                if (gateCheck) return expiredResponse(gateCheck);
                const ifNoneMatch =
                  typeof payload?.ifNoneMatch === "string" ? payload.ifNoneMatch : undefined;
                const lastFrameHash =
                  typeof payload?.lastFrameHash === "string" ? payload.lastFrameHash : undefined;
                const { lockId, sessionId } = input.data;
                const streamOwner = lockId && sessionId
                  ? { lockId, sessionId } : undefined;
                const frameOpts = streamOwner || ifNoneMatch || lastFrameHash
                  ? { ifNoneMatch, lastFrameHash, ...(streamOwner ? { streamOwner } : {}) } : undefined;
                // Passive frame reads bypass lifecycleGate so live streaming never stalls behind profile mutations.
                const snapshot = await browserExt.getTakeoverFrame?.(profileId, frameOpts);
                if (!snapshot) {
                  return { status: 404, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "No active takeover session" } };
                }
                const data = payload?.renewStream && streamOwner && snapshot.lockId === streamOwner.lockId
                  ? { ...snapshot, streamRenewed: true } : snapshot;
                return { status: 200, ok: true, data };
              }
              if (action === "set_mode" || action === "take_control" || action === "release_control") {
                if (!this.browser.setTakeoverMode) {
                  return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Live mode switching unavailable" } };
                }
                const targetMode =
                  action === "take_control"
                    ? "control"
                    : action === "release_control"
                      ? "watch"
                      : payload?.mode === "watch" || payload?.mode === "control"
                        ? payload.mode
                        : null;
                if (!targetMode) {
                  return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: 'mode must be "watch" or "control"' } };
                }
                return await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return expiredResponse(gateCheck);
                  const switched = await this.browser.setTakeoverMode!(profileId, targetMode, {
                    ...ownershipOpts,
                    ...(input.data.bandwidthProfile ? { bandwidthProfile: input.data.bandwidthProfile } : {}),
                    ...(input.data.viewport ? { viewport: input.data.viewport } : {}),
                  });
                  this.store.appendAudit({
                    profileId,
                    action: `relay.profile.takeover.${targetMode}`,
                    decision: "allow",
                    reasonCode: "OK",
                  });
                  this.eventBus.publish("takeover");
                  this.cloudSyncCoordinator?.nudgeSync();
                  return { status: 200, ok: true, data: { ok: true, ...switched } };
                });
              }
              if (action === "set_bandwidth") {
                if (!this.browser.setTakeoverBandwidth) {
                  return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Stream bandwidth control unavailable" } };
                }
                const bw = payload?.bandwidthProfile;
                if (bw !== "high" && bw !== "balanced" && bw !== "low" && bw !== "cellular") {
                  return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid bandwidthProfile" } };
                }
                const gateCheck = checkFresh();
                if (gateCheck) return expiredResponse(gateCheck);
                const updated = hasOwnershipOpts
                  ? await this.browser.setTakeoverBandwidth(profileId, bw, ownershipOpts)
                  : await this.browser.setTakeoverBandwidth(profileId, bw);
                return { status: 200, ok: true, data: { ok: true, profileId, ...updated } };
              }
              if (action === "input") {
                if (!this.browser.sendTakeoverInput) {
                  return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Remote input unavailable" } };
                }
                // HH-54: Forward sealed_input directly to local decryption without logging or inspecting plaintext.
                const rawSealed =
                  payload && typeof payload.sealed_input === "string"
                    ? payload.sealed_input
                    : payload &&
                        payload.type === "sealed_input" &&
                        typeof payload.sealedCiphertext === "string"
                      ? payload.sealedCiphertext
                      : payload &&
                          payload.type === "sealed_input" &&
                          typeof payload.ciphertext === "string"
                        ? payload.ciphertext
                        : null;
                if (rawSealed !== null) {
                  const sealedEvent = TakeoverInputEventSchema.safeParse({
                    type: "sealed_input",
                    ciphertext: rawSealed,
                  });
                  if (!sealedEvent.success) {
                    return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid sealed input event" } };
                  }
                  const gateResult = await this.lifecycleGate.runForProfile(profileId, async () => {
                    const gateCheck = checkFresh();
                    if (gateCheck) return { expired: gateCheck };
                    const frameSnap = hasOwnershipOpts
                      ? await this.browser.sendTakeoverInput!(profileId, sealedEvent.data, ownershipOpts)
                      : await this.browser.sendTakeoverInput!(profileId, sealedEvent.data);
                    return { frameSnap };
                  });
                  if ("expired" in gateResult && gateResult.expired) {
                    return expiredResponse(gateResult.expired);
                  }
                  const frameSnap = "frameSnap" in gateResult ? gateResult.frameSnap : null;
                  return {
                    status: 200,
                    ok: true,
                    data: { ok: true, profileId, ...(frameSnap ? { frame: frameSnap } : {}) },
                  };
                }
                const sanitizedInputPayload =
                  payload && typeof payload === "object"
                    ? (() => {
                        const copy = { ...payload };
                        delete copy.lockId;
                        delete copy.sessionId;
                        delete copy.force;
                        return copy;
                      })()
                    : payload;
                const parsed = TakeoverInputEventSchema.safeParse(sanitizedInputPayload);
                if (!parsed.success) {
                  return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid remote input event" } };
                }
                if (parsed.data.type === "type" || parsed.data.type === "paste") {
                  return {
                    status: 400,
                    ok: false,
                    error: {
                      code: "VALIDATION_ERROR",
                      message: "Plaintext text/paste input is not allowed over hosted Relay; use sealed_input",
                    },
                  };
                }
                const gateResult = await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return { expired: gateCheck };
                  const frameSnap = hasOwnershipOpts
                    ? await this.browser.sendTakeoverInput!(profileId, parsed.data, ownershipOpts)
                    : await this.browser.sendTakeoverInput!(profileId, parsed.data);
                  return { frameSnap };
                });
                if ("expired" in gateResult && gateResult.expired) {
                  return expiredResponse(gateResult.expired);
                }
                const frameSnap = "frameSnap" in gateResult ? gateResult.frameSnap : null;
                const copiedText =
                  frameSnap && typeof frameSnap === "object" && "copiedText" in frameSnap && typeof frameSnap.copiedText === "string"
                    ? frameSnap.copiedText
                    : undefined;
                const redacted =
                  frameSnap && typeof frameSnap === "object" && "redacted" in frameSnap && frameSnap.redacted === true;
                return {
                  status: 200,
                  ok: true,
                  data: {
                    ok: true,
                    profileId,
                    ...(frameSnap ? { frame: frameSnap } : {}),
                    ...(copiedText !== undefined ? { copiedText } : {}),
                    ...(redacted ? { redacted: true } : {}),
                  },
                };
              }
              if (action === "list_vault_accounts" || action === "reveal_vault_secret" ||
                  (action === "autofill" && payload && ("accountId" in payload || "fillMode" in payload))) {
                const selection = parseVaultRequest(action, payload ?? {});
                if (!this.browser.takeoverVault) throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
                const dispatch = async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return expiredResponse(gateCheck);
                  const data = await this.browser.takeoverVault!(profileId, selection);
                  this.store.appendAudit({ profileId, action: "relay.profile." + action, decision: "allow", reasonCode: "OK" });
                  return { status: 200, ok: true, data };
                };
                return action === "autofill"
                  ? await this.lifecycleGate.runForProfile(profileId, dispatch)
                  : await dispatch();
              }
              if (action === "autofill") {
                if (!this.browser.autofill) {
                  return { status: 400, ok: false, error: { code: "FORBIDDEN", message: "Local sign-in unavailable" } };
                }
                return await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return expiredResponse(gateCheck);
                  const origin = validateTakeoverOrigin(this.store, profileId, input.data.origin, "autofill");
                  await this.browser.autofill!(profileId, origin!);
                  this.store.appendAudit({ profileId, origin, action: "relay.profile.autofill", decision: "allow", reasonCode: "OK" });
                  return { status: 200, ok: true, data: { ok: true, profileId } };
                });
              }
              if (action === "close_session" || action === "ack_fence") {
                return await this.lifecycleGate.runForProfile(profileId, async () => {
                  const stale = checkFresh();
                  if (stale) return expiredResponse(stale);
                  const target = input.data.targetId;
                  if (!target) throw new HansonError("VALIDATION_ERROR", "Missing review or page ID.");
                  if (action === "close_session") {
                    if (!this.browser.closeActiveSession) throw new HansonError("BROWSER_UNAVAILABLE", "Close unavailable.");
                    await this.browser.closeActiveSession(profileId, target);
                  } else if (!this.store.recovery?.ackFencedOp(profileId, target)) {
                    throw new HansonError("SESSION_EXPIRED", "This operation has already been reviewed.");
                  }
                  this.store.appendAudit({ profileId, action: "relay.profile." + action, decision: "allow", reasonCode: "OK" });
                  this.eventBus.publish("takeover");
                  this.cloudSyncCoordinator?.nudgeSync();
                  return { status: 200, ok: true, data: { ok: true, profileId } };
                });
              }
              if (action === "resume") {
                if (!this.browser.resumeProfile) {
                  return { status: 503, ok: false, error: { code: "BROWSER_UNAVAILABLE", message: "Resume unavailable" } };
                }
                return await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return expiredResponse(gateCheck);
                  const pending = input.data.pending ?? null;
                  const origin = validateTakeoverOrigin(this.store, profileId, input.data.origin, "resume");
                  await this.browser.resumeProfile!(profileId, pending, origin, ownershipOpts);
                  this.store.appendAudit({ profileId, origin, action: "relay.profile.resume", decision: "allow", reasonCode: "OK" });
                  this.eventBus.publish("takeover");
                  this.cloudSyncCoordinator?.nudgeSync();
                  return { status: 200, ok: true, data: { ok: true, profileId, paused: false, streamActive: !!this.browser.getTakeoverStreamMode?.(profileId) } };
                });
              }
              if (action === "stop") {
                const stopped = await this.lifecycleGate.runForProfile(profileId, async () => {
                  const gateCheck = checkFresh();
                  if (gateCheck) return gateCheck;
                  await this.browser.stopTakeoverStream?.(profileId, {
                    ...(hasOwnershipOpts ? ownershipOpts : {}),
                    releasePause: true,
                  });
                  return null;
                });
                if (stopped) return expiredResponse(stopped);
                this.eventBus.publish("takeover");
                this.cloudSyncCoordinator?.nudgeSync();
                return {
                  status: 200,
                  ok: true,
                  data: {
                    ok: true,
                    profileId,
                    streamActive: !!this.browser.getTakeoverStreamMode?.(profileId),
                    paused: this.store.recovery?.state(profileId).paused ?? false,
                  },
                };
              }
              return { status: 400, ok: false, error: { code: "VALIDATION_ERROR", message: "Unsupported takeover action" } };
            } catch (err) {
              return relayTakeoverFailure(err);
            }
          }, { countsAsActivity: frame.action !== "challenges_list" }),
        subscribeTakeoverStream: (profileId, onPacket, onClose) => {
          const browserExt = this.browser as typeof this.browser & {
            subscribeTakeoverFrames?: (
              id: string,
              listener: (frame: TakeoverFrameSnapshot) => void,
              options?: { onClose?: () => void },
            ) => () => void;
          };
          if (!browserExt.subscribeTakeoverFrames) {
            onClose?.();
            return () => {};
          }
          try {
            return browserExt.subscribeTakeoverFrames(
              profileId,
              (snap) => {
                onPacket(snapshotToStreamPacket(snap));
              },
              { onClose },
            );
          } catch {
            onClose?.();
            return () => {};
          }
        },
        onTakeoverViewerRtt: (profileId, rttMs) => {
          const browserExt = this.browser as typeof this.browser & {
            touchTakeoverViewer?: (id: string) => boolean;
            reportTakeoverViewerRtt?: (id: string, rttMs: number) => void;
          };
          browserExt.touchTakeoverViewer?.(profileId);
          browserExt.reportTakeoverViewerRtt?.(profileId, rttMs);
        },
        onTakeoverWsInput: (profileId, event, ownership) => {
          if (!this.browser.sendTakeoverInput || this.store.getSettings().paused) return;
          const profile = this.store.getProfile(profileId);
          if (!profile || profile.isProtected) return;
          const inputEvent = event.type === "move" ? { ...event, buttons: event.buttons ?? 0 } : event;
          void this.browser
            .sendTakeoverInput(profileId, inputEvent, {
              ...(ownership.lockId ? { lockId: ownership.lockId } : {}),
              ...(ownership.sessionId ? { sessionId: ownership.sessionId } : {}),
            })
            .catch(() => {});
        },
      });
      this.relayClient.start();
    }

    this.vaultHealth = new VaultHealthMonitor(this.homeDir);
    this.vaultHealth.start();

    if (this.cloudSyncCredentials) {
      // Opt-in control-plane metadata sync, blocked companion sync, & remote policy/approval reconciliation.
      const configuredNodeName = readLocalConfig(this.homeDir).nodeName;
      this.cloudSyncCoordinator = new CloudSyncCoordinator({
        config: this.cloudSyncCredentials.config,
        ...(configuredNodeName ? { nodeName: configuredNodeName } : {}),
        isRelayConnected: () => !this.relayConfig || this.getRelayStatus().state === "connected",
        accessToken: this.cloudSyncCredentials.accessToken,
        store: this.store,
        browser: this.browser,
        homeDir: this.homeDir,
        daemonVersion: this.version,
        intervalMs: this.cloudSyncIntervalMs,
        fetchImpl: this.cloudFetchImpl,
        getBlockedOrigins: () => this.browser.listBlockedOrigins?.({ includeTrackers: true }) ?? [],
        getVaultHealth: () => this.vaultHealth?.snapshot() ?? [],
        getPaymentHealth: () => this.vaultHealth?.paymentSnapshot() ?? [],
        onRemotePauseChange: () => {
          this.syncKeepAwake();
        },
        onRemoteKeepAwakeChange: () => {
          this.syncKeepAwake();
        },
        onSecretRotated: async (newSecret) => {
          // Persist the rotated secret before rotating the live relay socket so a failed
          // keychain write never leaves the relay silently diverged from persisted credentials.
          const backend = this.keychainBackend ?? resolveKeychainBackend(this.homeDir, this.env);
          backend.setSecret("relaySecret", newSecret);
          this.relayClient?.replacePairingSecret(newSecret);
        },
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
    this.adminHandler = createAdminApiHandler({
      loginSignal: this.loginLifetime.signal,
      homeDir: this.homeDir,
      version: this.version,
      instanceId: this.instanceId,
      getHost: () => this.host,
      getPort: () => this.boundPort,
      getStartedAt: () => this.startedAt ?? new Date().toISOString(),
      getAdminToken: () => this.adminToken,
      getDashboardSessionSecret: () => this.dashboardSessionSecret,
      store: this.store,
      browser: this.browser,
      getRelayStatus: () => this.getRelayStatus(),
      vaultSetupEnrollment,
      refreshVaultHealth: () => this.refreshVaultHealth(),
      bitwardenSession: (input, current) => this.connectBitwarden(input, current),
      getVaultHealth: () => this.vaultHealth?.snapshot() ?? [],
      getPaymentHealth: () => this.vaultHealth?.paymentSnapshot() ?? [],
      getKeepAwakeStatus: () => this.keepAwake.getStatus(),
      getRuntimeWarning: () => runtimeWarning(this.health.sample(this.store)),
      getUpdateStatus: () => this.idleUpdater?.getStatus() ?? null,
      triggerDaemonUpdate: () => this.triggerDaemonUpdate("local"),
      lifecycleGate: this.lifecycleGate,
      eventBus: this.eventBus,
      issueTakeoverStreamTicket: (profileId) => this.issueTakeoverStreamTicket(profileId),
      onPendingRequestCreated: () => {
        this.cloudSyncCoordinator?.nudgeSync();
      },
      onKeepAwakeChange: () => {
        if (this.store.controls) {
          const target = this.store.getKeepAwake() ? "always" : "off";
          const { revision, controls } = this.store.controls.read();
          if (resolveControls(controls).keepAwake !== target) {
            this.store.controls.save(revision, {
              ...controls,
              node: { ...controls.node, keepAwake: target },
            });
            return;
          }
        }
        this.syncKeepAwake();
      },
      onPauseChange: () => {
        this.syncKeepAwake();
      },
      getCloudSyncStatus: () => {
        const status = this.getCloudSyncStatus();
        return status && { syncGap: status.syncGap, syncGapHint: status.syncGapHint };
      },
      onRequestStop: (stopOpts) =>
        this.onRequestStopHook
          ? this.onRequestStopHook({ ...stopOpts, reason: "operator" })
          : this.stop({ stopBrowsers: stopOpts?.stopBrowsers ?? false }),
    });

    if (this.enableRssWatchdog) {
      this.health.sweep();
      const recent = this.store.runtimeCounts?.();
      // Survives both supervisor and standalone restarts. Hard pressure still wins.
      const recycleAfter = recent?.lastRestart
        ? Date.parse(recent.lastRestart) + Math.min(30, 5 * 2 ** (recent.watchdogRestartsLastHour - 1)) * 60_000
        : 0;
      this.rssWatchdog = new IdleRssWatchdog({
        recycleAfter,
        onCheck: bytes => this.health.sweep(bytes),
        thresholdBytes: this.rssWatchdogThresholdBytes,
        hardThresholdBytes: this.rssWatchdogHardThresholdBytes,
        minIdleDurationMs: this.rssWatchdogMinIdleDurationMs,
        hardMinIdleDurationMs: this.rssWatchdogHardMinIdleDurationMs,
        checkIntervalMs: this.rssWatchdogIntervalMs,
        getRssBytes: this.getRssBytes,
        getLastActivityAt: () => this.lastActivityAt,
        isIdle: () => this.isDaemonIdle(),
        onIdleMaintenance: () => {
          void this.mcpHandler?.evictIdleSessions().catch(() => undefined);
          this.store.pruneExpiredRequests?.();
          this.store.checkpointWal?.();
          rotateDaemonLogIfNeeded(this.homeDir);
        },
        onTrigger: async (rssBytes, { thresholdBytes, memoryUsage }, meta) => {
          // Local service log only: numeric process-memory metrics, not page data or telemetry.
          console.warn(JSON.stringify({
            event: "daemon.watchdog.restart",
            timestamp: new Date().toISOString(),
            rssBytes,
            thresholdBytes,
            hardThresholdBytes: meta?.hardThresholdBytes,
            idleForMs: meta?.idleForMs,
            triggerReason: meta?.triggerReason,
            rssLast15m: this.health.rssLast15m,
            memoryUsage,
          }));
          this.store.appendAudit({
            action: "daemon.watchdog.restart",
            decision: "allow",
            reasonCode: "IDLE_RSS_THRESHOLD",
          });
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
  }

  public async stop(options?: { stopBrowsers?: boolean; reason?: DaemonStopReason }): Promise<void> {
    if (this.stoppingPromise) {
      return this.stoppingPromise;
    }

    const preserveTabs = options?.reason === "watchdog" || options?.reason === "signal";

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
            activeIds.map((profileId) => this.browser.stopProfileBrowser(profileId))
          );
        } else {
          // Default shutdown detaches CDP clients cleanly while keeping Chromium browsers alive.
          // On idle memory recycle (watchdog), also preserve open agent tabs & SQLite ownership rows.
          await boundedShutdown(this.browser.detachAll(preserveTabs ? { preserveTabs: true } : undefined));
        }
      } finally {
        removeDaemonState(this.homeDir, this.instanceId);
        this.unwatchControls?.();
        this.browser.onActivity=undefined;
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
    if (countsAsActivity) {
      this.lastActivityAt = Date.now();
    }
    this.inFlightRequests += 1;
    try {
      return await fn();
    } finally {
      this.inFlightRequests = Math.max(0, this.inFlightRequests - 1);
      if (countsAsActivity) {
        this.lastActivityAt = Date.now();
      }
    }
  }

  private isPassivePollingRequest(request: Request): boolean {
    if (request.method.toUpperCase() !== "GET") {
      return false;
    }
    try {
      const { pathname } = new URL(request.url);
      return DaemonServer.PASSIVE_POLLING_GET_PATHS.has(pathname);
    } catch {
      return false;
    }
  }

  private issueTakeoverStreamTicket(profileId: string): { streamTicket: string; streamPath: string; wsInput: true; wsProbe: true } {
    const now = Date.now();
    const browserExt = this.browser as typeof this.browser & {
      getTakeoverSessionGeneration?: (id: string) => number | null;
    };
    const sessionGen = browserExt.getTakeoverSessionGeneration?.(profileId) ?? 0;
    for (const [k, entry] of this.takeoverStreamTickets.entries()) {
      if (entry.expiresAt <= now || (entry.profileId === profileId && entry.sessionGen !== sessionGen)) {
        this.takeoverStreamTickets.delete(k);
      }
    }
    while (this.takeoverStreamTickets.size >= 64) {
      const oldest = this.takeoverStreamTickets.keys().next().value;
      if (oldest === undefined) break;
      this.takeoverStreamTickets.delete(oldest);
    }
    const streamTicket = crypto.randomBytes(24).toString("hex");
    this.takeoverStreamTickets.set(streamTicket, { profileId, sessionGen, expiresAt: now + 30_000 });
    return {
      streamTicket,
      streamPath: `/api/profiles/${encodeURIComponent(profileId)}/takeover/stream`,
      wsInput: true,
      wsProbe: true,
    };
  }

  private consumeTakeoverStreamTicket(ticket: string, profileId: string): boolean {
    const now = Date.now();
    const entry = this.takeoverStreamTickets.get(ticket);
    if (!entry) return false;
    this.takeoverStreamTickets.delete(ticket);
    if (entry.expiresAt <= now || entry.profileId !== profileId) return false;
    if (this.store.getPaused() || this.store.getProfile(profileId)?.isProtected) return false;
    const browserExt = this.browser as typeof this.browser & {
      getTakeoverSessionGeneration?: (id: string) => number | null;
    };
    if (typeof browserExt.getTakeoverSessionGeneration === "function") {
      const currentGen = browserExt.getTakeoverSessionGeneration(profileId);
      if (currentGen === null || currentGen !== entry.sessionGen) return false;
    }
    return true;
  }

  private async handleServerFetch(
    request: Request,
    server: { upgrade: (req: Request, opts: { data: LocalTakeoverWsData }) => boolean },
  ): Promise<Response | undefined> {
    if (
      request.method.toUpperCase() === "GET" &&
      request.headers.get("upgrade")?.toLowerCase() === "websocket"
    ) {
      const hostHeader = request.headers.get("host");
      if (!isAllowedLoopbackHostHeader(hostHeader, this.allowedHosts)) {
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
      if (!decoded.success || !ticket || !this.consumeTakeoverStreamTicket(ticket, decoded.data)) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" } }, 401);
      }
      const upgraded = server.upgrade(request, {
        data: {
          profileId: decoded.data,
          frames: new TakeoverFrameWindow(),
          unsub: null,
        },
      });
      if (upgraded) return undefined;
      return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "WebSocket upgrade failed" } }, 500);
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
    return this.trackInFlight(
      () => this.handleFetchInner(request),
      { countsAsActivity: !this.isPassivePollingRequest(request) },
    );
  }

  private async handleFetchInner(request: Request): Promise<Response> {
    // Reject non-loopback Host headers (unless explicitly allowlisted via allowedHosts)
    // on every route to defend against DNS rebinding.
    const hostHeader = request.headers.get("host");
    if (!isAllowedLoopbackHostHeader(hostHeader, this.allowedHosts)) {
      return jsonResponse(
        { error: { code: "FORBIDDEN", message: "Forbidden Host header" } },
        403
      );
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // Streamable HTTP MCP endpoint
    if (pathname === "/mcp") {
      if (!this.mcpHandler) {
        return jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "MCP handler unavailable" } },
          503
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
        trustedLocalClientId ? { trustedLocalClientId } : undefined
      );
    }

    // Loopback Admin REST API
    if (pathname.startsWith("/api/")) {
      if (!this.adminHandler) {
        return jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "Admin API unavailable" } },
          503
        );
      }
      return this.adminHandler.handleRequest(request, url);
    }

    // Bootstrap ?token=... redirect: exchange token into an HttpOnly cookie and strip from URL bar.
    if ((pathname === "/" || pathname === "/index.html") && request.method.toUpperCase() === "GET") {
      const bootstrapToken = url.searchParams.get("token");
      if (bootstrapToken !== null) {
        const headers = baseSecurityHeaders({
          Location: "/",
          "Cache-Control": "no-store",
        });

        if (constantTimeTokenEquals(bootstrapToken.trim(), this.adminToken)) {
          const vaultSetup = url.searchParams.get("vaultSetup");
          if (vaultSetup && /^(1password|bitwarden|infisical|infisical-direct|keepassxc)$/.test(vaultSetup)) {
            headers.set("Location", `/?vaultSetup=${vaultSetup}#account`);
          }
          headers.set("Set-Cookie", buildAdminSessionCookie(this.dashboardSessionSecret));
          this.store.appendAudit({
            action: "admin.auth.bootstrap",
            decision: "allow",
            reasonCode: "OK",
          });
        } else {
          this.store.appendAudit({
            action: "admin.auth.bootstrap",
            decision: "deny",
            reasonCode: "UNAUTHORIZED",
          });
        }

        return new Response(null, { status: 302, headers });
      }
    }

    // Static local Guest Dashboard assets
    if (request.method.toUpperCase() === "GET") {
      const staticResponse = serveDashboardStatic(
        pathname,
        undefined,
        request.headers.get("accept-encoding"),
      );
      if (staticResponse) {
        return staticResponse;
      }
    }

    return jsonResponse(
      { error: { code: "VALIDATION_ERROR", message: "Not found" } },
      404
    );
  }

  public async triggerDaemonUpdate(source: "local" | "relay" = "local"): Promise<{
    ok: boolean;
    status: string;
    currentVersion: string;
    latestVersion: string | null;
    installSource: string;
    updateCommand: string;
    message: string;
    restarting: boolean;
  }> {
    const check = await (this.checkForUpdatesImpl?.() ?? checkForUpdates({ currentVersion: this.version }));
    const result = daemonUpdateGuidance(check);
    this.store.appendAudit({
      action: source === "relay" ? "relay.daemon.update" : "admin.daemon.update",
      decision: result.ok ? "allow" : "deny",
      reasonCode: result.status.toUpperCase(),
    });
    return result;
  }
}
