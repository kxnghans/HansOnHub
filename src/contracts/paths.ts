import os from "node:os";
import path from "node:path";

/** Loopback-only default bind address to keep local browser control off the network. */
export const HANSON_DEFAULT_HOST = "127.0.0.1";
export const HANSON_DEFAULT_PORT = 4321;

// Path-traversal guard. New IDs are lowercased at schema ingress (SafeIdentifierSchema), while
// uppercase remains permitted here so existing legacy DB rows remain readable and deletable.
const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

/**
 * Resolve the local HansOnHub state directory.
 * Honors HANSONHUB_HOME first so E2E tests and multi-instance runs stay fully isolated.
 */
export function resolveHansonHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.HANSONHUB_HOME?.trim();
  if (override) {
    return path.resolve(override);
  }

  if (process.platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "HansOnHub");
  }

  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "HansOnHub");
  }

  const xdgData = env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share");
  return path.join(xdgData, "hansonhub");
}

/**
 * Parse and validate the loopback daemon port from environment overrides.
 * Falls back to HANSON_DEFAULT_PORT when unset; rejects out-of-range values early.
 */
export function resolveHansonPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.HANSONHUB_PORT?.trim();
  if (!raw) {
    return HANSON_DEFAULT_PORT;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid HANSONHUB_PORT value: expected integer 1-65535`);
  }
  return parsed;
}

/**
 * Guard filesystem paths constructed from profile identifiers against path traversal.
 */
export function assertSafeProfileId(profileId: string): string {
  if (!SAFE_ID_PATTERN.test(profileId)) {
    throw new Error(`Invalid profile identifier: must match ${SAFE_ID_PATTERN.source}`);
  }
  return profileId;
}

export function getDbPath(homeDir: string = resolveHansonHome()): string {
  return path.join(homeDir, "hansonhub.db");
}

export function getProfilesRootDir(homeDir: string = resolveHansonHome()): string {
  return path.join(homeDir, "profiles");
}

export function getProfileDir(profileId: string, homeDir: string = resolveHansonHome()): string {
  const safeId = assertSafeProfileId(profileId);
  return path.join(getProfilesRootDir(homeDir), safeId);
}

export function getDaemonStatePath(homeDir: string = resolveHansonHome()): string {
  return path.join(homeDir, "daemon.json");
}

export function getBrowserRuntimePath(
  profileId: string,
  homeDir: string = resolveHansonHome()
): string {
  const safeId = assertSafeProfileId(profileId);
  return path.join(getProfilesRootDir(homeDir), `${safeId}.runtime.json`);
}

export function getAdminTokenPath(homeDir: string = resolveHansonHome()): string {
  return path.join(homeDir, "admin.token");
}

/** Root directory for opt-in sandboxed local file uploads and captured downloads. */
export function getStagingRootDir(homeDir: string = resolveHansonHome()): string {
  return path.join(homeDir, "staging");
}

/** Per-profile subdirectory under HANSONHUB_HOME/staging/ for captured downloads. */
export function getProfileStagingDir(
  profileId: string,
  homeDir: string = resolveHansonHome()
): string {
  const safeId = assertSafeProfileId(profileId);
  return path.join(getStagingRootDir(homeDir), safeId);
}
