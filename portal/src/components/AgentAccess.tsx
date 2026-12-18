import { useState } from "react";
import type { ControlState, Navigate, PortalSnapshot } from "../types";
import { getActiveHubClients } from "../utils/workspace";
import { clientOverridesFor } from "../utils/access";
import { PortalModal } from "./Modals";
import { PortalIcon } from "./Icons";
import { OverrideBadge } from "./OverrideBadge";
import { SegmentedControl } from "./SegmentedControl";
import type { Scope } from "./ScopePicker";

type Props = Pick<PortalSnapshot, "clients" | "nodes" | "policies" | "profiles" | "status"> & {
  states: Record<string, ControlState>;
  selection: Scope;
  navigate: Navigate;
  focusClient?: string;
  showPolicies: () => void;
  busy?: boolean;
  onTogglePause?: () => void;
  onToggleClientAdvanced?: (nodeId: string, clientId: string, nextAdvanced: boolean) => void;
  onToggleClientEnabled?: (nodeId: string, clientId: string, nextEnabled: boolean) => void;
  onSetClientWrite?: (nodeId: string, clientId: string, writeOff: boolean) => void;
};

export function AgentAccess({
  clients,
  nodes,
  profiles,
  states,
  selection,
  navigate,
  policies,
  status,
  focusClient,
  showPolicies,
  busy = false,
  onTogglePause,
  onToggleClientAdvanced,
  onToggleClientEnabled,
  onSetClientWrite,
}: Props) {
  const [open, setOpen] = useState(!!focusClient);
  const active = getActiveHubClients(clients, selection.node);
  const node = nodes.find((n) => n.id === selection.node);
  const profile = profiles.find((p) => p.nodeId === node?.id && p.id === selection.profile);

  const jump = () => {
    setOpen(false);
    showPolicies();
    requestAnimationFrame(() => document.getElementById("policies")?.focus());
  };

  return (
    <div id="agent-access" className="agent-access-card" tabIndex={-1}>
      <div className="agent-access-head">
        <div className="agent-access-title">
          <span className="icon-bay" aria-hidden="true">
            <PortalIcon name="terminal" size={16} />
          </span>
          <strong>Agent access · {active.length}</strong>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
          Manage
        </button>
      </div>

      <div className="agent-access-list" role="list">
        {active.map((c) => {
          const rowKey = `${c.nodeId ?? ""}:${c.id}`;
          const nodeState = states[c.nodeId ?? ""];
          const isAdvanced = nodeState ? nodeState.controls.advanced.includes(c.id) : false;
          const tierLabel = !nodeState ? "Core" : isAdvanced ? "Advanced" : "Core";
          const clientDisabled = Boolean(nodeState?.controls.clients?.[c.id]?.disabled);
          const isEnabled = !status.paused && !clientDisabled;
          const nodeName = nodes.find((n) => n.id === c.nodeId)?.name;

          return (
            <div className="agent-access-row" key={rowKey} role="listitem">
              <div className="agent-access-identity">
                <span className="icon-bay" aria-hidden="true">
                  <PortalIcon name="terminal" size={16} />
                </span>
                <div className="agent-access-meta">
                  <strong>{c.name}</strong>
                  {!node && nodeName && <small>{nodeName}</small>}
                </div>
              </div>
              <div className="agent-access-controls">
                <span className={isAdvanced ? "badge is-good" : "badge is-muted"}>{tierLabel}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isEnabled}
                  aria-label={`Toggle ${c.name} access`}
                  disabled={busy || status.paused || !c.nodeId || !onToggleClientEnabled}
                  className={isEnabled ? "toggle-switch is-on" : "toggle-switch"}
                  onClick={() => {
                    if (c.nodeId && onToggleClientEnabled) {
                      onToggleClientEnabled(c.nodeId, c.id, clientDisabled);
                    }
                  }}
                >
                  <span className="toggle-thumb" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="agent-access-footer">
        <p className="agent-access-note">
          Auto-fills from local vault first; remote takeover when needed.
        </p>
        {onTogglePause && (
          <button
            type="button"
            role="switch"
            aria-checked={status.paused}
            disabled={busy}
            className={status.paused ? "control-switch is-danger-on" : "control-switch"}
            title="Immediately pause all AI browser automation across every paired device"
            onClick={onTogglePause}
          >
            <span className="control-switch-label">Pause all</span>
            <span className="control-switch-track" aria-hidden="true">
              <span className="control-switch-thumb" />
            </span>
          </button>
        )}
      </div>

      <PortalModal open={open} icon="terminal" title="Agent access" onClose={() => setOpen(false)}>
        <div className="modal-body">
          <p>See connected clients and their effective access.</p>
          <div className="line-row">
            Current scope <strong>{profile?.name ?? node?.name ?? "Global"}</strong>
          </div>
          <div className="scope-path" aria-label="Scope hierarchy">
            {(["hub", "node", "profile"] as const).map((level, index) => (
              <span key={level} aria-current={level === selection.level ? "step" : undefined}>
                {["Global", "Devices", "Profiles"][index]}
              </span>
            ))}
          </div>
          <p>Device and profile overrides stay in place.</p>
          {active.map((c, i) => {
            const controls = states[c.nodeId ?? ""]?.controls;
            const keys = controls ? clientOverridesFor(controls, c.id) : [];
            const isAdvanced = Boolean(controls?.advanced.includes(c.id));
            const sites = policies.filter(
              (p) =>
                p.nodeId === c.nodeId &&
                c.id === p.clientId &&
                !p.revokedAt &&
                (!p.expiresAt || Date.parse(p.expiresAt) > Date.now()) &&
                (!profile || profile.id === p.profileId) &&
                p.readAllowed &&
                p.actionRules?.read !== "block"
            );
            return (
              <details
                className="connection"
                key={c.nodeId + ":" + c.id}
                open={focusClient ? focusClient === c.id : i === 0}
              >
                <summary className="line-row">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="terminal" size={16} />
                  </span>
                  <span className="person">
                    <strong>{c.name}</strong>
                    {!node && <small>{nodes.find((n) => n.id === c.nodeId)?.name}</small>}
                  </span>
                  <OverrideBadge count={controls ? keys.length : undefined} />
                  <span className={isAdvanced ? "badge is-good" : "badge is-muted"}>
                    {!controls ? "Core" : isAdvanced ? "Advanced" : "Core"}
                  </span>
                  <PortalIcon name="chevronDown" />
                </summary>
                <div className="line-row">
                  <span>Advanced tools</span>
                  {onToggleClientAdvanced && c.nodeId ? (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isAdvanced}
                      aria-label={`Advanced tools for ${c.name}`}
                      disabled={busy}
                      className={isAdvanced ? "toggle-switch is-on" : "toggle-switch"}
                      onClick={() => onToggleClientAdvanced(c.nodeId!, c.id, !isAdvanced)}
                    >
                      <span className="toggle-thumb" />
                    </button>
                  ) : (
                    <span>{!controls ? "Unknown" : isAdvanced ? "On" : "Off"}</span>
                  )}
                </div>
                {onSetClientWrite && c.nodeId && (
                  <div className="line-row">
                    <span>Write</span>
                    <SegmentedControl
                      ariaLabel={`Write override for ${c.name}`}
                      role="radiogroup"
                      size="sm"
                      equalWidth
                      disabled={busy || !controls}
                      value={controls?.clients?.[c.id]?.write === false ? "off" : "inherit"}
                      onChange={(next) => onSetClientWrite(c.nodeId!, c.id, next === "off")}
                      options={[
                        { value: "inherit", label: "Inherit", tone: "accent" },
                        { value: "off", label: "Off", tone: "deny" },
                      ]}
                    />
                  </div>
                )}
                <div className="line-row">
                  Effective access{" "}
                  <span>
                    {status.paused
                      ? "Paused"
                      : profile?.isProtected
                        ? "Protected"
                        : `${sites.length} site ${sites.length === 1 ? "policy" : "policies"}`}
                  </span>
                </div>
                <button type="button" className="link-action" onClick={jump}>
                  Check Policies ›
                </button>
              </details>
            );
          })}
          <div className="line-row">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Done
            </button>
            <button type="button" className="btn-primary" onClick={() => navigate("account", "clients")}>
              Account &amp; Devices ›
            </button>
          </div>
          <p>
            Manage connections and reset client overrides in Account &amp; Devices. Edit site permissions in
            Policies.
          </p>
        </div>
      </PortalModal>
    </div>
  );
}
