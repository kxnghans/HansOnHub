import type { ControlState, PermissionsPreset, PortalProfile } from "../../types";
import type { Scope } from "../ScopePicker";
import { SegmentedControl } from "../SegmentedControl";
import { PortalIcon } from "../Icons";
import { controlOverrides, type ResolvedControls } from "../../../../src/contracts/resolve-controls";
import type { PermissionBooleanKey } from "./controls-model";

export interface PermissionsSectionProps {
  scope: Scope["level"];
  profile: PortalProfile | undefined;
  controls: ControlState["controls"];
  effective: ResolvedControls;
  parentEffective: ResolvedControls;
  activePreset: PermissionsPreset;
  isProfileLocked: boolean;
  busy: boolean;
  readOnly: boolean;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  onApplyPreset: (preset: PermissionsPreset) => void;
  onToggleFlag: (field: PermissionBooleanKey, nextValue: boolean) => void;
  onInheritFiles: () => void;
}

export function PermissionsSection({
  scope,
  profile,
  controls,
  effective,
  parentEffective,
  activePreset,
  isProfileLocked,
  busy,
  readOnly,
  detailsOpen,
  onToggleDetails,
  onApplyPreset,
  onToggleFlag,
  onInheritFiles,
}: PermissionsSectionProps) {
  const permissionTiles: ReadonlyArray<{
    id: string;
    label: string;
    sub?: string;
    checked: boolean;
    onToggle: () => void;
    disabled?: boolean;
  }> = [
    {
      id: "strict-mode",
      label: "Strict mode",
      checked: effective.strictMode,
      onToggle: () => onToggleFlag("strictMode", !effective.strictMode),
      disabled: isProfileLocked,
    },
    {
      id: "read-default",
      label: "Read",
      checked: effective.read,
      onToggle: () => onToggleFlag("read", !effective.read),
      disabled: isProfileLocked,
    },
    {
      id: "write-default",
      label: "Write",
      checked: effective.write,
      onToggle: () => onToggleFlag("write", !effective.write),
      disabled: isProfileLocked,
    },
    {
      id: "files-default",
      label: "Files",
      checked: effective.files,
      onToggle: () => onToggleFlag("files", !effective.files),
      disabled: isProfileLocked,
    },
    {
      id: "submit-delete-default",
      label: "Submit & delete",
      checked: effective.submitAndDelete,
      onToggle: () => onToggleFlag("submitAndDelete", !effective.submitAndDelete),
      disabled: isProfileLocked,
    },
  ];

  return (
    <div className="hub-permissions-block" role="group" aria-label="Permissions">
      <div className="hub-permissions-head">
        <div className="hub-permissions-copy">
          <strong>Permissions</strong>
        </div>
        <div className="hub-permissions-controls">
          <SegmentedControl
            className="permissions-preset-seg"
            ariaLabel="Permissions preset"
            role="radiogroup"
            display="text-only"
            size="sm"
            equalWidth
            disabled={isProfileLocked}
            value={activePreset}
            onChange={onApplyPreset}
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
            aria-expanded={detailsOpen}
            aria-controls="hub-permission-details"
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
        <div id="hub-permission-details" className="hub-permissions-details">
          <div className="hub-toggle-grid" role="group" aria-label="Granular permission controls">
            {permissionTiles.map((tile) => (
              <div key={tile.id} className="hub-toggle-tile">
                <div className="hub-toggle-copy">
                  <span className="hub-toggle-label">{tile.label}</span>
                  {tile.sub && <span className="hub-toggle-sub">{tile.sub}</span>}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tile.checked}
                  aria-label={tile.label}
                  disabled={tile.disabled}
                  className={tile.checked ? "toggle-switch is-on" : "toggle-switch"}
                  onClick={tile.onToggle}
                >
                  <span className="toggle-thumb" />
                </button>
              </div>
            ))}
          </div>
          {scope === "profile" && profile && !profile.isProtected &&
            controlOverrides(controls.profiles[profile.id]).files === false && (
            <div className="hub-advanced-rule">
              <span>Files is off for this profile. Device setting is {parentEffective.files ? "on" : "off"}.</span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy || readOnly}
                onClick={onInheritFiles}
              >
                Inherit Files
              </button>
            </div>
          )}
          <section className="hub-advanced-rules" aria-labelledby="hub-advanced-rules-heading">
            <div className="hub-advanced-rules-head">
              <h3 className="hub-section-kicker" id="hub-advanced-rules-heading">Guardrails</h3>
              <span className="card-sub">Effective access and safety rules</span>
            </div>
            <div className="hub-guardrails-list">
              <div className="hub-advanced-rule">
                <span>Page JavaScript</span>
                <span className="badge is-muted">Advanced clients only</span>
              </div>
              <div className="hub-advanced-rule">
                <span>Internal browser pages</span>
                <span className="badge is-muted">{effective.internalPages}</span>
              </div>
              {["Password changes", "Account deletion"].map((label) => (
                <div className="hub-advanced-rule" key={label}>
                  <span>{label}</span>
                  <span className="badge is-danger">
                    <PortalIcon name="lock" size={11} />
                    Block · Locked
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
