import type {
  DomainAuthState,
  PortalApproval,
  PortalBlockedOrigin,
  PortalPolicyProposal,
  PortalProfile,
} from "../types";
import {
  formatActionCategoryLabel,
  formatExpiry,
  formatHost,
  formatTierLabel,
  hostGlyph,
  makeBlockedKey,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type SiteRow,
} from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

export interface ProfilePoliciesProps {
  profile: PortalProfile;
  profileKey: string;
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
    existingPolicyId?: string;
  }) => void;
  onDecideProposalTier: (proposal: PortalPolicyProposal, mode: "allow" | "approve" | "deny") => void;
  onDecideBlockedOrigin: (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => void;
  onDecideApproval: (approvalId: string, decision: "approved" | "denied") => Promise<void>;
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

function authBadgeLabel(state: DomainAuthState, isProtected?: boolean): { label: string; tone: string } {
  if (isProtected) return { label: "Protected", tone: "warn" };
  if (state === "signed_in") return { label: "Signed in", tone: "good" };
  if (state === "signed_out") return { label: "Signed out", tone: "muted" };
  return { label: "Synced", tone: "muted" };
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
  profile,
  profileKey,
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
  onDecideProposalTier,
  onDecideBlockedOrigin,
  onDecideApproval,
  onOpenAddSite,
}: ProfilePoliciesProps) {
  const totalPendingVisible = pendingApprovals.length + visibleProposals.length;
  const unresolvedBlockedCount = visibleBlockedOrigins.filter(
    (b) => !resolvedBlocked[makeBlockedKey(b)]
  ).length;
  const isEmptyReviewed = activeTab === "reviewed" && siteRows.length === 0;

  const formatCapabilitySummary = (interactMode: "allow" | "approve" | "deny"): string => {
    if (interactMode === "allow") return "Read & writes auto";
    if (interactMode === "approve") return "Read auto · writes ask";
    return "Blocked";
  };

  const formatResourceTypesLabel = (types: string[]): string => {
    if (types.length === 0) return "asset";
    return types.slice(0, 2).map((t) => t.replace(/_/g, " ")).join(" · ");
  };

  return (
    <div className="profile-policies-wrap" aria-label={`Policies and approvals for ${profile.name}`}>
      <div className="profile-policies-head">
        <div className="profile-policies-title-row">
          <h2 className="profile-policies-heading">Policies &amp; Approvals</h2>
          {activeTab === "pending" && resolvedInProfileCount > 0 && (
            <button
              type="button"
              className="profile-clear-link"
              onClick={onClearResolved}
            >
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
            {/* 1. Live Write Approvals (final once executed, no Undo) */}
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
                      ? "pending-row is-search-highlight"
                      : "pending-row"
                  }
                >
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      <span className="badge is-warn">{item.actionType}</span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                    <p className="pending-reason">
                      {formatClientName(item.clientId)}: {item.targetSummary}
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
                      Approve once
                    </button>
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
                      <strong className="mono">{formatHost(item.origin)}</strong>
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
                          onDecideProposalTier(item, nextMode);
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
            className="btn-secondary btn-sm"
            onClick={() => onOpenAddSite(profileKey)}
          >
            <PortalIcon name="plus" size={14} />
            <span>Add first site</span>
          </button>
        </div>
      ) : (
        <div className="site-list" role="list">
          {siteRows.map((row) => {
            const authBadge = authBadgeLabel(row.authState, profile.isProtected);
            const saveState = rowSaveStates[`site:${row.key}`];

            return (
              <div
                key={row.key}
                data-focus-id={row.focusId}
                className={
                  highlightId === row.focusId
                    ? "site-row is-search-highlight"
                    : "site-row"
                }
                role="listitem"
              >
                <div className="site-identity">
                  <span className="icon-bay" aria-hidden="true">
                    {hostGlyph(row.origin)}
                  </span>
                  <div className="site-meta">
                    <div className="site-origin-line">
                      <strong className="mono">{formatHost(row.origin)}</strong>
                      <span className={`badge is-${authBadge.tone}`}>{authBadge.label}</span>
                      {renderInlineStatus(saveState)}
                    </div>
                    <span className="site-cap-sub">
                      {formatCapabilitySummary(row.interactMode)}
                    </span>
                  </div>
                </div>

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
                      existingPolicyId: row.policyId,
                    })
                  }
                  options={TIER_OPTIONS}
                />
              </div>
            );
          })}
        </div>
      )}

      {visibleBlockedOrigins.length > 0 && (
        <details
          className="blocked-assets-disclosure"
          open={Boolean(highlightId && highlightId.startsWith("blocked:"))}
        >
          <summary className="blocked-assets-summary">
            <span className="disclosure-title-inline">
              <span>Background assets blocked</span>
              <span className="badge is-muted tabular-nums">
                {unresolvedBlockedCount > 0 ? unresolvedBlockedCount : visibleBlockedOrigins.length}
              </span>
            </span>
            <PortalIcon name="chevronDown" size={14} className="disclosure-caret" />
          </summary>

          <div className="pending-list" role="list">
            {visibleBlockedOrigins.map((item) => {
              const key = makeBlockedKey(item);
              const focusId = `blocked:${key}`;
              const resolved = resolvedBlocked[key];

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
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      {renderInlineStatus(resolved?.state)}
                      <span className="badge is-muted">
                        {formatResourceTypesLabel(item.resourceTypes ?? [])}
                      </span>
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
            })}
          </div>
        </details>
      )}
    </div>
  );
}
