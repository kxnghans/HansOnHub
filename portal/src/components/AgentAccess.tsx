import { useState } from "react";
import type { ControlState, Navigate, PortalSnapshot } from "../types";
import { getActiveHubClients } from "../utils/workspace";
import { clientOverridesFor } from "../utils/access";
import { PortalModal } from "./Modals";
import { PortalIcon } from "./Icons";
import { OverrideBadge } from "./OverrideBadge";
import type { Scope } from "./ScopePicker";
type Props = Pick<PortalSnapshot, "clients" | "nodes" | "policies" | "profiles" | "status"> & {
  states: Record<string, ControlState>;
  selection: Scope;
  navigate: Navigate;
  focusClient?: string;
  showPolicies: () => void;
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
    <div id="agent-access" tabIndex={-1}>
      <div className="line-row">
        <strong>Agent access · {active.length}</strong>
        <button className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
          Manage
        </button>
      </div>
      {active.map((c) => (
        <div className="line-row" key={c.nodeId + ":" + c.id}>
          <span>{c.name}</span>
          <small>
            {!states[c.nodeId ?? ""]
              ? "Unknown"
              : states[c.nodeId ?? ""].controls.advanced.includes(c.id)
                ? "Advanced"
                : "Core"}
          </small>
        </div>
      ))}
      <PortalModal open={open} icon="monitor" title="Agent access" onClose={() => setOpen(false)}>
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
                  <PortalIcon name="terminal" />
                  <span className="person">
                    <strong>{c.name}</strong>
                    {!node && <small>{nodes.find((n) => n.id === c.nodeId)?.name}</small>}
                  </span>
                  <OverrideBadge count={controls ? keys.length : undefined} />
                  <span className="badge">
                    {!controls ? "Unknown" : keys.includes("advanced") ? "Advanced" : "Core"}
                  </span>
                  <PortalIcon name="chevronDown" />
                </summary>
                <div className="line-row">
                  Advanced tools{" "}
                  <span>{!controls ? "Unknown" : keys.includes("advanced") ? "On" : "Off"}</span>
                </div>
                <div className="line-row">
                  Site additions{" "}
                  <span>
                    {controls?.grants
                      .filter(
                        (g) =>
                          g.clientId === c.id &&
                          (!profile || profile.id === g.profileId) &&
                          g.remaining > 0 &&
                          Date.parse(g.until) > Date.now()
                      )
                      .reduce((sum, g) => sum + g.remaining, 0) ?? "Unknown"}
                  </span>
                </div>
                <div className="line-row">
                  Effective access{" "}
                  <span>
                    {status.paused
                      ? "Paused"
                      : profile?.isProtected
                        ? "Protected"
                        : c.scopeMode === "all_non_protected"
                          ? "All non-protected sites"
                          : sites.length + " readable policies"}
                  </span>
                </div>
                <button className="link-action" onClick={jump}>
                  Check Policies ›
                </button>
              </details>
            );
          })}
          <div className="line-row">
            <button className="btn-secondary" onClick={() => setOpen(false)}>
              Done
            </button>
            <button className="btn-primary" onClick={() => navigate("account", "clients")}>
              Account &amp; Devices ›
            </button>
          </div>
          <p>
            Manage connections and restore client overrides in Account &amp; Devices. Edit site permissions in
            Policies.
          </p>
        </div>
      </PortalModal>
    </div>
  );
}
