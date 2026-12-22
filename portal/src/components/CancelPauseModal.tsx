import { useState } from "react";
import { Badge, Button } from "@hansonhub/ui";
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
            <Badge tone="good" className="self-start">Confirmed ✓</Badge>
            <p>
              {step === "cancel"
                ? "Your plan won't renew. Relay access ends " + date(confirmed.currentPeriodEnd)
                : "Billing resumes " + date(confirmed.pauseResumesAt)}
              . Local Hub and browser profiles stay as they are.
            </p>
            <Button variant="primary" onClick={onClose}>
              Back to billing
            </Button>
          </>
        ) : (
          <>
            <p>
              {step === "options"
                ? "Local use stays free either way."
                : "Check what changes before you confirm."}
            </p>
            <div className="line-row">
              Local Hub &amp; browser profiles <Badge tone="neutral">Unchanged</Badge>
            </div>
            {step === "options" ? (
              <>
                <div className="line-row">
                  Hosted Relay{" "}
                  <Badge tone={subscription.pauseResumesAt ? "warm" : "good"}>
                    {subscription.pauseResumesAt ? "Paused" : "Active"}
                  </Badge>
                </div>
                <div className="line-row">
                  <Button variant="secondary" onClick={onClose}>
                    Keep my plan
                  </Button>
                  <Button variant="primary" onClick={() => setStep("cancel")}>
                    Continue to cancel
                  </Button>
                </div>
                {subscription.active && !subscription.pauseResumesAt && (
                  <>
                    <strong>Pause instead</strong>
                    <p>Billing resumes automatically after 30 days.</p>
                    <Button variant="secondary" onClick={() => setStep("pause")}>
                      Review pause
                    </Button>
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
                      After Relay ends <Badge tone="neutral">HansOnHub Free</Badge>
                    </div>
                  </>
                ) : (
                  <p>Pause billing for 30 days. Billing resumes automatically.</p>
                )}
                <div className="line-row">
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setStep("options");
                      setError("");
                    }}
                  >
                    Back
                  </Button>
                  <Button variant="primary" disabled={busy} onClick={() => void submit()}>
                    {busy ? "Saving…" : step === "cancel" ? "Confirm cancellation" : "Confirm pause"}
                  </Button>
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
