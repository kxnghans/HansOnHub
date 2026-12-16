import { useState } from "react";
import type { PortalHubControls } from "../types";
import { formatExpiry } from "../utils/workspace";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";

interface AgentSiteControlProps {
  controls: PortalHubControls;
  paused: boolean;
  saving: boolean;
  onChange: (enabled: boolean, until: string | null) => void;
}

export function AgentSiteControl({ controls, paused, saving, onChange }: AgentSiteControlProps) {
  const [confirmAgents, setConfirmAgents] = useState(false);
  const [lifetime, setLifetime] = useState<"1" | "4" | "paused">("1");
  const expiry = controls.agentAutoApproveExpiresAt;
  const agentsEnabled = controls.agentAutoApprove && (expiry === null || Date.parse(expiry) > Date.now());

  return (
    <>
      <div className="quick-control-item agent-control">
        <button
          type="button"
          role="switch"
          aria-checked={agentsEnabled}
          disabled={(!agentsEnabled && paused) || saving}
          className={agentsEnabled ? "control-switch is-on" : "control-switch"}
          onClick={() => {
            if (agentsEnabled) onChange(false, null);
            else {
              setLifetime("1");
              setConfirmAgents(true);
            }
          }}
        >
          <span className="control-switch-label">Allow agents to add sites</span>
          <span className="control-switch-track" aria-hidden="true">
            <span className="control-switch-thumb" />
          </span>
        </button>
        {agentsEnabled && (
          <span className="badge is-warn">{expiry ? formatExpiry(expiry) : "Until paused"}</span>
        )}
        {saving && <span className="inline-save-pill is-saving">Saving…</span>}
      </div>

      <PortalModal open={confirmAgents} title="Allow agents to add sites?" onClose={() => setConfirmAgents(false)}>
        <div className="modal-body">
          <p>
            Ask allows automatic reads of authenticated pages. Writes still need your approval.
            Agents can add only exact HTTPS sites on visible, unprotected profiles.
            Locked guardrails stay in effect.
          </p>
          <span className="field-hint">
            Each grant lasts up to 24 hours. Turning this off stops new grants.
            Revoke existing access under Reviewed.
          </span>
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
                const until = lifetime === "paused" ? null
                  : new Date(Date.now() + Number(lifetime) * 3_600_000).toISOString();
                onChange(true, until);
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
