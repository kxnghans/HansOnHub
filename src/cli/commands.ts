import { parseRelayOrigin, relayDiagnostics } from "../contracts/relay";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { StartLocalDaemonOptions } from "../bootstrap.ts";
import {
  HANSON_DEFAULT_HOST,
  HANSON_DEFAULT_PORT,
  HansonError,
  buildOnboardingConfig,
  buildRemoteMcpUrl,
  createDisabledRelayStatus,
  getAdminTokenPath,
  getDaemonStatePath,
  getDbPath,
  parseRelayConfig,
  resolveCliInvocation,
  resolveHansonHome,
  resolveHansonPort,
  type CliInvocation,
  type ClientRecord,
  type RelayStatusSummary,
} from "../contracts/index.ts";
import {
  getConfigPath,
  getKeychainSecurityPosture,
  isSecretConfigKey,
  listLocalPeerNodes,
  mergeConfigIntoEnv,
  peerAdminTokenKey,
  readLocalConfig,
  removeLocalPeerNode,
  resolveKeychainBackend,
  summarizeConfig,
  upsertLocalPeerNode,
  validateConfigValue,
  writeLocalConfig,
  type LocalConfig,
} from "../core/config-store.ts";
import type { DaemonStopReason } from "../server/index.ts";
import {
  DAEMON_LOG_STDIO_ENV,
  appendDaemonLogLines,
  isStdoutDaemonLog,
  rotateDaemonLogIfNeeded,
} from "../server/daemon-log.ts";
import { CLI_VERSION, formatHelp, type ParsedCliCommand } from "./args.ts";
import { HansonAdminClient } from "./client.ts";
import {
  formatApproval,
  formatApprovals,
  formatBlockedOrigins,
  formatClients,
  formatCloudStatus,
  formatConnection,
  formatConfigGet,
  formatConfigList,
  formatCreatedClient,
  formatJson,
  formatPolicies,
  formatProfileStatus,
  formatProfiles,
  formatRelayStatus,
  formatRotatedClient,
  formatServiceMutation,
  formatServiceStatus,
  formatStatus,
  formatUpSummary,
  type StatusDiagnostics,
} from "./format.ts";
import type { InfisicalScopePromptResult } from "./init.ts";
import type { LoginDeviceAuthInfo } from "./login.ts";
import type { TunnelPlan } from "./tunnel.ts";

const DEFAULT_GUEST_PROFILE_ID = "default";
const DEFAULT_GUEST_PROFILE_NAME = "Default Guest Profile";
const DEFAULT_GUEST_CLIENT_NAME = "local-guest-client";
const DAEMON_BOOT_POLL_MS = 150;
const DAEMON_BOOT_TIMEOUT_MS = 10_000;

export interface CliExecutionContext {
  homeDir?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  userHome?: string;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  cliInvocation?: CliInvocation;
  openBrowser?: (url: string) => void;
  onLoginDeviceCode?: (info: LoginDeviceAuthInfo) => void;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  promptQuestion?: (question: string) => Promise<string>;
  detectTailscaleHostFn?: () => string | null;
  daemonOptions?: Pick<
    StartLocalDaemonOptions,
    | "enableRssWatchdog"
    | "rssWatchdogThresholdBytes"
    | "rssWatchdogMinIdleDurationMs"
    | "rssWatchdogIntervalMs"
    | "getRssBytes"
    | "pruneIntervalMs"
  >;
  onWatchdogRespawn?: (params: {
    port: number;
    homeDir: string;
    env: NodeJS.ProcessEnv;
  }) => Promise<void>;
}

/**
 * Determine how to spawn a detached child copy of the current CLI entrypoint,
 * working both under `bun run src/cli/index.ts` and as a compiled Bun standalone binary.
 */
function resolveSelfSpawnCommand(port: number): { command: string; args: string[] } {
  const execBase = path.basename(process.execPath).toLowerCase();
  const isBunRuntime = execBase === "bun" || execBase === "bun.exe";
  const scriptArg = process.argv[1];

  if (isBunRuntime && scriptArg && fs.existsSync(scriptArg)) {
    return {
      command: process.execPath,
      args: [scriptArg, "start", "--foreground", "--port", String(port)],
    };
  }

  return {
    command: process.execPath,
    args: ["start", "--foreground", "--port", String(port)],
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INFISICAL_ENV_RE = /^[a-z0-9-]+$/;

async function promptInfisicalScope(
  ask: (question: string) => Promise<string>,
  writeOut: (line: string) => void
): Promise<InfisicalScopePromptResult | null> {
  const rawProjectId = (
    await ask("Infisical Project ID (UUID, or Enter to configure later in Guest Console): ")
  ).trim();
  if (!rawProjectId) {
    return null;
  }
  if (!UUID_RE.test(rawProjectId)) {
    writeOut("Skipped Infisical scope (Project ID must be a UUID; configure later via `hansonhub vault connect infisical`).");
    return null;
  }
  const rawEnv = (await ask("Infisical environment [dev]: ")).trim() || "dev";
  if (!INFISICAL_ENV_RE.test(rawEnv)) {
    writeOut("Skipped Infisical scope (environment slug must be lowercase letters, digits, or hyphens).");
    return null;
  }
  const rawFolder = (await ask("Infisical folder [/browser]: ")).trim() || "/browser";
  const folder = rawFolder.startsWith("/") ? rawFolder : `/${rawFolder}`;
  return { projectId: rawProjectId, environment: rawEnv, folder };
}

function parseYesNo(answer: string, defaultYes: boolean): boolean {
  const normalized = answer.trim().toLowerCase();
  if (!normalized) return defaultYes;
  if (normalized === "y" || normalized === "yes") return true;
  if (normalized === "n" || normalized === "no") return false;
  return defaultYes;
}

async function runPostLoginOnboarding(params: {
  homeDir: string;
  port: number;
  env: NodeJS.ProcessEnv;
  userHome?: string;
  cliInvocation?: CliInvocation;
  createClient: (port: number) => HansonAdminClient;
  ask: (question: string) => Promise<string>;
  writeOut: (line: string) => void;
  nonDefaultContext: boolean;
  explicitPort?: number;
  remoteMcpUrl: string;
}): Promise<void> {
  const { homeDir, port, env, createClient, ask, writeOut } = params;
  const command = (params.cliInvocation ?? resolveCliInvocation()).displayCommand;
  writeOut("");
  writeOut("Guided Device Setup (press Enter to accept defaults or skip optional steps):");

  const client = createClient(port);
  const startNow = parseYesNo(
    await ask("Start or reload the HansOnHub daemon now to bring this node online? [Y/n]: "),
    true
  );

  let daemonReady = false;
  let activeClient: ClientRecord | undefined;
  let activeProfileId: string | undefined;

  if (startNow) {
    let daemonHomeUntrusted = false;
    if (await isDaemonHealthy(client)) {
      try {
        await verifyDaemonHome(client, port, homeDir);
        await client.stopDaemon({ stopBrowsers: false });
        const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
        while (await isDaemonHealthy(client)) {
          if (Date.now() >= deadline) break;
          await Bun.sleep(DAEMON_BOOT_POLL_MS);
        }
      } catch {
        daemonHomeUntrusted = true;
        writeOut(`Daemon on port ${port} could not be verified or reloaded automatically; run "${command} stop" then "${command} up".`);
      }
    }

    if (!daemonHomeUntrusted && !(await isDaemonHealthy(client))) {
      const { eligibleManagedSetup } = await import("./managed-npm.ts");
      const setup = await ensurePackagedSetupDaemon({
        client,
        port,
        homeDir,
        env,
        eligible: eligibleManagedSetup({
          disabled: false,
          nonDefaultContext: params.nonDefaultContext,
          explicitPort: params.explicitPort,
          port,
          env,
        }),
      });
      if (setup.startup) {
        writeOut(`Startup: ${setup.startup}`);
      }
    }

    if (!daemonHomeUntrusted && (await isDaemonHealthy(client))) {
      try {
        await verifyDaemonHome(client, port, homeDir);
        daemonReady = true;
      } catch {
        daemonReady = false;
        writeOut(`Refused to send admin credentials to unverified service on port ${port}; run "${command} stop" then "${command} up".`);
      }
    }
    if (daemonReady) {
      const profiles = await client.listProfiles();
      let selected = profiles[0];
      try {
        const { profiles: discovered } = await client.discoverProfiles();
        if (discovered.length > 0 && profiles.length === 0) {
          writeOut("");
          discovered.forEach((item, index) => writeOut(`  ${index + 1}. ${item.name}`));
          const chosenIndex = Number(
            (await ask("Attach an existing browser profile by number (protected), or Enter for a fresh default profile: ")).trim()
          );
          const choice = Number.isInteger(chosenIndex) && chosenIndex > 0 ? discovered[chosenIndex - 1] : undefined;
          if (choice) {
            selected = await client.attachProfile({ ...choice, isProtected: true });
          }
        }
      } catch {
        // Discovery is optional; fall back cleanly to the default managed profile.
      }
      if (!selected) {
        selected = await client.createProfile({
          id: DEFAULT_GUEST_PROFILE_ID,
          name: DEFAULT_GUEST_PROFILE_NAME,
        });
      }
      activeProfileId = selected.id;

      const existingClients = (await client.listClients()).filter((c) => c.revokedAt === null);
      if (existingClients[0]) {
        activeClient = existingClients[0];
      } else {
        const created = await client.createClient(DEFAULT_GUEST_CLIENT_NAME);
        activeClient = created.client;
      }
      writeOut(`Daemon ready on http://${HANSON_DEFAULT_HOST}:${port} (profile: ${activeProfileId}).`);
    }
  }

  // Auto-detect local password vault CLIs (read-only; never runs provider commands during discovery).
  const [
    {
      configureInfisicalCliScope,
      detectInstalledVaultProviders,
      ensureVaultProviderConfig,
      inspectVaultHealth,
      verifyVaultHealth,
    },
    { detectInstalledAiClients, vaultSetupChoices, writeDetectedAiClientConfigs },
  ] = await Promise.all([
    import("../browser/credential-provider.ts"),
    import("./init.ts"),
  ]);
  const detectedVaults = detectInstalledVaultProviders();
  const choices = vaultSetupChoices(detectedVaults);
  writeOut("");
  writeOut("Local Password Vault (optional — secrets stay strictly on this device):");
  choices.forEach(({ label }, index) => writeOut(`  ${index + 1}. ${label}`));
  const vaultAnswer = (await ask("Choose a password vault by number, or Enter to skip: ")).trim();
  const vaultIndex = Number(vaultAnswer);
  const selectedVault =
    Number.isInteger(vaultIndex) && vaultIndex > 0 ? choices[vaultIndex - 1]?.id ?? null : null;

  if (selectedVault) {
    if (selectedVault === "infisical") {
      try {
        ensureVaultProviderConfig(homeDir, "infisical");
        const scope = await promptInfisicalScope(ask, writeOut);
        if (scope) {
          configureInfisicalCliScope(homeDir, scope);
          const verified = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
          const inf = verified.find((v) => v.id === "infisical");
          writeOut(
            `Connected local Infisical CLI (${scope.folder}) — status: ${inf?.state ?? "needs_setup"} [${inf?.verification ?? "unverified"}]${inf?.setupHint ? ` (${inf.setupHint})` : ""}`
          );
        } else {
          writeOut(`Infisical CLI preset scaffolded. Finish scope setup in Guest Console or via "${command} vault connect infisical --project-id <uuid>".`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not save Infisical CLI setup.";
        writeOut(`Infisical setup note: ${msg}`);
      }
    } else if (selectedVault === "1password" || selectedVault === "bitwarden") {
      try {
        ensureVaultProviderConfig(homeDir, selectedVault);
        writeOut(`Local CLI preset scaffolded for ${selectedVault}. Sign in/unlock locally and verify in Guest Console -> Account & Devices -> Password Vaults.`);
      } catch {
        writeOut(`Finish ${selectedVault} setup in Guest Console -> Account & Devices -> Password Vaults.`);
      }
    } else {
      writeOut(`Finish ${selectedVault} setup in the local Guest Console (http://${HANSON_DEFAULT_HOST}:${port}/#account) so credentials stay strictly on this device.`);
    }
  }

  const userHome = params.userHome;
  const detectedAi = detectInstalledAiClients(userHome).filter((item) => item.detected);
  if (detectedAi.length > 0 && activeClient) {
    const names = detectedAi.map((item) => item.label).join(", ");
    const wireClients = parseYesNo(
      await ask(`Configure detected local AI clients (${names}) for HansOnHub MCP? [y/N]: `),
      false
    );
    if (wireClients) {
      const onboarding = buildOnboardingConfig({
        port,
        clientId: activeClient.id,
        cliInvocation: params.cliInvocation ?? resolveCliInvocation(),
      });
      const results = writeDetectedAiClientConfigs(
        userHome ?? (await import("node:os")).default.homedir(),
        onboarding.stdioConfig.command,
        onboarding.stdioConfig.args
      );
      for (const item of results) {
        writeOut(`  - ${item.label}: ${item.action === "written" ? "configured" : "skipped (invalid config)"}`);
      }
    }
  }

  writeOut("");
  writeOut(`Remote MCP:    ${params.remoteMcpUrl}`);
  writeOut(`Guest Console: http://${HANSON_DEFAULT_HOST}:${port}/`);
  if (daemonReady) {
    writeOut(`Tip:           Bind site logins with "${command} vault bind --profile ${activeProfileId ?? DEFAULT_GUEST_PROFILE_ID} --origin https://example.com --key <KEY> --kind login".`);
  }
}

/**
 * Best-effort local browser opener for `hansonhub up` and `hansonhub login`.
 * Validates HTTP/HTTPS schemes and avoids `cmd.exe` on Windows so query parameters containing
 * `&` (such as `cli_port=...&cli_state=...&node_id=...`) are never truncated or interpreted.
 */
function openDashboardInBrowser(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return;
    }
    const safeUrl = parsed.toString();
    if (process.platform === "win32") {
      const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", safeUrl], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.unref();
      return;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(opener, [safeUrl], { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    // Non-fatal: the bootstrap URL is always printed to stdout for manual opening.
  }
}

async function isDaemonHealthy(client: HansonAdminClient): Promise<boolean> {
  try {
    const health = await client.health();
    return health.ok === true && health.service === "hansonhub";
  } catch {
    return false;
  }
}

/**
 * Spawn the daemon silently in the background (hidden console on Windows) and wait until `/api/health` responds.
 */
async function ensureDaemonRunning(params: {
  useInstalledTask?: boolean;
  client: HansonAdminClient;
  port: number;
  homeDir: string;
  env: NodeJS.ProcessEnv;
}): Promise<boolean> {
  if (await isDaemonHealthy(params.client)) {
    return false;
  }

  if (!params.useInstalledTask) {
    spawnDetachedDaemon(params);
  } else {
    const { runMatchingWindowsTask } = await import("./service.ts");
    if (!runMatchingWindowsTask(params)) {
      spawnDetachedDaemon(params);
    }
  }

  return waitForDaemon(params.client, params.port);
}

async function verifyDaemonHome(client: HansonAdminClient, port: number, homeDir: string): Promise<void> {
  const state = readRunningDaemonStateSafe(homeDir);
  if (!state || state.port !== port) {
    throw new HansonError("INTERNAL_ERROR", "A HansOnHub daemon responded on this port without a matching live home. No credentials were sent.");
  }
  const health = await client.health();
  if (!health?.ok || health.service !== "hansonhub") {
    throw new HansonError("INTERNAL_ERROR", "Service on this port is not a verified HansOnHub daemon. No credentials were sent.");
  }
  if (!state.instanceId || !health.instanceId || health.instanceId !== state.instanceId) {
    throw new HansonError("INTERNAL_ERROR", "Daemon instance identity could not be verified on this port. Refusing to send admin credentials.");
  }
  await client.status(); // Authenticated with this home's local admin token.
}

async function waitForDaemon(client: HansonAdminClient, port: number, managedHome?: string): Promise<boolean> {
  const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isDaemonHealthy(client)) {
      if (managedHome) {
        // A fresh process can serve health just before its state file is ready.
        if (readRunningDaemonPortSafe(managedHome) !== port) {
          await Bun.sleep(DAEMON_BOOT_POLL_MS);
          continue;
        }
        await verifyDaemonHome(client, port, managedHome);
      }
      return true;
    }
    await Bun.sleep(DAEMON_BOOT_POLL_MS);
  }
  throw new HansonError(
    "INTERNAL_ERROR",
    `Timed out waiting for local HansOnHub daemon on http://${HANSON_DEFAULT_HOST}:${port}`
  );
}

async function ensurePackagedSetupDaemon(params: {
  client: HansonAdminClient;
  port: number;
  homeDir: string;
  env: NodeJS.ProcessEnv;
  eligible: boolean;
  enroll?: boolean;
}): Promise<{ started: boolean; startup?: string }> {
  const {
    installedManagedNpmPrograms,
    inspectManagedNpmSource,
    managedNpmServiceOptedOut,
    stageManagedNpmProgram,
  } = await import("./managed-npm.ts");
  const source = params.eligible ? inspectManagedNpmSource(CLI_VERSION) : null;
  const fallback = async (reason?: string) => ({
    started: await ensureDaemonRunning(params),
    ...(reason ? { startup: reason } : {}),
  });
  if (!source) return fallback();
  if (await isDaemonHealthy(params.client)) {
    await verifyDaemonHome(params.client, params.port, params.homeDir);
    return { started: false, startup: "Existing daemon reused; startup at login was not changed." };
  }
  if (managedNpmServiceOptedOut(params.homeDir)) {
    return fallback("Startup at login remains disabled. Run service install to re-enable it.");
  }

  const { inspectOsServiceStatus, installOsService, runMatchingOsService } = await import("./service.ts");
  const base = { homeDir: params.homeDir, port: params.port };
  if (inspectOsServiceStatus(base).definitionExists) {
    for (const program of installedManagedNpmPrograms(params.homeDir, source)) {
      if (runMatchingOsService({ ...base, ...program })) {
        return { started: await waitForDaemon(params.client, params.port, params.homeDir), startup: "Started the existing login service without upgrading it." };
      }
    }
    if (await isDaemonHealthy(params.client)) {
      await verifyDaemonHome(params.client, params.port, params.homeDir);
      return { started: false, startup: "Existing daemon reused; startup at login was not changed." };
    }
    throw new HansonError("INTERNAL_ERROR",
      "The existing login service could not be started safely. Check service status; no second daemon was launched.");
  }
  if (params.enroll === false) return fallback();

  let program: ReturnType<typeof stageManagedNpmProgram>;
  try {
    program = stageManagedNpmProgram(params.homeDir, source);
  } catch {
    return fallback("Startup at login could not be enabled: durable npm runtime setup failed.");
  }
  // Never replace a registration created during staging.
  if (inspectOsServiceStatus(base).definitionExists) {
    return ensurePackagedSetupDaemon({ ...params, enroll: false });
  }
  let installed = false;
  let activationUncertain = true;
  try {
    const result = installOsService({ ...base, ...program });
    installed = result.installed;
    activationUncertain = result.activationUncertain === true;
  } catch {
    // Activation may have succeeded before its final status could be read.
  }
  if (!installed) {
    if (await isDaemonHealthy(params.client)) {
      await verifyDaemonHome(params.client, params.port, params.homeDir);
      return { started: true, startup: "Daemon started, but startup at login could not be confirmed. Check service status." };
    }
    if (activationUncertain) {
      // The scheduler may still process a timed-out activation request.
      const started = await waitForDaemon(params.client, params.port, params.homeDir);
      return { started, startup: "Daemon started, but startup at login could not be confirmed. Check service status." };
    }
    return fallback("Startup at login could not be confirmed. Check service status.");
  }
  // A registered service that is slow to start must not race a second detached daemon.
  return { started: await waitForDaemon(params.client, params.port, params.homeDir), startup: "Startup at login enabled; daemon is running." };
}


function spawnDetachedDaemon(params: { homeDir: string; port: number; env: NodeJS.ProcessEnv }): void {
  const { command, args } = resolveSelfSpawnCommand(params.port);
  let logFd: number | null = null;
  try {
    const logDir = path.join(params.homeDir, "logs");
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    rotateDaemonLogIfNeeded(params.homeDir);
    logFd = fs.openSync(path.join(logDir, "daemon.log"), "a", 0o600);
  } catch {
    logFd = null;
  }

  const child = spawn(command, args, {
    detached: true,
    stdio: logFd !== null ? ["ignore", logFd, logFd] : "ignore",
    windowsHide: true,
    env: {
      ...params.env,
      HANSONHUB_HOME: params.homeDir,
      HANSONHUB_PORT: String(params.port),
      ...(logFd !== null ? { [DAEMON_LOG_STDIO_ENV]: "1" } : {}),
    },
  });
  if (logFd !== null) {
    try {
      fs.closeSync(logFd);
    } catch {
      // Ignore close errors.
    }
  }
  child.unref();
}

function readAdminTokenSafe(homeDir: string): string | null {
  const tokenPath = getAdminTokenPath(homeDir);
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  return token.length > 0 ? token : null;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function readRunningDaemonStateSafe(homeDir: string): { pid: number; port: number; instanceId?: string } | null {
  const statePath = getDaemonStatePath(homeDir);
  if (!fs.existsSync(statePath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const rec = parsed as { pid?: unknown; port?: unknown; instanceId?: unknown };
    const port = rec.port;
    const pid = rec.pid;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
    if (typeof pid !== "number" || !isPidAlive(pid)) {
      return null;
    }
    const instanceId = typeof rec.instanceId === "string" && rec.instanceId.trim().length >= 16
      ? rec.instanceId.trim()
      : undefined;
    if (!instanceId) {
      return null;
    }
    return { pid, port, instanceId };
  } catch {
    return null;
  }
}

/**
 * Read the bound loopback port from daemon.json when a live daemon is active so `hansonhub mcp`
 * generates accurate dashboard approval URLs without requiring `--port`.
 */
function readRunningDaemonPortSafe(homeDir: string): number | null {
  return readRunningDaemonStateSafe(homeDir)?.port ?? null;
}

/**
 * Execute a parsed CLI command against either the local loopback daemon API
 * or the in-process daemon/stdio MCP runtime.
 */
export async function runCliCommand(
  parsed: ParsedCliCommand,
  context: CliExecutionContext = {}
): Promise<number> {
  const env = context.env ?? process.env;
  const homeDir = path.resolve(context.homeDir ?? resolveHansonHome(env));
  const writeOut = context.stdout ?? ((line: string) => console.log(line));
  const resolvePort = (explicit?: number): number => explicit ?? resolveHansonPort(env);

  const createClient = (port?: number): HansonAdminClient =>
    new HansonAdminClient({
      host: HANSON_DEFAULT_HOST,
      port: resolvePort(port),
      homeDir,
      fetchImpl: context.fetchImpl,
    });

  if (parsed.command === "up" || (parsed.command === "start" && !parsed.foreground) ||
      (parsed.command === "doctor" && parsed.fix)) {
    const { inspectOrphans } = await import("../server/daemon-ownership");
    await inspectOrphans(homeDir, true);
  }

  switch (parsed.command) {
    case "help":
      writeOut(formatHelp());
      return 0;

    case "version":
      writeOut(CLI_VERSION);
      return 0;

    case "start": {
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
        const { eligibleManagedSetup, inspectManagedNpmSource } = await import("./managed-npm.ts");
        const client = createClient(port);
        const eligible = eligibleManagedSetup({
          disabled: Boolean(parsed.nodeId || parsed.relayUrl),
          nonDefaultContext: Boolean(context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform),
          explicitPort: parsed.port, port, env,
        });
        const { started, startup } = eligible && inspectManagedNpmSource(CLI_VERSION)
          ? await ensurePackagedSetupDaemon({ client, port, homeDir, env: childSpawnEnv, eligible, enroll: false })
          : { started: await ensureDaemonRunning({
            useInstalledTask: process.platform === "win32" && eligible,
            client, port, homeDir, env: childSpawnEnv,
          }), startup: undefined };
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

      const { startLocalDaemon } = await import("../bootstrap.ts");
      const { lockDaemonHome } = await import("../server/daemon-ownership");
      const release = lockDaemonHome(homeDir);
      // Only the process holding the home lock may repair stale state.
      const { checkDaemonState } = await import("./doctor");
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
        const { logDaemonEvent } = await import("../server/daemon-log");
        logDaemonEvent(homeDir, { level: "info", event: "daemon.recovered",
          reasonCode: hadWal ? "STORE_OPENED_WITH_WAL" : "STALE_STATE_REPLACED" });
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

    case "up": {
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
        const { prepareByoTunnelPlan } = await import("./tunnel.ts");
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

      const { eligibleManagedSetup } = await import("./managed-npm.ts");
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

    case "status": {
      const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
      const status = await createClient(parsed.port).status();
      const warnings: string[] = status.runtimeWarning ? [status.runtimeWarning] : [];
      let loginService: string | undefined;
      let relayOrigin: string | null = null;
      let relayHealth = null;
      let legacyRelayUrl = false;

      const { detectCloudSyncGap } = await import("../cloud/config.ts");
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
        const { checkLoginService, CANONICAL_RELAY_ORIGIN, isLegacyRelayOrigin, probeRelayHealth } = await import("./doctor.ts");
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

    case "pause": {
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

    case "stop": {
      const stopBrowsers = parsed.withBrowsers === true;
      await createClient(parsed.port).stopDaemon({ stopBrowsers });
      writeOut(
        stopBrowsers
          ? "HansOnHub daemon stopping (managed Chromium browsers will also be stopped)."
          : "HansOnHub daemon stopping (detached Chromium sessions preserved for restart reattachment)."
      );
      return 0;
    }

    case "profile": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "rename": {
          const profile = await client.updateProfile(parsed.profileId, { name:parsed.name });
          writeOut(parsed.json ? formatJson(profile) : "Renamed profile " + profile.id);
          return 0;
        }
        case "sign-in": {
          const { operatorSignIn } = await import("./operator-sign-in");
          const result = await operatorSignIn(client, homeDir, parsed.profileId, parsed.finish, parsed.account);
          writeOut(result);
          return result === "verified" ? 0 : 1;
        }
        case "list": {
          const profiles = await client.listProfiles();
          writeOut(formatProfiles(profiles, parsed.json));
          return 0;
        }
        case "create": {
          const profile = await client.createProfile({
            id: parsed.profileId,
            name: parsed.name,
          });
          writeOut(
            parsed.json
              ? formatJson(profile)
              : `Created profile "${profile.id}" (${profile.name}) at ${profile.userDataDir}`
          );
          return 0;
        }
        case "launch": {
          const runtime = await client.launchProfile(parsed.profileId, {
            headless: parsed.headless,
            initialUrl: parsed.initialUrl,
            browserPath: parsed.browserPath,
          });
          if (runtime.signInNotice && !parsed.json) (context.stderr ?? console.error)("Pinned browser missing. Using Playwright Chromium. Sign in again if needed.");
          writeOut(
            parsed.json
              ? formatJson(runtime)
              : `Profile "${runtime.profileId}" browser running (PID ${runtime.pid}, CDP port ${runtime.cdpPort})`
          );
          return 0;
        }
        case "stop": {
          const result = await client.stopProfile(parsed.profileId);
          writeOut(
            parsed.json
              ? formatJson({ profileId: parsed.profileId, ...result })
              : result.stopped
                ? `Stopped Chromium browser for profile "${parsed.profileId}".`
                : `Profile "${parsed.profileId}" browser was already stopped.`
          );
          return 0;
        }
        case "status": {
          const status = await client.profileStatus(parsed.profileId);
          writeOut(formatProfileStatus(parsed.profileId, status, parsed.json));
          return 0;
        }
        case "delete": {
          const result = await client.deleteProfile(parsed.profileId);
          writeOut(
            parsed.json
              ? formatJson({ profileId: parsed.profileId, ...result })
              : `Deleted profile "${parsed.profileId}".`
          );
          return 0;
        }
        case "attach": {
          const attached = await client.attachProfileDetailed({
            id: parsed.profileId,
            name: parsed.name,
            ...(parsed.cdpUrl !== undefined ? { cdpUrl: parsed.cdpUrl } : {}),
            ...(parsed.defaultBrowser !== undefined ? { defaultBrowser: parsed.defaultBrowser } : {}),
            profileDirectory: parsed.profileDirectory,
            ...(parsed.userDataDir !== undefined ? { userDataDir: parsed.userDataDir } : {}),
          });
          if (parsed.json) {
            // Preserve the top-level ProfileRecord JSON shape for backwards compatibility while
            // appending optional everyday-browser discovery metadata.
            writeOut(
              formatJson({
                ...attached.profile,
                ...(attached.remoteDebuggingActive !== undefined
                  ? { remoteDebuggingActive: attached.remoteDebuggingActive }
                  : {}),
                ...(attached.inspectUrl ? { inspectUrl: attached.inspectUrl } : {}),
              })
            );
          } else {
            const lines = [`Attached unmanaged profile "${attached.profile.id}" (${attached.profile.name})`];
            if (attached.remoteDebuggingActive === true) {
              lines.push("Live remote debugging detected — ready to co-browse in an isolated HansOnHub tab.");
            } else if (attached.remoteDebuggingActive === false && attached.inspectUrl) {
              lines.push(`Next step: open ${attached.inspectUrl} in that browser and toggle Remote debugging on (no restart needed).`);
            }
            writeOut(lines.join("\n"));
          }
          return 0;
        }
        case "clear-cookies": {
          const result = await client.clearProfileCookies(parsed.profileId, parsed.origin);
          writeOut(
            parsed.json
              ? formatJson(result)
              : `Cleared cookies and site storage for ${result.origin} in profile "${parsed.profileId}".`
          );
          return 0;
        }
        case "resume": {
          const profiles = await client.listProfiles();
          const target = profiles.find((p) => p.id.toLowerCase() === parsed.profileId.toLowerCase()) as
            | (typeof profiles[number] & { recovery?: { paused?: boolean; pending?: string | null; origin?: string | null } })
            | undefined;
          if (!target) {
            throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found.`);
          }
          if (parsed.ackPending && !parsed.force) throw new HansonError("VALIDATION_ERROR", "--ack-pending requires --force.");
          if (target.recovery && !target.recovery.paused && !parsed.ackPending) {
            writeOut(
              parsed.json
                ? formatJson({ profileId: target.id, paused: false, resumed: false })
                : `Profile "${target.id}" is already active (not paused).`
            );
            return 0;
          }
          if (target.recovery?.pending && !parsed.ackPending) {
            throw new HansonError(
              "UNKNOWN_OUTCOME",
              `Profile "${target.id}" has an interrupted write (${target.recovery.origin ?? "unknown origin"}, opId: ${target.recovery.pending}). Inspect the site and resume from the Control Portal, or pass --force --ack-pending ${target.recovery.pending}.`,
            );
          }
          const effectiveOrigin = parsed.origin ?? target.recovery?.origin ?? undefined;
          const result = await client.resumeProfile(target.id, {
            ...(effectiveOrigin ? { origin: effectiveOrigin } : {}),
            pending: parsed.ackPending ?? null,
            ...(parsed.ackPending ? { ackPending: parsed.ackPending } : {}),
            force: parsed.force || target.recovery?.pending == null,
          });
          writeOut(
            parsed.json
              ? formatJson({ ...result, resumed: true })
              : parsed.ackPending ? "Acknowledged interrupted write." : `Resumed profile "${target.id}". Agents can now access this profile again.`
          );
          return 0;
        }
      }
      break;
    }

    case "token": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "create": {
          const created = await client.createClient(parsed.name);
          writeOut(formatCreatedClient(created, parsed.json));
          return 0;
        }
        case "list": {
          const clients = await client.listClients();
          writeOut(formatClients(clients, parsed.json));
          return 0;
        }
        case "rotate": {
          const rotated = await client.rotateClientToken(parsed.clientId);
          writeOut(formatRotatedClient(rotated, resolvePort(parsed.port), parsed.json));
          return 0;
        }
        case "revoke": {
          const result = await client.deleteClient(parsed.clientId);
          writeOut(
            parsed.json
              ? formatJson({ clientId: parsed.clientId, ...result })
              : `Revoked MCP client "${parsed.clientId}".`
          );
          return 0;
        }
      }
      break;
    }

    case "allow": {
      const policy = await createClient(parsed.port).grantPolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
        readAllowed: true,
        interactMode: parsed.interactMode,
      });
      writeOut(
        parsed.json
          ? formatJson(policy)
          : `Allowed ${policy.clientId} -> ${policy.profileId} @ ${policy.origin} (read=allow, interact=${policy.interactMode})`
      );
      return 0;
    }

    case "deny": {
      const result = await createClient(parsed.port).revokePolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
      });
      writeOut(
        parsed.json
          ? formatJson({
              clientId: parsed.clientId,
              profileId: parsed.profileId,
              origin: parsed.origin,
              ...result,
            })
          : `Revoked access for ${parsed.clientId} -> ${parsed.profileId} @ ${parsed.origin}`
      );
      return 0;
    }

    case "policies": {
      const policies = await createClient(parsed.port).listPolicies({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        activeOnly: true,
      });
      writeOut(formatPolicies(policies, parsed.json));
      return 0;
    }

    case "blocked": {
      const client = createClient(parsed.port);
      if (parsed.clear) {
        const result = await client.clearBlockedOrigins({
          clientId: parsed.clientId,
          profileId: parsed.profileId,
        });
        writeOut(
          parsed.json
            ? formatJson({
                ...(parsed.clientId ? { clientId: parsed.clientId } : {}),
                ...(parsed.profileId ? { profileId: parsed.profileId } : {}),
                ...result,
              })
            : "Cleared blocked companion origins."
        );
        return 0;
      }

      const entries = await client.listBlockedOrigins({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
      });
      writeOut(formatBlockedOrigins(entries, parsed.json));
      return 0;
    }

    case "approvals": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "list": {
          const approvals = await client.listApprovals();
          writeOut(formatApprovals(approvals, parsed.json));
          return 0;
        }
        case "approve": {
          const updated = await client.approveAction(parsed.approvalId);
          writeOut(formatApproval(updated, parsed.json));
          return 0;
        }
        case "deny": {
          const updated = await client.denyAction(parsed.approvalId);
          writeOut(formatApproval(updated, parsed.json));
          return 0;
        }
      }
      break;
    }

    case "mcp": {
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
      const runtime = bridgeToDaemon ? null : (await import("../bootstrap.ts")).createLocalRuntime({ homeDir });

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
          const { startStdioBridgeToDaemon } = await import("../server/mcp-stdio.ts");
          stdioHandle = await startStdioBridgeToDaemon({
            clientId: parsed.clientId,
            port,
            adminToken,
            onClose: shutdown,
            onError: shutdown,
          });
        } else if (runtime) {
          const [{ inspectCloudEnv }, { startStdioMcpServer }] = await Promise.all([
            import("../cloud/config.ts"),
            import("../server/mcp-stdio.ts"),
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

    case "cloud": {
      if (parsed.subcommand === "status") {
        const { SupabaseControlPlaneClient, buildCloudStatus, resolveCloudConfig } = await import("../cloud/index.ts");
        const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
        const config = resolveCloudConfig(effectiveEnv);
        if (config === null) {
          // Guest Mode default: never perform outbound network calls.
          writeOut(formatCloudStatus(buildCloudStatus(null), parsed.json));
          return 0;
        }
        const status = parsed.check
          ? await new SupabaseControlPlaneClient(config, {
              fetchImpl: context.fetchImpl,
            }).healthCheck()
          : buildCloudStatus(config);
        writeOut(formatCloudStatus(status, parsed.json));
        return parsed.check && status.reachable === false ? 1 : 0;
      }
      break;
    }

    case "relay": {
      if (parsed.subcommand === "status") {
        const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
        let relayStatus: RelayStatusSummary | null = null;
        const adminToken = readAdminTokenSafe(homeDir);
        if (adminToken) {
          try {
            const daemonStatus = await createClient(parsed.port).status();
            if (daemonStatus.relay) {
              relayStatus = daemonStatus.relay;
            }
          } catch {
            // Daemon may be stopped; fall back to secret-free local env/config inspection.
          }
        }

        if (!relayStatus) {
          const config = parseRelayConfig(effectiveEnv);
          relayStatus = config
            ? {
                enabled: true,
                state: "disconnected",
                relayOrigin: config.relayUrl,
                nodeId: config.nodeId,
                remoteMcpUrl: buildRemoteMcpUrl(config.relayUrl, config.nodeId),
                lastConnectedAt: null,
                lastError: "Daemon not running",
              }
            : createDisabledRelayStatus();
        }

        writeOut(formatRelayStatus(relayStatus, parsed.json));
        return 0;
      }
      break;
    }

    case "doctor": {
      const { formatDoctorHuman, runDoctor } = await import("./doctor.ts");
      const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
      const report = await runDoctor({
        homeDir,
        port: resolvePort(parsed.port),
        fix: parsed.fix,
        env: effectiveEnv,
        userHome: context.userHome,
        platform: context.platform,
        fetchImpl: context.fetchImpl,
      });
      const client = createClient(parsed.port);
      const daemon = await client.status().catch(() => undefined);
      if (daemon?.relay) {
        const info = relayDiagnostics(daemon.relay, daemon.version);
        report.checks.push({
          name: "connection", status: info.capabilitySkew ? "warn" : "ok", summary: formatConnection(info),
          details: { ...info, negotiatedRelayCapabilities: info.negotiatedRelayCapabilities?.join(",") ?? null },
        });
      }
      const warning = daemon?.runtimeWarning;
      if (warning) report.checks.push({ name: "Runtime", status: "warn", summary: warning });
      const profiles = await client.listProfiles().catch(() => []);
      let consoleErrors = 0, networkErrors = 0;
      for (const profile of profiles) {
        if ("consoleErrors" in profile && typeof profile.consoleErrors === "number") consoleErrors += profile.consoleErrors;
        if ("networkErrors" in profile && typeof profile.networkErrors === "number") networkErrors += profile.networkErrors;
      }
      if (profiles.length) report.checks.push({ name: "Browser tabs", status: "ok", details: {consoleErrors, networkErrors},
        summary: [consoleErrors, "console errors and", networkErrors, "failed requests across open agent tabs"].join(" ") });
      writeOut(parsed.json ? formatJson(report) : formatDoctorHuman(report));
      return report.ok ? 0 : 1;
    }

    case "config": {
      const platform = context.platform ?? process.platform;
      const backend = resolveKeychainBackend(homeDir, env, platform);

      switch (parsed.subcommand) {
        case "list": {
          const summary = summarizeConfig(homeDir, env, backend);
          writeOut(formatConfigList(summary, parsed.json));
          return 0;
        }
        case "get": {
          if (isSecretConfigKey(parsed.key)) {
            const configured = backend.getSecret(parsed.key) !== null;
            writeOut(
              formatConfigGet(
                {
                  key: parsed.key,
                  secret: true,
                  configured,
                  keychainBackend: backend.kind,
                },
                parsed.json
              )
            );
            return 0;
          }
          const config = readLocalConfig(homeDir);
          const value = config[parsed.key] ?? null;
          writeOut(
            formatConfigGet(
              {
                key: parsed.key,
                secret: false,
                configured: value !== null,
                value,
              },
              parsed.json
            )
          );
          return 0;
        }
        case "set": {
          const validated = validateConfigValue(parsed.key, parsed.value);
          if (isSecretConfigKey(parsed.key)) {
            backend.setSecret(parsed.key, String(validated));
            writeOut(
              parsed.json
                ? formatJson({
                    key: parsed.key,
                    secret: true,
                    configured: true,
                    keychainBackend: backend.kind,
                  })
                : `Stored secret "${parsed.key}" securely in ${backend.kind}.`
            );
            return 0;
          }
          const current = readLocalConfig(homeDir);
          const next: LocalConfig = { ...current, [parsed.key]: validated };
          writeLocalConfig(homeDir, next);
          writeOut(
            parsed.json
              ? formatJson({
                  key: parsed.key,
                  secret: false,
                  value: validated,
                  configPath: getConfigPath(homeDir),
                })
              : `Saved ${parsed.key} = ${String(validated)} in ${getConfigPath(homeDir)}`
          );
          return 0;
        }
        case "unset": {
          if (isSecretConfigKey(parsed.key)) {
            const removed = backend.deleteSecret(parsed.key);
            writeOut(
              parsed.json
                ? formatJson({
                    key: parsed.key,
                    secret: true,
                    removed,
                    keychainBackend: backend.kind,
                  })
                : removed
                  ? `Removed secret "${parsed.key}" from ${backend.kind}.`
                  : `Secret "${parsed.key}" was not configured in ${backend.kind}.`
            );
            return 0;
          }
          const current = readLocalConfig(homeDir);
          const hadKey = current[parsed.key] !== undefined;
          const next: LocalConfig = { ...current };
          delete next[parsed.key];
          writeLocalConfig(homeDir, next);
          writeOut(
            parsed.json
              ? formatJson({
                  key: parsed.key,
                  secret: false,
                  removed: hadKey,
                  configPath: getConfigPath(homeDir),
                })
              : hadKey
                ? `Removed "${parsed.key}" from ${getConfigPath(homeDir)}`
                : `"${parsed.key}" was not configured in ${getConfigPath(homeDir)}`
          );
          return 0;
        }
      }
      break;
    }

    case "peer": {
      const platform = context.platform ?? process.platform;
      const backend = resolveKeychainBackend(homeDir, env, platform);
      const { invalidatePeerProbeCache, probeLocalPeerNodes } = await import("../server/peer-probe.ts");

      switch (parsed.subcommand) {
        case "list": {
          const peers = await probeLocalPeerNodes(homeDir, {
            force: true,
            fetchImpl: context.fetchImpl,
            keychain: backend,
          });
          if (parsed.json) {
            writeOut(formatJson({ peers }));
          } else if (peers.length === 0) {
            writeOut(
              'No off-the-grid peer devices saved. Add one with: hansonhub peer add "Office PC" --url https://host.tailnet.ts.net'
            );
          } else {
            const lines = ["Off-the-Grid Peer Devices:"];
            for (const p of peers) {
              const ver = p.version ? ` v${p.version}` : "";
              const vaults = p.vaultStates?.length
                ? ` · vaults: ${p.vaultStates.filter((v) => v.state === "ready").map((v) => v.id).join(", ") || "none ready"}`
                : "";
              const seen = p.lastSeenAt ? ` · last seen ${p.lastSeenAt}` : "";
              lines.push(`  - ${p.name} (${p.id}): ${p.status} [${p.transport}${ver}] ${p.url}${vaults}${seen}`);
            }
            writeOut(lines.join("\n"));
          }
          return 0;
        }

        case "add": {
          const parsedUrl = new URL(parsed.url);
          const inferredTransport =
            parsed.transport ??
            (parsedUrl.hostname.toLowerCase().endsWith(".ts.net")
              ? "tailscale"
              : parsedUrl.protocol === "http:"
                ? "lan"
                : "tunnel");
          let token = parsed.token;
          if (parsed.tokenStdin) {
            const chunks: Buffer[] = [];
            for await (const chunk of process.stdin) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
            }
            const stdinToken = Buffer.concat(chunks).toString("utf8").trim();
            if (stdinToken.length < 8 || stdinToken.length > 512) {
              throw new HansonError("VALIDATION_ERROR", "Peer admin token from stdin must be 8-512 characters");
            }
            token = stdinToken;
          }
          const existingForId = parsed.id
            ? listLocalPeerNodes(homeDir).find((entry) => entry.id === parsed.id)
            : undefined;
          if (existingForId && existingForId.url !== parsed.url && !token) {
            const hadCredential = Boolean(
              backend.getSecret(peerAdminTokenKey(existingForId.id, existingForId.url)) ??
                backend.getSecret(peerAdminTokenKey(existingForId.id))
            );
            if (hadCredential) {
              throw new HansonError(
                "VALIDATION_ERROR",
                "Peer URL changed; provide a replacement admin token via --token-stdin (or remove and re-add the peer)."
              );
            }
          }
          const { peer, urlChanged, previousUrl } = upsertLocalPeerNode(homeDir, {
            ...(parsed.id ? { id: parsed.id } : {}),
            name: parsed.name,
            url: parsed.url,
            transport: inferredTransport,
          });
          if (urlChanged && previousUrl) {
            try {
              backend.deleteSecret(peerAdminTokenKey(peer.id, previousUrl));
              backend.deleteSecret(peerAdminTokenKey(peer.id));
            } catch {
              // Best-effort cleanup of previous endpoint credential.
            }
          }
          if (token) {
            backend.setSecret(peerAdminTokenKey(peer.id, peer.url), token);
          }
          invalidatePeerProbeCache(homeDir);
          const probed = await probeLocalPeerNodes(homeDir, {
            force: true,
            fetchImpl: context.fetchImpl,
            keychain: backend,
          });
          const live = probed.find((item) => item.id === peer.id);
          if (parsed.json) {
            writeOut(
              formatJson({
                peer: live ?? peer,
                tokenStored: Boolean(token || live?.hasAdminToken),
                configPath: getConfigPath(homeDir),
              })
            );
          } else {
            const statusText = live ? live.status : "saved";
            writeOut(
              `Saved peer "${peer.name}" (${peer.id}) -> ${peer.url} [${peer.transport}, ${statusText}]${
                token ? ` (admin token stored in ${backend.kind})` : ""
              }`
            );
          }
          return 0;
        }

        case "remove": {
          const existingPeer = listLocalPeerNodes(homeDir).find((entry) => entry.id === parsed.peerId);
          const removed = removeLocalPeerNode(homeDir, parsed.peerId);
          let tokenRemoved = false;
          try {
            if (existingPeer) {
              tokenRemoved = backend.deleteSecret(peerAdminTokenKey(parsed.peerId, existingPeer.url)) || tokenRemoved;
            }
            tokenRemoved = backend.deleteSecret(peerAdminTokenKey(parsed.peerId)) || tokenRemoved;
          } catch {
            // Best-effort keychain cleanup.
          }
          invalidatePeerProbeCache(homeDir);
          if (parsed.json) {
            writeOut(formatJson({ id: parsed.peerId, removed, tokenRemoved }));
          } else {
            writeOut(
              removed
                ? `Removed peer "${parsed.peerId}" from ${getConfigPath(homeDir)}.`
                : `Peer "${parsed.peerId}" was not found.`
            );
          }
          return 0;
        }
      }
      break;
    }

    case "init": {
      const [{ formatInitHuman, runInit }, { eligibleManagedSetup }] = await Promise.all([
        import("./init.ts"),
        import("./managed-npm.ts"),
      ]);
      const port = resolvePort(parsed.port);
      const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
      const client = createClient(port);
      let startup: string | undefined;
      const result = await runInit({
        homeDir,
        port,
        auto: parsed.auto,
        chooseProfile: !parsed.auto && !parsed.json && process.stdin.isTTY ? async names => {
          const { createInterface } = await import("node:readline/promises");
          const input = createInterface({input:process.stdin,output:process.stdout});
          try {
            names.forEach((name, i) => writeOut(String(i + 1) + ". " + name));
            return Number(await input.question("Attach a protected profile by number, or Enter for the default: "));
          } finally { input.close(); }
        } : undefined,
        chooseVault: !parsed.auto && !parsed.json && effectiveEnv.CI !== "true" && process.stdin.isTTY ? async choices => {
          const { createInterface } = await import("node:readline/promises");
          const input = createInterface({ input: process.stdin, output: process.stdout });
          try {
            choices.forEach(({ label }, i) => writeOut(`${i + 1}. ${label}`));
            return Number(await input.question("Set up a local password vault by number, or Enter to skip: "));
          } finally { input.close(); }
        } : undefined,
        configureInfisicalScope: !parsed.auto && !parsed.json && effectiveEnv.CI !== "true" && process.stdin.isTTY ? async () => {
          const { createInterface } = await import("node:readline/promises");
          const input = createInterface({ input: process.stdin, output: process.stdout });
          try {
            return await promptInfisicalScope((q) => input.question(q), writeOut);
          } finally { input.close(); }
        } : undefined,
        origin: parsed.origin,
        openDashboard: parsed.openDashboard,
        env: effectiveEnv,
        userHome: context.userHome,
        client,
        ensureDaemon: async () => {
          let daemon: Awaited<ReturnType<typeof ensurePackagedSetupDaemon>>;
          const eligible = parsed.auto && eligibleManagedSetup({
            disabled: parsed.noService,
            nonDefaultContext: Boolean(context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform || context.cliInvocation),
            explicitPort: parsed.port, port, env,
          });
          if (eligible) {
            daemon = await ensurePackagedSetupDaemon({ client, port, homeDir, env, eligible });
          } else {
            daemon = { started: await ensureDaemonRunning({ client, port, homeDir, env }) };
          }
          startup = daemon.startup;
          return daemon.started;
        },
        openBrowser: openDashboardInBrowser,
        cliInvocation: context.cliInvocation,
      });
      if (startup) {
        result.startup = startup;
        result.checklist.pop();
      }
      writeOut(parsed.json ? formatJson(result) : formatInitHuman(result));
      return 0;
    }

    case "vault": {
      const {
        bindVaultEntryForCli,
        configureInfisicalApiProvider,
        configureInfisicalCliScope,
        inspectVaultHealth,
        verifyVaultHealth,
      } = await import("../browser/credential-provider.ts");
      switch (parsed.subcommand) {
        case "status": {
          const vaults = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
          if (parsed.json) {
            writeOut(formatJson({ vaults }));
          } else {
            const lines = ["Local Password Vaults:"];
            for (const v of vaults) {
              const verification = v.verification ?? "unverified";
              const count = typeof v.mappedCount === "number" ? `, ${v.mappedCount} bound` : "";
              lines.push(`  - ${v.label} (${v.id}): ${v.state} [${verification}${count}]${v.setupHint ? ` — ${v.setupHint}` : ""}`);
            }
            writeOut(lines.join("\n"));
          }
          return 0;
        }
        case "connect": {
          const authMode = parsed.authMode;
          const isApi = authMode === "token" || authMode === "universal_auth";
          const result =
            authMode === "token" || authMode === "universal_auth"
              ? configureInfisicalApiProvider(homeDir, {
                  ...(parsed.apiUrl ? { apiUrl: parsed.apiUrl } : {}),
                  projectId: parsed.projectId,
                  environment: parsed.environment,
                  folder: parsed.folder,
                  authMode,
                  ...(authMode === "token"
                    ? { token: parsed.token ?? process.env.INFISICAL_TOKEN }
                    : {
                        clientId: parsed.clientId ?? process.env.INFISICAL_CLIENT_ID,
                        clientSecret: parsed.clientSecret ?? process.env.INFISICAL_CLIENT_SECRET,
                      }),
                })
              : configureInfisicalCliScope(homeDir, {
                  projectId: parsed.projectId,
                  environment: parsed.environment,
                  folder: parsed.folder,
                });
          const verified = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
          const inf = verified.find((v) => v.id === "infisical");
          const payload = {
            ...result,
            provider: "infisical",
            mode: isApi ? `direct-api:${authMode}` : "cli",
            state: inf?.state ?? "needs_setup",
            verification: inf?.verification ?? "unverified",
            ...(inf?.setupHint ? { setupHint: inf.setupHint } : {}),
          };
          writeOut(
            parsed.json
              ? formatJson(payload)
              : `Connected local Infisical (${isApi ? `Direct API ${authMode}` : "CLI"}, ${result.folder}) — status: ${payload.state} [${payload.verification}]${payload.setupHint ? ` (${payload.setupHint})` : ""}`,
          );
          return 0;
        }
        case "bind": {
          const { SqliteStateStore } = await import("../core/store.ts");
          const assertEligible = () => {
            if (parsed.profileId === "*") return;
            const dbPath = getDbPath(homeDir);
            if (!fs.existsSync(dbPath)) {
              throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found. Run hansonhub init --auto first.`);
            }
            const store = new SqliteStateStore(dbPath);
            try {
              const profile = store.getProfile(parsed.profileId);
              if (!profile) {
                throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found.`);
              }
              if (profile.isProtected) {
                throw new HansonError("FORBIDDEN", `Profile "${parsed.profileId}" is protected and cannot accept vault bindings.`);
              }
            } finally {
              store.close();
            }
          };
          const result = await bindVaultEntryForCli(
            homeDir,
            {
              profileId: parsed.profileId,
              origin: parsed.origin,
              key: parsed.key,
              ...(parsed.kind ? { kind: parsed.kind } : {}),
              ...(parsed.username ? { username: parsed.username } : {}),
              ...(parsed.label ? { label: parsed.label } : {}),
              ...(parsed.vault ? { vault: parsed.vault } : {}),
            },
            assertEligible,
          );
          writeOut(
            parsed.json
              ? formatJson(result)
              : result.created
                ? `Bound ${result.kind} "${parsed.key}" (${result.vault}) -> ${result.origin} on profile "${parsed.profileId}".`
                : `Binding already exists for "${parsed.key}" (${result.vault}) -> ${result.origin} on profile "${parsed.profileId}".`,
          );
          return 0;
        }
      }
      break;
    }

    case "service": {
      const [
        {
          inspectOsServiceStatus,
          installOsService,
          prepareWindowsServiceStop,
          uninstallOsService,
        },
        {
          inspectManagedNpmSource,
          setManagedNpmServiceOptOut,
          stageManagedNpmProgram,
        },
      ] = await Promise.all([import("./service.ts"), import("./managed-npm.ts")]);
      const port = resolvePort(parsed.port);
      const isolated = homeDir !== path.resolve(resolveHansonHome({ ...env, HANSONHUB_HOME: undefined }));
      if (port !== HANSON_DEFAULT_PORT && !isolated) {
        throw new HansonError("VALIDATION_ERROR", "Use a separate HANSONHUB_HOME for a service on a nondefault port.");
      }
      const serviceOptions = {
        homeDir,
        port,
        dryRun: parsed.dryRun,
        platform: context.platform,
        userHome: context.userHome,
        isolated,
      };
      const hasLiveDaemonState = (): boolean => {
        const statePath = getDaemonStatePath(homeDir);
        if (!fs.existsSync(statePath)) return false;
        try {
          const parsedState = JSON.parse(fs.readFileSync(statePath, "utf8")) as { pid?: unknown };
          const pid = typeof parsedState.pid === "number" ? parsedState.pid : NaN;
          if (!Number.isInteger(pid) || pid <= 0) return true;
          try {
            process.kill(pid, 0);
            return true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === "ESRCH") {
              // Stale daemon.json left behind by an uncleanly terminated process.
              fs.rmSync(statePath, { force: true });
              return false;
            }
            return true;
          }
        } catch {
          return true;
        }
      };
      switch (parsed.subcommand) {
        case "install": {
          if (!parsed.dryRun && (await isDaemonHealthy(createClient(port)) || hasLiveDaemonState())) {
            throw new HansonError("INTERNAL_ERROR", "Stop the running daemon before installing or refreshing its login service.");
          }
          const source = !parsed.dryRun ? inspectManagedNpmSource(CLI_VERSION) : null;
          const result = installOsService({
            ...serviceOptions,
            ...(source ? stageManagedNpmProgram(homeDir, source) : {}),
          });
          if (result.installed) setManagedNpmServiceOptOut(homeDir, false);
          writeOut(formatServiceMutation(result, parsed.json));
          return result.dryRun || result.installed ? 0 : 1;
        }
        case "uninstall": {
          let releaseStopIntent = () => {};
          let removed = false;
          try {
            if (!parsed.dryRun && inspectOsServiceStatus(serviceOptions).definitionExists) {
              const client = createClient(port);
              const daemonStatePath = getDaemonStatePath(homeDir);
              releaseStopIntent = prepareWindowsServiceStop(serviceOptions);
              if (await isDaemonHealthy(client)) {
                await verifyDaemonHome(client, port, homeDir);
                await client.stopDaemon({ stopBrowsers: parsed.withBrowsers === true });
              } else if (hasLiveDaemonState()) {
                throw new HansonError("INTERNAL_ERROR",
                  "Daemon state is present but its control endpoint is unreachable. Service registration was left intact.");
              }
              const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
              while (fs.existsSync(daemonStatePath) || await isDaemonHealthy(client)) {
                if (Date.now() >= deadline) {
                  throw new HansonError("INTERNAL_ERROR", "Daemon did not stop cleanly. Service registration was left intact.");
                }
                await Bun.sleep(DAEMON_BOOT_POLL_MS);
              }
            }
            const result = uninstallOsService(serviceOptions);
            removed = result.removed;
            if (!parsed.dryRun && !result.failed) setManagedNpmServiceOptOut(homeDir, true);
            writeOut(formatServiceMutation(result, parsed.json));
            return result.failed ? 1 : 0;
          } finally {
            // Retain the stop signal after successful removal until explicit reinstall.
            if (!removed) releaseStopIntent();
          }
        }
        case "status": {
          const status = inspectOsServiceStatus(serviceOptions);
          writeOut(formatServiceStatus(status, parsed.json));
          return 0;
        }
      }
      break;
    }

    case "update": {
      const {
        checkForUpdates,
        formatPerformUpdateResult,
        formatUpdateResult,
        performUpdate,
      } = await import("./update.ts");
      if (parsed.checkOnly) {
        const result = await checkForUpdates({ fetchImpl: context.fetchImpl });
        writeOut(formatUpdateResult(result, parsed.json));
        return 0;
      }
      const result = await performUpdate({
        fetchImpl: context.fetchImpl,
        homeDir,
      });
      writeOut(formatPerformUpdateResult(result, parsed.json));
      return result.status === "verification_failed" || result.status === "replace_failed" || result.status === "busy"
        ? 1
        : 0;
    }

    case "login": {
      const { formatDeviceCodePrompt, formatLoginResult, runLogin } = await import("./login.ts");
      const result = await runLogin({
        homeDir,
        nodeId: parsed.nodeId,
        consoleUrl: parsed.consoleUrl,
        openBrowser: parsed.openBrowser,
        timeoutMs: parsed.timeoutMs,
        env,
        platform: context.platform,
        fetchImpl: context.fetchImpl,
        sleepImpl: context.sleepImpl,
        nowImpl: context.nowImpl,
        openUrl: context.openBrowser ?? openDashboardInBrowser,
        onDeviceCode: (info) => {
          context.onLoginDeviceCode?.(info);
          if (!parsed.json) {
            writeOut(formatDeviceCodePrompt(info));
          }
        },
      });
      writeOut(formatLoginResult(result, parsed.json));

      const interactiveOnboard =
        !parsed.json &&
        !parsed.noOnboard &&
        env.CI !== "true" &&
        (context.promptQuestion !== undefined || (process.stdin.isTTY && process.stdout.isTTY));

      if (interactiveOnboard) {
        const ask =
          context.promptQuestion ??
          (async (question: string) => {
            const { createInterface } = await import("node:readline/promises");
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            try {
              return await rl.question(question);
            } finally {
              rl.close();
            }
          });
        await runPostLoginOnboarding({
          homeDir,
          port: resolvePort(parsed.port),
          env,
          userHome: context.userHome,
          cliInvocation: context.cliInvocation,
          createClient,
          ask,
          writeOut,
          nonDefaultContext: Boolean(
            context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform || context.cliInvocation
          ),
          explicitPort: parsed.port,
          remoteMcpUrl: result.remoteMcpUrl,
        });
      }
      return 0;
    }

    case "pair": {
      const { formatPairResult, runPair } = await import("./pair.ts");
      const result = await runPair({
        homeDir,
        nodeId: parsed.nodeId,
        name: parsed.name,
        relayUrl: parsed.relayUrl,
        supabaseUrl: parsed.supabaseUrl,
        anonKey: parsed.anonKey,
        ttlHours: parsed.ttlHours,
        env,
        platform: context.platform,
        fetchImpl: context.fetchImpl,
      });
      writeOut(formatPairResult(result, parsed.json));
      return 0;
    }
  }

  return 0;
}
