import { useState } from "react";
import type { ProfilePoliciesProps } from "./ProfilePolicies";
import type { PortalApproval } from "../types";
import { PortalModal } from "./Modals";
import { SegmentedControl } from "./SegmentedControl";
export function WorkflowApproval({
  item,
  mode,
  name,
  profile,
  isWorking,
  onDecideApproval,
}: Pick<ProfilePoliciesProps, "mode" | "onDecideApproval"> & {
  item: PortalApproval;
  name: string;
  profile: string;
  isWorking: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const eligible =
    mode === "local" &&
    ["capture_download", "upload_file", "select", "fill"].includes(item.actionType) &&
    !item.targetSummary.includes("[redacted]") &&
    !item.targetSummary.includes("@e");
  const disabled = isWorking || Date.parse(item.expiresAt) <= Date.now();
  return (
    <>
      <button className="btn-secondary btn-sm" disabled={disabled} onClick={() => setOpen(true)}>
        Review workflow
      </button>
      <PortalModal icon="shield" open={open} title="Approve this workflow?" onClose={() => setOpen(false)}>
        <div className="modal-body">
          <p>Review the action before granting access.</p>
          <strong>Approval · {name}</strong>
          <div className="line-row">
            {item.origin}
            <small>Exact site</small>
          </div>
          <div className="line-row">
            {profile}
            <small>Profile</small>
          </div>
          <div className="line-row">
            {item.actionType === "capture_download"
              ? "Export & download"
              : item.actionType.replaceAll("_", " ")}
            <small>{item.actionType === "capture_download" ? "Local staging" : "Requested action"}</small>
          </div>
          <p>{item.targetSummary}</p>
          <div className="line-row">
            Other actions <small>Not included</small>
          </div>
          <strong>Approval duration</strong>
          <SegmentedControl ariaLabel="Approval duration" role="radiogroup" display="text-only" size="sm" equalWidth value={remember ? "remember" : "once"} onChange={(v) => setRemember(v === "remember")} options={eligible ? [{ value: "once", label: "This run only", tone: "accent" }, { value: "remember", label: "Remember workflow", tone: "allow" }] : [{ value: "once", label: "This run only", tone: "accent" }]} />
          <p>{remember ? "Remember only this matching workflow." : "Allow it once. Ask again next time."}</p>
          <div className="line-row">
            <button
              className="btn-secondary"
              disabled={disabled}
              onClick={() => void onDecideApproval(item.id, "denied")}
            >
              Deny
            </button>
            <button
              className="btn-primary"
              disabled={disabled}
              onClick={() => void onDecideApproval(item.id, "approved", eligible && remember)}
            >
              {remember ? "Approve and remember" : "Approve once"}
            </button>
          </div>
        </div>
      </PortalModal>
    </>
  );
}
