import { useState } from "react";
import type { PortalAdapter, PortalSubscriptionInfo } from "../types";
import { PortalModal } from "./Modals";
type Action = Parameters<NonNullable<PortalAdapter["manageSubscription"]>>[0];
type Props = {
  onClose: () => void;
  subscription: PortalSubscriptionInfo;
  onManageSubscription: (input: Action) => Promise<PortalSubscriptionInfo | undefined>;
};
function date(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" })
    : "End of billing period";
}
export function CancelPauseModal({ onClose, subscription, onManageSubscription }: Props) {
  const [step, setStep] = useState<"options" | "pause" | "cancel">("options");
  const [confirmed, setConfirmed] = useState<PortalSubscriptionInfo>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (step === "options" || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await onManageSubscription(
        step === "cancel" ? { action: "cancel" } : { action: "pause", pauseDays: 30 }
      );
      if (!result || !(step === "cancel" ? result.cancelAtPeriodEnd : result.pauseResumesAt))
        throw new Error();
      setConfirmed(result);
    } catch {
      setError("Billing didn't confirm the change. Check your subscription before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <PortalModal
      icon="creditCard"
      open
      title={
        confirmed
          ? step === "cancel"
            ? "Cancellation scheduled"
            : "Relay paused"
          : step === "options"
            ? "Pause or cancel Relay"
            : step === "cancel"
              ? "Cancel HansOn Relay?"
              : "Pause HansOn Relay?"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="modal-body">
        {confirmed ? (
          <>
            <strong>Confirmed ✓</strong>
            <p>
              {step === "cancel"
                ? "Your plan won't renew. Relay access ends " + date(confirmed.currentPeriodEnd)
                : "Billing resumes " + date(confirmed.pauseResumesAt)}
              . Local Hub and browser profiles stay as they are.
            </p>
            <button className="btn-primary" onClick={onClose}>
              Back to billing
            </button>
          </>
        ) : (
          <>
            <p>
              {step === "options"
                ? "Local use stays free either way."
                : "Check what changes before you confirm."}
            </p>
            <div className="line-row">
              Local Hub &amp; browser profiles <strong>Unchanged</strong>
            </div>
            {step === "options" ? (
              <>
                <div className="line-row">
                  Hosted Relay <strong>{subscription.pauseResumesAt ? "Paused" : "Active"}</strong>
                </div>
                <div className="line-row">
                  <button className="btn-secondary" onClick={onClose}>
                    Keep my plan
                  </button>
                  <button className="btn-primary" onClick={() => setStep("cancel")}>
                    Continue to cancel
                  </button>
                </div>
                {subscription.active && !subscription.pauseResumesAt && (
                  <>
                    <strong>Pause instead</strong>
                    <p>Billing resumes automatically after 30 days.</p>
                    <button className="btn-secondary" onClick={() => setStep("pause")}>
                      Review pause
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                {step === "cancel" ? (
                  <>
                    <div className="line-row">
                      Relay access ends <strong>{date(subscription.currentPeriodEnd)}</strong>
                    </div>
                    <div className="line-row">
                      After Relay ends <strong>HansOnHub Free</strong>
                    </div>
                  </>
                ) : (
                  <p>Pause billing for 30 days. Billing resumes automatically.</p>
                )}
                <div className="line-row">
                  <button
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => {
                      setStep("options");
                      setError("");
                    }}
                  >
                    Back
                  </button>
                  <button className="btn-primary" disabled={busy} onClick={() => void submit()}>
                    {busy ? "Saving…" : step === "cancel" ? "Confirm cancellation" : "Confirm pause"}
                  </button>
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </PortalModal>
  );
}
