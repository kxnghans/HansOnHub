import { execFileSync } from "node:child_process";
import os from "node:os";
import type { IStateStore } from "../contracts";
import { inspectOrphans } from "./daemon-ownership";

type Pressure = "normal" | "warn" | "critical";
let pressure: Pressure = "normal";
let measuredAt = 0;

function hostMemoryPressure(): Pressure {
  if (Date.now() - measuredAt < 30_000) return pressure;
  measuredAt = Date.now();
  if (process.platform === "darwin") {
    try {
      const level = Number(execFileSync("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"],
        { timeout: 300, encoding: "utf8" }));
      return pressure = level >= 4 ? "critical" : level >= 2 ? "warn" : "normal";
    } catch { return pressure; }
  }
  const available = os.freemem() / os.totalmem();
  return pressure = available < 0.02 ? "critical" : available < 0.05 ? "warn" : "normal";
}

export class RuntimeHealth {
  private orphanCount = 0;
  private scannedAt = 0;

  constructor(private home: string) {}

  sweep() {
    if (Date.now() - this.scannedAt < 600_000) return;
    this.scannedAt = Date.now();
    void inspectOrphans(this.home).then(count => { this.orphanCount = count; });
  }

  sample(store: IStateStore) {
    const counts = store.runtimeCounts?.();
    return {
      watchdogRestartsLastHour: counts?.watchdogRestartsLastHour ?? 0,
      cdpTimeoutsLast15m: counts?.cdpTimeoutsLast15m ?? 0,
      orphanDaemonPidsCount: this.orphanCount,
      hostMemoryPressure: hostMemoryPressure(),
    };
  }
}

export function runtimeWarning(stats: ReturnType<RuntimeHealth["sample"]>) {
  const issues = [];
  if (stats.orphanDaemonPidsCount) issues.push("Stale daemon detected. Run hansonhub doctor --fix");
  if (stats.watchdogRestartsLastHour >= 3) issues.push("Repeated memory restarts in the last hour");
  if (stats.cdpTimeoutsLast15m >= 3) issues.push("Repeated browser timeouts in the last 15 minutes");
  if (stats.hostMemoryPressure !== "normal") issues.push("Host memory pressure is " + stats.hostMemoryPressure);
  return issues.join(" · ") || undefined;
}

export function memoryDiagnostics() {
  const { rss, heapUsed, heapTotal, external } = process.memoryUsage();
  const mb = (bytes: number) => Math.round(bytes / 104857.6) / 10;
  return {
    memoryMb: { rss: mb(rss), heapUsed: mb(heapUsed), heapTotal: mb(heapTotal), external: mb(external) },
    memoryNote: "MiB. Runtime heap and external estimates can overlap or exceed resident memory. The watchdog uses RSS.",
  };
}
