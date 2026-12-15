import { useCallback, useEffect, useState } from "react";
import { applyThemeMode, readStoredThemeMode, resolveTheme } from "./theme";
import type {
  CascadeLevel,
  ClientScopeMode,
  CloudEnvKey,
  PermissionTier,
  PortalAdapter,
  PortalBlockedOrigin,
  PortalPage,
  PortalSnapshot,
  PortalSubscriptionInfo,
  ThemeMode,
} from "./types";
import { BrandLogo } from "./components/BrandLogo";
import { BurgerMenu } from "./components/BurgerMenu";
import { PortalIcon } from "./components/Icons";
import { AddCascadeRuleModal, AddSiteModal, ConnectClientModal } from "./components/Modals";
import { PortalHeader } from "./components/PortalHeader";
import { SegmentedControl } from "./components/SegmentedControl";
import { AccountView } from "./views/AccountView";
import { DataPrivacyView } from "./views/DataPrivacyView";
import { PoliciesView } from "./views/PoliciesView";
import { ProfilesView } from "./views/ProfilesView";
import { UsageBillingView } from "./views/UsageBillingView";

interface ToastState {
  message: string;
  tone: "info" | "good" | "danger";
  undoLabel?: string;
  onUndo?: () => Promise<void>;
}

const VALID_PAGES: ReadonlyArray<PortalPage> = [
  "profiles",
  "policies",
  "billing",
  "privacy",
  "account",
];

function readPageFromHash(): PortalPage {
  const hash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
  if (VALID_PAGES.includes(hash as PortalPage)) {
    return hash as PortalPage;
  }
  return "profiles";
}

function createInitialSnapshot(mode: PortalAdapter["mode"]): PortalSnapshot {
  return {
    status: {
      connected: false,
      mode,
      version: "0.0.0",
      endpoint: mode === "local" ? "http://127.0.0.1:4321/mcp" : "https://relay.hansonhub.dev/mcp",
      paused: false,
      telemetryEnabled: true,
      planTier: "free",
      maxActiveNodes: 1,
      maxProfilesPerNode: 2,
      monthlyCallsUsed: 0,
      monthlyCallCap: 1000,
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
    blockedOrigins: [],
    audit: [],
  };
}

export function App({ adapter }: { adapter: PortalAdapter }) {
  const [snapshot, setSnapshot] = useState<PortalSnapshot>(() => createInitialSnapshot(adapter.mode));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [activePage, setActivePage] = useState<PortalPage>(() => readPageFromHash());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">(() =>
    resolveTheme(readStoredThemeMode())
  );

  const [addSiteProfileId, setAddSiteProfileId] = useState<string | null>(null);
  const [addRuleOpen, setAddRuleOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const showToast = useCallback((next: ToastState) => {
    setToast(next);
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), toast.onUndo ? 6000 : 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setResolvedTheme(applyThemeMode(themeMode));
  }, [themeMode]);

  useEffect(() => {
    if (themeMode !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setResolvedTheme(applyThemeMode("system"));
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [themeMode]);

  useEffect(() => {
    const onHashChange = () => setActivePage(readPageFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const selectPage = useCallback((page: PortalPage) => {
    setActivePage(page);
    if (window.location.hash !== `#${page}`) {
      window.history.replaceState(null, "", `#${page}`);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await adapter.loadSnapshot();
      setSnapshot(next);
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Could not sync control portal",
        tone: "danger",
      });
    } finally {
      setLoading(false);
    }
  }, [adapter, showToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /* Auto-poll gently when signed in and visible so approvals and node presence stay live. */
  useEffect(() => {
    if (snapshot.auth.requiresSignIn) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [snapshot.auth.requiresSignIn, refresh]);

  const runAction = useCallback(
    async (work: () => Promise<void>, successMessage?: string) => {
      setBusy(true);
      try {
        await work();
        await refresh();
        if (successMessage) {
          showToast({ message: successMessage, tone: "good" });
        }
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : "Action failed",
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

  const handlePasswordSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adapter.signInWithPassword) {
      return;
    }
    setAuthError(null);
    setSigningIn(true);
    try {
      await adapter.signInWithPassword(emailInput.trim(), passwordInput);
      setPasswordInput("");
      await refresh();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setSigningIn(false);
    }
  };

  const handleSelectSiteMode = async (params: {
    profileId: string;
    origin: string;
    interactMode: "allow" | "approve" | "deny";
    nodeId?: string;
    existingPolicyId?: string;
  }) => {
    const activeClient =
      snapshot.clients.find((c) => !c.revokedAt && (!params.nodeId || c.nodeId === params.nodeId)) ??
      snapshot.clients.find((c) => !c.revokedAt);
    const clientId = activeClient?.id ?? "default";
    const previousPolicy = params.existingPolicyId
      ? snapshot.policies.find((p) => p.id === params.existingPolicyId)
      : null;

    setBusy(true);
    try {
      await adapter.grantOrigin({
        clientId,
        profileId: params.profileId,
        origin: params.origin,
        interactMode: params.interactMode,
        nodeId: params.nodeId,
      });
      await refresh();
      const label =
        params.interactMode === "allow"
          ? "Auto"
          : params.interactMode === "deny"
            ? "Deny"
            : "Ask";
      showToast({
        message: `${params.origin} set to ${label}`,
        tone: "good",
        undoLabel: previousPolicy ? "Undo" : undefined,
        onUndo: previousPolicy
          ? async () => {
              await adapter.grantOrigin({
                clientId: previousPolicy.clientId,
                profileId: previousPolicy.profileId,
                origin: previousPolicy.origin,
                interactMode: previousPolicy.interactMode,
                nodeId: previousPolicy.nodeId,
              });
              await refresh();
            }
          : undefined,
      });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Could not update site rule",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveBlocked = async (item: PortalBlockedOrigin) => {
    await runAction(
      () =>
        adapter.grantOrigin({
          clientId: item.clientId,
          profileId: item.profileId,
          origin: item.origin,
          interactMode: "approve",
          nodeId: item.nodeId,
        }),
      `${item.origin} moved to Ask mode`
    );
  };

  const handleExportData = async () => {
    setBusy(true);
    try {
      const payload = await adapter.exportPrivacyData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `hansonhub-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast({ message: "Exported privacy bundle", tone: "good" });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : "Export failed",
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleManageSubscription = async (input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }): Promise<PortalSubscriptionInfo | undefined> => {
    if (!adapter.manageSubscription) {
      return undefined;
    }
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

  const pendingCount =
    snapshot.approvals.filter((a) => a.status === "pending").length +
    snapshot.proposals.filter((p) => p.status === "pending").length;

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
        status={snapshot.status}
        nodes={snapshot.nodes}
        pendingCount={pendingCount}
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
        pendingCount={pendingCount}
        themeMode={themeMode}
        onSelectTheme={setThemeMode}
        onTogglePause={() =>
          void runAction(
            () => adapter.setPaused(!snapshot.status.paused),
            snapshot.status.paused ? "Resumed all nodes" : "Paused all nodes"
          )
        }
        onRefresh={() => void refresh()}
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
            <div className="panel-card signin-card">
              <div className="signin-brand-row">
                <BrandLogo
                  mode={adapter.mode}
                  env={snapshot.auth.env}
                  resolvedTheme={resolvedTheme}
                  size={36}
                />
                <div>
                  <h1 className="signin-title">Sign in to HansOnHub</h1>
                  <p className="card-sub">
                    Manage synced browser profiles, approval rules, and billing.
                  </p>
                </div>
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
                <span>or sign in with email</span>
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
                  <span>{signingIn ? "Signing in..." : "Sign in with email"}</span>
                </button>
              </form>

              {adapter.switchEnv && (
                <div className="env-switch-row">
                  <span className="card-sub">Environment</span>
                  <SegmentedControl
                    className="compact-seg"
                    ariaLabel="Cloud environment"
                    role="radiogroup"
                    display="text-only"
                    size="sm"
                    equalWidth
                    value={snapshot.auth.env}
                    onChange={(envKey) => {
                      adapter.switchEnv?.(envKey);
                      void refresh();
                    }}
                    options={[
                      { value: "prod" as CloudEnvKey, label: "PROD", tone: "accent" },
                      { value: "qa" as CloudEnvKey, label: "QA", tone: "accent" },
                    ]}
                  />
                </div>
              )}
            </div>
          </section>
        ) : (
          <div key={activePage} className="page-transition">
            {activePage === "profiles" && (
              <ProfilesView
                mode={adapter.mode}
                account={snapshot.account}
                status={snapshot.status}
                nodes={snapshot.nodes}
                profiles={snapshot.profiles}
                profileDomains={snapshot.profileDomains}
                clients={snapshot.clients}
                policies={snapshot.policies}
                approvals={snapshot.approvals}
                blockedOrigins={snapshot.blockedOrigins}
                busy={busy}
                onSelectSiteMode={handleSelectSiteMode}
                onOpenAddSite={(profileId) => setAddSiteProfileId(profileId)}
                onCreateLocalProfile={
                  adapter.createProfile
                    ? (name) =>
                        runAction(async () => {
                          await adapter.createProfile?.(name);
                        }, `Created profile "${name}"`)
                    : undefined
                }
                onDecideApproval={(id, decision) =>
                  runAction(
                    () => adapter.decideApproval(id, decision),
                    decision === "approved" ? "Action approved" : "Action denied"
                  )
                }
                onApproveBlockedOrigin={handleApproveBlocked}
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onOpenAccount={() => selectPage("account")}
                onCopyCommand={handleCopy}
              />
            )}

            {activePage === "policies" && (
              <PoliciesView
                mode={adapter.mode}
                nodes={snapshot.nodes}
                approvals={snapshot.approvals}
                proposals={snapshot.proposals}
                cascadeRules={snapshot.cascadeRules}
                audit={snapshot.audit}
                busy={busy}
                onDecideApproval={(id, decision) =>
                  runAction(
                    () => adapter.decideApproval(id, decision),
                    decision === "approved" ? "Write approved" : "Write denied"
                  )
                }
                onDecideProposal={(id, decision) =>
                  runAction(
                    () => adapter.decideProposal(id, decision),
                    decision === "approved" ? "Policy proposal approved" : "Policy proposal declined"
                  )
                }
                onOpenAddRule={() => setAddRuleOpen(true)}
                onRevokeCascadeRule={(id) =>
                  runAction(() => adapter.revokeCascadeRule(id), "Cascade rule removed")
                }
                onCopyCommand={handleCopy}
              />
            )}

            {activePage === "billing" && (
              <UsageBillingView
                mode={adapter.mode}
                status={snapshot.status}
                subscription={snapshot.subscription}
                waitlist={snapshot.waitlist}
                analytics={snapshot.usageAnalytics}
                nodes={snapshot.nodes}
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
                            message: err instanceof Error ? err.message : "Could not start checkout",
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
                            message: err instanceof Error ? err.message : "Could not open billing portal",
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
                        runAction(async () => {
                          await adapter.joinWaitlist?.(tier);
                        }, `Joined ${tier === "cloud" ? "HansOn Cloud" : "HansOn Teams"} waitlist`)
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
                onOpenProfiles={() => selectPage("profiles")}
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
                mode={adapter.mode}
                account={snapshot.account}
                status={snapshot.status}
                profileCount={snapshot.profiles.length}
                nodes={snapshot.nodes}
                clients={snapshot.clients}
                waitlist={snapshot.waitlist}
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
                onSetClientScope={(clientId: string, scopeMode: ClientScopeMode, nodeId?: string) =>
                  runAction(
                    () => adapter.setClientScope(clientId, scopeMode, nodeId),
                    "AI client scope updated"
                  )
                }
                onRevokeClient={(clientId, nodeId) =>
                  runAction(() => adapter.revokeClient(clientId, nodeId), "AI client revoked")
                }
                onOpenConnectClient={() => setConnectModalOpen(true)}
                onJoinTeamsWaitlist={
                  adapter.joinWaitlist
                    ? () =>
                        runAction(async () => {
                          await adapter.joinWaitlist?.("team");
                        }, "Joined HansOn Teams waitlist")
                    : undefined
                }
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

      <AddSiteModal
        open={addSiteProfileId !== null}
        onClose={() => setAddSiteProfileId(null)}
        profiles={snapshot.profiles}
        clients={snapshot.clients}
        defaultProfileId={addSiteProfileId ?? snapshot.profiles[0]?.id ?? ""}
        onSubmit={(input) =>
          runAction(() => adapter.grantOrigin(input), `Added rule for ${input.origin}`)
        }
      />

      <AddCascadeRuleModal
        open={addRuleOpen}
        onClose={() => setAddRuleOpen(false)}
        nodes={snapshot.nodes}
        profiles={snapshot.profiles}
        onSubmit={(input: {
          scopeLevel: CascadeLevel;
          nodeId?: string | null;
          profileId?: string | null;
          origin?: string | null;
          actionCategory?: string | null;
          tier: PermissionTier;
          locked: boolean;
          note?: string | null;
        }) => runAction(() => adapter.upsertCascadeRule(input), "Cascade rule added")}
      />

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

      {toast && (
        <div className={`toast-bar is-${toast.tone}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undoLabel && toast.onUndo && (
            <button
              type="button"
              className="toast-undo"
              onClick={() => {
                const fn = toast.onUndo;
                setToast(null);
                if (fn) {
                  void fn();
                }
              }}
            >
              {toast.undoLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
