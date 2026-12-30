import {
  checkForUpdates,
  RELEASE_VERIFY_PUBLIC_KEY_PEM,
  detectInstallSource,
  getUpgradeCommandForSource,
  type InstallSource,
  type UpdateCheckResult,
} from "../cli/update.ts";
import type { DaemonUpdateStatus } from "../contracts/index.ts";

const DEFAULT_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_INITIAL_DELAY_MS = 15_000;

export interface IdleAutoUpdaterOptions {
  currentVersion: string;
  /** Must return true only when zero requests and zero takeover sessions are active. */
  isIdle: () => boolean;
  /**
   * Deprecated/disabled per Principle #4: the daemon MUST NEVER silently auto-install packages
   * in the background. Retained for caller backwards compatibility; always ignored with a warning.
   */
  autoInstall?: boolean;
  /** Deprecated/disabled per Principle #4. Retained for caller backwards compatibility. */
  isAutoInstallEnabled?: () => boolean;
  /** When true (Guest Mode / unpaired local node), makes ZERO outbound update check calls. */
  isGuestMode?: () => boolean;
  /** Honors Hub Controls `autoUpdate` (Global -> Device): when false, skips update checks and clears notifications. */
  isUpdateChecksEnabled?: () => boolean;
  installSource?: InstallSource;
  checkIntervalMs?: number;
  initialDelayMs?: number;
  checkImpl?: () => Promise<UpdateCheckResult>;
  /** Deprecated/disabled per Principle #4; never invoked by the daemon. */
  installImpl?: (latestVersion: string) => Promise<boolean>;
  /** Deprecated/disabled per Principle #4; never invoked by the daemon. */
  onUpdateInstalled?: (latestVersion: string) => Promise<void> | void;
  warnImpl?: (message: string) => void;
}

/**
 * Strictly notify-only idle update checker for long-running daemons.
 * - Never executes `npm i -g` or any silent background package installation (Principle #4).
 * - Never performs outbound network checks in Guest Mode.
 * - Surfaces `updateAvailable`, `latestVersion`, `releaseUrl`, and actionable `updateCommand`
 *   via `/api/status`.
 */
export class IdleAutoUpdater {
  private readonly currentVersion: string;
  private readonly isIdle: () => boolean;
  private readonly isGuestMode?: () => boolean;
  private readonly isUpdateChecksEnabled?: () => boolean;
  private readonly installSource: InstallSource;
  private readonly checkIntervalMs: number;
  private readonly initialDelayMs: number;
  private readonly checkImpl: () => Promise<UpdateCheckResult>;
  private readonly warnImpl: (message: string) => void;

  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopped = false;
  private warnedAutoInstallDisabled = false;
  private status: DaemonUpdateStatus;

  constructor(options: IdleAutoUpdaterOptions) {
    this.currentVersion = options.currentVersion;
    this.isIdle = options.isIdle;
    this.isGuestMode = options.isGuestMode;
    this.isUpdateChecksEnabled = options.isUpdateChecksEnabled;
    this.installSource = options.installSource ?? detectInstallSource();
    this.checkIntervalMs = Math.max(1_000, options.checkIntervalMs ?? DEFAULT_UPDATE_INTERVAL_MS);
    this.initialDelayMs = Math.max(0, options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS);
    this.checkImpl =
      options.checkImpl ?? (() => checkForUpdates({ currentVersion: this.currentVersion }));
    this.warnImpl = options.warnImpl ?? ((msg) => console.warn(msg));

    if (options.autoInstall === true || options.isAutoInstallEnabled?.() === true) {
      this.warnAutoInstallDisabled();
    }

    this.status = {
      currentVersion: this.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      autoInstallEnabled: false,
      checkedAt: null,
      releaseUrl: null,
      installedVersion: null,
      updateCommand: null,
    };
  }

  private warnAutoInstallDisabled(): void {
    if (this.warnedAutoInstallDisabled) return;
    this.warnedAutoInstallDisabled = true;
    this.warnImpl(
      "[hansonhub] Background auto-install is disabled (notify-only mode). Run `hansonhub update` explicitly to upgrade."
    );
  }

  public getStatus(): DaemonUpdateStatus {
    if (this.isUpdateChecksEnabled?.() === false) {
      return {
        ...this.status,
        updateAvailable: false,
        autoInstallEnabled: false,
        releaseUrl: null,
        updateCommand: null,
      };
    }
    return {
      ...this.status,
      autoInstallEnabled: false,
    };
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
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Run one idle-gated, notify-only check cycle. Safe to invoke directly in unit tests. */
  public async tick(): Promise<DaemonUpdateStatus> {
    if (this.stopped || this.running || !this.isIdle()) {
      return this.getStatus();
    }
    // Enforce zero outbound network calls in Guest Mode or when Update notifications (`autoUpdate`) are Off.
    if (this.isGuestMode?.() === true || this.isUpdateChecksEnabled?.() === false) {
      return this.getStatus();
    }
    this.running = true;
    try {
      const result = await this.checkImpl();
      const command = result.updateAvailable
        ? (result.updateCommand ?? getUpgradeCommandForSource(result.installSource ?? this.installSource, result.currentVersion))
        : null;
      this.status = {
        ...this.status,
        currentVersion: result.currentVersion,
        latestVersion: result.latestVersion,
        updateAvailable: result.updateAvailable,
        autoInstallEnabled: false,
        checkedAt: new Date().toISOString(),
        releaseUrl: result.releaseUrl,
        updateCommand: command,
      };
    } catch {
      // Offline or transient registry failures are silent; next idle tick retries.
    } finally {
      this.running = false;
    }
    return this.getStatus();
  }
}

/** Portal actions report device-specific next steps. Only the stopped-daemon CLI can replace a binary. */
export function daemonUpdateGuidance(
  check: UpdateCheckResult,
  options: { publicKeyPem?: string } = {}
) {
  const { currentVersion, latestVersion } = check;
  const installSource = check.installSource ?? detectInstallSource();
  const base = { currentVersion, latestVersion, installSource, restarting: false, updateCommand: "" };
  if (check.status === "offline") {
    return { ...base, ok: false, status: "offline", message: "Could not check for updates. Try again when online." };
  }
  if (!check.updateAvailable) {
    return { ...base, ok: true, status: "up_to_date", message: "This device is up to date." };
  }
  const standalone = installSource === "standalone";
  const publicKeyPem = (options.publicKeyPem ?? RELEASE_VERIFY_PUBLIC_KEY_PEM).trim();
  if (standalone && !publicKeyPem) {
    return { ...base, ok: false, status: "verification_unavailable",
      message: "This standalone build has no release verification key. Install a trusted signed release on the device." };
  }
  const updateCommand = getUpgradeCommandForSource(installSource, currentVersion);
  return { ...base, ok: true, status: "managed_externally", updateCommand,
    message: standalone
      ? "Finish active sessions, run hansonhub stop, then run " + updateCommand + " and restart the daemon."
      : "Run on this device" + (installSource === "source" ? " from the project folder" : "") + ": " + updateCommand };
}
