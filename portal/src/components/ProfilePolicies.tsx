import { NotificationAge } from "./NotificationAge";
import { WorkflowApproval } from "./WorkflowApproval";
import { Binary } from "./ScopePicker";
import { writeActions, fileActions } from "../utils/site-policy";
import { tierToInteractMode, interactModeToTier } from "../utils/workspace";
import { useMemo, useState } from "react";
import type {
  DomainAuthState,
  PermissionTier,
  PortalAdapter,
  PortalApproval,
  PortalClient,
  PortalMode,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
} from "../types";
import { deriveWildcardBaseOrigin, formatSiteDisplayHost, unwrapWildcardOrigin } from "../utils/origin-scope";
import {
  formatActionCategoryLabel,
  formatExpiry,
  formatHost,
  formatShortExpiry,
  formatTierLabel,
  getActiveHubClients,
  type ResolvedProposalEntry,
  type SiteRow,
} from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";
import { PolicyRequestActions } from "./PolicyRequestActions";
import { ClientBadge } from "./ClientBadge";

export interface SiteCustomizePayload {
  row: SiteRow;
  kind: "capabilities" | "client" | "scope" | "revoke-agent" | "remove";
  capabilityPatch?: Record<string, PermissionTier | null>;
  clientId?: string;
  clientEnabled?: boolean;
  targetOrigin?: string;
}

export interface ProfilePoliciesProps {
  adapter?: PortalAdapter;
  mode: PortalMode;
  profile: PortalProfile;
  deviceName?: string;
  strictMode?: boolean;
  clients: PortalClient[];
  activeTab: "pending" | "reviewed";
  siteRows: SiteRow[];
  pendingApprovals: PortalApproval[];
  nowMs?: number;
  visibleProposals: PortalPolicyProposal[];
  highlightId: string | null;
  rowSaveStates: Record<string, "saving" | "saved">;
  resolvedProposals: Record<string, ResolvedProposalEntry>;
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
  onDecideApproval: (
    approvalId: string,
    decision: "approved" | "denied",
    remember?: boolean
  ) => Promise<void>;
  onAddSite?: () => void;
}

const TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "deny">> = [
  { value: "deny", label: "Block", tone: "deny" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "allow", label: "Allow", tone: "allow" },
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
    label: "Read",
    shortBlockedLabel: "no read",
    categories: ["read", "scroll"],
  },
  {
    id: "write",
    label: "Write",
    shortBlockedLabel: "no writes",
    categories: writeActions.filter((a) => a !== "submit"),
  },
  {
    id: "files",
    label: "Files",
    shortBlockedLabel: "no files",
    categories: fileActions,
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
      <span className="site-host-end">
        <bdi dir="ltr">{rest.slice(split)}</bdi>
      </span>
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

/* Embedded Policies & Approvals panel scoped directly to the active selected profile. */
export function ProfilePolicies({
  adapter,
  mode,
  profile,
  strictMode = false,
  clients,
  activeTab,
  siteRows,
  pendingApprovals,
  nowMs,
  visibleProposals,
  highlightId,
  rowSaveStates,
  resolvedProposals,
  decidingApprovals,
  resolvedInProfileCount,
  formatClientName,
  onClearResolved,
  onSelectSiteMode,
  onCustomizeSite,
  onDecideProposalTier,
  onDecideApproval,
  onAddSite,
}: ProfilePoliciesProps) {
  const [expandedSiteKey, setExpandedSiteKey] = useState<string | null>(null);
  const [wildcardProposalIds, setWildcardProposalIds] = useState<Record<string, boolean>>({});



  const hubClients = useMemo(() => getActiveHubClients(clients, profile.nodeId), [clients, profile.nodeId]);

  const totalPendingVisible = pendingApprovals.length + visibleProposals.length;
  const isEmptyReviewed = activeTab === "reviewed" && siteRows.length === 0;

  const formatSiteSummary = (row: SiteRow): string => {
    const parts: string[] = [];
    if (row.interactMode === "approve") {
      const readOn = isCapabilityEnabled(CAPABILITY_GROUPS[0]!, row.actionRules, row.interactMode);
      const writeOn = isCapabilityEnabled(CAPABILITY_GROUPS[1]!, row.actionRules, row.interactMode);
      if (readOn && writeOn) parts.push("Reads auto · writes ask");
      else if (readOn) parts.push("Reads auto");
      else if (writeOn) parts.push("Writes ask");
    }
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

  return (
    <div className="profile-policies-wrap" aria-label={`Policies and approvals for ${profile.name}`}>
      <div className="profile-policies-head">
        <div className="profile-policies-title-row">
          {activeTab === "pending" && resolvedInProfileCount > 0 && (
            <button type="button" className="profile-clear-link" onClick={onClearResolved}>
              Clear resolved ({resolvedInProfileCount})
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
                    highlightId === focusId
                      ? "notif-card is-policy pending-row is-approval-card is-search-highlight"
                      : "notif-card is-policy pending-row is-approval-card"
                  }
                >
                  <div className="notif-card-top">
                    <div className="needs-you-title-row">
                      <span className="needs-you-icon is-warn" aria-hidden="true">
                        <PortalIcon name="zap" size={14} />
                      </span>
                      <strong>Approval</strong>
                      <span className="needs-you-sep" aria-hidden="true">·</span>
                      <ClientBadge client={formatClientName(item.clientId)} size="xs" />
                    </div>
                    <div className="notif-card-top-meta">
                      <NotificationAge timestamp={item.createdAt} nowMs={nowMs} />
                      <span className="badge is-warn">
                        {((item.actionType || "action").replaceAll("_", " ")).replace(/^[a-z]/, (c) => c.toUpperCase())}
                      </span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                  </div>
                  <div className="notif-divider" aria-hidden="true" />
                  <div className="notif-card-body is-stacked">
                    <div className="needs-you-inner-box">
                      <div className="needs-you-chip-row">
                        <span className="needs-you-chip">
                          <SiteFavicon originOrHost={item.origin} mode={mode} size={13} className="site-favicon-inline" />
                          <span className="mono">{formatHost(item.origin)}</span>
                        </span>
                        <span className="needs-you-chip is-muted">
                          <PortalIcon name="layers" size={12} />
                          <span>{profile.name}</span>
                        </span>
                      </div>
                      {item.targetSummary && (
                        <p className="needs-you-prompt-note">{item.targetSummary}</p>
                      )}
                    </div>

                    <WorkflowApproval
                      item={item}
                      adapter={adapter}
                      isWorking={isWorking}
                      onDecideApproval={onDecideApproval}
                    />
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
              const wildcardOrigin = !resolved && !isScoped ? deriveWildcardBaseOrigin(item.origin) : null;
              const useWildcard = Boolean(wildcardOrigin && wildcardProposalIds[item.id]);

              return (
                <div
                  key={item.id}
                  data-focus-id={focusId}
                  role="listitem"
                  className={[
                    "notif-card is-policy pending-row is-policy-card",
                    resolved ? "is-resolved" : "",
                    highlightId === focusId ? "is-search-highlight" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className="notif-card-top">
                    <div className="needs-you-title-row">
                      <span className="needs-you-icon" aria-hidden="true">
                        <PortalIcon name="shield" size={14} />
                      </span>
                      <strong>Policy</strong>
                      <span className="needs-you-sep" aria-hidden="true">·</span>
                      <ClientBadge client={formatClientName(item.clientId)} size="xs" />
                    </div>
                    <div className="notif-card-top-meta">
                      {renderInlineStatus(resolved?.state)}
                      <NotificationAge timestamp={item.createdAt} nowMs={nowMs} />
                      {item.actionCategory && (
                        <span className="badge is-warn">
                          {formatActionCategoryLabel(item.actionCategory)}
                        </span>
                      )}
                      <span className={item.requestedTier === "auto" ? "badge is-good" : item.requestedTier === "block" ? "badge is-danger" : "badge is-warn"}>
                        {formatTierLabel(item.requestedTier)}
                      </span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                  </div>
                  <div className="notif-divider" aria-hidden="true" />
                  <div className="notif-card-body is-stacked">
                    <div className="needs-you-inner-box" title={item.reason || undefined}>
                      <div className="needs-you-chip-row">
                        <span className="needs-you-chip">
                          <SiteFavicon originOrHost={item.origin} mode={mode} size={13} className="site-favicon-inline" />
                          <span className="mono">
                            {useWildcard && wildcardOrigin
                              ? formatSiteDisplayHost(wildcardOrigin)
                              : formatHost(item.origin)}
                          </span>
                        </span>
                        <span className="needs-you-chip is-muted">
                          <PortalIcon name="layers" size={12} />
                          <span>{profile.name}</span>
                        </span>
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
                      <PolicyRequestActions
                        proposal={item}
                        reviewedScope={useWildcard ? wildcardOrigin ?? undefined : undefined}
                        onDeny={() => onDecideProposalTier(item, "deny")}
                        onApprove={(nextMode) => onDecideProposalTier(item, nextMode, { useWildcard })}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : isEmptyReviewed ? (
        <div className="empty-policy-well">
          <div className="empty-policy-copy">
            <PortalIcon name="shield" size={14} className="empty-policy-icon" />
            <span>
              {strictMode
                ? "No sites allowed yet — add a site to grant access."
                : "Open by default — add a site to set Ask or Block."}
            </span>
          </div>
          {onAddSite && (
            <button type="button" className="btn-ghost btn-sm empty-policy-action" onClick={onAddSite}>
              <PortalIcon name="plus" size={12} />
              <span>Add site</span>
            </button>
          )}
        </div>
      ) : (
        <div className="site-list" role="list">
          {siteRows.map((row) => {
            const drawerSummary = formatSiteSummary(row);
            const shortExpiry = row.expiresAt && !row.isExpired ? formatShortExpiry(row.expiresAt) : "";
            const fullHost = formatHost(row.origin);
            const badge = row.isExpired
              ? { label: "Expired", tone: "danger" }
              : row.grantedBy === "agent"
                ? { label: "Agent-added", tone: "warn" }
                : row.hasCustomRules && row.interactMode !== "deny"
                  ? { label: "Custom", tone: "warn" }
                  : authBadgeLabel(row.authState, profile.isProtected);
            const saveState = rowSaveStates[`site:${row.key}`];
            const isExpanded = expandedSiteKey === row.key;
            const wildcardCandidate = !row.isWildcard ? deriveWildcardBaseOrigin(row.origin) : null;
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
                        {saveState
                          ? renderInlineStatus(saveState)
                          : badge && <span className={"badge is-" + badge.tone}>{badge.label}</span>}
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
                      onClick={() => setExpandedSiteKey((prev) => (prev === row.key ? null : row.key))}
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
                      value={row.hasMixedModes ? null : row.interactMode}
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
                      <span className="customize-heading">Detailed capabilities</span>
                      <div className="customize-checks">
                        {CAPABILITY_GROUPS.map((group) => {
                          const enabled = isCapabilityEnabled(group, row.actionRules, row.interactMode);
                          return (
                            <Binary
                              key={group.id}
                              label={group.label}
                              on={enabled}
                              disabled={row.interactMode === "deny" || saveState === "saving"}
                              change={(v) =>
                                onCustomizeSite({
                                  row,
                                  kind: "capabilities",
                                  capabilityPatch: buildCapabilityPatch(group, v),
                                })
                              }
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="customize-submit-row">
                      <span className="customize-submit-label">Submit &amp; delete</span>
                      <SegmentedControl
                        className="tier-control"
                        ariaLabel="Submit and delete actions"
                        role="radiogroup"
                        size="sm"
                        equalWidth
                        disabled={row.interactMode === "deny" || saveState === "saving"}
                        options={TIER_OPTIONS}
                        value={
                          row.actionRules?.submit
                            ? tierToInteractMode(row.actionRules.submit)
                            : row.interactMode
                        }
                        onChange={(v) =>
                          onCustomizeSite({
                            row,
                            kind: "capabilities",
                            capabilityPatch: { submit: interactModeToTier(v) },
                          })
                        }
                      />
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
                                      ? "Use Block above to block this site for all clients"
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

                    {(wildcardCandidate || unwrappedOrigin || row.policies.length > 0) && (
                      <div className="customize-scope-bar">
                        <div className="row-actions">
                          {wildcardCandidate ? (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              disabled={saveState === "saving"}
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
                                disabled={saveState === "saving"}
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
                        {row.policies.length > 0 && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm is-danger"
                            disabled={saveState === "saving"}
                            onClick={() => {
                              setExpandedSiteKey(null);
                              onCustomizeSite({ row, kind: "remove" });
                            }}
                          >
                            Remove site
                          </button>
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

    </div>
  );
}
