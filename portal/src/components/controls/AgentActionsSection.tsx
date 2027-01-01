import type { TriStatePermission } from "../../types";
import type { ResolvedControls } from "../../../../src/contracts/resolve-controls";
import type { AgentActionsPreset } from "../../utils/agent-actions";
import { SegmentedControl } from "../SegmentedControl";
import { PortalIcon } from "../Icons";

export interface AgentActionsSectionProps {
  effective: ResolvedControls;
  displayedAgentEffective: ResolvedControls;
  agentSecretsSignIn: TriStatePermission;
  activeAgentPreset: AgentActionsPreset;
  isProfileLocked: boolean;
  detailsOpen: boolean;
  hubAddSitesDrift: boolean;
  hubSecretsDrift: boolean;
  hubSysMgmtDrift: boolean;
  hubSecConfigDrift: boolean;
  hubPaymentsDrift: boolean;
  onToggleDetails: () => void;
  onSetAgentPreset: (preset: AgentActionsPreset) => void;
  onSetAgentAction: <
    K extends "allowAgentsToAddSites" | "agentSecretsSignIn" | "systemManagement" | "securityConfig" | "agentPayments",
  >(
    field: K,
    value: ResolvedControls[K],
  ) => void;
}

export function AgentActionsSection({
  effective,
  displayedAgentEffective,
  agentSecretsSignIn,
  activeAgentPreset,
  isProfileLocked,
  detailsOpen,
  hubAddSitesDrift,
  hubSecretsDrift,
  hubSysMgmtDrift,
  hubSecConfigDrift,
  hubPaymentsDrift,
  onToggleDetails,
  onSetAgentPreset,
  onSetAgentAction,
}: AgentActionsSectionProps) {
  return (
    <section className="hub-permissions-block hub-agent-actions" aria-labelledby="hub-agent-actions-heading">
      <div className="hub-permissions-head">
        <div className="hub-permissions-copy">
          <h3 id="hub-agent-actions-heading" className="text-[14px] font-semibold m-0">Agent Actions</h3>
        </div>
        <div className="hub-permissions-controls">
          <SegmentedControl
            className="permissions-preset-seg"
            ariaLabel="Agent Actions preset"
            role="radiogroup"
            display="text-only"
            size="sm"
            equalWidth
            disabled={isProfileLocked}
            value={activeAgentPreset}
            onChange={onSetAgentPreset}
            options={[
              { value: "block", label: "Block", tone: "deny" },
              { value: "ask", label: "Ask", tone: "approve" },
              { value: "custom", label: "Custom", tone: "accent" },
              { value: "allow", label: "Allow", tone: "allow" },
            ]}
          />
          <button
            type="button"
            className="details-disclosure-btn"
            aria-label="Agent Actions details"
            aria-expanded={detailsOpen}
            aria-controls="hub-agent-actions-details"
            onClick={onToggleDetails}
          >
            <span>Details</span>
            <PortalIcon
              name="chevronRight"
              size={14}
              className={detailsOpen ? "details-disclosure-chevron is-open" : "details-disclosure-chevron"}
            />
          </button>
        </div>
      </div>
      {detailsOpen && (
        <div className="hub-permissions-details" id="hub-agent-actions-details">
          <div className="hub-runtime-row">
            <strong className="hub-toggle-label">Add sites</strong>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Add sites"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={hubAddSitesDrift ? null : effective.allowAgentsToAddSites ? "on" : "off"}
              onChange={(value) => onSetAgentAction("allowAgentsToAddSites", value === "on")}
              options={[
                { value: "off", label: "Off", tone: "deny" },
                { value: "on", label: "On", tone: "allow" },
              ]}
            />
          </div>
          <div className="hub-runtime-row">
            <strong className="hub-toggle-label">Secrets &amp; sign-in</strong>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Secrets and sign-in"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={hubSecretsDrift ? null : agentSecretsSignIn}
              onChange={(value) => onSetAgentAction("agentSecretsSignIn", value)}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "allow", label: "Allow", tone: "allow" },
              ]}
            />
          </div>
          <div className="hub-runtime-row">
            <strong className="hub-toggle-label">System management</strong>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="System management"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={hubSysMgmtDrift ? null : displayedAgentEffective.systemManagement}
              onChange={(value) => onSetAgentAction("systemManagement", value)}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "allow", label: "Allow", tone: "allow" },
              ]}
            />
          </div>
          <div className="hub-runtime-row">
            <strong className="hub-toggle-label">Security config</strong>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Security config"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={hubSecConfigDrift ? null : displayedAgentEffective.securityConfig}
              onChange={(value) => {
                if (value === "block" || value === "ask") {
                  onSetAgentAction("securityConfig", value);
                }
              }}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "allow", label: "Allow", tone: "allow", disabled: true, title: "Security changes always require operator review" },
              ]}
            />
          </div>
          <div className="hub-runtime-row">
            <div className="hub-runtime-copy">
              <strong className="hub-toggle-label">Payments <span className="muted">(safe blind-fill)</span></strong>
            </div>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Payments"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={isProfileLocked}
              value={hubPaymentsDrift ? null : displayedAgentEffective.agentPayments}
              onChange={(value) => {
                if (value === "block" || value === "ask" || value === "allow") {
                  onSetAgentAction("agentPayments", value);
                }
              }}
              options={[
                { value: "block", label: "Block", tone: "deny" },
                { value: "ask", label: "Ask", tone: "approve" },
                { value: "allow", label: "Allow", tone: "allow" },
              ]}
            />
          </div>
          <div className="hub-advanced-rule">
            <span>Read-only daemon logs &amp; safe self-healing</span>
            <span className="badge is-good">Always on</span>
          </div>
        </div>
      )}
    </section>
  );
}
