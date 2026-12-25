import { useEffect, useId, useMemo, useRef, useState, type TouchEvent } from "react";
import {
  buildSourceImportSteps,
  CSV_EXPORT_LABEL,
  CXP_EXPORT_LABEL,
  IMPORT_SOURCES,
  resolveVaultImportEntry,
  type ImportSourceId,
  type VaultImportStep,
} from "../data/vault-import";
import type { PortalMode } from "../types";
import { PortalIcon, type IconName } from "./Icons";
import { PortalModal } from "./Modals";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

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

const SOURCE_SEGMENT_OPTIONS: ReadonlyArray<SegmentedOption<ImportSourceId>> = IMPORT_SOURCES.map(
  (source) => ({
    value: source.id,
    label: source.label,
  }),
);

function vaultBrandIconName(vaultId?: string | null): IconName {
  if (vaultId === "bitwarden") return "vaultBitwarden";
  if (vaultId === "1password") return "vault1Password";
  if (vaultId === "keepassxc") return "vaultKeePassXC";
  if (vaultId === "infisical") return "vaultInfisical";
  return "vault";
}

function SvgVaultMark({
  vaultId,
  x,
  y,
  size = 18,
}: {
  vaultId?: string | null;
  x: number;
  y: number;
  size?: number;
}) {
  if (
    vaultId === "bitwarden" ||
    vaultId === "1password" ||
    vaultId === "keepassxc" ||
    vaultId === "infisical"
  ) {
    return (
      <svg x={x} y={y} width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <PortalIcon name={vaultBrandIconName(vaultId)} size={size} />
      </svg>
    );
  }
  const scale = size / 24;
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <rect
        x="0"
        y="0"
        width="24"
        height="24"
        rx="6"
        fill="var(--accent-wash)"
        stroke="var(--accent)"
        strokeWidth="1.2"
      />
      <rect x="6" y="10.5" width="12" height="8.5" rx="2" fill="none" stroke="var(--accent)" strokeWidth="1.8" />
      <path d="M8.8 10.5V8.2a3.2 3.2 0 0 1 6.4 0v2.3" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" />
    </g>
  );
}

function ApplePasswordsAppTile({ x, y, size = 20, gradId }: { x: number; y: number; size?: number; gradId: string }) {
  const s = size / 24;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="0" y="0" width="24" height="24" rx="5.5" fill={`url(#${gradId})`} />
      <circle cx="9.2" cy="12" r="3.4" fill="none" stroke="var(--accent-ink)" strokeWidth="2" />
      <path d="M12.6 12h6.2M16.2 12v2.8M18.6 12v2" stroke="var(--accent-ink)" strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

function ContinuePill({ y = 152, label = "Continue" }: { y?: number; label?: string }) {
  return (
    <g>
      <rect x="86" y={y} width="128" height="21" rx="7" fill="var(--accent)" />
      <text x="150" y={y + 13.5} textAnchor="middle" fill="var(--accent-ink)" fontSize="8.5" fontWeight="700">
        {label}
      </text>
    </g>
  );
}

function PhoneFrame({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <svg className="vault-import-svg" viewBox="0 0 300 206" role="img" aria-label={caption} fill="none">
      <rect x="74" y="6" width="152" height="194" rx="22" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.75" />
      <rect x="128" y="14" width="44" height="7" rx="3.5" fill="var(--surface-elevated)" />
      <rect x="82" y="28" width="136" height="156" rx="12" fill="var(--surface-elevated)" />
      {children}
      <rect x="130" y="191" width="40" height="3" rx="1.5" fill="var(--ink-muted)" opacity="0.45" />
    </svg>
  );
}

function MacFrame({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <svg className="vault-import-svg" viewBox="0 0 300 206" role="img" aria-label={caption} fill="none">
      <rect x="18" y="10" width="264" height="184" rx="12" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <path d="M18 22a12 12 0 0 1 12-12h240a12 12 0 0 1 12 12v10H18V22Z" fill="var(--surface-elevated)" />
      <line x1="18" y1="32" x2="282" y2="32" stroke="var(--line)" strokeWidth="1" />
      <circle cx="32" cy="21" r="3" fill="var(--danger)" opacity="0.85" />
      <circle cx="42" cy="21" r="3" fill="var(--warm)" opacity="0.85" />
      <circle cx="52" cy="21" r="3" fill="var(--good)" opacity="0.85" />
      {children}
    </svg>
  );
}

function StepIllustration({
  illustration,
  vaultId,
  vaultLabel,
}: {
  illustration: VaultImportStep["illustration"];
  vaultId?: string | null;
  vaultLabel: string;
}) {
  const uid = useId().replace(/:/g, "");
  const appleGradId = `apw-${uid}`;

  const appleGradDef = (
    <defs>
      <linearGradient id={appleGradId} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="var(--accent)" />
        <stop offset="100%" stopColor="var(--good)" />
      </linearGradient>
    </defs>
  );

  if (illustration === "open_more") {
    return (
      <PhoneFrame caption="Open Apple Passwords and tap More in the top corner">
        {appleGradDef}
        <ApplePasswordsAppTile x={92} y={37} size={18} gradId={appleGradId} />
        <text x="115" y="49" fill="var(--ink)" fontSize="10" fontWeight="700">Passwords</text>
        <circle cx="201" cy="46" r="13" fill="var(--accent)" opacity="0.18" className="vault-import-pulse" />
        <circle cx="201" cy="46" r="9.5" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <circle cx="197" cy="46" r="1.2" fill="var(--accent)" />
        <circle cx="201" cy="46" r="1.2" fill="var(--accent)" />
        <circle cx="205" cy="46" r="1.2" fill="var(--accent)" />
        <rect x="92" y="64" width="116" height="14" rx="7" fill="var(--surface)" opacity="0.55" />
        <rect x="92" y="86" width="54" height="32" rx="7" fill="var(--surface)" opacity="0.55" />
        <circle cx="104" cy="98" r="5" fill="var(--accent)" opacity="0.55" />
        <text x="98" y="113" fill="var(--ink-muted)" fontSize="8" opacity="0.65">All</text>
        <rect x="154" y="86" width="54" height="32" rx="7" fill="var(--surface)" opacity="0.55" />
        <circle cx="166" cy="98" r="5" fill="var(--good)" opacity="0.55" />
        <text x="160" y="113" fill="var(--ink-muted)" fontSize="8" opacity="0.65">Passkeys</text>
        <rect x="92" y="124" width="54" height="32" rx="7" fill="var(--surface)" opacity="0.55" />
        <circle cx="104" cy="136" r="5" fill="var(--ink-muted)" opacity="0.5" />
        <text x="98" y="151" fill="var(--ink-muted)" fontSize="8" opacity="0.65">Codes</text>
        <rect x="154" y="124" width="54" height="32" rx="7" fill="var(--surface)" opacity="0.55" />
        <circle cx="166" cy="136" r="5" fill="var(--warm)" opacity="0.55" />
        <text x="160" y="151" fill="var(--ink-muted)" fontSize="8" opacity="0.65">Wi-Fi</text>
      </PhoneFrame>
    );
  }

  if (illustration === "export_data") {
    return (
      <PhoneFrame caption={`Choose ${CXP_EXPORT_LABEL}`}>
        {appleGradDef}
        <g opacity="0.45">
          <ApplePasswordsAppTile x={90} y={34} size={15} gradId={appleGradId} />
          <text x="110" y="45" fill="var(--ink)" fontSize="9" fontWeight="700">Passwords</text>
          <circle cx="202" cy="42" r="7.5" fill="var(--surface)" />
          <circle cx="199" cy="42" r="1" fill="var(--ink-muted)" />
          <circle cx="202" cy="42" r="1" fill="var(--ink-muted)" />
          <circle cx="205" cy="42" r="1" fill="var(--ink-muted)" />
        </g>
        <rect x="92" y="54" width="118" height="74" rx="10" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.2" />
        <text x="103" y="72" fill="var(--ink-muted)" fontSize="7.8" opacity="0.55">Generated Passwords</text>
        <line x1="99" y1="81" x2="203" y2="81" stroke="var(--line)" strokeWidth="1" />
        <rect x="97" y="87" width="108" height="35" rx="7" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <text x="151" y="102" textAnchor="middle" fill="var(--accent)" fontSize="8" fontWeight="700">Export Data</text>
        <text x="151" y="113" textAnchor="middle" fill="var(--accent)" fontSize="8" fontWeight="600">to Another App</text>
        <rect x="90" y="138" width="56" height="32" rx="7" fill="var(--surface)" opacity="0.35" />
        <rect x="154" y="138" width="56" height="32" rx="7" fill="var(--surface)" opacity="0.35" />
      </PhoneFrame>
    );
  }

  if (illustration === "select_and_choose") {
    return (
      <PhoneFrame caption={`Select logins and pick ${vaultLabel} under Compatible Apps`}>
        <text x="150" y="45" textAnchor="middle" fill="var(--ink)" fontSize="9.5" fontWeight="700">Select a Destination</text>
        <text x="90" y="61" fill="var(--ink-muted)" fontSize="7.8" fontWeight="600">Compatible Apps</text>
        <rect x="88" y="67" width="124" height="74" rx="10" fill="var(--surface)" stroke="var(--line)" strokeWidth="1" />
        <rect x="93" y="73" width="114" height="28" rx="7" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.6" />
        <circle cx="103" cy="87" r="4.5" fill="var(--accent)" />
        <path d="M100.8 87l1.6 1.6 3-3.2" stroke="var(--accent-ink)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        <SvgVaultMark vaultId={vaultId} x={112} y={79} size={16} />
        <text x="133" y="90" fill="var(--ink)" fontSize="8.5" fontWeight="700">{vaultLabel}</text>

        <line x1="96" y1="108" x2="204" y2="108" stroke="var(--line)" strokeWidth="0.9" />

        <circle cx="103" cy="124" r="4.2" fill="none" stroke="var(--line-strong)" strokeWidth="1.1" />
        <rect x="112" y="117" width="14" height="14" rx="3.5" fill="var(--surface-elevated)" opacity="0.75" />
        <text x="133" y="127" fill="var(--ink-muted)" fontSize="8" opacity="0.65">Other app</text>

        <ContinuePill y={152} />
      </PhoneFrame>
    );
  }

  if (illustration === "verify_done") {
    return (
      <PhoneFrame caption={`${vaultLabel} is ready on this device`}>
        <circle cx="150" cy="86" r="28" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <SvgVaultMark vaultId={vaultId} x={138} y={74} size={24} />
        <circle cx="168" cy="104" r="9" fill="var(--good)" />
        <path d="M164.2 104.2l2.4 2.4 5-5.2" stroke="var(--accent-ink)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <text x="150" y="136" textAnchor="middle" fill="var(--ink)" fontSize="10" fontWeight="700">{vaultLabel}</text>
        <text x="150" y="152" textAnchor="middle" fill="var(--ink-muted)" fontSize="8.5">Ready on device</text>
      </PhoneFrame>
    );
  }

  if (illustration === "open_mac_passwords") {
    return (
      <MacFrame caption="Open Apple Passwords on your Mac">
        {appleGradDef}
        <text x="70" y="24" fill="var(--ink)" fontSize="8.5" fontWeight="600">Passwords</text>
        <text x="122" y="24" fill="var(--ink-muted)" fontSize="8.5" opacity="0.65">File</text>
        <text x="148" y="24" fill="var(--ink-muted)" fontSize="8.5" opacity="0.65">Edit</text>
        <rect x="64" y="68" width="172" height="72" rx="12" fill="var(--surface-elevated)" />
        <rect x="78" y="88" width="28" height="28" rx="7" fill="var(--surface)" opacity="0.55" />
        <rect x="114" y="88" width="28" height="28" rx="7" fill="var(--surface)" opacity="0.55" />
        <rect x="150" y="84" width="36" height="36" rx="9" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <ApplePasswordsAppTile x={156} y={90} size={24} gradId={appleGradId} />
        <rect x="194" y="88" width="28" height="28" rx="7" fill="var(--surface)" opacity="0.55" />
        <text x="168" y="133" textAnchor="middle" fill="var(--ink)" fontSize="8.5" fontWeight="700">Passwords</text>
      </MacFrame>
    );
  }

  if (illustration === "mac_export_csv") {
    return (
      <MacFrame caption={`Choose File then ${CSV_EXPORT_LABEL}`}>
        <text x="70" y="24" fill="var(--ink-muted)" fontSize="8.5" opacity="0.7">Passwords</text>
        <rect x="112" y="14" width="28" height="14" rx="4" fill="var(--accent-wash)" />
        <text x="126" y="24" textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="700">File</text>
        <text x="150" y="24" fill="var(--ink-muted)" fontSize="8.5" opacity="0.55">Edit</text>
        <rect x="112" y="35" width="150" height="108" rx="8" fill="var(--surface-elevated)" stroke="var(--line-strong)" strokeWidth="1.2" />
        <text x="124" y="55" fill="var(--ink-muted)" fontSize="8.5" opacity="0.55">New Password</text>
        <line x1="120" y1="65" x2="254" y2="65" stroke="var(--line)" strokeWidth="1" />
        <text x="124" y="81" fill="var(--ink-muted)" fontSize="8.5" opacity="0.55">Import Passwords…</text>
        <rect x="118" y="91" width="138" height="24" rx="6" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <text x="187" y="106" textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="700">
          {CSV_EXPORT_LABEL}
        </text>
        <text x="124" y="132" fill="var(--ink-muted)" fontSize="8.5" opacity="0.55">Close Window</text>
      </MacFrame>
    );
  }

  if (illustration === "browser_settings") {
    return (
      <MacFrame caption="Open Password Manager in your browser or password app">
        <text x="70" y="24" fill="var(--ink)" fontSize="8.5" fontWeight="600">Password Manager</text>
        <rect x="36" y="48" width="70" height="128" rx="8" fill="var(--surface-elevated)" />
        <text x="48" y="68" fill="var(--ink-muted)" fontSize="8" opacity="0.6">Passwords</text>
        <text x="48" y="88" fill="var(--ink-muted)" fontSize="8" opacity="0.6">Checkup</text>
        <rect x="42" y="98" width="58" height="22" rx="6" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.6" />
        <text x="71" y="112" textAnchor="middle" fill="var(--accent)" fontSize="8" fontWeight="700">Settings</text>
        <rect x="118" y="48" width="146" height="128" rx="8" fill="var(--surface-elevated)" />
        <text x="130" y="70" fill="var(--ink)" fontSize="9" fontWeight="700">Export &amp; import</text>
        <rect x="130" y="84" width="120" height="12" rx="4" fill="var(--surface)" opacity="0.6" />
        <rect x="130" y="104" width="96" height="12" rx="4" fill="var(--surface)" opacity="0.6" />
      </MacFrame>
    );
  }

  if (illustration === "browser_export_csv") {
    return (
      <MacFrame caption="Export passwords as CSV from settings">
        <text x="70" y="24" fill="var(--ink)" fontSize="8.5" fontWeight="600">Password Manager · Settings</text>
        <rect x="42" y="52" width="216" height="114" rx="10" fill="var(--surface-elevated)" stroke="var(--line)" strokeWidth="1" />
        <text x="58" y="76" fill="var(--ink)" fontSize="9" fontWeight="700">Export passwords</text>
        <text x="58" y="90" fill="var(--ink-muted)" fontSize="8">Download a temporary CSV copy</text>
        <rect x="58" y="106" width="184" height="34" rx="8" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
        <text x="150" y="126" textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="700">
          Download CSV file…
        </text>
      </MacFrame>
    );
  }

  if (illustration === "import_csv") {
    return (
      <MacFrame caption={`Import the CSV into ${vaultLabel}`}>
        <text x="70" y="24" fill="var(--ink)" fontSize="8.5" fontWeight="600">{vaultLabel}</text>
        <rect x="44" y="56" width="212" height="106" rx="10" fill="var(--surface-elevated)" stroke="var(--line)" strokeWidth="1" />
        <SvgVaultMark vaultId={vaultId} x={60} y={70} size={22} />
        <text x="90" y="80" fill="var(--ink)" fontSize="9.5" fontWeight="700">{vaultLabel}</text>
        <text x="90" y="92" fill="var(--ink-muted)" fontSize="8">Import logins</text>
        <rect x="60" y="106" width="180" height="40" rx="8" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" strokeDasharray="4 3" />
        <text x="150" y="124" textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="700">Passwords.csv</text>
        <text x="150" y="137" textAnchor="middle" fill="var(--ink-muted)" fontSize="8">Select exported file</text>
      </MacFrame>
    );
  }

  return (
    <MacFrame caption={`Delete the CSV and verify ${vaultLabel}`}>
      <circle cx="150" cy="96" r="28" fill="var(--accent-wash)" stroke="var(--accent)" strokeWidth="1.8" />
      <SvgVaultMark vaultId={vaultId} x={138} y={84} size={24} />
      <circle cx="168" cy="114" r="9" fill="var(--good)" />
      <path d="M164.2 114.2l2.4 2.4 5-5.2" stroke="var(--accent-ink)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <text x="150" y="146" textAnchor="middle" fill="var(--ink)" fontSize="10" fontWeight="700">{vaultLabel} Ready</text>
      <text x="150" y="162" textAnchor="middle" fill="var(--ink-muted)" fontSize="8.5">Delete Passwords.csv after importing</text>
    </MacFrame>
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
  const targetVault = useMemo(() => {
    if (!initialVaultId) return null;
    const customMatch = customVaults.find((cv) => cv.id === initialVaultId);
    return resolveVaultImportEntry(initialVaultId, customMatch?.name);
  }, [initialVaultId, customVaults]);

  const defaultSource: ImportSourceId =
    targetVault?.appleImportMode === "csv_export" ? "mac_csv" : "apple_direct";

  const [sourceId, setSourceId] = useState<ImportSourceId>(defaultSource);
  const [stepIndex, setStepIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setSourceId(defaultSource);
    setStepIndex(0);
  }, [open, defaultSource]);

  const activeSource = useMemo(
    () => IMPORT_SOURCES.find((item) => item.id === sourceId) ?? IMPORT_SOURCES[0]!,
    [sourceId],
  );
  const steps = useMemo(
    () => buildSourceImportSteps(activeSource.id, targetVault),
    [activeSource.id, targetVault],
  );
  const currentStep = steps[stepIndex] ?? steps[0]!;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const vaultLabel = targetVault?.name ?? "Your Vault";

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const dx = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) < 42) return;
    if (dx < 0 && !isLast) setStepIndex((prev) => Math.min(steps.length - 1, prev + 1));
    else if (dx > 0 && !isFirst) setStepIndex((prev) => Math.max(0, prev - 1));
  };

  return (
    <PortalModal
      open={open}
      title="Import logins"
      icon="download"
      className="vault-import-modal"
      onClose={onClose}
    >
      <div className="modal-body vault-import-body">
        <div className="vault-import-dest-head">
          <span className="field-label">Import from</span>
          <span className="badge is-muted">{activeSource.badge}</span>
        </div>

        <SegmentedControl
          options={SOURCE_SEGMENT_OPTIONS}
          value={activeSource.id}
          onChange={(next) => {
            setSourceId(next);
            setStepIndex(0);
          }}
          ariaLabel="Import source"
          role="radiogroup"
          display="text-only"
          size="sm"
          equalWidth
          className="vault-import-seg"
        />

        <div className="vault-import-progress-row" aria-label={`Step ${currentStep.number} of ${steps.length}`}>
          <div className="vault-import-bars" role="tablist" aria-label="Import steps">
            {steps.map((step, idx) => (
              <button
                key={step.number}
                type="button"
                role="tab"
                aria-selected={idx === stepIndex}
                aria-label={`Step ${step.number}: ${step.title}`}
                className={
                  idx < stepIndex
                    ? "vault-import-bar is-complete"
                    : idx === stepIndex
                      ? "vault-import-bar is-active"
                      : "vault-import-bar"
                }
                onClick={() => setStepIndex(idx)}
              />
            ))}
          </div>
          <span className="vault-import-counter mono">
            {currentStep.number}/{steps.length}
          </span>
        </div>

        <div
          className="vault-import-stage"
          key={`${activeSource.id}-${currentStep.number}`}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="vault-import-visual-box">
            <StepIllustration
              illustration={currentStep.illustration}
              vaultId={targetVault?.id}
              vaultLabel={vaultLabel}
            />
          </div>
          <div className="vault-import-copy">
            <h4 className="vault-import-title">{currentStep.title}</h4>
            <p className="vault-import-desc">{currentStep.description}</p>
            {currentStep.tip && (
              <p className="vault-import-tip-line">
                <PortalIcon name="shield" size={13} />
                <span>{currentStep.tip}</span>
              </p>
            )}
            {isLast && mode !== "local" && (
              <details className="vault-import-cli-disclosure">
                <summary>Using the CLI?</summary>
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
              </details>
            )}
          </div>
        </div>
      </div>

      <div className="modal-footer-actions vault-import-footer">
        <button
          type="button"
          className="btn-ghost vault-import-back-btn"
          disabled={isFirst}
          aria-label="Previous step"
          onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
        >
          <PortalIcon name="chevronRight" size={16} className="vault-import-back-icon" />
        </button>
        {isLast ? (
          mode === "local" && onVerifyVault && targetVault ? (
            <div className="vault-import-done-actions">
              <button
                type="button"
                className="btn-primary vault-import-touch-btn vault-import-primary-cta"
                disabled={verifying}
                onClick={() => void onVerifyVault(targetVault.id)}
              >
                <PortalIcon name="refresh" size={14} />
                <span>{verifying ? `Checking ${targetVault.name}…` : `Verify ${targetVault.name}`}</span>
              </button>
              <button type="button" className="link-action vault-import-done-link" onClick={onClose}>
                Done
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary vault-import-touch-btn vault-import-primary-cta"
              onClick={onClose}
            >
              Done
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn-primary vault-import-touch-btn vault-import-primary-cta"
            onClick={() => setStepIndex((prev) => Math.min(steps.length - 1, prev + 1))}
          >
            Next
          </button>
        )}
      </div>
    </PortalModal>
  );
}
