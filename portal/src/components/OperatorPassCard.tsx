import { PlanLockup } from "./PlanLockup";
import { getActiveHubClients } from "../utils/workspace";
import { locationOf } from "../utils/access";
import { resolvePortalLaneLabel } from "../utils/runtime-config";
import { RELAY_MAX } from "../data/catalog";
import type { CloudEnvKey, PortalClient, Navigate } from "../types";
import type { PortalAccountInfo, PortalMode, PortalNode, PortalStatusSummary } from "../types";
import { PortalIcon } from "./Icons";

interface OperatorPassCardProps {
  mode: PortalMode;
  env?: CloudEnvKey;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  clients: PortalClient[];
  navigate: Navigate;
  onEditAccount?: () => void;
}

function deriveInitials(account: PortalAccountInfo, mode: PortalMode): string {
  if (mode === "local" && !account.displayName && !account.email) {
    return "LH";
  }
  const src = (account.displayName || account.username || account.email || "HH").trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

export function OperatorPassCard({
  mode,
  env,
  account,
  status,
  nodes,
  clients,
  navigate,
  onEditAccount,
}: OperatorPassCardProps) {
  const unique = [...new Map(nodes.filter((n) => n.status !== "revoked").map((n) => [n.id, n])).values()];
  const count = new Set(getActiveHubClients(clients).map((c) => c.nodeId + "::" + c.id)).size;
  const relayMax =
    status.planTier === "relay" || status.planTier === "pro"
      ? (status.maxActiveNodes ?? RELAY_MAX)
      : (status.maxActiveNodes ?? 1);
  const cloudLabel = status.planTier === "cloud" || status.planTier === "team" || status.planTier === "teams" ? "Included" : "Waitlist";
  const primaryName =
    account.displayName.trim() ||
    (account.username ? `@${account.username}` : null) ||
    account.email?.split("@")[0] ||
    (mode === "local" ? "Local Operator" : "HansOnHub Operator");
  const handle = account.username
    ? `@${account.username}`
    : account.email
      ? `@${account.email.split("@")[0]}`
      : "localhost";
  const shortId = account.id === "local-guest" ? "GUEST" : account.id ? account.id.slice(0, 8).toUpperCase() : "LOCAL-01";
  return (
    <article className="panel-card identity-pass hoh-hero-grid" aria-label="Operator Pass">
      <div className="line-row">
        <PlanLockup status={status} onUpgrade={() => navigate("billing", "relay")} />
        <small className="mono">{mode === "cloud" && env ? `${resolvePortalLaneLabel(env)} · ` : null}{shortId}</small>
      </div>
      <div className="line-row">
        <span className="avatar-neutral">{deriveInitials(account, mode)}</span>
        <div className="person">
          <strong>{primaryName}</strong>
          <small>{handle}</small>
        </div>
        <button className="btn-secondary btn-sm" onClick={onEditAccount}>
          Edit profile ›
        </button>
      </div>
      <table aria-label="Device locations and plan limits">
        <tbody>
          {(["Local", "Relay", "Cloud"] as const).map((place, i) => (
            <tr key={place}>
              <th scope="row">
                <PortalIcon name={i === 0 ? "laptop" : i === 1 ? "zap" : "globe"} /> {place}
              </th>
              <td>{unique.filter((n) => locationOf(n.transport) === place).length}</td>
              <td>{["Unlimited", relayMax + " max", cloudLabel][i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pass-links">
        <button onClick={() => navigate("account", "devices")}>
          {unique.length} {unique.length === 1 ? "Device" : "Devices"} <b>›</b>
        </button>
        <button onClick={() => navigate("account", "clients")}>
          {count} {count === 1 ? "Client" : "Clients"} <b>›</b>
        </button>
      </div>
    </article>
  );
}
