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
  onRefresh: () => void;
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
  onRefresh,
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

      <main className="portal-main">{children}</main>

      <PortalFooter version={snapshot.status.version} />

      {toast && (
        <div className={`toast-bar is-${toast.tone}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
