/**
 * Gentle, human-paced interaction limiter per `(profileId, origin)`.
 * Protects operator accounts on sites like LinkedIn, X, and banking portals from
 * rapid-fire automation bursts without paywalling local MIT usage.
 */

export const DEFAULT_PACE_MIN_INTERVAL_MS = 350;

export interface InteractionPacerOptions {
  /** Minimum delay in milliseconds between writes to the same `(profileId, origin)`. 0 disables pacing. */
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Parse optional `HANSONHUB_PACE_MS` env override, falling back to `DEFAULT_PACE_MIN_INTERVAL_MS`. */
export function resolvePaceMinIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.HANSONHUB_PACE_MS ?? "").trim();
  if (raw.length === 0) {
    return DEFAULT_PACE_MIN_INTERVAL_MS;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) {
    return DEFAULT_PACE_MIN_INTERVAL_MS;
  }
  return parsed;
}

export class InteractionPacer {
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly lastWriteAtByKey = new Map<string, number>();
  private readonly keyQueues = new Map<string, Promise<void>>();
  private clearEpoch = 0;

  constructor(options: InteractionPacerOptions = {}) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? DEFAULT_PACE_MIN_INTERVAL_MS);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
  }

  /**
   * Wait just long enough so back-to-back interactions on the same `(profileId, origin)`
   * respect `minIntervalMs`, serializing concurrent callers on the same key.
   * Returns the number of milliseconds slept.
   */
  public async pace(profileId: string, origin: string): Promise<number> {
    if (this.minIntervalMs <= 0) {
      return 0;
    }

    const key = `${profileId}:${origin}`;
    const prior = this.keyQueues.get(key) ?? Promise.resolve();
    let releaseTurn!: () => void;
    const turnDone = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const nextTail = prior.then(() => turnDone);
    this.keyQueues.set(key, nextTail);

    await prior;
    const epochBefore = this.clearEpoch;
    try {
      const current = this.now();
      const previous = this.lastWriteAtByKey.get(key);
      let waitedMs = 0;

      if (previous !== undefined) {
        const elapsed = current - previous;
        if (elapsed < this.minIntervalMs) {
          waitedMs = this.minIntervalMs - elapsed;
          await this.sleep(waitedMs);
        }
      }

      if (this.clearEpoch === epochBefore) {
        this.lastWriteAtByKey.set(key, this.now());
      }
      return waitedMs;
    } finally {
      releaseTurn();
      if (this.keyQueues.get(key) === nextTail) {
        this.keyQueues.delete(key);
      }
    }
  }

  public clear(profileId?: string): void {
    this.clearEpoch += 1;
    if (!profileId) {
      this.lastWriteAtByKey.clear();
      return;
    }
    const prefix = `${profileId}:`;
    for (const key of this.lastWriteAtByKey.keys()) {
      if (key.startsWith(prefix)) {
        this.lastWriteAtByKey.delete(key);
      }
    }
  }
}
