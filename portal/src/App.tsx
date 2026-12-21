import { resolveSiteReview } from "./utils/site-policy";
import { AddSitePolicy } from "./components/AddSitePolicy";
import { privacyCsv } from "./utils/privacy";
import { PortalFooter } from "./components/PortalFooter";
import type { Navigate } from "./types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyThemeMode, readStoredThemeMode, resolveTheme } from "./theme";
import type {
  CloudEnvKey,
  ControlState,
  PermissionTier,
  PortalAdapter,
  PortalBlockedOrigin,
  PortalOriginPolicy,
  PortalPage,
  PortalPolicyProposal,
  PortalSettingProposal,
  PortalSnapshot,
  PortalSubscriptionInfo,
  ThemeMode,
} from "./types";
import { formatAuthError, formatPortalError } from "./utils/errors";
import { initPortalHaptics } from "./utils/haptics";
import { initPortalMotion } from "./utils/motion";
import { snapshotsEqual } from "./utils/snapshot-diff";
import { deriveWildcardBaseOrigin } from "./utils/origin-scope";
import {
  getActiveHubClients,
  interactModeToTier,
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  makeSiteKey,
  pickDefaultProfileKey,
  resolveOwningProfileKey,
  resolvePortalFocus,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
  type WorkspaceJumpTarget,
} from "./utils/workspace";
import { BurgerMenu } from "./components/BurgerMenu";
import { CliPairingModal } from "./components/CliPairingModal";
import { PortalIcon } from "./components/Icons";
import { ConnectClientModal } from "./components/Modals";
import {
  clearPendingCliPairing,
  loadPendingCliPairing,
  type CliPairingParams,
} from "./utils/cli-pairing";
import { parseTakeoverFocus } from "./utils/takeover-target";
import { PortalHeader } from "./components/PortalHeader";
import { PortalSearchModal } from "./components/PortalSearchModal";
import type { SiteCustomizePayload } from "./components/ProfilePolicies";
import { SegmentedControl } from "./components/SegmentedControl";
import { SetupWizardModal } from "./components/SetupWizardModal";
import { AccountView } from "./views/AccountView";
import { DataPrivacyView } from "./views/DataPrivacyView";
import { UsageBillingView } from "./views/UsageBillingView";
import { WorkspaceView } from "./views/WorkspaceView";

interface ToastState {
  message: string;
  tone: "info" | "good" | "danger";
}

const VALID_PAGES: ReadonlyArray<PortalPage> = ["workspace", "billing", "privacy", "account"];

function readPageFromHash(): PortalPage {
  const hash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
  if (hash === "profiles" || hash === "policies") {
    return "workspace";
  }
  if (VALID_PAGES.includes(hash as PortalPage)) {
    return hash as PortalPage;
  }
  return "workspace";
}

function createInitialSnapshot(mode: PortalAdapter["mode"]): PortalSnapshot {
  return {
    status: {
      connected: false,
      mode,
      version: "0.0.0",
      endpoint: mode === "local" ? "http://localhost:4321/mcp" : "https://relay.hansonhub.dev/mcp",
      paused: false,
      telemetryEnabled: true,
      planTier: "free",
      maxActiveNodes: 1,
      maxProfilesPerNode: 2,
      monthlyCallsUsed: 0,
      monthlyCallCap: 1000,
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
      env: "prod",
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
    cascadeRules: [],
    approvals: [],
    proposals: [],
    settingProposals: [],
    blockedOrigins: [],
    audit: [],
  };
}

export function App({ adapter }: { adapter: PortalAdapter }) {
  const [snapshot, setSnapshot] = useState<PortalSnapshot>(() => createInitialSnapshot(adapter.mode));
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activePage, setActivePage] = useState<PortalPage>(() => readPageFromHash());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [toast, setToast] = useState<ToastState | null>(null);

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">(() =>
    resolveTheme(readStoredThemeMode())
  );

  // Workspace selection & tab state (preserved across 15s polling refreshes)
  const [selectedProfileKey, setSelectedProfileKey] = useState<string>("");
  const manualProfileRef = useRef(false);
  const [workspaceTab, setWorkspaceTab] = useState<"pending" | "reviewed">("reviewed");
  const userTouchedTabRef = useRef(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // Optimistic UI and deferred-removal maps
  const [optimisticSiteModes, setOptimisticSiteModes] = useState<
    Record<string, "allow" | "approve" | "deny">
  >({});
  const [rowSaveStates, setRowSaveStates] = useState<Record<string, "saving" | "saved">>({});
  const [resolvedProposals, setResolvedProposals] = useState<Record<string, ResolvedProposalEntry>>({});
  const [resolvedSettings, setResolvedSettings] = useState<Record<string, ResolvedSettingEntry>>({});
  const [resolvedBlocked, setResolvedBlocked] = useState<Record<string, ResolvedBlockedEntry>>({});
  const [decidingApprovals, setDecidingApprovals] = useState<Record<string, boolean>>({});

  // Per-key serialized save queues so rapid edits on one row never race or freeze other rows.
  const saveQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const saveTokensRef = useRef<Map<string, number>>(new Map());
  const savedBadgeTimersRef = useRef<Map<string, number>>(new Map());
  const refreshSeqRef = useRef(0);
  const refreshInFlightRef = useRef(false);
  const lastRefreshAtRef = useRef(0);
  const snapshotRef = useRef<PortalSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const [addSite, setAddSite] = useState<{ key: string; site?: string; client?: string } | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [cliPairing, setCliPairing] = useState<CliPairingParams | null>(() =>
    adapter.mode === "cloud" ? loadPendingCliPairing() : null
  );
  const wizardCheckedAccountRef = useRef<string | null>(null);

  useEffect(() => {
    initPortalHaptics();
  }, []);

  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const mainEl = document.querySelector<HTMLElement>(".portal-main");
    return initPortalMotion(mainEl);
  }, [activePage, loading, snapshot.auth.requiresSignIn, snapshot.profiles.length, snapshot.nodes.length]);

  const markSetupWizardSeen = useCallback((accountId: string | null) => {
    if (!accountId) return;
    try {
      window.localStorage.setItem(`hansonhub.portal.onboarding.v1:${accountId}`, "1");
    } catch {
      // Ignore storage restrictions.
    }
  }, []);

  /* Open Quick Setup once for brand-new cloud sign-ups without stalling established accounts. */
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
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

    const needsSetup =
      snapshot.nodes.length === 0 || snapshot.profiles.length === 0 || !snapshot.account.displayName.trim();
    if (needsSetup) {
      setSetupWizardOpen(true);
    } else {
      markSetupWizardSeen(accountId);
    }
  }, [
    adapter.mode,
    loading,
    snapshot.auth.requiresSignIn,
    snapshot.account.id,
    snapshot.account.displayName,
    snapshot.nodes.length,
    markSetupWizardSeen,
  ]);

  const showToast = useCallback((next: ToastState) => {
    setToast(next);
  }, []);

  const clearResolvedPending = useCallback(() => {
    setResolvedProposals({});
    setResolvedSettings({});
    setResolvedBlocked({});
  }, []);

  const clearConfirmedNotifications = useCallback(() => {
    if (!snapshot.status.connected) return;
    setResolvedProposals((prev) => Object.fromEntries(Object.entries(prev).filter(([id, entry]) =>
      entry.state !== "saved" || snapshot.proposals.some((item) => item.id === id && item.status === "pending")
    )));
    setResolvedSettings((prev) => Object.fromEntries(Object.entries(prev).filter(([id, entry]) =>
      entry.state !== "saved" || snapshot.settingProposals.some((item) => item.id === id && item.status === "pending")
    )));
  }, [snapshot.status.connected, snapshot.proposals, snapshot.settingProposals]);

  const setTransientSaved = useCallback((badgeKey: string) => {
    const existing = savedBadgeTimersRef.current.get(badgeKey);
    if (existing) window.clearTimeout(existing);
    setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saved" }));
    const timer = window.setTimeout(() => {
      savedBadgeTimersRef.current.delete(badgeKey);
      setRowSaveStates((prev) => {
        if (prev[badgeKey] !== "saved") return prev;
        const next = { ...prev };
        delete next[badgeKey];
        return next;
      });
    }, 2400);
    savedBadgeTimersRef.current.set(badgeKey, timer);
  }, []);

  /* Serialize async writes per logical key while leaving unrelated rows responsive. */
  const enqueueKeyedSave = useCallback((queueKey: string, task: (token: number) => Promise<void>): number => {
    const nextToken = (saveTokensRef.current.get(queueKey) ?? 0) + 1;
    saveTokensRef.current.set(queueKey, nextToken);
    const prevChain = saveQueuesRef.current.get(queueKey) ?? Promise.resolve();
    const nextChain = prevChain.catch(() => undefined).then(() => task(nextToken));
    saveQueuesRef.current.set(queueKey, nextChain);
    void nextChain.finally(() => {
      if (saveQueuesRef.current.get(queueKey) === nextChain) {
        saveQueuesRef.current.delete(queueKey);
      }
    });
    return nextToken;
  }, []);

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

  // Normalize legacy #profiles / #policies bookmarks cleanly to #workspace.
  useEffect(() => {
    const rawHash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
    if (rawHash === "profiles" || rawHash === "policies") {
      window.history.replaceState(null, "", "#workspace");
    }
    const onHashChange = () => {
      const nextPage = readPageFromHash();
      if (nextPage !== "workspace") {
        clearResolvedPending();
      }
      setActivePage(nextPage);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [clearResolvedPending]);

  // Global Cmd+K / Ctrl+K shortcut for unified workspace search.
  useEffect(() => {
    if (snapshot.auth.requiresSignIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        const isEditable =
          tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable === true;
        if (isEditable && !searchOpen) return;
        event.preventDefault();
        setDrawerOpen(false);
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [snapshot.auth.requiresSignIn, searchOpen]);

  const [target, setTarget] = useState<{
    section?: string;
    device?: string;
    client?: string;
    takeover?: string;
    takeoverHandoffId?: string;
  }>({});
  const selectPage = useCallback(
    (page: PortalPage) => {
      setTarget({});
      if (activePage === "workspace" && page !== "workspace") {
        clearResolvedPending();
      }
      setActivePage(page);
      if (window.location.hash !== `#${page}`) {
        window.history.replaceState(null, "", `#${page}`);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [activePage, clearResolvedPending]
  );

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
  }, [target]);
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
      if (tab === "reviewed") {
        clearResolvedPending();
      }
      setWorkspaceTab(tab);
    },
    [clearResolvedPending]
  );

  const resolvedProposalIds = useMemo(() => new Set(Object.keys(resolvedProposals)), [resolvedProposals]);
  const resolvedSettingIds = useMemo(() => new Set(Object.keys(resolvedSettings)), [resolvedSettings]);
  const resolvedBlockedKeys = useMemo(() => new Set(Object.keys(resolvedBlocked)), [resolvedBlocked]);
  const totalResolvedCount =
    Object.keys(resolvedProposals).length +
    Object.keys(resolvedSettings).length +
    Object.keys(resolvedBlocked).length;

  const countProfilePolicyPending = useCallback(
    (profileKey: string, ignoreResolved = false): number => {
      if (!profileKey) return 0;
      const approvalCount = snapshot.approvals.filter(
        (a) =>
          a.status === "pending" &&
          isNotExpired(a.expiresAt) &&
          resolveOwningProfileKey(snapshot.profiles, a.nodeId, a.profileId) === profileKey
      ).length;
      const proposalCount = snapshot.proposals.filter(
        (p) =>
          p.status === "pending" &&
          isNotExpired(p.expiresAt) &&
          (ignoreResolved || !resolvedProposalIds.has(p.id)) &&
          resolveOwningProfileKey(snapshot.profiles, p.nodeId, p.profileId) === profileKey
      ).length;
      return approvalCount + proposalCount;
    },
    [snapshot.approvals, snapshot.proposals, snapshot.profiles, resolvedProposalIds]
  );

  const handleSelectProfileKey = useCallback(
    (key: string) => {
      manualProfileRef.current = true;
      if (key !== selectedProfileKey) {
        clearResolvedPending();
        const nextPending = countProfilePolicyPending(key, true);
        setWorkspaceTab(nextPending > 0 ? "pending" : "reviewed");
      }
      setSelectedProfileKey(key);
    },
    [selectedProfileKey, clearResolvedPending, countProfilePolicyPending]
  );

  const refresh = useCallback(
    async (force = false) => {
      if (!force && refreshInFlightRef.current) {
        return;
      }
      const seq = ++refreshSeqRef.current;
      refreshInFlightRef.current = true;
      lastRefreshAtRef.current = Date.now();
      if (force) {
        setRefreshing(true);
      }
      try {
        const next = await adapter.loadSnapshot({ force });
        if (seq !== refreshSeqRef.current) return;
        if (force || !snapshotsEqual(snapshotRef.current, next)) {
          snapshotRef.current = next;
          setSnapshot(next);
          setNowTick(Date.now());
        }
      } catch (err) {
        if (seq !== refreshSeqRef.current) return;
        if (err instanceof Error && err.name === "StaleSessionError") return;
        showToast({
          message: formatPortalError(err),
          tone: "danger",
        });
      } finally {
        if (seq === refreshSeqRef.current) {
          refreshInFlightRef.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [adapter, showToast]
  );

  useEffect(() => {
    void refresh(true);
  }, [refresh]);

  /* Live 4s polling while visible plus immediate refresh on tab focus, visibility return, or reconnect. */
  useEffect(() => {
    if (snapshot.auth.requiresSignIn) return;
    const triggerImmediateRefresh = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefreshAtRef.current < 1_500) return;
      void refresh();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, 4_000);
    // Refresh relative timestamps quietly on a 30s cadence instead of re-rendering every 4s poll.
    const clockTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setNowTick(Date.now());
      }
    }, 30_000);
    document.addEventListener("visibilitychange", triggerImmediateRefresh);
    window.addEventListener("focus", triggerImmediateRefresh);
    window.addEventListener("online", triggerImmediateRefresh);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", triggerImmediateRefresh);
      window.removeEventListener("focus", triggerImmediateRefresh);
      window.removeEventListener("online", triggerImmediateRefresh);
    };
  }, [snapshot.auth.requiresSignIn, refresh]);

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

  const unresolvedPendingCount = useMemo(() => {
    void nowTick;
    const approvalCount = snapshot.approvals.filter(
      (a) => a.status === "pending" && isNotExpired(a.expiresAt)
    ).length;
    const proposalCount = snapshot.proposals.filter(
      (p) => p.status === "pending" && isNotExpired(p.expiresAt) && !resolvedProposalIds.has(p.id)
    ).length;
    const settingCount = snapshot.settingProposals.filter(
      (sp) => sp.status === "pending" && isNotExpired(sp.expiresAt) && !resolvedSettingIds.has(sp.id)
    ).length;
    return approvalCount + proposalCount + settingCount;
  }, [
    snapshot.approvals,
    snapshot.proposals,
    snapshot.settingProposals,
    resolvedProposalIds,
    resolvedSettingIds,
    nowTick,
  ]);

  /* Auto-select default profile once profiles load, while preserving any manual selection across refreshes. */
  useEffect(() => {
    if (snapshot.profiles.length === 0) {
      if (selectedProfileKey) setSelectedProfileKey("");
      manualProfileRef.current = false;
      return;
    }
    const stillExists = snapshot.profiles.some((p) => makeProfileKey(p.nodeId, p.id) === selectedProfileKey);
    if (!stillExists) {
      manualProfileRef.current = false;
      const defaultKey = pickDefaultProfileKey(
        snapshot.profiles,
        snapshot.profileDomains,
        snapshot.policies,
        snapshot.proposals,
        snapshot.settingProposals,
        snapshot.approvals,
        snapshot.blockedOrigins
      );
      setSelectedProfileKey(defaultKey);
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

  /* Notify immediately when a brand-new pending request arrives while browsing another tab or view. */
  const prevPendingCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const prev = prevPendingCountRef.current;
    prevPendingCountRef.current = unresolvedPendingCount;
    if (
      prev !== null &&
      unresolvedPendingCount > prev &&
      (activePage !== "workspace" || workspaceTab !== "pending")
    ) {
      const added = unresolvedPendingCount - prev;
      showToast({
        message: added === 1 ? "New request waiting in Pending" : `${added} new requests waiting in Pending`,
        tone: "info",
      });
    }
  }, [loading, snapshot.auth.requiresSignIn, unresolvedPendingCount, activePage, workspaceTab, showToast]);

  /* Auto-select Pending when the active profile has waiting items, otherwise Reviewed, until the user acts or switches tabs. */
  useEffect(() => {
    if (loading || userTouchedTabRef.current) return;
    if (activeProfilePendingCount > 0) {
      setWorkspaceTab("pending");
    } else if (totalResolvedCount === 0) {
      setWorkspaceTab("reviewed");
    }
  }, [loading, activeProfilePendingCount, totalResolvedCount]);

  const handleSearchJump = useCallback(
    (target: WorkspaceJumpTarget) => {
      if (target.profileKey) {
        manualProfileRef.current = true;
        setSelectedProfileKey(target.profileKey);
      }
      userTouchedTabRef.current = true;
      if (target.tab === "reviewed") {
        clearResolvedPending();
      }
      setWorkspaceTab(target.tab);
      setActivePage("workspace");
      if (window.location.hash !== "#workspace") {
        window.history.replaceState(null, "", "#workspace");
      }
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      setHighlightId(target.focusId);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightId(null);
      }, 2200);
    },
    [clearResolvedPending]
  );

  // A paired node can publish its proposal just after the first portal snapshot.
  const focusAttempts = useRef(0);
  useEffect(() => {
    if (loading || snapshot.auth.requiresSignIn) return;
    const url = new URL(window.location.href);
    const focus = url.searchParams.get("focus");
    if (focus === null) return;
    if (focus.startsWith("takeover:") || focus.startsWith("controls:")) {
      const takeover = parseTakeoverFocus(focus);
      if (focus.startsWith("controls:") || (takeover && snapshot.profiles.some((p) =>
        p.id === takeover.profileId && (!takeover.nodeId || p.nodeId === takeover.nodeId)))) {
        url.searchParams.delete("focus");
        window.history.replaceState(window.history.state, "", url);
        selectPage("workspace");
        setTarget(takeover
          ? { takeover: takeover.profileId, device: takeover.nodeId, takeoverHandoffId: takeover.handoffId }
          : { section: "scope" });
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
      } else showToast({ message: "Check the device, client and existing site policies before adding access.", tone: "danger" });
      return;
    }
    const target = resolvePortalFocus(snapshot, focus);
    if (!target && adapter.mode === "cloud" && ++focusAttempts.current < 4) return;
    url.searchParams.delete("focus");
    window.history.replaceState(window.history.state, "", url);
    if (target) handleSearchJump(target);
    else showToast({ message: "That request or site is no longer available.", tone: "danger" });
  }, [adapter, loading, snapshot, handleSearchJump, showToast]);

  const runAction = useCallback(
    async (work: () => Promise<void>, successMessage?: string, options?: { rethrow?: boolean }) => {
      setBusy(true);
      try {
        await work();
        await refresh();
        if (successMessage) {
          showToast({ message: successMessage, tone: "good" });
        }
      } catch (err) {
        if (options?.rethrow) {
          throw err;
        }
        showToast({
          message: formatPortalError(err),
          tone: "danger",
        });
      } finally {
        setBusy(false);
      }
    },
    [refresh, showToast]
  );

  const handleCopy = useCallback(
    (text: string, label: string) => {
      if (!navigator.clipboard) {
        showToast({ message: `${label}: ${text}`, tone: "info" });
        return;
      }
      navigator.clipboard
        .writeText(text)
        .then(() => showToast({ message: `Copied ${label}`, tone: "good" }))
        .catch(() => showToast({ message: "Could not access clipboard", tone: "danger" }));
    },
    [showToast]
  );

  /* Reset stale identity-specific UI state whenever signing in or switching environments (HH-46). */
  const resetIdentityUiState = useCallback(() => {
    clearResolvedPending();
    setOptimisticSiteModes({});
    setRowSaveStates({});
    setSelectedProfileKey("");
    manualProfileRef.current = false;
    userTouchedTabRef.current = false;
  }, [clearResolvedPending]);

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

  /* Optimistic, per-row serialized site permission save fanning across all Hub-grouped clients cleanly. */
  const handleSelectSiteMode = useCallback(
    (params: {
      profileId: string;
      origin: string;
      interactMode: "allow" | "approve" | "deny";
      nodeId?: string;
      clientId?: string;
      clientIds?: string[];
      policies?: PortalOriginPolicy[];
      actionRules?: Record<string, PermissionTier>;
      existingPolicyId?: string;
    }) => {
      const activeHubClients = getActiveHubClients(snapshot.clients, params.nodeId);
      const targetClientIds =
        params.clientIds && params.clientIds.length > 0
          ? params.clientIds
          : params.clientId
            ? [params.clientId]
            : activeHubClients.length > 0
              ? activeHubClients.map((c) => c.id)
              : ["default"];

      const siteKey = makeSiteKey(params.nodeId, params.profileId, params.origin);
      const badgeKey = `site:${siteKey}`;
      const queueKey = `policy::${siteKey}`;

      setOptimisticSiteModes((prev) => ({ ...prev, [siteKey]: params.interactMode }));
      setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saving" }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          await Promise.all(
            targetClientIds.map((cid) => {
              const matched = params.policies?.find((p) => p.clientId === cid);
              return adapter.updatePolicyTier({
                clientId: cid,
                profileId: params.profileId,
                origin: params.origin,
                interactMode: params.interactMode,
                actionRules: params.actionRules ?? matched?.actionRules,
                nodeId: params.nodeId,
                existingPolicyId:
                  matched?.id ?? (cid === params.clientId ? params.existingPolicyId : undefined),
              });
            })
          );
          if (saveTokensRef.current.get(queueKey) === token) {
            setTransientSaved(badgeKey);
            void refresh().then(() => {
              if (saveTokensRef.current.get(queueKey) === token) {
                setOptimisticSiteModes((prev) => {
                  if (!(siteKey in prev)) return prev;
                  const next = { ...prev };
                  delete next[siteKey];
                  return next;
                });
              }
            });
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setOptimisticSiteModes((prev) => {
              const next = { ...prev };
              delete next[siteKey];
              return next;
            });
            setRowSaveStates((prev) => {
              const next = { ...prev };
              delete next[badgeKey];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.clients, enqueueKeyedSave, setTransientSaved, refresh, showToast]
  );

  /* Customize capabilities, AI client opt-outs, or exact <-> wildcard domain scope for a grouped site row. */
  const handleCustomizeSite = useCallback(
    (payload: SiteCustomizePayload) => {
      const { row } = payload;
      const siteKey = row.key;
      const badgeKey = `site:${siteKey}`;
      const queueKey = `policy::${siteKey}`;
      const activeHubClients = getActiveHubClients(snapshot.clients, row.nodeId);
      const targetClientIds =
        row.clientIds.length > 0
          ? row.clientIds
          : activeHubClients.length > 0
            ? activeHubClients.map((c) => c.id)
            : ["default"];

      setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saving" }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          if (payload.kind === "revoke-agent") {
            await Promise.all(
              row.policies.filter((p) => p.grantedBy === "agent").map((p) => adapter.revokePolicy(p.id))
            );
          } else if (payload.kind === "capabilities" && payload.capabilityPatch) {
            // Patch only the toggled capability categories on each client policy while preserving its own base mode & exceptions (HH-43).
            const patch = payload.capabilityPatch;
            await Promise.all(
              targetClientIds.map((cid) => {
                const matched = row.policies.find((p) => p.clientId === cid);
                const clientMode: "allow" | "approve" | "deny" = matched
                  ? matched.readAllowed === false
                    ? "deny"
                    : matched.interactMode
                  : row.interactMode;
                const nextRules: Record<string, PermissionTier> = {
                  ...(matched?.actionRules ?? {}),
                };
                for (const [cat, val] of Object.entries(patch)) {
                  if (val === null) {
                    delete nextRules[cat];
                  } else {
                    nextRules[cat] = val;
                  }
                }
                return adapter.updatePolicyTier({
                  clientId: cid,
                  profileId: row.profileId,
                  origin: row.origin,
                  interactMode: clientMode,
                  actionRules: nextRules,
                  nodeId: row.nodeId,
                  existingPolicyId: matched?.id,
                });
              })
            );
          } else if (payload.kind === "client" && payload.clientId) {
            if (payload.clientEnabled) {
              await adapter.grantOrigin({
                clientId: payload.clientId,
                profileId: row.profileId,
                origin: row.origin,
                interactMode: row.interactMode,
                actionRules: row.actionRules,
                nodeId: row.nodeId,
              });
            } else {
              const existing = row.policies.find((p) => p.clientId === payload.clientId);
              if (existing) {
                await adapter.revokePolicy(existing.id);
              }
            }
          } else if (payload.kind === "scope" && payload.targetOrigin) {
            await adapter.convertPolicyScope({
              nodeId: row.nodeId,
              profileId: row.profileId,
              fromOrigin: row.origin,
              toOrigin: payload.targetOrigin,
              clientIds: targetClientIds,
            });
          }

          if (saveTokensRef.current.get(queueKey) === token) {
            setTransientSaved(badgeKey);
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setRowSaveStates((prev) => {
              const next = { ...prev };
              delete next[badgeKey];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.clients, enqueueKeyedSave, setTransientSaved, refresh, showToast]
  );

  /* Optimistic, deferred-removal decision on Site Policy Proposals with optional wildcard & Hub-wide propagation. */
  const handleDecideProposalTier = useCallback(
    (
      proposal: PortalPolicyProposal,
      mode: "allow" | "approve" | "deny",
      options?: { useWildcard?: boolean }
    ) => {
      const wasAlreadyResolved = Boolean(resolvedProposals[proposal.id]);
      if (wasAlreadyResolved && proposal.actionCategory != null) {
        return;
      }
      userTouchedTabRef.current = true;
      const queueKey = `proposal::${proposal.id}`;
      const decision: "approved" | "denied" = mode === "deny" ? "denied" : "approved";
      const grantedTier: PermissionTier = interactModeToTier(mode);
      const wildcardOrigin =
        options?.useWildcard && proposal.actionCategory == null
          ? deriveWildcardBaseOrigin(proposal.origin)
          : null;

      setResolvedProposals((prev) => ({
        ...prev,
        [proposal.id]: { item: proposal, mode, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          if (adapter.mode === "local" && wasAlreadyResolved) {
            const targetOrigin = wildcardOrigin ?? proposal.origin;
            const existingPolicy = snapshot.policies.find(
              (p) =>
                !p.revokedAt &&
                p.clientId === proposal.clientId &&
                p.profileId === proposal.profileId &&
                p.origin === targetOrigin &&
                (!proposal.nodeId || !p.nodeId || p.nodeId === proposal.nodeId)
            );
            await adapter.updatePolicyTier({
              clientId: proposal.clientId,
              profileId: proposal.profileId,
              origin: targetOrigin,
              interactMode: mode,
              nodeId: proposal.nodeId ?? undefined,
              existingPolicyId: existingPolicy?.id,
            });
          } else {
            await adapter.decideProposal(proposal.id, decision, grantedTier);
            // Keep decisions strictly scoped to the requesting client; only grant wildcard when explicitly opted in (HH-42).
            if (wildcardOrigin && proposal.actionCategory == null) {
              await adapter.grantOrigin({
                clientId: proposal.clientId,
                profileId: proposal.profileId,
                origin: wildcardOrigin,
                interactMode: mode,
                nodeId: proposal.nodeId ?? undefined,
              });
            }
          }

          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedProposals((prev) => {
              const current = prev[proposal.id];
              if (!current) return prev;
              return { ...prev, [proposal.id]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedProposals((prev) => {
              const next = { ...prev };
              delete next[proposal.id];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.clients, snapshot.policies, resolvedProposals, enqueueKeyedSave, refresh, showToast]
  );

  /* Optimistic, deferred-removal decision on Setting Proposals (autoLaunch, stagingEnabled, keepAwake, telemetry_enabled). */
  const handleDecideSettingProposal = useCallback(
    (proposal: PortalSettingProposal, decision: "approved" | "denied") => {
      userTouchedTabRef.current = true;
      const queueKey = `setting::${proposal.id}`;

      setResolvedSettings((prev) => ({
        ...prev,
        [proposal.id]: { item: proposal, decision, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          // Keep setting proposal decisions strictly within their requested scope without implicit bulk writes (HH-42).
          await adapter.decideSettingProposal(proposal.id, decision);
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedSettings((prev) => {
              const current = prev[proposal.id];
              if (!current) return prev;
              return { ...prev, [proposal.id]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedSettings((prev) => {
              const next = { ...prev };
              delete next[proposal.id];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, enqueueKeyedSave, refresh, showToast]
  );

  /* Optimistic, deferred-removal Auto/Ask/Deny decision on Blocked Origin Suggestions. */
  const handleDecideBlockedOrigin = useCallback(
    (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => {
      userTouchedTabRef.current = true;
      const key = makeBlockedKey(item);
      const queueKey = `blocked::${key}`;

      setResolvedBlocked((prev) => ({
        ...prev,
        [key]: { item, mode, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          const resources = (item.resourceTypes ?? []).filter(
            (r): r is "image" | "stylesheet" | "font" | "script" | "xhr" | "fetch" =>
              ["image", "stylesheet", "font", "script", "xhr", "fetch"].includes(r)
          );
          if (resources.length && !item.resourceTypes?.includes("document") && item.nodeId) {
            if (!adapter.saveControls) throw new Error("Device controls unavailable.");
            const state: ControlState = (await adapter.readControls?.(item.nodeId)) ?? {
              revision: 0,
              controls: {
                hub: {},
                node: {},
                advanced: [],
                grants: [],
                profiles: Object.fromEntries(
                  snapshot.profiles
                    .filter((p) => p.nodeId === item.nodeId)
                    .map((p) => [p.id, { autoLaunch: !!p.autoLaunch, stagingEnabled: !!p.stagingEnabled }])
                ),
              },
            };
            const existing = (state.controls.companions ?? []).filter(
              (c) =>
                c.clientId !== item.clientId || c.profileId !== item.profileId || c.origin !== item.origin
            );
            if (mode !== "deny")
              existing.push({
                clientId: item.clientId,
                profileId: item.profileId,
                origin: item.origin,
                resources,
              });
            await adapter.saveControls(item.nodeId, {
              ...state,
              controls: { ...state.controls, companions: existing },
            });
          } else
            await adapter.grantOrigin({
              clientId: item.clientId,
              profileId: item.profileId,
              origin: item.origin,
              interactMode: mode,
              nodeId: item.nodeId,
            });
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedBlocked((prev) => {
              const current = prev[key];
              if (!current) return prev;
              return { ...prev, [key]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedBlocked((prev) => {
              const next = { ...prev };
              delete next[key];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, enqueueKeyedSave, refresh, showToast, snapshot.profiles]
  );

  /* Live write approvals are final once executed and never offer Undo. */
  const handleDecideApproval = useCallback(
    async (approvalId: string, decision: "approved" | "denied", remember?: boolean) => {
      userTouchedTabRef.current = true;
      setDecidingApprovals((prev) => ({ ...prev, [approvalId]: true }));
      try {
        await adapter.decideApproval(approvalId, decision, remember);
        await refresh();
        showToast({
          message: remember
            ? "Workflow remembered"
            : decision === "approved"
              ? "Write approved once"
              : "Write denied",
          tone: "good",
        });
      } catch (err) {
        showToast({ message: formatPortalError(err), tone: "danger" });
        void refresh();
      } finally {
        setDecidingApprovals((prev) => {
          const next = { ...prev };
          delete next[approvalId];
          return next;
        });
      }
    },
    [adapter, refresh, showToast]
  );

  const handleTogglePause = useCallback(() => {
    void runAction(
      () => adapter.setPaused(!snapshot.status.paused),
      snapshot.status.paused ? "Resumed all devices" : "Paused all devices"
    );
  }, [adapter, snapshot.status.paused, runAction]);

  const handleExportData = async (format: "json" | "csv") => {
    setBusy(true);
    try {
      const payload = await adapter.exportPrivacyData();
      const blob = new Blob([format === "csv" ? privacyCsv(payload) : JSON.stringify(payload, null, 2)], {
        type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `hansonhub-export-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast({ message: "Exported privacy bundle", tone: "good" });
    } catch (err) {
      showToast({ message: formatPortalError(err), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const handleManageSubscription = async (input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }): Promise<PortalSubscriptionInfo | undefined> => {
    if (!adapter.manageSubscription) return undefined;
    setBusy(true);
    try {
      const updated = await adapter.manageSubscription(input);
      await refresh();
      if (input.action === "resume") {
        showToast({ message: "HansOn Relay plan resumed", tone: "good" });
      }
      return updated;
    } finally {
      setBusy(false);
    }
  };

  const showSignIn = snapshot.auth.requiresSignIn && !loading;

  return (
    <div className="portal-shell">
      <PortalHeader
        mode={adapter.mode}
        env={snapshot.auth.env}
        resolvedTheme={resolvedTheme}
        requiresSignIn={snapshot.auth.requiresSignIn}
        activePage={activePage}
        onSelectPage={selectPage}
        onBrandClick={handleBrandClick}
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
              resolvedProposalIds={resolvedProposalIds}
              resolvedSettingIds={resolvedSettingIds}
              resolvedBlockedKeys={resolvedBlockedKeys}
              optimisticSiteModes={optimisticSiteModes}
              nowTick={nowTick}
              onSelectResult={handleSearchJump}
            />
          ) : undefined
        }
        status={snapshot.status}
        nodes={snapshot.nodes}
        pendingCount={unresolvedPendingCount}
        refreshing={refreshing}
        onRefresh={() => void refresh(true)}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
      />

      <BurgerMenu
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        mode={adapter.mode}
        requiresSignIn={snapshot.auth.requiresSignIn}
        activePage={activePage}
        onSelectPage={selectPage}
        account={snapshot.account}
        status={snapshot.status}
        pendingCount={unresolvedPendingCount}
        themeMode={themeMode}
        onSelectTheme={setThemeMode}
        env={snapshot.auth.env}
        onSwitchEnv={
          adapter.switchEnv
            ? (envKey: CloudEnvKey) => {
                adapter.switchEnv?.(envKey);
                resetIdentityUiState();
                void refresh(true);
              }
            : undefined
        }
        onTogglePause={handleTogglePause}
        onRefresh={() => void refresh(true)}
        onOpenConnectClient={() => setConnectModalOpen(true)}
        onSignOut={
          adapter.signOut
            ? () =>
                void runAction(async () => {
                  await adapter.signOut?.();
                }, "Signed out")
            : undefined
        }
        busy={busy}
      />

      <main className="portal-main">
        {loading ? (
          <section className="loading-stage" aria-label="Loading control portal">
            <div className="skeleton-bar is-title" />
            <div className="skeleton-card" />
            <div className="skeleton-card is-short" />
          </section>
        ) : showSignIn ? (
          <section className="signin-stage">
            <div className="panel-card signin-card hoh-hero-grid">
              <div className="signin-brand-row">
                <h1 className="signin-title">Sign in to HansOnHub</h1>
                <p className="card-sub">Open your Control Portal.</p>
              </div>

              {authError && <div className="inline-alert is-danger">{authError}</div>}

              <div className="oauth-stack">
                {snapshot.auth.googleEnabled && adapter.startOAuth && (
                  <button
                    type="button"
                    className="btn-primary oauth-btn"
                    onClick={() => adapter.startOAuth?.("google")}
                  >
                    <PortalIcon name="google" size={16} />
                    <span>Continue with Google</span>
                  </button>
                )}
                {snapshot.auth.githubEnabled && adapter.startOAuth && (
                  <button
                    type="button"
                    className="btn-secondary oauth-btn"
                    onClick={() => adapter.startOAuth?.("github")}
                  >
                    <PortalIcon name="github" size={16} />
                    <span>Continue with GitHub</span>
                  </button>
                )}
              </div>

              <div className="divider-label">
                <span>Or use email</span>
              </div>

              <form className="form-stack" onSubmit={handlePasswordSignIn}>
                <label className="field-group">
                  <span className="field-label">Email</span>
                  <input
                    className="text-input"
                    type="email"
                    autoComplete="email"
                    required
                    placeholder="you@domain.com"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Password</span>
                  <input
                    className="text-input"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                  />
                </label>

                <button type="submit" className="btn-secondary" disabled={signingIn}>
                  <PortalIcon name="mail" size={15} />
                  <span>{signingIn ? "Signing in..." : "Sign in"}</span>
                </button>
              </form>
              <p className="card-sub">Website sign-ins are separate and happen on your device.</p>

              {adapter.switchEnv &&
                typeof window !== "undefined" &&
                window.location.hostname.toLowerCase() !== "hansonhub.dev" && (
                  <div className="env-switch-row">
                    <span className="field-label">Environment</span>
                    <SegmentedControl
                      className="compact-seg"
                      ariaLabel="Select cloud environment"
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
                      value={snapshot.auth.env}
                      onChange={(envKey) => {
                        adapter.switchEnv?.(envKey);
                        void refresh(true);
                      }}
                      options={[
                        { value: "prod", label: "Prod", tone: "accent" },
                        { value: "qa", label: "QA", tone: "approve" },
                      ]}
                    />
                  </div>
                )}
            </div>
          </section>
        ) : (
          <div key={activePage} className="page-transition">
            {activePage === "workspace" && (
              <WorkspaceView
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
                cascadeRules={snapshot.cascadeRules}
                approvals={snapshot.approvals}
                challenges={snapshot.challenges ?? []}
                proposals={snapshot.proposals}
                settingProposals={snapshot.settingProposals}
                blockedOrigins={snapshot.blockedOrigins}
                audit={snapshot.audit}
                busy={busy}
                selectedProfileKey={selectedProfileKey}
                onSelectProfileKey={handleSelectProfileKey}
                activeTab={workspaceTab}
                onSelectTab={handleSelectWorkspaceTab}
                nowTick={nowTick}
                highlightId={highlightId}
                optimisticSiteModes={optimisticSiteModes}
                rowSaveStates={rowSaveStates}
                resolvedProposals={resolvedProposals}
                resolvedSettings={resolvedSettings}
                resolvedBlocked={resolvedBlocked}
                decidingApprovals={decidingApprovals}
                onClearResolved={clearConfirmedNotifications}
                onSelectSiteMode={handleSelectSiteMode}
                onCustomizeSite={handleCustomizeSite}
                onDecideProposalTier={handleDecideProposalTier}
                onDecideSettingProposal={handleDecideSettingProposal}
                onDecideBlockedOrigin={handleDecideBlockedOrigin}
                onDecideApproval={handleDecideApproval}
                onOpenAddSite={(profileKey) => setAddSite({ key: profileKey })}
                onCreateLocalProfile={
                  adapter.createProfile
                    ? (name) =>
                        runAction(async () => {
                          await adapter.createProfile?.(name);
                        }, `Created profile "${name}"`)
                    : undefined
                }
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onOpenAccount={() => selectPage("account")}
                onCopyCommand={handleCopy}
                onRefresh={() => void refresh(true)}
              />
            )}

            {activePage === "billing" && (
              <UsageBillingView
                initialTier={target.section}
                mode={adapter.mode}
                status={snapshot.status}
                subscription={snapshot.subscription}
                waitlist={snapshot.waitlist}
                analytics={snapshot.usageAnalytics}
                nodes={snapshot.nodes}
                clients={snapshot.clients}
                busy={busy}
                onUpgradeRelay={
                  adapter.openBillingCheckout
                    ? async () => {
                        setBusy(true);
                        try {
                          const url = await adapter.openBillingCheckout?.();
                          if (url) {
                            window.location.assign(url);
                          }
                        } catch (err) {
                          showToast({
                            message: formatPortalError(err),
                            tone: "danger",
                          });
                        } finally {
                          setBusy(false);
                        }
                      }
                    : undefined
                }
                onOpenStripePortal={
                  adapter.openBillingPortal
                    ? async () => {
                        setBusy(true);
                        try {
                          const url = await adapter.openBillingPortal?.();
                          if (url) {
                            window.location.assign(url);
                          }
                        } catch (err) {
                          showToast({
                            message: formatPortalError(err),
                            tone: "danger",
                          });
                        } finally {
                          setBusy(false);
                        }
                      }
                    : undefined
                }
                onManageSubscription={adapter.manageSubscription ? handleManageSubscription : undefined}
                onJoinWaitlist={
                  adapter.joinWaitlist
                    ? (tier) =>
                        runAction(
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
                        runAction(async () => {
                          await adapter.leaveWaitlist?.(tier);
                        }, "Removed from waitlist")
                    : undefined
                }
                onCopyCommand={handleCopy}
                onOpenWorkspace={() => selectPage("workspace")}
              />
            )}

            {activePage === "privacy" && (
              <DataPrivacyView
                mode={adapter.mode}
                snapshot={snapshot}
                busy={busy}
                onToggleTelemetry={(enabled) =>
                  runAction(
                    () => adapter.setTelemetryEnabled(enabled),
                    enabled ? "Telemetry enabled" : "Telemetry turned off"
                  )
                }
                onExportData={handleExportData}
                onPurgeData={() =>
                  runAction(
                    () => adapter.purgeOrResetData(),
                    adapter.mode === "cloud" ? "Cloud data wiped" : "Guest data reset"
                  )
                }
              />
            )}

            {activePage === "account" && (
              <AccountView
                refresh={async () => { await refresh(true); }}
                adapter={adapter}
                profiles={snapshot.profiles}
                navigate={navigate}
                mode={adapter.mode}
                account={snapshot.account}
                status={snapshot.status}
                nodes={snapshot.nodes}
                clients={snapshot.clients}
                busy={busy}
                onSaveProfile={
                  adapter.updateAccountProfile
                    ? (input) =>
                        runAction(async () => {
                          await adapter.updateAccountProfile?.(input);
                        }, "Account profile saved")
                    : undefined
                }
                onUpdatePassword={
                  adapter.updatePassword
                    ? (newPw) =>
                        runAction(async () => {
                          await adapter.updatePassword?.(newPw);
                        }, "Password updated")
                    : undefined
                }
                onRevokeClient={(clientId, nodeId) =>
                  runAction(() => adapter.revokeClient(clientId, nodeId), "AI client revoked")
                }
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onOpenSetupWizard={() => setSetupWizardOpen(true)}
                onCopy={handleCopy}
                onSignOut={
                  adapter.signOut
                    ? () =>
                        runAction(async () => {
                          await adapter.signOut?.();
                        }, "Signed out")
                    : undefined
                }
              />
            )}
          </div>
        )}
      </main>
      <PortalFooter version={snapshot.status.version} />

      {addSite !== null && (
        <AddSitePolicy
          snapshot={snapshot}
          initial={addSite.key}
          review={addSite.site && addSite.client ? { site: addSite.site, client: addSite.client } : undefined}
          onClose={() => setAddSite(null)}
          save={(input) =>
            runAction(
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
      )}

      <ConnectClientModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        mode={adapter.mode}
        endpoint={snapshot.status.endpoint}
        onCopy={handleCopy}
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

      {cliPairing && adapter.mode === "cloud" && adapter.pairCliDevice && !snapshot.auth.requiresSignIn && (
        <CliPairingModal
          params={cliPairing}
          onPair={async (input) => {
            const res = await adapter.pairCliDevice!(input);
            clearPendingCliPairing();
            await refresh(true);
            showToast({ message: `Paired ${res.nodeId}`, tone: "good" });
            return res;
          }}
          onClose={() => {
            clearPendingCliPairing();
            setCliPairing(null);
          }}
        />
      )}

      {setupWizardOpen && !connectModalOpen && !cliPairing && (
        <SetupWizardModal
          adapter={adapter}
          snapshot={snapshot}
          connect={() => setConnectModalOpen(true)}
          onCopy={handleCopy}
          refresh={() => refresh(true)}
          close={() => {
            markSetupWizardSeen(snapshot.account.id);
            setSetupWizardOpen(false);
          }}
        />
      )}

      {toast && (
        <div className={`toast-bar is-${toast.tone}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
