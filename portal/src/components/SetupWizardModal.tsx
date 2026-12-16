import { useEffect, useState } from "react";
import type { PortalAccountInfo, PortalHubControls, PortalMode } from "../types";
import { PortalIcon } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

interface SetupWizardModalProps {
  open: boolean;
  mode: PortalMode;
  account: PortalAccountInfo;
  hubControls: PortalHubControls;
  onSaveProfile?: (input: { displayName: string; username: string }) => Promise<void>;
  onSaveHubControls: (patch: Partial<PortalHubControls>) => Promise<void>;
  onComplete: () => void;
  onSkip: () => void;
}

type PolicyPreviewTier = "allow" | "approve" | "deny";

const POLICY_OPTIONS: ReadonlyArray<SegmentedOption<PolicyPreviewTier>> = [
  { value: "allow", label: "Auto", tone: "allow" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "deny", label: "Deny", tone: "deny" },
];

const POLICY_TIERS: ReadonlyArray<{
  value: PolicyPreviewTier;
  badge: string;
  tone: "good" | "warn" | "danger";
  summary: string;
}> = [
  {
    value: "allow",
    badge: "Auto",
    tone: "good",
    summary: "Reads & writes run automatically without pausing.",
  },
  {
    value: "approve",
    badge: "Ask",
    tone: "warn",
    summary: "Reads auto · writes wait for 1-tap approval.",
  },
  {
    value: "deny",
    badge: "Deny",
    tone: "danger",
    summary: "Blocked completely. Cookies never leave your machine.",
  },
];

function computeInitials(displayName: string, username: string, email: string | null): string {
  const source = displayName.trim() || username.trim() || email?.split("@")[0] || "HH";
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/* Short, non-blocking 3-step onboarding modal: identity, Hub defaults, and visual policy legend. */
export function SetupWizardModal({
  open,
  mode,
  account,
  hubControls,
  onSaveProfile,
  onSaveHubControls,
  onComplete,
  onSkip,
}: SetupWizardModalProps) {
  const steps = mode === "cloud" ? (["profile", "controls", "policies"] as const) : (["controls", "policies"] as const);
  const [stepIdx, setStepIdx] = useState(0);
  const [displayName, setDisplayName] = useState(account.displayName);
  const [username, setUsername] = useState(account.username);
  const [draftControls, setDraftControls] = useState({
    headlessMode: hubControls.headlessMode,
    autoLaunch: hubControls.autoLaunch,
    fileStaging: hubControls.fileStaging,
    keepAwake: hubControls.keepAwake,
  });
  const [previewTier, setPreviewTier] = useState<PolicyPreviewTier>("approve");
  const [saving, setSaving] = useState(false);

  // Sync draft state whenever the modal opens fresh.
  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
    setDisplayName(account.displayName);
    setUsername(account.username);
    setDraftControls({
      headlessMode: hubControls.headlessMode,
      autoLaunch: hubControls.autoLaunch,
      fileStaging: hubControls.fileStaging,
      keepAwake: hubControls.keepAwake,
    });
    setPreviewTier("approve");
    setSaving(false);
  }, [open, account.displayName, account.username, hubControls.headlessMode, hubControls.autoLaunch, hubControls.fileStaging, hubControls.keepAwake]);

  // Allow instant dismissal via Escape so onboarding never traps the user.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onSkip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onSkip]);

  if (!open) return null;

  const currentStep = steps[Math.min(stepIdx, steps.length - 1)];
  const cleanHandle = username.trim().replace(/^@+/, "");
  const initials = computeInitials(displayName, cleanHandle, account.email);

  const handleNext = async () => {
    setSaving(true);
    try {
      if (currentStep === "profile" && onSaveProfile) {
        const nextName = displayName.trim();
        const nextUser = cleanHandle;
        if (nextName !== account.displayName.trim() || nextUser !== account.username.trim()) {
          await onSaveProfile({ displayName: nextName, username: nextUser });
        }
      } else if (currentStep === "controls") {
        const patch: Partial<PortalHubControls> = {};
        if (draftControls.headlessMode !== hubControls.headlessMode) patch.headlessMode = draftControls.headlessMode;
        if (draftControls.autoLaunch !== hubControls.autoLaunch) patch.autoLaunch = draftControls.autoLaunch;
        if (draftControls.fileStaging !== hubControls.fileStaging) patch.fileStaging = draftControls.fileStaging;
        if (draftControls.keepAwake !== hubControls.keepAwake) patch.keepAwake = draftControls.keepAwake;
        if (Object.keys(patch).length > 0) {
          await onSaveHubControls(patch);
        }
      }

      if (stepIdx + 1 >= steps.length) {
        onComplete();
      } else {
        setStepIdx((prev) => prev + 1);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onSkip();
      }}
    >
      <div
        className="modal-card wizard-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-wizard-title"
      >
        <div className="wizard-header">
          <div className="wizard-steps" aria-label={`Step ${stepIdx + 1} of ${steps.length}`}>
            {steps.map((step, idx) => (
              <span
                key={step}
                className={
                  idx === stepIdx
                    ? "wizard-step-dot is-active"
                    : idx < stepIdx
                      ? "wizard-step-dot is-done"
                      : "wizard-step-dot"
                }
              />
            ))}
          </div>
          <button type="button" className="btn-ghost btn-sm" onClick={onSkip}>
            Skip
          </button>
        </div>

        {currentStep === "profile" && (
          <div className="wizard-body">
            <div>
              <h2 id="setup-wizard-title" className="modal-title">Set up your pass</h2>
              <p className="card-sub">Shown on your Operator Pass and audit history.</p>
            </div>

            <div className="wizard-pass-preview">
              <span className="wizard-avatar mono" aria-hidden="true">{initials}</span>
              <div className="wizard-pass-meta">
                <strong>{displayName.trim() || "Operator"}</strong>
                <span className="mono card-sub">@{cleanHandle || "username"}</span>
              </div>
              {account.email && <span className="badge is-good">Verified</span>}
            </div>

            <div className="field-row-2">
              <label className="field-group">
                <span className="field-label">Display name</span>
                <input
                  className="text-input"
                  value={displayName}
                  placeholder="Your name"
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Username</span>
                <div className="prefix-input-wrap">
                  <span className="prefix-glyph" aria-hidden="true">@</span>
                  <input
                    className="text-input mono"
                    value={username}
                    placeholder="username"
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </label>
            </div>
          </div>
        )}

        {currentStep === "controls" && (
          <div className="wizard-body">
            <div>
              <h2 id="setup-wizard-title" className="modal-title">Default Hub controls</h2>
              <p className="card-sub">Applies across paired machines. Change anytime in Workspace.</p>
            </div>

            <div className="wizard-switch-list">
              {(
                [
                  {
                    key: "headlessMode" as const,
                    label: "Headless mode",
                    sub: "Run auto-launched browsers invisibly",
                  },
                  {
                    key: "autoLaunch" as const,
                    label: "Auto-launch",
                    sub: "Start Chrome when an agent visits a site",
                  },
                  {
                    key: "fileStaging" as const,
                    label: "File staging",
                    sub: "Allow sandboxed uploads & downloads",
                  },
                  {
                    key: "keepAwake" as const,
                    label: "Keep awake",
                    sub: "Prevent idle sleep while active",
                  },
                ]
              ).map((item) => {
                const checked = draftControls[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    className={checked ? "wizard-switch-row is-on" : "wizard-switch-row"}
                    onClick={() =>
                      setDraftControls((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                  >
                    <span className="wizard-switch-copy">
                      <strong>{item.label}</strong>
                      <span className="card-sub">{item.sub}</span>
                    </span>
                    <span className="control-switch-track" aria-hidden="true">
                      <span className="control-switch-thumb" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {currentStep === "policies" && (
          <div className="wizard-body">
            <div>
              <h2 id="setup-wizard-title" className="modal-title">How site policies work</h2>
              <p className="card-sub">Every site starts denied until you pick a tier.</p>
            </div>

            <div className="wizard-policy-demo">
              <div className="wizard-policy-demo-head">
                <span className="mono">*.example.com</span>
                <span className="badge is-muted">Tap to preview</span>
              </div>
              <SegmentedControl
                className="tier-control"
                ariaLabel="Preview policy tier"
                role="radiogroup"
                display="text-only"
                size="sm"
                equalWidth
                value={previewTier}
                onChange={setPreviewTier}
                options={POLICY_OPTIONS}
              />
            </div>

            <div className="wizard-tier-list">
              {POLICY_TIERS.map((tier) => (
                <button
                  key={tier.value}
                  type="button"
                  className={
                    previewTier === tier.value ? "wizard-tier-row is-active" : "wizard-tier-row"
                  }
                  onClick={() => setPreviewTier(tier.value)}
                >
                  <span className={`badge is-${tier.tone}`}>{tier.badge}</span>
                  <span>{tier.summary}</span>
                </button>
              ))}
            </div>

            <p className="wizard-footnote">
              <PortalIcon name="shield" size={13} />
              <span>Strictest rule wins: Deny &gt; Ask &gt; Auto.</span>
            </p>
          </div>
        )}

        <div className="modal-footer wizard-footer">
          {stepIdx > 0 ? (
            <button
              type="button"
              className="btn-ghost"
              disabled={saving}
              onClick={() => setStepIdx((prev) => Math.max(0, prev - 1))}
            >
              Back
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={saving}
            onClick={() => void handleNext()}
          >
            {saving
              ? "Saving…"
              : stepIdx + 1 >= steps.length
                ? "Enter Control Portal"
                : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
