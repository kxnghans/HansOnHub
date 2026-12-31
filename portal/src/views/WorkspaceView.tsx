import "./workspace-notifications.css";
import { useEffect, useLayoutEffect, useMemo, useState, type FormEvent } from "react";
import { OsIdentityIcon, PortalIcon } from "../components/Icons";
import { browserMode } from "../components/LiveSessions";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { PageHeading } from "../components/PageHeading";
import { ProfilePolicies } from "../components/ProfilePolicies";
import { Recovery } from "../components/Recovery";
import { ScopedControls } from "../components/ScopedControls";
import { ScopePicker, globalScope, type Scope } from "../components/ScopePicker";
import { SegmentedControl } from "../components/SegmentedControl";
import { SiteFavicon } from "../components/SiteFavicon";
import type {
  PortalApproval,
  PortalBlockedOrigin,
  PortalPolicyProposal,
  PortalSettingProposal,
} from "../types";
import { resolvePortalLaneLabel } from "../utils/runtime-config";
import {
  buildProfileLookupIndex,
  buildProfileSiteRows,
  formatHost,
  isBlockedAlreadyCovered,
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  resolveProfileFromIndex,
  sortByRecencyDesc,
} from "../utils/workspace";
import {
  PENDING_TIER_OPTIONS,
  renderInlineStatus,
  TIER_OPTIONS,
  type WorkspaceOwnershipBuckets,
  type WorkspaceViewProps,
} from "./workspace/types";
import { useWorkspaceAudit } from "./workspace/useWorkspaceAudit";
import { WorkspaceAuditSection } from "./workspace/WorkspaceAuditSection";
import { WorkspaceLaunchDeck } from "./workspace/WorkspaceLaunchDeck";
import { WorkspaceNotifications } from "./workspace/WorkspaceNotifications";

/* Unified Workspace nesting Policies & Approvals inside the selected browser profile. */
export function WorkspaceView({
  navigate,
  target,
  mode,
  env,
  account,
  status,
  adapter,
  nodes,
  profiles,
  profileDomains,
  clients,
  policies,
  approvals,
  challenges = [],
  proposals,
  settingProposals,
  blockedOrigins,
  audit,
  auditCounts,
  busy,
  readOnly = false,
  selectedProfileKey,
  onSelectProfileKey,
  nowTick,
  highlightId,
  optimisticSiteModes,
  rowSaveStates,
  resolvedProposals,
  resolvedSettings,
  resolvedBlocked,
  decidingApprovals,
  onClearResolved,
  onSelectSiteMode,
  onCustomizeSite,
  onDecideProposalTier,
  onDecideSettingProposal,
  onDecideBlockedOrigin,
  onDecideApproval,
  onOpenAddSite,
  onCreateLocalProfile,
  onOpenConnectClient,
  onOpenAccount,
  onCopyCommand,
  onRefresh,
  onNotify,
  derivedNotifications: providedNotifications,
  initialVaultPluginProposals,
  vaultPluginProposals: controlledVaultPluginProposals,
  onVaultPluginProposalsChange,
  dismissedRecoverySignatures: controlledDismissedSignatures,
  onDismissedRecoverySignaturesChange,
  dismissedAdvisoryIds: controlledDismissedAdvisoryIds,
  onDismissedAdvisoryIdsChange,
  ownedDevicePairings = [],
  onDismissOwnedPairing,
  resolvedChallengeIds: controlledResolvedChallengeIds,
  onChallengeResolved: onExternalChallengeResolved,
  browserAlertsEnabled = false,
  browserAlertsPermission = "unsupported",
  onToggleBrowserAlerts,
}: WorkspaceViewProps) {
  const [newProfileName, setNewProfileName] = useState("");
  const [strictMode, setStrictMode] = useState<boolean>(false);
  const [signInHandoff, setSignInHandoff] = useState<{ profileKey: string; id: string } | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);

  const auditState = useWorkspaceAudit({ adapter, audit, auditCounts });

  // Scroll and move focus cleanly to jumped search destinations.
  useEffect(() => {
    if (!highlightId) return;
    const raf = window.requestAnimationFrame(() => {
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(highlightId)
          : highlightId.replace(/"/g, '\\"');
      const el = document.querySelector(`[data-focus-id="${escaped}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: "instant", block: "center" });
        if (!el.hasAttribute("tabindex")) {
          el.setAttribute("tabindex", "-1");
        }
        el.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightId, selectedProfileKey]);

  const clientNameById = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const profileIndex = useMemo(() => buildProfileLookupIndex(profiles), [profiles]);
  const signInProfile = signInHandoff ? profileIndex.byExactKey.get(signInHandoff.profileKey) : undefined;

  const formatClientName = (clientId: string) => clientNameById.get(clientId) ?? clientId;

  const siteRowsByProfileKey = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildProfileSiteRows>>();
    for (const profile of profiles) {
      map.set(
        makeProfileKey(profile.nodeId, profile.id),
        buildProfileSiteRows(profile, profileDomains, policies, optimisticSiteModes),
      );
    }
    return map;
  }, [profiles, profileDomains, policies, optimisticSiteModes]);

  const activeProfile = useMemo(() => {
    if (profiles.length === 0) return null;
    return profiles.find((p) => makeProfileKey(p.nodeId, p.id) === selectedProfileKey) ?? profiles[0];
  }, [profiles, selectedProfileKey]);

  const activeProfileKey = activeProfile ? makeProfileKey(activeProfile.nodeId, activeProfile.id) : "";

  const [selection, setSelection] = useState<Scope>(
    target.device ? { level: "node", node: target.device, profile: "" } : globalScope,
  );
  useLayoutEffect(() => {
    if (target.device) setSelection({ level: "node", node: target.device, profile: "" });
  }, [target.device]);
  useLayoutEffect(() => {
    if ((highlightId?.startsWith("site:") || highlightId?.startsWith("profile:")) && activeProfile) {
      setSelection({ level: "profile", node: activeProfile.nodeId ?? "", profile: activeProfile.id });
    }
  }, [highlightId, activeProfileKey]);
  useLayoutEffect(() => {
    if (highlightId?.startsWith("blocked:")) setBlockedOpen(true);
  }, [highlightId]);

  const scopedProfiles = useMemo(
    () =>
      profiles.filter(
        (p) =>
          (!selection.node || p.nodeId === selection.node) &&
          (!selection.profile || p.id === selection.profile),
      ),
    [profiles, selection.node, selection.profile],
  );

  /* Partition all pending requests by exact ownership so every request has one unmistakable home. */
  const ownershipBuckets = useMemo<WorkspaceOwnershipBuckets>(() => {
    void nowTick;
    const approvalsByProfile = new Map<string, PortalApproval[]>();
    const proposalsByProfile = new Map<string, PortalPolicyProposal[]>();
    const blockedByProfile = new Map<string, PortalBlockedOrigin[]>();

    const otherApprovals: PortalApproval[] = [];
    const otherProposals: PortalPolicyProposal[] = [];
    const otherSettings: PortalSettingProposal[] = [];
    const otherBlocked: PortalBlockedOrigin[] = [];

    const pushMap = <T,>(map: Map<string, T[]>, key: string, item: T) => {
      const arr = map.get(key);
      if (arr) arr.push(item);
      else map.set(key, [item]);
    };

    // 1. Live write approvals
    for (const ap of approvals) {
      if (ap.status !== "pending" || !isNotExpired(ap.expiresAt)) continue;
      const ownerProfile = resolveProfileFromIndex(profileIndex, ap.nodeId, ap.profileId);
      if (ownerProfile) pushMap(approvalsByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), ap);
      else otherApprovals.push(ap);
    }

    // 2. Site policy proposals (live unexpired + deferred-removal resolved)
    const proposalMap = new Map<string, PortalPolicyProposal>();
    for (const pr of proposals) {
      if (pr.status === "pending" && isNotExpired(pr.expiresAt)) {
        proposalMap.set(pr.id, pr);
      }
    }
    for (const [id, entry] of Object.entries(resolvedProposals)) {
      if (!proposalMap.has(id)) proposalMap.set(id, entry.item);
    }
    for (const pr of proposalMap.values()) {
      const ownerProfile = resolveProfileFromIndex(profileIndex, pr.nodeId, pr.profileId);
      if (ownerProfile) pushMap(proposalsByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), pr);
      else if (!resolveProfileFromIndex(profileIndex, pr.nodeId, pr.profileId)?.isProtected) {
        otherProposals.push(pr);
      }
    }

    // 3. Every setting proposal is a notification, including proposals on different devices.
    const settingMap = new Map<string, PortalSettingProposal>();
    for (const sp of settingProposals) {
      if (sp.status === "pending" && isNotExpired(sp.expiresAt)) {
        settingMap.set(sp.id, sp);
      }
    }
    for (const [id, entry] of Object.entries(resolvedSettings)) {
      if (!settingMap.has(id)) settingMap.set(id, entry.item);
    }
    for (const sp of settingMap.values()) {
      otherSettings.push(sp);
    }

    // 4. Blocked origin suggestions
    const blockedMap = new Map<string, PortalBlockedOrigin>();
    for (const item of blockedOrigins) {
      const key = makeBlockedKey(item);
      if (resolvedBlocked[key] || !isBlockedAlreadyCovered(item, policies)) {
        blockedMap.set(key, item);
      }
    }
    for (const [key, entry] of Object.entries(resolvedBlocked)) {
      if (!blockedMap.has(key)) blockedMap.set(key, entry.item);
    }
    for (const item of blockedMap.values()) {
      const ownerProfile = resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId);
      if (ownerProfile) pushMap(blockedByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), item);
      else otherBlocked.push(item);
    }

    return {
      approvalsByProfile: new Map(
        Array.from(approvalsByProfile.entries()).map(([k, list]) => [k, sortByRecencyDesc(list)]),
      ),
      proposalsByProfile: new Map(
        Array.from(proposalsByProfile.entries()).map(([k, list]) => [k, sortByRecencyDesc(list)]),
      ),
      blockedByProfile,
      otherApprovals: sortByRecencyDesc(otherApprovals),
      otherProposals: sortByRecencyDesc(otherProposals),
      otherSettings: sortByRecencyDesc(otherSettings),
      otherBlocked,
    };
  }, [
    profileIndex,
    approvals,
    proposals,
    settingProposals,
    blockedOrigins,
    policies,
    resolvedProposals,
    resolvedSettings,
    resolvedBlocked,
    nowTick,
  ]);

  const legacyFocusMatches = target.takeover
    ? profiles.filter((profile) => profile.id === target.takeover &&
        (!target.device || profile.nodeId === target.device))
    : [];
  const manualTakeover = target.takeover
    ? legacyFocusMatches.length === 1 && !legacyFocusMatches[0]?.isProtected ? legacyFocusMatches[0] : undefined
    : adapter.mode === "local" && selection.level === "profile" && scopedProfiles.length === 1 &&
      !scopedProfiles[0]?.isProtected ? scopedProfiles[0] : undefined;

  const isProtectedRequest = (item: { profileId?: string | null; nodeId?: string | null }) =>
    Boolean(resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId)?.isProtected);

  /* Goal-gradient setup progress for unpaired empty state. */
  const step1Done = true;
  const step2Done = mode === "local" ? profiles.length > 0 : nodes.length > 0;
  const step3Done = policies.some((p) => !p.revokedAt) || profileDomains.length > 0;
  const step4Done = clients.some((c) => !c.revokedAt);
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;

  const handleCreateProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!onCreateLocalProfile || !newProfileName.trim()) return;
    await onCreateLocalProfile(newProfileName.trim());
    setNewProfileName("");
  };

  const lane = resolvePortalLaneLabel(env);

  const notifications = (
    <WorkspaceNotifications
      navigate={navigate}
      target={target}
      adapter={adapter}
      mode={mode}
      env={env}
      lane={lane}
      status={status}
      nodes={nodes}
      nodeById={nodeById}
      profiles={profiles}
      profileIndex={profileIndex}
      clients={clients}
      policies={policies}
      approvals={approvals}
      challenges={challenges}
      proposals={proposals}
      settingProposals={settingProposals}
      readOnly={readOnly}
      nowTick={nowTick}
      highlightId={highlightId}
      rowSaveStates={rowSaveStates}
      resolvedProposals={resolvedProposals}
      resolvedSettings={resolvedSettings}
      decidingApprovals={decidingApprovals}
      ownershipBuckets={ownershipBuckets}
      manualTakeover={manualTakeover}
      formatClientName={formatClientName}
      onClearResolved={onClearResolved}
      onSelectSiteMode={onSelectSiteMode}
      onCustomizeSite={onCustomizeSite}
      onDecideProposalTier={onDecideProposalTier}
      onDecideSettingProposal={onDecideSettingProposal}
      onDecideApproval={onDecideApproval}
      onCopyCommand={onCopyCommand}
      onRefresh={onRefresh}
      onNotify={onNotify}
      onOpenSignInHandoff={setSignInHandoff}
      derivedNotifications={providedNotifications}
      initialVaultPluginProposals={initialVaultPluginProposals}
      vaultPluginProposals={controlledVaultPluginProposals}
      onVaultPluginProposalsChange={onVaultPluginProposalsChange}
      dismissedRecoverySignatures={controlledDismissedSignatures}
      onDismissedRecoverySignaturesChange={onDismissedRecoverySignaturesChange}
      dismissedAdvisoryIds={controlledDismissedAdvisoryIds}
      onDismissedAdvisoryIdsChange={onDismissedAdvisoryIdsChange}
      ownedDevicePairings={ownedDevicePairings}
      onDismissOwnedPairing={onDismissOwnedPairing}
      resolvedChallengeIds={controlledResolvedChallengeIds}
      onChallengeResolved={onExternalChallengeResolved}
      browserAlertsEnabled={browserAlertsEnabled}
      browserAlertsPermission={browserAlertsPermission}
      onToggleBrowserAlerts={onToggleBrowserAlerts}
    />
  );

  const blockedSuggestions = (ownershipBuckets.otherBlocked.length > 0 || ownershipBuckets.blockedByProfile.size > 0) && (
    <details
      className="disclosure-card"
      open={blockedOpen}
      onToggle={(event) => setBlockedOpen(event.currentTarget.open)}
    >
      <summary className="disclosure-summary"><strong>Blocked sites</strong></summary>
      <div className="pending-list" role="list">
        {[...ownershipBuckets.otherBlocked, ...Array.from(ownershipBuckets.blockedByProfile.values()).flat()]
          .filter((item) => !isProtectedRequest(item))
          .map((item) => {
            const key = makeBlockedKey(item);
            const resolved = resolvedBlocked[key];
            return (
              <div key={key} data-focus-id={`blocked:${key}`} role="listitem" className="pending-row">
                <div className="pending-row-info">
                  <div className="site-origin-line">
                    <SiteFavicon originOrHost={item.origin} mode={mode} size={14} className="icon-bay is-sm" />
                    <strong className="mono">{formatHost(item.origin)}</strong>
                    {renderInlineStatus(resolved?.state)}
                    <span className="badge is-muted">Blocked {item.count}×</span>
                  </div>
                </div>
                {resolved ? (
                  <SegmentedControl
                    className="tier-control"
                    ariaLabel={`Set permission for ${formatHost(item.origin)}`}
                    role="radiogroup"
                    display="text-only"
                    size="sm"
                    equalWidth
                    value={resolved.mode}
                    onChange={(nextMode) => onDecideBlockedOrigin(item, nextMode)}
                    options={TIER_OPTIONS}
                  />
                ) : (
                  <SegmentedControl
                    className="tier-control is-pending-tier"
                    ariaLabel={`Set permission for ${formatHost(item.origin)}`}
                    role="radiogroup"
                    display="text-only"
                    size="sm"
                    equalWidth
                    value="pending"
                    onChange={(nextMode) => {
                      if (nextMode !== "pending") onDecideBlockedOrigin(item, nextMode);
                    }}
                    options={PENDING_TIER_OPTIONS}
                  />
                )}
              </div>
            );
          })}
      </div>
    </details>
  );

  if (mode === "cloud" && !profiles.length && nodes.some((node) => node.status !== "revoked")) {
    return (
      <div className="page-stack">
        <PageHeading title="Workspace &amp; Policies" />
        {notifications}
        <OperatorPassCard {...{ mode, env, account, status, nodes, clients, navigate }} onEditAccount={onOpenAccount} />
        <section className="panel-card">
          <p className="card-sub">No browser profiles have synced with {lane} yet.</p>
          <button className="link-action" onClick={() => navigate("account", "devices")}>View devices</button>
        </section>
      </div>
    );
  }

  if (profiles.length === 0) {
    const progressBar = (
      <svg className="progress-svg" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width="100" height="4" rx="2" className="progress-track" />
        <rect x="0" y="0" width={completedSteps * 25} height="4" rx="2" className="progress-fill" />
      </svg>
    );

    return (
      <div className="page-stack">
        <PageHeading title="Workspace &amp; Policies" />
        {notifications}
        {blockedSuggestions && <fieldset className="workspace-guard" disabled={readOnly}>{blockedSuggestions}</fieldset>}
        <WorkspaceLaunchDeck
          mode={mode}
          env={env}
          lane={lane}
          account={account}
          status={status}
          nodes={nodes}
          clients={clients}
          busy={busy}
          navigate={navigate}
          onOpenAccount={onOpenAccount}
          onOpenConnectClient={onOpenConnectClient}
          onCopyCommand={onCopyCommand}
          onCreateLocalProfile={onCreateLocalProfile}
          newProfileName={newProfileName}
          onChangeNewProfileName={setNewProfileName}
          onCreateProfile={handleCreateProfile}
          step2Done={step2Done}
          step3Done={step3Done}
          step4Done={step4Done}
          completedSteps={completedSteps}
          progressBar={progressBar}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <PageHeading title="Workspace &amp; Policies" />
      {notifications}
      {signInHandoff && signInProfile && !signInProfile.isProtected && (
        <Recovery
          key={signInHandoff.id}
          studioOnly
          handoffId={signInHandoff.id}
          {...{ adapter, clients, nodes, policies }}
          profiles={[signInProfile]}
          focus={signInProfile.id}
          refresh={onRefresh}
          onStudioClose={() => setSignInHandoff(null)}
        />
      )}
      {legacyFocusMatches.length > 1 && (
        <p className="empty-inline">
          More than one device has this profile. Open the exact device and profile from Account &amp; Devices.
        </p>
      )}
      <OperatorPassCard
        env={env}
        mode={mode}
        account={account}
        status={status}
        nodes={nodes}
        clients={clients}
        navigate={navigate}
        onEditAccount={onOpenAccount}
      />

      <section id="scope" tabIndex={-1} className="panel-card" aria-label="Hub controls">
        <h2 className="card-title">Scope</h2>
        <ScopePicker
          nodes={nodes.filter((n) => !n.isPeer)}
          profiles={profiles}
          value={selection}
          change={(next) => {
            setSelection(next);
            if (next.profile) onSelectProfileKey(makeProfileKey(next.node, next.profile));
          }}
        />
        <fieldset className="workspace-guard hub-controls-body" disabled={readOnly}>
          <ScopedControls
            readOnly={readOnly}
            {...{ adapter, nodes: nodes.filter((n) => !n.isPeer), profiles, clients, policies, status, selection }}
            onStrictModeChange={setStrictMode}
            refresh={onRefresh}
          />
        </fieldset>
      </section>

      <fieldset id="policies" tabIndex={-1} disabled={readOnly} className="panel-card" aria-label="Policies">
        <div className="line-row">
          <h2 className="card-title">
            Site Policies{" "}
            <span className="badge is-muted">{strictMode ? "Strict · Allowlist" : "Default-open"}</span>
          </h2>
          <button
            className="btn-secondary btn-sm"
            onClick={() =>
              onOpenAddSite(
                selection.level === "hub" ? "" : makeProfileKey(selection.node, selection.profile),
              )
            }
          >
            + Add site
          </button>
        </div>
        {mode === "local" && onCreateLocalProfile && (
          <details className="inline-disclosure">
            <summary className="inline-disclosure-summary">
              <PortalIcon name="plus" size={13} />
              <span>Add browser profile</span>
            </summary>
            <form className="inline-form local-profile-inline" onSubmit={handleCreateProfile}>
              <input
                className="text-input text-input-sm"
                placeholder="New local profile..."
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
              />
              <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
                <PortalIcon name="plus" size={14} />
                <span>Add</span>
              </button>
            </form>
          </details>
        )}
        <div key={`${selection.level}:${selection.node}:${selection.profile}`} className="portal-swap-in">
          {scopedProfiles.map((profile) => {
            const pKey = makeProfileKey(profile.nodeId, profile.id);
            const profileSites = siteRowsByProfileKey.get(pKey) ?? [];
            const ownerNode = profile.nodeId ? nodeById.get(profile.nodeId) : undefined;
            const liveMode = browserMode(profile);
            const statusTone =
              profile.browserRunning
                ? "is-good"
                : profile.healthStatus === "waiting_for_login" || profile.healthStatus === "needs_reauth"
                  ? "is-warn"
                  : "is-idle";

            return (
              <div className="policy-group" key={pKey} data-focus-id={"profile:" + pKey}>
                <div className="policy-profile-head">
                  <div className="policy-profile-title">
                    <span className={`policy-profile-dot ${statusTone}`} aria-hidden="true" />
                    <strong>{profile.name}</strong>
                    {ownerNode?.name && (
                      <span className="policy-profile-device">
                        <OsIdentityIcon platform={ownerNode.platform} size={12} decorative />
                        <span>{ownerNode.name}</span>
                      </span>
                    )}
                    {profile.isProtected && (
                      <span className="badge is-muted">
                        <PortalIcon name="lock" size={11} />
                        Protected
                      </span>
                    )}
                    {liveMode && (
                      <span className="badge is-muted">
                        {liveMode}{profile.tabCount !== undefined && ` · ${profile.tabCount} ${profile.tabCount === 1 ? "tab" : "tabs"}`}
                      </span>
                    )}
                    {profile.streamMode === "watch" && (
                      <span className="badge is-good">Live</span>
                    )}
                  </div>
                </div>
                {selection.level === "profile" && profile.browserRunning && !profile.isProtected && (
                  <p className="card-sub">
                    {profile.watchHost && `Active site: ${profile.watchHost}. `}
                    Restarting affects every tab. Use a separate profile to run another mode.
                  </p>
                )}
                {!profile.isProtected && (
                  <ProfilePolicies
                    adapter={adapter}
                    mode={mode}
                    profile={profile}
                    deviceName={ownerNode?.name}
                    strictMode={strictMode}
                    clients={clients}
                    activeTab="reviewed"
                    siteRows={profileSites}
                    pendingApprovals={ownershipBuckets.approvalsByProfile.get(pKey) ?? []}
                    visibleProposals={ownershipBuckets.proposalsByProfile.get(pKey) ?? []}
                    highlightId={highlightId}
                    rowSaveStates={rowSaveStates}
                    resolvedProposals={resolvedProposals}
                    decidingApprovals={decidingApprovals}
                    resolvedInProfileCount={0}
                    formatClientName={formatClientName}
                    onClearResolved={onClearResolved}
                    onSelectSiteMode={onSelectSiteMode}
                    onCustomizeSite={onCustomizeSite}
                    onDecideProposalTier={onDecideProposalTier}
                    onDecideApproval={onDecideApproval}
                    onAddSite={!readOnly ? () => onOpenAddSite(pKey) : undefined}
                  />
                )}
              </div>
            );
          })}
        </div>
        {blockedSuggestions}
      </fieldset>

      <WorkspaceAuditSection
        mode={mode}
        auditCount={audit.length}
        nodes={nodes}
        profiles={profiles}
        clients={clients}
        policies={policies}
        nowTick={nowTick}
        formatClientName={formatClientName}
        receipt={auditState.receipt}
        onSetReceipt={auditState.setReceipt}
        showAllAudit={auditState.showAllAudit}
        onSetShowAllAudit={auditState.setShowAllAudit}
        auditFilter={auditState.auditFilter}
        onSetAuditFilter={auditState.setAuditFilter}
        auditLoadingMore={auditState.auditLoadingMore}
        auditLoadError={auditState.auditLoadError}
        auditListRef={auditState.auditListRef}
        auditSentinelRef={auditState.auditSentinelRef}
        snapshotLikelyTruncated={auditState.snapshotLikelyTruncated}
        hasMoreAudit={auditState.hasMoreAudit}
        filteredAudit={auditState.filteredAudit}
        auditCountBadge={auditState.auditCountBadge}
        auditCountTitle={auditState.auditCountTitle}
        onResetAuditHistory={auditState.resetAuditHistory}
        onLoadMoreAudit={auditState.loadMoreAudit}
      />
    </div>
  );
}
