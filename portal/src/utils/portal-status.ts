import type { PortalMode, PortalNode, PortalStatusSummary } from "../types";

type PortalBadge = { tone: "good" | "muted" | "warn"; label: string };

export function computePortalStatusBadge(
  mode: PortalMode,
  status: Pick<PortalStatusSummary, "connected" | "paused">,
  nodes: ReadonlyArray<Pick<PortalNode, "status">>,
  requiresSignIn: boolean
): PortalBadge {
  if (requiresSignIn) return { tone: "muted", label: "Signed out" };
  if (mode === "local") {
    if (!status.connected) return { tone: "muted", label: "Offline" };
    return status.paused ? { tone: "warn", label: "Paused" } : { tone: "good", label: "Online" };
  }
  const paired = nodes.filter(node => node.status !== "revoked");
  if (status.paused) return { tone: "warn", label: "Paused" };
  const online = paired.filter(node => node.status === "online").length;
  if (!online) {
    return { tone: "muted", label: paired.length ? "Paired devices offline" : "No device paired" };
  }
  return { tone: "good", label: online === 1 ? "1 device online" : `${online} devices online` };
}
