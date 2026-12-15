/**
 * Active idle RSS watchdog for DaemonServer.
 * Checks resident set size on an interval and triggers a graceful, browser-preserving
 * restart only when the daemon is idle (zero in-flight MCP/admin requests) and RSS
 * exceeds the configured threshold (default 250 MB). Detached Chromium stays untouched.
 */

export const DEFAULT_IDLE_RSS_THRESHOLD_BYTES = 250 * 1024 * 1024;
export const DEFAULT_WATCHDOG_CHECK_INTERVAL_MS = 30_000;

export interface IdleRssWatchdogOptions {
  thresholdBytes?: number;
  checkIntervalMs?: number;
  getRssBytes?: () => number;
  isIdle: () => boolean;
  onTrigger: (rssBytes: number) => Promise<void> | void;
}

export class IdleRssWatchdog {
  private readonly thresholdBytes: number;
  private readonly checkIntervalMs: number;
  private readonly getRssBytes: () => number;
  private readonly isIdle: () => boolean;
  private readonly onTrigger: (rssBytes: number) => Promise<void> | void;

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
    this.getRssBytes = options.getRssBytes ?? (() => process.memoryUsage().rss);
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
    await this.onTrigger(rssBytes);
    return true;
  }
}
