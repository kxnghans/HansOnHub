import { useEffect, useMemo, useState } from "react";
import type {
  DomainAuthState,
  PermissionTier,
  PortalApproval,
  PortalBlockedOrigin,
  PortalClient,
  PortalMode,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
} from "../types";
import {
  deriveWildcardBaseOrigin,
  formatSiteDisplayHost,
  unwrapWildcardOrigin,
} from "../utils/origin-scope";
import {
  formatActionCategoryLabel,
  formatExpiry,
  formatHost,
  formatShortExpiry,
  formatTierLabel,
  getActiveHubClients,
  makeBlockedKey,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type SiteRow,
} from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";
import { SiteFavicon } from "./SiteFavicon";

export interface SiteCustomizePayload {
  row: SiteRow;
  kind: "capabilities" | "client" | "scope" | "revoke-agent";
  capabilityPatch?: Record<string, PermissionTier | null>;
  clientId?: string;
  clientEnabled?: boolean;
  targetOrigin?: string;
}

export interface ProfilePoliciesProps {
  mode: PortalMode;
  profile: PortalProfile;
  profileKey: string;
  clients: PortalClient[];
  activeTab: "pending" | "reviewed";
  onSelectTab: (tab: "pending" | "reviewed") => void;
  unresolvedPendingCount: number;
  siteRows: SiteRow[];
  pendingApprovals: PortalApproval[];
  visibleProposals: PortalPolicyProposal[];
  visibleBlockedOrigins: PortalBlockedOrigin[];
  highlightId: string | null;
  rowSaveStates: Record<string, "saving" | "saved">;
  resolvedProposals: Record<string, ResolvedProposalEntry>;
  resolvedBlocked: Record<string, ResolvedBlockedEntry>;
  decidingApprovals: Record<string, boolean>;
  resolvedInProfileCount: number;
  formatClientName: (clientId: string) => string;
  onClearResolved: () => void;
  onSelectSiteMode: (params: {
    profileId: string;
    origin: string;
    interactMode: "allow" | "approve" | "deny";
    nodeId?: string;
    clientId?: string;
    clientIds?: string[];
    policies?: PortalOriginPolicy[];
    actionRules?: Record<string, PermissionTier>;
    existingPolicyId?: string;
  }) => void;
  onCustomizeSite: (payload: SiteCustomizePayload) => void;
  onDecideProposalTier: (
    proposal: PortalPolicyProposal,
    mode: "allow" | "approve" | "deny",
    options?: { useWildcard?: boolean }
  ) => void;
  onDecideBlockedOrigin: (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => void;
  onDecideApproval: (approvalId: string, decision: "approved" | "denied", remember?: boolean) => Promise<void>;
  onOpenAddSite: (profileKey: string) => void;
}

const TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "deny">> = [
  { value: "allow", label: "Auto", tone: "allow" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "deny", label: "Deny", tone: "deny" },
];

const PENDING_TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "pending" | "deny">> = [
  { value: "allow", label: "Auto", tone: "allow" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "deny", label: "Deny", tone: "deny" },
];

interface CapabilityGroup {
  id: string;
  label: string;
  shortBlockedLabel: string;
  categories: readonly string[];
}

const CAPABILITY_GROUPS: ReadonlyArray<CapabilityGroup> = [
  {
    id: "read",
    label: "Read & scroll",
    shortBlockedLabel: "no read",
    categories: ["read"],
  },
  {
    id: "screenshot",
    label: "Screenshots",
    shortBlockedLabel: "no screenshots",
    categories: ["screenshot"],
  },
  {
    id: "interact",
    label: "Click, fill & submit",
    shortBlockedLabel: "no writes",
    categories: ["click", "fill", "select", "press", "submit", "dialog"],
  },
  {
    id: "files",
    label: "File upload & download",
    shortBlockedLabel: "no files",
    categories: ["upload", "download"],
  },
];

function isCapabilityEnabled(
  group: CapabilityGroup,
  actionRules: Record<string, PermissionTier> | undefined,
  interactMode: "allow" | "approve" | "deny"
): boolean {
  if (interactMode === "deny") return false;
  if (!actionRules) return true;
  return !group.categories.some((cat) => actionRules[cat] === "block");
}

function buildCapabilityPatch(
  group: CapabilityGroup,
  nextEnabled: boolean
): Record<string, PermissionTier | null> {
  const patch: Record<string, PermissionTier | null> = {};
  for (const cat of group.categories) {
    patch[cat] = nextEnabled ? null : "block";
  }
  return patch;
}

function authBadgeLabel(state: DomainAuthState, isProtected?: boolean) {
  if (isProtected) return { label: "Protected", tone: "warn" };
  return state === "signed_out" ? { label: "Signed out", tone: "muted" } : null;
}

// Keep wildcard scope and the domain suffix visible while the middle flexes to fit.
function SiteHost({ host }: { host: string }) {
  const prefix = host.startsWith("*.") ? "*." : "";
  const rest = host.slice(prefix.length);
  if (rest.length <= 20) {
    return (
      <strong className="mono site-host" title={host} aria-label={host}>
        {prefix && <span className="site-host-prefix">{prefix}</span>}
        <span className="site-host-start">{rest}</span>
      </strong>
    );
  }
  const base = deriveWildcardBaseOrigin("https://" + rest);
  const suffix = base ? formatSiteDisplayHost(base).slice(2) : rest.split(".").slice(-2).join(".");
  const split = Math.max(4, rest.length - Math.min(suffix.length, 16));
  return (
    <strong className="mono site-host" title={host} aria-label={host}>
      {prefix && <span className="site-host-prefix">{prefix}</span>}
      <span className="site-host-start">{rest.slice(0, split)}</span>
      <span className="site-host-end"><bdi dir="ltr">{rest.slice(split)}</bdi></span>
    </strong>
  );
}

function renderInlineStatus(state: "saving" | "saved" | undefined) {
  if (state === "saving") {
    return <span className="inline-save-pill is-saving">Saving…</span>;
  }
  if (state === "saved") {
    return (
      <span className="inline-save-pill is-saved">
        <PortalIcon name="check" size={11} />
        <span>Saved</span>
      </span>
    );
  }
  return null;
}

function formatResourceTypesLabel(types: string[]): string {
  const groups=[];
  if(types.some(t=>["image","font","stylesheet"].includes(t)))groups.push("Static assets");
  if(types.some(t=>["script","xhr","fetch"].includes(t)))groups.push("Scripts and requests");
  if(types.includes("document"))groups.push("Sign-in or consent page");
  return groups.join(" / ")||"Other resource";
}

/* Embedded Policies & Approvals panel scoped directly to the active selected profile. */
export function ProfilePolicies({
  mode,
  profile,
  profileKey,
  clients,
  activeTab,
  onSelectTab,
  unresolvedPendingCount,
  siteRows,
  pendingApprovals,
  visibleProposals,
  visibleBlockedOrigins,
  highlightId,
  rowSaveStates,
  resolvedProposals,
  resolvedBlocked,
  decidingApprovals,
  resolvedInProfileCount,
  formatClientName,
  onClearResolved,
  onSelectSiteMode,
  onCustomizeSite,
  onDecideProposalTier,
  onDecideBlockedOrigin,
  onDecideApproval,
  onOpenAddSite,
}: ProfilePoliciesProps) {
  const [expandedSiteKey, setExpandedSiteKey] = useState<string | null>(null);
  const [wildcardProposalIds, setWildcardProposalIds] = useState<Record<string, boolean>>({});
  const [showHiddenTrackers, setShowHiddenTrackers] = useState(false);
  // Latch blocked disclosure open when jumped from search so highlight expiry never steals focus (HH-50).
  const [blockedOpen, setBlockedOpen] = useState(false);

  useEffect(() => {
    if (highlightId && highlightId.startsWith("blocked:")) {
      setBlockedOpen(true);
    }
  }, [highlightId]);

  const hubClients = useMemo(
    () => getActiveHubClients(clients, profile.nodeId),
    [clients, profile.nodeId]
  );

  const { functionalBlocked, trackerBlocked } = useMemo(() => {
    const functional: PortalBlockedOrigin[] = [];
    const trackers: PortalBlockedOrigin[] = [];
    for (const item of visibleBlockedOrigins) {
      if (item.isTracker) trackers.push(item);
      else functional.push(item);
    }
    return { functionalBlocked: functional, trackerBlocked: trackers };
  }, [visibleBlockedOrigins]);

  const totalPendingVisible = pendingApprovals.length + visibleProposals.length;
  const unresolvedFunctionalBlockedCount = useMemo(
    () => functionalBlocked.filter((b) => !resolvedBlocked[makeBlockedKey(b)]).length,
    [functionalBlocked, resolvedBlocked]
  );
  const isEmptyReviewed = activeTab === "reviewed" && siteRows.length === 0;

  const formatSiteSummary = (row: SiteRow): string => {
    const parts = row.interactMode === "approve" ? ["Reads auto · writes ask"] : [];
    if (row.interactMode !== "deny" && row.actionRules) {
      const blockedCaps = CAPABILITY_GROUPS.filter(
        (g) => !isCapabilityEnabled(g, row.actionRules, row.interactMode)
      ).map((g) => g.shortBlockedLabel);
      if (blockedCaps.length > 0) {
        parts.push(blockedCaps.join(", "));
      }
    }
    if (hubClients.length > 1 && row.clientIds.length > 0) {
      const coveredRealCount = hubClients.filter((c) => row.clientIds.includes(c.id)).length;
      if (coveredRealCount > 0 && coveredRealCount < hubClients.length) {
        parts.push(`${coveredRealCount} of ${hubClients.length} clients`);
      }
    }
    if (row.hasMixedModes) {
      parts.push("mixed client rules");
    }
    if (row.expiresAt && !row.isExpired) {
      parts.push(formatExpiry(row.expiresAt));
    }
    return parts.join(" · ");
  };

  const renderBlockedRow = (item: PortalBlockedOrigin, isTrackerRow = false) => {
    const key = makeBlockedKey(item);
    const focusId = `blocked:${key}`;
    const resolved = resolvedBlocked[key];
    const wildcard=item.resourceTypes?.includes("document")?deriveWildcardBaseOrigin(item.origin):null;
    const sameSite=wildcard && siteRows.some(row=>row.clientIds.includes(item.clientId) &&
      deriveWildcardBaseOrigin(row.origin)===wildcard && row.origin!==item.origin);

    return (
      <div
        key={key}
        data-focus-id={focusId}
        role="listitem"
        className={[
          "pending-row",
          resolved ? "is-resolved" : "",
          highlightId === focusId ? "is-search-highlight" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className="pending-row-info">
          <div className="site-origin-line">
            <SiteFavicon originOrHost={item.origin} mode={mode} size={15} className="icon-bay is-sm" />
            <strong className="mono">{formatHost(item.origin)}</strong>
            {renderInlineStatus(resolved?.state)}
            {isTrackerRow ? (
              <span className="badge is-muted">Tracker</span>
            ) : (
              <span className="badge is-muted">
                {formatResourceTypesLabel(item.resourceTypes ?? [])}
              </span>
            )}
            {sameSite&&wildcard&&<button className="btn-secondary btn-sm" onClick={()=>
              onDecideBlockedOrigin({...item,origin:wildcard},"approve")}>Include {formatSiteDisplayHost(wildcard)} subdomains</button>}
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
              if (nextMode !== "pending") {
                onDecideBlockedOrigin(item, nextMode);
              }
            }}
            options={PENDING_TIER_OPTIONS}
          />
        )}
      </div>
    );
  };

  return (
    <div className="profile-policies-wrap" aria-label={`Policies and approvals for ${profile.name}`}>
      <div className="profile-policies-head">
        <div className="profile-policies-title-row">
          <h2 className="profile-policies-heading">Policies &amp; Approvals</h2>
          {activeTab === "pending" && resolvedInProfileCount > 0 && (
            <button type="button" className="profile-clear-link" onClick={onClearResolved}>
              Clear resolved ({resolvedInProfileCount})
            </button>
          )}
        </div>

        <div className="profile-policies-toolbar">
          <SegmentedControl
            className="workspace-tab-seg"
            ariaLabel="Filter profile policies and approvals"
            role="tablist"
            display="text-only"
            size="sm"
            equalWidth
            value={activeTab}
            onChange={onSelectTab}
            options={[
              {
                value: "pending",
                label: "Pending",
                count: unresolvedPendingCount,
                tone: "approve",
              },
              {
                value: "reviewed",
                label: "Reviewed",
                tone: "accent",
              },
            ]}
          />

          {!isEmptyReviewed && (
            <button
              type="button"
              className="btn-primary btn-sm profile-add-site-btn"
              onClick={() => onOpenAddSite(profileKey)}
            >
              <PortalIcon name="plus" size={14} />
              <span>Add site</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === "pending" ? (
        totalPendingVisible === 0 ? (
          <div className="profile-empty-pending">
            <PortalIcon name="check" size={15} className="good-icon" />
            <span>All clear</span>
          </div>
        ) : (
          <div className="pending-list" role="list">
            {/* 1. Live Write Approvals (final once executed) */}
            {pendingApprovals.map((item) => {
              const focusId = `approval:${item.id}`;
              const expiry = formatExpiry(item.expiresAt);
              const isWorking = Boolean(decidingApprovals[item.id]);

              return (
                <div
                  key={item.id}
                  data-focus-id={focusId}
                  role="listitem"
                  className={
                    highlightId === focusId ? "pending-row is-search-highlight" : "pending-row"
                  }
                >
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <SiteFavicon originOrHost={item.origin} mode={mode} size={15} className="icon-bay is-sm" />
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      <span className="badge is-warn">{item.actionType}</span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                    <p className="pending-reason">
                      Allow this workflow for {formatClientName(item.clientId)} on {item.profileId}? {item.targetSummary}
                    </p>
                  </div>

                  <div className="pending-row-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={isWorking}
                      onClick={() => void onDecideApproval(item.id, "denied")}
                    >
                      Deny
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={isWorking}
                      onClick={() => void onDecideApproval(item.id, "approved")}
                    >
                      This run only
                    </button>
                    {mode==="local" && ["capture_download","upload_file","select","fill"].includes(item.actionType) &&
                      !item.targetSummary.includes("[redacted]") && !item.targetSummary.includes("@e") &&
                      <button className="btn-secondary btn-sm" disabled={isWorking}
                        onClick={()=>void onDecideApproval(item.id,"approved",true)}>Remember this workflow</button>}
                  </div>
                </div>
              );
            })}

            {/* 2. Site Policy Proposals */}
            {visibleProposals.map((item) => {
              const focusId = `proposal:${item.id}`;
              const resolved = resolvedProposals[item.id];
              const expiry = !resolved ? formatExpiry(item.expiresAt) : "";
              const isScoped = Boolean(item.actionCategory);
              const wildcardOrigin =
                !resolved && !isScoped ? deriveWildcardBaseOrigin(item.origin) : null;
              const useWildcard = Boolean(wildcardOrigin && wildcardProposalIds[item.id]);

              return (
                <div
                  key={item.id}
                  data-focus-id={focusId}
                  role="listitem"
                  className={[
                    "pending-row",
                    resolved ? "is-resolved" : "",
                    highlightId === focusId ? "is-search-highlight" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className="pending-row-info" title={item.reason || undefined}>
                    <div className="site-origin-line">
                      <SiteFavicon originOrHost={item.origin} mode={mode} size={15} className="icon-bay is-sm" />
                      <strong className="mono">
                        {useWildcard && wildcardOrigin
                          ? formatSiteDisplayHost(wildcardOrigin)
                          : formatHost(item.origin)}
                      </strong>
                      {renderInlineStatus(resolved?.state)}
                      {item.actionCategory && (
                        <span className="badge is-warn">
                          {formatActionCategoryLabel(item.actionCategory)}
                        </span>
                      )}
                      <span className="badge is-muted">
                        Requested: {formatTierLabel(item.requestedTier)}
                      </span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                    {wildcardOrigin && (
                      <label className="wildcard-optin-chip">
                        <input
                          type="checkbox"
                          checked={useWildcard}
                          onChange={(e) =>
                            setWildcardProposalIds((prev) => ({
                              ...prev,
                              [item.id]: e.target.checked,
                            }))
                          }
                        />
                        <span>Apply to {formatSiteDisplayHost(wildcardOrigin)}</span>
                      </label>
                    )}
                  </div>

                  {resolved ? (
                    <SegmentedControl
                      className="tier-control"
                      ariaLabel={`Choose permission for ${formatHost(item.origin)}`}
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
                      disabled={isScoped}
                      title={
                        isScoped
                          ? `Scoped ${item.actionCategory} rule saved; edit custom action rules in Advanced rules`
                          : undefined
                      }
                      value={resolved.mode}
                      onChange={(nextMode) => onDecideProposalTier(item, nextMode)}
                      options={TIER_OPTIONS}
                    />
                  ) : (
                    <SegmentedControl
                      className="tier-control is-pending-tier"
                      ariaLabel={`Choose permission for ${formatHost(item.origin)}`}
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
                      value="pending"
                      onChange={(nextMode) => {
                        if (nextMode !== "pending") {
                          onDecideProposalTier(item, nextMode, { useWildcard });
                        }
                      }}
                      options={PENDING_TIER_OPTIONS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : isEmptyReviewed ? (
        <div className="profile-empty-reviewed">
          <button
            type="button"
            className="empty-dashed-cta"
            onClick={() => onOpenAddSite(profileKey)}
          >
            <PortalIcon name="plus" size={14} />
            <span>Add first site</span>
          </button>
        </div>
      ) : (
        <div className="site-list" role="list">
          {siteRows.map((row) => {
            const drawerSummary = formatSiteSummary(row);
            const shortExpiry = row.expiresAt && !row.isExpired ? formatShortExpiry(row.expiresAt) : "";
            const fullHost = formatHost(row.origin);
            const badge = row.isExpired ? { label: "Expired", tone: "danger" }
              : row.grantedBy === "agent" ? { label: "Agent-added", tone: "warn" }
              : row.hasCustomRules ? { label: "Custom", tone: "warn" }
              : authBadgeLabel(row.authState, profile.isProtected);
            const saveState = rowSaveStates[`site:${row.key}`];
            const isExpanded = expandedSiteKey === row.key;
            const wildcardCandidate = !row.isWildcard
              ? deriveWildcardBaseOrigin(row.origin)
              : null;
            const unwrappedOrigin = row.isWildcard ? unwrapWildcardOrigin(row.origin) : null;
            const drawerClients = hubClients.length > 0 ? hubClients : [];

            return (
              <div
                key={row.key}
                data-focus-id={row.focusId}
                className={[
                  "site-row-card",
                  isExpanded ? "is-expanded" : "",
                  highlightId === row.focusId ? "is-search-highlight" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                role="listitem"
              >
                <div className="site-row">
                  <div className="site-identity">
                    <SiteFavicon originOrHost={row.origin} mode={mode} size={16} className="icon-bay" />
                    <div className="site-meta">
                      <div className="site-origin-line">
                        <SiteHost host={fullHost} />
                        {saveState ? renderInlineStatus(saveState) : badge && (
                          <span className={"badge is-" + badge.tone}>{badge.label}</span>
                        )}
                      </div>
                      {shortExpiry && (
                        <span className="site-expiry-meta" title={formatExpiry(row.expiresAt!)}>
                          <PortalIcon name="clock" size={11} />
                          <span>{shortExpiry}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="site-row-controls">
                    <button
                      type="button"
                      className={
                        isExpanded || row.hasCustomRules
                          ? "site-customize-btn is-active"
                          : "site-customize-btn"
                      }
                      aria-expanded={isExpanded}
                      aria-label={`Customize ${formatHost(row.origin)}`}
                      title="Customize capabilities, AI clients, and domain scope"
                      onClick={() =>
                        setExpandedSiteKey((prev) => (prev === row.key ? null : row.key))
                      }
                    >
                      <PortalIcon name="sliders" size={14} />
                    </button>

                    <SegmentedControl
                      className="tier-control"
                      ariaLabel={`Permission mode for ${formatHost(row.origin)}`}
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
                      value={row.interactMode}
                      onChange={(nextMode) =>
                        onSelectSiteMode({
                          profileId: row.profileId,
                          origin: row.origin,
                          interactMode: nextMode,
                          nodeId: row.nodeId,
                          clientId: row.clientId,
                          clientIds: row.clientIds,
                          policies: row.policies,
                          actionRules: row.actionRules,
                          existingPolicyId: row.policyId,
                        })
                      }
                      options={TIER_OPTIONS}
                    />
                  </div>
                </div>

                {isExpanded && (
                  <div className="site-customize-drawer" aria-label={`Customize ${formatHost(row.origin)}`}>
                    <div className="customize-scope-bar">
                      <div className="customize-host-group">
                        <strong className="mono site-full-host">{fullHost}</strong>
                        {drawerSummary && <span className="site-cap-sub">{drawerSummary}</span>}
                      </div>
                      {row.grantedBy === "agent" && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={saveState === "saving"}
                          onClick={() => onCustomizeSite({ row, kind: "revoke-agent" })}
                        >
                          Revoke agent access
                        </button>
                      )}
                    </div>
                    <div className="customize-section">
                      <span className="customize-heading">Capabilities</span>
                      <div className="customize-checks">
                        {CAPABILITY_GROUPS.map((group) => {
                          const enabled = isCapabilityEnabled(
                            group,
                            row.actionRules,
                            row.interactMode
                          );
                          return (
                            <label key={group.id} className="customize-check-item">
                              <input
                                type="checkbox"
                                checked={enabled}
                                disabled={row.interactMode === "deny"}
                                onChange={(e) =>
                                  onCustomizeSite({
                                    row,
                                    kind: "capabilities",
                                    capabilityPatch: buildCapabilityPatch(group, e.target.checked),
                                  })
                                }
                              />
                              <span>{group.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {drawerClients.length > 0 && (
                      <div className="customize-section">
                        <span className="customize-heading">AI clients</span>
                        <div className="customize-checks">
                          {drawerClients.map((client) => {
                            const hasPolicy = row.clientIds.includes(client.id);
                            const isOnlyRemaining = hasPolicy && row.clientIds.length <= 1;
                            return (
                              <label key={client.id} className="customize-check-item">
                                <input
                                  type="checkbox"
                                  checked={hasPolicy}
                                  disabled={isOnlyRemaining}
                                  title={
                                    isOnlyRemaining
                                      ? "Use Deny above to block this site for all clients"
                                      : undefined
                                  }
                                  onChange={(e) =>
                                    onCustomizeSite({
                                      row,
                                      kind: "client",
                                      clientId: client.id,
                                      clientEnabled: e.target.checked,
                                    })
                                  }
                                />
                                <span>{client.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {(wildcardCandidate || unwrappedOrigin) && (
                      <div className="customize-scope-bar">
                        <span className="customize-heading">Domain scope</span>
                        {wildcardCandidate ? (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() =>
                              onCustomizeSite({
                                row,
                                kind: "scope",
                                targetOrigin: wildcardCandidate,
                              })
                            }
                          >
                            <span>Expand to {formatSiteDisplayHost(wildcardCandidate)}</span>
                          </button>
                        ) : (
                          unwrappedOrigin && (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              onClick={() =>
                                onCustomizeSite({
                                  row,
                                  kind: "scope",
                                  targetOrigin: unwrappedOrigin,
                                })
                              }
                            >
                              <span>Narrow to {formatHost(unwrappedOrigin)}</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(functionalBlocked.length > 0 || trackerBlocked.length > 0) && (
        <details
          className="blocked-assets-disclosure"
          open={blockedOpen}
          onToggle={(e) => setBlockedOpen(e.currentTarget.open)}
        >
          <summary className="blocked-assets-summary">
            <span className="disclosure-title-inline">
              <span>Background assets blocked</span>
              <span className="badge is-muted tabular-nums">
                {unresolvedFunctionalBlockedCount > 0
                  ? unresolvedFunctionalBlockedCount
                  : functionalBlocked.length}
              </span>
            </span>
            <PortalIcon name="chevronDown" size={14} className="disclosure-caret" />
          </summary>

          <div className="pending-list" role="list">
            {functionalBlocked.map((item) => renderBlockedRow(item, false))}

            {trackerBlocked.length > 0 && (
              <div className="blocked-trackers-footer">
                <span className="muted-tag">
                  {trackerBlocked.length}{" "}
                  {trackerBlocked.length === 1 ? "tracker" : "trackers"} hidden
                </span>
                <button
                  type="button"
                  className="profile-clear-link"
                  onClick={() => setShowHiddenTrackers((prev) => !prev)}
                >
                  {showHiddenTrackers ? "Hide" : "Show"}
                </button>
              </div>
            )}

            {showHiddenTrackers &&
              trackerBlocked.map((item) => renderBlockedRow(item, true))}
          </div>
        </details>
      )}
    </div>
  );
}
