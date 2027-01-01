/**
 * Pure domain types for the lightweight HansOnHub desktop tray companion.
 * Strictly free of sensitive payloads (admin tokens, cookies, credentials).
 */

export type TrayReachability = "online" | "paused" | "attention" | "offline";

export type TrayIconBadge = "idle" | "active" | "paused" | "attention" | "offline";

export type SseConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "polling_fallback"
  | "stopped";

export type RelayConnectionState = "disconnected" | "connecting" | "connected" | "error";

export type VaultHealthState = "not_installed" | "needs_setup" | "locked" | "ready";

export interface DaemonDiscoveryInfo {
  homeDir: string;
  baseUrl: string;
  port: number;
  pid: number;
  version: string;
  instanceId?: string;
  /** Kept strictly in memory; never serialize to URLs, logs, errors, or menu models. */
  adminToken: string;
}

export interface DaemonRelayStatus {
  enabled: boolean;
  state: RelayConnectionState;
  relayOrigin: string | null;
  nodeId: string | null;
  remoteMcpUrl: string | null;
  lastConnectedAt: string | null;
  lastError: string | null;
}

export interface DaemonVaultSummary {
  id: string;
  label: string;
  installed: boolean;
  state?: VaultHealthState;
  configured?: boolean;
  mappedCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
}

export interface TrayProfileSummary {
  id: string;
  name: string;
  browserRunning: boolean;
  attached: boolean;
  unmanaged: boolean;
  isProtected: boolean;
  tabCount?: number;
  browserKind?: string;
  runtimeState?: string;
}

export interface DaemonStatusSnapshot {
  baseUrl: string;
  version: string;
  nodeName: string;
  pid: number;
  paused: boolean;
  profilesCount: number;
  activeBrowsersCount: number;
  pendingApprovalsCount: number;
  pendingChallengesCount: number;
  profiles: TrayProfileSummary[];
  relay: DaemonRelayStatus | null;
  detectedVaults: DaemonVaultSummary[];
  fetchedAt: string;
}

export interface TrayEventUpdate {
  kind: string;
  ts: number;
}

export interface TrayVaultHealthSummary {
  total: number;
  installed: number;
  ready: number;
  locked: number;
  needsSetup: number;
  summary: string;
}

export interface TrayState {
  reachability: TrayReachability;
  badge: TrayIconBadge;
  tooltip: string;
  portalUrl: string | null;
  version: string | null;
  nodeName: string | null;
  paused: boolean;
  runningBrowsersCount: number;
  pendingApprovalsCount: number;
  pendingChallengesCount: number;
  pendingCount: number;
  profiles: TrayProfileSummary[];
  relay: DaemonRelayStatus | null;
  vaultHealth: TrayVaultHealthSummary;
  sseState: SseConnectionState;
  lastUpdatedAt: string | null;
  lastError: string | null;
}

export type TrayMenuAction =
  | { type: "open_portal"; url: string }
  | { type: "open_notifications"; url: string }
  | { type: "pause_all" }
  | { type: "resume_agents" }
  | { type: "launch_profile"; profileId: string }
  | { type: "stop_profile"; profileId: string }
  | { type: "watch_profile"; profileId: string; url: string }
  | { type: "quit_tray"; leavesDaemonRunning: true };

export interface TrayHeaderMenuItem {
  kind: "header";
  id: string;
  label: string;
  detail?: string;
  enabled: false;
}

export interface TrayActionMenuItem {
  kind: "action";
  id: string;
  label: string;
  detail?: string;
  enabled: boolean;
  destructive?: boolean;
  action: TrayMenuAction;
}

export interface TraySeparatorMenuItem {
  kind: "separator";
  id: string;
}

export interface TraySubmenuMenuItem {
  kind: "submenu";
  id: string;
  label: string;
  detail?: string;
  enabled: boolean;
  items: TrayMenuItem[];
}

export type TrayMenuItem =
  | TrayHeaderMenuItem
  | TrayActionMenuItem
  | TraySeparatorMenuItem
  | TraySubmenuMenuItem;

export interface TrayMenuModel {
  badge: TrayIconBadge;
  title: string;
  tooltip: string;
  reachability: TrayReachability;
  pendingCount: number;
  runningProfilesCount: number;
  items: TrayMenuItem[];
}
