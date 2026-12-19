import type { McpDiagnosticsContext } from "./mcp-tools";

type FixedEvent = "idle_memory_recycle" | "idle_update_restart";

const daemonActions = new Map<string, FixedEvent>([
  ["daemon.watchdog.restart", "idle_memory_recycle"],
  ["daemon.autoupdate.restart", "idle_update_restart"],
]);

/** Construct a deliberately small allowlist; no raw logs, dates, IDs, URLs, or process details. */
export function summarizeNodeHealth(
  context: McpDiagnosticsContext | undefined,
  audit: readonly { clientId: string | null; profileId: string | null; origin: string | null; action: string }[],
) {
  let latestMaintenance: FixedEvent | null = null;
  for (const row of audit) {
    if (row.clientId !== null || row.profileId !== null || row.origin !== null) continue;
    latestMaintenance = daemonActions.get(row.action) ?? null;
    if (latestMaintenance) break;
  }
  const relay = context?.relayStatus;
  const relayState = !relay ? "unknown" : !relay.enabled ? "disabled" :
    relay.state === "connected" || relay.state === "connecting" || relay.state === "disconnected" || relay.state === "error"
      ? relay.state : "unknown";
  const sync = context?.cloudSync;
  const cloudSync = !context ? "unknown" : !sync?.enabled ? "disabled" :
    sync.lastError ? "degraded" : sync.syncGap ? "pending" : sync.running ? "active" : "idle";
  return { relay: relayState, cloudSync, latestMaintenance };
}
