import type { Navigate, PortalClient, PortalNode, PortalProfile, PortalUpdateSummary } from "../types";
import { clientOverridesFor, deviceOverrides, deviceStatus, locationOf } from "../utils/access";
import type { useRestoreAction } from "./useRestoreAction";
import { labels } from "./ControlImpact";
import { OverrideBadge } from "./OverrideBadge";
import { PortalIcon } from "./Icons";
import { ClientBadge } from "./ClientBadge";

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

function platformLabel(platform: string): string {
  switch (platform.toLowerCase()) {
    case "win32": return "Windows";
    case "darwin": return "macOS";
    case "linux": return "Linux";
    case "local": return "Local";
    default: return platform;
  }
}

export function Connections(props: Props) {
  return props.nodes.map((node) => <Connection key={node.id} {...props} node={node} />);
}

function Connection({
  clientSection,
  actions,
  node,
  profiles,
  clients,
  navigate,
  busy,
  paused,
  update,
  onRevokeClient,
}: Props & { node: PortalNode }) {
  const { states, failed, feedback, reset } = actions;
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
          }))
        : deviceRows;
    const prefix = node.id + ":" + (client?.id ?? "device") + ":";
    const active = feedback?.id.startsWith(prefix);
    const status = deviceStatus(node, paused);
    const isAdvanced = Boolean(client && controls?.advanced.includes(client.id));
    const versionDisplay = node.daemonVersion || "Not reported";

    return (
      <details key={prefix} className="connection account-connection">
        <summary className="line-row">
          {client ? (
            <ClientBadge client={client.name} iconOnly size="md" />
          ) : (
            <span className="icon-bay" aria-hidden="true">
              <PortalIcon name={node.platform.toLowerCase() === "win32" || node.platform.toLowerCase() === "windows" ? "monitor" : "laptop"} size={16} />
            </span>
          )}
          <div className="person">
            <strong>{client?.name ?? node.name}</strong>
            <small className="connection-caption">
              <span>{client ? node.name : platformLabel(node.platform)}</span>
              <OverrideBadge count={controls ? rows.length : undefined} />
            </small>
          </div>
          <span
            className={
              client
                ? isAdvanced
                  ? "badge is-good"
                  : "badge is-muted"
                : status === "Online"
                  ? "badge is-good"
                  : status === "Paused"
                    ? "badge is-warn"
                    : "badge is-muted"
            }
          >
            {client ? (!controls ? "Not synced" : isAdvanced ? "Advanced" : "Core") : status}
          </span>
          <PortalIcon name="chevronDown" />
        </summary>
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
        {client && <div className="line-row"><span>Connection</span><span>{locationOf(node.transport)}</span></div>}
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
        {error && <p role="alert">{error}</p>}
        {!rows.length && <small>{controls ? "Inheriting" : "No controls synced"}</small>}
        {rows.map((r) => (
          <div className="line-row" key={r.key}>
            <span>
              <b className="amber" aria-hidden="true">●</b> {r.label} · {r.value}
            </span>
            <button
              type="button"
              className="link-action"
              aria-label={"Reset " + r.label}
              disabled={busy || !!feedback}
              onClick={() => void reset(node.id, client, r.key)}
            >
              {feedback?.id === prefix + r.key ? "Saving…" : "Reset"}
            </button>
          </div>
        ))}
        {state?.applied !== undefined && state.applied !== state.revision && (
          <small className="amber">Pending sync</small>
        )}
        {!client && (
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
            <div className="profile-chips">
              {owned.slice(0, 3).map((p) => (
                <span key={p.id} title={p.name}>
                  {p.name}
                </span>
              ))}
              {owned.length > 3 && <span>+{owned.length - 3} more</span>}
            </div>
            {owned.map(
              (p) =>
                p.local && (
                  <div key={p.id} className="line-row">
                    <span>
                      {p.name} · {p.local.unmanaged ? "Attached" : "Managed"} ·{" "}
                      {p.local.browserKind || "Not launched"}
                    </span>
                    <small>
                      {p.local.consoleErrors} console errors · {p.local.networkErrors} failed requests
                    </small>
                    {p.local.fallback && (
                      <small>Preferred browser unavailable. You may need to sign in again.</small>
                    )}
                  </div>
                )
            )}
          </>
        )}
        <div className="line-row">
          <button
            type="button"
            className="link-action"
            onClick={() => navigate("workspace", client ? "agent-access" : "scope", node.id, client?.id)}
          >
            Edit in Workspace ›
          </button>
          {client && (
            <button
              type="button"
              className="btn-ghost btn-sm"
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
