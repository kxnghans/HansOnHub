import type { PortalNode } from "../types";
import type { PortalOutdatedNode } from "./update-plan";
import { installKey } from "./update-plan";
import { compareDaemonSemver } from "./version";

export type UpdatePhase = "queued" | "downloading" | "waiting" | "restarting" | "updated" | "failed" | "rolled_back";

/** One owner-confirmed dispatch for one installation. `updateId` is the idempotency key the node echoes back. */
export interface TrackedUpdate {
  key: string;
  updateId: string;
  item: PortalOutdatedNode;
  acceptedAt: number;
  /** Set when the node refused or the request never reached it (stale eligibility, unreachable...). */
  rejected?: string;
  sawRestart?: boolean;
}

export interface UpdateProgress {
  phase: UpdatePhase;
  label: string;
  reason?: string;
  terminal: boolean;
  failed: boolean;
}

export const PHASE_LABEL: Record<UpdatePhase, string> = {
  queued: "Queued", downloading: "Downloading", waiting: "Waiting for idle", restarting: "Restarting",
  updated: "Updated", failed: "Failed", rolled_back: "Rolled back",
};
const STALL_MS = 15 * 60_000;
const START_GRACE_MS = 45_000;

type NodeLike = Pick<PortalNode, "status" | "daemonVersion" | "serviceUpdate"> | undefined;

const phase = (value: UpdatePhase, reason?: string): UpdateProgress => ({
  phase: value, label: PHASE_LABEL[value], reason, terminal: value === "updated" || value === "failed" || value === "rolled_back",
  failed: value === "failed" || value === "rolled_back",
});

/**
 * Where one dispatched update stands, read only from what the node reports: the installed version,
 * relay reconnection and (on current nodes) a receipt carrying this update's id. An HTTP 200 or a
 * settled promise never completes a row.
 */
export function progressOf(update: TrackedUpdate, node: NodeLike, now = Date.now()): UpdateProgress {
  if (update.rejected) return phase("failed", update.rejected);
  const su = node?.serviceUpdate;
  const online = node?.status === "online";
  const version = node?.daemonVersion?.trim().replace(/^v/i, "");
  const target = update.item.targetVersion;
  const atTarget = Boolean(version) && compareDaemonSemver(version!, target) >= 0;
  const receipts = update.item.channelVerified || su?.channel !== undefined;
  const receipt = su?.receipt?.updateId === update.updateId && su.receipt.version === target;
  if (online && atTarget && (!receipts || receipt)) return phase("updated");
  if (now - update.acceptedAt > STALL_MS) return phase("failed", "Timed out waiting for the device to reconnect.");
  if (!online || atTarget) return phase("restarting");
  if (su && (su.updateId === update.updateId || (su.updateId === undefined && su.updateVersion === target))) {
    if (su.updateState === "failed") {
      return phase(update.sawRestart ? "rolled_back" : "failed", su.blocker ?? (update.sawRestart ? "The new version didn't start, so the previous one was restored." : "The update failed."));
    }
    if (su.updateState === "pending") return phase("queued");
    if (su.updateState === "downloading" || su.updateState === "waiting" || su.updateState === "restarting") return phase(su.updateState);
  }
  if (su?.blocker && su.updateState === "failed") return phase("failed", su.blocker);
  return now - update.acceptedAt > START_GRACE_MS ? phase("failed", "The device didn't start the update.") : phase("queued");
}

export const trackKey = installKey;

/** Fleet completion comes from per-install progress only. */
export function fleetSummary(progress: readonly UpdateProgress[]) {
  const failed = progress.filter((item) => item.failed).length;
  const done = progress.filter((item) => item.phase === "updated").length;
  return { failed, done, active: progress.length - failed - done };
}
