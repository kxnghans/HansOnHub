/**
 * Active idle RSS watchdog for DaemonServer.
 * Checks resident set size on an interval and triggers a graceful, browser-preserving
 * restart only when the daemon is idle (zero in-flight MCP/admin requests and no
 * active takeover) and RSS meets or exceeds the configured threshold (default 250 MB). Detached Chromium stays untouched.
 */

export const DEFAULT_IDLE_RSS_THRESHOLD_BYTES = 250 * 1024 * 1024;
export const DEFAULT_WATCHDOG_CHECK_INTERVAL_MS = 30_000;
const IDLE_GC_PRESSURE_RATIO = 0.7;
const IDLE_MAINTENANCE_INTERVAL_MS = 30 * 60_000;

export interface IdleRssDiagnostic {
  thresholdBytes: number;
  memoryUsage: NodeJS.MemoryUsage | null;
}

export interface IdleRssWatchdogOptions {
  thresholdBytes?: number;
  checkIntervalMs?: number;
  getRssBytes?: () => number;
  getMemoryUsage?: () => NodeJS.MemoryUsage;
  runIdleGc?: () => void;
  onIdleMaintenance?: () => void;
  isIdle: () => boolean;
  onTrigger: (rssBytes: number, diagnostic: IdleRssDiagnostic) => Promise<void> | void;
}

export class IdleRssWatchdog {
  private readonly thresholdBytes: number;
  private readonly checkIntervalMs: number;
  private readonly getRssBytes: () => number;
  private readonly getMemoryUsage: () => NodeJS.MemoryUsage;
  private readonly runIdleGc: () => void;
  private readonly onIdleMaintenance?: () => void;
  private readonly isIdle: () => boolean;
  private readonly onTrigger: (rssBytes: number, diagnostic: IdleRssDiagnostic) => Promise<void> | void;

  private timer: ReturnType<typeof setInterval> | null = null;
  private triggered = false;
  private lastMaintenanceAt = 0;

  constructor(options: IdleRssWatchdogOptions) {
    this.thresholdBytes = Math.max(
      1024 * 1024,
      options.thresholdBytes ?? DEFAULT_IDLE_RSS_THRESHOLD_BYTES
    );
    this.checkIntervalMs = Math.max(
      50,
      options.checkIntervalMs ?? DEFAULT_WATCHDOG_CHECK_INTERVAL_MS
    );
    this.getRssBytes = options.getRssBytes ?? (() =>
      typeof process.memoryUsage.rss === "function" ? process.memoryUsage.rss() : process.memoryUsage().rss
    );
    this.getMemoryUsage = options.getMemoryUsage ?? (() => process.memoryUsage());
    this.runIdleGc = options.runIdleGc ?? (() => {
      if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
        Bun.gc(false);
      }
    });
    this.onIdleMaintenance = options.onIdleMaintenance;
    this.isIdle = options.isIdle;
    this.onTrigger = options.onTrigger;
  }

  public start(): void {
    if (this.timer || this.triggered) {
      return;
    }
    this.timer = setInterval(() => {
      void this.checkOnce();
    }, this.checkIntervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async checkOnce(): Promise<boolean> {
    if (this.triggered) {
      return false;
    }
    if (!this.isIdle()) {
      return false;
    }
    // Periodically run low-cost SQLite maintenance + non-blocking GC while idle
    // to curb Bun/JSC arena growth and WAL buildup before hitting the 250 MiB ceiling.
    const now = Date.now();
    if (this.onIdleMaintenance && now - this.lastMaintenanceAt >= IDLE_MAINTENANCE_INTERVAL_MS) {
      this.lastMaintenanceAt = now;
      try {
        this.onIdleMaintenance();
      } catch {
        // Maintenance failures must never stop memory monitoring.
      }
    }

    let rssBytes = this.getRssBytes();
    if (rssBytes >= this.thresholdBytes * IDLE_GC_PRESSURE_RATIO) {
      try {
        this.runIdleGc();
      } catch {
        // Best-effort GC hint only.
      }
      rssBytes = this.getRssBytes();
    }
    if (rssBytes < this.thresholdBytes) {
      return false;
    }
    this.triggered = true;
    this.stop();
    let memoryUsage: NodeJS.MemoryUsage | null = null;
    try {
      // Collect the slower full sample only on the threshold path. An unavailable
      // sample must not stop browser-preserving recovery.
      const { rss, heapTotal, heapUsed, external, arrayBuffers } = this.getMemoryUsage();
      memoryUsage = { rss, heapTotal, heapUsed, external, arrayBuffers };
    } catch {
      // Deliberately do not put an arbitrary error message in a service log.
    }
    await this.onTrigger(rssBytes, { thresholdBytes: this.thresholdBytes, memoryUsage });
    return true;
  }
}
