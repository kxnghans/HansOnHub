import type { ReactNode } from "react";
import type { CloudEnvKey, PortalMode, PortalNode, PortalPage, PortalStatusSummary } from "../types";
import { computePortalStatusBadge } from "../utils/portal-status";
import { BrandLogo } from "./BrandLogo";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

interface PortalHeaderProps {
  mode: PortalMode;
  env: CloudEnvKey;
  resolvedTheme: "dark" | "light";
  requiresSignIn: boolean;
  activePage: PortalPage;
  onSelectPage: (page: PortalPage) => void;
  onBrandClick: () => void;
  searchSlot?: ReactNode;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  pendingCount: number;
  refreshing: boolean;
  onRefresh: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
}

const NAV_ITEMS: ReadonlyArray<{ id: PortalPage; label: string }> = [
  { id: "workspace", label: "Workspace & Policies" },
  { id: "account", label: "Account & Devices" },
  { id: "billing", label: "Usage & Billing" },
  { id: "privacy", label: "Data & Privacy" },
];

export function PortalHeader({
  mode,
  env,
  resolvedTheme,
  requiresSignIn,
  activePage,
  onSelectPage,
  onBrandClick,
  searchSlot,
  status,
  nodes,
  pendingCount,
  refreshing,
  onRefresh,
  drawerOpen,
  onToggleDrawer,
}: PortalHeaderProps) {
  const badge = computePortalStatusBadge(mode, status, nodes, requiresSignIn);

  return (
    <header className="portal-header">
      <div className="portal-header-inner">
        <div className="portal-brand-cluster">
          <button
            type="button"
            className="portal-brand"
            onClick={onBrandClick}
            aria-label="HansOnHub Workspace"
          >
            <BrandLogo mode={mode} env={env} resolvedTheme={resolvedTheme} size={28} />
            <span className="portal-brand-name">HansOnHub</span>
          </button>

          {mode === "cloud" ? (
            <div
              className="surface-switch"
              role="group"
              aria-label="Switch between landing site and Control Portal"
            >
              <a
                className="surface-switch-item is-home-btn"
                href="/"
                title="HansOnHub Home"
                aria-label="Go to HansOnHub landing page"
              >
                <PortalIcon name="home" size={13} />
              </a>
              <button
                type="button"
                className={`surface-switch-item is-active is-${badge.tone}`}
                aria-current="page"
                title={`Control Portal (${badge.label})`}
                aria-label={`Control Portal, ${badge.label}`}
                onClick={onBrandClick}
              >
                <span className="status-dot" aria-hidden="true" />
                <span>Portal</span>
              </button>
            </div>
          ) : (
            <span
              className={`portal-brand-pill is-${badge.tone}`}
              title={badge.label}
              aria-label={badge.label}
            >
              <span className="status-dot" aria-hidden="true" />
              <span>Local</span>
            </span>
          )}
        </div>

        {!requiresSignIn && (activePage === "oauth" || activePage === "pair" ? (
          <nav className="portal-nav" aria-label="Return to workspace">
            <button
              type="button"
              className="header-back-link"
              onClick={() => onSelectPage("workspace")}
            >
              <span aria-hidden="true">←</span>
              <span>Workspace</span>
            </button>
          </nav>
        ) : (
          <nav className="portal-nav" aria-label="Control Portal Navigation">
            <SegmentedControl
              className="portal-nav-pill"
              ariaLabel="Control Portal Navigation"
              role="tablist"
              display="text-only"
              size="sm"
              value={activePage}
              onChange={onSelectPage}
              options={NAV_ITEMS.map((item) => ({
                value: item.id,
                label: item.label,
                tone: "accent" as const,
                count: item.id === "workspace" && pendingCount > 0 ? pendingCount : undefined,
              }))}
            />
          </nav>
        ))}

        <div className="portal-header-right">
          {!requiresSignIn && activePage !== "oauth" && activePage !== "pair" && (
            <>
              {pendingCount > 0 && (
                <button
                  type="button"
                  className="header-alert-pill mobile-only-flex"
                  aria-label={`${pendingCount} pending ${pendingCount === 1 ? "notification" : "notifications"}`}
                  title="Jump to pending notifications"
                  onClick={() => onSelectPage("workspace")}
                >
                  <PortalIcon name="bell" size={13} />
                  <span className="tabular-nums">{pendingCount}</span>
                </button>
              )}

              {searchSlot}
            </>
          )}

          {!requiresSignIn && (activePage === "oauth" || activePage === "pair") && (
            <button
              type="button"
              className="icon-btn header-refresh-btn"
              aria-label="Refresh workspace"
              title="Refresh now"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <PortalIcon
                name="refresh"
                size={15}
                className={refreshing ? "is-spinning" : undefined}
              />
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            aria-label={drawerOpen ? "Close menu" : "Open menu"}
            aria-expanded={drawerOpen}
            aria-controls="portal-burger-drawer"
            onClick={onToggleDrawer}
          >
            <PortalIcon name={drawerOpen ? "close" : "menu"} size={18} />
          </button>
        </div>
      </div>
    </header>
  );
}
