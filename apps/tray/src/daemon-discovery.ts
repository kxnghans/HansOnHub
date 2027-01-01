import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DaemonDiscoveryInfo,
  DaemonRelayStatus,
  DaemonVaultSummary,
  RelayConnectionState,
  TrayProfileSummary,
  VaultHealthState,
} from "./types.ts";

export const ADMIN_TOKEN_HEADER = "x-hansonhub-admin-token";
const LOOPBACK_IP = "127.0.0.1";
const DEFAULT_SSE_RECONNECT_BASE_MS = 500;
const DEFAULT_SSE_RECONNECT_MAX_MS = 15_000;
const MAX_BACKOFF_EXPONENT = 10;

export type DaemonClientErrorCode =
  | "DAEMON_NOT_FOUND"
  | "NON_LOOPBACK_HOST"
  | "INVALID_STATE"
  | "MISSING_TOKEN"
  | "INVALID_PROFILE_ID"
  | "REQUEST_FAILED"
  | "UNAVAILABLE";

export class DaemonClientError extends Error {
  public readonly code: DaemonClientErrorCode;
  public readonly status?: number;

  public constructor(code: DaemonClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = "DaemonClientError";
    this.code = code;
    this.status = status;
  }
}

export function resolveDefaultHansonHome(env: NodeJS.ProcessEnv = process.env): string {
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

/** Remove any accidental occurrences of the admin token from error strings or logs. */
export function redactSecret(message: string, secret?: string): string {
  return secret && secret.length > 0 ? message.split(secret).join("[REDACTED]") : message;
}

/** Fail closed unless the URL is strictly http://127.0.0.1:<port> with no credentials, path, query, or hash. */
export function assertLoopbackBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new DaemonClientError("NON_LOOPBACK_HOST", "Invalid daemon URL format");
  }
  if (parsed.protocol !== "http:") {
    throw new DaemonClientError("NON_LOOPBACK_HOST", "Daemon URL must use http:// on loopback 127.0.0.1");
  }
  if (parsed.username || parsed.password) {
    throw new DaemonClientError("NON_LOOPBACK_HOST", "Daemon URL must not include embedded credentials");
  }
  if (parsed.hostname !== LOOPBACK_IP) {
    throw new DaemonClientError(
      "NON_LOOPBACK_HOST",
      `Refusing non-loopback daemon host "${parsed.hostname}"; only ${LOOPBACK_IP} is permitted`,
    );
  }
  const port = Number(parsed.port);
  if (!parsed.port || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DaemonClientError("INVALID_STATE", "Daemon URL must specify a valid port (1-65535)");
  }
  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new DaemonClientError("INVALID_STATE", "Daemon URL must be a bare loopback origin");
  }
  return `http://${LOOPBACK_IP}:${port}`;
}

export function computeBackoffDelayMs(
  attempt: number,
  baseMs: number = DEFAULT_SSE_RECONNECT_BASE_MS,
  maxMs: number = DEFAULT_SSE_RECONNECT_MAX_MS,
): number {
  const safeAttempt = Math.max(0, Math.min(Math.floor(attempt), MAX_BACKOFF_EXPONENT));
  return Math.min(baseMs * Math.pow(2, safeAttempt), maxMs);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asString(value: unknown, fallback: string = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNumber(value: unknown, fallback: number = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

const VALID_RELAY_STATES = new Set<RelayConnectionState>(["disconnected", "connecting", "connected", "error"]);
const VALID_VAULT_STATES = new Set<VaultHealthState>(["not_installed", "needs_setup", "locked", "ready"]);
const VALID_VERIFICATIONS = new Set(["verified", "locked", "disconnected", "unverified"]);

export function parseRelayStatus(raw: unknown): DaemonRelayStatus | null {
  const obj = asRecord(raw);
  if (!obj) {
    return null;
  }
  const stateRaw = asString(obj.state, "disconnected");
  const state: RelayConnectionState = VALID_RELAY_STATES.has(stateRaw as RelayConnectionState)
    ? (stateRaw as RelayConnectionState)
    : "disconnected";
  return {
    enabled: obj.enabled === true,
    state,
    relayOrigin: typeof obj.relayOrigin === "string" ? obj.relayOrigin : null,
    nodeId: typeof obj.nodeId === "string" ? obj.nodeId : null,
    remoteMcpUrl: typeof obj.remoteMcpUrl === "string" ? obj.remoteMcpUrl : null,
    lastConnectedAt: typeof obj.lastConnectedAt === "string" ? obj.lastConnectedAt : null,
    lastError: typeof obj.lastError === "string" ? obj.lastError : null,
  };
}

export function parseVaultSummaries(raw: unknown): DaemonVaultSummary[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: DaemonVaultSummary[] = [];
  for (const item of raw) {
    const obj = asRecord(item);
    if (!obj || typeof obj.id !== "string" || typeof obj.label !== "string") {
      continue;
    }
    const stateRaw = typeof obj.state === "string" ? obj.state : undefined;
    const verificationRaw = typeof obj.verification === "string" ? obj.verification : undefined;
    result.push({
      id: obj.id,
      label: obj.label,
      installed: obj.installed === true,
      ...(stateRaw && VALID_VAULT_STATES.has(stateRaw as VaultHealthState)
        ? { state: stateRaw as VaultHealthState }
        : {}),
      ...(typeof obj.configured === "boolean" ? { configured: obj.configured } : {}),
      ...(typeof obj.mappedCount === "number" ? { mappedCount: obj.mappedCount } : {}),
      ...(verificationRaw && VALID_VERIFICATIONS.has(verificationRaw)
        ? { verification: verificationRaw as DaemonVaultSummary["verification"] }
        : {}),
    });
  }
  return result;
}

export function parseProfiles(raw: unknown): TrayProfileSummary[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: TrayProfileSummary[] = [];
  for (const item of raw) {
    const obj = asRecord(item);
    if (!obj || typeof obj.id !== "string" || typeof obj.name !== "string") {
      continue;
    }
    result.push({
      id: obj.id,
      name: obj.name,
      browserRunning: obj.browserRunning === true,
      attached: obj.attached === true,
      unmanaged: obj.unmanaged === true,
      isProtected: obj.isProtected === true,
      ...(typeof obj.tabCount === "number" ? { tabCount: obj.tabCount } : {}),
      ...(typeof obj.browserKind === "string" ? { browserKind: obj.browserKind } : {}),
      ...(typeof obj.runtimeState === "string" ? { runtimeState: obj.runtimeState } : {}),
    });
  }
  return result;
}

export function discoverDaemon(homeDir: string = resolveDefaultHansonHome()): DaemonDiscoveryInfo {
  const statePath = path.join(homeDir, "daemon.json");
  const tokenPath = path.join(homeDir, "admin.token");

  if (!fs.existsSync(statePath)) {
    throw new DaemonClientError("DAEMON_NOT_FOUND", "No daemon.json found; HansOnHub daemon appears stopped");
  }

  let rawState: unknown;
  try {
    rawState = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    throw new DaemonClientError("INVALID_STATE", "Unable to parse daemon.json");
  }

  const state = asRecord(rawState);
  if (!state) {
    throw new DaemonClientError("INVALID_STATE", "daemon.json must contain a JSON object");
  }

  const host = asString(state.host);
  const port = state.port;
  if (host !== LOOPBACK_IP) {
    throw new DaemonClientError(
      "NON_LOOPBACK_HOST",
      `Refusing non-loopback daemon host "${host}"; only ${LOOPBACK_IP} is permitted`,
    );
  }
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DaemonClientError("INVALID_STATE", "daemon.json contains an invalid port");
  }
  const baseUrl = assertLoopbackBaseUrl(`http://${host}:${port}`);

  if (!fs.existsSync(tokenPath)) {
    throw new DaemonClientError("MISSING_TOKEN", "admin.token not found in HansOnHub home directory");
  }
  let adminToken: string;
  try {
    adminToken = fs.readFileSync(tokenPath, "utf8").trim();
  } catch {
    throw new DaemonClientError("MISSING_TOKEN", "Unable to read admin.token");
  }
  if (!adminToken) {
    throw new DaemonClientError("MISSING_TOKEN", "admin.token is empty");
  }

  return {
    homeDir,
    baseUrl,
    port,
    pid: asNumber(state.pid),
    version: asString(state.version, "unknown"),
    ...(typeof state.instanceId === "string" && state.instanceId ? { instanceId: state.instanceId } : {}),
    adminToken,
  };
}
