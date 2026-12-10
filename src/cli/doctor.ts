import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { discoverBrowser as discoverBrowserFromRuntime } from "../browser/discovery";
import { inspectStaleProfileLocks, isProcessAlive } from "../browser/launcher";
import { inspectCloudEnv } from "../cloud/config";
import {
  CLIENT_ID_PLACEHOLDER,
  resolveCliInvocation,
} from "../contracts/onboarding";
import {
  HANSON_DEFAULT_HOST,
  getAdminTokenPath,
  getDaemonStatePath,
  getDbPath,
  getProfilesRootDir,
  resolveHansonPort,
} from "../contracts/paths";
import { buildRemoteMcpUrl, parseRelayConfig } from "../contracts/relay";
import type {
  DiscoveredBrowser,
  DoctorCheck,
  DoctorReport,
} from "../contracts/types";
import { mergeConfigIntoEnv, resolveKeychainBackend } from "../core/config-store";
import { assertLoopbackBaseUrl } from "./client";

export { isProcessAlive };

const HEALTH_PROBE_TIMEOUT_MS = 600;
const CLI_PROBE_TIMEOUT_MS = 1_500;

export interface RunDoctorOptions {
  homeDir: string;
  port?: number;
  fix?: boolean;
  env?: NodeJS.ProcessEnv;
  userHome?: string;
  platform?: NodeJS.Platform;
  discoverBrowserFn?: (env: NodeJS.ProcessEnv) => DiscoveredBrowser | null;
  commandExistsFn?: (command: string) => boolean;
}

/**
 * Discover a supported local Chromium-family executable across Windows, macOS, and Linux.
 * Delegates directly to the shared browser runtime discovery logic (DRY).
 */
export function discoverLocalBrowser(
  env: NodeJS.ProcessEnv = process.env
): DiscoveredBrowser | null {
  return discoverBrowserFromRuntime(env);
}

/** Return OS-specific browser installation commands shown when no Chromium-family binary is found. */
export function getBrowserInstallCommands(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "darwin") {
    return ["brew install --cask google-chrome", "npx playwright install chromium"];
  }
  if (platform === "win32") {
    return [
      "winget install Google.Chrome",
      "winget install Microsoft.Edge",
      "npx playwright install chromium",
    ];
  }
  return ["sudo apt-get install -y chromium", "npx playwright install chromium"];
}

/** Best-effort file removal that tolerates transient Windows EBUSY/EPERM locks. */
function safeUnlink(filePath: string): boolean {
  try {
    fs.rmSync(filePath, { force: true });
    return true;
  } catch {
    return false;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check whether an optional external CLI binary (`op`, `bw`) is available on PATH. */
function defaultCommandExists(command: string, platform: NodeJS.Platform): boolean {
  const probeCmd = platform === "win32" ? "where" : "which";
  try {
    const res = spawnSync(probeCmd, [command], {
      encoding: "utf8",
      timeout: CLI_PROBE_TIMEOUT_MS,
      stdio: "ignore",
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

/** Read the first active client ID from local SQLite when repairing MCP client configs. */
function readFirstActiveClientId(homeDir: string): string {
  const dbPath = getDbPath(homeDir);
  if (!fs.existsSync(dbPath)) {
    return CLIENT_ID_PLACEHOLDER;
  }
  let db: Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db
      .query("SELECT id FROM clients WHERE revoked_at IS NULL ORDER BY created_at ASC LIMIT 1")
      .get() as { id?: string } | null;
    return typeof row?.id === "string" && row.id.trim().length > 0
      ? row.id.trim()
      : CLIENT_ID_PLACEHOLDER;
  } catch {
    return CLIENT_ID_PLACEHOLDER;
  } finally {
    db?.close();
  }
}

/** Check 1: Verify Bun runtime and embedded SQLite availability. */
function checkRuntime(platform: NodeJS.Platform): DoctorCheck {
  let db: Database | null = null;
  try {
    db = new Database(":memory:");
    const row = db.query("SELECT sqlite_version() AS version").get() as { version?: string } | null;
    const sqliteVersion = row?.version ?? "unknown";
    return {
      name: "runtime",
      status: "ok",
      summary: `Bun ${Bun.version} with SQLite ${sqliteVersion} available`,
      details: {
        bunVersion: Bun.version,
        sqliteVersion,
        platform,
        arch: process.arch,
      },
    };
  } catch {
    return {
      name: "runtime",
      status: "fail",
      summary: `Bun ${Bun.version} failed to initialize bun:sqlite`,
      details: {
        bunVersion: Bun.version,
        sqliteAvailable: false,
        platform,
      },
    };
  } finally {
    db?.close();
  }
}

/** Check 2: Verify a supported Chromium-family browser binary is installed locally. */
function checkBrowser(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  discoverFn: (env: NodeJS.ProcessEnv) => DiscoveredBrowser | null
): DoctorCheck {
  const discovered = discoverFn(env);
  if (!discovered) {
    const installCommands = getBrowserInstallCommands(platform);
    const installHint = installCommands.join(" OR ");
    return {
      name: "browser",
      status: "fail",
      summary: `No Chromium, Chrome, Edge, or Playwright Chromium binary found. Install with: ${installHint}`,
      details: {
        found: false,
        kind: null,
        platform,
        installHint,
      },
    };
  }

  return {
    name: "browser",
    status: "ok",
    summary: `Found ${discovered.kind} at ${discovered.executablePath}`,
    details: {
      found: true,
      kind: discovered.kind,
      executablePath: discovered.executablePath,
    },
  };
}

/** Attempt an exclusive loopback bind to confirm a TCP port is currently free. */
function probePortBindable(host: string, port: number): Promise<{ available: boolean; code: string | null }> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (err: NodeJS.ErrnoException) => {
      resolve({ available: false, code: err.code ?? "EADDRINUSE" });
    });
    server.once("listening", () => {
      server.close(() => {
        resolve({ available: true, code: null });
      });
    });
    server.listen({ host, port, exclusive: true });
  });
}

/** Check 3: Verify loopback port is free or serving a healthy HansOnHub daemon vs occupied. */
async function checkPort(port: number): Promise<DoctorCheck> {
  const host = HANSON_DEFAULT_HOST;

  // Probe bindability first (<1ms) so free ports skip Windows loopback TCP SYN retry delays.
  const probe = await probePortBindable(host, port);
  if (probe.available) {
    return {
      name: "port",
      status: "ok",
      summary: `Loopback port ${host}:${port} is free`,
      details: {
        host,
        port,
        state: "available",
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_PROBE_TIMEOUT_MS);

  try {
    const response = await fetch(`http://${host}:${port}/api/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const isHealthyHanson =
      response.ok &&
      typeof payload === "object" &&
      payload !== null &&
      (payload as { ok?: unknown }).ok === true &&
      (payload as { service?: unknown }).service === "hansonhub";

    if (isHealthyHanson) {
      return {
        name: "port",
        status: "ok",
        summary: `Healthy HansOnHub daemon responding on ${host}:${port}`,
        details: {
          host,
          port,
          state: "hanson_running",
        },
      };
    }

    return {
      name: "port",
      status: "fail",
      summary: `Port conflict on ${host}:${port}: another HTTP service responded (HTTP ${response.status})`,
      details: {
        host,
        port,
        state: "port_conflict",
        httpStatus: response.status,
      },
    };
  } catch {
    // Occupied port did not answer HTTP cleanly; report the bind error below.
  } finally {
    clearTimeout(timer);
  }

  return {
    name: "port",
    status: "fail",
    summary: `Port conflict on ${host}:${port}: occupied by another local process`,
    details: {
      host,
      port,
      state: "port_conflict",
      errorCode: probe.code,
    },
  };
}

/** Check 4: Inspect daemon.json PID liveness and optionally clean stale daemon state. */
function checkDaemonState(homeDir: string, fix: boolean): DoctorCheck {
  const statePath = getDaemonStatePath(homeDir);
  if (!fs.existsSync(statePath)) {
    return {
      name: "daemon_state",
      status: "ok",
      summary: "No daemon.json present (daemon stopped)",
      details: {
        state: "stopped",
        filePresent: false,
        cleaned: false,
      },
    };
  }

  let parsedPid: number | null = null;
  let parsedPort: number | null = null;
  let parseValid = false;

  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as unknown;
    if (typeof raw === "object" && raw !== null) {
      const record = raw as Record<string, unknown>;
      if (typeof record.pid === "number" && Number.isInteger(record.pid)) {
        parsedPid = record.pid;
        parseValid = true;
      }
      if (typeof record.port === "number" && Number.isInteger(record.port)) {
        parsedPort = record.port;
      }
    }
  } catch {
    parseValid = false;
  }

  if (parseValid && parsedPid !== null && isProcessAlive(parsedPid)) {
    return {
      name: "daemon_state",
      status: "ok",
      summary: `Daemon process PID ${parsedPid} is active`,
      details: {
        state: "running",
        filePresent: true,
        pid: parsedPid,
        port: parsedPort,
      },
    };
  }

  if (fix) {
    safeUnlink(statePath);
    return {
      name: "daemon_state",
      status: "ok",
      summary:
        parsedPid !== null
          ? `Removed stale daemon.json for dead PID ${parsedPid}`
          : "Removed unreadable stale daemon.json",
      details: {
        state: "cleaned",
        filePresent: false,
        stalePid: parsedPid,
        cleaned: true,
      },
    };
  }

  return {
    name: "daemon_state",
    status: "warn",
    summary:
      parsedPid !== null
        ? `Stale daemon.json found for dead PID ${parsedPid}; re-run with --fix`
        : "Corrupt daemon.json found; re-run with --fix",
    details: {
      state: "stale",
      filePresent: true,
      stalePid: parsedPid,
      cleaned: false,
    },
  };
}

/** Check 5: Scan profile runtime files and Chromium lock files for dead/orphaned state. */
async function checkBrowserProfiles(homeDir: string, fix: boolean): Promise<DoctorCheck> {
  const profilesDir = getProfilesRootDir(homeDir);
  if (!fs.existsSync(profilesDir)) {
    return {
      name: "browser_profiles",
      status: "ok",
      summary: "No browser profiles initialized yet",
      details: {
        profileCount: 0,
        activeProfiles: 0,
        staleRuntimeFiles: 0,
        staleLockFiles: 0,
        cleanedCount: 0,
      },
    };
  }

  // Delegate directly to the shared browser runtime inspection/cleanup helper so doctor and
  // launcher apply identical conservative ownership decisions.
  const report = await inspectStaleProfileLocks(homeDir, { remove: fix });
  const profileCount = report.profileCount;
  const activeCount = report.activeProfileIds.length;
  const staleRuntimeFiles = report.staleRuntimeProfileIds.length;
  const staleLockFiles = report.staleLockPaths.length;
  const cleanedCount = report.cleanedProfileIds.length + report.cleanedLockPaths.length;
  const remainingRuntime = staleRuntimeFiles - report.cleanedProfileIds.length;
  const remainingLocks = staleLockFiles - report.cleanedLockPaths.length;

  const totalStale = staleRuntimeFiles + staleLockFiles;
  if (totalStale > 0 && !fix) {
    return {
      name: "browser_profiles",
      status: "warn",
      summary: `Found ${staleRuntimeFiles} stale runtime file(s) and ${staleLockFiles} stale browser lock(s); re-run with --fix`,
      details: {
        profileCount,
        activeProfiles: activeCount,
        staleRuntimeFiles,
        staleLockFiles,
        cleanedCount: 0,
      },
    };
  }

  const summary =
    cleanedCount > 0
      ? `Cleaned ${cleanedCount} stale browser runtime/lock file(s); ${activeCount} active profile(s)`
      : `${profileCount} profile(s) inspected, ${activeCount} active, no stale locks`;

  return {
    name: "browser_profiles",
    status: "ok",
    summary,
    details: {
      profileCount,
      activeProfiles: activeCount,
      staleRuntimeFiles: remainingRuntime,
      staleLockFiles: remainingLocks,
      cleanedCount,
    },
  };
}

/**
 * Check 6: Verify loopback MCP endpoint format and local state readiness.
 * Never reads admin token contents, client token hashes, cookies, or page payloads.
 */
function checkMcpConfig(homeDir: string, port: number): DoctorCheck {
  const endpointUrl = `http://${HANSON_DEFAULT_HOST}:${port}/mcp`;
  try {
    assertLoopbackBaseUrl(endpointUrl);
  } catch {
    return {
      name: "mcp_config",
      status: "fail",
      summary: "Configured MCP endpoint is not a valid loopback URL",
      details: {
        loopbackOnly: false,
      },
    };
  }

  const dbPath = getDbPath(homeDir);
  const dbPresent = fs.existsSync(dbPath);
  const adminTokenPresent = fs.existsSync(getAdminTokenPath(homeDir));

  let activeClientsCount: number | null = null;
  if (dbPresent) {
    let db: Database | null = null;
    try {
      db = new Database(dbPath, { readonly: true });
      const row = db
        .query("SELECT COUNT(*) AS count FROM clients WHERE revoked_at IS NULL")
        .get() as { count?: number } | null;
      activeClientsCount = typeof row?.count === "number" ? row.count : 0;
    } catch {
      activeClientsCount = null;
    } finally {
      db?.close();
    }
  }

  if (!dbPresent || !adminTokenPresent) {
    return {
      name: "mcp_config",
      status: "warn",
      summary: `Loopback MCP endpoint ${endpointUrl} valid; run "hansonhub up" to initialize local state`,
      details: {
        endpoint: endpointUrl,
        loopbackOnly: true,
        dbPresent,
        adminTokenPresent,
        activeClientsCount,
      },
    };
  }

  return {
    name: "mcp_config",
    status: "ok",
    summary: `Loopback MCP endpoint ${endpointUrl} configured (${activeClientsCount ?? 0} active client(s))`,
    details: {
      endpoint: endpointUrl,
      loopbackOnly: true,
      dbPresent,
      adminTokenPresent,
      activeClientsCount,
    },
  };
}

type ClientEntryState =
  | "not_found"
  | "unconfigured"
  | "configured"
  | "malformed"
  | "invalid_json"
  | "repaired";

function isValidJsonMcpEntry(entry: unknown): boolean {
  if (!isPlainRecord(entry)) {
    return false;
  }
  const hasHttpUrl =
    (typeof entry.url === "string" && /^https?:\/\//i.test(entry.url.trim())) ||
    (typeof entry.serverUrl === "string" && /^https?:\/\//i.test(entry.serverUrl.trim()));
  if (hasHttpUrl) {
    return true;
  }

  const command = typeof entry.command === "string" ? entry.command.trim() : "";
  if (command.length === 0 || command === "hanson") {
    return false;
  }
  if ("args" in entry) {
    if (!Array.isArray(entry.args) || !entry.args.every((item) => typeof item === "string")) {
      return false;
    }
  }
  return true;
}

/**
 * Inspect a JSON MCP client config file (Claude Code or Cursor) for a `hansonhub` entry.
 * With `fix=true`, repairs malformed `mcpServers.hansonhub` (or legacy `hanson`) entries in place
 * while leaving all other keys and MCP servers untouched.
 */
function inspectJsonMcpClient(
  filePath: string,
  fix: boolean,
  defaultClientId: string
): ClientEntryState {
  if (!fs.existsSync(filePath)) {
    return "not_found";
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return "invalid_json";
  }

  if (!isPlainRecord(parsed)) {
    return "invalid_json";
  }

  const rawServers = parsed.mcpServers;
  if (rawServers === undefined) {
    return "unconfigured";
  }
  if (!isPlainRecord(rawServers)) {
    return "malformed";
  }

  const hasHansonHub = Object.prototype.hasOwnProperty.call(rawServers, "hansonhub");
  const hasLegacyAlias = Object.prototype.hasOwnProperty.call(rawServers, "hanson");

  if (!hasHansonHub && !hasLegacyAlias) {
    return "unconfigured";
  }

  if (hasHansonHub && !hasLegacyAlias && isValidJsonMcpEntry(rawServers.hansonhub)) {
    return "configured";
  }

  if (!fix) {
    return "malformed";
  }

  // Repair only the HansOnHub server entry, preserving all other servers and top-level keys.
  const invocation = resolveCliInvocation();
  const nextServers: Record<string, unknown> = { ...rawServers };
  delete nextServers.hanson;
  nextServers.hansonhub = {
    command: invocation.command,
    args: [...invocation.baseArgs, "mcp", "--client", defaultClientId],
  };

  const nextRoot: Record<string, unknown> = {
    ...parsed,
    mcpServers: nextServers,
  };
  fs.writeFileSync(filePath, `${JSON.stringify(nextRoot, null, 2)}\n`, "utf8");
  return "repaired";
}

/** Inspect Codex `~/.codex/config.toml` for a valid `[mcp_servers.hansonhub]` table. */
function inspectCodexTomlClient(filePath: string): ClientEntryState {
  if (!fs.existsSync(filePath)) {
    return "not_found";
  }

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return "malformed";
  }

  const lines = content.split(/\r?\n/);
  const sectionIdx = lines.findIndex((line) => /^\s*\[mcp_servers\.hansonhub\]\s*$/.test(line));
  if (sectionIdx < 0) {
    const legacyIdx = lines.findIndex((line) => /^\s*\[mcp_servers\.hanson\]\s*$/.test(line));
    return legacyIdx >= 0 ? "malformed" : "unconfigured";
  }

  let hasValidCommandOrUrl = false;
  for (let i = sectionIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^\s*\[/.test(line)) {
      break;
    }
    const cmdMatch = /^\s*command\s*=\s*"([^"]*)"/.exec(line);
    if (cmdMatch && cmdMatch[1] && cmdMatch[1].trim() !== "" && cmdMatch[1].trim() !== "hanson") {
      hasValidCommandOrUrl = true;
    }
    const urlMatch = /^\s*url\s*=\s*"([^"]*)"/.exec(line);
    if (urlMatch && urlMatch[1] && /^https?:\/\//i.test(urlMatch[1].trim())) {
      hasValidCommandOrUrl = true;
    }
  }

  return hasValidCommandOrUrl ? "configured" : "malformed";
}

/**
 * Check 7: Inspect Claude Code, Cursor, and Codex MCP client configurations.
 * Safely repairs malformed JSON entries when `--fix` is passed without touching other servers.
 */
function checkMcpClients(homeDir: string, userHome: string, fix: boolean): DoctorCheck {
  const defaultClientId = readFirstActiveClientId(homeDir);
  const claudeState = inspectJsonMcpClient(path.join(userHome, ".claude.json"), fix, defaultClientId);
  const cursorState = inspectJsonMcpClient(
    path.join(userHome, ".cursor", "mcp.json"),
    fix,
    defaultClientId
  );
  const codexState = inspectCodexTomlClient(path.join(userHome, ".codex", "config.toml"));

  const states = [claudeState, cursorState, codexState];
  const configuredCount = states.filter((s) => s === "configured" || s === "repaired").length;
  const malformedCount = states.filter((s) => s === "malformed" || s === "invalid_json").length;
  const repairedCount = states.filter((s) => s === "repaired").length;

  const details = {
    claudeCode: claudeState,
    cursor: cursorState,
    codex: codexState,
    configuredCount,
    malformedCount,
    repairedCount,
  };

  if (malformedCount > 0) {
    return {
      name: "mcp_clients",
      status: "warn",
      summary: `Found ${malformedCount} malformed MCP client entry/file(s); re-run with --fix to repair JSON entries safely`,
      details,
    };
  }

  if (repairedCount > 0) {
    return {
      name: "mcp_clients",
      status: "ok",
      summary: `Repaired ${repairedCount} HansOnHub MCP client config entry/entries (${configuredCount} configured)`,
      details,
    };
  }

  return {
    name: "mcp_clients",
    status: "ok",
    summary:
      configuredCount > 0
        ? `${configuredCount} AI client(s) configured with HansOnHub MCP`
        : 'No AI client MCP entries configured yet; run "hansonhub init --auto"',
    details,
  };
}

/**
 * Check 8: Report active OS Keychain backend and optional 1Password (`op`) / Bitwarden (`bw`) CLIs.
 * Does not read secret values, keeping Guest Mode free of OS keychain unlock prompts.
 */
function checkKeychain(
  homeDir: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  commandExists: (cmd: string) => boolean
): DoctorCheck {
  const backend = resolveKeychainBackend(homeDir, env, platform);
  const opCliAvailable = commandExists("op");
  const bwCliAvailable = commandExists("bw");

  const extras: string[] = [];
  if (opCliAvailable) {
    extras.push("1Password CLI (op)");
  }
  if (bwCliAvailable) {
    extras.push("Bitwarden CLI (bw)");
  }
  const extrasNote =
    extras.length > 0 ? ` | Optional secret CLIs: ${extras.join(", ")}` : "";

  return {
    name: "keychain",
    status: "ok",
    summary: `Keychain backend: ${backend.kind}${extrasNote}`,
    details: {
      backend: backend.kind,
      opCliAvailable,
      bwCliAvailable,
    },
  };
}

/**
 * Check 9: Validate optional Phase 2 cloud control-plane configuration without making
 * outbound network calls or exposing any key material.
 */
function checkCloudSync(env: NodeJS.ProcessEnv): DoctorCheck {
  const inspection = inspectCloudEnv(env);

  if (inspection.state === "guest") {
    return {
      name: "cloud_sync",
      status: "ok",
      summary: "Guest mode active (local-only, zero outbound cloud calls)",
      details: {
        mode: "guest",
        state: "guest_mode",
        configured: false,
        anonKeyConfigured: false,
      },
    };
  }

  if (inspection.state === "configured") {
    const { config } = inspection;
    const nodeSummary = config.nodeId ? `node ${config.nodeId}` : "unpaired node";
    return {
      name: "cloud_sync",
      status: "ok",
      summary: `Cloud control plane configured for ${config.supabaseUrl} (${nodeSummary})`,
      details: {
        mode: "connected",
        state: "configured",
        configured: true,
        supabaseOrigin: config.supabaseUrl,
        anonKeyConfigured: true,
        nodeId: config.nodeId,
        environment: config.environment,
      },
    };
  }

  return {
    name: "cloud_sync",
    status: "fail",
    summary: `Invalid cloud configuration: ${inspection.reason}`,
    details: {
      mode: "invalid",
      state: "invalid_config",
      configured: false,
      anonKeyConfigured: inspection.anonKeyPresent,
    },
  };
}

/**
 * Check 10: Validate optional remote MCP relay configuration without making
 * outbound network calls or exposing HANSONHUB_RELAY_SECRET.
 */
function checkRelay(env: NodeJS.ProcessEnv): DoctorCheck {
  const rawUrl = (env.HANSONHUB_RELAY_URL ?? "").trim();
  const rawSecret = (env.HANSONHUB_RELAY_SECRET ?? "").trim();
  const secretConfigured = rawSecret.length > 0;

  if (rawUrl.length === 0) {
    return {
      name: "relay",
      status: "ok",
      summary: "Local-only loopback mode (relay disabled)",
      details: {
        enabled: false,
        state: "local_only",
        secretConfigured,
      },
    };
  }

  try {
    const config = parseRelayConfig(env);
    if (!config) {
      return {
        name: "relay",
        status: "ok",
        summary: "Local-only loopback mode (relay disabled)",
        details: {
          enabled: false,
          state: "local_only",
          secretConfigured,
        },
      };
    }

    const remoteMcpUrl = buildRemoteMcpUrl(config.relayUrl, config.nodeId);
    return {
      name: "relay",
      status: "ok",
      summary: `Relay configured for ${config.relayUrl} (node ${config.nodeId})`,
      details: {
        enabled: true,
        state: "configured",
        relayOrigin: config.relayUrl,
        nodeId: config.nodeId,
        remoteMcpUrl,
        secretConfigured: true,
      },
    };
  } catch (err) {
    const rawReason = err instanceof Error ? err.message : "Invalid relay configuration";
    const scrubbed = rawSecret ? rawReason.split(rawSecret).join("[REDACTED]") : rawReason;
    return {
      name: "relay",
      status: "fail",
      summary: `Invalid relay configuration: ${scrubbed}`,
      details: {
        enabled: false,
        state: "invalid_config",
        secretConfigured,
      },
    };
  }
}

/**
 * Execute all local secret-free diagnostics and return a structured report suitable
 * for both `--json` automation and human-readable CLI output.
 */
export async function runDoctor(options: RunDoctorOptions): Promise<DoctorReport> {
  const rawEnv = options.env ?? process.env;
  const env = mergeConfigIntoEnv(options.homeDir, rawEnv);
  const port = options.port ?? resolveHansonPort(env);
  const fix = options.fix === true;
  const platform = options.platform ?? process.platform;
  const userHome = options.userHome ?? os.homedir();
  const discoverFn = options.discoverBrowserFn ?? discoverLocalBrowser;
  const commandExists =
    options.commandExistsFn ?? ((cmd: string) => defaultCommandExists(cmd, platform));

  const checks: DoctorCheck[] = [
    checkRuntime(platform),
    checkBrowser(env, platform, discoverFn),
    await checkPort(port),
    checkDaemonState(options.homeDir, fix),
    await checkBrowserProfiles(options.homeDir, fix),
    checkMcpConfig(options.homeDir, port),
    checkMcpClients(options.homeDir, userHome, fix),
    checkKeychain(options.homeDir, env, platform, commandExists),
    checkCloudSync(env),
    checkRelay(env),
  ];

  return {
    ok: checks.every((check) => check.status !== "fail"),
    checkedAt: new Date().toISOString(),
    runtime: {
      bunVersion: Bun.version,
      platform,
      homeDir: options.homeDir,
    },
    checks,
  };
}

/** Render a concise, secret-free human-readable diagnostic summary for terminal output. */
export function formatDoctorHuman(report: DoctorReport): string {
  const statusLabel: Record<DoctorCheck["status"], string> = {
    ok: "[OK]  ",
    warn: "[WARN]",
    fail: "[FAIL]",
  };

  const lines: string[] = [
    `HansOnHub Doctor — ${report.ok ? "READY" : "ISSUES DETECTED"}`,
    `Runtime: Bun ${report.runtime.bunVersion} (${report.runtime.platform}) | Home: ${report.runtime.homeDir}`,
    "",
  ];

  for (const check of report.checks) {
    lines.push(`${statusLabel[check.status]} ${check.name}: ${check.summary}`);
  }

  return lines.join("\n");
}
