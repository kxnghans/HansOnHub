import type { ControlState, PortalNode, PortalClient, PortalAuditEvent } from "../types";
import { resolveControls } from "../../../src/contracts/resolve-controls";
type Controls = ControlState["controls"];
export function locationOf(transport: string) {
  switch (transport.trim().toLowerCase()) {
    case "local":
    case "local loopback":
    case "byo":
    case "tailscale":
    case "cloudflared":
    case "ngrok":
    case "custom":
    case "custom_tunnel":
    case "tunnel":
    case "lan":
      return "Local";
    case "relay":
    case "hanson relay":
      return "Relay";
    case "cloud":
    case "hanson cloud":
      return "Cloud";
    default:
      return "Unknown";
  }
}
export function deviceStatus(node: PortalNode, paused = false) {
  return paused || node.status === "paused" ? "Paused" : node.status === "online" ? "Online" : "Offline";
}
export function deviceOverrides(c: Controls) {
  const node = c.node ?? {};
  const parent = resolveControls({ ...c, node: {}, profiles: {} }) as unknown as Record<string, unknown>;
  const nodeRec = node as unknown as Record<string, unknown>;
  return (Object.keys(node) as (keyof Controls["node"])[])
    .filter((k) => k in parent && nodeRec[k] !== parent[k])
    .map((key) => ({ key, value: nodeRec[key], parent: parent[key] }));
}
export function clientOverridesFor(c: Controls, id: string, now = Date.now()) {
  const advanced = Array.isArray(c.advanced) ? c.advanced : [];
  const grants = Array.isArray(c.grants) ? c.grants : [];
  return [
    ...(advanced.includes(id) ? ["advanced"] : []),
    ...(c.clients?.[id]?.disabled ? ["disabled"] : []),
    ...(c.clients?.[id]?.write === false ? ["write"] : []),
    ...grants
      .filter((g) => g.clientId === id && g.remaining > 0 && Date.parse(g.until) > now)
      .map((g) => "grant:" + g.profileId),
  ];
}
export type ClientOverrideKey = "advanced" | "disabled" | "write";

export function clientOverrideIsSet(controls: Controls, clientId: string, key: ClientOverrideKey): boolean {
  if (key === "advanced") return controls.advanced.includes(clientId);
  const entry = controls.clients?.[clientId];
  return key === "disabled" ? entry?.disabled === true : entry?.write === false;
}

export function changeClientOverride(controls: Controls, clientId: string, key: ClientOverrideKey, enabled: boolean) {
  if (!enabled) return restore(controls, { id: clientId, name: "", revokedAt: null }, key);
  const next = structuredClone(controls);
  if (key === "advanced") {
    if (!next.advanced.includes(clientId)) next.advanced.push(clientId);
  } else {
    const entries = (next.clients ??= {});
    const entry = (entries[clientId] ??= {});
    if (key === "disabled") {
      delete entry.enabled;
      entry.disabled = true;
    } else entry.write = false;
  }
  return next;
}

export function restore(c: Controls, client?: PortalClient, key?: string) {
  const next = structuredClone(c);
  if (!client) {
    if (key) delete next.node[key as keyof Controls["node"]];
    else next.node = {};
  } else {
    const overrides = next.clients?.[client.id];
    if (overrides) {
      if (!key || key === "disabled") {
        delete overrides.disabled;
        delete overrides.enabled;
      }
      if (!key || key === "write") delete overrides.write;
      if (!Object.keys(overrides).length) delete next.clients?.[client.id];
    }
    if (!key || key === "advanced") next.advanced = next.advanced.filter((id) => id !== client.id);
    next.grants = next.grants.filter(
      (g) => g.clientId !== client.id || (!!key && key !== "grant:" + g.profileId)
    );
  }
  return next;
}
export type Scope = { level: "hub" | "node" | "profile"; node: string; profile: string };
export const globalScope: Scope = { level: "hub", node: "", profile: "" };

// Older gateways reported successful reads as OK, while current gateways also
// distinguish allowed reads that never reached the requested content.
export function readIssue(event: Pick<PortalAuditEvent, "action" | "reasonCode">) {
  if (event.action !== "mcp.read_page") return;
  switch (event.reasonCode) {
    case "PAGE_BLOCKED_COMPANION": return "Resource blocked";
    case "PAGE_SIGN_IN_WALL": return "Sign in";
    case "PAGE_EMPTY_DOM": return "Not ready";
    case "PAGE_UNAVAILABLE": return "Unavailable";
  }
}

export function verifiedRead(event: Pick<PortalAuditEvent, "action" | "decision" | "reasonCode">) {
  return event.action === "mcp.read_page" && event.decision === "allow" && !readIssue(event);
}
