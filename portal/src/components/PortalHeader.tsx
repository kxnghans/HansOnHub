import type { ReactNode } from "react";
import type { CloudEnvKey, PortalMode, PortalNode, PortalPage, PortalStatusSummary } from "../types";
import { BrandLogo } from "./BrandLogo";
import { PortalIcon } from "./Icons";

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
  { id: "workspace", label: "Workspace" },
  { id: "billing", label: "Usage & Billing" },
  { id: "privacy", label: "Data & Privacy" },
  { id: "account", label: "Account" },
];

/* Derive a calm, accurate connection state instead of flashing scary offline errors on empty accounts. */
function computeStatusBadge(mode: PortalMode, status: PortalStatusSummary, nodes: PortalNode[]) {
  if (status.paused) {
    return { tone: "warn" as const, label: "Paused" };
  }
  if (mode === "local") {
    return status.connected
      ? { tone: "good" as const, label: "Local Mode" }
      : { tone: "muted" as const, label: "Disconnected" };
  }
  const onlineCount = nodes.filter((node) => node.status === "online").length;
  if (onlineCount > 0) {
    return {
      tone: "good" as const,
      label: onlineCount === 1 ? "Connected" : `${onlineCount} Online`,
    };
  }
  if (nodes.length === 0) {
    return { tone: "muted" as const, label: "No Node Paired" };
  }
  return { tone: "warn" as const, label: "Nodes Offline" };
}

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
  const badge = computeStatusBadge(mode, status, nodes);

  return (
    <header className="portal-header">
      <div className="portal-header-inner">
        <button
          type="button"
          className="portal-brand"
          onClick={onBrandClick}
          aria-label="HansOnHub Workspace"
        >
          <BrandLogo mode={mode} env={env} resolvedTheme={resolvedTheme} size={28} />
          <span className="portal-brand-name">HansOnHub</span>
          <span className="portal-brand-pill">{mode === "local" ? "Local" : "Portal"}</span>
        </button>

        {!requiresSignIn && (
          <nav className="portal-nav" aria-label="Control Portal Navigation">
            {NAV_ITEMS.map((item) => {
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? "portal-nav-link is-active" : "portal-nav-link"}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectPage(item.id)}
                >
                  <span>{item.label}</span>
                  {item.id === "workspace" && pendingCount > 0 && (
                    <span className="portal-nav-count" aria-label={`${pendingCount} pending`}>
                      {pendingCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        <div className="portal-header-right">
          {!requiresSignIn && (
            <>
              {searchSlot}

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

              <button
                type="button"
                className={`status-pill is-${badge.tone}`}
                onClick={() => onSelectPage("account")}
                title="View paired machines and connection status"
              >
                <span className="status-dot" aria-hidden="true" />
                <span>{badge.label}</span>
              </button>
            </>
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
