import { useEffect, useRef, useState } from "react";
import type { Navigate, PortalClient, PortalNode, PortalProfile, PortalUpdateSummary } from "../types";
import { clientOverrideIsSet, type ClientOverrideKey, clientOverridesFor, deviceOverrides, deviceStatus, locationOf } from "../utils/access";
import type { useRestoreAction } from "./useRestoreAction";
import { labels } from "./ControlImpact";
import { StatusDot } from "./StatusDot";
import { OverrideBadge } from "./OverrideBadge";
import { WatchLive } from "./LiveSessions";
import { BrowserIdentityIcon, OsIdentityIcon, PortalIcon, resolveOsIdentity } from "./Icons";
import { ClientBadge } from "./ClientBadge";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";

type Props = {
  clientSection?: boolean;
  actions: ReturnType<typeof useRestoreAction>;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  navigate: Navigate;
  clients: PortalClient[];
  busy: boolean;
  paused: boolean;
  update?: PortalUpdateSummary | null;
  onRevokeClient: (id: string, node?: string) => Promise<void>;
  onRemovePeer?: (peerId: string) => Promise<void>;
};

const CONTROL_VALUES: Record<string, string> = {
  job: "While running",
  running: "While running",
  always: "Always",
  on: "On",
  off: "Off",
  auto: "Auto",
  allow: "Allow",
  ask: "Ask",
  block: "Block",
  block_all: "Block",
  allowlist: "Allowlist",
};

function format(value: unknown): string {
  if (typeof value === "boolean") return value ? "On" : "Off";
  return typeof value === "string" ? CONTROL_VALUES[value] ?? value : "Inherit";
}

const CLIENT_SETTING_OPTIONS = {
  disabled: { label: "Client access", restricted: "Paused", permissive: "Inherit", restrictiveSet: true },
  write: { label: "Write", restricted: "Off", permissive: "Inherit", restrictiveSet: true },
  advanced: { label: "Advanced tools", restricted: "Off", permissive: "On", restrictiveSet: false },
} satisfies Record<ClientOverrideKey, { label: string; restricted: string; permissive: string; restrictiveSet: boolean }>;

function platformLabel(platform: string): string {
  if (platform.toLowerCase() === "local") return "Local";
  if (platform.toLowerCase() === "unknown") return "Peer device";
  const resolved = resolveOsIdentity(platform);
  return resolved.id === "unknown" ? platform : resolved.label;
}

function transportBadgeLabel(transport: string): string | null {
  switch (transport.trim().toLowerCase()) {
    case "tailscale":
      return "Tailscale";
    case "tunnel":
    case "custom_tunnel":
      return "Tunnel";
    case "lan":
      return "LAN";
    default:
      return null;
  }
}

export function Connections(props: Props) {
  return props.nodes.map((node, index) => (
    <Connection key={node.id} {...props} node={node} rank={index + 1} />
  ));
}

function Connection({
  clientSection,
  actions,
  node,
  rank,
  profiles,
  clients,
  navigate,
  busy,
  paused,
  update,
  onRevokeClient,
  onRemovePeer,
}: Props & { node: PortalNode; rank: number }) {
  const { states, failed, feedback, reset, setClientOverride, canEditClient } = actions;
  const [review, setReview] = useState<{ client: PortalClient; key: ClientOverrideKey; enabled: boolean; revision: number } | null>(null);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const reviewTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (reviewTimerRef.current !== null) {
        window.clearTimeout(reviewTimerRef.current);
      }
    };
  }, []);

  const cancelReview = () => {
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = null;
    }
    setReviewModalOpen(false);
    setReview(null);
  };

  const scheduleReview = (next: { client: PortalClient; key: ClientOverrideKey; enabled: boolean; revision: number }) => {
    setReview(next);
    setReviewModalOpen(false);
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
    }
    reviewTimerRef.current = window.setTimeout(() => {
      reviewTimerRef.current = null;
      setReviewModalOpen(true);
    }, 220);
  };
  const state = states[node.id];
  const error =
    failed === node.id ? "Couldn't verify controls. Refresh and check the current overrides." : "";
  const controls = state?.controls;
  const owned = profiles.filter((p) => p.nodeId === node.id);
  const deviceRows = controls
    ? deviceOverrides(controls).map(({ key, value, parent }) => ({
        key,
        label: key === "keepAwake" || key === "awake" ? "Keep awake" : (labels as Record<string, string>)[key] ?? key,
        value: format(value),
        parent: format(parent),
      }))
    : [];

  function drawer(client?: PortalClient) {
    const rows =
      client && controls
        ? clientOverridesFor(controls, client.id).map((key) => ({
            key,
            label: key === "advanced" ? "Advanced tools" : key === "disabled" ? "Client access"
              : key === "write" ? "Write" : "Site additions · " + (owned.find((p) => p.id === key.slice(6))?.name ?? key.slice(6)),
            value: key === "disabled" ? "Paused" : key === "write" ? "Off" : "On",
            parent: key === "advanced" || key.startsWith("grant:") ? "Off" : undefined,
          }))
        : deviceRows;
    const prefix = node.id + ":" + (client?.id ?? "device") + ":";
    const active = feedback?.id.startsWith(prefix);
    const status = deviceStatus(node, node.isPeer ? false : paused);
    const clientState = controls && client ? controls.clients?.[client.id] : undefined;
    const versionDisplay = node.daemonVersion || "Not reported";
    const transportTag = !client ? transportBadgeLabel(node.transport) : null;

    return (
      <details key={prefix} className="connection account-connection">
        <summary className="line-row">
          {!client && (
            <span
              className={rank === 1 ? "device-priority-rank is-primary" : "device-priority-rank"}
              aria-label={`Priority ${rank}`}
              title={`Agent priority #${rank}`}
            >
              {rank}
            </span>
          )}
          {client ? (
            <ClientBadge client={client.name} iconOnly size="md" />
          ) : (
            <span className="icon-bay" aria-hidden="true">
              <OsIdentityIcon platform={node.platform} size={16} decorative />
            </span>
          )}
          <div className="person">
            <strong>{client?.name ?? node.name}</strong>
            <small className="connection-caption">
              <span>{client ? node.name : platformLabel(node.platform)}</span>
              {transportTag && (
                <>
                  <span className="connection-sep" aria-hidden="true">·</span>
                  <span>{transportTag}</span>
                </>
              )}
              {controls && rows.length > 0 && <>
                <span className="connection-sep" aria-hidden="true">·</span>
                <OverrideBadge count={rows.length} />
              </>}
            </small>
          </div>
          {client ? (
            clientState?.disabled ? <span className="badge is-warn">Paused</span>
              : clientState?.write === false ? <span className="badge is-muted">Write off</span> : null
          ) : (
            <StatusDot active={status === "Online"} label={status} exception={status === "Paused"} />
          )}
          <PortalIcon name="chevronDown" />
        </summary>
        {!client && node.lastSeenAt && Number.isFinite(Date.parse(node.lastSeenAt)) && (
          <div className="line-row">
            <span>Last seen</span>
            <time dateTime={node.lastSeenAt}>{new Date(node.lastSeenAt).toLocaleString()}</time>
          </div>
        )}
        {!client && (
          <div className="line-row">
            <span>Version</span>
            <code>{versionDisplay}</code>
            {update?.updateAvailable && update.latestVersion && (
              <span className="badge is-warn">
                Update available · v{update.latestVersion}
              </span>
            )}
          </div>
        )}
        {!client && node.isPeer && node.peerUrl && (
          <div className="line-row">
            <span>Endpoint</span>
            <code className="mono-truncate">{node.peerUrl}</code>
          </div>
        )}
        {!client && node.isPeer && (
          <div className="line-row">
            <span>Profiles &amp; clients</span>
            <span>
              {typeof node.profilesCount === "number" || typeof node.clientsCount === "number"
                ? `${node.profilesCount ?? 0} ${(node.profilesCount ?? 0) === 1 ? "profile" : "profiles"} · ${node.clientsCount ?? 0} ${(node.clientsCount ?? 0) === 1 ? "client" : "clients"}`
                : "Health check only"}
            </span>
          </div>
        )}
        {!client && node.isPeer && !node.hasAdminToken && (
          <small>Save this device&apos;s admin token to view live vaults, profiles, and client counts.</small>
        )}
        {!client && node.loginService && (
          <div className="line-row"><span>Startup at login</span>
            <span>{node.loginService === "installed" ? "Configured" :
              node.loginService === "opted_out" ? "Disabled" : "Not configured"}</span>
          </div>
        )}
        {client && <div className="line-row"><span>Connection</span><span>{locationOf(node.transport)}</span></div>}
        {client && state && (Object.keys(CLIENT_SETTING_OPTIONS) as ClientOverrideKey[]).map((key) => {
          const setting = CLIENT_SETTING_OPTIONS[key];
          const pendingMatch = review && review.client.id === client.id && review.key === key ? review : null;
          const isSet = pendingMatch ? pendingMatch.enabled : clientOverrideIsSet(state.controls, client.id, key);
          const restrictive = isSet === setting.restrictiveSet;
          return (
            <div className="line-row" key={key}>
              <span>{setting.label}</span>
              <SegmentedControl
                ariaLabel={setting.label + " for " + client.name}
                role="radiogroup"
                size="sm"
                value={restrictive ? "restricted" : "permissive"}
                disabled={busy || Boolean(feedback) || !canEditClient || node.status === "revoked" || (key === "disabled" && paused)}
                onChange={(next) => scheduleReview({ client, key, enabled: (next === "restricted") === setting.restrictiveSet, revision: state.revision })}
                options={[
                  { value: "restricted", label: setting.restricted, tone: "deny" },
                  { value: "permissive", label: setting.permissive, tone: "accent" },
                ]}
              />
            </div>
          );
        })}
        {review && reviewModalOpen && review.client.id === client?.id && (() => {
          const setting = CLIENT_SETTING_OPTIONS[review.key];
          const value = review.enabled === setting.restrictiveSet ? setting.restricted : setting.permissive;
          return (
            <PortalModal icon="shield" open title="Review client change" onClose={() => { if (!feedback) cancelReview(); }}>
              <div className="modal-body">
                <div className="modal-section-card">
                  <div className="site-review-head">
                    <strong>{review.client.name}</strong>
                    <span className="badge is-muted">{node.name}</span>
                  </div>
                  <div className="impact-delta-pill is-neutral">
                    <span className="impact-delta-label">{setting.label}</span>
                    <strong className="impact-delta-transition">{value}</strong>
                  </div>
                  <p className="card-sub">Global, device, profile, and site restrictions still apply.</p>
                </div>
                {error && (
                  <div className="inline-alert is-danger" role="alert">
                    <span>{error}</span>
                  </div>
                )}
              </div>
              <div className="modal-footer-actions">
                <button type="button" className="btn-secondary" disabled={Boolean(feedback)} onClick={cancelReview}>Cancel</button>
                <button type="button" className="btn-primary" disabled={Boolean(feedback) || state?.revision !== review.revision} onClick={() => {
                  void setClientOverride(node.id, review.client.id, review.revision, review.key, review.enabled)
                    .then((saved) => { if (saved) cancelReview(); });
                }}>Apply change</button>
              </div>
            </PortalModal>
          );
        })()}
        {!node.isPeer && (
          <>
            <div className="line-row">
              <strong>{client ? "Client" : "Device"} overrides</strong>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={!rows.length || busy || !!feedback}
                onClick={() => void reset(node.id, client)}
              >
                {active ? (feedback?.saved ? "Saved ✓" : "Saving…") : "Reset all"}
              </button>
            </div>
            {error && <p className="inline-notice is-danger" role="alert">{error}</p>}
            {!rows.length && <small>{controls ? "Inheriting" : "No controls synced"}</small>}
            {rows.map((r) => (
              <div className="line-row" key={r.key}>
                <span className="override-row-label">
                  <span className="override-row-dot" aria-hidden="true" />
                  <span>{r.label}</span>
                  <span className="badge is-warn">{r.value}</span>
                </span>
                <button
                  type="button"
                  className="link-action"
                  aria-label={r.parent ? `Reset ${r.label} to ${r.parent}` : `Clear ${r.label} override`}
                  disabled={busy || !!feedback}
                  onClick={() => void reset(node.id, client, r.key)}
                >
                  {feedback?.id === prefix + r.key ? "Saving…" : r.parent ? `Reset to ${r.parent}` : "Clear override"}
                </button>
              </div>
            ))}
            {state?.applied !== undefined && state.applied !== state.revision && (
              <small className="amber">Pending sync</small>
            )}
          </>
        )}
        {!client && !node.isPeer && (
          <>
            <div className="line-row">
              Browser profiles · {owned.length}
              <button
                type="button"
                className="link-action"
                onClick={() => navigate("workspace", "policies", node.id)}
              >
                Manage ›
              </button>
            </div>
            {owned.map(p => (
              <div key={p.id} className="line-row">
                <span className="inline-flex items-center gap-1.5">
                  {(!p.browserRunning || p.local?.unmanaged || p.isProtected || p.streamMode === "control") && (
                    <BrowserIdentityIcon browserKind={p.local?.browserKind ?? p.browserKind} size={13} decorative />
                  )}
                  <span>
                    {p.name}{p.local && ` · ${p.local.unmanaged ? "Attached" : "Managed"} · ${p.local.browserKind || "Not launched"}`}
                  </span>
                </span>
                <WatchLive profile={p} />
                {p.local && (
                  <small>{p.local.consoleErrors} console errors · {p.local.networkErrors} failed requests</small>
                )}
                {p.local?.fallback && (
                  <small>Preferred browser unavailable. You may need to sign in again.</small>
                )}
              </div>
            ))}
          </>
        )}
        <div className="line-row">
          {!client && !node.isPeer && (
            <button
              type="button"
              className="link-action"
              onClick={() => navigate("workspace", "scope", node.id)}
            >
              Edit in Workspace ›
            </button>
          )}
          {!client && node.isPeer && node.peerUrl && (
            <a
              className="link-action"
              href={node.peerUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open Guest Console ↗
            </a>
          )}
          {!client && node.isPeer && onRemovePeer && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void onRemovePeer(node.id)}
            >
              Remove device
            </button>
          )}
          {client && (
            <button
              type="button"
              className="btn-ghost btn-sm is-danger"
              disabled={busy}
              onClick={() => void onRevokeClient(client.id, node.id)}
            >
              Revoke client
            </button>
          )}
        </div>
      </details>
    );
  }
  return clientSection ? <>{clients.filter((c) => c.nodeId === node.id).map((c) => drawer(c))}</> : drawer();
}
