import {
  inspectPaymentHealth,
  inspectVaultHealth,
  verifyPaymentHealth,
  verifyVaultHealth,
} from "../browser/credential-provider";
import type { DetectedPaymentSummary, DetectedVaultSummary } from "../contracts";

const INTERVAL_MS = 60_000;

/** Node-owned cache of categorical local health. Status polling never runs a new probe. */
export class VaultHealthMonitor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private pending: Promise<void> | undefined;
  private summary: DetectedVaultSummary[] = [];
  private paymentSummary: DetectedPaymentSummary[] = [];
  private checkedAt = 0;
  private generation = 0;
  private active = false;

  constructor(
    private readonly home: string,
    private readonly inspect = inspectVaultHealth,
    private readonly verify = verifyVaultHealth,
    private readonly now = Date.now,
    private readonly inspectPayments = inspectPaymentHealth,
    private readonly verifyPayments = verifyPaymentHealth,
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
    this.paymentSummary = [];
    this.checkedAt = 0;
  }

  snapshot(): DetectedVaultSummary[] {
    if (!this.active) return [];
    if (this.summary.length === 0 && this.checkedAt === 0) {
      return this.inspect(this.home).map((row) => ({
        ...row,
        verification: "unverified" as const,
      }));
    }
    const stale = this.now() - this.checkedAt >= INTERVAL_MS * 2;
    return this.summary.map((row) => ({
      ...row,
      ...(stale ? { verification: "unverified" as const } : {}),
    }));
  }

  paymentSnapshot(): DetectedPaymentSummary[] {
    if (!this.active) return [];
    const stale = this.now() - this.checkedAt >= INTERVAL_MS * 2;
    if (this.paymentSummary.length === 0) {
      return this.inspectPayments(this.home);
    }
    return this.paymentSummary.map((row) => ({
      ...row,
      ...(stale && row.id !== "stripe_link" ? { verification: "unverified" as const } : {}),
    }));
  }

  /** A probe started before a login or config save may still reflect the old session. */
  async refreshAfterChange(): Promise<void> {
    if (this.pending) await this.pending;
    await this.refresh();
  }

  refresh(): Promise<void> {
    if (!this.active) return Promise.resolve();
    if (this.pending) return this.pending;
    const generation = this.generation;
    const refresh = Promise.resolve().then(async () => {
      const local = this.inspect(this.home);
      const localPayments = this.inspectPayments(this.home);
      const vaultTask = (local.length === 0 ? Promise.resolve([]) : this.verify(this.home, local)).then((next) => {
        if (this.active && this.generation === generation) {
          if (JSON.stringify(this.summary) !== JSON.stringify(next)) {
            this.summary = next;
          }
          this.checkedAt = this.now();
        }
      });
      const paymentTask = this.verifyPayments(this.home, localPayments)
        .catch(() => localPayments)
        .then((nextPayments) => {
          if (this.active && this.generation === generation) {
            if (JSON.stringify(this.paymentSummary) !== JSON.stringify(nextPayments)) {
              this.paymentSummary = nextPayments;
            }
          }
        });
      await Promise.all([vaultTask, paymentTask]);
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
