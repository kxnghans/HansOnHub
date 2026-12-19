import { useState } from "react";
import type { PermissionTier, PortalPolicyProposal } from "../types";
import { formatHost, formatTierLabel, isNotExpired } from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { PortalModal } from "./Modals";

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
    <>
      <div className="approval-inline-actions">
        <button type="button" className="btn-secondary btn-sm approval-btn-deny" disabled={!active()} onClick={deny}>Deny</button>
        <button type="button" className="btn-secondary btn-sm approval-btn-review" onClick={() => setReviewOpen(true)}>
          <PortalIcon name="eye" size={13} /> Review
        </button>
        <button type="button" className="btn-primary btn-sm approval-btn-approve"
          disabled={!active() || !requestedMode} onClick={approve}>Approve</button>
      </div>
      <PortalModal icon="eye" open={reviewOpen} title={`Review site request · ${formatHost(proposal.origin)}`}
        onClose={() => setReviewOpen(false)}>
        <div className="modal-body">
          <p><strong>Requested:</strong> {formatTierLabel(proposal.requestedTier)} · {reviewedScope ?? proposal.origin}</p>
          {proposal.reason && <p>{proposal.reason}</p>}
          <p className="card-sub">Approval applies the requested policy to the requesting client. No screenshot was captured for this site policy request.</p>
        </div>
      </PortalModal>
    </>
  );
}
