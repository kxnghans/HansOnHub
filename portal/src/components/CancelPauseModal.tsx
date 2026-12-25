import { useState } from "react";
import { Badge, Button } from "@hansonhub/ui";
import type { PortalAdapter, PortalSubscriptionInfo } from "../types";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";

type Action = Parameters<NonNullable<PortalAdapter["manageSubscription"]>>[0];

type Props = {
  onClose: () => void;
  subscription: PortalSubscriptionInfo;
  onManageSubscription: (input: Action) => Promise<PortalSubscriptionInfo | undefined>;
};

function formatBillingDate(value: string | null) {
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
      if (!result || !(step === "cancel" ? result.cancelAtPeriodEnd : result.pauseResumesAt)) {
        throw new Error();
      }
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
          <div className="modal-section-card">
            <Badge tone="good" className="self-start">
              <PortalIcon name="check" size={12} />
              <span>Confirmed</span>
            </Badge>
            <p className="card-sub">
              {step === "cancel"
                ? `Your plan won't renew. Relay access ends ${formatBillingDate(confirmed.currentPeriodEnd)}.`
                : `Billing resumes ${formatBillingDate(confirmed.pauseResumesAt)}.`}{" "}
              Local Hub and browser profiles stay untouched.
            </p>
          </div>
        ) : (
          <>
            <p className="card-sub">
              {step === "options"
                ? "Local daemon calls and custom tunnels remain free either way."
                : "Review what changes before confirming."}
            </p>

            <div className="modal-section-card">
              <dl className="kv-list is-compact">
                <div className="kv-row">
                  <dt className="kv-label">Local Hub &amp; profiles</dt>
                  <dd className="kv-value">
                    <Badge tone="neutral">Unchanged</Badge>
                  </dd>
                </div>
                {step === "options" && (
                  <div className="kv-row">
                    <dt className="kv-label">Hosted Relay</dt>
                    <dd className="kv-value">
                      <Badge tone={subscription.pauseResumesAt ? "warm" : "good"}>
                        {subscription.pauseResumesAt ? "Paused" : "Active"}
                      </Badge>
                    </dd>
                  </div>
                )}
                {step === "cancel" && (
                  <>
                    <div className="kv-row">
                      <dt className="kv-label">Relay access ends</dt>
                      <dd className="kv-value">
                        <strong>{formatBillingDate(subscription.currentPeriodEnd)}</strong>
                      </dd>
                    </div>
                    <div className="kv-row">
                      <dt className="kv-label">After period ends</dt>
                      <dd className="kv-value">
                        <Badge tone="neutral">HansOnHub Free</Badge>
                      </dd>
                    </div>
                  </>
                )}
                {step === "pause" && (
                  <div className="kv-row">
                    <dt className="kv-label">Pause window</dt>
                    <dd className="kv-value">
                      <strong>30 days</strong> · Resumes automatically
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {step === "options" && subscription.active && !subscription.pauseResumesAt && (
              <div className="modal-alt-option">
                <div className="modal-alt-copy">
                  <strong>Pause for 30 days instead</strong>
                  <small>Keep your settings ready; billing resumes automatically.</small>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setStep("pause")}>
                  Review pause
                </Button>
              </div>
            )}

            {error && (
              <div className="inline-alert is-danger" role="alert">
                <span>{error}</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="modal-footer-actions">
        {confirmed ? (
          <Button variant="primary" className="w-full" onClick={onClose}>
            Back to billing
          </Button>
        ) : step === "options" ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Keep my plan
            </Button>
            <Button variant="danger" onClick={() => setStep("cancel")}>
              Continue to cancel
            </Button>
          </>
        ) : (
          <>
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
            <Button
              variant={step === "cancel" ? "danger" : "primary"}
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? "Saving…" : step === "cancel" ? "Confirm cancellation" : "Confirm pause"}
            </Button>
          </>
        )}
      </div>
    </PortalModal>
  );
}
