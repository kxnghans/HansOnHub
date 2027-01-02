import { portalHome } from "./utils/runtime-config";
import { providerLabels } from "@hansonhub/contracts/provider-issues";
import { QueryClientProvider } from "@tanstack/react-query";
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PortalSearchModal } from "./components/PortalSearchModal";
import { PortalShell } from "./components/PortalShell";
import { PullToRefresh, type PullToRefreshTriggerRun } from "./components/PullToRefresh";
import type { SignInFormProps } from "./components/SignInScreen";
import { usePortalActions, type ToastState } from "./hooks/usePortalActions";
import { usePortalSnapshot } from "./hooks/usePortalSnapshot";
import { createPortalQueryClient } from "./query-client";
import {
  createPortalRouter,
  installChunkReloadGuard,
  isChunkLoadError,
  LazyAccountView,
  LazyDataPrivacyView,
  LazyDevicePairView,
  LazyOAuthConsentView,
  LazyUsageBillingView,
  withChunkReload,
  pageToRoutePath,
  routePathToPage,
  type PortalRouter,
} from "./router";
import { applyThemeMode, readStoredThemeMode, resolveTheme } from "./theme";
import type {
  CloudEnvKey,
  Navigate,
  PortalAdapter,
  PortalPage,
  ThemeMode,
} from "./types";
import {
  consumePendingAuthReturn,
  isValidDeviceUserCode,
  normalizeDeviceUserCode,
  savePendingAuthReturn,
  savePendingDevicePairCode,
} from "./utils/auth-handoff";
import {
  clearLegacyCliPairingQuery,
  hasLegacyCliPairingQuery,
} from "./utils/cli-pairing";
import { formatAuthError } from "./utils/errors";
import { initPortalHaptics } from "./utils/haptics";
import { initPortalMotion } from "./utils/motion";
import {
  derivePortalNotifications,
  fireBrowserNotification,
  getBrowserNotificationPermission,
  loadDismissedAdvisoryIds,
  loadDismissedNotificationSignatures,
  pickLatestVisibilityNotice,
  playNotificationChime,
  readBrowserAlertsEnabled,
  writeBrowserAlertsEnabled,
} from "./utils/notifications";
import { resolveSiteReview } from "./utils/site-policy";
import { parseTakeoverFocus } from "./utils/takeover-target";
import {
  buildProfileLookupIndex,
  isNotExpired,
  makeProfileKey,
  pickDefaultProfileKey,
  resolvePortalFocus,
  resolveProfileFromIndex,
  type WorkspaceJumpTarget,
} from "./utils/workspace";
const LazyWorkspaceView = lazy(
  withChunkReload(() =>
    import("./views/WorkspaceView").then((m) => ({ default: m.WorkspaceView }))
  )
);
const LazySignInScreen = lazy(
  withChunkReload(() =>
    import("./components/SignInScreen").then((m) => ({ default: m.SignInScreen }))
  )
);
const LazyAddSitePolicy = lazy(
  withChunkReload(() =>
    import("./components/AddSitePolicy").then((m) => ({ default: m.AddSitePolicy }))
  )
);
const LazyConnectClientModal = lazy(
  withChunkReload(() =>
    import("./components/Modals").then((m) => ({ default: m.ConnectClientModal }))
  )
);
const LazySetupWizardModal = lazy(
  withChunkReload(() =>
    import("./components/SetupWizardModal").then((m) => ({ default: m.SetupWizardModal }))
  )
);

interface PortalRouteErrorBoundaryProps {
  resetKey: string;
  children: ReactNode;
}

interface PortalRouteErrorBoundaryState {
  error: unknown;
}

class PortalRouteErrorBoundary extends Component<
  PortalRouteErrorBoundaryProps,
  PortalRouteErrorBoundaryState
> {
  public override state: PortalRouteErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: unknown): PortalRouteErrorBoundaryState {
    return { error };
  }

  public override componentDidUpdate(prevProps: PortalRouteErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  public override render() {
    if (!this.state.error) return this.props.children;
    const staleChunk = isChunkLoadError(this.state.error);
    return (
      <section className="panel-card" role="alert">
        <div className="panel-head">
          <h2>{staleChunk ? "Portal updated" : "Could not load this view"}</h2>
        </div>
        <p className="muted-copy">
          {staleChunk
            ? "A newer Control Portal build is ready. Reload once to open this screen."
            : "Something went wrong loading this screen. Reload to recover."}
        </p>
        <div className="row-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => window.location.reload()}
          >
            Reload Portal
          </button>
        </div>
      </section>
    );
  }
}

const VALID_PAGES: ReadonlyArray<PortalPage> = [
  "workspace",
  "billing",
  "privacy",
  "account",
  "oauth",
  "pair",
];

function readInitialPage(router: PortalRouter, mode: PortalAdapter["mode"]): PortalPage {
  if (typeof window === "undefined") return "workspace";
  if (mode === "cloud") {
    const fromPath = routePathToPage(window.location.pathname);
    if (fromPath !== "workspace") return fromPath;
  }
  const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0]?.trim().toLowerCase() ?? "";
  if (hash === "profiles" || hash === "policies") return "workspace";
  if (VALID_PAGES.includes(hash as PortalPage)) return hash as PortalPage;
  return routePathToPage(router.state.location.pathname);
}

export function App({ adapter }: { adapter: PortalAdapter }) {
  const [queryClient] = useState(() => createPortalQueryClient());
  const [router] = useState(() => createPortalRouter(adapter.mode));

  useEffect(() => installChunkReloadGuard(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <PortalAppContent adapter={adapter} router={router} />
    </QueryClientProvider>
  );
}

function PortalAppContent({
  adapter,
  router,
}: {
  adapter: PortalAdapter;
  router: PortalRouter;
}) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const showToast = useCallback((next: ToastState) => {
    setToast(next);
  }, []);

  const handleSnapshotError = useCallback(
    (message: string) => {
      showToast({ message, tone: "danger" });
    },
    [showToast]
  );

  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState<boolean>(() =>
    readBrowserAlertsEnabled()
  );
  const [browserAlertsPermission, setBrowserAlertsPermission] = useState<
    NotificationPermission | "unsupported"
  >(() => getBrowserNotificationPermission());

  const { snapshot, loading, refreshing, connectionError, lastVerifiedAt, nowTick, refresh, refreshPage } = usePortalSnapshot(
    adapter,
    handleSnapshotError,
    { browserAlertsEnabled: browserAlertsEnabled && browserAlertsPermission === "granted" }
  );

  const [dismissedPluginIds, setDismissedPluginIds] = useState<Record<string, true>>({});
  const [dismissedPairingIds, setDismissedPairingIds] = useState<Record<string, true>>({});
  const [dismissedRecoverySignatures, setDismissedRecoverySignatures] = useState<Set<string>>(() =>
    loadDismissedNotificationSignatures()
  );
  const [dismissedAdvisoryIds, setDismissedAdvisoryIds] = useState<Set<string>>(() =>
    loadDismissedAdvisoryIds()
  );
  const [resolvedChallengeIds, setResolvedChallengeIds] = useState<Record<string, true>>({});

  useEffect(() => {
    const present = new Set((snapshot.challenges ?? []).map((item) => item.id));
    setResolvedChallengeIds((prev) => {
      let changed = false;
      const next: Record<string, true> = {};
      for (const id of Object.keys(prev)) {
        if (present.has(id)) next[id] = true;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [snapshot.challenges]);

  useEffect(() => {
    const present = new Set((snapshot.vaultPluginProposals ?? []).map((item) => item.id));
    setDismissedPluginIds((prev) => {
      let changed = false;
      const next: Record<string, true> = {};
      for (const id of Object.keys(prev)) {
        if (present.has(id)) next[id] = true;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [snapshot.vaultPluginProposals]);

  useEffect(() => {
    const present = new Set((snapshot.ownedDevicePairings ?? []).map((item) => item.id));
    setDismissedPairingIds((prev) => {
      let changed = false;
      const next: Record<string, true> = {};
      for (const id of Object.keys(prev)) {
        if (present.has(id)) next[id] = true;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [snapshot.ownedDevicePairings]);

  // Vault plugin proposals now load in parallel inside local.ts:loadSnapshot() (zero sequential poll storms).
  const vaultPluginProposals = useMemo(
    () => (snapshot.vaultPluginProposals ?? []).filter((item) => !dismissedPluginIds[item.id]),
    [snapshot.vaultPluginProposals, dismissedPluginIds]
  );

  const handleToggleBrowserAlerts = useCallback(async () => {
    const currentPermission = getBrowserNotificationPermission();
    setBrowserAlertsPermission(currentPermission);
    if (currentPermission === "unsupported") {
      showToast({ message: "Browser notifications are not supported on this device.", tone: "info" });
      return;
    }
    if (browserAlertsEnabled) {
      setBrowserAlertsEnabled(false);
      writeBrowserAlertsEnabled(false);
      showToast({ message: "Browser alerts turned off", tone: "info" });
      return;
    }
    let nextPermission = currentPermission;
    if (nextPermission === "default" && typeof Notification !== "undefined") {
      try {
        nextPermission = await Notification.requestPermission();
      } catch {
        nextPermission = "denied";
      }
      setBrowserAlertsPermission(nextPermission);
    }
    if (nextPermission === "granted") {
      setBrowserAlertsEnabled(true);
      writeBrowserAlertsEnabled(true);
      playNotificationChime(false);
      showToast({ message: "Browser alerts enabled", tone: "good" });
    } else {
      setBrowserAlertsEnabled(false);
      writeBrowserAlertsEnabled(false);
      showToast({ message: "Allow notifications in your browser settings to enable alerts.", tone: "info" });
    }
  }, [browserAlertsEnabled, showToast]);

  const [activePage, setActivePage] = useState<PortalPage>(() =>
    readInitialPage(router, adapter.mode)
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">(() =>
    resolveTheme(readStoredThemeMode())
  );

  const [selectedProfileKey, setSelectedProfileKey] = useState("");
  const manualProfileRef = useRef(false);
  const [workspaceTab, setWorkspaceTab] = useState<"pending" | "reviewed">("reviewed");
  const userTouchedTabRef = useRef(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const [addSite, setAddSite] = useState<{ key: string; site?: string; client?: string } | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const wizardCheckedAccountRef = useRef<string | null>(null);

  const [target, setTarget] = useState<{
    section?: string;
    device?: string;
    client?: string;
    takeover?: string;
    takeoverHandoffId?: string;
  }>({});

  const markTabTouched = useCallback(() => {
    userTouchedTabRef.current = true;
  }, []);

  const actions = usePortalActions({
    adapter,
    snapshot,
    refresh,
    showToast,
    markTabTouched,
  });

  useEffect(() => {
    initPortalHaptics();
  }, []);

  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const mainEl = document.querySelector<HTMLElement>(".portal-main");
    return initPortalMotion(mainEl);
  }, [activePage, loading, snapshot.auth.requiresSignIn, snapshot.profiles.length, snapshot.nodes.length]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setResolvedTheme(applyThemeMode(themeMode));
  }, [themeMode]);

  useEffect(() => {
    if (themeMode !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setResolvedTheme(applyThemeMode("system"));
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [themeMode]);

  // Router resolution, popstate and selectPage can report the same destination.
  const routeRoot = useRef<HTMLDivElement>(null);
  const displayedPage = useRef(activePage);
  const requestedPage = useRef(activePage);
  const flight = useRef<AbortController | null>(null);
  useEffect(() => () => flight.current?.abort(), []);

  const changePage = useCallback((page: PortalPage) => {
    if (requestedPage.current === page) return;
    requestedPage.current = page;
    flight.current?.abort();
    const controller = new AbortController();
    flight.current = controller;
    const commit = () => {
      displayedPage.current = page;
      setActivePage(page);
    };
    void import("./utils/globe-transition")
      .then(({ transitionPage }) => {
        if (controller.signal.aborted) return;
        transitionPage(routeRoot.current, displayedPage.current, page, controller.signal, commit);
      })
      .catch(() => {
        if (!controller.signal.aborted) commit();
      });
  }, []);

  // Keep TanStack Router synchronized with browser/hash navigation and legacy #profiles/#policies links.
  useEffect(() => {
    const rawHash = window.location.hash.replace(/^#\/?/, "").split("?")[0]?.trim().toLowerCase() ?? "";
    if (rawHash === "profiles" || rawHash === "policies") {
      window.history.replaceState(null, "", adapter.mode === "local" ? "#/workspace" : "/workspace");
    }

    const unsubscribe = router.subscribe("onResolved", () => {
      const nextPage = routePathToPage(router.state.location.pathname);
      if (displayedPage.current === "workspace" && nextPage !== "workspace") {
        actions.clearResolvedPending();
      }
      changePage(nextPage);
    });

    const onPopOrHash = () => {
      const nextPage = readInitialPage(router, adapter.mode);
      if (nextPage !== "workspace") actions.clearResolvedPending();
      changePage(nextPage);
    };
    window.addEventListener("hashchange", onPopOrHash);
    window.addEventListener("popstate", onPopOrHash);
    return () => {
      unsubscribe();
      window.removeEventListener("hashchange", onPopOrHash);
      window.removeEventListener("popstate", onPopOrHash);
    };
  }, [router, adapter.mode, actions.clearResolvedPending, changePage]);

  const selectPage = useCallback(
    (page: PortalPage) => {
      setTarget({});
      if (activePage === "workspace" && page !== "workspace") {
        actions.clearResolvedPending();
      }
      changePage(page);
      void router.navigate({ to: pageToRoutePath(page) as "/workspace" });
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [activePage, actions.clearResolvedPending, router, changePage]
  );

  // Resume pending /oauth or /pair?code=... automatically once PKCE sign-in completes.
  const returnHandledRef = useRef(false);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn || returnHandledRef.current) return;
    const pendingReturn = consumePendingAuthReturn();
    if (!pendingReturn) return;
    returnHandledRef.current = true;
    const parsed = new URL(pendingReturn, window.location.origin);
    const nextPage = routePathToPage(parsed.pathname);
    if (nextPage === "oauth" || nextPage === "pair") {
      window.history.replaceState(null, "", `${parsed.pathname}${parsed.search}`);
      changePage(nextPage);
    } else if (parsed.searchParams.has("focus") && !new URLSearchParams(window.location.search).has("focus")) {
      const url = new URL(window.location.href);
      url.searchParams.set("focus", parsed.searchParams.get("focus")!);
      window.history.replaceState(window.history.state, "", url);
    }
  }, [loading, snapshot.auth.requiresSignIn, changePage]);

  // Capture pending ?code=XXXX-XXXX if user lands signed out on /pair.
  useEffect(() => {
    if (adapter.mode !== "cloud") return;
    const codeParam = new URLSearchParams(window.location.search).get("code");
    if (activePage === "pair" && codeParam && isValidDeviceUserCode(normalizeDeviceUserCode(codeParam))) {
      savePendingDevicePairCode(codeParam);
      if (snapshot.auth.requiresSignIn) {
        savePendingAuthReturn(`${window.location.pathname}${window.location.search}`);
      }
    }
  }, [adapter.mode, activePage, snapshot.auth.requiresSignIn]);

  // Retire legacy loopback ?cli_pair=1 / ?cli_port=...&cli_state=... links with a clear upgrade notice.
  useEffect(() => {
    if (adapter.mode !== "cloud") return;
    if (!hasLegacyCliPairingQuery(window.location.search, window.location.hash)) return;
    clearLegacyCliPairingQuery();
    showToast({
      message: "Update the CLI and use the pairing command in Devices.",
      tone: "info",
    });
  }, [adapter.mode, showToast]);

  const markSetupWizardSeen = useCallback((accountId: string | null) => {
    if (!accountId) return;
    try {
      window.localStorage.setItem(`hansonhub.portal.onboarding.v1:${accountId}`, "1");
    } catch {
      // Ignore storage restrictions.
    }
  }, []);

  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn || activePage === "oauth" || activePage === "pair") {
      return;
    }
    const accountId = snapshot.account.id;
    if (!accountId || wizardCheckedAccountRef.current === accountId) return;
    wizardCheckedAccountRef.current = accountId;

    let seen = false;
    try {
      seen = window.localStorage.getItem(`hansonhub.portal.onboarding.v1:${accountId}`) === "1";
    } catch {
      seen = true;
    }
    if (seen) return;

    const needsSetup = snapshot.nodes.length === 0 && activePage === "workspace";
    if (needsSetup) setSetupWizardOpen(true);
    else markSetupWizardSeen(accountId);
  }, [
    loading,
    activePage,
    snapshot.auth.requiresSignIn,
    snapshot.account.id,
    snapshot.account.displayName,
    snapshot.nodes.length,
    snapshot.profiles.length,
    markSetupWizardSeen,
  ]);

  useEffect(() => {
    if (snapshot.auth.requiresSignIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        const el = event.target as HTMLElement | null;
        const tag = el?.tagName?.toLowerCase();
        const isEditable =
          tag === "input" || tag === "textarea" || tag === "select" || el?.isContentEditable === true;
        if (isEditable && !searchOpen) return;
        event.preventDefault();
        setDrawerOpen(false);
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [snapshot.auth.requiresSignIn, searchOpen]);

  const navigate: Navigate = (page, section, device, client) => {
    selectPage(page);
    setTarget({ section, device, client });
  };

  useEffect(() => {
    if (!target.section) return;
    const id = requestAnimationFrame(() => {
      const el = document.getElementById(target.section!);
      el?.scrollIntoView({ block: "start" });
      el?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [target, activePage]);

  const handleBrandClick = useCallback(() => {
    setDrawerOpen(false);
    if (snapshot.auth.requiresSignIn) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    selectPage("workspace");
  }, [snapshot.auth.requiresSignIn, selectPage]);

  const handleSelectWorkspaceTab = useCallback(
    (tab: "pending" | "reviewed") => {
      userTouchedTabRef.current = true;
      if (tab === "reviewed") actions.clearResolvedPending();
      setWorkspaceTab(tab);
    },
    [actions.clearResolvedPending]
  );

  const profileLookupIndex = useMemo(
    () => buildProfileLookupIndex(snapshot.profiles),
    [snapshot.profiles]
  );

  const countProfilePolicyPending = useCallback(
    (profileKey: string, ignoreResolved = false): number => {
      if (!profileKey) return 0;
      const resolveKey = (
        nodeId: string | null | undefined,
        profileId: string | null | undefined
      ): string | null => {
        const owner = resolveProfileFromIndex(profileLookupIndex, nodeId, profileId);
        return owner ? makeProfileKey(owner.nodeId, owner.id) : null;
      };
      const approvalCount = snapshot.approvals.filter(
        (a) =>
          a.status === "pending" &&
          isNotExpired(a.expiresAt) &&
          resolveKey(a.nodeId, a.profileId) === profileKey
      ).length;
      const proposalCount = snapshot.proposals.filter(
        (p) =>
          p.status === "pending" &&
          isNotExpired(p.expiresAt) &&
          (ignoreResolved || !actions.resolvedProposalIds.has(p.id)) &&
          resolveKey(p.nodeId, p.profileId) === profileKey
      ).length;
      return approvalCount + proposalCount;
    },
    [snapshot.approvals, snapshot.proposals, profileLookupIndex, actions.resolvedProposalIds]
  );

  const handleSelectProfileKey = useCallback(
    (key: string) => {
      manualProfileRef.current = true;
      if (key !== selectedProfileKey) {
        actions.clearResolvedPending();
        const nextPending = countProfilePolicyPending(key, true);
        setWorkspaceTab(nextPending > 0 ? "pending" : "reviewed");
      }
      setSelectedProfileKey(key);
    },
    [selectedProfileKey, actions.clearResolvedPending, countProfilePolicyPending]
  );

  const appliedPrefillRef = useRef<string | null>(null);
  useEffect(() => {
    if (!snapshot.auth.requiresSignIn) {
      appliedPrefillRef.current = null;
      return;
    }
    const nextPrefill = snapshot.auth.prefillEmail ?? null;
    if (nextPrefill && appliedPrefillRef.current !== nextPrefill) {
      appliedPrefillRef.current = nextPrefill;
      setEmailInput(nextPrefill);
    }
  }, [snapshot.auth.requiresSignIn, snapshot.auth.prefillEmail]);

  const derivedNotifications = useMemo(
    () =>
      derivePortalNotifications({
        approvals: snapshot.approvals,
        proposals: snapshot.proposals,
        settingProposals: snapshot.settingProposals,
        challenges: snapshot.challenges ?? [],
        profiles: snapshot.profiles,
        nodes: snapshot.nodes,
        status: snapshot.status,
        referenceVersion: typeof __HANSONHUB_VERSION__ === "string" ? __HANSONHUB_VERSION__ : snapshot.status.version,
        env: snapshot.auth.env,
        ownedDevicePairings: snapshot.ownedDevicePairings ?? [],
        vaultPluginProposals,
        resolvedProposalIds: actions.resolvedProposalIds,
        resolvedSettingIds: actions.resolvedSettingIds,
        resolvedChallengeIds,
        dismissedPairingIds,
        dismissedRecoverySignatures,
        dismissedAdvisoryIds,
        nowMs: nowTick,
      }),
    [
      snapshot.approvals,
      snapshot.proposals,
      snapshot.settingProposals,
      snapshot.challenges,
      snapshot.profiles,
      snapshot.nodes,
      snapshot.status,
      snapshot.auth.env,
      snapshot.ownedDevicePairings,
      vaultPluginProposals,
      actions.resolvedProposalIds,
      actions.resolvedSettingIds,
      resolvedChallengeIds,
      dismissedPairingIds,
      dismissedRecoverySignatures,
      dismissedAdvisoryIds,
      nowTick,
    ]
  );
  const unresolvedPendingCount = derivedNotifications.counts.total;

  useEffect(() => {
    if (snapshot.profiles.length === 0) {
      if (selectedProfileKey) setSelectedProfileKey("");
      manualProfileRef.current = false;
      return;
    }
    const stillExists = snapshot.profiles.some(
      (p) => makeProfileKey(p.nodeId, p.id) === selectedProfileKey
    );
    if (!stillExists) {
      manualProfileRef.current = false;
      setSelectedProfileKey(
        pickDefaultProfileKey(
          snapshot.profiles,
          snapshot.profileDomains,
          snapshot.policies,
          snapshot.proposals,
          snapshot.settingProposals,
          snapshot.approvals,
          snapshot.blockedOrigins
        )
      );
    }
  }, [
    snapshot.profiles,
    snapshot.profileDomains,
    snapshot.policies,
    snapshot.proposals,
    snapshot.settingProposals,
    snapshot.approvals,
    snapshot.blockedOrigins,
    selectedProfileKey,
  ]);

  const activeProfilePendingCount = useMemo(() => {
    void nowTick;
    return countProfilePolicyPending(selectedProfileKey);
  }, [countProfilePolicyPending, selectedProfileKey, nowTick]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title =
      !snapshot.auth.requiresSignIn && unresolvedPendingCount > 0
        ? `(${unresolvedPendingCount}) HansOnHub Control Portal`
        : "HansOnHub Control Portal";
  }, [snapshot.auth.requiresSignIn, unresolvedPendingCount]);

  const handleSearchJump = useCallback(
    (jump: WorkspaceJumpTarget) => {
      if (jump.profileKey) {
        manualProfileRef.current = true;
        setSelectedProfileKey(jump.profileKey);
      }
      userTouchedTabRef.current = true;
      if (jump.tab === "reviewed") actions.clearResolvedPending();
      setWorkspaceTab(jump.tab);
      selectPage("workspace");
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      setHighlightId(jump.focusId);
      highlightTimerRef.current = window.setTimeout(() => setHighlightId(null), 2200);
    },
    [actions.clearResolvedPending, selectPage]
  );

  const openVaultFocus = useCallback((focus: string) => {
    const [kind, device, provider, ...rest] = focus.split(":");
    if (kind !== "vault" || rest.length || !provider || !Object.hasOwn(providerLabels, provider) ||
        !snapshot.nodes.some(node => node.id === device)) return false;
    selectPage("account");
    setTarget({ section: "vault-detail-" + provider, device });
    return true;
  }, [selectPage, snapshot.nodes]);

  const prevNotificationIdsRef = useRef<Set<string> | null>(null);
  const seenVisibilityNoticeIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const notices = snapshot.visibilityNotices ?? [];
    const prev = seenVisibilityNoticeIdsRef.current;
    const nextIds = new Set(notices.map((n) => n.id));
    seenVisibilityNoticeIdsRef.current = nextIds;
    if (prev === null) return;
    const latest = pickLatestVisibilityNotice(notices, prev);
    if (latest) {
      showToast({ message: latest.message, tone: "info" });
    }
  }, [loading, snapshot.auth.requiresSignIn, snapshot.visibilityNotices, showToast]);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const prev = prevNotificationIdsRef.current;
    const nextSet = new Set(derivedNotifications.actionableIds);
    prevNotificationIdsRef.current = nextSet;
    // A successful hand-back or approval can resolve an alert before its toast times out.
    setToast(current => current?.notificationIds?.every(id => !nextSet.has(id)) ? null : current);
    if (prev === null) return;
    const alert = derivedNotifications.describeNewItems(prev);
    if (!alert) return;
    if (activePage !== "workspace" || workspaceTab !== "pending") {
      showToast({
        message: alert.message,
        notificationIds: [...nextSet].filter(id => !prev.has(id)),
        tone: alert.urgent ? "danger" : "info",
      });
    }
    if (browserAlertsEnabled && browserAlertsPermission === "granted") {
      fireBrowserNotification(alert.title, alert.message, {
        tag: alert.focusId ?? "hansonhub-alert",
        onClick: () => {
          if (alert.focusId && openVaultFocus(alert.focusId)) return;
          if (alert.focusId?.startsWith("device-pair:")) {
            selectPage("pair");
            return;
          }
          if (alert.focusId?.startsWith("takeover:")) {
            const takeover = parseTakeoverFocus(alert.focusId);
            selectPage("workspace");
            if (takeover) {
              setTarget({ takeover: takeover.profileId, device: takeover.nodeId, takeoverHandoffId: takeover.handoffId });
              return;
            }
          }
          if (alert.focusId) {
            const resolved = resolvePortalFocus(snapshot, alert.focusId);
            if (resolved) {
              handleSearchJump(resolved);
              return;
            }
            userTouchedTabRef.current = true;
            setWorkspaceTab("pending");
            selectPage("workspace");
            setHighlightId(alert.focusId);
            if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
            highlightTimerRef.current = window.setTimeout(() => setHighlightId(null), 2200);
            return;
          }
          userTouchedTabRef.current = true;
          setWorkspaceTab("pending");
          selectPage("workspace");
        },
      });
      playNotificationChime(alert.urgent);
    }
  }, [
    loading,
    snapshot,
    derivedNotifications,
    openVaultFocus,
    activePage,
    workspaceTab,
    showToast,
    browserAlertsEnabled,
    browserAlertsPermission,
    selectPage,
    handleSearchJump,
  ]);

  useEffect(() => {
    if (loading || userTouchedTabRef.current) return;
    if (activeProfilePendingCount > 0) setWorkspaceTab("pending");
    else if (actions.totalResolvedCount === 0) setWorkspaceTab("reviewed");
  }, [loading, activeProfilePendingCount, actions.totalResolvedCount]);

  const focusAttempts = useRef(0);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const url = new URL(window.location.href);
    const focus = url.searchParams.get("focus");
    if (focus === null) return;
    if (focus.startsWith("vault:")) {
      url.searchParams.delete("focus");
      window.history.replaceState(window.history.state, "", url);
      if (!openVaultFocus(focus)) showToast({ message: "Vault or device unavailable.", tone: "danger" });
      return;
    }
    if (focus.startsWith("takeover:") || focus.startsWith("controls:")) {
      const takeover = parseTakeoverFocus(focus);
      if (
        focus.startsWith("controls:") ||
        (takeover &&
          snapshot.profiles.filter(
            (p) => p.id === takeover.profileId && (!takeover.nodeId || p.nodeId === takeover.nodeId)
          ).length === 1)
      ) {
        url.searchParams.delete("focus");
        window.history.replaceState(window.history.state, "", url);
        selectPage("workspace");
        setTarget(
          takeover
            ? { takeover: takeover.profileId, device: takeover.nodeId, takeoverHandoffId: takeover.handoffId }
            : { section: "scope" }
        );
        return;
      }
    }
    if (focus.startsWith("add-site:")) {
      const review = resolveSiteReview(snapshot, focus.slice("add-site:".length));
      url.searchParams.delete("focus");
      window.history.replaceState(window.history.state, "", url);
      if (review) {
        selectPage("workspace");
        setAddSite(review);
      } else {
        showToast({
          message: "Check the device, client and existing site policies before adding access.",
          tone: "danger",
        });
      }
      return;
    }
    const resolvedFocus = resolvePortalFocus(snapshot, focus);
    if (!resolvedFocus && adapter.mode === "cloud" && ++focusAttempts.current < 4) return;
    url.searchParams.delete("focus");
    window.history.replaceState(window.history.state, "", url);
    if (resolvedFocus) handleSearchJump(resolvedFocus);
    else showToast({ message: "That request or site is no longer available.", tone: "danger" });
  }, [adapter, loading, snapshot, handleSearchJump, openVaultFocus, selectPage, showToast]);

  const resetIdentityUiState = useCallback(() => {
    actions.resetOptimisticState();
    setSelectedProfileKey("");
    manualProfileRef.current = false;
    userTouchedTabRef.current = false;
  }, [actions.resetOptimisticState]);

  const handlePasswordSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adapter.signInWithPassword) return;
    setAuthError(null);
    setSigningIn(true);
    try {
      await adapter.signInWithPassword(emailInput.trim(), passwordInput);
      setPasswordInput("");
      resetIdentityUiState();
      await refresh(true);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSwitchEnv = adapter.switchEnv
    ? (envKey: CloudEnvKey) => {
        if (envKey === snapshot.auth.env) return;
        // Each portal owns its own auth storage, CSP and runtime config.
        window.location.assign(portalHome(envKey));
      }
    : undefined;

  const handleSignOut = adapter.signOut
    ? () =>
        actions.runAction(async () => {
          await adapter.signOut?.();
        }, "Signed out")
    : undefined;

  const [refreshRun, setRefreshRun] = useState<PullToRefreshTriggerRun>({ id: 0, promise: null });
  const triggerManualRefresh = useCallback(() => {
    const promise = refreshPage();
    setRefreshRun((prev) => ({ id: prev.id + 1, promise }));
    return promise;
  }, [refreshPage]);

  const isAuthFlowRoute = activePage === "oauth" || activePage === "pair";
  const showSignIn = snapshot.auth.requiresSignIn && !loading && !isAuthFlowRoute;
  const handlePairRefresh = useCallback(() => {
    void refresh(true);
  }, [refresh]);

  const handleOpenDeviceFromPair = useCallback(
    (nodeId: string) => {
      void refresh(true);
      navigate("account", "devices", nodeId);
    },
    [refresh, navigate]
  );

  const handlePairDone = useCallback(() => {
    void refresh(true);
    selectPage("workspace");
  }, [refresh, selectPage]);

  const signInProps: SignInFormProps = {
    adapter,
    auth: snapshot.auth,
    emailInput,
    passwordInput,
    authError,
    signingIn,
    onEmailChange: setEmailInput,
    onPasswordChange: setPasswordInput,
    onSubmit: handlePasswordSignIn,
    onSwitchEnv: handleSwitchEnv,
    onCopy: actions.handleCopy,
  };

  return (
    <>
      <PortalShell
        adapter={adapter}
        snapshot={snapshot}
        resolvedTheme={resolvedTheme}
        themeMode={themeMode}
        onSelectTheme={setThemeMode}
        activePage={activePage}
        onSelectPage={selectPage}
        onBrandClick={handleBrandClick}
        pullToRefreshSlot={
          <PullToRefresh
            refreshing={refreshing}
            onRefresh={refreshPage}
            triggerRun={refreshRun}
          />
        }
        searchSlot={
          !snapshot.auth.requiresSignIn ? (
            <PortalSearchModal
              mode={adapter.mode}
              open={searchOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) setDrawerOpen(false);
                setSearchOpen(nextOpen);
              }}
              nodes={snapshot.nodes}
              profiles={snapshot.profiles}
              profileDomains={snapshot.profileDomains}
              policies={snapshot.policies}
              proposals={snapshot.proposals}
              settingProposals={snapshot.settingProposals}
              approvals={snapshot.approvals}
              blockedOrigins={snapshot.blockedOrigins}
              resolvedProposalIds={actions.resolvedProposalIds}
              resolvedSettingIds={actions.resolvedSettingIds}
              resolvedBlockedKeys={actions.resolvedBlockedKeys}
              optimisticSiteModes={actions.optimisticSiteModes}
              nowTick={nowTick}
              onSelectResult={handleSearchJump}
            />
          ) : undefined
        }
        pendingCount={unresolvedPendingCount}
        refreshing={refreshing}
        connectionError={connectionError}
        lastVerifiedAt={lastVerifiedAt}
        nowTick={nowTick}
        onRefresh={() => void triggerManualRefresh()}
        onSessionChange={() => void refresh(true)}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
        onCloseDrawer={() => setDrawerOpen(false)}
        onTogglePause={actions.handleTogglePause}
        onOpenConnectClient={() => setConnectModalOpen(true)}
        onSwitchEnv={handleSwitchEnv}
        onSignOut={handleSignOut}
        busy={actions.busy || Boolean(connectionError)}
        toast={toast}
      >
        {loading || (!lastVerifiedAt && connectionError) ? (
          <section className="loading-stage" aria-label="Loading control portal">
            <div className="skeleton-bar is-title" />
            <div className="skeleton-card" />
            <div className="skeleton-card is-short" />
          </section>
        ) : showSignIn ? (
          <Suspense
            fallback={
              <section className="loading-stage" aria-label="Loading sign in">
                <div className="skeleton-bar is-title" />
                <div className="skeleton-card" />
              </section>
            }
          >
            <LazySignInScreen {...signInProps} />
          </Suspense>
        ) : (
          <div ref={routeRoot} className="portal-route">
            <PortalRouteErrorBoundary resetKey={activePage}>
            <Suspense
              key={activePage}
              fallback={
                <section className="loading-stage" aria-label="Loading view">
                  <div className="skeleton-bar is-title" />
                  <div className="skeleton-card" />
                  <div className="skeleton-card is-short" />
                </section>
              }
            >
            {activePage === "oauth" && (
              <LazyOAuthConsentView
                adapter={adapter}
                nodes={snapshot.nodes}
                requiresSignIn={snapshot.auth.requiresSignIn}
                signInProps={signInProps}
                onCancelToWorkspace={() => selectPage("workspace")}
                onOpenPairDevice={() => selectPage("pair")}
              />
            )}

            {activePage === "pair" && (
              <LazyDevicePairView
                adapter={adapter}
                nodes={snapshot.nodes}
                initialCode={
                  typeof window !== "undefined"
                    ? new URLSearchParams(window.location.search).get("code") ?? undefined
                    : undefined
                }
                requiresSignIn={snapshot.auth.requiresSignIn}
                signInProps={signInProps}
                onRefresh={handlePairRefresh}
                onOpenDevice={handleOpenDeviceFromPair}
                onDone={handlePairDone}
              />
            )}

            {activePage === "workspace" && (
              <LazyWorkspaceView
                env={snapshot.auth.env}
                adapter={adapter}
                navigate={navigate}
                target={target}
                mode={adapter.mode}
                account={snapshot.account}
                status={snapshot.status}
                nodes={snapshot.nodes}
                profiles={snapshot.profiles}
                profileDomains={snapshot.profileDomains}
                clients={snapshot.clients}
                policies={snapshot.policies}
                approvals={snapshot.approvals}
                challenges={snapshot.challenges ?? []}
                proposals={snapshot.proposals}
                settingProposals={snapshot.settingProposals}
                blockedOrigins={snapshot.blockedOrigins}
                audit={snapshot.audit}
                auditCounts={snapshot.auditCounts}
                busy={actions.busy || Boolean(connectionError)}
                readOnly={Boolean(connectionError)}
                selectedProfileKey={selectedProfileKey}
                onSelectProfileKey={handleSelectProfileKey}
                activeTab={workspaceTab}
                onSelectTab={handleSelectWorkspaceTab}
                nowTick={nowTick}
                highlightId={highlightId}
                optimisticSiteModes={actions.optimisticSiteModes}
                rowSaveStates={actions.rowSaveStates}
                resolvedProposals={actions.resolvedProposals}
                resolvedSettings={actions.resolvedSettings}
                resolvedBlocked={actions.resolvedBlocked}
                decidingApprovals={actions.decidingApprovals}
                onClearResolved={actions.clearConfirmedNotifications}
                onSelectSiteMode={actions.handleSelectSiteMode}
                onCustomizeSite={actions.handleCustomizeSite}
                onDecideProposalTier={actions.handleDecideProposalTier}
                onDecideSettingProposal={actions.handleDecideSettingProposal}
                onDecideBlockedOrigin={actions.handleDecideBlockedOrigin}
                onDecideApproval={actions.handleDecideApproval}
                onOpenAddSite={(profileKey) => setAddSite({ key: profileKey })}
                onCreateLocalProfile={
                  adapter.createProfile
                    ? (name) =>
                        actions.runAction(async () => {
                          await adapter.createProfile?.(name);
                        }, `Created profile "${name}"`)
                    : undefined
                }
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onOpenAccount={() => selectPage("account")}
                onCopyCommand={actions.handleCopy}
                onRefresh={() => void refresh(true)}
                onNotify={(message, tone = "good") => showToast({ message, tone })}
                derivedNotifications={derivedNotifications}
                vaultPluginProposals={vaultPluginProposals}
                onVaultPluginProposalsChange={(items) => {
                  const kept = new Set(items.map((item) => item.id));
                  setDismissedPluginIds((prev) => {
                    const next = { ...prev };
                    for (const entry of snapshot.vaultPluginProposals ?? []) {
                      if (!kept.has(entry.id)) next[entry.id] = true;
                    }
                    return next;
                  });
                }}
                dismissedRecoverySignatures={dismissedRecoverySignatures}
                onDismissedRecoverySignaturesChange={setDismissedRecoverySignatures}
                dismissedAdvisoryIds={dismissedAdvisoryIds}
                onDismissedAdvisoryIdsChange={setDismissedAdvisoryIds}
                ownedDevicePairings={snapshot.ownedDevicePairings ?? []}
                onDismissOwnedPairing={(id) =>
                  setDismissedPairingIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }))
                }
                resolvedChallengeIds={resolvedChallengeIds}
                onChallengeResolved={(id) =>
                  setResolvedChallengeIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }))
                }
                browserAlertsEnabled={browserAlertsEnabled && browserAlertsPermission === "granted"}
                browserAlertsPermission={browserAlertsPermission}
                onToggleBrowserAlerts={() => void handleToggleBrowserAlerts()}
              />
            )}

            {activePage === "billing" && (
              <LazyUsageBillingView
                initialTier={target.section}
                mode={adapter.mode}
                status={snapshot.status}
                subscription={snapshot.subscription}
                waitlist={snapshot.waitlist}
                analytics={snapshot.usageAnalytics}
                audit={snapshot.audit}
                nodes={snapshot.nodes}
                clients={snapshot.clients}
                busy={actions.busy || Boolean(connectionError)}
                onUpgradeRelay={
                  adapter.openBillingCheckout
                    ? async () => {
                        actions.setBusy(true);
                        try {
                          const url = await adapter.openBillingCheckout?.();
                          if (url) window.location.assign(url);
                        } catch (err) {
                          showToast({
                            message: err instanceof Error ? err.message : "Could not open checkout.",
                            tone: "danger",
                          });
                        } finally {
                          actions.setBusy(false);
                        }
                      }
                    : undefined
                }
                onOpenStripePortal={
                  adapter.openBillingPortal
                    ? async () => {
                        actions.setBusy(true);
                        try {
                          const url = await adapter.openBillingPortal?.();
                          if (url) window.location.assign(url);
                        } catch (err) {
                          showToast({
                            message: err instanceof Error ? err.message : "Could not open billing portal.",
                            tone: "danger",
                          });
                        } finally {
                          actions.setBusy(false);
                        }
                      }
                    : undefined
                }
                onManageSubscription={adapter.manageSubscription ? actions.handleManageSubscription : undefined}
                onJoinWaitlist={
                  adapter.joinWaitlist
                    ? (tier) =>
                        actions.runAction(
                          async () => {
                            await adapter.joinWaitlist?.(tier);
                          },
                          `Joined ${tier === "cloud" ? "HansOn Cloud" : "HansOn Teams"} waitlist`
                        )
                    : undefined
                }
                onLeaveWaitlist={
                  adapter.leaveWaitlist
                    ? (tier) =>
                        actions.runAction(async () => {
                          await adapter.leaveWaitlist?.(tier);
                        }, "Removed from waitlist")
                    : undefined
                }
                onOpenWorkspace={() => selectPage("workspace")}
              />
            )}

            {activePage === "privacy" && (
              <LazyDataPrivacyView
                mode={adapter.mode}
                snapshot={snapshot}
                busy={actions.busy || Boolean(connectionError)}
                onToggleTelemetry={(enabled) =>
                  actions.runAction(
                    () => adapter.setTelemetryEnabled(enabled),
                    enabled ? "Telemetry enabled" : "Telemetry turned off"
                  )
                }
                onExportData={actions.handleExportData}
                onPurgeData={() =>
                  actions.runAction(
                    () => adapter.purgeOrResetData(),
                    adapter.mode === "cloud" ? "Cloud data wiped" : "Guest data reset"
                  )
                }
              />
            )}

            {activePage === "account" && (
              <LazyAccountView
                env={snapshot.auth.env}
                vaultProvider={target.section?.startsWith("vault-detail-") ? target.section.slice(13) : undefined}
                vaultDevice={target.device}
                refresh={async () => {
                  await refresh(true);
                }}
                adapter={adapter}
                profiles={snapshot.profiles}
                navigate={navigate}
                mode={adapter.mode}
                account={snapshot.account}
                status={snapshot.status}
                nodes={snapshot.nodes}
                clients={snapshot.clients}
                busy={actions.busy || Boolean(connectionError)}
                onSaveProfile={
                  adapter.updateAccountProfile
                    ? (input) =>
                        actions.runAction(async () => {
                          await adapter.updateAccountProfile?.(input);
                        }, "Account profile saved")
                    : undefined
                }
                onUpdatePassword={
                  adapter.updatePassword
                    ? (newPw) =>
                        actions.runAction(async () => {
                          await adapter.updatePassword?.(newPw);
                        }, "Password updated")
                    : undefined
                }
                onRevokeClient={(clientId, nodeId) =>
                  actions.runAction(() => adapter.revokeClient(clientId, nodeId), "AI client revoked")
                }
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onOpenSetupWizard={() => setSetupWizardOpen(true)}
                onCopy={actions.handleCopy}
                onSignOut={handleSignOut}
              />
            )}
            </Suspense>
            </PortalRouteErrorBoundary>
          </div>
        )}
      </PortalShell>

      {addSite !== null && (
        <Suspense fallback={null}>
          <LazyAddSitePolicy
            readOnly={Boolean(connectionError)}
            snapshot={snapshot}
            initial={addSite.key}
            review={addSite.site && addSite.client ? { site: addSite.site, client: addSite.client } : undefined}
            onClose={() => setAddSite(null)}
            save={(input) =>
              actions.runAction(
                async () => {
                  try {
                    await adapter.addReviewedSite(input);
                  } catch (err) {
                    await refresh();
                    throw err;
                  }
                },
                "Saved site policy",
                { rethrow: true }
              )
            }
          />
        </Suspense>
      )}

      {connectModalOpen && (
        <Suspense fallback={null}>
          <LazyConnectClientModal
            open={connectModalOpen}
            onClose={() => setConnectModalOpen(false)}
            mode={adapter.mode}
            endpoint={snapshot.status.endpoint}
            onCopy={actions.handleCopy}
            onCreateLocalClient={
              adapter.createClient
                ? async (name) => {
                    const res = await adapter.createClient?.(name);
                    await refresh();
                    showToast({ message: `Issued token for ${name}`, tone: "good" });
                    return res?.token;
                  }
                : undefined
            }
          />
        </Suspense>
      )}

      {setupWizardOpen && !connectModalOpen && activePage !== "oauth" && activePage !== "pair" && (
        <Suspense fallback={null}>
          <LazySetupWizardModal
            adapter={adapter}
            snapshot={snapshot}
            connect={() => setConnectModalOpen(true)}
            onCopy={actions.handleCopy}
            refresh={() => refresh(true)}
            close={() => {
              markSetupWizardSeen(snapshot.account.id);
              setSetupWizardOpen(false);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
