import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { UpdateCheckResult } from "../../cli/update.ts";
import {
  getAdminTokenPath,
  getDaemonStatePath,
  type DaemonState,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type RelayConfig,
} from "../../contracts/index.ts";
import type { KeychainBackend } from "../../core/index.ts";

export type DaemonStopReason = "operator" | "watchdog" | "signal" | "update";

export interface DaemonServerOptions {
  homeDir: string;
  host?: string;
  port?: number;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  adminToken?: string;
  version?: string;
  env?: NodeJS.ProcessEnv;
  keychainBackend?: KeychainBackend;
  relayConfig?: RelayConfig | null;
  cloudSyncIntervalMs?: number;
  cloudFetchImpl?: typeof fetch;
  approvalWebhookUrl?: string | null;
  webhookFetchImpl?: typeof fetch;
  allowedHosts?: readonly string[];
  onRequestStop?: (options?: { stopBrowsers?: boolean; reason?: DaemonStopReason }) => Promise<void>;
  enableRssWatchdog?: boolean;
  rssWatchdogThresholdBytes?: number;
  rssWatchdogHardThresholdBytes?: number;
  rssWatchdogMinIdleDurationMs?: number;
  rssWatchdogHardMinIdleDurationMs?: number;
  rssWatchdogIntervalMs?: number;
  getRssBytes?: () => number;
  enableAutoUpdater?: boolean;
  autoUpdateInstall?: boolean;
  autoUpdateIntervalMs?: number;
  autoUpdateInitialDelayMs?: number;
  checkForUpdatesImpl?: () => Promise<UpdateCheckResult>;
  installUpdateImpl?: (latestVersion: string) => Promise<boolean>;
  pruneIntervalMs?: number;
}

export const PASSIVE_POLLING_GET_PATHS = new Set([
  "/api/health",
  "/api/status",
  "/api/snapshot",
  "/api/peers",
  "/api/events",
  "/api/challenges",
  "/api/approvals",
  "/api/policies",
  "/api/policies/defaults",
  "/api/policy-cascade",
  "/api/clients",
  "/api/hub-controls",
  "/api/blocked-origins",
  "/api/companion-presets",
  "/api/vaults/keys",
  "/api/vaults/plugin-proposals",
  "/api/policy-proposals",
  "/api/setting-proposals",
  "/api/profiles",
  "/api/privacy/audit",
  "/api/controls",
]);

/**
 * Load an existing admin bootstrap token or create and persist a new random token with 0600 mode.
 */
export function ensureAdminToken(homeDir: string, explicitToken?: string): string {
  const provided = explicitToken?.trim();
  if (provided) {
    return provided;
  }

  fs.mkdirSync(homeDir, { recursive: true });
  const tokenPath = getAdminTokenPath(homeDir);

  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length > 0) {
      return existing;
    }
  }

  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(tokenPath, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  return generated;
}

/**
 * Atomically write daemon runtime state so CLI commands can discover the running loopback daemon.
 */
export function writeDaemonState(homeDir: string, state: DaemonState): void {
  fs.mkdirSync(homeDir, { recursive: true });
  const statePath = getDaemonStatePath(homeDir);
  const tempPath = path.join(homeDir, `.daemon.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tempPath, statePath);
}

/**
 * Remove daemon runtime state only if it still belongs to the given daemon instance.
 */
export function removeDaemonState(homeDir: string, instanceId: string): void {
  const statePath = getDaemonStatePath(homeDir);
  if (fs.existsSync(statePath)) {
    try {
      if (JSON.parse(fs.readFileSync(statePath, "utf8")).instanceId === instanceId) {
        fs.unlinkSync(statePath);
      }
    } catch {
      // Ignore race if state file was already removed.
    }
  }
}
