import type { PortalAccountInfo, PortalMode, PortalNode, PortalStatusSummary } from "../types";
import { PortalIcon } from "./Icons";

interface OperatorPassCardProps {
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  profileCount?: number;
  compact?: boolean;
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

function formatPlanLabel(mode: PortalMode, tier?: string): string {
  if (mode === "local") return "Local Guest";
  if (tier === "relay" || tier === "pro") return "HansOn Relay";
  if (tier === "cloud") return "HansOn Cloud";
  if (tier === "team" || tier === "teams") return "HansOn Teams";
  if (tier === "developer") return "Developer";
  return "Free Starter";
}

function formatMemberSince(iso: string | null): string {
  if (!iso) return "Active session";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Active session";
  return `Joined ${d.toLocaleDateString(undefined, { month: "short", year: "numeric" })}`;
}

/* Signature anodized Operator Gateway Pass reflecting live signed-in identity and local boundary status. */
export function OperatorPassCard({
  mode,
  account,
  status,
  nodes,
  profileCount = 0,
  compact = false,
  onEditAccount,
}: OperatorPassCardProps) {
  const onlineNodes = nodes.filter((n) => n.status === "online");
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
  const planLabel = formatPlanLabel(mode, status.planTier);
  const shortId = account.id ? account.id.slice(0, 8).toUpperCase() : "LOCAL-01";
  const providerLabel = account.providers.includes("google")
    ? "Google verified"
    : account.providers.includes("github")
      ? "GitHub verified"
      : mode === "local"
        ? "Loopback session"
        : "Email verified";

  const nodeState = status.paused
    ? { tone: "warn", label: "Machines paused" }
    : onlineNodes.length > 0
      ? {
          tone: "good",
          label: onlineNodes.length === 1 ? `${onlineNodes[0].name} online` : `${onlineNodes.length} machines online`,
        }
      : nodes.length > 0
        ? { tone: "warn", label: `${nodes.length} paired, currently offline` }
        : { tone: "muted", label: "Awaiting local CLI launch" };

  return (
    <article
      className={compact ? "operator-pass is-compact" : "operator-pass"}
      aria-label="Operator gateway pass"
    >
      <div className="pass-edge-glow" aria-hidden="true" />
      <div className="pass-top">
        <div className="pass-brand-line">
          <span className="pass-chip" aria-hidden="true">
            <span className="pass-chip-cell" />
            <span className="pass-chip-cell" />
            <span className="pass-chip-cell" />
            <span className="pass-chip-cell" />
          </span>
          <span className="pass-tier">{planLabel}</span>
        </div>
        <span className="pass-serial mono">{shortId}</span>
      </div>

      <div className="pass-identity">
        <div className="pass-avatar" aria-hidden="true">
          <span>{deriveInitials(account, mode)}</span>
        </div>
        <div className="pass-names">
          <strong className="pass-display-name">{primaryName}</strong>
          <span className="pass-handle mono">{handle}</span>
          {account.email && <span className="pass-email">{account.email}</span>}
        </div>
      </div>

      <div className="pass-telemetry">
        <div className="pass-cell">
          <span className="pass-cell-label">Boundary</span>
          <strong className="pass-cell-value mono">localhost</strong>
        </div>
        <div className="pass-cell">
          <span className="pass-cell-label">Machines</span>
          <strong className="pass-cell-value tabular-nums">
            {nodes.length} / {status.maxActiveNodes ?? 1} paired
          </strong>
        </div>
        {!compact && (
          <div className="pass-cell">
            <span className="pass-cell-label">Profiles</span>
            <strong className="pass-cell-value tabular-nums">
              {profileCount} synced
            </strong>
          </div>
        )}
      </div>

      <div className="pass-foot">
        <span className={`pass-presence is-${nodeState.tone}`}>
          <span className="pass-presence-dot" aria-hidden="true" />
          <span>{nodeState.label}</span>
        </span>

        <div className="pass-foot-meta">
          <span className="pass-verified">
            <PortalIcon name="shield" size={12} />
            <span>{providerLabel}</span>
          </span>
          {!compact && <span className="pass-since">{formatMemberSince(account.createdAt)}</span>}
          {onEditAccount && (
            <button type="button" className="pass-edit-link" onClick={onEditAccount}>
              <span>Edit</span>
              <PortalIcon name="chevronRight" size={12} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
