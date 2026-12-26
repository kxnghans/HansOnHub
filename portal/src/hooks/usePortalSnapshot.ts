import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { portalKeys } from "../query-client";
import type { PortalAdapter, PortalSnapshot } from "../types";
import { formatPortalError } from "../utils/errors";
import { resolveInitialEnvKey } from "../utils/runtime-config";
import { snapshotsEqual } from "../utils/snapshot-diff";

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
    proposals: [],
    settingProposals: [],
    blockedOrigins: [],
    audit: [],
  };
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
  const [lastFetchError, setLastFetchError] = useState<string | null>(null);
  const forceNextRef = useRef(true);
  const snapshotRef = useRef<PortalSnapshot>(createInitialSnapshot(adapter.mode));
  const queryKey = useMemo(() => portalKeys.snapshot(adapter.mode), [adapter.mode]);

  const query = useQuery<PortalSnapshot>({
    queryKey,
    initialData: () => createInitialSnapshot(adapter.mode),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const force = forceNextRef.current;
      forceNextRef.current = false;
      const next = await adapter.loadSnapshot({ force });
      setLastFetchError(null);
      if (!force && snapshotsEqual(snapshotRef.current, next)) {
        return snapshotRef.current;
      }
      snapshotRef.current = next;
      setNowTick(Date.now());
      return next;
    },
    refetchInterval: (q) => {
      if (q.state.data?.auth.requiresSignIn) return false;
      if (typeof document !== "undefined" && document.hidden && browserAlertsEnabled) {
        return 15_000;
      }
      return 4_000;
    },
    refetchIntervalInBackground: browserAlertsEnabled,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      setBrowserOffline(false);
      void queryClient.refetchQueries({ queryKey, exact: true });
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
  }, [queryClient, queryKey]);

  useEffect(() => {
    if (!query.error) return;
    const err = query.error;
    if (err instanceof Error && err.name === "StaleSessionError") return;
    const formatted = formatPortalError(err);
    setLastFetchError(formatted);
    onError(formatted);
  }, [query.error, onError]);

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

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey, exact: true });
  }, [queryClient, queryKey]);

  const connectionError = browserOffline
    ? "You're offline. Check your connection and retry."
    : lastFetchError;

  return {
    snapshot: query.data,
    loading: query.dataUpdatedAt === 0 && !query.isError,
    refreshing: refreshing || (query.isFetching && query.dataUpdatedAt > 0 && forceNextRef.current),
    connectionError,
    nowTick,
    refresh,
    invalidate,
  };
}
