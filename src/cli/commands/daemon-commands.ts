import fs from "node:fs";
import path from "node:path";
import {
  HANSON_DEFAULT_HOST,
  buildRemoteMcpUrl,
  getDbPath,
  parseRelayConfig,
  type ClientRecord,
} from "../../contracts/index.ts";
import { parseRelayOrigin } from "../../contracts/relay";
import {
  getKeychainSecurityPosture,
  mergeConfigIntoEnv,
  resolveKeychainBackend,
} from "../../core/config-store.ts";
import type { DaemonStopReason } from "../../server/index.ts";
import { appendDaemonLogLines, isStdoutDaemonLog } from "../../server/daemon-log.ts";
import { CLI_VERSION, type ParsedCliCommand } from "../args.ts";
import {
  formatJson,
  formatStatus,
  formatUpSummary,
  type StatusDiagnostics,
} from "../format.ts";
import type { TunnelPlan } from "../tunnel.ts";
import {
  DEFAULT_GUEST_CLIENT_NAME,
  DEFAULT_GUEST_PROFILE_ID,
  DEFAULT_GUEST_PROFILE_NAME,
  type CliRuntimeDeps,
} from "./context.ts";
import {
  ensureDaemonRunning,
  ensurePackagedSetupDaemon,
  isDaemonHealthy,
  openDashboardInBrowser,
  readAdminTokenSafe,
  readRunningDaemonPortSafe,
  verifyDaemonHome,
} from "./daemon-lifecycle.ts";

export async function runStartCommand(
  parsed: Extract<ParsedCliCommand, { command: "start" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const port = resolvePort(parsed.port);
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const relayEnv: NodeJS.ProcessEnv = { ...effectiveEnv };
  // Keep spawned/recycled children free of keychain-loaded secrets so they always read rotated secrets fresh from Keychain.
  const childSpawnEnv: NodeJS.ProcessEnv = { ...env };
  if (parsed.relayUrl !== undefined) {
    relayEnv.HANSONHUB_RELAY_URL = parsed.relayUrl;
    childSpawnEnv.HANSONHUB_RELAY_URL = parsed.relayUrl;
  }
  if (parsed.nodeId !== undefined) {
    relayEnv.HANSONHUB_RELAY_NODE_ID = parsed.nodeId;
    childSpawnEnv.HANSONHUB_RELAY_NODE_ID = parsed.nodeId;
  }
  const relayConfig = parseRelayConfig(relayEnv);

  // Default `hansonhub start` launches silently in the background unless `--foreground` is passed.
  if (!parsed.foreground) {
    const { eligibleManagedSetup, inspectManagedNpmSource } = await import("../managed-npm.ts");
    const client = createClient(port);
    const eligible = eligibleManagedSetup({
      disabled: Boolean(parsed.nodeId || parsed.relayUrl),
      nonDefaultContext: Boolean(context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform),
      explicitPort: parsed.port, port, env,
    });
    const { started, startup } = eligible && inspectManagedNpmSource(CLI_VERSION)
      ? await ensurePackagedSetupDaemon({ client, port, homeDir, env: childSpawnEnv, eligible, enroll: false })
      : {
          started: await ensureDaemonRunning({
            useInstalledTask: process.platform === "win32" && eligible,
            client, port, homeDir, env: childSpawnEnv,
          }),
          startup: undefined,
        };
    if (startup) writeOut(`Startup: ${startup}`);
    const logPath = path.join(homeDir, "logs", "daemon.log");
    writeOut(
      started
        ? `HansOnHub daemon started silently in background on http://${HANSON_DEFAULT_HOST}:${port}`
        : `HansOnHub daemon is already running on http://${HANSON_DEFAULT_HOST}:${port}`
    );
    writeOut(`Logs: ${logPath}`);
    return 0;
  }

  let resolveStopped: ((reason: DaemonStopReason) => void) | null = null;
  const stoppedPromise = new Promise<DaemonStopReason>((resolve) => {
    resolveStopped = resolve;
  });

  const { startLocalDaemon } = await import("../../bootstrap.ts");
  const { lockDaemonHome } = await import("../../server/daemon-ownership");
  const release = lockDaemonHome(homeDir);
  // Only the process holding the home lock may repair stale state.
  const { checkDaemonState } = await import("../doctor");
  const recovered = checkDaemonState(homeDir, true).details?.cleaned === true;
  const hadWal = fs.existsSync(getDbPath(homeDir) + "-wal");
  const handle = await startLocalDaemon({
    homeDir,
    host: HANSON_DEFAULT_HOST,
    port,
    relayConfig,
    env: relayEnv,
    installSignalHandlers: true,
    onStopped: (reason) => {
      resolveStopped?.(reason ?? "operator");
    },
    ...context.daemonOptions,
  }).catch((error) => { release(); throw error; });
  if (recovered || hadWal) {
    const { logDaemonEvent } = await import("../../server/daemon-log");
    logDaemonEvent(homeDir, {
      level: "info",
      event: "daemon.recovered",
      reasonCode: hadWal ? "STORE_OPENED_WITH_WAL" : "STALE_STATE_REPLACED",
    });
  }

  const boundPort = handle.daemon.port;
  const startupLines = [
    `HansOnHub daemon v${CLI_VERSION} listening on http://${handle.daemon.host}:${boundPort} (PID ${process.pid})`,
    `MCP endpoint: http://${handle.daemon.host}:${boundPort}/mcp`,
    ...(relayConfig
      ? [`Remote MCP:   ${buildRemoteMcpUrl(relayConfig.relayUrl, relayConfig.nodeId)}`]
      : []),
    `Home dir:     ${handle.runtime.homeDir}`,
  ];
  appendDaemonLogLines(homeDir, startupLines);
  if (context.stdout !== undefined || !isStdoutDaemonLog(homeDir, env)) {
    for (const line of startupLines) {
      writeOut(line);
    }
  }

  // Keep foreground daemon process alive until interrupted, stopped via API, or recycled by RSS watchdog.
  const stopReason = await stoppedPromise.finally(release);

  if (stopReason === "update" && env.HANSONHUB_SERVICE === "1") return 75;
  if (stopReason === "watchdog") {
    // Under an OS service supervisor, exit non-zero (EX_TEMPFAIL = 75) so Task Scheduler / systemd / launchd restarts immediately.
    if (env.HANSONHUB_SERVICE === "1") {
      appendDaemonLogLines(homeDir, [
        "RSS watchdog recycled daemon in service mode; exiting with code 75 for supervisor restart.",
      ]);
      return 75;
    }
    // Standalone unsupervised foreground/background daemon: respawn a fresh hidden child after port release.
    appendDaemonLogLines(homeDir, [
      `RSS watchdog recycling standalone daemon on http://${HANSON_DEFAULT_HOST}:${boundPort}.`,
    ]);
    if (context.onWatchdogRespawn) {
      await context.onWatchdogRespawn({ port: boundPort, homeDir, env: childSpawnEnv });
    } else {
      const client = createClient(boundPort);
      await ensureDaemonRunning({
        client,
        port: boundPort,
        homeDir,
        env: childSpawnEnv,
      });
    }
    return 0;
  }

  return 0;
}

export async function runUpCommand(
  parsed: Extract<ParsedCliCommand, { command: "up" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const port = resolvePort(parsed.port);
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const relayEnv: NodeJS.ProcessEnv = { ...effectiveEnv };
  const childSpawnEnv: NodeJS.ProcessEnv = { ...env };
  if (parsed.relayUrl !== undefined) {
    relayEnv.HANSONHUB_RELAY_URL = parsed.relayUrl;
    childSpawnEnv.HANSONHUB_RELAY_URL = parsed.relayUrl;
  }
  if (parsed.nodeId !== undefined) {
    relayEnv.HANSONHUB_RELAY_NODE_ID = parsed.nodeId;
    childSpawnEnv.HANSONHUB_RELAY_NODE_ID = parsed.nodeId;
  }
  // Validate relay env upfront so missing HANSONHUB_RELAY_SECRET fails fast before spawning.
  parseRelayConfig(relayEnv);

  // Prepare optional BYO tunnel and auto-register its hostname into allowedHosts before daemon launch.
  let tunnelPlan: TunnelPlan | undefined;
  if (parsed.tunnel !== undefined || parsed.publicUrl !== undefined) {
    const { prepareByoTunnelPlan } = await import("../tunnel.ts");
    tunnelPlan = prepareByoTunnelPlan({
      homeDir,
      port,
      provider: parsed.tunnel,
      publicUrl: parsed.publicUrl,
      detectTailscaleHostFn: context.detectTailscaleHostFn,
    });
    if (tunnelPlan.allowedHostsValue) {
      relayEnv.HANSONHUB_ALLOWED_HOSTS = tunnelPlan.allowedHostsValue;
      childSpawnEnv.HANSONHUB_ALLOWED_HOSTS = tunnelPlan.allowedHostsValue;
    }
  }

  const { eligibleManagedSetup } = await import("../managed-npm.ts");
  const client = createClient(port);
  const setup = await ensurePackagedSetupDaemon({
    client, port, homeDir, env: childSpawnEnv,
    eligible: eligibleManagedSetup({
      disabled: parsed.noService || Boolean(parsed.tunnel || parsed.publicUrl || parsed.relayUrl || parsed.nodeId),
      nonDefaultContext: Boolean(context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform),
      explicitPort: parsed.port, port, env,
    }),
  });
  if (setup.startup) writeOut(`Startup: ${setup.startup}`);

  // Ensure at least one guest browser profile exists.
  const profiles = await client.listProfiles();
  const activeProfile =
    profiles[0] ??
    (await client.createProfile({
      id: DEFAULT_GUEST_PROFILE_ID,
      name: DEFAULT_GUEST_PROFILE_NAME,
    }));

  // Ensure at least one active MCP client exists; print its bearer token once when newly minted.
  const existingClients = (await client.listClients()).filter((c) => c.revokedAt === null);
  let activeClient: ClientRecord;
  let oneTimeToken: string | undefined;

  if (existingClients[0]) {
    activeClient = existingClients[0];
  } else {
    const created = await client.createClient(DEFAULT_GUEST_CLIENT_NAME);
    activeClient = created.client;
    oneTimeToken = created.token;
  }

  const adminToken = readAdminTokenSafe(homeDir);
  const bootstrapUrl = adminToken
    ? `http://${HANSON_DEFAULT_HOST}:${port}/?token=${encodeURIComponent(adminToken)}`
    : `http://${HANSON_DEFAULT_HOST}:${port}/`;

  writeOut(
    formatUpSummary({
      port,
      profileId: activeProfile.id,
      client: activeClient,
      oneTimeToken,
      tunnelPlan,
    })
  );
  writeOut("");
  writeOut(`Dashboard bootstrap URL (sets local HttpOnly cookie): ${bootstrapUrl}`);

  if (parsed.openDashboard && env.CI !== "true") {
    openDashboardInBrowser(bootstrapUrl);
  }

  return 0;
}

export async function runStatusCommand(
  parsed: Extract<ParsedCliCommand, { command: "status" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const status = await createClient(parsed.port).status();
  const warnings: string[] = status.runtimeWarning ? [status.runtimeWarning] : [];
  let loginService: string | undefined;
  let relayOrigin: string | null = null;
  let relayHealth = null;
  let legacyRelayUrl = false;

  const { detectCloudSyncGap } = await import("../../cloud/config.ts");
  const gap = detectCloudSyncGap(effectiveEnv);
  const syncGap = gap.syncGap || status.cloudSync?.syncGap === true;
  if (status.cloudSync?.syncGapHint) {
    warnings.push(status.cloudSync.syncGapHint);
  } else if (syncGap) {
    warnings.push(
      'Cloud sync gap: relaySecret is configured without cloudAccessToken. Remote console grants will not sync locally; run "hansonhub login".'
    );
  }

  const keychainPosture = getKeychainSecurityPosture(
    resolveKeychainBackend(homeDir, effectiveEnv, context.platform ?? process.platform)
  );
  if (keychainPosture.degradedPlaintextFallback) {
    warnings.push(
      `Keychain degraded fallback (${keychainPosture.backend}): secrets are stored in a 0600 plaintext file. ${keychainPosture.remediation ?? ""}`.trim()
    );
  }

  const configuredRelayUrl = (status.relay?.relayOrigin ?? effectiveEnv.HANSONHUB_RELAY_URL ?? "").trim();
  if (configuredRelayUrl.length > 0) {
    const { checkLoginService, CANONICAL_RELAY_ORIGIN, isLegacyRelayOrigin, probeRelayHealth } = await import("../doctor.ts");
    const service = await checkLoginService(homeDir, resolvePort(parsed.port), context.platform, context.userHome);
    loginService = String(service.details?.state);
    if (service.status === "warn") warnings.push(service.summary);
    relayOrigin = parseRelayOrigin(configuredRelayUrl);
    if (isLegacyRelayOrigin(relayOrigin)) {
      legacyRelayUrl = true;
      warnings.push(
        `Legacy relay URL ${relayOrigin} detected; run "hansonhub doctor --fix" to migrate to ${CANONICAL_RELAY_ORIGIN}.`
      );
    }
    relayHealth = await probeRelayHealth(relayOrigin, context.fetchImpl, 1_500);
    if (!relayHealth.ok) {
      warnings.push(
        `Relay health check failed for ${relayOrigin}/health (${relayHealth.error ?? "unreachable"}).`
      );
    }
  }

  const diagnostics: StatusDiagnostics | undefined =
    warnings.length > 0 || relayHealth
      ? { relayOrigin, relayHealth, legacyRelayUrl, syncGap, warnings, loginService }
      : undefined;

  writeOut(formatStatus(status, parsed.json, diagnostics));
  return 0;
}

export async function runPauseCommand(
  parsed: Extract<ParsedCliCommand, { command: "pause" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { writeOut, createClient } = deps;
  const result = await createClient(parsed.port).setPaused(parsed.paused);
  writeOut(
    parsed.json
      ? formatJson(result)
      : !parsed.paused && result.remotePaused
        ? "Local pause cleared. Resume this node in the Control Portal to restore access."
        : result.paused
        ? "HansOnHub node PAUSED: all agent MCP requests are blocked until resumed."
        : "HansOnHub node RESUMED: authorized agent MCP requests are active."
  );
  return 0;
}

export async function runStopCommand(
  parsed: Extract<ParsedCliCommand, { command: "stop" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { writeOut, createClient } = deps;
  const stopBrowsers = parsed.withBrowsers === true;
  await createClient(parsed.port).stopDaemon({ stopBrowsers });
  writeOut(
    stopBrowsers
      ? "HansOnHub daemon stopping (managed Chromium browsers will also be stopped)."
      : "HansOnHub daemon stopping (detached Chromium sessions preserved for restart reattachment)."
  );
  return 0;
}

export async function runMcpCommand(
  parsed: Extract<ParsedCliCommand, { command: "mcp" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, resolvePort, createClient } = deps;
  const port = parsed.port ?? readRunningDaemonPortSafe(homeDir) ?? resolvePort();
  const dashboardBaseUrl = `http://${HANSON_DEFAULT_HOST}:${port}`;

  // When a matching local daemon is already running on loopback, bridge stdio MCP directly to
  // it so stdio clients share BrowserRuntime, TakeoverTargets, vault health, and tab ownership.
  const adminToken = readAdminTokenSafe(homeDir);
  let bridgeToDaemon = false;
  if (adminToken) {
    const daemonClient = createClient(port);
    if (await isDaemonHealthy(daemonClient)) {
      try {
        await verifyDaemonHome(daemonClient, port, homeDir);
        bridgeToDaemon = true;
      } catch {
        // Fall back to standalone stdio runtime if the port belongs to another home.
      }
    }
  }

  if (!bridgeToDaemon) {
    const configured = mergeConfigIntoEnv(homeDir, env);
    if (configured.HANSONHUB_RELAY_URL || configured.HANSONHUB_CLOUD_ACCESS_TOKEN) {
      console.error("HansOnHub is using standalone stdio. The paired daemon is unavailable. Run hansonhub up to restore Relay and Portal notifications.");
    }
  }
  const runtime = bridgeToDaemon ? null : (await import("../../bootstrap.ts")).createLocalRuntime({ homeDir });

  let resolveClosed: (() => void) | null = null;
  const closedPromise = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  let shuttingDown = false;
  let stdioHandle: { close(): Promise<void> } | null = null;

  const shutdown = () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
    process.stdin.off("end", shutdown);
    process.stdin.off("close", shutdown);
    process.stdin.off("error", shutdown);
    process.stdout.off("error", handleStdoutError);

    void (async () => {
      try {
        await stdioHandle?.close();
      } finally {
        await runtime?.dispose({ stopBrowsers: false });
        resolveClosed?.();
      }
    })();
  };

  const handleStdoutError = (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") {
      shutdown();
    }
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
  process.stdin.once("error", shutdown);
  process.stdout.on("error", handleStdoutError);

  try {
    if (bridgeToDaemon && adminToken) {
      const { startStdioBridgeToDaemon } = await import("../../server/mcp-stdio.ts");
      stdioHandle = await startStdioBridgeToDaemon({
        clientId: parsed.clientId,
        port,
        adminToken,
        onClose: shutdown,
        onError: shutdown,
      });
    } else if (runtime) {
      const [{ inspectCloudEnv }, { startStdioMcpServer }] = await Promise.all([
        import("../../cloud/config.ts"),
        import("../../server/mcp-stdio.ts"),
      ]);
      const cloud = inspectCloudEnv(mergeConfigIntoEnv(homeDir, env));
      stdioHandle = await startStdioMcpServer({
        pairedNodeId: cloud.state === "configured" ? cloud.config.nodeId ?? undefined : undefined,
        clientId: parsed.clientId,
        store: runtime.store,
        policy: runtime.policy,
        browser: runtime.browser,
        homeDir,
        dashboardBaseUrl,
        onClose: shutdown,
        onError: shutdown,
      });
    }
  } catch (err) {
    shutdown();
    await closedPromise;
    throw err;
  }

  // Keep stdio MCP server running until stdin closes, transport closes, or a signal arrives.
  await closedPromise;
  return 0;
}
