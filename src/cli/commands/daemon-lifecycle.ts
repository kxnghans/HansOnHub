import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  HANSON_DEFAULT_HOST,
  HansonError,
  getAdminTokenPath,
  getDaemonStatePath,
} from "../../contracts/index.ts";
import {
  DAEMON_LOG_STDIO_ENV,
  rotateDaemonLogIfNeeded,
} from "../../server/daemon-log.ts";
import { CLI_VERSION } from "../args.ts";
import type { HansonAdminClient } from "../client.ts";
import { DAEMON_BOOT_POLL_MS, DAEMON_BOOT_TIMEOUT_MS } from "./context.ts";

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

/**
 * Best-effort local browser opener for `hansonhub up` and `hansonhub login`.
 * Validates HTTP/HTTPS schemes and avoids `cmd.exe` on Windows so query parameters containing
 * `&` (such as `cli_port=...&cli_state=...&node_id=...`) are never truncated or interpreted.
 */
export function openDashboardInBrowser(url: string): void {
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

export async function isDaemonHealthy(client: HansonAdminClient): Promise<boolean> {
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
export async function ensureDaemonRunning(params: {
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
    const { runMatchingWindowsTask } = await import("../service.ts");
    if (!runMatchingWindowsTask(params)) {
      spawnDetachedDaemon(params);
    }
  }

  return waitForDaemon(params.client, params.port);
}

export async function verifyDaemonHome(client: HansonAdminClient, port: number, homeDir: string): Promise<void> {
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

export async function ensurePackagedSetupDaemon(params: {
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
  } = await import("../managed-npm.ts");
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

  const { inspectOsServiceStatus, installOsService, runMatchingOsService } = await import("../service.ts");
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

export function readAdminTokenSafe(homeDir: string): string | null {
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
export function readRunningDaemonPortSafe(homeDir: string): number | null {
  return readRunningDaemonStateSafe(homeDir)?.port ?? null;
}
