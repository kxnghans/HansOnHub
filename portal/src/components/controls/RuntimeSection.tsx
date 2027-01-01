import type { TriStatePermission } from "../../types";
import type { Scope } from "../ScopePicker";
import type {
  KeepAwakeMode,
  PopupDecision,
  RunInBackgroundMode,
} from "../../../../src/contracts/controls";
import type { ResolvedControls } from "../../../../src/contracts/resolve-controls";
import { SegmentedControl } from "../SegmentedControl";

export interface RuntimeSectionProps {
  scope: Scope["level"];
  effective: ResolvedControls;
  displayedAgentEffective: ResolvedControls;
  autoLaunchMode: TriStatePermission;
  isProfileLocked: boolean;
  busy: boolean;
  hubAutoLaunchDrift: boolean;
  hubRunInBgDrift: boolean;
  hubPopupsDrift: boolean;
  hubKeepAwakeDrift: boolean;
  hubAutoUpdateDrift: boolean;
  onSetAutoLaunchMode: (mode: TriStatePermission) => void;
  onSetRunInBackground: (mode: RunInBackgroundMode) => void;
  onSetPopups: (mode: PopupDecision) => void;
  onSetKeepAwake: (mode: KeepAwakeMode) => void;
  onSetAutoUpdate: (enabled: boolean) => void;
}

export function RuntimeSection({
  scope,
  effective,
  displayedAgentEffective,
  autoLaunchMode,
  isProfileLocked,
  busy,
  hubAutoLaunchDrift,
  hubRunInBgDrift,
  hubPopupsDrift,
  hubKeepAwakeDrift,
  hubAutoUpdateDrift,
  onSetAutoLaunchMode,
  onSetRunInBackground,
  onSetPopups,
  onSetKeepAwake,
  onSetAutoUpdate,
}: RuntimeSectionProps) {
  return (
    <div className="hub-runtime-stack" role="group" aria-label="Runtime">
      <div className="hub-section-kicker">Runtime</div>

      <div className="hub-runtime-row">
        <div className="hub-runtime-copy">
          <strong>Auto-launch browser</strong>
        </div>
        <SegmentedControl
          className="compact-seg"
          ariaLabel="Auto-launch browser"
          role="radiogroup"
          display="text-only"
          size="sm"
          equalWidth
          disabled={isProfileLocked}
          value={hubAutoLaunchDrift ? null : autoLaunchMode}
          onChange={onSetAutoLaunchMode}
          options={[
            { value: "block", label: "Block", tone: "deny" },
            { value: "ask", label: "Ask", tone: "approve" },
            { value: "allow", label: "Allow", tone: "allow" },
          ]}
        />
      </div>

      <div className="hub-runtime-row">
        <div className="hub-runtime-copy">
          <strong>Run in background</strong>
        </div>
        <SegmentedControl
          className="compact-seg"
          ariaLabel="Run in background"
          role="radiogroup"
          display="text-only"
          size="sm"
          equalWidth
          disabled={isProfileLocked}
          value={hubRunInBgDrift ? null : effective.runInBackground}
          onChange={onSetRunInBackground}
          options={[
            { value: "off", label: "Off", tone: "deny" },
            { value: "auto", label: "Auto", tone: "accent" },
            { value: "on", label: "On", tone: "allow" },
          ]}
        />
      </div>

      <div className="hub-runtime-row">
        <div className="hub-runtime-copy">
          <strong>Pop-ups</strong>
        </div>
        <SegmentedControl
          className="compact-seg popups-seg"
          ariaLabel="Pop-ups"
          role="radiogroup"
          display="text-only"
          size="sm"
          equalWidth
          disabled={isProfileLocked}
          value={hubPopupsDrift ? null : effective.popups}
          onChange={onSetPopups}
          options={[
            { value: "auto", label: "Auto", tone: "accent" },
            { value: "allow", label: "Allow", tone: "allow" },
            { value: "ask", label: "Ask", tone: "approve" },
            { value: "block", label: "Block", tone: "deny" },
          ]}
        />
      </div>

      {scope !== "profile" && (
        <>
          <div className="hub-runtime-row">
            <div className="hub-runtime-copy">
              <strong>Keep awake</strong>
            </div>
            <SegmentedControl
              className="compact-seg keep-awake-seg"
              ariaLabel="Keep awake"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={busy}
              value={hubKeepAwakeDrift ? null : effective.keepAwake}
              onChange={onSetKeepAwake}
              options={[
                { value: "off", label: "Off", tone: "deny" },
                { value: "running", label: "While running", tone: "accent" },
                { value: "always", label: "Always", tone: "allow" },
              ]}
            />
          </div>
          <div className="hub-runtime-row">
            <div className="hub-runtime-copy">
              <strong>Update notifications</strong>
            </div>
            <SegmentedControl
              className="compact-seg"
              ariaLabel="Update notifications"
              role="radiogroup"
              display="text-only"
              size="sm"
              equalWidth
              disabled={busy}
              value={hubAutoUpdateDrift ? null : displayedAgentEffective.autoUpdate ? "on" : "off"}
              onChange={(value) => onSetAutoUpdate(value === "on")}
              options={[
                { value: "off", label: "Off", tone: "deny" },
                { value: "on", label: "On", tone: "allow" },
              ]}
            />
          </div>
        </>
      )}
    </div>
  );
}
