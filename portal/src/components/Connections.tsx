import type { Navigate, PortalClient, PortalNode, PortalProfile, ClientScopeMode } from "../types";
import { clientOverridesFor, deviceOverrides, deviceStatus } from "../utils/access";
import type { useRestoreAction } from "./useRestoreAction";
import { labels } from "./ControlImpact";
import { OverrideBadge } from "./OverrideBadge";
import { PortalIcon } from "./Icons";
type Props = {
  clientSection?: boolean;
  actions: ReturnType<typeof useRestoreAction>;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  navigate: Navigate;
  clients: PortalClient[];
  busy: boolean;
  paused: boolean;
  onSetClientScope: (id: string, scope: ClientScopeMode, node?: string) => Promise<void>;
  onRevokeClient: (id: string, node?: string) => Promise<void>;
};
const format = (v: unknown) =>
  v === true
    ? "On"
    : v === false
      ? "Off"
      : v === "job"
        ? "While a job runs"
        : v === "always"
          ? "Always"
          : "Off";
export function Connections(props: Props) {
  // A client identity may have independent grants on several paired devices.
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
  onSetClientScope,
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
        label: key === "awake" ? "Keep awake" : labels[key],
        value: format(value),
        parent: format(parent),
      }))
    : [];
  function drawer(client?: PortalClient) {
    const rows =
      client && controls
        ? clientOverridesFor(controls, client.id).map((key) => ({
            key,
            label:
              key === "advanced"
                ? "Advanced tools"
                : "Site additions · " + (owned.find((p) => p.id === key.slice(6))?.name ?? key.slice(6)),
            value: "On",
            parent: "Off",
          }))
        : deviceRows;
    const prefix = node.id + ":" + (client?.id ?? "device") + ":";
    const active = feedback?.id.startsWith(prefix);
    const status = deviceStatus(node, paused);
    return (
      <details key={prefix} className="connection">
        <summary className="line-row">
          <PortalIcon name={client ? "terminal" : "laptop"} />
          <div className="person">
            <strong>{client?.name ?? node.name}</strong>
            <small className="connection-caption">
              <span>{client ? node.name : node.platform}</span>
              <OverrideBadge count={controls ? rows.length : undefined} />
            </small>
          </div>
          <span className="badge">
            {client
              ? !controls
                ? "Unknown"
                : controls.advanced.includes(client.id)
                  ? "Advanced"
                  : "Core"
              : status}
          </span>
          <PortalIcon name="chevronDown" />
        </summary>
        {!client && (
          <div className="line-row">
            Version <code>{node.daemonVersion || "Unknown"}</code>
          </div>
        )}
        <div className="line-row">
          <strong>{client ? "Client" : "Device"} overrides</strong>
          <button
            className="btn-secondary btn-sm"
            disabled={!rows.length || busy || !!feedback}
            onClick={() => void reset(node.id, client)}
          >
            {active ? (feedback?.saved ? "Saved ✓" : "Saving…") : "Restore defaults"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {!rows.length && <small>{controls ? "Inheriting" : "No controls synced"}</small>}
        {rows.map((r) => (
          <div className="line-row" key={r.key}>
            <span>
              <b className="amber">●</b> {r.label} · {r.value}
            </span>
            <button
              className="link-action"
              disabled={busy || !!feedback}
              onClick={() => void reset(node.id, client, r.key)}
            >
              {feedback?.id === prefix + r.key ? "Saving…" : 'Restore "' + r.parent + '"'}
            </button>
          </div>
        ))}
        {state?.applied !== undefined && state.applied !== state.revision && (
          <small className="amber">Pending sync</small>
        )}
        {client ? (
          <label className="line-row">
            Connection
            <select
              className="select-input"
              value={client.scopeMode}
              disabled={busy}
              onChange={(e) => void onSetClientScope(client.id, e.target.value as ClientScopeMode, node.id)}
            >
              <option value="none">No default access</option>
              <option value="some">Approved sites only</option>
              <option value="all_non_protected">All non-protected sites</option>
            </select>
          </label>
        ) : (
          <>
            <div className="line-row">
              Browser profiles · {owned.length}
              <button className="link-action" onClick={() => navigate("workspace", "policies", node.id)}>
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
            {owned.map(p => p.local && (
              <div key={p.id} className="line-row">
                <span>{p.name} · {p.local.unmanaged ? "Attached" : "Managed"} · {p.local.browserKind || "Not launched"}</span>
                <small>{p.local.consoleErrors} console errors · {p.local.networkErrors} failed requests</small>
                {p.local.fallback && <small>Preferred browser unavailable. You may need to sign in again.</small>}
              </div>
            ))}
          </>
        )}
        <div className="line-row">
          <button
            className="link-action"
            onClick={() => navigate("workspace", client ? "agent-access" : "scope", node.id, client?.id)}
          >
            Edit in Policies ›
          </button>
          {client && (
            <button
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
