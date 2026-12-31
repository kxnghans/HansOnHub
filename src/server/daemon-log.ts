import fs from "node:fs";
import path from "node:path";

/** Maximum `daemon.log` file size (5 MiB) before rotating to `daemon.log.1`. */
export const MAX_DAEMON_LOG_BYTES = 5 * 1024 * 1024;
export const DAEMON_LOG_STDIO_ENV = "HANSONHUB_STDIO_IS_DAEMON_LOG";
const SAFE_LOG_TOKEN_RE = /^[A-Za-z0-9._:-]+$/;

export interface DaemonOperationalEvent {
  level: "info" | "warn" | "error";
  event:
    | "mcp.tool.error"
    | "mcp.tool.deny"
    | "mcp.tool.slow"
    | "daemon.recovered"
    | "relay.disconnected"
    | "relay.connected"
    | "relay.error";
  action?: string;
  decision?: string;
  reasonCode?: string;
  profileId?: string | null;
  durationMs?: number;
  attempt?: number;
  code?: number;
}

export function getDaemonLogPath(homeDir: string): string {
  return path.join(homeDir, "logs", "daemon.log");
}

function isFdPointingToLog(fd: number, fileStat: fs.Stats): boolean {
  if (!fileStat.isFile() || fileStat.ino === 0) {
    return false;
  }
  try {
    const fdStat = fs.fstatSync(fd);
    return (
      fdStat.isFile() &&
      fdStat.ino !== 0 &&
      fdStat.dev === fileStat.dev &&
      fdStat.ino === fileStat.ino
    );
  } catch {
    return false;
  }
}

/**
 * Detect whether process stdout (fd 1) is already redirected to `<homeDir>/logs/daemon.log`,
 * preventing duplicate startup banners when the background daemon redirects stdio to `daemon.log`.
 */
export function isStdoutDaemonLog(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env[DAEMON_LOG_STDIO_ENV] === "1") {
    return true;
  }
  try {
    const logPath = getDaemonLogPath(homeDir);
    const fileStat = fs.lstatSync(logPath);
    if (fileStat.isSymbolicLink()) return false;
    return isFdPointingToLog(1, fileStat);
  } catch {
    return false;
  }
}

function isStdioDaemonLog(
  homeDir: string,
  fileStat: fs.Stats,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env[DAEMON_LOG_STDIO_ENV] === "1") {
    return true;
  }
  return isFdPointingToLog(1, fileStat) || isFdPointingToLog(2, fileStat);
}

function copyTruncateRotate(logPath: string, backupPath: string): void {
  try {
    fs.rmSync(backupPath, { force: true });
  } catch {
    // Ignore cleanup errors on locked backup file.
  }
  fs.copyFileSync(logPath, backupPath);
  try {
    fs.chmodSync(backupPath, 0o600);
  } catch {
    // Best-effort permission tightening on platforms that support chmod.
  }
  fs.truncateSync(logPath, 0);
}

/**
 * Rotate `daemon.log` -> `daemon.log.1` when size reaches `maxBytes`.
 * - When process stdout/stderr is currently redirected to `daemon.log` (or when `renameSync`
 *   fails with a file-lock error such as `EBUSY` on Windows), uses in-place copy-then-truncate
 *   so inherited `O_APPEND` descriptors keep writing to `daemon.log` from offset 0 instead of
 *   leaking into `daemon.log.1` or an unlinked inode.
 * - Otherwise rotates atomically via `renameSync`.
 * Best-effort and non-fatal so logging maintenance never disrupts daemon operation.
 */
export function rotateDaemonLogIfNeeded(
  homeDir: string,
  maxBytes: number = MAX_DAEMON_LOG_BYTES,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    return false;
  }
  try {
    const logPath = getDaemonLogPath(homeDir);
    const stat = fs.lstatSync(logPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < maxBytes) {
      return false;
    }
    const backupPath = `${logPath}.1`;
    if (isStdioDaemonLog(homeDir, stat, env)) {
      copyTruncateRotate(logPath, backupPath);
      return true;
    }
    try {
      fs.rmSync(backupPath, { force: true });
    } catch {
      // Ignore cleanup errors on locked backup file.
    }
    try {
      fs.renameSync(logPath, backupPath);
      try {
        fs.chmodSync(backupPath, 0o600);
      } catch {
        // Best-effort permission tightening.
      }
      return true;
    } catch {
      // Fall back to copy-truncate if another handle keeps `daemon.log` open (e.g. Windows EBUSY).
      copyTruncateRotate(logPath, backupPath);
      return true;
    }
  } catch {
    return false;
  }
}

/** Append timestamped plain lines to `<homeDir>/logs/daemon.log` with bounded rotation. */
export function appendDaemonLogLines(homeDir: string, lines: readonly string[]): void {
  if (lines.length === 0) return;
  try {
    const logDir = path.join(homeDir, "logs");
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    rotateDaemonLogIfNeeded(homeDir);
    const logPath = getDaemonLogPath(homeDir);
    const ts = new Date().toISOString();
    const payload = lines.map((line) => `[${ts}] ${line}`).join("\n") + "\n";
    fs.appendFileSync(logPath, payload, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Non-fatal: daemon logging must never block startup or operation.
  }
}

function sanitizeShortToken(value: string | null | undefined, maxLen = 64): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen || !SAFE_LOG_TOKEN_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Write one compact, strictly allowlisted, secret-free JSON line to `daemon.log`.
 * Never includes URLs, origins, query strings, page text, headers, tokens, or error messages.
 */
export function logDaemonEvent(homeDir: string | undefined, event: DaemonOperationalEvent): void {
  if (!homeDir) return;
  try {
    const logDir = path.join(homeDir, "logs");
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    rotateDaemonLogIfNeeded(homeDir);
    const payload: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: event.level,
      event: event.event,
    };
    const action = sanitizeShortToken(event.action, 64);
    const decision = sanitizeShortToken(event.decision, 32);
    const reasonCode = sanitizeShortToken(event.reasonCode, 64);
    const profileId = sanitizeShortToken(event.profileId, 64);
    if (action) payload.action = action;
    if (decision) payload.decision = decision;
    if (reasonCode) payload.reasonCode = reasonCode;
    if (profileId) payload.profileId = profileId;
    if (typeof event.durationMs === "number" && Number.isFinite(event.durationMs) && event.durationMs >= 0) {
      payload.durationMs = Math.round(event.durationMs);
    }
    if (typeof event.attempt === "number" && Number.isFinite(event.attempt) && event.attempt >= 0) {
      payload.attempt = Math.floor(event.attempt);
    }
    if (typeof event.code === "number" && Number.isFinite(event.code)) {
      payload.code = Math.floor(event.code);
    }
    fs.appendFileSync(getDaemonLogPath(homeDir), JSON.stringify(payload) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
  } catch {
    // Non-fatal: operational logging must never interfere with request handling.
  }
}

export interface StructuredDiagnosticEvent {
  timestamp: string;
  profileId?: string | null;
  reasonSubcode?: string;
  dispatchOutcome?: string;
  elapsedMs?: number;
  opId?: string | null;
  origin?: string | null;
  action?: string;
  controlActive?: boolean;
}

const MAX_STRUCTURED_DIAGNOSTICS = 50;
const structuredDiagnosticsRing: { clientId?: string; event: StructuredDiagnosticEvent }[] = [];

export function recordStructuredDiagnostic(entry: Omit<StructuredDiagnosticEvent, "timestamp"> & { clientId?: string }): void {
  const safe: StructuredDiagnosticEvent = {
    timestamp: new Date().toISOString(),
    ...(entry.profileId !== undefined ? { profileId: sanitizeShortToken(entry.profileId, 64) ?? null } : {}),
    ...(entry.reasonSubcode ? { reasonSubcode: sanitizeShortToken(entry.reasonSubcode, 64) } : {}),
    ...(entry.dispatchOutcome ? { dispatchOutcome: sanitizeShortToken(entry.dispatchOutcome, 64) } : {}),
    ...(typeof entry.elapsedMs === "number" && Number.isFinite(entry.elapsedMs) && entry.elapsedMs >= 0
      ? { elapsedMs: Math.round(entry.elapsedMs) }
      : {}),
    ...(entry.opId !== undefined ? { opId: sanitizeShortToken(entry.opId, 128) ?? null } : {}),
    ...(entry.origin !== undefined && typeof entry.origin === "string" && /^https?:\/\/[^\s/?#]+$/i.test(entry.origin)
      ? { origin: entry.origin }
      : {}),
    ...(entry.action ? { action: sanitizeShortToken(entry.action, 64) } : {}),
    ...(typeof entry.controlActive === "boolean" ? { controlActive: entry.controlActive } : {}),
  };
  structuredDiagnosticsRing.push({ clientId: entry.clientId, event: safe });
  if (structuredDiagnosticsRing.length > MAX_STRUCTURED_DIAGNOSTICS) {
    structuredDiagnosticsRing.splice(0, structuredDiagnosticsRing.length - MAX_STRUCTURED_DIAGNOSTICS);
  }
}

export function getRecentStructuredDiagnostics(limit = 20, clientId?: string): StructuredDiagnosticEvent[] {
  const bounded = Math.max(1, Math.min(MAX_STRUCTURED_DIAGNOSTICS, Math.floor(limit)));
  return structuredDiagnosticsRing.filter(row => !clientId || row.clientId === clientId).slice(-bounded).map(row => row.event);
}
