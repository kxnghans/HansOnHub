import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PortalAdapter,
  PortalAuditCounts,
  PortalAuditCursor,
  PortalAuditEvent,
  PortalAuditFilter,
} from "../../types";
import { formatCompactCount } from "../../utils/workspace";
import {
  AUDIT_PAGE_SIZE,
  AUDIT_SNAPSHOT_WINDOW,
  auditDecision,
} from "./types";

interface UseWorkspaceAuditOptions {
  adapter: PortalAdapter;
  audit: PortalAuditEvent[];
  auditCounts?: PortalAuditCounts;
}

export function useWorkspaceAudit({ adapter, audit, auditCounts }: UseWorkspaceAuditOptions) {
  const [receipt, setReceipt] = useState<PortalAuditEvent>();
  const [showAllAudit, setShowAllAudit] = useState(false);
  const [auditFilter, setAuditFilter] = useState<PortalAuditFilter>("all");
  const [auditHistory, setAuditHistory] = useState<{
    filter: PortalAuditFilter;
    entries: PortalAuditEvent[];
    nextCursor: PortalAuditCursor | null;
    hasMore: boolean;
    initialized: boolean;
  }>({
    filter: "all",
    entries: [],
    nextCursor: null,
    hasMore: false,
    initialized: false,
  });
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditLoadError, setAuditLoadError] = useState<string | null>(null);
  const [remoteFilterCounts, setRemoteFilterCounts] = useState<Partial<Record<PortalAuditFilter, number>>>({});
  const auditAbortRef = useRef<AbortController | null>(null);
  const auditInFlightRef = useRef(false);
  const auditListRef = useRef<HTMLDivElement | null>(null);
  const auditSentinelRef = useRef<HTMLDivElement | null>(null);

  const canPaginateAudit = typeof adapter.loadAuditPage === "function";
  const snapshotTailCursor = useMemo<PortalAuditCursor | null>(() => {
    const oldest = audit.length > 0 ? audit[audit.length - 1] : undefined;
    return oldest ? { ts: oldest.ts, id: oldest.id } : null;
  }, [audit]);
  const snapshotLikelyTruncated = canPaginateAudit && audit.length >= AUDIT_SNAPSHOT_WINDOW;

  const filteredSnapshotAudit = useMemo(
    () => audit.filter((row) => auditFilter === "all" || auditDecision(row.decision) === auditFilter),
    [audit, auditFilter],
  );

  const historyMatchesFilter = auditHistory.initialized && auditHistory.filter === auditFilter;
  const hasMoreAudit = canPaginateAudit
    ? (historyMatchesFilter ? auditHistory.hasMore : snapshotLikelyTruncated)
    : false;
  const nextAuditCursor = historyMatchesFilter ? auditHistory.nextCursor : snapshotTailCursor;

  const filteredAudit = useMemo(() => {
    if (!showAllAudit || !historyMatchesFilter || auditHistory.entries.length === 0) {
      return filteredSnapshotAudit;
    }
    const seen = new Set<string>();
    const merged: PortalAuditEvent[] = [];
    for (const row of filteredSnapshotAudit) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    for (const row of auditHistory.entries) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    return merged;
  }, [showAllAudit, historyMatchesFilter, auditHistory.entries, filteredSnapshotAudit]);

  const resetAuditHistory = useCallback((nextFilter: PortalAuditFilter) => {
    auditAbortRef.current?.abort();
    auditAbortRef.current = null;
    auditInFlightRef.current = false;
    setAuditLoadingMore(false);
    setAuditLoadError(null);
    setAuditHistory({
      filter: nextFilter,
      entries: [],
      nextCursor: null,
      hasMore: false,
      initialized: false,
    });
  }, []);

  useEffect(() => {
    return () => {
      auditAbortRef.current?.abort();
      auditAbortRef.current = null;
    };
  }, []);

  const loadMoreAudit = useCallback(async () => {
    if (!adapter.loadAuditPage || auditInFlightRef.current || !hasMoreAudit) return;
    const cursor = nextAuditCursor;
    if (!cursor) {
      setAuditHistory((prev) => ({
        filter: auditFilter,
        entries: prev.filter === auditFilter ? prev.entries : [],
        nextCursor: null,
        hasMore: false,
        initialized: true,
      }));
      return;
    }
    auditAbortRef.current?.abort();
    const controller = new AbortController();
    auditAbortRef.current = controller;
    auditInFlightRef.current = true;
    setAuditLoadingMore(true);
    setAuditLoadError(null);
    const activeFilter = auditFilter;
    try {
      const page = await adapter.loadAuditPage({
        limit: AUDIT_PAGE_SIZE,
        cursor,
        filter: activeFilter,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setAuditHistory((prev) => {
        const existing = prev.filter === activeFilter ? prev.entries : [];
        const seen = new Set(existing.map((item) => item.id));
        const appended = page.entries.filter((item) => !seen.has(item.id));
        return {
          filter: activeFilter,
          entries: appended.length > 0 ? [...existing, ...appended] : existing,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          initialized: true,
        };
      });
    } catch {
      if (controller.signal.aborted) return;
      setAuditLoadError("Could not load older activity.");
    } finally {
      if (auditAbortRef.current === controller) {
        auditAbortRef.current = null;
      }
      auditInFlightRef.current = false;
      setAuditLoadingMore(false);
    }
  }, [adapter, auditFilter, hasMoreAudit, nextAuditCursor]);

  const loadMoreAuditRef = useRef<() => Promise<void>>(() => Promise.resolve());
  loadMoreAuditRef.current = loadMoreAudit;

  useEffect(() => {
    if (!showAllAudit || !hasMoreAudit || auditLoadError || !canPaginateAudit) {
      return;
    }
    const sentinel = auditSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreAuditRef.current();
        }
      },
      {
        root: auditListRef.current,
        rootMargin: "160px 0px",
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [showAllAudit, hasMoreAudit, auditLoadError, canPaginateAudit, auditFilter]);

  useEffect(() => {
    if (auditFilter === "all") return;
    if (typeof auditCounts?.[auditFilter] === "number") return;
    if (!snapshotLikelyTruncated || typeof adapter.countAuditFilter !== "function") return;
    let cancelled = false;
    void adapter.countAuditFilter(auditFilter).then((count) => {
      if (!cancelled && typeof count === "number") {
        setRemoteFilterCounts((prev) => (prev[auditFilter] === count ? prev : { ...prev, [auditFilter]: count }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, auditFilter, auditCounts, snapshotLikelyTruncated]);

  const knownAuditTotal = auditCounts?.[auditFilter] ?? remoteFilterCounts[auditFilter];
  const badgeRawCount =
    typeof knownAuditTotal === "number"
      ? Math.max(knownAuditTotal, filteredAudit.length)
      : filteredAudit.length;
  const badgeUnknownMore = typeof knownAuditTotal === "number" ? false : hasMoreAudit;
  const auditCountBadge = formatCompactCount(badgeRawCount, badgeUnknownMore);
  const auditCountTitle = `${badgeRawCount.toLocaleString()}${badgeUnknownMore ? "+" : ""} ${
    badgeRawCount === 1 ? "event" : "events"
  }`;

  return {
    receipt,
    setReceipt,
    showAllAudit,
    setShowAllAudit,
    auditFilter,
    setAuditFilter,
    auditLoadingMore,
    auditLoadError,
    auditListRef,
    auditSentinelRef,
    snapshotLikelyTruncated,
    hasMoreAudit,
    filteredAudit,
    auditCountBadge,
    auditCountTitle,
    resetAuditHistory,
    loadMoreAudit,
  };
}
