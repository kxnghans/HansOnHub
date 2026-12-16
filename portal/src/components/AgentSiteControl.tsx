import { useState } from "react";
import type { PortalHubControls } from "../types";
import { formatShortExpiry } from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";

interface AgentSiteControlProps {
  controls: PortalHubControls;
  paused: boolean;
  saving: boolean;
  onChange: (enabled: boolean, until: string | null) => void;
}

type AgentLifetime = "1" | "4" | "paused";

function computeExpiryIso(lifetime: AgentLifetime): string | null {
  return lifetime === "paused"
    ? null
    : new Date(Date.now() + Number(lifetime) * 3_600_000).toISOString();
}

export function AgentSiteControl({ controls, paused, saving, onChange }: AgentSiteControlProps) {
  const [confirmAgents, setConfirmAgents] = useState(false);
  const [lifetime, setLifetime] = useState<AgentLifetime>("1");
  const expiry = controls.agentAutoApproveExpiresAt;
  const agentsEnabled =
    controls.agentAutoApprove && (expiry === null || Date.parse(expiry) > Date.now());

  const activeDurationValue: AgentLifetime | "active" =
    expiry === null ? "paused" : "active";
  const activeDurationLabel = expiry ? formatShortExpiry(expiry) : "Until paused";

  const toggleAgents = () => {
    if ((!agentsEnabled && paused) || saving) return;
    if (agentsEnabled) {
      onChange(false, null);
    } else {
      setLifetime("1");
      setConfirmAgents(true);
    }
  };

  return (
    <>
      <div className="quick-control-item agent-control">
        <div
          className={
            agentsEnabled
              ? "control-switch agent-switch-shell is-on"
              : "control-switch agent-switch-shell"
          }
        >
          <button
            type="button"
            role="switch"
            aria-checked={agentsEnabled}
            disabled={(!agentsEnabled && paused) || saving}
            className="agent-switch-trigger"
            onClick={toggleAgents}
          >
            <span className="control-switch-label">Allow agents to add sites</span>
          </button>

          <div className="agent-switch-end">
            {agentsEnabled && (
              <label className="agent-duration-pill" title="Change auto-approve duration">
                <PortalIcon name="clock" size={11} className="agent-duration-icon" />
                <select
                  aria-label="Agent site approval duration"
                  className="agent-duration-select"
                  disabled={saving || paused}
                  value={activeDurationValue}
                  onChange={(e) => {
                    const next = e.target.value as AgentLifetime | "active";
                    if (next === "active") return;
                    onChange(true, computeExpiryIso(next));
                  }}
                >
                  {expiry && <option value="active">{activeDurationLabel}</option>}
                  <option value="1">1 hour</option>
                  <option value="4">4 hours</option>
                  <option value="paused">Until paused</option>
                </select>
                <PortalIcon name="chevronDown" size={11} className="agent-duration-caret" />
              </label>
            )}
            <button
              type="button"
              aria-label={agentsEnabled ? "Disable allowing agents to add sites" : "Enable allowing agents to add sites"}
              disabled={(!agentsEnabled && paused) || saving}
              className="agent-switch-track-btn"
              onClick={toggleAgents}
            >
              <span className="control-switch-track" aria-hidden="true">
                <span className="control-switch-thumb" />
              </span>
            </button>
          </div>
        </div>
        {saving && <span className="inline-save-pill is-saving">Saving…</span>}
      </div>

      <PortalModal open={confirmAgents} title="Allow agents to add sites?" onClose={() => setConfirmAgents(false)}>
        <div className="modal-body">
          <ul className="agent-modal-points">
            <li>Added at <strong>Ask</strong> (reads auto, writes ask)</li>
            <li>Exact HTTPS sites only · expires in 24h</li>
            <li>Locked guardrails stay enforced</li>
          </ul>
          <SegmentedControl
            ariaLabel="Allow new sites for"
            role="radiogroup"
            size="sm"
            equalWidth
            value={lifetime}
            onChange={setLifetime}
            options={[
              { value: "1", label: "1 hour" },
              { value: "4", label: "4 hours" },
              { value: "paused", label: "Until paused" },
            ]}
          />
          <div className="modal-footer">
            <button type="button" className="btn-ghost" onClick={() => setConfirmAgents(false)}>Cancel</button>
            <button
              type="button"
              className="btn-primary"
              disabled={paused}
              onClick={() => {
                onChange(true, computeExpiryIso(lifetime));
                setConfirmAgents(false);
              }}
            >
              Allow agents
            </button>
          </div>
        </div>
      </PortalModal>
    </>
  );
}
