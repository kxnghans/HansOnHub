import { useEffect, useRef, useState } from "react";
import { EXIT_SURVEY_OPTIONS } from "../data/catalog";
import type { PortalSubscriptionInfo } from "../types";
import { PortalIcon } from "./Icons";

interface CancelPauseModalProps {
  open: boolean;
  onClose: () => void;
  subscription: PortalSubscriptionInfo;
  callsBridged: number;
  writesGuarded: number;
  pairedNodes: number;
  onManageSubscription: (input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }) => Promise<PortalSubscriptionInfo | undefined>;
}

function formatDate(iso: string | null): string {
  if (!iso) {
    return "the end of your billing period";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/* Respectful 2-step offboarding flow: honest recap, 1-question survey, pause offer, zero dark patterns. */
export function CancelPauseModal({
  open,
  onClose,
  subscription,
  callsBridged,
  writesGuarded,
  pairedNodes,
  onManageSubscription,
}: CancelPauseModalProps) {
  const [step, setStep] = useState<"survey" | "confirm" | "done">("survey");
  const [reason, setReason] = useState<string>(EXIT_SURVEY_OPTIONS[1].key);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultText, setResultText] = useState<string>("");
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setStep("survey");
    setError(null);
    setSubmitting(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const selectedOption =
    EXIT_SURVEY_OPTIONS.find((item) => item.key === reason) ?? EXIT_SURVEY_OPTIONS[0];
  const resumePreview = new Date(Date.now() + 30 * 86400_000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const handlePause = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await onManageSubscription({
        action: "pause",
        reason,
        pauseDays: 30,
      });
      setResultText(
        `Billing is paused for 30 days. Your subscription will automatically resume on ${formatDate(
          updated?.pauseResumesAt ?? null
        )}.`
      );
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not pause subscription");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await onManageSubscription({
        action: "cancel",
        reason,
      });
      setResultText(
        `Your HansOn Relay plan is scheduled to cancel on ${formatDate(
          updated?.currentPeriodEnd ?? subscription.currentPeriodEnd
        )}. Your local daemon and BYO tunnels remain free forever.`
      );
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not schedule cancellation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <span className="modal-icon-bay" aria-hidden="true">
              <PortalIcon name="creditCard" size={15} />
            </span>
            <h3 id="cancel-modal-title" className="card-title">
              {step === "survey" && "Pause or cancel HansOn Relay"}
              {step === "confirm" && "Confirm cancellation"}
              {step === "done" && "Subscription updated"}
            </h3>
          </div>
          <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onClose}>
            <PortalIcon name="close" size={16} />
          </button>
        </div>

        {error && <div className="inline-alert is-danger">{error}</div>}

        {step === "survey" && (
          <div className="modal-body">
            <div className="recap-strip">
              <div className="recap-metric">
                <strong className="tabular-nums">{callsBridged.toLocaleString()}</strong>
                <span>Calls bridged</span>
              </div>
              <div className="recap-metric">
                <strong className="tabular-nums">{writesGuarded.toLocaleString()}</strong>
                <span>Writes guarded</span>
              </div>
              <div className="recap-metric">
                <strong className="tabular-nums">{pairedNodes}</strong>
                <span>Paired machines</span>
              </div>
            </div>

            <fieldset className="survey-fieldset">
              <legend className="field-label">What is the main reason you are making a change?</legend>
              <div className="survey-list">
                {EXIT_SURVEY_OPTIONS.map((opt) => (
                  <label
                    key={opt.key}
                    className={reason === opt.key ? "survey-option is-selected" : "survey-option"}
                  >
                    <input
                      type="radio"
                      name="cancel-reason"
                      value={opt.key}
                      checked={reason === opt.key}
                      onChange={() => setReason(opt.key)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="save-offer-card">
              <div>
                <strong>{selectedOption.saveTitle}</strong>
                <p className="card-sub">{selectedOption.saveBody}</p>
              </div>
              {selectedOption.saveKind === "pause" && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting}
                  onClick={handlePause}
                >
                  {submitting ? "Pausing..." : `Pause until ${resumePreview}`}
                </button>
              )}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Keep my plan
              </button>
              <button
                type="button"
                className="btn-danger-outline"
                disabled={submitting}
                onClick={() => setStep("confirm")}
              >
                Continue to cancel
              </button>
            </div>
          </div>
        )}

        {step === "confirm" && (
          <div className="modal-body">
            <p className="body-copy">
              Your HansOn Relay access stays active through{" "}
              <strong>{formatDate(subscription.currentPeriodEnd)}</strong>. After that date, your
              account moves cleanly to Free Starter (1,000 hosted relay calls/month, uncapped local
              mode, and uncapped BYO tunnels). None of your paired machines or local rules are deleted.
            </p>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setStep("survey")}>
                Back
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={submitting}
                onClick={handleCancel}
              >
                {submitting ? "Canceling..." : "Confirm cancellation"}
              </button>
            </div>
          </div>
        )}

        {step === "done" && (
          <div className="modal-body">
            <div className="inline-alert is-good">{resultText}</div>
            <div className="modal-footer">
              <button type="button" className="btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
