import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { portalKeys } from "../query-client";
import type { PortalAdapter, PortalSnapshot } from "../types";
import { formatPortalError } from "../utils/errors";
import { resolveInitialEnvKey } from "../utils/runtime-config";
import { snapshotsEqual } from "../utils/snapshot-diff";

function summarizeCloudRefreshReason(rawError: string): string {
  if (/502|503|504|service unavailable|bad gateway|gateway timeout/i.test(rawError)) {
    return "HansOnHub Cloud is temporarily unavailable — showing your last verified status while we retry.";
  }
  if (/timeout|timed out|abort/i.test(rawError)) {
    return "The refresh timed out on a slow connection — showing your last verified status while we retry.";
  }
  if (/429|rate limit/i.test(rawError)) {
    return "Too many refresh requests right now — showing your last verified status while we retry.";
  }
  if (/network|failed to fetch|load failed|fetch/i.test(rawError)) {
    return "Couldn’t reach HansOnHub Cloud — showing your last verified status while we retry.";
  }
  return "Showing your last verified status with actions paused until sync recovers.";
}

export function createInitialSnapshot(mode: PortalAdapter["mode"]): PortalSnapshot {
  return {
    status: {
      connected: false,
      mode,
      version: "0.0.0",
      endpoint:
        mode === "local"
          ? "http://localhost:4321/mcp"
          : "https://relay.hansonhub.dev/mcp",
      paused: false,
      telemetryEnabled: true,
      planTier: "free",
      maxActiveNodes: 1,
      maxProfilesPerNode: 2,
      monthlyCallsUsed: 0,
      monthlyCallCap: 3000,
    },
    hubControls: {
      autoLaunch: false,
      headlessMode: true,
      fileStaging: false,
      keepAwake: false,
      agentAutoApprove: false,
      agentAutoApproveExpiresAt: null,
    },
    auth: {
      requiresSignIn: mode === "cloud",
      email: null,
      env: mode === "cloud" ? resolveInitialEnvKey() : "prod",
      googleEnabled: true,
      githubEnabled: true,
    },
    account: {
      id: null,
      email: null,
      displayName: "",
      username: "",
      providers: [],
      hasPassword: false,
      createdAt: null,
    },
    subscription: {
      active: false,
      stateKnown: false,
      status: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pauseResumesAt: null,
    },
    waitlist: [],
    usageAnalytics: {
      days: 14,
      daily: [],
      decisions: { autoReads: 0, approvedWrites: 0, blocked: 0 },
      topClients: [],
      topOrigins: [],
    },
    nodes: [],
    profiles: [],
    profileDomains: [],
    clients: [],
    policies: [],
    approvals: [],
    ownedDevicePairings: [],
    proposals: [],
    settingProposals: [],
    blockedOrigins: [],
    audit: [],
  };
}

type NetworkInformationLike = {
  saveData?: boolean;
  effectiveType?: string;
};

function isConstrainedNetwork(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!conn) return false;
  if (conn.saveData === true) return true;
  return /^(?:slow-2g|2g|3g)$/i.test(conn.effectiveType ?? "");
}

export function usePortalSnapshot(
  adapter: PortalAdapter,
  onError: (message: string) => void,
  options?: { browserAlertsEnabled?: boolean }
) {
  const browserAlertsEnabled = options?.browserAlertsEnabled === true;
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [browserOffline, setBrowserOffline] = useState<boolean>(
    () => typeof navigator !== "undefined" && navigator.onLine === false
  );

  const lastToastedErrorRef = useRef<string | null>(null);
  const forceNextRef = useRef(true);
  const consecutiveErrorsRef = useRef(0);
  const snapshotRef = useRef<PortalSnapshot>(createInitialSnapshot(adapter.mode));
  const queryKey = useMemo(() => portalKeys.snapshot(adapter.mode), [adapter.mode]);

  const query = useQuery<PortalSnapshot>({
    queryKey,
    initialData: () => createInitialSnapshot(adapter.mode),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const force = forceNextRef.current;
      forceNextRef.current = false;
      try {
        const next = await adapter.loadSnapshot({ force });
        consecutiveErrorsRef.current = 0;
        if (!force && snapshotsEqual(snapshotRef.current, next)) {
          return snapshotRef.current;
        }
        snapshotRef.current = next;
        setNowTick(Date.now());
        return next;
      } catch (err) {
        if (!(err instanceof Error && err.name === "StaleSessionError")) {
          consecutiveErrorsRef.current = Math.min(consecutiveErrorsRef.current + 1, 6);
        }
        throw err;
      }
    },
    retry: (failureCount, error) => {
      // Silently absorb a single transient background refresh hiccup (e.g., phone unlock /
      // tab resume) when we already hold a verified snapshot, so a brief blip never flashes
      // an error banner. Genuine sustained outages (like 503) still fail cleanly after 1 quick retry.
      if (error instanceof Error && error.name === "StaleSessionError") return false;
      if (adapter.mode === "cloud" && browserOffline) return false;
      if (forceNextRef.current) return false;
      return failureCount < 1 && snapshotRef.current.status.connected;
    },
    retryDelay: 600,
    refetchInterval: (q) => {
      // Pause cloud polling while the browser reports offline; local Guest Mode still works over loopback.
      if (adapter.mode === "cloud" && browserOffline) return false;
      const constrained = adapter.mode === "cloud" && isConstrainedNetwork();
      // Back off exponentially on sustained outages so weak links aren't hammered while still recovering briskly.
      if (q.state.status === "error") {
        if (typeof document !== "undefined" && document.hidden) return constrained ? 30_000 : 15_000;
        const failures = Math.max(0, consecutiveErrorsRef.current - 1);
        return Math.min(30_000, (constrained ? 8_000 : 5_000) * Math.pow(2, Math.min(failures, 3)));
      }
      if (q.state.data?.auth.requiresSignIn) return false;
      if (typeof document !== "undefined" && document.hidden && browserAlertsEnabled) {
        return constrained ? 30_000 : 15_000;
      }
      // Keep crisp polling when actionable work is pending, and adapt gently on constrained cellular links.
      const snap = q.state.data;
      const hasActiveWork = Boolean(
        snap &&
        (snap.approvals.some((a) => a.status === "pending") ||
          snap.proposals.some((p) => p.status === "pending") ||
          snap.settingProposals.some((p) => p.status === "pending") ||
          (snap.challenges?.length ?? 0) > 0 ||
          (snap.vaultPluginProposals?.length ?? 0) > 0 ||
          (snap.ownedDevicePairings?.length ?? 0) > 0)
      );
      if (constrained) return hasActiveWork ? 7_000 : 16_000;
      return hasActiveWork ? 4_000 : 8_000;
    },
    refetchIntervalInBackground: browserAlertsEnabled,
    refetchOnWindowFocus: true,
    networkMode: adapter.mode === "local" ? "always" : "online",
    refetchOnReconnect: "always",
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      consecutiveErrorsRef.current = 0;
      setBrowserOffline(false);
    };
    const handleOffline = () => {
      setBrowserOffline(true);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const rawFetchError = query.error && query.error.name !== "StaleSessionError"
    ? (query.error instanceof Error ? query.error.message : String(query.error))
    : null;
  const lastFetchError = query.error && query.error.name !== "StaleSessionError"
    ? formatPortalError(query.error) : null;
  useEffect(() => {
    // Both cloud and local refresh failures already surface a persistent status banner with Retry.
    if (!lastFetchError || query.data.auth.requiresSignIn) {
      lastToastedErrorRef.current = null;
    }
  }, [lastFetchError, query.data.auth.requiresSignIn, onError]);

  // Refresh relative timestamps quietly on a 30s cadence only while visible (zero background timer wakeups).
  useEffect(() => {
    if (query.data.auth.requiresSignIn) return;
    let clockTimer: number | null = null;
    const stopClock = () => {
      if (clockTimer !== null) {
        window.clearInterval(clockTimer);
        clockTimer = null;
      }
    };
    const startClock = () => {
      if (document.visibilityState !== "visible" || clockTimer !== null) return;
      clockTimer = window.setInterval(() => {
        setNowTick(Date.now());
      }, 30_000);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setNowTick(Date.now());
        startClock();
      } else {
        stopClock();
      }
    };
    startClock();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stopClock();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [query.data.auth.requiresSignIn]);

  // Subscribe to instant local daemon SSE push (`GET /api/events`) so approvals, challenges, and
  // recoveries surface immediately without waiting for the 4s background poll tick.
  useEffect(() => {
    if (
      adapter.mode !== "local" ||
      query.data.auth.requiresSignIn ||
      typeof window === "undefined" ||
      typeof EventSource === "undefined"
    ) {
      return;
    }
    let es: EventSource | null = null;
    let debounceTimer: number | null = null;
    let closed = false;

    const triggerPushRefresh = () => {
      if (closed || debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (!closed) {
          void queryClient.refetchQueries({ queryKey, exact: true });
        }
      }, 120);
    };

    const connect = () => {
      if (closed || es !== null || (document.visibilityState !== "visible" && !browserAlertsEnabled)) {
        return;
      }
      try {
        es = new EventSource("/api/events");
        es.addEventListener("notification_update", triggerPushRefresh);
        es.onerror = () => {
          // EventSource auto-reconnects; keep polling as automatic fallback.
        };
      } catch {
        es = null;
      }
    };

    const disconnect = () => {
      if (es) {
        es.close();
        es = null;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible" || browserAlertsEnabled) {
        connect();
      } else {
        disconnect();
      }
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      closed = true;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [adapter.mode, query.data.auth.requiresSignIn, browserAlertsEnabled, queryClient, queryKey]);

  const refresh = useCallback(
    async (force = false) => {
      if (force) {
        forceNextRef.current = true;
        setRefreshing(true);
      }
      try {
        await queryClient.refetchQueries({ queryKey, exact: true });
      } finally {
        if (force) {
          setRefreshing(false);
        }
      }
    },
    [queryClient, queryKey]
  );

  // Unlike background sync, explicit refresh must never signal success on an
  // offline, failed or paused query. The normal query error banner owns the copy.
  const refreshPage = useCallback(async () => {
    if (adapter.mode === "cloud" && browserOffline) return false;
    await refresh(true);
    const state = queryClient.getQueryState(queryKey);
    return state?.status === "success" && state.fetchStatus === "idle";
  }, [adapter.mode, browserOffline, refresh, queryClient, queryKey]);

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey, exact: true });
  }, [queryClient, queryKey]);

  const isCloudBrowserOffline = adapter.mode === "cloud" && browserOffline;
  const isLocalAuthRequired =
    adapter.mode === "local" && Boolean(rawFetchError && /session cookie required|admin authentication required/i.test(rawFetchError));
  const connectionError = query.data.auth.requiresSignIn
    ? lastFetchError && "Couldn’t load workspace\nRetrying automatically."
    : isCloudBrowserOffline
      ? "You’re offline\nShowing your last verified status — actions resume when you reconnect."
      : lastFetchError
        ? isLocalAuthRequired
          ? `Sign-in required\n${lastFetchError}`
          : adapter.mode === "local"
            ? "Local Hub unreachable\nCheck that hansonhub is running on this machine, then retry."
            : `Workspace sync paused\n${summarizeCloudRefreshReason(rawFetchError ?? lastFetchError)}`
        : null;
  const lastVerifiedAt = query.dataUpdatedAt > 0 ? query.dataUpdatedAt : null;

  return {
    snapshot: query.data,
    loading: query.dataUpdatedAt === 0 && !query.isError,
    refreshing: refreshing || (query.isFetching && query.dataUpdatedAt > 0 && forceNextRef.current),
    connectionError,
    lastVerifiedAt,
    nowTick,
    refresh,
    refreshPage,
    invalidate,
  };
}
