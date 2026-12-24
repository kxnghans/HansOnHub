import { useEffect, useMemo, useState } from "react";
import {
  buildImportSteps,
  resolveVaultImportEntry,
  VAULT_IMPORT_TARGETS,
  type AppleImportMode,
  type VaultImportCatalogEntry,
  type VaultImportStep,
} from "../data/vault-import";
import type { PortalMode } from "../types";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";

export interface CustomVaultTarget {
  id: string;
  name: string;
}

export interface ImportPasswordsModalProps {
  open: boolean;
  mode: PortalMode;
  initialVaultId?: string | null;
  customVaults?: ReadonlyArray<CustomVaultTarget>;
  verifying?: boolean;
  onVerifyVault?: (vaultId: string) => void | Promise<void>;
  onCopy?: (text: string, label: string) => void;
  onClose: () => void;
}

function PhoneWireframe({
  children,
  caption,
}: {
  children: React.ReactNode;
  caption: string;
}) {
  return (
    <svg
      className="vault-import-svg"
      viewBox="0 0 260 220"
      role="img"
      aria-label={caption}
      fill="none"
    >
      {/* Subtle outer frame card */}
      <rect
        x="1"
        y="1"
        width="258"
        height="218"
        rx="14"
        fill="var(--well-bg)"
        stroke="var(--line)"
        strokeWidth="1"
      />
      {/* Device shell */}
      <rect
        x="68"
        y="16"
        width="124"
        height="188"
        rx="20"
        fill="var(--surface)"
        stroke="var(--line-strong)"
        strokeWidth="2"
      />
      {/* Dynamic Island notch */}
      <rect x="110" y="24" width="40" height="8" rx="4" fill="var(--surface-elevated)" stroke="var(--line-strong)" strokeWidth="1" />
      {/* Inner screen */}
      <rect
        x="76"
        y="38"
        width="108"
        height="148"
        rx="10"
        fill="var(--surface-elevated)"
        stroke="var(--line)"
        strokeWidth="1"
      />
      {children}
      {/* Home indicator bar */}
      <rect x="112" y="193" width="36" height="3.5" rx="2" fill="var(--ink-muted)" opacity="0.55" />
    </svg>
  );
}

function StepIllustration({
  illustration,
  vaultName,
  appleImportMode,
}: {
  illustration: VaultImportStep["illustration"];
  vaultName: string;
  appleImportMode: AppleImportMode;
}) {
  const shortVault = vaultName.length > 13 ? `${vaultName.slice(0, 12)}…` : vaultName;

  if (illustration === "open_passwords") {
    return (
      <PhoneWireframe caption="Open the Passwords app on your device">
        <rect x="86" y="54" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="118" y="54" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="150" y="54" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="86" y="88" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        {/* Highlighted Passwords app tile */}
        <rect x="116" y="86" width="28" height="28" rx="7" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="2" />
        <circle cx="127" cy="100" r="4" stroke="var(--accent)" strokeWidth="1.6" />
        <path d="M131 100h7M135 100v3" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" />
        <rect x="150" y="88" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="86" y="122" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="118" y="122" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="150" y="122" width="24" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <text x="130" y="168" textAnchor="middle" fill="var(--ink)" fontSize="9.5" fontWeight="600">
          Passwords
        </text>
      </PhoneWireframe>
    );
  }

  if (illustration === "tap_more") {
    return (
      <PhoneWireframe caption="Tap More in the top corner of Passwords">
        <text x="86" y="57" fill="var(--ink)" fontSize="10" fontWeight="700">
          Passwords
        </text>
        {/* Highlighted More (...) button */}
        <circle cx="164" cy="53" r="10" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.75" />
        <circle cx="159.5" cy="53" r="1.25" fill="var(--accent)" />
        <circle cx="164" cy="53" r="1.25" fill="var(--accent)" />
        <circle cx="168.5" cy="53" r="1.25" fill="var(--accent)" />
        {/* Placeholder grid cards */}
        <rect x="86" y="72" width="40" height="28" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="134" y="72" width="40" height="28" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="86" y="108" width="40" height="28" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="134" y="108" width="40" height="28" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="86" y="148" width="88" height="24" rx="6" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
      </PhoneWireframe>
    );
  }

  if (illustration === "export_menu") {
    const label = appleImportMode === "cxp_native" ? "Export Data" : "Export All CSV";
    return (
      <PhoneWireframe caption={`Choose ${label} from the Passwords menu`}>
        <rect x="86" y="50" width="88" height="10" rx="3" fill="var(--surface)" opacity="0.7" />
        {/* Floating popover menu */}
        <rect x="84" y="68" width="92" height="92" rx="10" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.5" />
        <rect x="92" y="78" width="52" height="6" rx="3" fill="var(--ink-muted)" opacity="0.45" />
        <line x1="90" y1="93" x2="170" y2="93" stroke="var(--line)" strokeWidth="1" />
        {/* Highlighted Export row */}
        <rect x="89" y="100" width="82" height="26" rx="6" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.5" />
        <text x="130" y="116" textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="700">
          {label}
        </text>
        <line x1="90" y1="133" x2="170" y2="133" stroke="var(--line)" strokeWidth="1" />
        <rect x="92" y="142" width="44" height="6" rx="3" fill="var(--ink-muted)" opacity="0.4" />
      </PhoneWireframe>
    );
  }

  if (illustration === "select_logins") {
    return (
      <PhoneWireframe caption="Choose the logins to transfer and tap Continue">
        <text x="130" y="57" textAnchor="middle" fill="var(--ink)" fontSize="9.5" fontWeight="700">
          Select Logins
        </text>
        {[70, 96, 122].map((y, idx) => (
          <g key={y}>
            <rect x="84" y={y} width="92" height="20" rx="5" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
            <circle cx="94" cy={y + 10} r="5" fill={idx < 2 ? "var(--accent)" : "none"} stroke={idx < 2 ? "var(--accent)" : "var(--line-strong)"} strokeWidth="1.3" />
            {idx < 2 && <path d={`M91.5 ${y + 10}l1.8 1.8 3.4-3.6`} stroke="var(--accent-ink)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />}
            <rect x="105" y={y + 7} width={idx === 1 ? "42" : "52"} height="5.5" rx="2.5" fill="var(--ink-muted)" opacity="0.65" />
          </g>
        ))}
        {/* Continue button */}
        <rect x="88" y="152" width="84" height="22" rx="7" fill="var(--accent)" />
        <text x="130" y="166" textAnchor="middle" fill="var(--accent-ink)" fontSize="9" fontWeight="700">
          Continue
        </text>
      </PhoneWireframe>
    );
  }

  if (illustration === "choose_vault") {
    return (
      <PhoneWireframe caption={`Choose ${vaultName} from compatible apps`}>
        <text x="130" y="57" textAnchor="middle" fill="var(--ink)" fontSize="9.2" fontWeight="700">
          {appleImportMode === "cxp_native" ? "Choose App" : "Import CSV"}
        </text>
        {/* Highlighted destination vault card */}
        <rect x="84" y="72" width="92" height="36" rx="8" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.75" />
        <rect x="92" y="81" width="18" height="18" rx="5" fill="var(--accent)" />
        <path d="M97 90h8M101 86v8" stroke="var(--accent-ink)" strokeWidth="1.6" strokeLinecap="round" />
        <text x="116" y="93" fill="var(--ink)" fontSize="8.8" fontWeight="700">
          {shortVault}
        </text>
        {/* Secondary muted row */}
        <rect x="84" y="116" width="92" height="24" rx="7" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="92" y="124" width="46" height="6" rx="3" fill="var(--ink-muted)" opacity="0.4" />
        {/* Continue CTA */}
        <rect x="88" y="152" width="84" height="22" rx="7" fill="var(--accent)" />
        <text x="130" y="166" textAnchor="middle" fill="var(--accent-ink)" fontSize="9" fontWeight="700">
          Continue
        </text>
      </PhoneWireframe>
    );
  }

  return (
    <PhoneWireframe caption={`${vaultName} imports your logins locally`}>
      <circle cx="130" cy="88" r="24" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="2" />
      <path d="M120 88.5l6.5 6.5 14-14" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <text x="130" y="130" textAnchor="middle" fill="var(--ink)" fontSize="9.5" fontWeight="700">
        {shortVault} Ready
      </text>
      <text x="130" y="145" textAnchor="middle" fill="var(--ink-muted)" fontSize="7.8">
        Stored locally on device
      </text>
      <rect x="94" y="156" width="72" height="18" rx="9" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1" />
      <text x="130" y="168" textAnchor="middle" fill="var(--ink-muted)" fontSize="7.5" fontWeight="600">
        Zero cloud custody
      </text>
    </PhoneWireframe>
  );
}

export function ImportPasswordsModal({
  open,
  mode,
  initialVaultId,
  customVaults = [],
  verifying = false,
  onVerifyVault,
  onCopy,
  onClose,
}: ImportPasswordsModalProps) {
  const allTargets = useMemo<VaultImportCatalogEntry[]>(() => {
    const base = [...VAULT_IMPORT_TARGETS];
    for (const cv of customVaults) {
      if (!base.some((item) => item.id === cv.id)) {
        base.push(resolveVaultImportEntry(cv.id, cv.name));
      }
    }
    return base;
  }, [customVaults]);

  const [selectedVaultId, setSelectedVaultId] = useState<string>(() =>
    resolveVaultImportEntry(initialVaultId).id,
  );
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setSelectedVaultId(resolveVaultImportEntry(initialVaultId).id);
    setStepIndex(0);
  }, [open, initialVaultId]);

  const activeVault = useMemo(
    () =>
      allTargets.find((target) => target.id === selectedVaultId) ??
      resolveVaultImportEntry(selectedVaultId),
    [allTargets, selectedVaultId],
  );
  const steps = useMemo(() => buildImportSteps(activeVault), [activeVault]);
  const currentStep = steps[stepIndex] ?? steps[0]!;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  return (
    <PortalModal
      open={open}
      title="Import from Apple Passwords"
      icon="key"
      className="vault-import-modal"
      onClose={onClose}
    >
      <div className="modal-body vault-import-body">
        <div className="vault-import-toolbar">
          <label className="vault-import-target-label">
            <span className="field-label">Destination vault</span>
            <span className="styled-select-shell">
              <select
                className="text-input select-input"
                aria-label="Destination vault"
                value={activeVault.id}
                onChange={(e) => {
                  setSelectedVaultId(e.target.value);
                  setStepIndex(0);
                }}
              >
                {allTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name}
                  </option>
                ))}
              </select>
              <PortalIcon name="chevronDown" size={14} className="select-chevron" />
            </span>
          </label>
          <span className="vault-import-mode-chip">
            <PortalIcon name={activeVault.appleImportMode === "cxp_native" ? "shield" : "download"} size={12} />
            <span>{activeVault.modeBadge}</span>
          </span>
        </div>

        <div className="vault-import-stage" key={`${activeVault.id}-${currentStep.number}`}>
          <StepIllustration
            illustration={currentStep.illustration}
            vaultName={activeVault.name}
            appleImportMode={activeVault.appleImportMode}
          />
          <div className="vault-import-copy">
            <div className="vault-import-step-meta">
              <span className="badge is-muted">
                Step {currentStep.number} of {steps.length}
              </span>
              <span className="vault-import-platform">{activeVault.platformHint}</span>
            </div>
            <h4 className="vault-import-title">{currentStep.title}</h4>
            <p className="vault-import-desc">{currentStep.description}</p>
            {currentStep.tip && <small className="vault-import-tip">{currentStep.tip}</small>}
            {isLast && (
              <div className="vault-import-final-action">
                {mode === "local" && onVerifyVault ? (
                  <button
                    type="button"
                    className="btn-secondary btn-sm vault-import-touch-btn"
                    disabled={verifying}
                    onClick={() => void onVerifyVault(activeVault.id)}
                  >
                    <PortalIcon name="refresh" size={14} />
                    <span>
                      {verifying
                        ? `Checking ${activeVault.name}…`
                        : `Verify ${activeVault.name} on this device`}
                    </span>
                  </button>
                ) : (
                  <div className="readonly-well vault-import-cmd">
                    <code className="mono-truncate">hansonhub vault status</code>
                    {onCopy && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => onCopy("hansonhub vault status", "Vault status command")}
                      >
                        <PortalIcon name="copy" size={13} />
                        <span>Copy</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="vault-import-dots" role="tablist" aria-label="Import steps">
          {steps.map((step, idx) => {
            const active = idx === stepIndex;
            return (
              <button
                key={step.number}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Step ${step.number}: ${step.title}`}
                className={active ? "vault-import-dot is-active" : "vault-import-dot"}
                onClick={() => setStepIndex(idx)}
              />
            );
          })}
        </div>

        <div className="vault-import-footer">
          <button
            type="button"
            className="btn-secondary vault-import-touch-btn"
            disabled={isFirst}
            onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
          >
            Previous
          </button>
          {isLast ? (
            <button
              type="button"
              className="btn-primary vault-import-touch-btn"
              onClick={onClose}
            >
              Got it
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary vault-import-touch-btn"
              onClick={() => setStepIndex((prev) => Math.min(steps.length - 1, prev + 1))}
            >
              Next
            </button>
          )}
        </div>
      </div>
    </PortalModal>
  );
}
