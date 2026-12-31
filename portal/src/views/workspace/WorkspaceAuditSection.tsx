import type { RefObject } from "react";
import { ClientBadge } from "../../components/ClientBadge";
import { PortalIcon } from "../../components/Icons";
import { ReadReceipt } from "../../components/ReadReceipt";
import { SegmentedControl } from "../../components/SegmentedControl";
import { SiteFavicon } from "../../components/SiteFavicon";
import type {
  PortalAuditEvent,
  PortalAuditFilter,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalOriginPolicy,
  PortalProfile,
} from "../../types";
import { readIssue, verifiedRead } from "../../utils/access";
import { formatHost } from "../../utils/workspace";
import {
  AUDIT_FILTERS,
  AUDIT_PREVIEW_COUNT,
  auditDecision,
  formatAuditAge,
} from "./types";

const AUDIT_ACTION_LABELS: Record<string, string> = {
  "admin.profile.create": "Created profile",
  "admin.profile.attach": "Attached profile",
  "admin.profile.update": "Updated profile",
  "admin.profile.delete": "Deleted profile",
  "admin.client.create": "Created client",
  "admin.client.rotate": "Rotated client token",
  "admin.client.revoke": "Revoked client",
  "admin.policy.grant": "Added site policy",
  "admin.policy.revoke": "Removed site policy",
  "cloud.policy.grant": "Synced site policy",
  "cloud.policy.revoke": "Removed site policy",
  "admin.nodes.pause": "Updated pause state",
  "admin.auth.bootstrap": "Guest console opened",
  "admin.auth.session": "Guest console session",
  "admin.peer.upsert": "Saved peer device",
  "admin.peer.remove": "Removed peer device",
  "daemon.recovered": "Daemon started",
  "daemon.watchdog.restart": "Memory recycle",
  "cloud.pairing.auto_rotate": "Rotated pairing key",
};

function formatAuditAction(action: string): string {
  if (AUDIT_ACTION_LABELS[action]) return AUDIT_ACTION_LABELS[action];
  const clean = action.replace(/^(admin|cloud|mcp|relay)\./, "").replace(/[._]+/g, " ").trim();
  return clean ? clean[0]!.toUpperCase() + clean.slice(1) : "Local event";
}

interface WorkspaceAuditSectionProps {
  mode: PortalMode;
  auditCount: number;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  nowTick: number;
  formatClientName: (clientId: string) => string;
  receipt?: PortalAuditEvent;
  onSetReceipt: (event: PortalAuditEvent | undefined) => void;
  showAllAudit: boolean;
  onSetShowAllAudit: (show: boolean) => void;
  auditFilter: PortalAuditFilter;
  onSetAuditFilter: (filter: PortalAuditFilter) => void;
  auditLoadingMore: boolean;
  auditLoadError: string | null;
  auditListRef: RefObject<HTMLDivElement | null>;
  auditSentinelRef: RefObject<HTMLDivElement | null>;
  snapshotLikelyTruncated: boolean;
  hasMoreAudit: boolean;
  filteredAudit: PortalAuditEvent[];
  auditCountBadge: string;
  auditCountTitle: string;
  onResetAuditHistory: (nextFilter: PortalAuditFilter) => void;
  onLoadMoreAudit: () => Promise<void>;
}

export function WorkspaceAuditSection({
  mode,
  auditCount,
  nodes,
  profiles,
  clients,
  policies,
  nowTick,
  formatClientName,
  receipt,
  onSetReceipt,
  showAllAudit,
  onSetShowAllAudit,
  auditFilter,
  onSetAuditFilter,
  auditLoadingMore,
  auditLoadError,
  auditListRef,
  auditSentinelRef,
  snapshotLikelyTruncated,
  hasMoreAudit,
  filteredAudit,
  auditCountBadge,
  auditCountTitle,
  onResetAuditHistory,
  onLoadMoreAudit,
}: WorkspaceAuditSectionProps) {
  return (
    <div className="workspace-disclosures">
      <details className="panel-card disclosure-card" open>
        <summary className="disclosure-summary">
          <div className="disclosure-title-inline">
            <strong>Recent activity</strong>
            <span className="badge is-muted tabular-nums" title={auditCountTitle}>{auditCountBadge}</span>
          </div>
          <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
        </summary>

        <div className="disclosure-body">
          <SegmentedControl
            className="is-audit-seg"
            ariaLabel="Filter audit events"
            role="tablist"
            size="sm"
            equalWidth
            value={auditFilter}
            onChange={(value) => {
              onSetAuditFilter(value);
              onResetAuditHistory(value);
              onSetShowAllAudit(false);
            }}
            options={AUDIT_FILTERS.map((tab) => ({
              value: tab.id,
              label: tab.label,
            }))}
          />

          {receipt && (
            <ReadReceipt
              event={receipt}
              {...{ nodes, profiles, clients, policies }}
              close={() => onSetReceipt(undefined)}
            />
          )}
          <div key={auditFilter} className={auditCount > 0 ? "audit-swap-panel portal-swap-in" : "portal-swap-in"}>
            {filteredAudit.length === 0 && !showAllAudit ? (
              <>
                <p className="empty-inline">
                  {snapshotLikelyTruncated && auditFilter !== "all"
                    ? "No matching events in the latest 100."
                    : "No matching events yet."}
                </p>
                {snapshotLikelyTruncated && auditFilter !== "all" && (
                  <button
                    type="button"
                    className="audit-view-all link-action"
                    aria-expanded={false}
                    aria-label="Search older matching audit events"
                    aria-controls="workspace-audit-list"
                    onClick={() => {
                      onResetAuditHistory(auditFilter);
                      onSetShowAllAudit(true);
                      void onLoadMoreAudit();
                    }}
                  >
                    Search older activity
                    <PortalIcon name="chevronRight" size={14} />
                  </button>
                )}
              </>
            ) : (
              <>
                <div
                  ref={auditListRef}
                  className={showAllAudit ? "audit-list is-expanded" : "audit-list"}
                  id="workspace-audit-list"
                >
                  {filteredAudit.length === 0 && showAllAudit && !auditLoadingMore && !hasMoreAudit ? (
                    <p className="empty-inline">No matching events in stored history.</p>
                  ) : (
                    (showAllAudit ? filteredAudit : filteredAudit.slice(0, AUDIT_PREVIEW_COUNT)).map((row) => {
                      const decision = auditDecision(row.decision);
                      const issue = readIssue(row);
                      const badgeTone = issue ? "" : decision === "blocked" ? "is-danger"
                        : decision === "pending" ? "is-warn" : decision === "allowed" ? "is-good" : "";
                      const label = issue ?? (decision === "blocked" ? "Blocked"
                        : decision === "pending" ? "Pending"
                        : decision === "allowed"
                          ? row.action === "mcp.sign_in" ? "Signed in"
                            : row.action === "mcp.insert_secret" ? "Secret filled" : "Allowed"
                          : row.decision);
                      return (
                        <div key={row.id} className="audit-row">
                          {row.clientId ? (
                            <ClientBadge
                              client={formatClientName(row.clientId)}
                              iconOnly
                              size="xs"
                              className="audit-client-icon"
                            />
                          ) : (
                            <span className="audit-client-icon" aria-label="System or operator event">
                              <PortalIcon name="layers" size={15} />
                            </span>
                          )}
                          <time className="audit-time mono" dateTime={row.ts} title={row.ts}>
                            {formatAuditAge(row.ts, nowTick)}
                          </time>
                          {verifiedRead(row) && row.origin && row.profileId && row.clientId && row.nodeId ? (
                            <button
                              type="button"
                              className="audit-origin audit-origin-with-icon link-action"
                              aria-label={"View verified read for " + formatHost(row.origin)}
                              onClick={() => onSetReceipt(row)}
                            >
                              <SiteFavicon originOrHost={row.origin} mode={mode} size={13} className="audit-site-favicon" />
                              <span className="mono-truncate">{formatHost(row.origin)} ›</span>
                            </button>
                          ) : (
                            <span className="audit-origin audit-origin-with-icon" title={row.origin || row.action}>
                              {row.origin && (
                                <SiteFavicon originOrHost={row.origin} mode={mode} size={13} className="audit-site-favicon" />
                              )}
                              <span className="mono-truncate">
                                {row.origin ? formatHost(row.origin) : formatAuditAction(row.action)}
                              </span>
                            </span>
                          )}
                          <span className={("badge " + badgeTone).trim()}>{label}</span>
                        </div>
                      );
                    })
                  )}
                  {showAllAudit && (
                    <div className="audit-pagination-status" role="status" aria-live="polite">
                      {auditLoadingMore ? (
                        <span className="audit-pagination-hint">Loading older activity…</span>
                      ) : auditLoadError ? (
                        <div className="audit-pagination-error">
                          <span>{auditLoadError}</span>
                          <button
                            type="button"
                            className="link-action"
                            onClick={() => void onLoadMoreAudit()}
                          >
                            Retry
                          </button>
                        </div>
                      ) : hasMoreAudit ? (
                        <button
                          type="button"
                          className="audit-load-more link-action"
                          onClick={() => void onLoadMoreAudit()}
                        >
                          Load more
                        </button>
                      ) : filteredAudit.length > AUDIT_PREVIEW_COUNT ? (
                        <span className="audit-pagination-hint">
                          {mode === "cloud"
                            ? "End of 60-day cloud history"
                            : "End of stored history (14d / 10k cap)"}
                        </span>
                      ) : null}
                      {hasMoreAudit && !auditLoadError && (
                        <div
                          ref={auditSentinelRef}
                          className="audit-pagination-sentinel"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  )}
                </div>
                {(filteredAudit.length > AUDIT_PREVIEW_COUNT || snapshotLikelyTruncated || showAllAudit) && (
                  <button
                    type="button"
                    className="audit-view-all link-action"
                    aria-expanded={showAllAudit}
                    aria-label={showAllAudit ? "Show recent audit events" : "View all audit events"}
                    aria-controls="workspace-audit-list"
                    onClick={() => {
                      if (showAllAudit) {
                        onResetAuditHistory(auditFilter);
                        onSetShowAllAudit(false);
                      } else {
                        onSetShowAllAudit(true);
                      }
                    }}
                  >
                    {showAllAudit ? "Show recent" : "View all"}
                    <PortalIcon name={showAllAudit ? "chevronDown" : "chevronRight"} size={14} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
