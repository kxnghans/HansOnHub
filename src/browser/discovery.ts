import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { browserKinds, type BrowserKind, type DiscoveredBrowser } from "../contracts";

interface BrowserCandidate {
  executablePath: string;
  kind: BrowserKind;
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+\.\d+$/;

/**
 * Safely check whether a candidate path resolves to a regular file.
 * Never throws on missing directories, broken symlinks, or permission errors.
 */
function isExistingFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Extract a numeric Playwright Chromium revision from directory names like `chromium-1217`.
 */
function parsePlaywrightRevision(dirName: string): number {
  const match = /^chromium-(\d+)$/.exec(dirName);
  return match ? Number(match[1]) : -1;
}

/**
 * Resolve the platform-default Playwright browser cache roots without assuming
 * any single environment variable is populated.
 */
function getPlaywrightCacheDirs(env: NodeJS.ProcessEnv): string[] {
  const dirs: string[] = [];
  const explicit = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (explicit && explicit !== "0") {
    dirs.push(path.resolve(explicit));
  }

  if (process.platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    dirs.push(path.join(localAppData, "ms-playwright"));
  } else if (process.platform === "darwin") {
    dirs.push(path.join(os.homedir(), "Library", "Caches", "ms-playwright"));
  } else {
    const xdgCache = env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache");
    dirs.push(path.join(xdgCache, "ms-playwright"));
  }

  return dirs;
}

/**
 * Scan installed Playwright Chromium revisions in descending revision order so
 * the newest locally cached Chromium binary is preferred when available.
 */
function collectPlaywrightCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  const candidates: BrowserCandidate[] = [];

  // Include playwright-core's default resolved executable path first if it exists on disk.
  try {
    const defaultExecutable = chromium.executablePath();
    if (defaultExecutable) {
      candidates.push({ executablePath: defaultExecutable, kind: "playwright-chromium" });
    }
  } catch {
    // Ignore when playwright-core cannot resolve a bundled binary path.
  }

  const relativeExecutables =
    process.platform === "win32"
      ? [path.join("chrome-win64", "chrome.exe"), path.join("chrome-win", "chrome.exe")]
      : process.platform === "darwin"
        ? [
            path.join("chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"),
            path.join("chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
            path.join(
              "chrome-mac-arm64",
              "Google Chrome for Testing.app",
              "Contents",
              "MacOS",
              "Google Chrome for Testing"
            ),
            path.join(
              "chrome-mac",
              "Google Chrome for Testing.app",
              "Contents",
              "MacOS",
              "Google Chrome for Testing"
            ),
          ]
        : [path.join("chrome-linux64", "chrome"), path.join("chrome-linux", "chrome")];

  for (const cacheDir of getPlaywrightCacheDirs(env)) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cacheDir, { withFileTypes: true });
    } catch {
      continue;
    }

    const revisionDirs = entries
      .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
      .sort((a, b) => parsePlaywrightRevision(b.name) - parsePlaywrightRevision(a.name));

    for (const dir of revisionDirs) {
      for (const relExec of relativeExecutables) {
        candidates.push({
          executablePath: path.join(cacheDir, dir.name, relExec),
          kind: "playwright-chromium",
        });
      }
    }
  }

  return candidates;
}

/**
 * Collect well-known Chrome, Edge, and Chromium installation locations for the current OS.
 */
function collectSystemCandidates(env: NodeJS.ProcessEnv): BrowserCandidate[] {
  if (process.platform === "win32") {
    const programFiles = env.PROGRAMFILES ?? "C:\\Program Files";
    const programFilesX86 = env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
    const localAppData = env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");

    return [
      {
        executablePath: path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
        kind: "chrome",
      },
      {
        executablePath: path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
        kind: "chrome",
      },
      {
        executablePath: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
        kind: "chrome",
      },
      {
        executablePath: path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
        kind: "edge",
      },
      {
        executablePath: path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
        kind: "edge",
      },
      {
        executablePath: path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
        kind: "edge",
      },
      {
        executablePath: path.join(localAppData, "Chromium", "Application", "chrome.exe"),
        kind: "chromium",
      },
    ];
  }

  if (process.platform === "darwin") {
    return [
      {
        executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        kind: "chrome",
      },
      {
        executablePath: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        kind: "edge",
      },
      {
        executablePath: "/Applications/Chromium.app/Contents/MacOS/Chromium",
        kind: "chromium",
      },
    ];
  }

  return [
    { executablePath: "/usr/bin/google-chrome", kind: "chrome" },
    { executablePath: "/usr/bin/google-chrome-stable", kind: "chrome" },
    { executablePath: "/usr/bin/chromium", kind: "chromium" },
    { executablePath: "/usr/bin/chromium-browser", kind: "chromium" },
    { executablePath: "/snap/bin/chromium", kind: "chromium" },
    { executablePath: "/usr/bin/microsoft-edge", kind: "edge" },
    { executablePath: "/usr/bin/microsoft-edge-stable", kind: "edge" },
  ];
}

/**
 * Best-effort non-spawning version detection using side-by-side manifest files
 * or versioned sibling directories (avoids slow GUI process launches on Windows).
 */
function detectBrowserVersion(executablePath: string): string | null {
  try {
    const dir = path.dirname(executablePath);
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries.sort((a,b) => b.name.localeCompare(a.name, "en", {numeric:true}))) {
      if (entry.isFile() && entry.name.endsWith(".manifest")) {
        const stem = entry.name.slice(0, -".manifest".length);
        if (VERSION_PATTERN.test(stem)) {
          return stem;
        }
      }
      if (entry.isDirectory() && VERSION_PATTERN.test(entry.name)) {
        return entry.name;
      }
    }
  } catch {
    // Missing read permissions or unusual layout: fall back to null safely.
  }
  return null;
}

/**
 * Discover all locally installed Chromium-family browsers in priority order:
 * 1. Explicit `HANSONHUB_BROWSER_PATH` override
 * 2. System Chrome, Edge, and Chromium binaries (stay auto-updated on desktop hosts)
 * 3. Playwright-managed Chromium installations (fallback for headless/CI hosts)
 */
export function discoverInstalledBrowsers(
  env: NodeJS.ProcessEnv = process.env
): DiscoveredBrowser[] {
  const candidates: BrowserCandidate[] = [];

  const envOverride = env.HANSONHUB_BROWSER_PATH?.trim() || env.CHROME_PATH?.trim();
  if (envOverride) {
    candidates.push({ executablePath: path.resolve(envOverride), kind: "custom" });
  }

  // Prefer auto-updated system browsers over stale Playwright caches so sites see a current Chrome binary.
  candidates.push(...collectSystemCandidates(env));
  if (process.platform === "win32") {
    for (const base of [env.LOCALAPPDATA, env.PROGRAMFILES, env["PROGRAMFILES(X86)"]]) {
      if (!base) continue;
      candidates.push(
        { kind:"brave", executablePath:path.join(base,"BraveSoftware/Brave-Browser/Application/brave.exe") },
        { kind:"arc", executablePath:path.join(base,"Microsoft/WindowsApps/Arc.exe") },
        { kind:"opera", executablePath:path.join(base,"Programs/Opera/opera.exe") },
        { kind:"opera", executablePath:path.join(base,"Opera/launcher.exe") },
        { kind:"vivaldi", executablePath:path.join(base,"Vivaldi/Application/vivaldi.exe") }
      );
    }
  } else if (process.platform === "darwin") {
    for (const [kind, name] of [["brave","Brave Browser"],["arc","Arc"],["opera","Opera"],["vivaldi","Vivaldi"]] as const)
      candidates.push({ kind, executablePath: path.join("/Applications", name+".app/Contents/MacOS", name) });
  }
  candidates.push(...collectPlaywrightCandidates(env));

  // Fall back to binaries available on PATH for custom Linux/macOS/Windows setups.
  const pathLookups: Array<{ bin: string; kind: BrowserKind }> = [
    { bin: "google-chrome-stable", kind:"chrome" },
    { bin: "microsoft-edge-stable", kind:"edge" },
    { bin: "brave-browser", kind:"brave" },
    { bin: "arc", kind:"arc" },
    { bin: "opera", kind:"opera" },
    { bin: "vivaldi", kind:"vivaldi" },
    { bin: "google-chrome", kind: "chrome" },
    { bin: "chromium", kind: "chromium" },
    { bin: "chromium-browser", kind: "chromium" },
    { bin: "msedge", kind: "edge" },
    { bin: "chrome", kind: "chrome" },
  ];
  for (const lookup of pathLookups) {
    const resolvedBin = Bun.which(lookup.bin);
    if (resolvedBin) {
      candidates.push({ executablePath: resolvedBin, kind: lookup.kind });
    }
  }

  const seen = new Set<string>();
  const discovered: DiscoveredBrowser[] = [];

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate.executablePath);
    const dedupeKey = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(dedupeKey)) {
      continue;
    }
    if (!isExistingFile(resolved)) {
      continue;
    }

    seen.add(dedupeKey);
    discovered.push({
      executablePath: resolved,
      kind: candidate.kind,
      version: detectBrowserVersion(resolved),
    });
  }

  return discovered.sort((a,b) => browserKinds.indexOf(a.kind) - browserKinds.indexOf(b.kind)
    || (b.version ?? "").localeCompare(a.version ?? "", "en", { numeric:true }));
}

// Never silently switch between different desktop products or binaries for an existing cookie jar.
export function selectBrowser(pinned?: BrowserKind, custom?: string, available = discoverInstalledBrowsers()) {
  if (custom && isExistingFile(custom)) {
    const exactMatch = available.find(
      (item) =>
        (process.platform === "win32"
          ? item.executablePath.toLowerCase() === path.resolve(custom).toLowerCase()
          : item.executablePath === path.resolve(custom))
    );
    if (exactMatch) {
      return exactMatch;
    }
    return {
      kind: pinned ?? ("custom" as const),
      executablePath: path.resolve(custom),
      version: detectBrowserVersion(custom),
    };
  }
  if (!pinned) return custom ? undefined : available[0];
  return available.find(item => item.kind === pinned && (!custom || item.executablePath === custom))
    ?? available.find(item => item.kind === "playwright-chromium");
}

/**
 * Return the highest-priority usable Chromium-family browser on this machine,
 * or `null` when none is available.
 */
export function discoverBrowser(env: NodeJS.ProcessEnv = process.env): DiscoveredBrowser | null {
  return discoverInstalledBrowsers(env)[0] ?? null;
}
