import type { ReactNode } from "react";
import type {
  CloudEnvKey,
  PortalAdapter,
  PortalPage,
  PortalSnapshot,
  ThemeMode,
} from "../types";
import type { ToastState } from "../hooks/usePortalActions";
import { BurgerMenu } from "./BurgerMenu";
import { PortalIcon } from "./Icons";
import { LiveSessions } from "./LiveSessions";
import { PageRefreshContext } from "./PageHeading";
import { PortalFooter } from "./PortalFooter";
import { PortalHeader } from "./PortalHeader";

export interface PortalShellProps {
  adapter: PortalAdapter;
  snapshot: PortalSnapshot;
  resolvedTheme: "dark" | "light";
  themeMode: ThemeMode;
  onSelectTheme: (mode: ThemeMode) => void;
  activePage: PortalPage;
  onSelectPage: (page: PortalPage) => void;
  onBrandClick: () => void;
  searchSlot?: ReactNode;
  pullToRefreshSlot?: ReactNode;
  pendingCount: number;
  refreshing: boolean;
  connectionError?: string | null;
  lastVerifiedAt?: number | null;
  nowTick?: number;
  onRefresh: () => void;
  onSessionChange: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  onCloseDrawer: () => void;
  onTogglePause: () => void;
  onOpenConnectClient: () => void;
  onSwitchEnv?: (env: CloudEnvKey) => void;
  onSignOut?: () => void;
  busy: boolean;
  toast: ToastState | null;
  children: ReactNode;
}

export function PortalShell({
  adapter,
  snapshot,
  resolvedTheme,
  themeMode,
  onSelectTheme,
  activePage,
  onSelectPage,
  onBrandClick,
  searchSlot,
  pullToRefreshSlot,
  pendingCount,
  refreshing,
  connectionError,
  lastVerifiedAt,
  nowTick,
  onRefresh,
  onSessionChange,
  drawerOpen,
  onToggleDrawer,
  onCloseDrawer,
  onTogglePause,
  onOpenConnectClient,
  onSwitchEnv,
  onSignOut,
  busy,
  toast,
  children,
}: PortalShellProps) {
  return (
    <div className="portal-shell">
      <PortalHeader
        mode={adapter.mode}
        env={snapshot.auth.env}
        resolvedTheme={resolvedTheme}
        requiresSignIn={snapshot.auth.requiresSignIn}
        activePage={activePage}
        onSelectPage={onSelectPage}
        onBrandClick={onBrandClick}
        searchSlot={searchSlot}
        status={snapshot.status}
        nodes={snapshot.nodes}
        pendingCount={pendingCount}
        refreshing={refreshing}
        onRefresh={onRefresh}
        drawerOpen={drawerOpen}
        onToggleDrawer={onToggleDrawer}
      />

      <BurgerMenu
        open={drawerOpen}
        onClose={onCloseDrawer}
        mode={adapter.mode}
        requiresSignIn={snapshot.auth.requiresSignIn}
        activePage={activePage}
        onSelectPage={onSelectPage}
        account={snapshot.account}
        status={snapshot.status}
        pendingCount={pendingCount}
        themeMode={themeMode}
        onSelectTheme={onSelectTheme}
        env={snapshot.auth.env}
        onSwitchEnv={onSwitchEnv}
        onTogglePause={onTogglePause}
        onRefresh={onRefresh}
        onOpenConnectClient={onOpenConnectClient}
        onSignOut={onSignOut}
        busy={busy}
      />

      {pullToRefreshSlot}

      <main className="portal-main">
        {connectionError && (() => {
          const [rawTitle, ...rest] = connectionError.split("\n");
          const title = rawTitle ?? connectionError;
          const detail = rest.join(" ").trim();
          const verifiedAge = lastVerifiedAt
            ? Math.max(0, Math.floor(((nowTick ?? Date.now()) - lastVerifiedAt) / 1000)) < 60
              ? "Verified just now"
              : `Verified ${Math.floor(((nowTick ?? Date.now()) - lastVerifiedAt) / 60_000)}m ago`
            : null;
          return (
            <div
              className={`portal-offline-banner ${lastVerifiedAt ? "is-warn" : "is-danger"}`}
              role="status"
              aria-live="polite"
            >
              <span className="portal-offline-banner-icon" aria-hidden="true">
                <PortalIcon name="alert" size={15} />
              </span>
              <div className="portal-offline-banner-text">
                <div className="portal-offline-banner-head">
                  <strong>{title}</strong>
                  {verifiedAge && <span className="portal-offline-banner-meta">{verifiedAge}</span>}
                </div>
                {detail && <p className="portal-offline-banner-detail">{detail}</p>}
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm portal-offline-retry"
                onClick={onRefresh}
                disabled={refreshing}
              >
                {refreshing ? "Retrying…" : "Retry"}
              </button>
            </div>
          );
        })()}
        <PageRefreshContext.Provider value={{ refreshing, onRefresh }}>
          <LiveSessions snapshot={snapshot} adapter={adapter} offline={!!connectionError} refresh={onSessionChange}>
            {children}
          </LiveSessions>
        </PageRefreshContext.Provider>
      </main>

      <PortalFooter version={snapshot.status.version} />

      {toast && (
        <div className={`toast-bar is-${toast.tone}`} role="status" aria-live="polite">
          <span className="toast-bar-icon" aria-hidden="true">
            <PortalIcon
              name={toast.tone === "good" ? "check" : toast.tone === "warn" || toast.tone === "danger" ? "alert" : "bell"}
              size={15}
            />
          </span>
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
