import { useState } from "react";
import type { ApprovalReviewScreenshot, PortalAdapter, PortalApproval } from "../types";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";
import { formatHost } from "../utils/workspace";

interface WorkflowApprovalProps {
  item: PortalApproval;
  adapter?: PortalAdapter;
  isWorking: boolean;
  onDecideApproval: (
    approvalId: string,
    decision: "approved" | "denied",
    remember?: boolean
  ) => Promise<void>;
}

/* Streamlined one-shot inline approval actions (Deny | Review | Approve) with lazy screenshot preview + lightbox. */
export function WorkflowApproval({
  item,
  adapter,
  isWorking,
  onDecideApproval,
}: WorkflowApprovalProps) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loadingShot, setLoadingShot] = useState(false);
  const [shotError, setShotError] = useState("");
  const [screenshot, setScreenshot] = useState<ApprovalReviewScreenshot | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const disabled = isWorking || Date.parse(item.expiresAt) <= Date.now();
  const dataUrl = screenshot
    ? `data:${screenshot.mimeType || "image/jpeg"};base64,${screenshot.base64}`
    : null;

  const handleToggleReview = async () => {
    if (reviewOpen) {
      setReviewOpen(false);
      return;
    }
    setReviewOpen(true);
    if (screenshot || loadingShot) return;
    if (!adapter?.getApprovalReviewScreenshot) {
      setShotError("Preview screenshot unavailable on this connection.");
      return;
    }
    setLoadingShot(true);
    setShotError("");
    try {
      const result = await adapter.getApprovalReviewScreenshot(item.id, item.nodeId);
      if (result && result.base64) {
        setScreenshot(result);
      } else {
        setShotError("No review screenshot captured for this action.");
      }
    } catch (err) {
      setShotError(err instanceof Error && err.message ? err.message : "Could not load review screenshot.");
    } finally {
      setLoadingShot(false);
    }
  };

  return (
    <div className="approval-inline-wrap">
      {reviewOpen && (
        <div className="approval-review-panel">
          {loadingShot ? (
            <div className="approval-review-status">Loading screenshot preview…</div>
          ) : dataUrl ? (
            <button
              type="button"
              className="approval-review-thumb"
              onClick={() => setLightboxOpen(true)}
              aria-label={`Expand screenshot preview for ${formatHost(item.origin)}`}
            >
              <img src={dataUrl} alt={`Pending action preview on ${formatHost(item.origin)}`} />
              <span className="approval-review-cue">
                <PortalIcon name="expand" size={12} />
                <span>Tap to expand</span>
              </span>
            </button>
          ) : (
            <div className="approval-review-status">{shotError || "Screenshot preview unavailable."}</div>
          )}
        </div>
      )}

      <div className="approval-inline-actions">
        <button
          type="button"
          className="btn-secondary btn-sm approval-btn-deny"
          disabled={disabled}
          onClick={() => void onDecideApproval(item.id, "denied", false)}
        >
          Deny
        </button>
        {!reviewOpen && (
          <button
            type="button"
            className="btn-secondary btn-sm approval-btn-review"
            disabled={disabled}
            onClick={() => void handleToggleReview()}
          >
            <PortalIcon name="eye" size={13} />
            <span>Review</span>
          </button>
        )}
        <button
          type="button"
          className="btn-primary btn-sm approval-btn-approve"
          disabled={disabled}
          onClick={() => void onDecideApproval(item.id, "approved", false)}
        >
          Approve
        </button>
      </div>

      {dataUrl && (
        <PortalModal
          icon="eye"
          open={lightboxOpen}
          title={`Review · ${formatHost(item.origin)}`}
          onClose={() => setLightboxOpen(false)}
        >
          <div className="modal-body approval-lightbox-body">
            <img
              src={dataUrl}
              alt={`Full screenshot preview on ${formatHost(item.origin)}`}
              className="approval-lightbox-img"
            />
            {screenshot?.url && <code className="approval-lightbox-url mono">{screenshot.url}</code>}
            <div className="approval-inline-actions is-lightbox">
              <button
                type="button"
                className="btn-secondary btn-sm approval-btn-deny"
                disabled={disabled}
                onClick={() => {
                  setLightboxOpen(false);
                  void onDecideApproval(item.id, "denied", false);
                }}
              >
                Deny
              </button>
              <button
                type="button"
                className="btn-primary btn-sm approval-btn-approve"
                disabled={disabled}
                onClick={() => {
                  setLightboxOpen(false);
                  void onDecideApproval(item.id, "approved", false);
                }}
              >
                Approve
              </button>
            </div>
          </div>
        </PortalModal>
      )}
    </div>
  );
}
