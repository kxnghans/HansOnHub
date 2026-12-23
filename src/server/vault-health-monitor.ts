import { inspectVaultHealth, verifyVaultHealth } from "../browser/credential-provider";
import type { DetectedVaultSummary } from "../contracts";

const INTERVAL_MS = 60_000;

/** Node-owned cache of categorical local health. Status polling never runs a new probe. */
export class VaultHealthMonitor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private pending: Promise<void> | undefined;
  private summary: DetectedVaultSummary[] = [];
  private checkedAt = 0;
  private generation = 0;
  private active = false;

  constructor(
    private readonly home: string,
    private readonly inspect = inspectVaultHealth,
    private readonly verify = verifyVaultHealth,
    private readonly now = Date.now,
  ) {}

  start(): void {
    if (this.active) return;
    this.active = true;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.active = false;
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.summary = [];
    this.checkedAt = 0;
  }

  snapshot(): DetectedVaultSummary[] {
    const stale = this.now() - this.checkedAt >= INTERVAL_MS * 2;
    return this.summary.map((row) => ({
      ...row,
      ...(stale ? { verification: "unverified" as const } : {}),
    }));
  }

  refresh(): Promise<void> {
    if (!this.active) return Promise.resolve();
    if (this.pending) return this.pending;
    const generation = this.generation;
    const refresh = Promise.resolve().then(async () => {
      const local = this.inspect(this.home);
      const next = local.length === 0 ? [] : await this.verify(this.home, local);
      if (this.active && this.generation === generation) {
        if (JSON.stringify(this.summary) !== JSON.stringify(next)) {
          this.summary = next;
        }
        this.checkedAt = this.now();
      }
    }).catch(() => {
      // A crash or stale result cannot preserve a known-good badge indefinitely.
      if (this.generation === generation) this.checkedAt = 0;
    }).finally(() => {
      if (this.pending === refresh) this.pending = undefined;
    });
    this.pending = refresh;
    return refresh;
  }
}
