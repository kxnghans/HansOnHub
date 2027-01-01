const SIGN_IN_ATTEMPT_TTL_MS = 5 * 60 * 1000;
// Factual attempt counter retained for diagnostics; only explicit rate_limited hard-stops retries.

interface SignInAttemptEntry {
  generation: number;
  attempts: number;
  inFlight: boolean;
  lastAttemptAt: number;
  rejected?: "invalid_credentials" | "rate_limited";
  pageId?: string;
  watching?: boolean;
}

/**
 * Agent-driven sign-in attempt guard per `(profileId, origin)`.
 * Serializes fills and respects explicit provider rate limits. Counts are advisory.
 */
export class SignInCircuitBreaker {
  private readonly entries = new Map<string, SignInAttemptEntry>();
  private nextGeneration = 1;

  private key(profileId: string, origin: string): string {
    return `${profileId}::${origin}`;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [k, entry] of this.entries.entries()) {
      if (!entry.inFlight && now - entry.lastAttemptAt > SIGN_IN_ATTEMPT_TTL_MS) {
        this.entries.delete(k);
      }
    }
  }

  private getLiveEntry(profileId: string, origin: string, now = Date.now()): SignInAttemptEntry | undefined {
    const k = this.key(profileId, origin);
    const entry = this.entries.get(k);
    if (!entry) return undefined;
    if (!entry.inFlight && now - entry.lastAttemptAt > SIGN_IN_ATTEMPT_TTL_MS) {
      this.entries.delete(k);
      return undefined;
    }
    return entry;
  }

  public isTripped(profileId: string, origin: string): boolean {
    const entry = this.getLiveEntry(profileId, origin);
    if (!entry) return false;
    return entry.inFlight || entry.rejected === "rate_limited";
  }

  public getRejectionReason(profileId: string, origin: string): "invalid_credentials" | "rate_limited" | null {
    return this.getLiveEntry(profileId, origin)?.rejected ?? null;
  }

  public getAttemptCount(profileId: string, origin: string): number {
    return this.getLiveEntry(profileId, origin)?.attempts ?? 0;
  }

  /** Atomically reserve an in-flight sign-in attempt for `(profileId, origin)`. */
  public tryReserve(profileId: string, origin: string, pageId?: string): boolean {
    const now = Date.now();
    this.pruneExpired(now);
    const k = this.key(profileId, origin);
    const existing = this.entries.get(k);
    if (existing) {
      if (existing.inFlight || existing.rejected === "rate_limited") {
        return false;
      }
      this.entries.set(k, {
        generation: this.nextGeneration++,
        attempts: existing.attempts + 1,
        inFlight: true,
        lastAttemptAt: now,
        ...(pageId ? { pageId } : {}),
      });
      return true;
    }
    this.entries.set(k, {
      generation: this.nextGeneration++,
      attempts: 1,
      inFlight: true,
      lastAttemptAt: now,
      ...(pageId ? { pageId } : {}),
    });
    return true;
  }

  /** Release the in-flight concurrency lock after an attempt finishes (optionally refunding an unsubmitted attempt). */
  public releaseInFlight(profileId: string, origin: string, options?: { refundAttempt?: boolean }): void {
    const k = this.key(profileId, origin);
    const entry = this.entries.get(k);
    if (!entry) return;
    entry.inFlight = false;
    if (options?.refundAttempt) {
      entry.attempts = Math.max(0, entry.attempts - 1);
      if (entry.attempts === 0 && !entry.rejected) {
        this.entries.delete(k);
      }
    }
  }

  /** Record an explicit IdP credential or rate-limit rejection (hard-blocks further retries until reset). */
  public recordFailure(
    profileId: string,
    origin: string,
    reason: "invalid_credentials" | "rate_limited" = "invalid_credentials",
  ): void {
    const now = Date.now();
    const k = this.key(profileId, origin);
    const existing = this.entries.get(k);
    this.entries.set(k, {
      generation: this.nextGeneration++,
      attempts: Math.max(1, existing?.attempts ?? 1),
      inFlight: false,
      lastAttemptAt: now,
      rejected: reason,
    });
  }

  /**
   * Verification can appear after the initial sign-in response. Only the page and
   * reservation generation that own this attempt can retire it when idle.
   */
  public watchVerification(
    profileId: string,
    origin: string,
    pageId: string,
    onClose: (release: () => void) => void,
  ): void {
    const key = this.key(profileId, origin);
    const attempt = this.entries.get(key);
    if (!attempt || attempt.rejected || attempt.pageId !== pageId || attempt.watching) return;
    attempt.watching = true;
    const expectedGeneration = attempt.generation;
    onClose(() => {
      const current = this.entries.get(key);
      if (current === attempt && current.generation === expectedGeneration && !current.inFlight) {
        this.entries.delete(key);
      }
    });
  }

  public reset(profileId: string, origin?: string): boolean {
    if (origin) return this.entries.delete(this.key(profileId, origin));
    const before = this.entries.size;
    const prefix = `${profileId}::`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
      }
    }
    return this.entries.size < before;
  }
}
