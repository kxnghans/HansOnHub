import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { chromium } from "playwright-core";
import { z } from "zod";
import {
  assertSafeProfileId,
  getBrowserRuntimePath,
  getProfilesRootDir,
  HansonError,
  type BrowserKind,
  type BrowserRuntimeState,
  type DiscoveredBrowser,
} from "../contracts";
import { discoverInstalledBrowsers } from "./discovery";

const DEFAULT_LOCK_TTL_MS = 60_000;
const DEFAULT_LOCK_TIMEOUT_MS = 10_000;
const DEFAULT_LOCK_POLL_MS = 50;
const DEFAULT_FLUSH_WAIT_MS = 3_000;
const DEFAULT_TERM_WAIT_MS = 2_000;

export const SUPERVISOR_STALE_LOCK_NAMES = [
  "SingletonLock",
  "SingletonCookie",
  "SingletonSocket",
  "DevToolsActivePort",
  "lockfile",
] as const;

const ProfileLockRecordSchema = z.object({
  profileId: z.string().min(1),
  pid: z.number().int().positive(),
  ownerToken: z.string().min(1),
  operation: z.string().min(1),
  acquiredAt: z.string().min(1),
  expiresAt: z.string().min(1),
});

export type ProfileLockRecord = z.infer<typeof ProfileLockRecordSchema>;

export interface ProfileLockHandle {
  profileId: string;
  lockPath: string;
  ownerToken: string;
  operation: string;
  acquiredAt: string;
  expiresAt: string;
  release(): void;
}

export interface ProfileLockOptions {
  /** Whether to wait for an existing lock to clear. Defaults to `true`. */
  wait?: boolean;
  /** Maximum milliseconds to wait when `wait` is true. Defaults to 10_000. */
  timeoutMs?: number;
  /** Advisory lock expiry TTL in milliseconds for crash safety. Defaults to 60_000. */
  ttlMs?: number;
  /** Poll interval in milliseconds when waiting on a cross-process lock. Defaults to 50. */
  pollMs?: number;
}

export interface ProfileDirSafetyReport {
  safe: boolean;
  resolvedDir: string;
  isDefaultChromeDir: boolean;
  matchedDefaultDir: string | null;
  warning?: string;
  guidance?: string;
}

export interface BrowserInstallGuidance {
  recommendedPackage: string;
  commands: string[];
  summary: string;
}

export interface BrowserAvailabilityReport {
  selected: DiscoveredBrowser | null;
  available: DiscoveredBrowser[];
  isHeadlessLinux: boolean;
  prefersStableChrome: boolean;
  warnings: string[];
  installGuidance: BrowserInstallGuidance | null;
}

export interface GracefulShutdownOptions {
  profileId: string;
  pid: number;
  cdpPort: number;
  wsEndpoint: string;
  browser?: Browser;
  flushWaitMs?: number;
  termWaitMs?: number;
  probeOwnedCdp?: (state: Pick<BrowserRuntimeState, "cdpPort" | "wsEndpoint">, timeoutMs: number) => Promise<boolean>;
}

export interface GracefulShutdownResult {
  exited: boolean;
  method: "cdp" | "sigterm" | "sigkill" | "already_dead" | "skipped_unowned";
  flushCompleted: boolean;
}

export type ReconciliationStatus =
  | "not_running"
  | "healthy"
  | "cdp_unreachable_alive"
  | "orphan_dead"
  | "port_reused";

export interface ProfileReconciliationResult {
  profileId: string;
  status: ReconciliationStatus;
  runtime: BrowserRuntimeState | null;
  cleanedRuntime: boolean;
  cleanedLockPaths: string[];
  guidance?: string;
}

export interface ReconnectOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  shouldAbort?: () => boolean;
}

export interface ReconnectResult {
  reconnected: boolean;
  attempts: number;
  runtime: BrowserRuntimeState | null;
  reason: "attached" | "aborted" | "exhausted";
}

export interface PendingTaskState {
  taskId?: string;
  origin?: string;
  reason?: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ModeTransitionSnapshot {
  profileId: string;
  activeUrl: string | null;
  secondaryUrls: string[];
  fromHeadless: boolean;
  toHeadless: boolean;
  pendingTask: PendingTaskState | null;
  capturedAt: string;
}

export interface ModeTransitionResult {
  profileId: string;
  fromHeadless: boolean;
  toHeadless: boolean;
  runtime: BrowserRuntimeState;
  preservedUrl: string | null;
  restoredTabCount: number;
  pendingTask: PendingTaskState | null;
  shutdown: GracefulShutdownResult;
}

// Per-profile in-process async mutex chains so same-process operations serialize without busy-waiting.
const inProcessLockChains = new Map<string, Promise<void>>();

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "EPERM") {
      return true;
    }
    return false;
  }
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function getProfileLockPath(profileId: string, homeDir: string): string {
  const safeId = assertSafeProfileId(profileId);
  return path.join(getProfilesRootDir(homeDir), `${safeId}.supervisor.lock`);
}

function normalizePathForCompare(targetPath: string, platform: NodeJS.Platform): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  let resolved = pathApi.resolve(targetPath);
  if (platform === process.platform) {
    try {
      resolved = fs.realpathSync(resolved);
    } catch {
      // Non-existent path: normalize parent when possible so macOS /var -> /private/var resolves cleanly.
      const parent = pathApi.dirname(resolved);
      try {
        resolved = pathApi.join(fs.realpathSync(parent), pathApi.basename(resolved));
      } catch {
        // Keep resolved path as-is.
      }
    }
  }
  const trimmed = resolved.replace(/[\\/]+$/, "");
  return platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

function readLockRecord(lockPath: string): ProfileLockRecord | null {
  try {
    const raw = fs.readFileSync(lockPath, "utf8");
    const parsed = ProfileLockRecordSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isLockStale(record: ProfileLockRecord | null, nowMs: number): boolean {
  if (!record) return true;
  const expiresMs = Date.parse(record.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    return true;
  }
  return !isAlive(record.pid);
}

/**
 * Inspect the current cross-process advisory lock record for `profileId`, if any.
 */
export function inspectProfileLock(profileId: string, homeDir: string): ProfileLockRecord | null {
  const lockPath = getProfileLockPath(profileId, homeDir);
  const record = readLockRecord(lockPath);
  if (!record || isLockStale(record, Date.now())) {
    return null;
  }
  return record;
}

export function isProfileLocked(profileId: string, homeDir: string): boolean {
  return inspectProfileLock(profileId, homeDir) !== null;
}

/**
 * Acquire an exclusive per-profile ownership lock file using `O_CREAT | O_EXCL` (`wx`).
 * Automatically reclaims stale locks left by dead PIDs or expired TTLs.
 */
export async function acquireProfileLock(
  profileId: string,
  homeDir: string,
  operation: string,
  options?: ProfileLockOptions,
): Promise<ProfileLockHandle> {
  const safeId = assertSafeProfileId(profileId);
  const lockPath = getProfileLockPath(safeId, homeDir);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const wait = options?.wait !== false;
  const timeoutMs = Math.max(0, Math.round(options?.timeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS));
  const ttlMs = Math.max(1_000, Math.round(options?.ttlMs ?? DEFAULT_LOCK_TTL_MS));
  const pollMs = Math.max(10, Math.round(options?.pollMs ?? DEFAULT_LOCK_POLL_MS));
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const now = Date.now();
    const ownerToken = randomUUID();
    const record: ProfileLockRecord = {
      profileId: safeId,
      pid: process.pid,
      ownerToken,
      operation,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    };

    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(record, null, 2)}\n`, "utf8");
      } finally {
        fs.closeSync(fd);
      }

      let released = false;
      return {
        profileId: safeId,
        lockPath,
        ownerToken,
        operation,
        acquiredAt: record.acquiredAt,
        expiresAt: record.expiresAt,
        release(): void {
          if (released) return;
          released = true;
          const current = readLockRecord(lockPath);
          if (current && current.ownerToken === ownerToken) {
            try {
              fs.rmSync(lockPath, { force: true });
            } catch {
              // Best-effort cleanup if filesystem state changed externally.
            }
          }
        },
      };
    } catch (err) {
      const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
      if (code !== "EEXIST") {
        throw err;
      }

      const existing = readLockRecord(lockPath);
      if (isLockStale(existing, now)) {
        try {
          fs.rmSync(lockPath, { force: true });
          continue;
        } catch {
          // Another process may have already replaced or removed the stale lock.
        }
      }

      if (!wait || Date.now() >= deadline) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${safeId}" is locked by "${existing?.operation ?? "another operation"}" (pid ${existing?.pid ?? "unknown"}). Retry once it completes.`,
          {
            reasonCode: "PROFILE_LOCKED",
            profileId: safeId,
            holderOperation: existing?.operation ?? "unknown",
            holderPid: existing?.pid ?? 0,
            ...(existing?.expiresAt ? { lockExpiresAt: existing.expiresAt } : {}),
          },
        );
      }
      await sleepMs(pollMs);
    }
  }
}

/**
 * Serialize an async operation under both an in-process mutex and a cross-process
 * exclusive lockfile for `profileId`, preventing concurrent launch/delete/reset races.
 */
export async function withProfileLock<T>(
  profileId: string,
  homeDir: string,
  operation: string,
  fn: (lock: ProfileLockHandle) => Promise<T>,
  options?: ProfileLockOptions,
): Promise<T> {
  const safeId = assertSafeProfileId(profileId);
  const chainKey = `${path.resolve(homeDir)}::${safeId}`;

  if (options?.wait === false && inProcessLockChains.has(chainKey)) {
    throw new HansonError(
      "PROFILE_PAUSED",
      `Profile "${safeId}" is locked by another in-process operation. Retry once it completes.`,
      { reasonCode: "PROFILE_LOCKED", profileId: safeId },
    );
  }

  const prior = inProcessLockChains.get(chainKey) ?? Promise.resolve();
  let releaseChain!: () => void;
  const barrier = new Promise<void>((resolve) => {
    releaseChain = resolve;
  });
  const tail = prior.catch(() => {}).then(() => barrier);
  inProcessLockChains.set(chainKey, tail);

  try {
    await prior.catch(() => {});
    const lock = await acquireProfileLock(safeId, homeDir, operation, options);
    try {
      return await fn(lock);
    } finally {
      lock.release();
    }
  } finally {
    releaseChain();
    if (inProcessLockChains.get(chainKey) === tail) {
      inProcessLockChains.delete(chainKey);
    }
  }
}

/**
 * Return OS-standard default Chrome / Chromium user-data directories that Chrome 136+
 * refuses to expose over `--remote-debugging-port`.
 */
export function getDefaultChromeUserDataDirs(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): string[] {
  const platform = options?.platform ?? process.platform;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const home = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;

  if (platform === "darwin") {
    const appSupport = pathApi.join(home, "Library", "Application Support");
    return [
      pathApi.join(appSupport, "Google", "Chrome"),
      pathApi.join(appSupport, "Google", "Chrome Beta"),
      pathApi.join(appSupport, "Google", "Chrome Canary"),
      pathApi.join(appSupport, "Google", "Chrome Dev"),
      pathApi.join(appSupport, "Chromium"),
    ];
  }

  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? pathApi.join(home, "AppData", "Local");
    return [
      pathApi.join(localAppData, "Google", "Chrome", "User Data"),
      pathApi.join(localAppData, "Google", "Chrome Beta", "User Data"),
      pathApi.join(localAppData, "Google", "Chrome SxS", "User Data"),
      pathApi.join(localAppData, "Chromium", "User Data"),
    ];
  }

  const xdgConfig = env.XDG_CONFIG_HOME?.trim() || pathApi.join(home, ".config");
  return [
    pathApi.join(xdgConfig, "google-chrome"),
    pathApi.join(xdgConfig, "google-chrome-beta"),
    pathApi.join(xdgConfig, "google-chrome-unstable"),
    pathApi.join(xdgConfig, "chromium"),
  ];
}

const DEFAULT_SUBPROFILE_SEGMENT = /^(default|profile\s+\d+|system profile|guest profile)$/i;

/**
 * Inspect whether `profileDir` points at (or directly into a default sub-profile of) Chrome's
 * standard user-data directory, which Chrome 136+ blocks from remote debugging.
 */
export function inspectProfileDirSafety(
  profileDir: string,
  options?: {
    platform?: NodeJS.Platform;
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
    managedHomeDir?: string;
  },
): ProfileDirSafetyReport {
  const platform = options?.platform ?? process.platform;
  const normalizedTarget = normalizePathForCompare(profileDir, platform);
  const defaultDirs = getDefaultChromeUserDataDirs(options);

  for (const defaultDir of defaultDirs) {
    const normalizedDefault = normalizePathForCompare(defaultDir, platform);
    const sep = platform === "win32" ? "\\" : "/";
    const isExactMatch = normalizedTarget === normalizedDefault;
    let isDefaultSubprofile = false;
    if (normalizedTarget.startsWith(`${normalizedDefault}${sep}`)) {
      const remainder = normalizedTarget.slice(normalizedDefault.length + 1);
      const firstSegment = remainder.split(/[\\/]/)[0] ?? "";
      isDefaultSubprofile = DEFAULT_SUBPROFILE_SEGMENT.test(firstSegment);
    }

    if (isExactMatch || isDefaultSubprofile) {
      const suggestedRoot = options?.managedHomeDir
        ? getProfilesRootDir(options.managedHomeDir)
        : path.join(options?.homeDir ?? os.homedir(), ".hansonhub", "profiles");
      const warning =
        "Chrome 136+ blocks --remote-debugging-port on the default Chrome user-data directory.";
      const guidance = [
        `Use a dedicated managed profile directory under "${suggestedRoot}" instead of "${defaultDir}".`,
        "Sign in once inside the dedicated HansOnHub profile (or export/import bookmarks) rather than attaching remote debugging directly to your default Chrome directory.",
      ].join(" ");
      return {
        safe: false,
        resolvedDir: path.resolve(profileDir),
        isDefaultChromeDir: true,
        matchedDefaultDir: defaultDir,
        warning,
        guidance,
      };
    }
  }

  return {
    safe: true,
    resolvedDir: path.resolve(profileDir),
    isDefaultChromeDir: false,
    matchedDefaultDir: null,
  };
}

/**
 * Enforce the Chrome 136+ dedicated-profile-directory guardrail unless explicitly bypassed
 * for legacy diagnostics (`HANSONHUB_ALLOW_DEFAULT_CHROME_DIR=1`).
 */
export function assertDedicatedProfileDir(
  profileDir: string,
  options?: {
    platform?: NodeJS.Platform;
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
    managedHomeDir?: string;
    allowOverride?: boolean;
  },
): ProfileDirSafetyReport {
  const report = inspectProfileDirSafety(profileDir, options);
  const env = options?.env ?? process.env;
  const allowLegacy =
    options?.allowOverride === true || env.HANSONHUB_ALLOW_DEFAULT_CHROME_DIR === "1";

  if (!report.safe && !allowLegacy) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `${report.warning} ${report.guidance}`,
      {
        reasonCode: "CHROME_136_DEFAULT_USER_DATA_DIR",
        matchedDefaultDir: report.matchedDefaultDir ?? "",
      },
    );
  }
  return report;
}

/**
 * True when running on a Linux host without an X11 or Wayland display server (typical headless VPS/CI).
 */
export function isHeadlessLinuxEnvironment(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return platform === "linux" && !env.DISPLAY?.trim() && !env.WAYLAND_DISPLAY?.trim();
}

/**
 * Return actionable `google-chrome-stable` install commands for headless Linux VPS hosts.
 */
export function getLinuxVpsChromeInstallGuidance(): BrowserInstallGuidance {
  return {
    recommendedPackage: "google-chrome-stable",
    summary:
      "No compatible browser found on this headless Linux host. Install google-chrome-stable (preferred over Chrome for Testing for Google sign-ins and durable sessions).",
    commands: [
      "wget -qO /tmp/google-chrome-stable.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb",
      "sudo apt-get update && sudo apt-get install -y /tmp/google-chrome-stable.deb",
      "rm -f /tmp/google-chrome-stable.deb",
    ],
  };
}

/**
 * Evaluate discovered browsers with Linux VPS awareness, preferring `google-chrome-stable`
 * (`kind === "chrome"`) over Chrome for Testing / Playwright Chromium for Google sign-ins.
 */
export function assessBrowserAvailability(options?: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  available?: DiscoveredBrowser[];
  pinnedKind?: BrowserKind;
  customPath?: string;
}): BrowserAvailabilityReport {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const isHeadlessLinux = isHeadlessLinuxEnvironment(platform, env);
  const available = options?.available ?? discoverInstalledBrowsers(env);
  const warnings: string[] = [];

  let selected: DiscoveredBrowser | null = null;
  if (options?.customPath) {
    const resolvedCustom = path.resolve(options.customPath);
    selected =
      available.find((b) =>
        platform === "win32"
          ? b.executablePath.toLowerCase() === resolvedCustom.toLowerCase()
          : b.executablePath === resolvedCustom,
      ) ?? null;
  }

  if (!selected && options?.pinnedKind) {
    selected =
      available.find((b) => b.kind === options.pinnedKind) ??
      available.find((b) => b.kind === "chrome") ??
      available.find((b) => b.kind === "playwright-chromium") ??
      null;
  }

  if (!selected && !options?.customPath) {
    // Prefer stable system Chrome over Chrome for Testing / Playwright Chromium for Google sign-ins.
    selected =
      available.find((b) => b.kind === "chrome") ??
      available.find((b) => b.kind !== "playwright-chromium") ??
      available[0] ??
      null;
  }

  const prefersStableChrome = selected?.kind === "chrome";

  if (!selected) {
    if (platform === "linux") {
      return {
        selected: null,
        available,
        isHeadlessLinux,
        prefersStableChrome: false,
        warnings,
        installGuidance: getLinuxVpsChromeInstallGuidance(),
      };
    }
    return {
      selected: null,
      available,
      isHeadlessLinux,
      prefersStableChrome: false,
      warnings,
      installGuidance: {
        recommendedPackage: platform === "darwin" ? "Google Chrome" : "Google Chrome",
        summary:
          "No compatible Chromium browser found. Install Google Chrome stable or pass --browser-path / HANSONHUB_BROWSER_PATH.",
        commands:
          platform === "darwin"
            ? ["brew install --cask google-chrome"]
            : ["winget install -e --id Google.Chrome"],
      },
    };
  }

  if (isHeadlessLinux && selected.kind === "playwright-chromium") {
    warnings.push(
      "Using Playwright Chromium (Chrome for Testing) on a headless Linux VPS. Install google-chrome-stable for better Google sign-in and anti-bot compatibility.",
    );
    return {
      selected,
      available,
      isHeadlessLinux,
      prefersStableChrome: false,
      warnings,
      installGuidance: getLinuxVpsChromeInstallGuidance(),
    };
  }

  return {
    selected,
    available,
    isHeadlessLinux,
    prefersStableChrome,
    warnings,
    installGuidance: null,
  };
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await sleepMs(100);
  }
  return !isAlive(pid);
}

function sendTerminationSignal(pid: number, signal: NodeJS.Signals): boolean {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  }
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Shut down a managed Chromium instance gracefully via CDP `Browser.close` and wait for
 * clean disk flush before escalating to `SIGTERM` and `SIGKILL`.
 */
export async function gracefulShutdownBrowser(
  options: GracefulShutdownOptions,
): Promise<GracefulShutdownResult> {
  const flushWaitMs = Math.max(0, Math.round(options.flushWaitMs ?? DEFAULT_FLUSH_WAIT_MS));
  const termWaitMs = Math.max(0, Math.round(options.termWaitMs ?? DEFAULT_TERM_WAIT_MS));

  if (options.pid > 0 && !isAlive(options.pid)) {
    return { exited: true, method: "already_dead", flushCompleted: true };
  }

  let verifiedOwned = false;
  if (options.browser && options.browser.isConnected()) {
    verifiedOwned = true;
    try {
      const cdp = await options.browser.newBrowserCDPSession();
      await cdp.send("Browser.close");
    } catch {
      // Fall through to wait/signal path below.
    }
    await options.browser.close().catch(() => {});
  } else if (options.probeOwnedCdp) {
    verifiedOwned = await options.probeOwnedCdp(
      { cdpPort: options.cdpPort, wsEndpoint: options.wsEndpoint },
      800,
    );
    if (verifiedOwned) {
      try {
        const tempBrowser = await chromium.connectOverCDP(options.wsEndpoint, { timeout: 3_000 });
        const cdp = await tempBrowser.newBrowserCDPSession();
        await cdp.send("Browser.close");
        await tempBrowser.close().catch(() => {});
      } catch {
        // Fall through to wait/signal path below.
      }
    }
  }

  if (!verifiedOwned) {
    return { exited: options.pid <= 0 || !isAlive(options.pid), method: "skipped_unowned", flushCompleted: false };
  }

  if (options.pid <= 0) {
    return { exited: true, method: "cdp", flushCompleted: true };
  }

  if (await waitForExit(options.pid, flushWaitMs)) {
    return { exited: true, method: "cdp", flushCompleted: true };
  }

  // Re-verify CDP ownership right before signaling so a recycled PID is never terminated.
  if (options.probeOwnedCdp) {
    const stillOwned = await options.probeOwnedCdp(
      { cdpPort: options.cdpPort, wsEndpoint: options.wsEndpoint },
      400,
    );
    if (!stillOwned) {
      return { exited: !isAlive(options.pid), method: "skipped_unowned", flushCompleted: false };
    }
  }

  if (!sendTerminationSignal(options.pid, "SIGTERM")) {
    return { exited: !isAlive(options.pid), method: "already_dead", flushCompleted: false };
  }

  if (await waitForExit(options.pid, termWaitMs)) {
    return { exited: true, method: "sigterm", flushCompleted: false };
  }

  sendTerminationSignal(options.pid, "SIGKILL");
  const exited = await waitForExit(options.pid, 2_000);
  return { exited, method: "sigkill", flushCompleted: false };
}

/**
 * Reconcile a profile's persisted runtime metadata against live PID/CDP ownership.
 * Removes stale `.runtime.json` and orphaned Chromium lock files only when provably dead.
 */
export async function reconcileProfileState(
  profileId: string,
  homeDir: string,
  options: {
    runtime: BrowserRuntimeState | null;
    probeCdp: (port: number, timeoutMs?: number) => Promise<string | null>;
    profileDir?: string;
    removeStale?: boolean;
  },
): Promise<ProfileReconciliationResult> {
  const safeId = assertSafeProfileId(profileId);
  const runtimePath = getBrowserRuntimePath(safeId, homeDir);
  const profileDir = options.profileDir ?? path.join(getProfilesRootDir(homeDir), safeId);
  const removeStale = options.removeStale === true;
  const cleanedLockPaths: string[] = [];
  let cleanedRuntime = false;

  const runtime = options.runtime;
  if (!runtime) {
    if (removeStale && fs.existsSync(profileDir)) {
      for (const lockName of SUPERVISOR_STALE_LOCK_NAMES) {
        const lockPath = path.join(profileDir, lockName);
        if (!fs.existsSync(lockPath)) continue;
        try {
          fs.rmSync(lockPath, { force: true });
          cleanedLockPaths.push(lockPath);
        } catch {
          // Leave actively held OS lockfiles untouched.
        }
      }
    }
    return { profileId: safeId, status: "not_running", runtime: null, cleanedRuntime, cleanedLockPaths };
  }

  const ws = await options.probeCdp(runtime.cdpPort, 800);
  if (ws !== null) {
    if (ws === runtime.wsEndpoint && Number(new URL(ws).port) === runtime.cdpPort) {
      return { profileId: safeId, status: "healthy", runtime, cleanedRuntime, cleanedLockPaths };
    }
    if (removeStale && fs.existsSync(runtimePath)) {
      fs.rmSync(runtimePath, { force: true });
      cleanedRuntime = true;
    }
    return {
      profileId: safeId,
      status: "port_reused",
      runtime,
      cleanedRuntime,
      cleanedLockPaths,
      guidance: "The recorded CDP port is now occupied by a different browser process. Relaunch the profile.",
    };
  }

  if (isAlive(runtime.pid)) {
    return {
      profileId: safeId,
      status: "cdp_unreachable_alive",
      runtime,
      cleanedRuntime,
      cleanedLockPaths,
      guidance: "Browser process is alive but CDP is temporarily unreachable (host sleep or high load). Retry reconnecting before relaunching.",
    };
  }

  if (removeStale) {
    if (fs.existsSync(runtimePath)) {
      fs.rmSync(runtimePath, { force: true });
      cleanedRuntime = true;
    }
    for (const lockName of SUPERVISOR_STALE_LOCK_NAMES) {
      const lockPath = path.join(profileDir, lockName);
      if (!fs.existsSync(lockPath)) continue;
      try {
        fs.rmSync(lockPath, { force: true });
        cleanedLockPaths.push(lockPath);
      } catch {
        // Ignore locked files.
      }
    }
  }

  return {
    profileId: safeId,
    status: "orphan_dead",
    runtime,
    cleanedRuntime,
    cleanedLockPaths,
    guidance: "Cleaned orphaned runtime record from a previous crash. Ready to relaunch.",
  };
}

/**
 * Reattach to a durable browser session after host sleep or transient network interruption
 * using bounded exponential backoff.
 */
export async function reconnectAfterSleepOrDrop(
  attachFn: () => Promise<BrowserRuntimeState | null>,
  options?: ReconnectOptions,
): Promise<ReconnectResult> {
  const maxAttempts = Math.max(1, Math.round(options?.maxAttempts ?? 4));
  const initialDelayMs = Math.max(10, Math.round(options?.initialDelayMs ?? 150));
  const maxDelayMs = Math.max(initialDelayMs, Math.round(options?.maxDelayMs ?? 2_000));
  const sleep = options?.sleep ?? sleepMs;

  let delay = initialDelayMs;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options?.shouldAbort?.()) {
      return { reconnected: false, attempts: attempt - 1, runtime: null, reason: "aborted" };
    }
    try {
      const runtime = await attachFn();
      if (runtime) {
        return { reconnected: true, attempts: attempt, runtime, reason: "attached" };
      }
    } catch {
      // Transient sleep/drop error; retry until attempts exhausted.
    }
    if (attempt < maxAttempts) {
      await sleep(delay);
      delay = Math.min(maxDelayMs, delay * 2);
    }
  }
  return { reconnected: false, attempts: maxAttempts, runtime: null, reason: "exhausted" };
}

function isRestorableUrl(url: string | undefined | null): url is string {
  if (!url) return false;
  if (url === "about:blank") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Capture the active tab URL, safe secondary tab URLs, and pending task state before
 * switching a profile between headless and headed modes.
 */
export function captureModeTransitionSnapshot(
  profileId: string,
  fromHeadless: boolean,
  toHeadless: boolean,
  context: Pick<BrowserContext, "pages"> | null,
  options?: { activePage?: Page | null; pendingTask?: PendingTaskState | null },
): ModeTransitionSnapshot {
  const pages = context ? context.pages().filter((p) => !p.isClosed()) : [];
  const activePage = options?.activePage && !options.activePage.isClosed() ? options.activePage : pages[0] ?? null;
  const activeUrl = activePage && isRestorableUrl(activePage.url()) ? activePage.url() : null;
  const secondaryUrls: string[] = [];
  for (const page of pages) {
    if (page === activePage) continue;
    const url = page.url();
    if (isRestorableUrl(url) && !secondaryUrls.includes(url)) {
      secondaryUrls.push(url);
    }
  }

  return {
    profileId: assertSafeProfileId(profileId),
    activeUrl,
    secondaryUrls,
    fromHeadless,
    toHeadless,
    pendingTask: options?.pendingTask ?? null,
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Restore captured tab URLs onto a newly launched browser context after a mode transition.
 */
export async function restoreModeTransitionSnapshot(
  context: Pick<BrowserContext, "pages" | "newPage">,
  snapshot: ModeTransitionSnapshot,
  options?: { timeoutMs?: number },
): Promise<{ restoredTabCount: number; preservedUrl: string | null }> {
  const timeoutMs = options?.timeoutMs ?? 15_000;
  let restoredTabCount = 0;

  if (snapshot.activeUrl) {
    const pages = context.pages().filter((p) => !p.isClosed());
    const primary = pages[0] ?? (await context.newPage());
    if (primary.url() !== snapshot.activeUrl) {
      await primary.goto(snapshot.activeUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    }
    restoredTabCount += 1;
  }

  for (const url of snapshot.secondaryUrls) {
    try {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      restoredTabCount += 1;
    } catch {
      // Secondary tab restoration is best-effort; never fail the entire mode switch.
    }
  }

  return {
    restoredTabCount,
    preservedUrl: snapshot.activeUrl,
  };
}

/**
 * Orchestrate an atomic headless ↔ headed mode transition under an exclusive profile lock:
 * capture active tab URL + pending task state → graceful CDP shutdown → relaunch target mode → restore tabs.
 */
export async function transitionProfileMode(params: {
  profileId: string;
  homeDir: string;
  fromHeadless: boolean;
  toHeadless: boolean;
  getContext: () => Pick<BrowserContext, "pages" | "newPage"> | null;
  activePage?: Page | null;
  pendingTask?: PendingTaskState | null;
  shutdown: () => Promise<GracefulShutdownResult>;
  launch: (targetHeadless: boolean) => Promise<BrowserRuntimeState>;
}): Promise<ModeTransitionResult> {
  return withProfileLock(
    params.profileId,
    params.homeDir,
    `mode_transition:${params.fromHeadless ? "headless" : "headed"}->${params.toHeadless ? "headless" : "headed"}`,
    async () => {
      const snapshot = captureModeTransitionSnapshot(
        params.profileId,
        params.fromHeadless,
        params.toHeadless,
        params.getContext(),
        { activePage: params.activePage, pendingTask: params.pendingTask },
      );

      const shutdown = await params.shutdown();
      if (!shutdown.exited) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          `Unable to stop browser for profile "${snapshot.profileId}" before mode transition.`,
        );
      }
      const runtime = await params.launch(params.toHeadless);
      const nextContext = params.getContext();
      const restored = nextContext
        ? await restoreModeTransitionSnapshot(nextContext, snapshot)
        : { restoredTabCount: 0, preservedUrl: snapshot.activeUrl };

      return {
        profileId: snapshot.profileId,
        fromHeadless: snapshot.fromHeadless,
        toHeadless: snapshot.toHeadless,
        runtime,
        preservedUrl: restored.preservedUrl,
        restoredTabCount: restored.restoredTabCount,
        pendingTask: snapshot.pendingTask,
        shutdown,
      };
    },
  );
}
