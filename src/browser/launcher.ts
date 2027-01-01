import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { z } from "zod";
import {
  assertSafeProfileId,
  browserKinds, ProfileDirectorySchema,
  getBrowserRuntimePath,
  getProfileDir,
  getProfilesRootDir,
  HansonError,
  parseCanonicalOrigin,
  parseLoopbackCdpUrl,
  type BrowserKind,
  type BrowserRuntimeState,
  type LaunchProfileOptions,
} from "../contracts";
import {
  inferBrowserKindFromUserDataDir,
  isLoopbackTcpPortListening,
  isLoopbackWsUrlListening,
  readDevToolsActivePort,
  resolveUrlPort,
} from "./default-browser-attach";
import { connectManagedBrowser } from "./managed-downloads";
import { selectBrowser } from "./discovery";
import {
  assessBrowserAvailability,
  assertDedicatedProfileDir,
  gracefulShutdownBrowser,
  transitionProfileMode,
  withProfileLock,
  type GracefulShutdownResult,
  type ModeTransitionResult,
  type PendingTaskState,
} from "./profile-supervisor";

export const CHROMIUM_STEALTH_LAUNCH_ARGS = [
  "--disable-blink-features=AutomationControlled",
] as const;

/**
 * Resolve the initial headless mode for a newly launched managed Chromium profile.
 * Defaults to headless-first across macOS, Linux, and Windows while respecting explicit
 * caller overrides (`options.headless === false`) and environment overrides (`HANSONHUB_HEADED=1`).
 */
export function resolveInitialHeadless(
  requestedHeadless: boolean | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (requestedHeadless !== undefined) return requestedHeadless;
  if (env.HANSONHUB_HEADED === "1") return false;
  if (env.HANSONHUB_HEADLESS === "1") return true;
  return true;
}

const CDP_HOST = "127.0.0.1";
const CDP_PROBE_TIMEOUT_MS = 1_500;
const CDP_TARGET_HEALTH_TIMEOUT_MS = 1_500;
const CDP_LAUNCH_TIMEOUT_MS = process.env.CI === "true" ? 45_000 : 25_000;
const LINUX_CI_RETRY_TIMEOUT_MS = 45_000;
const WIN_HEADED_FALLBACK_TIMEOUT_MS = 10_000;
const WIN_HEADLESS_RETRY_TIMEOUT_MS = 14_000;
const CDP_POLL_INTERVAL_MS = 120;
const SHUTDOWN_WAIT_MS = process.platform === "win32" ? 6_000 : 3_000;

const STALE_LOCK_NAMES = [
  "SingletonLock",
  "SingletonCookie",
  "SingletonSocket",
  "DevToolsActivePort",
  "lockfile",
] as const;

const BrowserRuntimeStateSchema = z.object({
  profileId: z.string().min(1),
  pid: z.number().int().positive(),
  cdpPort: z.number().int().min(1).max(65535),
  wsEndpoint: z.string().min(1),
  executablePath: z.string().min(1),
  browserKind: z.enum(browserKinds).optional(),
  headless: z.boolean(),
  startedAt: z.string().min(1),
});

const CdpVersionResponseSchema = z.object({
  webSocketDebuggerUrl: z.string().min(1),
});

// The CLI and daemon attach over separate CDP connections, so page order and object identity differ.
const pageTargetIdCache = new WeakMap<Page, string>();
const pageTargetIdCloseBound = new WeakSet<Page>();

export async function getPageTargetId(page: Page): Promise<string> {
  if (!page.isClosed()) {
    const cached = pageTargetIdCache.get(page);
    if (cached) {
      return cached;
    }
  }
  const session = await page.context().newCDPSession(page);
  try {
    const targetId = (await session.send("Target.getTargetInfo")).targetInfo.targetId;
    if (!page.isClosed()) {
      pageTargetIdCache.set(page, targetId);
      if (!pageTargetIdCloseBound.has(page) && typeof page.once === "function") {
        pageTargetIdCloseBound.add(page);
        page.once("close", () => {
          pageTargetIdCache.delete(page);
        });
      }
    }
    return targetId;
  } finally {
    await session.detach().catch(() => {});
  }
}

export interface AttachedBrowserHandle {
  profileId: string;
  browser: Browser;
  context: BrowserContext;
  state: BrowserRuntimeState;
  startupPage?: Page;
  /** Pages already open inside a headless managed browser before daemon reattach (cannot be manual operator tabs). */
  reattachedOrphanPages?: Set<Page>;
}

/**
 * Allocate an ephemeral free TCP port bound exclusively to IPv4 loopback.
 */
async function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, CDP_HOST, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate loopback port")));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve(port);
      });
    });
  });
}

/**
 * Non-destructively check whether an OS process ID currently exists.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM indicates the process exists even when signaling is restricted.
    if (err && typeof err === "object" && "code" in err && err.code === "EPERM") {
      return true;
    }
    return false;
  }
}

/**
 * Probe a loopback Chromium CDP endpoint and return its live WebSocket URL.
 * Returns `null` when the port is unreachable or does not speak CDP.
 */
/**
 * Probe a configured external loopback CDP URL (preserving exact protocol, host, port, and path).
 * Uses `/json/version` with `redirect: "error"` for HTTP(S) URLs and non-intrusive TCP reachability
 * for WebSocket-only URLs (`ws:`/`wss:`).
 */
export async function probeExternalCdpUrl(
  cdpUrl: string,
  timeoutMs: number = CDP_PROBE_TIMEOUT_MS,
): Promise<{ reachable: boolean; cdpPort: number; wsEndpoint: string } | null> {
  let normalized: string;
  let parsed: URL;
  try {
    normalized = parseLoopbackCdpUrl(cdpUrl);
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const cdpPort = resolveUrlPort(parsed);
  if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
    const reachable = await isLoopbackWsUrlListening(normalized, timeoutMs);
    return reachable ? { reachable: true, cdpPort, wsEndpoint: normalized } : null;
  }

  try {
    const base = normalized.replace(/\/+$/, "");
    const probeRes = await fetch(`${base}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    if (!probeRes.ok) {
      return null;
    }
    const parsedJson = CdpVersionResponseSchema.safeParse(await probeRes.json());
    if (!parsedJson.success) {
      return null;
    }
    const wsEndpoint = parseLoopbackCdpUrl(parsedJson.data.webSocketDebuggerUrl);
    const websocket = new URL(wsEndpoint);
    if (!["ws:", "wss:"].includes(websocket.protocol) || resolveUrlPort(websocket) !== cdpPort) {
      return null;
    }
    return { reachable: true, cdpPort, wsEndpoint };
  } catch {
    return null;
  }
}

export interface EvictUnresponsiveTargetsResult {
  evictedTargetIds: string[];
  healthyTargetIds: string[];
  inspectedCount: number;
}

/**
 * Connect directly to a loopback browser-level CDP WebSocket and evict any wedged `page`
 * targets that fail to answer `Page.getFrameTree` within `probeTimeoutMs`.
 *
 * Playwright's `chromium.connectOverCDP` waits for `Page.enable`/`Page.getFrameTree` on EVERY
 * open page target before resolving; a single frozen OAuth popup or hung renderer otherwise
 * permanently bricks `connectOverCDP` for the whole profile.
 *
 * Safety invariants:
 * - Never touches healthy responsive targets (preserves active tabs, cookies, and sessions).
 * - Never evicts a sole tab unless it is a popup (`openerId` set) so healthy user tabs stay intact.
 * - First attempts to dismiss a blocking JS dialog before falling back to `Target.closeTarget`.
 */
export async function evictUnresponsiveCdpPageTargets(
  wsEndpoint: string,
  options?: { probeTimeoutMs?: number },
): Promise<EvictUnresponsiveTargetsResult> {
  const verifiedWs = parseLoopbackCdpUrl(wsEndpoint);
  const probeTimeoutMs = Math.max(150, Math.round(options?.probeTimeoutMs ?? CDP_TARGET_HEALTH_TIMEOUT_MS));

  return new Promise<EvictUnresponsiveTargetsResult>((resolve) => {
    let settled = false;
    let nextId = 1;
    const pending = new Map<
      number,
      {
        resolve: (value: Record<string, unknown>) => void;
        reject: (err: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    >();

    const finish = (result: EvictUnresponsiveTargetsResult, ws?: WebSocket) => {
      if (settled) return;
      settled = true;
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("CDP probe closed"));
      }
      pending.clear();
      try {
        ws?.close();
      } catch {
        // Ignore close errors.
      }
      resolve(result);
    };

    let ws: WebSocket;
    try {
      ws = new WebSocket(verifiedWs);
    } catch {
      resolve({ evictedTargetIds: [], healthyTargetIds: [], inspectedCount: 0 });
      return;
    }

    const overallTimer = setTimeout(() => {
      finish({ evictedTargetIds: [], healthyTargetIds: [], inspectedCount: 0 }, ws);
    }, Math.max(4_000, probeTimeoutMs * 4));
    overallTimer.unref?.();

    const sendCdp = (
      method: string,
      params?: Record<string, unknown>,
      sessionId?: string,
      timeoutMs = probeTimeoutMs,
    ): Promise<Record<string, unknown>> =>
      new Promise((res, rej) => {
        if (settled || ws.readyState !== WebSocket.OPEN) {
          rej(new Error("CDP WebSocket not open"));
          return;
        }
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`CDP ${method} timed out`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve: res, reject: rej, timer });
        try {
          ws.send(
            JSON.stringify({
              id,
              method,
              ...(params ? { params } : {}),
              ...(sessionId ? { sessionId } : {}),
            }),
          );
        } catch (err) {
          clearTimeout(timer);
          pending.delete(id);
          rej(err instanceof Error ? err : new Error(String(err)));
        }
      });

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { message?: string };
        };
        if (typeof msg.id !== "number") return;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || "CDP error"));
        } else {
          entry.resolve(msg.result ?? {});
        }
      } catch {
        // Ignore malformed frames.
      }
    };

    ws.onerror = () => {
      clearTimeout(overallTimer);
      finish({ evictedTargetIds: [], healthyTargetIds: [], inspectedCount: 0 }, ws);
    };

    ws.onopen = () => {
      void (async () => {
        try {
          const targetsRes = await sendCdp("Target.getTargets", undefined, undefined, probeTimeoutMs);
          const rawInfos = Array.isArray(targetsRes.targetInfos)
            ? (targetsRes.targetInfos as Array<{
                targetId?: string;
                type?: string;
                openerId?: string;
              }>)
            : [];
          const pageTargets = rawInfos.filter(
            (t): t is { targetId: string; type: "page"; openerId?: string } =>
              t.type === "page" && typeof t.targetId === "string" && t.targetId.length > 0,
          );
          if (pageTargets.length === 0) {
            clearTimeout(overallTimer);
            finish({ evictedTargetIds: [], healthyTargetIds: [], inspectedCount: 0 }, ws);
            return;
          }

          const probeResults = await Promise.all(
            pageTargets.map(async (target) => {
              let sessionId: string | null = null;
              try {
                const attached = await sendCdp(
                  "Target.attachToTarget",
                  { targetId: target.targetId, flatten: true },
                  undefined,
                  probeTimeoutMs,
                );
                sessionId = typeof attached.sessionId === "string" ? attached.sessionId : null;
                if (!sessionId) return { target, healthy: false, sessionId: null };
                await sendCdp("Page.getFrameTree", undefined, sessionId, probeTimeoutMs);
                await sendCdp("Target.detachFromTarget", { sessionId }, undefined, 500).catch(() => {});
                return { target, healthy: true, sessionId: null };
              } catch {
                return { target, healthy: false, sessionId };
              }
            }),
          );

          const healthyTargetIds = probeResults.filter((r) => r.healthy).map((r) => r.target.targetId);
          const wedged = probeResults.filter((r) => !r.healthy);
          const evictedTargetIds: string[] = [];

          for (const item of wedged) {
            const isPopup = Boolean(item.target.openerId);
            // Keep at least one healthy target alive unless the wedged page is a popup.
            if (healthyTargetIds.length === 0 && !isPopup && pageTargets.length === 1) {
              if (item.sessionId) {
                await sendCdp("Target.detachFromTarget", { sessionId: item.sessionId }, undefined, 400).catch(() => {});
              }
              continue;
            }
            // First try dismissing a blocking JS dialog in case alert/beforeunload wedged the target.
            if (item.sessionId) {
              await sendCdp(
                "Page.handleJavaScriptDialog",
                { accept: false },
                item.sessionId,
                300,
              ).catch(() => {});
              const recovered = await sendCdp("Page.getFrameTree", undefined, item.sessionId, 350)
                .then(() => true)
                .catch(() => false);
              await sendCdp("Target.detachFromTarget", { sessionId: item.sessionId }, undefined, 400).catch(() => {});
              if (recovered) {
                healthyTargetIds.push(item.target.targetId);
                continue;
              }
            }
            const closed = await sendCdp(
              "Target.closeTarget",
              { targetId: item.target.targetId },
              undefined,
              1_000,
            )
              .then(() => true)
              .catch(() => false);
            if (closed) {
              evictedTargetIds.push(item.target.targetId);
            }
          }

          clearTimeout(overallTimer);
          finish(
            {
              evictedTargetIds,
              healthyTargetIds,
              inspectedCount: pageTargets.length,
            },
            ws,
          );
        } catch {
          clearTimeout(overallTimer);
          finish({ evictedTargetIds: [], healthyTargetIds: [], inspectedCount: 0 }, ws);
        }
      })();
    };
  });
}

function isCdpConnectTimeoutError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  return name === "TimeoutError" || /connectOverCDP:\s*Timeout|Timeout \d+ms exceeded/i.test(msg);
}

export async function probeCdpEndpoint(
  cdpPort: number,
  timeoutMs: number = CDP_PROBE_TIMEOUT_MS
): Promise<string | null> {
  if (!Number.isInteger(cdpPort) || cdpPort < 1 || cdpPort > 65535) {
    return null;
  }

  try {
    const response = await fetch(`http://${CDP_HOST}:${cdpPort}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs), redirect: "error",
    });
    if (!response.ok) {
      return null;
    }
    const parsed = CdpVersionResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return null;
    }
    const ws = new URL(parsed.data.webSocketDebuggerUrl);
    if (ws.protocol !== "ws:" || !["127.0.0.1","localhost","[::1]"].includes(ws.hostname) ||
      ws.username || ws.password) return null;
    return parsed.data.webSocketDebuggerUrl;
  } catch {
    return null;
  }
}

type OwnedCdpProbeResult =
  | { status: "owned"; wsEndpoint: string }
  | { status: "different_browser" }
  | { status: "unreachable" };

/**
 * Probe a persisted runtime record and distinguish our browser (matching per-process GUID),
 * a different browser now occupying the port, and an unreachable endpoint (dead or busy).
 */
async function probeOwnedCdpStatus(
  state: BrowserRuntimeState,
  timeoutMs?: number
): Promise<OwnedCdpProbeResult> {
  const ws = await probeCdpEndpoint(state.cdpPort, timeoutMs);
  if (ws === null) {
    return { status: "unreachable" };
  }
  return ws === state.wsEndpoint && Number(new URL(ws).port) === state.cdpPort
    ? { status: "owned", wsEndpoint: ws }
    : { status: "different_browser" };
}

/**
 * Return the live WebSocket URL only when the endpoint belongs to this exact browser process.
 */
async function probeOwnedCdpEndpoint(
  state: BrowserRuntimeState,
  timeoutMs?: number
): Promise<string | null> {
  const result = await probeOwnedCdpStatus(state, timeoutMs);
  return result.status === "owned" ? result.wsEndpoint : null;
}

/**
 * Atomically persist a profile's `.runtime.json` using a sibling temp file + rename
 * so a crash or concurrent reader never observes partial JSON.
 */
function writeRuntimeStateAtomic(runtimePath: string, state: BrowserRuntimeState): void {
  fs.mkdirSync(path.dirname(runtimePath), { recursive: true });
  const tmpPath = `${runtimePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(state, null, 2)}\n`;
  fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
  try {
    fs.renameSync(tmpPath, runtimePath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

/**
 * Read and schema-validate a persisted `.runtime.json` file.
 * Returns `null` when missing or corrupted.
 */
export function readRuntimeState(
  profileId: string,
  homeDir: string
): BrowserRuntimeState | null {
  const runtimePath = getBrowserRuntimePath(profileId, homeDir);
  try {
    const raw = fs.readFileSync(runtimePath, "utf8");
    const parsed = BrowserRuntimeStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Force-terminate a detached Chromium process tree as a fallback when graceful
 * CDP `Browser.close` does not exit promptly.
 */
async function forceKillProcessTree(pid: number): Promise<void> {
  if (!isProcessAlive(pid)) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }

  // On POSIX, detached children lead their own process group (-pid).
  const sendPosixSignal = (signal: NodeJS.Signals): boolean => {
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
  };

  if (!sendPosixSignal("SIGTERM")) {
    return;
  }

  const exitedGracefully = await waitForProcessExit(pid, 2_000);
  if (!exitedGracefully) {
    sendPosixSignal("SIGKILL");
  }
}

/**
 * Wait briefly for an exiting browser process to release profile locks on disk.
 */
async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    await Bun.sleep(100);
  }
  return !isProcessAlive(pid);
}

/**
 * Check whether a Chromium `DevToolsActivePort` file points to a currently
 * responsive loopback CDP instance so cleanup never deletes an active browser's locks.
 */
async function isDevToolsPortLive(profileDir: string): Promise<boolean> {
  const activePortPath = path.join(profileDir, "DevToolsActivePort");
  try {
    const firstLine = fs.readFileSync(activePortPath, "utf8").split(/\r?\n/)[0]?.trim();
    const port = Number(firstLine);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return false;
    }
    return (await probeCdpEndpoint(port, 600)) !== null;
  } catch {
    return false;
  }
}

export interface StaleProfileLocksReport {
  profileCount: number;
  activeProfileIds: string[];
  staleRuntimeProfileIds: string[];
  staleLockPaths: string[];
  cleanedProfileIds: string[];
  cleanedLockPaths: string[];
}

/**
 * Inspect profile `.runtime.json` files and Chromium lock indicators with conservative
 * ownership checks, optionally removing confirmed stale files when `options.remove` is true.
 * Shared by `cleanupStaleLocks` and `hansonhub doctor` so both make identical ownership decisions.
 */
export async function inspectStaleProfileLocks(
  homeDir: string,
  options?: { remove?: boolean }
): Promise<StaleProfileLocksReport> {
  const remove = options?.remove === true;
  const profilesRoot = getProfilesRootDir(homeDir);
  const activeProfileIds = new Set<string>();
  const staleRuntimeProfileIds: string[] = [];
  const staleLockPaths: string[] = [];
  const cleanedProfileIds: string[] = [];
  const cleanedLockPaths: string[] = [];
  let profileCount = 0;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
  } catch {
    return {
      profileCount: 0,
      activeProfileIds: [],
      staleRuntimeProfileIds,
      staleLockPaths,
      cleanedProfileIds,
      cleanedLockPaths,
    };
  }

  // Step 1: Validate every persisted `.runtime.json` file against live CDP/PID ownership.
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".runtime.json")) {
      continue;
    }

    const profileId = entry.name.slice(0, -".runtime.json".length);
    const runtimePath = path.join(profilesRoot, entry.name);
    let state: BrowserRuntimeState | null = null;
    let salvagedPid: number | null = null;

    try {
      const raw = JSON.parse(fs.readFileSync(runtimePath, "utf8")) as unknown;
      const parsed = BrowserRuntimeStateSchema.safeParse(raw);
      if (parsed.success) {
        state = parsed.data;
      } else if (typeof raw === "object" && raw !== null) {
        const maybePid = (raw as Record<string, unknown>).pid;
        if (typeof maybePid === "number" && Number.isInteger(maybePid) && maybePid > 0) {
          salvagedPid = maybePid;
        }
      }
    } catch {
      state = null;
    }

    if (state) {
      const ws = await probeOwnedCdpEndpoint(state, 600);
      if (ws !== null || isProcessAlive(state.pid)) {
        activeProfileIds.add(profileId);
        continue;
      }
    } else if (salvagedPid !== null && isProcessAlive(salvagedPid)) {
      // Ambiguous/partially malformed runtime file with a live PID: treat conservatively.
      activeProfileIds.add(profileId);
      continue;
    }

    staleRuntimeProfileIds.push(profileId);
    if (remove) {
      try {
        fs.rmSync(runtimePath, { force: true });
        cleanedProfileIds.push(profileId);
      } catch {
        // Leave intact if the OS holds an active handle.
      }
    }
  }

  // Step 2: Inspect profile directories for orphaned Chromium lock files when no live browser owns them.
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    profileCount += 1;
    const profileId = entry.name;
    if (activeProfileIds.has(profileId)) {
      continue;
    }

    const profileDir = path.join(profilesRoot, profileId);
    if (await isDevToolsPortLive(profileDir)) {
      activeProfileIds.add(profileId);
      continue;
    }

    for (const lockName of STALE_LOCK_NAMES) {
      const lockPath = path.join(profileDir, lockName);
      if (!fs.existsSync(lockPath)) {
        continue;
      }
      staleLockPaths.push(lockPath);
      if (remove) {
        try {
          fs.rmSync(lockPath, { force: true });
          cleanedLockPaths.push(lockPath);
        } catch {
          // File is actively locked by an OS process; leave it untouched.
        }
      }
    }
  }

  return {
    profileCount,
    activeProfileIds: Array.from(activeProfileIds).sort(),
    staleRuntimeProfileIds,
    staleLockPaths,
    cleanedProfileIds,
    cleanedLockPaths,
  };
}

/**
 * Detect and clean stale `.runtime.json` files and Chromium profile lock indicators
 * strictly when no live browser owns that profile.
 */
export async function cleanupStaleLocks(
  homeDir: string
): Promise<{ cleanedProfileIds: string[]; staleLockPaths: string[] }> {
  const report = await inspectStaleProfileLocks(homeDir, { remove: true });
  return {
    cleanedProfileIds: report.cleanedProfileIds,
    staleLockPaths: report.cleanedLockPaths,
  };
}

/**
 * Manages detached per-profile Chromium processes and Playwright CDP connections.
 * Separating process ownership from CDP connections allows daemon restarts to
 * reattach without terminating authenticated browser sessions.
 */
export class ProfileBrowserLauncher {
  private readonly homeDir: string;
  private readonly handles = new Map<string, AttachedBrowserHandle>();
  private readonly onDisconnectCallbacks = new Set<(profileId: string) => void>();
  private readonly inFlightLaunches = new Map<string, Promise<BrowserRuntimeState>>();
  private readonly inFlightAttaches = new Map<string, Promise<BrowserRuntimeState | null>>();
  private readonly detachGeneration = new Map<string, number>();

  private bumpGeneration(profileId: string): number {
    const next = (this.detachGeneration.get(profileId) ?? 0) + 1;
    this.detachGeneration.set(profileId, next);
    return next;
  }

  private currentGeneration(profileId: string): number {
    return this.detachGeneration.get(profileId) ?? 0;
  }

  constructor(homeDir: string) {
    this.homeDir = path.resolve(homeDir);
  }

  public onProfileDisconnected(callback: (profileId: string) => void): () => void {
    this.onDisconnectCallbacks.add(callback);
    return () => {
      this.onDisconnectCallbacks.delete(callback);
    };
  }

  public getAttachedHandle(profileId: string): AttachedBrowserHandle | null {
    const safeId = assertSafeProfileId(profileId);
    const existing = this.handles.get(safeId);
    if (!existing) {
      return null;
    }
    if (!existing.browser.isConnected()) {
      this.handles.delete(safeId);
      return null;
    }
    return existing;
  }

  public listAttachedProfileIds(): string[] {
    const active: string[] = [];
    for (const [profileId, handle] of Array.from(this.handles.entries())) {
      if (handle.browser.isConnected()) {
        active.push(profileId);
      } else {
        this.handles.delete(profileId);
      }
    }
    return active;
  }

  /**
   * Launch a detached Chromium process dedicated to `profileId`, or seamlessly
   * reattach if a live browser is already serving that profile.
   * Deduplicates concurrent launches per profileId and holds an exclusive supervisor lock
   * across processes to avoid duplicate processes on one userDataDir.
   */
  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions,
    profileDirOverride?: string
  ): Promise<BrowserRuntimeState> {
    const safeId = assertSafeProfileId(profileId);
    const pendingLaunch = this.inFlightLaunches.get(safeId);
    if (pendingLaunch) {
      return pendingLaunch;
    }

    const expectedGeneration = this.currentGeneration(safeId);
    const launchPromise = withProfileLock(
      safeId,
      this.homeDir,
      "launch",
      () => this.launchProfileInternal(safeId, expectedGeneration, options, profileDirOverride)
    ).finally(() => {
      if (this.inFlightLaunches.get(safeId) === launchPromise) {
        this.inFlightLaunches.delete(safeId);
      }
    });
    this.inFlightLaunches.set(safeId, launchPromise);
    return launchPromise;
  }

  private async launchProfileInternal(
    safeId: string,
    expectedGeneration: number,
    options?: LaunchProfileOptions,
    profileDirOverride?: string
  ): Promise<BrowserRuntimeState> {
    // Reuse an already-running browser for this profile instead of spawning duplicates.
    const existing = await this.attachProfile(safeId);
    if (existing) {
      return existing;
    }

    const browserInfo = selectBrowser(options?.pinnedKind, options?.browserPath);
    if (!browserInfo) {
      const report = assessBrowserAvailability({
        pinnedKind: options?.pinnedKind,
        customPath: options?.browserPath,
      });
      const guidanceSuffix = report.installGuidance
        ? ` ${report.installGuidance.summary} Run: ${report.installGuidance.commands.join(" && ")}`
        : " Check --browser-path or install Playwright Chromium.";
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        `The selected Chromium browser is unavailable.${guidanceSuffix}`,
        report.installGuidance
          ? {
              reasonCode: "BROWSER_UNAVAILABLE",
              recommendedPackage: report.installGuidance.recommendedPackage,
            }
          : undefined
      );
    }

    if (options?.initialUrl) {
      parseCanonicalOrigin(options.initialUrl);
    }

    const profileDir = profileDirOverride
      ? path.resolve(profileDirOverride)
      : getProfileDir(safeId, this.homeDir);
    // Chrome 136+ blocks --remote-debugging-port on the default Chrome user-data directory.
    assertDedicatedProfileDir(profileDir, { managedHomeDir: this.homeDir });
    fs.mkdirSync(profileDir, { recursive: true });

    // Headless-first across macOS, Linux, and Windows (still respects explicit options.headless === false,
    // HANSONHUB_HEADED=1, and runInBackground === "off" from the runtime caller).
    const displayless =
      process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const requestedHeadless = options?.headless;
    const initialHeadless = resolveInitialHeadless(requestedHeadless, process.env);
    const allowWindowsHeadlessFallback =
      process.platform === "win32" && requestedHeadless === undefined && !initialHeadless;

    const launchAttempt = async (
      headless: boolean,
      timeoutMs: number
    ): Promise<{ pid: number; cdpPort: number; wsEndpoint: string } | null> => {
      // Clear any orphaned lockfiles left by a crashed/killed Chromium before spawning.
      for (const lockName of options?.profileDirectory ? [] : STALE_LOCK_NAMES) {
        const lockPath = path.join(profileDir, lockName);
        if (fs.existsSync(lockPath)) {
          try {
            fs.rmSync(lockPath, { force: true });
          } catch {
            // Ignore locked files if another process holds them.
          }
        }
      }

      const cdpPort = await allocateFreeLoopbackPort();
      const args = [
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-address=${CDP_HOST}`,
        `--remote-debugging-port=${cdpPort}`,
        "--window-size=1440,1000",
        ...(options?.profileDirectory ? ["--profile-directory=" + ProfileDirectorySchema.parse(options.profileDirectory)] : []),
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-domain-reliability",
        "--metrics-recording-only",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-ipc-flooding-protection",
        "--disable-hang-monitor",
        "--disable-features=AvoidCorsURLLoaderRestartOnRedirect,TcpPortRandomizationWin",
        "--disable-sync",
        "--disable-default-apps",
        ...CHROMIUM_STEALTH_LAUNCH_ARGS,
      ];

      // Prevent Chrome for Testing 159+ main-thread profiler crashes and elevated-runner relaunches on Windows.
      if (process.platform === "win32") {
        args.push("--disable-stack-profiler", "--do-not-de-elevate");
      }

      // Keep cookie/credential encryption backend symmetric across BOTH headed and headless launches
      // so persistent cookies survive headless <-> headed mode transitions. Interactive macOS/Linux
      // desktop browsers use the real OS keychain in both modes; CI, unsigned macOS Chromium, and
      // displayless Linux use mock/basic storage symmetrically so headless never stalls on a GUI prompt.
      const useMockKeychain =
        process.env.HANSONHUB_USE_MOCK_KEYCHAIN === "1" ||
        process.env.CI === "true" ||
        (process.platform === "darwin" && browserInfo.kind === "chromium") ||
        (process.platform === "linux" && displayless);

      if (process.platform === "darwin" && useMockKeychain) {
        args.push("--use-mock-keychain", "--password-store=basic");
      } else if (process.platform === "linux" && useMockKeychain) {
        args.push("--password-store=basic");
      }

      if (headless) {
        args.push("--headless=new", "--disable-gpu");
        if (process.platform === "linux") {
          // Avoid /dev/shm exhaustion on headless Linux hosts/CI.
          args.push("--disable-dev-shm-usage");
        }
      }

      // Ubuntu 24.04 AppArmor restricts unprivileged userns for Chrome for Testing in CI/containers.
      // Keep the OS sandbox enabled by default on desktop Linux unless CI or explicitly opted in.
      if (
        process.platform === "linux" &&
        (process.env.HANSONHUB_BROWSER_NO_SANDBOX === "1" || process.env.CI === "true")
      ) {
        args.push("--no-sandbox", "--disable-setuid-sandbox", "--disable-crash-reporter");
        if (!args.includes("--disable-dev-shm-usage")) {
          args.push("--disable-dev-shm-usage");
        }
      }
      args.push(options?.initialUrl ?? "about:blank");

      let exitedEarly = false;
      const child = spawn(browserInfo.executablePath, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("exit", () => {
        exitedEarly = true;
      });
      child.once("error", () => {
        exitedEarly = true;
      });
      child.unref();

      const pid = child.pid;
      if (!pid) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Failed to spawn Chromium browser process");
      }

      const wsEndpoint = await this.waitForCdpReady(cdpPort, () => exitedEarly, timeoutMs);
      if (!wsEndpoint) {
        await forceKillProcessTree(pid);
        return null;
      }
      return { pid, cdpPort, wsEndpoint };
    };

    let headless = initialHeadless;
    let launched = await launchAttempt(
      headless,
      allowWindowsHeadlessFallback ? WIN_HEADED_FALLBACK_TIMEOUT_MS : CDP_LAUNCH_TIMEOUT_MS
    );
    if (!launched && allowWindowsHeadlessFallback) {
      // Locked/asleep Windows sessions can stall headed DXGI init; fall back to headless once.
      console.warn(
        `[hansonhub] Headed Chromium CDP timed out for profile "${safeId}"; retrying headless.`
      );
      headless = true;
      launched = await launchAttempt(true, WIN_HEADLESS_RETRY_TIMEOUT_MS);
    }
    if (!launched && process.platform === "linux" && process.env.CI === "true") {
      // Under parallel Ubuntu CI runner load, a single Chromium startup can transiently stall before binding CDP.
      console.warn(
        `[hansonhub] Chromium CDP readiness timed out on Linux CI for profile "${safeId}"; retrying once.`
      );
      launched = await launchAttempt(headless, LINUX_CI_RETRY_TIMEOUT_MS);
    }
    if (!launched) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Timed out waiting for Chromium CDP endpoint to become ready"
      );
    }
    const { pid, cdpPort, wsEndpoint } = launched;

    const state: BrowserRuntimeState = {
      profileId: safeId,
      pid,
      cdpPort,
      wsEndpoint,
      executablePath: browserInfo.executablePath,
      browserKind: browserInfo.kind,
      headless,
      startedAt: new Date().toISOString(),
    };

    const runtimePath = getBrowserRuntimePath(safeId, this.homeDir);
    writeRuntimeStateAtomic(runtimePath, state);

    const handle = await this.connectAndCache(safeId, state, { expectedGeneration });
    // Only a newly launched, known blank startup tab can be discarded by Auto fallback.
    const pages = handle.context.pages();
    if (!options?.initialUrl && pages.length === 1 && pages[0]?.url() === "about:blank") {
      handle.startupPage = pages[0];
    }
    return state;
  }

  /**
   * Attach to an external unmanaged Chromium instance listening on a loopback CDP URL
   * (either HTTP `/json/version` or WebSocket-only `ws://` as used by Chrome 144+
   * `chrome://inspect/#remote-debugging`) without spawning or assuming process-kill
   * ownership over the user's browser.
   */
  public async attachExternalCdp(
    profileId: string,
    cdpUrl: string,
    options?: { browserKind?: BrowserKind; userDataDir?: string },
  ): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const cached = this.getAttachedHandle(safeId);
    if (cached) {
      return cached.state;
    }

    const pending = this.inFlightAttaches.get(safeId);
    if (pending) {
      return pending;
    }

    const gen = this.currentGeneration(safeId);
    const attachPromise = this.attachExternalCdpInternal(safeId, cdpUrl, gen, options).finally(() => {
      if (this.inFlightAttaches.get(safeId) === attachPromise) {
        this.inFlightAttaches.delete(safeId);
      }
    });
    this.inFlightAttaches.set(safeId, attachPromise);
    return attachPromise;
  }

  private async attachExternalCdpInternal(
    safeId: string,
    cdpUrl: string,
    expectedGeneration: number,
    options?: { browserKind?: BrowserKind; userDataDir?: string },
  ): Promise<BrowserRuntimeState | null> {
    const probed = await probeExternalCdpUrl(cdpUrl, CDP_PROBE_TIMEOUT_MS);
    if (!probed || this.currentGeneration(safeId) !== expectedGeneration) {
      return null;
    }

    const inferredKind =
      options?.browserKind ??
      (options?.userDataDir ? inferBrowserKindFromUserDataDir(options.userDataDir) : undefined);

    const state: BrowserRuntimeState = {
      profileId: safeId,
      pid: 0,
      cdpPort: probed.cdpPort,
      wsEndpoint: probed.wsEndpoint,
      executablePath: options?.userDataDir ? `external-cdp:${options.userDataDir}` : "external-cdp",
      ...(inferredKind ? { browserKind: inferredKind } : {}),
      headless: false,
      startedAt: new Date().toISOString(),
    };

    try {
      const handle = await this.connectAndCache(safeId, state, {
        isExternal: true,
        expectedGeneration,
      });
      return handle ? state : null;
    } catch {
      return null;
    }
  }

  /**
   * Dynamically resolve `<userDataDir>/DevToolsActivePort` and attach over WebSocket CDP
   * so restarting the user's everyday Chrome/Brave/Edge/Chromium browser automatically
   * picks up the new ephemeral port and browser WebSocket UUID.
   */
  public async attachExternalUserDataDir(
    profileId: string,
    userDataDir: string,
    options?: { browserKind?: BrowserKind },
  ): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const cached = this.getAttachedHandle(safeId);
    if (cached && cached.browser.isConnected()) {
      return cached.state;
    }

    const pending = this.inFlightAttaches.get(safeId);
    if (pending) {
      return pending;
    }

    const gen = this.currentGeneration(safeId);
    const attachPromise = (async (): Promise<BrowserRuntimeState | null> => {
      const activePort = readDevToolsActivePort(userDataDir);
      if (!activePort) {
        return null;
      }
      const listening = await isLoopbackTcpPortListening(activePort.port, "127.0.0.1", 500);
      if (!listening || this.currentGeneration(safeId) !== gen) {
        return null;
      }
      return this.attachExternalCdpInternal(safeId, activePort.wsEndpoint, gen, {
        browserKind: options?.browserKind ?? inferBrowserKindFromUserDataDir(userDataDir),
        userDataDir,
      });
    })().finally(() => {
      if (this.inFlightAttaches.get(safeId) === attachPromise) {
        this.inFlightAttaches.delete(safeId);
      }
    });
    this.inFlightAttaches.set(safeId, attachPromise);
    return attachPromise;
  }

  /**
   * Disconnect only this daemon's Playwright CDP client for `profileId` without terminating
   * the underlying Chromium process (used for unlinking unmanaged external profiles).
   */
  public async detachProfile(profileId: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    this.bumpGeneration(safeId);
    await Promise.allSettled([this.inFlightAttaches.get(safeId)]);
    const handle = this.handles.get(safeId);
    this.handles.delete(safeId);
    if (handle) {
      try {
        if (handle.browser.isConnected()) {
          await handle.browser.close();
        }
      } catch {
        // Ignore already-closed connections.
      }
    }
    for (const cb of this.onDisconnectCallbacks) {
      cb(safeId);
    }
  }

  /**
   * Reattach to a running detached Chromium instance by reading `.runtime.json`,
   * probing its loopback CDP endpoint, and connecting via `chromium.connectOverCDP`.
   * Deduplicates concurrent attach calls per profileId to prevent leaking CDP handles.
   */
  public async attachProfile(profileId: string): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const cached = this.getAttachedHandle(safeId);
    if (cached) {
      return cached.state;
    }

    const pendingAttach = this.inFlightAttaches.get(safeId);
    if (pendingAttach) {
      return pendingAttach;
    }

    const attachPromise = this.attachProfileInternal(safeId, this.currentGeneration(safeId)).finally(() => {
      if (this.inFlightAttaches.get(safeId) === attachPromise) {
        this.inFlightAttaches.delete(safeId);
      }
    });
    this.inFlightAttaches.set(safeId, attachPromise);
    return attachPromise;
  }

  private async attachProfileInternal(safeId: string, expectedGeneration: number): Promise<BrowserRuntimeState | null> {
    const persisted = readRuntimeState(safeId, this.homeDir);
    if (!persisted) {
      return null;
    }

    const liveWsEndpoint = await probeOwnedCdpEndpoint(persisted);
    if (!liveWsEndpoint) {
      return null;
    }

    const handle = await this.connectAndCache(safeId, persisted, { expectedGeneration });
    if (persisted.headless) {
      handle.reattachedOrphanPages = new Set(handle.context.pages());
    }
    return persisted;
  }

  /**
   * Report whether a profile's browser is alive and whether this daemon currently holds a CDP link.
   */
  public async getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }> {
    const safeId = assertSafeProfileId(profileId);
    const cached = this.getAttachedHandle(safeId);
    if (cached) {
      // Unmanaged/external CDP connections (e.g. Chrome 144+ DevToolsActivePort WebSocket-only)
      // do not expose /json/version; check the live Playwright CDP connection directly.
      if (cached.state.pid === 0 || cached.state.executablePath.startsWith("external-cdp")) {
        if (cached.browser.isConnected()) {
          return { running: true, attached: true, runtime: cached.state };
        }
        this.handles.delete(safeId);
      } else {
        const ws = await probeCdpEndpoint(cached.state.cdpPort, 800);
        if (ws === cached.state.wsEndpoint && Number(new URL(ws).port) === cached.state.cdpPort) {
          return { running: true, attached: true, runtime: cached.state };
        }
        // A slow HTTP probe is not a CDP disconnect. Dropping a live handle
        // here leaks its WebSocket and listeners on every subsequent attach.
        if (!ws && cached.browser.isConnected()) {
          return { running: true, attached: true, runtime: cached.state };
        }
        if (this.handles.get(safeId) === cached) this.handles.delete(safeId);
        await cached.browser.close().catch(() => {});
      }
    }

    const persisted = readRuntimeState(safeId, this.homeDir);
    if (!persisted) {
      return { running: false, attached: false, runtime: null };
    }

    const ws = await probeOwnedCdpEndpoint(persisted, 800);
    if (!ws) {
      return { running: false, attached: false, runtime: null };
    }

    return {
      running: true,
      attached: false,
      runtime: persisted,
    };
  }

  /**
   * Enumerate all profiles that currently have a live, CDP-reachable Chromium process.
   */
  public async listActiveProfileIds(): Promise<string[]> {
    const profilesRoot = getProfilesRootDir(this.homeDir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
    } catch {
      return [];
    }

    const active: string[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".runtime.json")) {
        continue;
      }
      const profileId = entry.name.slice(0, -".runtime.json".length);
      const status = await this.getProfileRuntimeStatus(profileId).catch(() => null);
      if (status?.running) {
        active.push(profileId);
      }
    }
    return active.sort();
  }

  /**
   * Close all Playwright CDP client connections cleanly WITHOUT killing the detached
   * Chromium processes so authenticated user sessions survive daemon restarts.
   */
  public async detachAll(): Promise<void> {
    for (const profileId of new Set([...this.handles.keys(), ...this.inFlightAttaches.keys(), ...this.inFlightLaunches.keys()])) {
      this.bumpGeneration(profileId);
    }
    // Invalidate pending attaches before draining the connected handles. A
    // late connection checks the generation and disconnects instead of caching.
    await Promise.allSettled(Array.from(this.inFlightAttaches.values()));
    const handles = Array.from(this.handles.values());
    this.handles.clear();

    await Promise.all(
      handles.map(async (handle) => {
        try {
          if (handle.browser.isConnected()) {
            await handle.browser.close();
          }
        } catch {
          // Connection may already be closing or dropped.
        }
      })
    );
  }

  /**
   * Explicitly terminate the Chromium process owned by `profileId` and delete `.runtime.json`.
   */
  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    const result = await this.stopProfileBrowserDetailed(profileId);
    return result.exited;
  }

  /**
   * Explicitly terminate the Chromium process owned by `profileId` and return the true
   * `GracefulShutdownResult` (including whether CDP `Browser.close` disk flush completed).
   */
  public async stopProfileBrowserDetailed(profileId: string): Promise<GracefulShutdownResult> {
    const safeId = assertSafeProfileId(profileId);

    // Let any in-flight launch or attach settle first so it cannot publish a runtime record
    // or cache a handle after this stop returns.
    await Promise.allSettled([
      this.inFlightLaunches.get(safeId),
      this.inFlightAttaches.get(safeId),
    ]);

    const runtimePath = getBrowserRuntimePath(safeId, this.homeDir);
    const cached = this.handles.get(safeId);
    const persisted = cached?.state ?? readRuntimeState(safeId, this.homeDir);
    // Never send Browser.close or terminate an unmanaged external browser (e.g. the user's
    // everyday Chrome/Brave/Edge attached via DevToolsActivePort or --cdp): detach only.
    if (
      cached?.state.pid === 0 ||
      cached?.state.executablePath.startsWith("external-cdp") ||
      persisted?.executablePath.startsWith("external-cdp")
    ) {
      const wasAttached = Boolean(cached);
      await this.detachProfile(safeId);
      return { exited: wasAttached, method: "skipped_unowned", flushCompleted: false };
    }
    this.handles.delete(safeId);

    let shutdownResult: GracefulShutdownResult = {
      exited: false,
      method: persisted ? "skipped_unowned" : "already_dead",
      flushCompleted: !persisted,
    };
    // Only a PID whose CDP endpoint answered with our exact browser GUID is known to be ours.
    let cdpStatus: OwnedCdpProbeResult["status"] = "unreachable";

    // Attempt graceful shutdown over CDP first so Chromium flushes cookies/storage cleanly.
    // Do not mark `exited = true` until process exit is actually observed below.
    if (cached && cached.browser.isConnected() && persisted) {
      cdpStatus = "owned";
      shutdownResult = await gracefulShutdownBrowser({
        profileId: safeId,
        pid: persisted.pid,
        cdpPort: persisted.cdpPort,
        wsEndpoint: persisted.wsEndpoint,
        browser: cached.browser,
        flushWaitMs: SHUTDOWN_WAIT_MS,
        termWaitMs: 2_000,
        probeOwnedCdp: async (state, timeoutMs) =>
          (await probeOwnedCdpEndpoint({ ...persisted, ...state }, timeoutMs)) !== null,
      });
    } else if (persisted) {
      const probe = await probeOwnedCdpStatus(persisted, 800);
      cdpStatus = probe.status;
      if (probe.status === "owned") {
        shutdownResult = await gracefulShutdownBrowser({
          profileId: safeId,
          pid: persisted.pid,
          cdpPort: persisted.cdpPort,
          wsEndpoint: probe.wsEndpoint,
          flushWaitMs: SHUTDOWN_WAIT_MS,
          termWaitMs: 2_000,
          probeOwnedCdp: async (state, timeoutMs) =>
            (await probeOwnedCdpEndpoint({ ...persisted, ...state }, timeoutMs)) !== null,
        });
      }
    }

    // Keep `.runtime.json` if CDP was transiently unreachable while the PID is still alive so we
    // don't lose track of a live browser; remove it once stopped, dead, or replaced on that port.
    const safeToRemoveRuntime =
      shutdownResult.exited ||
      !persisted ||
      cdpStatus === "different_browser" ||
      !isProcessAlive(persisted.pid);
    if (safeToRemoveRuntime && fs.existsSync(runtimePath)) {
      fs.rmSync(runtimePath, { force: true });
    }

    for (const cb of this.onDisconnectCallbacks) {
      cb(safeId);
    }

    if (!safeToRemoveRuntime) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Unable to confirm Chromium shutdown for profile "${safeId}"`
      );
    }

    return shutdownResult;
  }

  public async cleanupStaleLocks(): Promise<{
    cleanedProfileIds: string[];
    staleLockPaths: string[];
  }> {
    return cleanupStaleLocks(this.homeDir);
  }

  /**
   * Transition a profile between headless and headed modes while preserving its active tab URL
   * and caller-supplied pending task state under an exclusive supervisor lock.
   */
  public async transitionProfileMode(
    profileId: string,
    targetHeadless: boolean,
    options?: {
      activePage?: Page | null;
      pendingTask?: PendingTaskState | null;
      launchOptions?: LaunchProfileOptions;
      profileDirOverride?: string;
    }
  ): Promise<ModeTransitionResult> {
    const safeId = assertSafeProfileId(profileId);
    const current = this.getAttachedHandle(safeId)?.state ?? readRuntimeState(safeId, this.homeDir);
    const fromHeadless = current?.headless ?? !targetHeadless;

    return transitionProfileMode({
      profileId: safeId,
      homeDir: this.homeDir,
      fromHeadless,
      toHeadless: targetHeadless,
      getContext: () => this.getAttachedHandle(safeId)?.context ?? null,
      activePage: options?.activePage,
      pendingTask: options?.pendingTask,
      shutdown: () => this.stopProfileBrowserDetailed(safeId),
      launch: (headless) =>
        this.launchProfileInternal(
          safeId,
          this.currentGeneration(safeId),
          { ...options?.launchOptions, headless },
          options?.profileDirOverride,
        ),
    });
  }

  private async waitForCdpReady(
    cdpPort: number,
    hasExitedEarly: () => boolean,
    timeoutMs: number = CDP_LAUNCH_TIMEOUT_MS
  ): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (hasExitedEarly()) {
        return null;
      }
      const ws = await probeCdpEndpoint(cdpPort, 1_000);
      if (ws && Number(new URL(ws).port) === cdpPort) {
        return ws;
      }
      await Bun.sleep(CDP_POLL_INTERVAL_MS);
    }
    return null;
  }

  private async connectAndCache(
    profileId: string,
    state: BrowserRuntimeState,
    options?: { isExternal?: boolean; expectedGeneration?: number },
  ): Promise<AttachedBrowserHandle> {
    const isExternal =
      options?.isExternal === true ||
      state.pid === 0 ||
      state.executablePath.startsWith("external-cdp");
    // Verify loopback strictly before connecting and pass `isLocal: true` so Playwright
    // hands local staging paths directly to CDP DOM.setFileInputFiles (no ~50 MB protocol buffer cap).
    // Pass `noDefaults: true` on external everyday browsers so Playwright never alters user Downloads/focus/media.
    const verifiedWsEndpoint = parseLoopbackCdpUrl(state.wsEndpoint);
    let browser: Browser;
    try {
      browser = isExternal
        ? await chromium.connectOverCDP(verifiedWsEndpoint, { timeout: 5_000, isLocal: true, noDefaults: true })
        : await connectManagedBrowser(verifiedWsEndpoint);
    } catch (connectErr) {
      if (!isExternal && isCdpConnectTimeoutError(connectErr)) {
        const healed = await evictUnresponsiveCdpPageTargets(verifiedWsEndpoint).catch(() => null);
        if (healed && healed.evictedTargetIds.length > 0) {
          try {
            browser = await connectManagedBrowser(verifiedWsEndpoint);
          } catch {
            throw new HansonError(
              "BROWSER_UNAVAILABLE",
              `Profile "${profileId}" browser CDP connection timed out even after evicting ${healed.evictedTargetIds.length} unresponsive tab(s). Restart the profile or browser.`,
              { reasonCode: "CDP_CONNECT_TIMEOUT", profileId },
            );
          }
        } else {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            `Profile "${profileId}" browser CDP connection timed out. A tab or browser process is unresponsive; try restart_profile.`,
            { reasonCode: "CDP_CONNECT_TIMEOUT", profileId },
          );
        }
      } else if (isCdpConnectTimeoutError(connectErr)) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          `Profile "${profileId}" external browser CDP connection timed out. Close any frozen popup or modal in that browser and retry.`,
          { reasonCode: "CDP_CONNECT_TIMEOUT", profileId },
        );
      } else {
        throw connectErr;
      }
    }
    let context: BrowserContext;
    try {
      context = browser.contexts()[0] ?? (await browser.newContext());
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
    if (
      options?.expectedGeneration !== undefined &&
      this.currentGeneration(profileId) !== options.expectedGeneration
    ) {
      await browser.close().catch(() => {});
      throw new HansonError("BROWSER_UNAVAILABLE", "Profile was detached during CDP connection");
    }

    const handle: AttachedBrowserHandle = {
      profileId,
      browser,
      context,
      state,
    };

    const previous = this.handles.get(profileId);
    this.handles.set(profileId, handle);
    if (previous && previous.browser !== browser && previous.browser.isConnected()) {
      void previous.browser.close().catch(() => {});
    }
    browser.once("disconnected", () => {
      if (this.handles.get(profileId)?.browser === browser) {
        this.handles.delete(profileId);
        for (const cb of this.onDisconnectCallbacks) {
          cb(profileId);
        }
      }
    });

    return handle;
  }
}
