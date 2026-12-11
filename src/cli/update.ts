import { CLI_VERSION } from "./args.ts";

const DEFAULT_UPDATE_TIMEOUT_MS = 4_000;
const DEFAULT_NPM_LATEST_URL = "https://registry.npmjs.org/@hansonhub/cli/latest";
const DEFAULT_GITHUB_LATEST_URL = "https://api.github.com/repos/kxnghans/HansOnHub/releases/latest";

export const UPGRADE_COMMANDS = [
  "npm i -g @hansonhub/cli@latest",
  "npx @hansonhub/cli@latest up",
] as const;

export interface UpdateCheckOptions {
  currentVersion?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  npmRegistryUrl?: string;
  githubReleasesUrl?: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: "npm" | "github" | null;
  status: "up_to_date" | "update_available" | "offline";
  releaseUrl: string | null;
  upgradeCommands: readonly string[];
  error: string | null;
}

function parseSemver(raw: string): { core: [number, number, number]; prerelease: string | null } | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const hyphenIndex = cleaned.indexOf("-");
  const coreStr = hyphenIndex >= 0 ? cleaned.slice(0, hyphenIndex) : cleaned;
  const prerelease = hyphenIndex >= 0 ? cleaned.slice(hyphenIndex + 1) || null : null;
  const parts = coreStr.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) {
    return null;
  }
  return { core: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0], prerelease };
}

/**
 * Compare two semver strings (`major.minor.patch` with optional `-prerelease`).
 * Returns 1 if `a > b`, -1 if `a < b`, 0 if equal or unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return 0;
  }
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
    if (diff > 0) {
      return 1;
    }
    if (diff < 0) {
      return -1;
    }
  }
  if (pa.prerelease === pb.prerelease) {
    return 0;
  }
  if (pa.prerelease === null) {
    return 1;
  }
  if (pb.prerelease === null) {
    return -1;
  }
  return pa.prerelease.localeCompare(pb.prerelease, undefined, { numeric: true }) > 0 ? 1 : -1;
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": `hansonhub-cli/${CLI_VERSION}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, status: response.status, data: null };
    }
    const data: unknown = await response.json();
    return { ok: true, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check for the latest HansOnHub release via npm registry (with GitHub Releases fallback).
 * Enforces a bounded 4s timeout and degrades gracefully when offline.
 */
export async function checkForUpdates(
  options: UpdateCheckOptions = {}
): Promise<UpdateCheckResult> {
  const currentVersion = options.currentVersion ?? CLI_VERSION;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.min(Math.max(100, options.timeoutMs ?? DEFAULT_UPDATE_TIMEOUT_MS), 4_000);
  const npmUrl = options.npmRegistryUrl ?? DEFAULT_NPM_LATEST_URL;
  const githubUrl = options.githubReleasesUrl ?? DEFAULT_GITHUB_LATEST_URL;

  const errors: string[] = [];

  // 1. Probe npm registry latest dist-tag.
  try {
    const npmRes = await fetchJsonWithTimeout(npmUrl, fetchImpl, timeoutMs);
    if (npmRes.ok && typeof npmRes.data === "object" && npmRes.data !== null) {
      const versionRaw = (npmRes.data as { version?: unknown }).version;
      if (typeof versionRaw === "string" && parseSemver(versionRaw) !== null) {
        const latestVersion = versionRaw.trim().replace(/^v/i, "");
        const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
        return {
          currentVersion,
          latestVersion,
          updateAvailable,
          source: "npm",
          status: updateAvailable ? "update_available" : "up_to_date",
          releaseUrl: `https://www.npmjs.com/package/@hansonhub/cli/v/${latestVersion}`,
          upgradeCommands: UPGRADE_COMMANDS,
          error: null,
        };
      }
    } else if (!npmRes.ok) {
      errors.push(`npm HTTP ${npmRes.status}`);
    }
  } catch (err) {
    const reason = err instanceof Error && err.name === "AbortError" ? "npm timeout" : "npm unreachable";
    errors.push(reason);
  }

  // 2. Fallback to GitHub Releases latest tag.
  try {
    const ghRes = await fetchJsonWithTimeout(githubUrl, fetchImpl, timeoutMs);
    if (ghRes.ok && typeof ghRes.data === "object" && ghRes.data !== null) {
      const tagRaw = (ghRes.data as { tag_name?: unknown }).tag_name;
      const htmlUrl = (ghRes.data as { html_url?: unknown }).html_url;
      if (typeof tagRaw === "string" && parseSemver(tagRaw) !== null) {
        const latestVersion = tagRaw.trim().replace(/^v/i, "");
        const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
        return {
          currentVersion,
          latestVersion,
          updateAvailable,
          source: "github",
          status: updateAvailable ? "update_available" : "up_to_date",
          releaseUrl: typeof htmlUrl === "string" ? htmlUrl : null,
          upgradeCommands: UPGRADE_COMMANDS,
          error: null,
        };
      }
    } else if (!ghRes.ok) {
      errors.push(`GitHub HTTP ${ghRes.status}`);
    }
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError" ? "GitHub timeout" : "GitHub unreachable";
    errors.push(reason);
  }

  return {
    currentVersion,
    latestVersion: null,
    updateAvailable: false,
    source: null,
    status: "offline",
    releaseUrl: null,
    upgradeCommands: UPGRADE_COMMANDS,
    error: errors.length > 0 ? errors.join("; ") : "Unable to reach release endpoints",
  };
}

/** Format update check results cleanly for terminal or `--json` output. */
export function formatUpdateResult(result: UpdateCheckResult, json = false): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }

  if (result.status === "offline") {
    return [
      `HansOnHub v${result.currentVersion} (offline check skipped: ${result.error ?? "unreachable"})`,
      "Upgrade commands when online:",
      `  ${result.upgradeCommands[0]}`,
      `  ${result.upgradeCommands[1]}`,
    ].join("\n");
  }

  if (result.status === "update_available") {
    const lines = [
      `Update available: v${result.currentVersion} -> v${result.latestVersion} (via ${result.source})`,
      "Upgrade with:",
      `  ${result.upgradeCommands[0]}`,
      `  ${result.upgradeCommands[1]}`,
    ];
    if (result.releaseUrl) {
      lines.push(`Release: ${result.releaseUrl}`);
    }
    return lines.join("\n");
  }

  return [
    `HansOnHub v${result.currentVersion} is up to date (latest v${result.latestVersion} via ${result.source}).`,
    `Install/run latest anytime: ${result.upgradeCommands[0]} or ${result.upgradeCommands[1]}`,
  ].join("\n");
}
