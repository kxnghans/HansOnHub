import type { TrayMenuItem, TrayMenuModel, TrayProfileSummary, TrayState } from "./types.ts";

function buildPortalUrl(basePortalUrl: string | null, params?: Record<string, string>): string {
  const base = basePortalUrl ?? "http://127.0.0.1:4321/";
  if (!params || Object.keys(params).length === 0) {
    return base;
  }
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function formatStatusHeader(state: TrayState): string {
  if (state.reachability === "offline") {
    return "HansOnHub · Offline";
  }
  if (state.reachability === "paused") {
    return "HansOnHub · Paused";
  }
  if (state.runningBrowsersCount > 0) {
    const noun = state.runningBrowsersCount === 1 ? "profile" : "profiles";
    return `HansOnHub · Running (${state.runningBrowsersCount} ${noun})`;
  }
  return "HansOnHub · Idle";
}

function buildProfileSubmenu(
  profile: TrayProfileSummary,
  portalUrl: string | null,
): TrayMenuItem {
  const statusTag = profile.unmanaged
    ? profile.browserRunning || profile.attached
      ? "external · running"
      : "external"
    : profile.browserRunning
      ? "running"
      : "idle";

  const watchUrl = buildPortalUrl(portalUrl, { profile: profile.id, view: "watch" });
  const children: TrayMenuItem[] = [];

  if (profile.unmanaged) {
    // External/unmanaged Chrome profiles are strictly read-only from the tray:
    // never emit a destructive stop_profile action.
    children.push({
      kind: "header",
      id: `profile:${profile.id}:unmanaged-note`,
      label: "External browser (stop disabled)",
      enabled: false,
    });
    children.push({
      kind: "action",
      id: `profile:${profile.id}:watch`,
      label: "Watch in Portal",
      enabled: true,
      action: { type: "watch_profile", profileId: profile.id, url: watchUrl },
    });
  } else if (profile.browserRunning) {
    children.push({
      kind: "action",
      id: `profile:${profile.id}:stop`,
      label: "Stop",
      destructive: true,
      enabled: true,
      action: { type: "stop_profile", profileId: profile.id },
    });
    children.push({
      kind: "action",
      id: `profile:${profile.id}:watch`,
      label: "Watch in Portal",
      enabled: true,
      action: { type: "watch_profile", profileId: profile.id, url: watchUrl },
    });
  } else {
    children.push({
      kind: "action",
      id: `profile:${profile.id}:launch`,
      label: "Launch",
      enabled: true,
      action: { type: "launch_profile", profileId: profile.id },
    });
    children.push({
      kind: "action",
      id: `profile:${profile.id}:watch`,
      label: "Watch in Portal",
      enabled: false,
      action: { type: "watch_profile", profileId: profile.id, url: watchUrl },
    });
  }

  return {
    kind: "submenu",
    id: `profile:${profile.id}`,
    label: `${profile.name} (${statusTag})`,
    ...(profile.tabCount !== undefined ? { detail: `${profile.tabCount} tabs` } : {}),
    enabled: true,
    items: children,
  };
}

/**
 * Pure deterministic cross-platform tray menu builder.
 * Produces typed items consumable by HeadlessJsonTrayAdapter (SwiftBar/Waybar)
 * and NativeHostTrayAdapter implementations (NSStatusItem / StatusNotifierItem / Shell_NotifyIcon).
 */
export function buildTrayMenuModel(state: TrayState): TrayMenuModel {
  const title = formatStatusHeader(state);
  const items: TrayMenuItem[] = [
    {
      kind: "header",
      id: "status",
      label: title,
      ...(state.reachability === "offline" && state.lastError
        ? { detail: state.lastError }
        : state.version
          ? { detail: `v${state.version}` }
          : {}),
      enabled: false,
    },
  ];

  if (state.reachability !== "offline" && state.pendingCount > 0) {
    const noun = state.pendingCount === 1 ? "item needs" : "items need";
    items.push({
      kind: "action",
      id: "pending-notifications",
      label: `${state.pendingCount} ${noun} attention — Open Portal`,
      enabled: true,
      action: {
        type: "open_notifications",
        url: buildPortalUrl(state.portalUrl, { view: "approvals" }),
      },
    });
  }

  if (state.reachability !== "offline") {
    if (state.relay?.enabled) {
      items.push({
        kind: "header",
        id: "relay-status",
        label: `Relay: ${state.relay.state}`,
        enabled: false,
      });
    }
    if (state.vaultHealth.installed > 0) {
      items.push({
        kind: "header",
        id: "vault-status",
        label: `Vaults: ${state.vaultHealth.summary}`,
        enabled: false,
      });
    }

    items.push({ kind: "separator", id: "sep-profiles" });

    if (state.profiles.length === 0) {
      items.push({
        kind: "header",
        id: "profiles-empty",
        label: "No profiles configured",
        enabled: false,
      });
    } else {
      for (const profile of state.profiles) {
        items.push(buildProfileSubmenu(profile, state.portalUrl));
      }
    }
  }

  items.push({ kind: "separator", id: "sep-controls" });

  if (state.paused) {
    items.push({
      kind: "action",
      id: "toggle-pause",
      label: "Resume agents",
      enabled: state.reachability !== "offline",
      action: { type: "resume_agents" },
    });
  } else {
    items.push({
      kind: "action",
      id: "toggle-pause",
      label: "Pause all agents",
      enabled: state.reachability !== "offline",
      action: { type: "pause_all" },
    });
  }

  items.push({ kind: "separator", id: "sep-app" });

  items.push({
    kind: "action",
    id: "open-portal",
    label: "Open Control Portal",
    enabled: state.portalUrl !== null,
    action: { type: "open_portal", url: buildPortalUrl(state.portalUrl) },
  });

  items.push({
    kind: "action",
    id: "quit-tray",
    label: "Quit Tray",
    detail: "Daemon and browser profiles keep running",
    enabled: true,
    action: { type: "quit_tray", leavesDaemonRunning: true },
  });

  return {
    badge: state.badge,
    title,
    tooltip: state.tooltip,
    reachability: state.reachability,
    pendingCount: state.pendingCount,
    runningProfilesCount: state.runningBrowsersCount,
    items,
  };
}
