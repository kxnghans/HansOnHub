import type { BrowserContext } from "playwright-core";

export const DEFAULT_KEEPALIVE_INTERVAL_MS = 15 * 60 * 1000;
const KEEPALIVE_FETCH_TIMEOUT_MS = 8_000;

export interface KeepAliveRefreshResult {
  profileId: string;
  refreshedOrigins: string[];
  failedOrigins: string[];
}

export interface SessionKeepAliveOptions {
  intervalMs?: number;
  isProfileIdle: (profileId: string) => boolean;
  getAttachedContext: (profileId: string) => BrowserContext | null;
  onRefreshComplete?: (result: KeepAliveRefreshResult) => void;
}

/**
 * Quiet idle session keep-alive helper for `signed_in` origins.
 * Periodically refreshes rolling session cookies only when a profile is completely idle
 * (no active agent operations, not paused for recovery/takeover) so signed-in sessions
 * stay warm without interrupting active tasks or stealing focus.
 */
export class SessionKeepAlive {
  private readonly intervalMs: number;
  private readonly isProfileIdle: (profileId: string) => boolean;
  private readonly getAttachedContext: (profileId: string) => BrowserContext | null;
  private readonly onRefreshComplete?: (result: KeepAliveRefreshResult) => void;
  private readonly signedInOrigins = new Map<string, Set<string>>();
  private readonly inFlightProfiles = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(options: SessionKeepAliveOptions) {
    this.intervalMs = Math.max(5_000, options.intervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS);
    this.isProfileIdle = options.isProfileIdle;
    this.getAttachedContext = options.getAttachedContext;
    this.onRefreshComplete = options.onRefreshComplete;
  }

  /** Record an origin as actively signed in for `profileId`. */
  public markSignedIn(profileId: string, origin: string): void {
    if (!origin.startsWith("https://") && !origin.startsWith("http://")) {
      return;
    }
    let origins = this.signedInOrigins.get(profileId);
    if (!origins) {
      origins = new Set<string>();
      this.signedInOrigins.set(profileId, origins);
    }
    origins.add(origin);
  }

  /** Remove an origin (e.g. after sign-out or cookie clear). */
  public unmarkOrigin(profileId: string, origin: string): void {
    const origins = this.signedInOrigins.get(profileId);
    if (!origins) return;
    origins.delete(origin);
    if (origins.size === 0) {
      this.signedInOrigins.delete(profileId);
    }
  }

  /** Clear all tracked signed-in origins for a profile (e.g. on disconnect/stop). */
  public clearProfile(profileId: string): void {
    this.signedInOrigins.delete(profileId);
  }

  /** List currently tracked signed-in origins for a profile. */
  public getSignedInOrigins(profileId: string): string[] {
    return Array.from(this.signedInOrigins.get(profileId) ?? []).sort();
  }

  /** Start the background idle keep-alive loop (unref'd so it never blocks process exit). */
  public start(): void {
    if (this.timer !== null) {
      return;
    }
    this.timer = setInterval(() => {
      void this.sweepAll();
    }, this.intervalMs);
    if (typeof this.timer === "object" && this.timer !== null && "unref" in this.timer) {
      (this.timer as NodeJS.Timeout).unref();
    }
  }

  /** Stop the background idle keep-alive loop. */
  public stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Sweep all tracked profiles, quietly refreshing only those that are currently idle. */
  public async sweepAll(): Promise<KeepAliveRefreshResult[]> {
    const results: KeepAliveRefreshResult[] = [];
    for (const profileId of Array.from(this.signedInOrigins.keys())) {
      const result = await this.refreshProfile(profileId);
      if (result) {
        results.push(result);
      }
    }
    return results;
  }

  /**
   * Quietly refresh all tracked `signed_in` origins for one profile if it is currently idle
   * and attached to a live Chromium context.
   */
  public async refreshProfile(profileId: string): Promise<KeepAliveRefreshResult | null> {
    if (this.inFlightProfiles.has(profileId)) {
      return null;
    }
    const origins = this.getSignedInOrigins(profileId);
    if (origins.length === 0 || !this.isProfileIdle(profileId)) {
      return null;
    }

    const context = this.getAttachedContext(profileId);
    if (!context) {
      return null;
    }

    this.inFlightProfiles.add(profileId);
    const refreshedOrigins: string[] = [];
    const failedOrigins: string[] = [];

    try {
      const openPages = context.pages().filter((p) => !p.isClosed());

      for (const origin of origins) {
        // Re-check idleness before each origin so an incoming agent task is never delayed.
        if (!this.isProfileIdle(profileId)) {
          break;
        }
        try {
          const matchingPage = openPages.find((p) => {
            try {
              return new URL(p.url()).origin === origin;
            } catch {
              return false;
            }
          });

          if (matchingPage) {
            const ok = await matchingPage.evaluate(
              async ({ targetOrigin, timeoutMs }) => {
                const ctrl = new AbortController();
                const t = setTimeout(() => ctrl.abort(), timeoutMs);
                try {
                  const res = await fetch(targetOrigin, {
                    method: "HEAD",
                    credentials: "include",
                    cache: "no-store",
                    signal: ctrl.signal,
                  });
                  return res.status < 500;
                } catch {
                  return false;
                } finally {
                  clearTimeout(t);
                }
              },
              { targetOrigin: origin, timeoutMs: KEEPALIVE_FETCH_TIMEOUT_MS },
            );
            if (ok) {
              refreshedOrigins.push(origin);
            } else {
              failedOrigins.push(origin);
            }
          } else {
            // Use Playwright's context-bound APIRequestContext (shares cookies without opening a visible tab).
            const response = await context.request.head(origin, {
              timeout: KEEPALIVE_FETCH_TIMEOUT_MS,
              failOnStatusCode: false,
            });
            if (response.status() < 500) {
              refreshedOrigins.push(origin);
            } else {
              failedOrigins.push(origin);
            }
          }
        } catch {
          failedOrigins.push(origin);
        }
      }

      const result: KeepAliveRefreshResult = {
        profileId,
        refreshedOrigins,
        failedOrigins,
      };
      this.onRefreshComplete?.(result);
      return result;
    } finally {
      this.inFlightProfiles.delete(profileId);
    }
  }
}
