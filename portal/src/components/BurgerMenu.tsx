import { useEffect } from "react";
import { SITE_NAV_LINKS } from "../data/catalog";
import type {
  CloudEnvKey,
  PortalAccountInfo,
  PortalMode,
  PortalPage,
  PortalStatusSummary,
  ThemeMode,
} from "../types";
import { PortalIcon, type IconName } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

interface BurgerMenuProps {
  open: boolean;
  onClose: () => void;
  mode: PortalMode;
  requiresSignIn: boolean;
  activePage: PortalPage;
  onSelectPage: (page: PortalPage) => void;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  pendingCount: number;
  themeMode: ThemeMode;
  onSelectTheme: (mode: ThemeMode) => void;
  env?: CloudEnvKey;
  onSwitchEnv?: (env: CloudEnvKey) => void;
  onTogglePause: () => void;
  onRefresh: () => void;
  onOpenConnectClient: () => void;
  onSignOut?: () => void;
  busy: boolean;
}

const PORTAL_NAV_ITEMS: ReadonlyArray<{ id: PortalPage; label: string; icon: IconName }> = [
  { id: "profiles", label: "Profiles", icon: "globe" },
  { id: "policies", label: "Policies", icon: "layers" },
  { id: "billing", label: "Usage & Billing", icon: "creditCard" },
  { id: "privacy", label: "Data & Privacy", icon: "shield" },
  { id: "account", label: "Account", icon: "user" },
];

const THEME_OPTIONS: ReadonlyArray<{ id: ThemeMode; label: string; icon: IconName }> = [
  { id: "system", label: "System", icon: "monitor" },
  { id: "light", label: "Light", icon: "sun" },
  { id: "dark", label: "Dark", icon: "moon" },
];

function computeInitials(account: PortalAccountInfo): string {
  const source = (account.displayName || account.username || account.email || "HH").trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function BurgerMenu({
  open,
  onClose,
  mode,
  requiresSignIn,
  activePage,
  onSelectPage,
  account,
  status,
  pendingCount,
  themeMode,
  onSelectTheme,
  env,
  onSwitchEnv,
  onTogglePause,
  onRefresh,
  onOpenConnectClient,
  onSignOut,
  busy,
}: BurgerMenuProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const isFreeCloud = mode === "cloud" && !requiresSignIn && (status.planTier ?? "free") === "free";
  const callsUsed = status.monthlyCallsUsed ?? 0;
  const callCap = status.monthlyCallCap ?? 1000;
  const callsLeft = Math.max(0, callCap - callsUsed);

  const navigate = (page: PortalPage) => {
    onSelectPage(page);
    onClose();
  };

  return (
    <div className="drawer-backdrop" onClick={onClose} role="presentation">
      <aside
        id="portal-burger-drawer"
        className="burger-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Portal menu"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="burger-header">
          <span className="burger-title">Menu</span>
          <button type="button" className="icon-btn" aria-label="Close menu" onClick={onClose}>
            <PortalIcon name="close" size={16} />
          </button>
        </div>

        <div className="burger-scroll">
          {!requiresSignIn && mode === "cloud" && (
            <button
              type="button"
              className="burger-account-card mobile-only-flex"
              onClick={() => navigate("account")}
            >
              <span className="avatar-circle" aria-hidden="true">
                {computeInitials(account)}
              </span>
              <span className="burger-account-meta">
                <strong>{account.displayName || `@${account.username}`}</strong>
                <span>{account.email || `@${account.username}`}</span>
              </span>
              <PortalIcon name="chevronRight" size={16} className="muted-icon" />
            </button>
          )}

          {!requiresSignIn && (
            <section className="burger-section mobile-only-block">
              <div className="burger-section-label">Control Portal</div>
              <div className="burger-list">
                {PORTAL_NAV_ITEMS.map((item) => {
                  const active = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={active ? "burger-item is-active" : "burger-item"}
                      onClick={() => navigate(item.id)}
                    >
                      <PortalIcon name={item.icon} size={16} />
                      <span className="burger-item-label">{item.label}</span>
                      {item.id === "policies" && pendingCount > 0 && (
                        <span className="portal-nav-count">{pendingCount}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="burger-section">
            <div className="burger-section-label">HansOnHub Site</div>
            <div className="burger-list">
              {SITE_NAV_LINKS.map((link) => {
                const href = mode === "local" ? `https://hansonhub.dev${link.href}` : link.href;
                return (
                  <a
                    key={link.href}
                    className="burger-item"
                    href={href}
                    target={mode === "local" ? "_blank" : undefined}
                    rel={mode === "local" ? "noreferrer" : undefined}
                    onClick={onClose}
                  >
                    <span className="burger-item-label">{link.label}</span>
                    <PortalIcon name="chevronRight" size={14} className="muted-icon" />
                  </a>
                );
              })}
            </div>
          </section>

          {!requiresSignIn && (
            <section className="burger-section">
              <div className="burger-section-label">Portal Actions</div>
              {mode === "cloud" && (
                <button
                  type="button"
                  className="burger-quota-banner"
                  onClick={() => navigate("billing")}
                >
                  {isFreeCloud ? (
                    <>
                      <span>{callsLeft.toLocaleString()} / {callCap.toLocaleString()} relay calls left</span>
                      <span className="burger-quota-cta">Upgrade</span>
                    </>
                  ) : (
                    <>
                      <span>HansOn Relay · Active</span>
                      <span className="burger-quota-cta">Manage</span>
                    </>
                  )}
                </button>
              )}
              <div className="burger-list">
                <button
                  type="button"
                  className="burger-item"
                  disabled={busy}
                  onClick={() => {
                    onTogglePause();
                    onClose();
                  }}
                >
                  <PortalIcon name={status.paused ? "play" : "pause"} size={16} />
                  <span className="burger-item-label">
                    {status.paused ? "Resume All Nodes" : "Pause All Nodes"}
                  </span>
                </button>

                <button
                  type="button"
                  className="burger-item"
                  disabled={busy}
                  onClick={() => {
                    onRefresh();
                    onClose();
                  }}
                >
                  <PortalIcon name="refresh" size={16} />
                  <span className="burger-item-label">Refresh Sync</span>
                </button>

                <button
                  type="button"
                  className="burger-item"
                  onClick={() => {
                    onOpenConnectClient();
                    onClose();
                  }}
                >
                  <PortalIcon name="terminal" size={16} />
                  <span className="burger-item-label">Connect AI Client</span>
                </button>

                {mode === "cloud" && onSignOut && (
                  <button
                    type="button"
                    className="burger-item is-danger"
                    disabled={busy}
                    onClick={() => {
                      onSignOut();
                      onClose();
                    }}
                  >
                    <PortalIcon name="logout" size={16} />
                    <span className="burger-item-label">Sign Out</span>
                  </button>
                )}
              </div>
            </section>
          )}
        </div>

        <div className="burger-footer">
          {onSwitchEnv && env && (
            <div className="env-switch-row">
              <span className="burger-section-label">Environment</span>
              <SegmentedControl
                className="compact-seg"
                ariaLabel="Cloud environment"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                value={env}
                onChange={onSwitchEnv}
                options={[
                  { value: "prod" as CloudEnvKey, label: "PROD", tone: "accent" },
                  { value: "qa" as CloudEnvKey, label: "QA", tone: "accent" },
                ]}
              />
            </div>
          )}
          <div className="burger-section-label">Appearance</div>
          <SegmentedControl
            ariaLabel="Theme preference"
            role="radiogroup"
            display="icon-text"
            size="sm"
            equalWidth
            value={themeMode}
            onChange={onSelectTheme}
            options={THEME_OPTIONS.map((opt) => ({
              value: opt.id,
              label: opt.label,
              icon: opt.icon,
              tone: "accent",
            }))}
          />
        </div>
      </aside>
    </div>
  );
}
