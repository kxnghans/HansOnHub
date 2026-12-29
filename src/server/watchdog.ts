/**
 * Active idle RSS watchdog for DaemonServer.
 * Checks resident set size on an interval and triggers a graceful, browser-preserving
 * restart only when the daemon is idle (zero in-flight MCP/admin requests, no active
 * takeover, and quiet past the configured idle duration) and RSS meets or exceeds the
 * configured ceiling or continues growing above 250 MiB after 5m quiet.
 * Detached Chromium stays untouched.
 */

export const DEFAULT_IDLE_RSS_THRESHOLD_BYTES = 250 * 1024 * 1024;
export const DEFAULT_HARD_RSS_THRESHOLD_BYTES = 1024 * 1024 * 1024;
export const DEFAULT_MIN_IDLE_DURATION_MS = 5 * 60_000;
export const DEFAULT_HARD_MIN_IDLE_DURATION_MS = 15_000;
export const DEFAULT_WATCHDOG_CHECK_INTERVAL_MS = 30_000;
const IDLE_GC_PRESSURE_RATIO = 0.7;
const IDLE_GC_MIN_QUIET_MS = 30_000;
const IDLE_MAINTENANCE_INTERVAL_MS = 30 * 60_000;

export interface IdleRssDiagnostic {
  thresholdBytes: number;
  memoryUsage: NodeJS.MemoryUsage | null;
}

export interface IdleRssTriggerMeta {
  hardThresholdBytes: number;
  idleForMs: number;
  triggerReason: "idle_threshold" | "hard_threshold";
}

export interface IdleRssWatchdogOptions {
  thresholdBytes?: number;
  hardThresholdBytes?: number;
  minIdleDurationMs?: number;
  hardMinIdleDurationMs?: number;
  checkIntervalMs?: number;
  getRssBytes?: () => number;
  getMemoryUsage?: () => NodeJS.MemoryUsage;
  getLastActivityAt?: () => number;
  now?: () => number;
  runIdleGc?: () => void;
  onCheck?: (rssBytes: number) => void;
  recycleAfter?: number;
  onIdleMaintenance?: () => void;
  isIdle: () => boolean;
  onTrigger: (
    rssBytes: number,
    diagnostic: IdleRssDiagnostic,
    meta?: IdleRssTriggerMeta
  ) => Promise<void> | void;
}

export class IdleRssWatchdog {
  private readonly thresholdBytes: number;
  private readonly hardThresholdBytes: number;
  private readonly minIdleDurationMs: number;
  private readonly hardMinIdleDurationMs: number;
  private readonly checkIntervalMs: number;
  private readonly getRssBytes: () => number;
  private readonly getMemoryUsage: () => NodeJS.MemoryUsage;
  private readonly getLastActivityAt?: () => number;
  private readonly now: () => number;
  private readonly runIdleGc: () => void;
  private readonly onCheck?: (rssBytes: number) => void;
  private readonly recycleAfter: number;
  private readonly onIdleMaintenance?: () => void;
  private readonly isIdle: () => boolean;
  private readonly onTrigger: (
    rssBytes: number,
    diagnostic: IdleRssDiagnostic,
    meta?: IdleRssTriggerMeta
  ) => Promise<void> | void;

  private timer: ReturnType<typeof setInterval> | null = null;
  private triggered = false;
  private lastMaintenanceAt: number;
  private readonly fixedCeiling: boolean;
  private idleBaseline?: number;
  private lastGcAt = -Infinity;

  constructor(options: IdleRssWatchdogOptions) {
    // An explicitly configured ceiling is an operator limit. The default is a pressure signal.
    this.fixedCeiling = options.thresholdBytes !== undefined;
    this.thresholdBytes = Math.max(
      1024 * 1024,
      options.thresholdBytes ?? DEFAULT_IDLE_RSS_THRESHOLD_BYTES
    );
    this.hardThresholdBytes = Math.max(
      this.thresholdBytes,
      options.hardThresholdBytes ?? DEFAULT_HARD_RSS_THRESHOLD_BYTES
    );
    this.minIdleDurationMs = Math.max(
      0,
      options.minIdleDurationMs ?? DEFAULT_MIN_IDLE_DURATION_MS
    );
    this.hardMinIdleDurationMs = Math.max(
      0,
      options.hardMinIdleDurationMs ?? DEFAULT_HARD_MIN_IDLE_DURATION_MS
    );
    this.checkIntervalMs = Math.max(
      50,
      options.checkIntervalMs ?? DEFAULT_WATCHDOG_CHECK_INTERVAL_MS
    );
    this.getRssBytes = options.getRssBytes ?? (() =>
      typeof process.memoryUsage.rss === "function" ? process.memoryUsage.rss() : process.memoryUsage().rss
    );
    this.getMemoryUsage = options.getMemoryUsage ?? (() => process.memoryUsage());
    this.getLastActivityAt = options.getLastActivityAt;
    this.now = options.now ?? (() => Date.now());
    this.lastMaintenanceAt = this.now();
    this.runIdleGc = options.runIdleGc ?? (() => {
      if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
        Bun.gc(true);
      }
    });
    this.onCheck = options.onCheck;
    this.recycleAfter = options.recycleAfter ?? 0;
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
    let rssBytes = this.getRssBytes();
    this.onCheck?.(rssBytes);
    if (this.triggered || !this.isIdle()) {
      this.idleBaseline = undefined;
      return false;
    }
    const now = this.now();
    // Default to Infinity when getLastActivityAt is omitted to preserve backward compatibility.
    const idleForMs = this.getLastActivityAt
      ? Math.max(0, now - this.getLastActivityAt())
      : Number.POSITIVE_INFINITY;

    // Periodic SQLite maintenance is independent of memory recovery.
    if (this.onIdleMaintenance && now - this.lastMaintenanceAt >= IDLE_MAINTENANCE_INTERVAL_MS) {
      this.lastMaintenanceAt = now;
      try {
        this.onIdleMaintenance();
      } catch {
        // Maintenance failures must never stop memory monitoring.
      }
    }

    if (
      idleForMs >= IDLE_GC_MIN_QUIET_MS &&
      now - this.lastGcAt >= this.minIdleDurationMs &&
      rssBytes >= this.thresholdBytes * IDLE_GC_PRESSURE_RATIO
    ) {
      try {
        this.lastGcAt = now;
        this.runIdleGc();
      } catch {
        // Best-effort GC hint only.
      }
      rssBytes = this.getRssBytes();
    }

    // A warm browser connection can plateau above the soft threshold indefinitely.
    // Compare post-GC samples within one uninterrupted idle period.
    if (idleForMs < this.checkIntervalMs || rssBytes < this.thresholdBytes) this.idleBaseline = undefined;
    const growing = this.idleBaseline !== undefined && rssBytes >= this.idleBaseline + 32 * 1024 * 1024;
    if (rssBytes >= this.thresholdBytes) this.idleBaseline = Math.min(this.idleBaseline ?? rssBytes, rssBytes);
    const hitNormalThreshold = (this.fixedCeiling || growing) && now >= this.recycleAfter &&
      rssBytes >= this.thresholdBytes && idleForMs >= this.minIdleDurationMs;
    const hitHardThreshold =
      rssBytes >= this.hardThresholdBytes && idleForMs >= this.hardMinIdleDurationMs;
    if (!hitNormalThreshold && !hitHardThreshold) {
      return false;
    }
    const triggerReason =
      hitHardThreshold ? "hard_threshold" : "idle_threshold";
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
    await this.onTrigger(
      rssBytes,
      {
        thresholdBytes: this.thresholdBytes,
        memoryUsage,
      },
      {
        hardThresholdBytes: this.hardThresholdBytes,
        idleForMs,
        triggerReason,
      }
    );
    return true;
  }
}

/** A lost CDP peer must not prevent a browser-preserving daemon handoff. */
export async function boundedShutdown(work: Promise<unknown>, timeoutMs = 5_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
  } finally {
    clearTimeout(timer);
  }
}
