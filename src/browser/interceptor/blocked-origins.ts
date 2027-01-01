import type {
  BlockedOriginSummary,
  IStateStore,
  NetworkResourceType,
} from "../../contracts";
import {
  DEFAULT_MAX_BLOCKED_ORIGINS,
  DEFAULT_MAX_HIDDEN_TRACKERS,
  DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS,
  type TrackedBlockedOrigin,
} from "./constants-and-types";
import { canonicalizeCompanionOrigin } from "./request-utils";

/**
 * Bounded in-memory tracker of denied subresource/companion origins with rate-limited
 * minimal audit logging so chatty SPAs remain visible without flooding SQLite.
 */
export class BlockedOriginTracker {
  private readonly store?: IStateStore;
  private readonly ttl = 24 * 60 * 60 * 1000;
  private readonly clock: () => number;
  private readonly maxEntries: number;
  private readonly auditCooldownMs: number;
  private readonly entries = new Map<string, TrackedBlockedOrigin>();
  private readonly trackerEntries = new Map<string, TrackedBlockedOrigin>();
  private readonly lastAuditAtByKey = new Map<string, number>();

  constructor(options: {
    store?: IStateStore;
    maxEntries?: number;
    clock?: () => number;
    auditCooldownMs?: number;
  } = {}) {
    this.store = options.store;
    this.clock = options.clock ?? Date.now;
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_BLOCKED_ORIGINS);
    this.auditCooldownMs = Math.max(
      0,
      options.auditCooldownMs ?? DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS
    );
    const since = new Date(this.clock() - this.ttl).toISOString();
    for (const row of this.store?.loadBlocked?.(since).slice(-this.maxEntries) ?? []) {
      this.entries.set([row.clientId, row.profileId, row.origin].join(":"), {
        ...row,
        resourceTypes: new Set(row.resourceTypes),
      });
    }
  }

  public record(params: {
    clientId: string;
    profileId: string;
    requestUrl: string;
    resourceType: NetworkResourceType;
    nowMs?: number;
    isTracker?: boolean;
  }): BlockedOriginSummary | null {
    const origin = canonicalizeCompanionOrigin(params.requestUrl);
    if (!origin) {
      return null;
    }

    const isTracker = params.isTracker === true;
    const bucket = isTracker ? this.trackerEntries : this.entries;
    const cap = isTracker ? DEFAULT_MAX_HIDDEN_TRACKERS : this.maxEntries;

    const nowMs = params.nowMs ?? this.clock();
    const lastSeenAt = new Date(nowMs).toISOString();
    const key = `${params.clientId}:${params.profileId}:${origin}`;
    const existing = bucket.get(key);

    let entry: TrackedBlockedOrigin;
    if (existing) {
      // Refresh LRU position so recently hit companion origins stay at the front.
      bucket.delete(key);
      existing.resourceTypes.add(params.resourceType);
      existing.count += 1;
      existing.lastSeenAt = lastSeenAt;
      entry = existing;
    } else {
      while (bucket.size >= cap) {
        const oldestKey = bucket.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        bucket.delete(oldestKey);
        if (!isTracker) {
          this.lastAuditAtByKey.delete(oldestKey);
        }
      }
      entry = {
        clientId: params.clientId,
        profileId: params.profileId,
        origin,
        resourceTypes: new Set([params.resourceType]),
        count: 1,
        lastSeenAt,
      };
    }

    bucket.set(key, entry);
    if (!isTracker) {
      this.maybeAppendAudit(key, params.clientId, params.profileId, origin, nowMs);
    }

    const summary = {
      clientId: entry.clientId,
      profileId: entry.profileId,
      origin: entry.origin,
      resourceTypes: Array.from(entry.resourceTypes),
      count: entry.count,
      lastSeenAt: entry.lastSeenAt,
      ...(isTracker ? { isTracker: true } : {}),
    };
    if (!isTracker) {
      this.store?.saveBlocked?.(summary, new Date(nowMs - this.ttl).toISOString(), this.maxEntries);
    }
    return summary;
  }

  public list(filter?: {
    clientId?: string;
    profileId?: string;
    includeTrackers?: boolean;
  }): BlockedOriginSummary[] {
    const results: BlockedOriginSummary[] = [];
    const cutoff = this.clock() - this.ttl;
    const appendFrom = (map: Map<string, TrackedBlockedOrigin>, isTracker: boolean) => {
      for (const [key, entry] of map) {
        if (Date.parse(entry.lastSeenAt) < cutoff) {
          map.delete(key);
          this.lastAuditAtByKey.delete(key);
          if (!isTracker) this.store?.clearBlocked?.(entry);
          continue;
        }
        if (filter?.clientId && entry.clientId !== filter.clientId) {
          continue;
        }
        if (filter?.profileId && entry.profileId !== filter.profileId) {
          continue;
        }
        results.push({
          clientId: entry.clientId,
          profileId: entry.profileId,
          origin: entry.origin,
          resourceTypes: Array.from(entry.resourceTypes),
          count: entry.count,
          lastSeenAt: entry.lastSeenAt,
          ...(isTracker ? { isTracker: true } : {}),
        });
      }
    };
    appendFrom(this.entries, false);
    if (filter?.includeTrackers) {
      appendFrom(this.trackerEntries, true);
    }
    // Most recently observed blocked origins appear first.
    return results.reverse();
  }

  public clear(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    const hasFilter = Boolean(filter?.clientId || filter?.profileId || filter?.origin);
    if (!hasFilter) {
      this.store?.clearBlocked?.();
      this.entries.clear();
      this.trackerEntries.clear();
      this.lastAuditAtByKey.clear();
      return;
    }

    const normalizedOrigin = filter?.origin
      ? (canonicalizeCompanionOrigin(filter.origin) ?? filter.origin)
      : undefined;

    this.store?.clearBlocked?.({ ...filter, origin: normalizedOrigin });
    for (const map of [this.entries, this.trackerEntries]) {
      for (const [key, entry] of map.entries()) {
        if (filter?.clientId && entry.clientId !== filter.clientId) {
          continue;
        }
        if (filter?.profileId && entry.profileId !== filter.profileId) {
          continue;
        }
        if (normalizedOrigin && entry.origin !== normalizedOrigin) {
          continue;
        }
        map.delete(key);
        this.lastAuditAtByKey.delete(key);
      }
    }
  }

  private maybeAppendAudit(
    key: string,
    clientId: string,
    profileId: string,
    origin: string,
    nowMs: number
  ): void {
    const lastAuditAt = this.lastAuditAtByKey.get(key);
    if (lastAuditAt !== undefined && nowMs - lastAuditAt < this.auditCooldownMs) {
      return;
    }

    if (this.lastAuditAtByKey.size >= this.maxEntries * 2 && !this.lastAuditAtByKey.has(key)) {
      const oldestAuditKey = this.lastAuditAtByKey.keys().next().value;
      if (oldestAuditKey !== undefined) {
        this.lastAuditAtByKey.delete(oldestAuditKey);
      }
    }
    this.lastAuditAtByKey.set(key, nowMs);

    if (this.store && typeof this.store.appendAudit === "function") {
      try {
        this.store.appendAudit({
          clientId,
          profileId,
          action: "network.subresource",
          origin,
          decision: "deny",
          reasonCode: "ORIGIN_NOT_ALLOWED",
        });
      } catch {
        // Keep network interception resilient if the audit sink is unavailable.
      }
    }
  }
}
