import type {
  DaemonStatusSnapshot,
  DaemonVaultSummary,
  SseConnectionState,
  TrayIconBadge,
  TrayReachability,
  TrayState,
  TrayVaultHealthSummary,
} from "./types.ts";

export type TrayStateListener = (state: TrayState) => void;

export function summarizeVaultHealth(vaults: readonly DaemonVaultSummary[]): TrayVaultHealthSummary {
  const total = vaults.length;
  let installed = 0;
  let ready = 0;
  let locked = 0;
  let needsSetup = 0;

  for (const vault of vaults) {
    if (vault.installed || vault.configured) {
      installed += 1;
    }
    if (vault.state === "ready" || vault.verification === "verified") {
      ready += 1;
    } else if (vault.state === "locked" || vault.verification === "locked") {
      locked += 1;
    } else if (vault.state === "needs_setup") {
      needsSetup += 1;
    }
  }

  if (total === 0 || installed === 0) {
    return { total, installed, ready, locked, needsSetup, summary: "No vaults configured" };
  }
  const parts: string[] = [];
  if (ready > 0) {
    parts.push(`${ready} ready`);
  }
  if (locked > 0) {
    parts.push(`${locked} locked`);
  }
  if (needsSetup > 0) {
    parts.push(`${needsSetup} needs setup`);
  }
  if (parts.length === 0) {
    return { total, installed, ready, locked, needsSetup, summary: `${installed} installed` };
  }
  return { total, installed, ready, locked, needsSetup, summary: parts.join(", ") };
}

export function deriveReachability(params: {
  online: boolean;
  paused: boolean;
  pendingCount: number;
}): TrayReachability {
  if (!params.online) {
    return "offline";
  }
  if (params.paused) {
    return "paused";
  }
  if (params.pendingCount > 0) {
    return "attention";
  }
  return "online";
}

export function deriveTrayBadge(
  reachability: TrayReachability,
  runningBrowsersCount: number,
): TrayIconBadge {
  if (reachability === "offline") {
    return "offline";
  }
  if (reachability === "paused") {
    return "paused";
  }
  if (reachability === "attention") {
    return "attention";
  }
  return runningBrowsersCount > 0 ? "active" : "idle";
}

export function formatTrayTooltip(state: {
  reachability: TrayReachability;
  runningBrowsersCount: number;
  pendingCount: number;
  relay: TrayState["relay"];
}): string {
  if (state.reachability === "offline") {
    return "HansOnHub · Offline";
  }
  if (state.reachability === "paused") {
    return state.pendingCount > 0
      ? `HansOnHub · Paused · ${state.pendingCount} pending`
      : "HansOnHub · Paused";
  }
  const parts = ["HansOnHub"];
  if (state.runningBrowsersCount > 0) {
    parts.push(
      `${state.runningBrowsersCount} ${state.runningBrowsersCount === 1 ? "profile" : "profiles"} running`,
    );
  } else {
    parts.push("Idle");
  }
  if (state.pendingCount > 0) {
    parts.push(`${state.pendingCount} need attention`);
  }
  if (state.relay?.enabled) {
    parts.push(`Relay: ${state.relay.state}`);
  }
  return parts.join(" · ");
}

export function createInitialTrayState(): TrayState {
  const reachability: TrayReachability = "offline";
  const badge: TrayIconBadge = "offline";
  return {
    reachability,
    badge,
    tooltip: formatTrayTooltip({
      reachability,
      runningBrowsersCount: 0,
      pendingCount: 0,
      relay: null,
    }),
    portalUrl: null,
    version: null,
    nodeName: null,
    paused: false,
    runningBrowsersCount: 0,
    pendingApprovalsCount: 0,
    pendingChallengesCount: 0,
    pendingCount: 0,
    profiles: [],
    relay: null,
    vaultHealth: summarizeVaultHealth([]),
    sseState: "idle",
    lastUpdatedAt: null,
    lastError: null,
  };
}

export class TrayStateStore {
  private state: TrayState = createInitialTrayState();
  private readonly listeners = new Set<TrayStateListener>();

  public getState(): TrayState {
    return this.state;
  }

  public subscribe(listener: TrayStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public applySnapshot(snapshot: DaemonStatusSnapshot): TrayState {
    const pendingCount = snapshot.pendingApprovalsCount + snapshot.pendingChallengesCount;
    const reachability = deriveReachability({
      online: true,
      paused: snapshot.paused,
      pendingCount,
    });
    const badge = deriveTrayBadge(reachability, snapshot.activeBrowsersCount);
    const next: TrayState = {
      reachability,
      badge,
      tooltip: formatTrayTooltip({
        reachability,
        runningBrowsersCount: snapshot.activeBrowsersCount,
        pendingCount,
        relay: snapshot.relay,
      }),
      portalUrl: `${snapshot.baseUrl}/`,
      version: snapshot.version,
      nodeName: snapshot.nodeName,
      paused: snapshot.paused,
      runningBrowsersCount: snapshot.activeBrowsersCount,
      pendingApprovalsCount: snapshot.pendingApprovalsCount,
      pendingChallengesCount: snapshot.pendingChallengesCount,
      pendingCount,
      profiles: snapshot.profiles,
      relay: snapshot.relay,
      vaultHealth: summarizeVaultHealth(snapshot.detectedVaults),
      sseState: this.state.sseState,
      lastUpdatedAt: snapshot.fetchedAt,
      lastError: null,
    };
    this.commit(next);
    return next;
  }

  public markOffline(reason?: string): TrayState {
    const reachability: TrayReachability = "offline";
    const next: TrayState = {
      ...this.state,
      reachability,
      badge: "offline",
      tooltip: formatTrayTooltip({
        reachability,
        runningBrowsersCount: 0,
        pendingCount: 0,
        relay: null,
      }),
      paused: false,
      runningBrowsersCount: 0,
      pendingApprovalsCount: 0,
      pendingChallengesCount: 0,
      pendingCount: 0,
      profiles: [],
      relay: null,
      vaultHealth: summarizeVaultHealth([]),
      lastError: reason ?? "Daemon unreachable",
    };
    this.commit(next);
    return next;
  }

  public setSseState(sseState: SseConnectionState): TrayState {
    if (this.state.sseState === sseState) {
      return this.state;
    }
    const next: TrayState = {
      ...this.state,
      sseState,
    };
    this.commit(next);
    return next;
  }

  private commit(next: TrayState): void {
    const prevKey = JSON.stringify(this.state);
    const nextKey = JSON.stringify(next);
    if (prevKey === nextKey) {
      return;
    }
    this.state = next;
    for (const listener of [...this.listeners]) {
      listener(this.state);
    }
  }
}
