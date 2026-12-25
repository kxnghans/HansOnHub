import { useState } from "react";
import type { PermissionTier, PortalPolicyProposal } from "../types";
import { formatHost, formatTierLabel, isNotExpired } from "../utils/workspace";
import { PortalIcon } from "./Icons";

export function proposalApprovalMode(tier: PermissionTier): "allow" | "approve" | null {
  if (tier === "auto") return "allow";
  if (tier === "ask") return "approve";
  return null;
}

/** Pending access requests are distinct from the resulting persistent policy. */
export function PolicyRequestActions({
  proposal,
  reviewedScope,
  onDeny,
  onApprove,
}: {
  proposal: PortalPolicyProposal;
  reviewedScope?: string;
  onDeny: () => void;
  onApprove: (mode: "allow" | "approve") => void;
}) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const requestedMode = proposalApprovalMode(proposal.requestedTier);
  const active = () => proposal.status === "pending" && isNotExpired(proposal.expiresAt);
  const deny = () => { if (active()) onDeny(); };
  const approve = () => { if (active() && requestedMode) onApprove(requestedMode); };
  return (
    <div className="approval-inline-wrap">
      {reviewOpen && (
        <div className="approval-review-panel policy-review-panel" aria-label={`Review site request for ${formatHost(proposal.origin)}`}>
          <div className="policy-review-details">
            <div className="policy-review-row">
              <span>Requested</span>
              <strong>{formatTierLabel(proposal.requestedTier)}</strong>
            </div>
            <div className="policy-review-row">
              <span>Scope</span>
              <code className="mono">{reviewedScope ? formatHost(reviewedScope) : formatHost(proposal.origin)}</code>
            </div>
            {proposal.reason && <p className="policy-review-reason">{proposal.reason}</p>}
            <p className="policy-review-note">
              Approval applies the requested policy to this client.
            </p>
          </div>
        </div>
      )}
      <div className="approval-inline-actions">
        <button type="button" className="btn-secondary btn-sm approval-btn-deny" disabled={!active()} onClick={deny}>Deny</button>
        <button
          type="button"
          className="btn-secondary btn-sm approval-btn-review"
          aria-expanded={reviewOpen}
          onClick={() => setReviewOpen((prev) => !prev)}
        >
          <PortalIcon name={reviewOpen ? "chevronUp" : "eye"} size={13} /> {reviewOpen ? "Hide" : "Review"}
        </button>
        <button type="button" className="btn-primary btn-sm approval-btn-approve"
          disabled={!active() || !requestedMode} onClick={approve}>Approve</button>
      </div>
    </div>
  );
}
