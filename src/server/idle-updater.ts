import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { checkForUpdates, type UpdateCheckResult } from "../cli/update.ts";
import type { DaemonUpdateStatus } from "../contracts/index.ts";

const DEFAULT_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_INITIAL_DELAY_MS = 15_000;
const INSTALL_TIMEOUT_MS = 90_000;

export interface IdleAutoUpdaterOptions {
  currentVersion: string;
  /** Must return true only when zero requests and zero takeover sessions are active. */
  isIdle: () => boolean;
  /** When true, runs `npm i -g @hansonhub/cli@latest` while idle upon finding a newer version. */
  autoInstall?: boolean;
  /** Optional live predicate synced from Control Portal `autoUpdate` (Global -> Device). */
  isAutoInstallEnabled?: () => boolean;
  checkIntervalMs?: number;
  initialDelayMs?: number;
  checkImpl?: () => Promise<UpdateCheckResult>;
  installImpl?: (latestVersion: string) => Promise<boolean>;
  onUpdateInstalled?: (latestVersion: string) => Promise<void> | void;
}

async function defaultInstallLatest(): Promise<boolean> {
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  try {
    await promisify(execFile)(npmBin, ["i", "-g", "@hansonhub/cli@latest"], {
      timeout: INSTALL_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
      shell: false,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Idle-only update checker (and optional opt-in auto-installer) for long-running daemons.
 * Never interrupts active MCP calls or phone takeover sessions; surfaces an update badge via `/api/status`.
 */
export class IdleAutoUpdater {
  private readonly currentVersion: string;
  private readonly isIdle: () => boolean;
  private readonly autoInstall: boolean;
  private readonly isAutoInstallEnabled?: () => boolean;
  private readonly checkIntervalMs: number;
  private readonly initialDelayMs: number;
  private readonly checkImpl: () => Promise<UpdateCheckResult>;
  private readonly installImpl: (latestVersion: string) => Promise<boolean>;
  private readonly onUpdateInstalled?: (latestVersion: string) => Promise<void> | void;

  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private retryRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopped = false;
  private pendingRestartVersion: string | null = null;
  private status: DaemonUpdateStatus;

  constructor(options: IdleAutoUpdaterOptions) {
    this.currentVersion = options.currentVersion;
    this.isIdle = options.isIdle;
    this.autoInstall = options.autoInstall === true;
    this.isAutoInstallEnabled = options.isAutoInstallEnabled;
    this.checkIntervalMs = Math.max(1_000, options.checkIntervalMs ?? DEFAULT_UPDATE_INTERVAL_MS);
    this.initialDelayMs = Math.max(0, options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS);
    this.checkImpl = options.checkImpl ?? (() => checkForUpdates({ currentVersion: this.currentVersion }));
    this.installImpl = options.installImpl ?? defaultInstallLatest;
    this.onUpdateInstalled = options.onUpdateInstalled;
    this.status = {
      currentVersion: this.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      autoInstallEnabled: this.resolveAutoInstall(),
      checkedAt: null,
      releaseUrl: null,
      installedVersion: null,
    };
  }

  private resolveAutoInstall(): boolean {
    if (this.isAutoInstallEnabled) {
      return this.autoInstall || this.isAutoInstallEnabled();
    }
    return this.autoInstall;
  }

  public getStatus(): DaemonUpdateStatus {
    return { ...this.status, autoInstallEnabled: this.resolveAutoInstall() };
  }

  public start(): void {
    this.stopped = false;
    if (this.timer !== null || this.initialTimer !== null) return;
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      void this.tick();
    }, this.initialDelayMs);
    this.initialTimer.unref?.();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.checkIntervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    this.stopped = true;
    if (this.initialTimer !== null) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.retryRestartTimer !== null) {
      clearTimeout(this.retryRestartTimer);
      this.retryRestartTimer = null;
    }
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private scheduleRestartRetry(): void {
    if (this.stopped || !this.pendingRestartVersion || this.retryRestartTimer !== null) return;
    this.retryRestartTimer = setTimeout(() => {
      this.retryRestartTimer = null;
      void this.tick();
    }, 5_000);
    this.retryRestartTimer.unref?.();
  }

  /** Run one idle-gated check cycle. Safe to invoke directly in unit tests. */
  public async tick(): Promise<DaemonUpdateStatus> {
    if (this.stopped || this.running || !this.isIdle()) {
      this.scheduleRestartRetry();
      return this.getStatus();
    }
    this.running = true;
    try {
      // Complete a previously deferred idle restart as soon as in-flight work finishes.
      if (this.pendingRestartVersion) {
        const pending = this.pendingRestartVersion;
        await this.onUpdateInstalled?.(pending);
        this.pendingRestartVersion = null;
        return this.getStatus();
      }

      const result = await this.checkImpl();
      this.status = {
        ...this.status,
        currentVersion: result.currentVersion,
        latestVersion: result.latestVersion,
        updateAvailable: result.updateAvailable,
        checkedAt: new Date().toISOString(),
        releaseUrl: result.releaseUrl,
      };

      // Re-check idle right before installing so an arriving task or takeover is never interrupted.
      if (
        !this.stopped && this.resolveAutoInstall() &&
        result.updateAvailable &&
        result.latestVersion &&
        this.status.installedVersion !== result.latestVersion &&
        this.isIdle()
      ) {
        const installed = await this.installImpl(result.latestVersion);
        if (installed) {
          this.status = { ...this.status, installedVersion: result.latestVersion };
          this.pendingRestartVersion = result.latestVersion;
          if (!this.stopped && this.isIdle()) {
            await this.onUpdateInstalled?.(result.latestVersion);
            this.pendingRestartVersion = null;
          }
        }
      }
    } catch {
      // Offline or transient registry failures are silent; next idle tick retries.
    } finally {
      this.running = false;
      this.scheduleRestartRetry();
    }
    return this.getStatus();
  }
}
