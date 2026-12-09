import { Database } from "bun:sqlite";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  HANSON_DEFAULT_HOST,
  getAdminTokenPath,
  getDaemonStatePath,
  getDbPath,
  getProfilesRootDir,
  resolveHansonPort,
} from "../contracts/paths";
import type {
  BrowserKind,
  DiscoveredBrowser,
  DoctorCheck,
  DoctorReport,
} from "../contracts/types";
import { assertLoopbackBaseUrl } from "./client";

const HEALTH_PROBE_TIMEOUT_MS = 600;
const CHROMIUM_LOCK_FILENAMES = [
  "SingletonLock",
  "SingletonSocket",
  "SingletonCookie",
  "lockfile",
] as const;

export interface RunDoctorOptions {
  homeDir: string;
  port?: number;
  fixStale?: boolean;
}

interface BrowserCandidate {
  readonly kind: BrowserKind;
  readonly executablePath: string;
}

/**
 * Determine whether an OS process ID currently exists.
 * Signal 0 probes existence without terminating or disturbing the target process.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    return code === "EPERM";
  }
}

/**
 * Collect candidate Playwright Chromium executables from standard cache roots,
 * ordered newest revision first so doctor reports the preferred runtime binary.
 */
function findPlaywrightChromiumCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const roots: string[] = [];
  const customCache = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (customCache && customCache !== "0") {
    roots.push(path.resolve(customCache));
  }

  if (process.platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    roots.push(path.join(localAppData, "ms-playwright"));
  } else if (process.platform === "darwin") {
    roots.push(path.join(os.homedir(), "Library", "Caches", "ms-playwright"));
  } else {
    roots.push(path.join(os.homedir(), ".cache", "ms-playwright"));
  }

  const relativeExecutables =
    process.platform === "win32"
      ? [path.join("chrome-win", "chrome.exe"), path.join("chrome-win64", "chrome.exe")]
      : process.platform === "darwin"
        ? [
            path.join("chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
            path.join("chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"),
            path.join("chrome-mac-x64", "Chromium.app", "Contents", "MacOS", "Chromium"),
          ]
        : [path.join("chrome-linux", "chrome"), path.join("chrome-linux64", "chrome")];

  const found: BrowserCandidate[] = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) {
      continue;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }

    const chromiumDirs = entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("chromium-"))
      .map((entry) => entry.name)
      .sort()
      .reverse();

    for (const dirName of chromiumDirs) {
      for (const rel of relativeExecutables) {
        const candidatePath = path.join(root, dirName, rel);
        if (fs.existsSync(candidatePath)) {
          found.push({ kind: "playwright-chromium", executablePath: candidatePath });
        }
      }
    }
  }
  return found;
}

/** Build OS-specific install paths for Chrome, Edge, and Chromium without importing src/browser. */
function getSystemBrowserCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const candidates: BrowserCandidate[] = [];

  if (process.platform === "win32") {
    const roots = [
      env.PROGRAMFILES ?? "C:\\Program Files",
      env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)",
      env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
    ];
    for (const root of roots) {
      candidates.push(
        { kind: "chrome", executablePath: path.join(root, "Google", "Chrome", "Application", "chrome.exe") },
        { kind: "edge", executablePath: path.join(root, "Microsoft", "Edge", "Application", "msedge.exe") },
        { kind: "chromium", executablePath: path.join(root, "Chromium", "Application", "chrome.exe") }
      );
    }
    return candidates;
  }

  if (process.platform === "darwin") {
    candidates.push(
      { kind: "chrome", executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { kind: "edge", executablePath: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { kind: "chromium", executablePath: "/Applications/Chromium.app/Contents/MacOS/Chromium" }
    );
    return candidates;
  }

  candidates.push(
    { kind: "chrome", executablePath: "/usr/bin/google-chrome" },
    { kind: "chrome", executablePath: "/usr/bin/google-chrome-stable" },
    { kind: "chromium", executablePath: "/usr/bin/chromium" },
    { kind: "chromium", executablePath: "/usr/bin/chromium-browser" },
    { kind: "edge", executablePath: "/usr/bin/microsoft-edge" },
    { kind: "chromium", executablePath: "/snap/bin/chromium" }
  );
  return candidates;
}

/**
 * Discover a supported local Chromium-family executable across Windows, macOS, and Linux.
 * Checks explicit env overrides, Playwright cache, standard OS install paths, and PATH.
 */
export function discoverLocalBrowser(
  env: NodeJS.ProcessEnv = process.env
): DiscoveredBrowser | null {
  const explicitOverride = env.HANSON_BROWSER_PATH?.trim() || env.CHROME_PATH?.trim();
  if (explicitOverride && fs.existsSync(explicitOverride)) {
    return {
      executablePath: explicitOverride,
      kind: "custom",
      version: null,
    };
  }

  const orderedCandidates: BrowserCandidate[] = [
    ...findPlaywrightChromiumCandidates(env),
    ...getSystemBrowserCandidates(env),
  ];

  for (const candidate of orderedCandidates) {
    if (fs.existsSync(candidate.executablePath)) {
      return {
        executablePath: candidate.executablePath,
        kind: candidate.kind,
        version: null,
      };
    }
  }

  const pathLookups: Array<{ bin: string; kind: BrowserKind }> = [
    { bin: "google-chrome", kind: "chrome" },
    { bin: "chromium", kind: "chromium" },
    { bin: "chromium-browser", kind: "chromium" },
    { bin: "msedge", kind: "edge" },
    { bin: "chrome", kind: "chrome" },
  ];

  for (const lookup of pathLookups) {
    const resolved = Bun.which(lookup.bin);
    if (resolved) {
      return {
        executablePath: resolved,
        kind: lookup.kind,
        version: null,
      };
    }
  }

  return null;
}

/** Check 1: Verify Bun runtime and embedded SQLite availability. */
function checkRuntime(): DoctorCheck {
  try {
    const db = new Database(":memory:");
    const row = db.query("SELECT sqlite_version() AS version").get() as { version?: string } | null;
    db.close();
    const sqliteVersion = row?.version ?? "unknown";
    return {
      name: "runtime",
      status: "ok",
      summary: `Bun ${Bun.version} with SQLite ${sqliteVersion} available`,
      details: {
        bunVersion: Bun.version,
        sqliteVersion,
        platform: process.platform,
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
        platform: process.platform,
      },
    };
  }
}

/** Check 2: Verify a supported Chromium-family browser binary is installed locally. */
function checkBrowser(): DoctorCheck {
  const discovered = discoverLocalBrowser();
  if (!discovered) {
    return {
      name: "browser",
      status: "fail",
      summary: "No Chromium, Chrome, Edge, or Playwright Chromium binary found",
      details: {
        found: false,
        kind: null,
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

/** Check 3: Verify loopback port is free or serving a healthy HansOn daemon vs occupied. */
async function checkPort(port: number): Promise<DoctorCheck> {
  const host = HANSON_DEFAULT_HOST;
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
        summary: `Healthy HansOn daemon responding on ${host}:${port}`,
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
    // No HTTP server responded cleanly; verify whether the TCP port can be bound exclusively.
  } finally {
    clearTimeout(timer);
  }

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
function checkDaemonState(homeDir: string, fixStale: boolean): DoctorCheck {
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

  if (fixStale) {
    fs.rmSync(statePath, { force: true });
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
        ? `Stale daemon.json found for dead PID ${parsedPid}; re-run with --fix-stale`
        : "Corrupt daemon.json found; re-run with --fix-stale",
    details: {
      state: "stale",
      filePresent: true,
      stalePid: parsedPid,
      cleaned: false,
    },
  };
}

/** Check 5: Scan profile runtime files and Chromium lock files for dead/orphaned state. */
function checkBrowserProfiles(homeDir: string, fixStale: boolean): DoctorCheck {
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

  const entries = fs.readdirSync(profilesDir, { withFileTypes: true });
  const activeProfileIds = new Set<string>();
  let staleRuntimeFiles = 0;
  let staleLockFiles = 0;
  let cleanedCount = 0;
  let profileCount = 0;

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".runtime.json")) {
      continue;
    }

    const profileId = entry.name.slice(0, -".runtime.json".length);
    const runtimePath = path.join(profilesDir, entry.name);
    let pid: number | null = null;
    try {
      const parsed = JSON.parse(fs.readFileSync(runtimePath, "utf8")) as unknown;
      if (typeof parsed === "object" && parsed !== null) {
        const maybePid = (parsed as Record<string, unknown>).pid;
        if (typeof maybePid === "number" && Number.isInteger(maybePid)) {
          pid = maybePid;
        }
      }
    } catch {
      pid = null;
    }

    if (pid !== null && isProcessAlive(pid)) {
      activeProfileIds.add(profileId);
    } else {
      staleRuntimeFiles += 1;
      if (fixStale) {
        fs.rmSync(runtimePath, { force: true });
        cleanedCount += 1;
      }
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    profileCount += 1;
    if (activeProfileIds.has(entry.name)) {
      continue;
    }

    const profileDir = path.join(profilesDir, entry.name);
    for (const lockName of CHROMIUM_LOCK_FILENAMES) {
      const lockPath = path.join(profileDir, lockName);
      if (fs.existsSync(lockPath)) {
        staleLockFiles += 1;
        if (fixStale) {
          fs.rmSync(lockPath, { force: true });
          cleanedCount += 1;
        }
      }
    }
  }

  const totalStale = staleRuntimeFiles + staleLockFiles;
  if (totalStale > 0 && !fixStale) {
    return {
      name: "browser_profiles",
      status: "warn",
      summary: `Found ${staleRuntimeFiles} stale runtime file(s) and ${staleLockFiles} stale browser lock(s); re-run with --fix-stale`,
      details: {
        profileCount,
        activeProfiles: activeProfileIds.size,
        staleRuntimeFiles,
        staleLockFiles,
        cleanedCount: 0,
      },
    };
  }

  const summary =
    cleanedCount > 0
      ? `Cleaned ${cleanedCount} stale browser runtime/lock file(s); ${activeProfileIds.size} active profile(s)`
      : `${profileCount} profile(s) inspected, ${activeProfileIds.size} active, no stale locks`;

  return {
    name: "browser_profiles",
    status: "ok",
    summary,
    details: {
      profileCount,
      activeProfiles: activeProfileIds.size,
      staleRuntimeFiles: fixStale ? 0 : staleRuntimeFiles,
      staleLockFiles: fixStale ? 0 : staleLockFiles,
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
    try {
      const db = new Database(dbPath, { readonly: true });
      const row = db
        .query("SELECT COUNT(*) AS count FROM clients WHERE revoked_at IS NULL")
        .get() as { count?: number } | null;
      db.close();
      activeClientsCount = typeof row?.count === "number" ? row.count : 0;
    } catch {
      activeClientsCount = null;
    }
  }

  if (!dbPresent || !adminTokenPresent) {
    return {
      name: "mcp_config",
      status: "warn",
      summary: `Loopback MCP endpoint ${endpointUrl} valid; run "hanson up" to initialize local state`,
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

/**
 * Execute all local secret-free diagnostics and return a structured report suitable
 * for both `--json` automation and human-readable CLI output.
 */
export async function runDoctor(options: RunDoctorOptions): Promise<DoctorReport> {
  const port = options.port ?? resolveHansonPort();
  const fixStale = options.fixStale === true;

  const checks: DoctorCheck[] = [
    checkRuntime(),
    checkBrowser(),
    await checkPort(port),
    checkDaemonState(options.homeDir, fixStale),
    checkBrowserProfiles(options.homeDir, fixStale),
    checkMcpConfig(options.homeDir, port),
  ];

  return {
    ok: checks.every((check) => check.status !== "fail"),
    checkedAt: new Date().toISOString(),
    runtime: {
      bunVersion: Bun.version,
      platform: process.platform,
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
    `HansOn Doctor — ${report.ok ? "READY" : "ISSUES DETECTED"}`,
    `Runtime: Bun ${report.runtime.bunVersion} (${report.runtime.platform}) | Home: ${report.runtime.homeDir}`,
    "",
  ];

  for (const check of report.checks) {
    lines.push(`${statusLabel[check.status]} ${check.name}: ${check.summary}`);
  }

  return lines.join("\n");
}
