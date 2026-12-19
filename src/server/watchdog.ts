/**
 * Active idle RSS watchdog for DaemonServer.
 * Checks resident set size on an interval and triggers a graceful, browser-preserving
 * restart only when the daemon is idle (zero in-flight MCP/admin requests and no
 * active takeover) and RSS meets or exceeds the configured threshold (default 250 MB). Detached Chromium stays untouched.
 */

export const DEFAULT_IDLE_RSS_THRESHOLD_BYTES = 250 * 1024 * 1024;
export const DEFAULT_WATCHDOG_CHECK_INTERVAL_MS = 30_000;

export interface IdleRssDiagnostic {
  thresholdBytes: number;
  memoryUsage: NodeJS.MemoryUsage | null;
}

export interface IdleRssWatchdogOptions {
  thresholdBytes?: number;
  checkIntervalMs?: number;
  getRssBytes?: () => number;
  getMemoryUsage?: () => NodeJS.MemoryUsage;
  isIdle: () => boolean;
  onTrigger: (rssBytes: number, diagnostic: IdleRssDiagnostic) => Promise<void> | void;
}

export class IdleRssWatchdog {
  private readonly thresholdBytes: number;
  private readonly checkIntervalMs: number;
  private readonly getRssBytes: () => number;
  private readonly getMemoryUsage: () => NodeJS.MemoryUsage;
  private readonly isIdle: () => boolean;
  private readonly onTrigger: (rssBytes: number, diagnostic: IdleRssDiagnostic) => Promise<void> | void;

  private timer: ReturnType<typeof setInterval> | null = null;
  private triggered = false;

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
    const rssBytes = this.getRssBytes();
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
