import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  HansonError,
  parseLoopbackCdpUrl,
  type BrowserKind,
} from "../contracts";

export const DEFAULT_BROWSER_SELECTOR_IDS = [
  "auto",
  "chrome",
  "chrome-beta",
  "chrome-canary",
  "chrome-dev",
  "chromium",
  "edge",
  "brave",
  "vivaldi",
] as const;

export type DefaultBrowserSelector = (typeof DEFAULT_BROWSER_SELECTOR_IDS)[number];

export interface DefaultBrowserSpec {
  id: Exclude<DefaultBrowserSelector, "auto">;
  label: string;
  browserKind: BrowserKind;
  userDataDir: string;
  inspectUrl: string;
}

export interface DevToolsActivePortInfo {
  port: number;
  wsPath: string;
  wsEndpoint: string;
  filePath: string;
}

export interface DiscoveredDefaultBrowser extends DefaultBrowserSpec {
  exists: boolean;
  remoteDebuggingActive: boolean;
  cdpPort: number | null;
}

const MAX_DEVTOOLS_ACTIVE_PORT_BYTES = 4096;
const DEVTOOLS_BROWSER_WS_PATH_RE = /^\/devtools\/browser\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;
const DEFAULT_TCP_PROBE_TIMEOUT_MS = 350;

/**
 * Return the browser-specific remote-debugging toggle URL introduced in Chrome 144+
 * and Chromium-family derivatives (no browser restart required).
 */
export function getRemoteDebuggingInspectUrl(kind: BrowserKind | undefined): string {
  switch (kind) {
    case "edge":
      return "edge://inspect/#remote-debugging";
    case "brave":
      return "brave://inspect/#remote-debugging";
    case "vivaldi":
      return "vivaldi://inspect/#remote-debugging";
    default:
      return "chrome://inspect/#remote-debugging";
  }
}

/**
 * Best-effort inference of Chromium-family browser kind from a user-data directory path.
 */
export function inferBrowserKindFromUserDataDir(userDataDir: string): BrowserKind | undefined {
  const normalized = userDataDir.replace(/\\/g, "/").toLowerCase();
  if (normalized.includes("brave-browser") || normalized.includes("bravesoftware")) {
    return "brave";
  }
  if (
    normalized.includes("microsoft edge") ||
    normalized.includes("microsoft/edge") ||
    normalized.includes("microsoft-edge")
  ) {
    return "edge";
  }
  if (normalized.includes("/vivaldi")) {
    return "vivaldi";
  }
  if (normalized.includes("/chromium")) {
    return "chromium";
  }
  if (normalized.includes("google/chrome") || normalized.includes("google-chrome")) {
    return "chrome";
  }
  return undefined;
}

/**
 * Resolve the effective numeric TCP port for a parsed HTTP(S)/WS(S) URL.
 */
export function resolveUrlPort(parsed: URL): number {
  if (parsed.port) {
    return Number(parsed.port);
  }
  if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    return 443;
  }
  return 80;
}

/**
 * Enumerate OS-standard default user-data directories across Chrome channels,
 * Chromium, Edge, Brave, and Vivaldi on macOS, Windows, and Linux.
 */
export function listDefaultBrowserSpecs(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): DefaultBrowserSpec[] {
  const platform = options?.platform ?? process.platform;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const home = options?.homeDir ?? os.homedir();
  const env = options?.env ?? process.env;

  if (platform === "darwin") {
    const appSupport = pathApi.join(home, "Library", "Application Support");
    return [
      {
        id: "chrome",
        label: "Google Chrome",
        browserKind: "chrome",
        userDataDir: pathApi.join(appSupport, "Google", "Chrome"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "brave",
        label: "Brave Browser",
        browserKind: "brave",
        userDataDir: pathApi.join(appSupport, "BraveSoftware", "Brave-Browser"),
        inspectUrl: "brave://inspect/#remote-debugging",
      },
      {
        id: "edge",
        label: "Microsoft Edge",
        browserKind: "edge",
        userDataDir: pathApi.join(appSupport, "Microsoft Edge"),
        inspectUrl: "edge://inspect/#remote-debugging",
      },
      {
        id: "chromium",
        label: "Chromium",
        browserKind: "chromium",
        userDataDir: pathApi.join(appSupport, "Chromium"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-beta",
        label: "Google Chrome Beta",
        browserKind: "chrome",
        userDataDir: pathApi.join(appSupport, "Google", "Chrome Beta"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-canary",
        label: "Google Chrome Canary",
        browserKind: "chrome",
        userDataDir: pathApi.join(appSupport, "Google", "Chrome Canary"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-dev",
        label: "Google Chrome Dev",
        browserKind: "chrome",
        userDataDir: pathApi.join(appSupport, "Google", "Chrome Dev"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "vivaldi",
        label: "Vivaldi",
        browserKind: "vivaldi",
        userDataDir: pathApi.join(appSupport, "Vivaldi"),
        inspectUrl: "vivaldi://inspect/#remote-debugging",
      },
    ];
  }

  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? pathApi.join(home, "AppData", "Local");
    return [
      {
        id: "chrome",
        label: "Google Chrome",
        browserKind: "chrome",
        userDataDir: pathApi.join(localAppData, "Google", "Chrome", "User Data"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "brave",
        label: "Brave Browser",
        browserKind: "brave",
        userDataDir: pathApi.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data"),
        inspectUrl: "brave://inspect/#remote-debugging",
      },
      {
        id: "edge",
        label: "Microsoft Edge",
        browserKind: "edge",
        userDataDir: pathApi.join(localAppData, "Microsoft", "Edge", "User Data"),
        inspectUrl: "edge://inspect/#remote-debugging",
      },
      {
        id: "chromium",
        label: "Chromium",
        browserKind: "chromium",
        userDataDir: pathApi.join(localAppData, "Chromium", "User Data"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-beta",
        label: "Google Chrome Beta",
        browserKind: "chrome",
        userDataDir: pathApi.join(localAppData, "Google", "Chrome Beta", "User Data"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-canary",
        label: "Google Chrome Canary",
        browserKind: "chrome",
        userDataDir: pathApi.join(localAppData, "Google", "Chrome SxS", "User Data"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "chrome-dev",
        label: "Google Chrome Dev",
        browserKind: "chrome",
        userDataDir: pathApi.join(localAppData, "Google", "Chrome Dev", "User Data"),
        inspectUrl: "chrome://inspect/#remote-debugging",
      },
      {
        id: "vivaldi",
        label: "Vivaldi",
        browserKind: "vivaldi",
        userDataDir: pathApi.join(localAppData, "Vivaldi", "User Data"),
        inspectUrl: "vivaldi://inspect/#remote-debugging",
      },
    ];
  }

  const xdgConfig = env.XDG_CONFIG_HOME?.trim() || pathApi.join(home, ".config");
  const chromeConfigBase = env.CHROME_CONFIG_HOME?.trim() || xdgConfig;
  return [
    {
      id: "chrome",
      label: "Google Chrome",
      browserKind: "chrome",
      userDataDir: pathApi.join(chromeConfigBase, "google-chrome"),
      inspectUrl: "chrome://inspect/#remote-debugging",
    },
    {
      id: "brave",
      label: "Brave Browser",
      browserKind: "brave",
      userDataDir: pathApi.join(xdgConfig, "BraveSoftware", "Brave-Browser"),
      inspectUrl: "brave://inspect/#remote-debugging",
    },
    {
      id: "edge",
      label: "Microsoft Edge",
      browserKind: "edge",
      userDataDir: pathApi.join(xdgConfig, "microsoft-edge"),
      inspectUrl: "edge://inspect/#remote-debugging",
    },
    {
      id: "chromium",
      label: "Chromium",
      browserKind: "chromium",
      userDataDir: pathApi.join(xdgConfig, "chromium"),
      inspectUrl: "chrome://inspect/#remote-debugging",
    },
    {
      id: "chrome-beta",
      label: "Google Chrome Beta",
      browserKind: "chrome",
      userDataDir: pathApi.join(chromeConfigBase, "google-chrome-beta"),
      inspectUrl: "chrome://inspect/#remote-debugging",
    },
    {
      id: "chrome-canary",
      label: "Google Chrome Canary",
      browserKind: "chrome",
      userDataDir: pathApi.join(chromeConfigBase, "google-chrome-canary"),
      inspectUrl: "chrome://inspect/#remote-debugging",
    },
    {
      id: "chrome-dev",
      label: "Google Chrome Dev",
      browserKind: "chrome",
      userDataDir: pathApi.join(chromeConfigBase, "google-chrome-unstable"),
      inspectUrl: "chrome://inspect/#remote-debugging",
    },
    {
      id: "vivaldi",
      label: "Vivaldi",
      browserKind: "vivaldi",
      userDataDir: pathApi.join(xdgConfig, "vivaldi"),
      inspectUrl: "vivaldi://inspect/#remote-debugging",
    },
  ];
}

function normalizeCompareDir(dirPath: string, platform: NodeJS.Platform): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  let resolved = pathApi.resolve(dirPath);
  if (platform === process.platform) {
    try {
      resolved = fs.realpathSync(resolved);
    } catch {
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

/**
 * Return the matching everyday default browser spec when `userDataDir` points to
 * a known OS-standard Chromium-family user-data directory.
 */
export function matchDefaultBrowserSpec(
  userDataDir: string,
  options?: { platform?: NodeJS.Platform; homeDir?: string; env?: NodeJS.ProcessEnv },
): DefaultBrowserSpec | null {
  const platform = options?.platform ?? process.platform;
  const target = normalizeCompareDir(userDataDir, platform);
  for (const spec of listDefaultBrowserSpecs(options)) {
    if (normalizeCompareDir(spec.userDataDir, platform) === target) {
      return spec;
    }
  }
  return null;
}

/**
 * Safely read and validate Chromium's `<userDataDir>/DevToolsActivePort` file using
 * a single `O_NOFOLLOW` descriptor check + bounded read to prevent symlink TOCTOU races.
 * Supports Chrome 144+ / Chrome 159 `chrome://inspect/#remote-debugging` WebSocket-only
 * endpoints while strictly enforcing loopback host and canonical browser WebSocket paths.
 */
export function readDevToolsActivePort(userDataDir: string): DevToolsActivePortInfo | null {
  if (!userDataDir || userDataDir.startsWith("external-cdp:")) {
    return null;
  }

  const filePath = path.join(userDataDir, "DevToolsActivePort");
  let fd: number | null = null;
  let raw: string;
  try {
    // Reject symlinks atomically on POSIX via O_NOFOLLOW; also check lstat on Windows.
    const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    if (!fs.constants.O_NOFOLLOW) {
      const linkStat = fs.lstatSync(filePath);
      if (linkStat.isSymbolicLink()) return null;
    }
    fd = fs.openSync(filePath, openFlags);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_DEVTOOLS_ACTIVE_PORT_BYTES) {
      return null;
    }
    const buf = Buffer.allocUnsafe(stat.size + 1);
    const bytesRead = fs.readSync(fd, buf, 0, stat.size + 1, 0);
    if (bytesRead <= 0 || bytesRead > MAX_DEVTOOLS_ACTIVE_PORT_BYTES) {
      return null;
    }
    raw = buf.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  // Chromium writes strictly 2 non-empty lines: `<port>\n<wsPath>`. Reject extra lines.
  if (lines.length !== 2) {
    return null;
  }

  const portLine = lines[0] ?? "";
  const wsPath = lines[1] ?? "";
  if (!/^\d{1,5}$/.test(portLine)) {
    return null;
  }
  const port = Number(portLine);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  const pathMatch = DEVTOOLS_BROWSER_WS_PATH_RE.exec(wsPath);
  if (!pathMatch) {
    return null;
  }
  const browserSegment = pathMatch[1] ?? "";
  if (browserSegment === "." || browserSegment === ".." || browserSegment.includes("..")) {
    return null;
  }

  try {
    const candidate = `ws://127.0.0.1:${port}${wsPath}`;
    const wsEndpoint = parseLoopbackCdpUrl(candidate);
    const parsed = new URL(wsEndpoint);
    // Ensure URL normalization did not alter the path or port.
    if (parsed.pathname !== wsPath || resolveUrlPort(parsed) !== port) {
      return null;
    }
    return { port, wsPath, wsEndpoint, filePath };
  } catch {
    return null;
  }
}

/**
 * Non-intrusive loopback TCP reachability probe.
 * Proves a WebSocket-only CDP server (Chrome 144+/159) is accepting connections without
 * completing a CDP WebSocket handshake that would trigger an unsolicited browser prompt
 * during passive discovery or status checks.
 */
export async function isLoopbackTcpPortListening(
  port: number,
  host: "127.0.0.1" | "::1" = "127.0.0.1",
  timeoutMs: number = DEFAULT_TCP_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return false;
  }

  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({ host, port });
    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };

    socket.setTimeout(Math.max(50, timeoutMs));
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

/**
 * Check whether `<userDataDir>/DevToolsActivePort` points to a currently listening loopback port.
 */
export async function probeDevToolsActivePort(
  userDataDir: string,
  timeoutMs: number = DEFAULT_TCP_PROBE_TIMEOUT_MS,
): Promise<{ live: boolean; activePort: DevToolsActivePortInfo | null }> {
  const activePort = readDevToolsActivePort(userDataDir);
  if (!activePort) {
    return { live: false, activePort: null };
  }
  const live = await isLoopbackTcpPortListening(activePort.port, "127.0.0.1", timeoutMs);
  return { live, activePort };
}

/**
 * Probe a direct `ws://` / `wss://` loopback CDP URL via non-intrusive TCP reachability.
 */
export async function isLoopbackWsUrlListening(
  wsUrl: string,
  timeoutMs: number = DEFAULT_TCP_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const normalized = parseLoopbackCdpUrl(wsUrl);
    const parsed = new URL(normalized);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
      return false;
    }
    const port = resolveUrlPort(parsed);
    const host: "127.0.0.1" | "::1" =
      parsed.hostname === "[::1]" || parsed.hostname === "::1" ? "::1" : "127.0.0.1";
    return await isLoopbackTcpPortListening(port, host, timeoutMs);
  } catch {
    return false;
  }
}

/**
 * Discover installed OS everyday Chromium-family browser user-data directories and report
 * whether each currently exposes a live `DevToolsActivePort` remote debugging endpoint.
 */
export async function discoverDefaultBrowserTargets(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  probeTimeoutMs?: number;
}): Promise<DiscoveredDefaultBrowser[]> {
  const specs = listDefaultBrowserSpecs(options);
  const timeoutMs = options?.probeTimeoutMs ?? DEFAULT_TCP_PROBE_TIMEOUT_MS;

  const inspected = await Promise.all(
    specs.map(async (spec): Promise<DiscoveredDefaultBrowser | null> => {
      let exists = false;
      try {
        exists = fs.statSync(spec.userDataDir).isDirectory();
      } catch {
        exists = false;
      }
      if (!exists) {
        return null;
      }
      const { live, activePort } = await probeDevToolsActivePort(spec.userDataDir, timeoutMs);
      return {
        ...spec,
        exists: true,
        remoteDebuggingActive: live,
        cdpPort: live && activePort ? activePort.port : null,
      };
    }),
  );

  const found = inspected.filter((entry): entry is DiscoveredDefaultBrowser => entry !== null);
  return found.sort((a, b) => Number(b.remoteDebuggingActive) - Number(a.remoteDebuggingActive));
}

/**
 * Resolve a `--default-browser` selector (`auto`, `chrome`, `brave`, `edge`, `chromium`, etc.)
 * into a concrete local everyday browser target.
 */
export async function resolveDefaultBrowserTarget(
  selector: DefaultBrowserSelector = "auto",
  options?: {
    platform?: NodeJS.Platform;
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
    probeTimeoutMs?: number;
  },
): Promise<DiscoveredDefaultBrowser> {
  const discovered = await discoverDefaultBrowserTargets(options);

  if (selector === "auto") {
    const live = discovered.find((entry) => entry.remoteDebuggingActive);
    if (live) {
      return live;
    }
    if (discovered[0]) {
      return discovered[0];
    }
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No everyday Chromium-family browser user-data directory was found on this machine. Launch Chrome, Brave, Edge, or Chromium once, or pass --user-data-dir / --cdp explicitly.",
      { reasonCode: "NO_DEFAULT_BROWSER_FOUND" },
    );
  }

  const matched = discovered.find((entry) => entry.id === selector);
  if (matched) {
    return matched;
  }

  const spec = listDefaultBrowserSpecs(options).find((entry) => entry.id === selector);
  if (!spec) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unsupported --default-browser "${selector}". Use one of: ${DEFAULT_BROWSER_SELECTOR_IDS.join(", ")}.`,
    );
  }

  throw new HansonError(
    "BROWSER_UNAVAILABLE",
    `${spec.label} user-data directory was not found at "${spec.userDataDir}". Open ${spec.label} at least once before attaching it.`,
    { reasonCode: "DEFAULT_BROWSER_DIR_NOT_FOUND", inspectUrl: spec.inspectUrl },
  );
}

/**
 * Build a clear, generalized error instructing the operator how to turn on
 * Chrome 144+ / Chromium-family UI remote debugging without restarting their browser.
 */
export function buildRemoteDebuggingRequiredError(
  profileId: string,
  userDataDir: string,
  browserKind?: BrowserKind,
): HansonError {
  const spec = matchDefaultBrowserSpec(userDataDir);
  const kind = browserKind ?? spec?.browserKind ?? inferBrowserKindFromUserDataDir(userDataDir);
  const inspectUrl = spec?.inspectUrl ?? getRemoteDebuggingInspectUrl(kind);
  const label = spec?.label ?? "your browser";
  return new HansonError(
    "BROWSER_UNAVAILABLE",
    `Remote debugging is not active for ${label}. Open ${inspectUrl} in ${label}, toggle Remote debugging on (no restart needed), and retry.`,
    {
      profileId,
      reasonCode: "REMOTE_DEBUGGING_NOT_ENABLED",
      inspectUrl,
    },
  );
}
