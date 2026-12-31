import { z } from "zod";
import { pendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import { resolveControls } from "../contracts/controls";
import { HansonError, parseCanonicalOrigin, type IStateStore } from "../contracts/index.ts";

/**
 * Serializes per-profile lifecycle mutations (create, launch, stop, delete, takeover, resume)
 * against one another and against global Guest Reset across both local HTTP and relay dispatch.
 */
export class ProfileLifecycleGate {
  private globalBarrier: Promise<void> = Promise.resolve();
  private readonly profileTails = new Map<string, Promise<void>>();

  public async runForProfile<T>(profileId: string, task: () => Promise<T>): Promise<T> {
    const prevGlobal = this.globalBarrier;
    const prevProfile = this.profileTails.get(profileId) ?? Promise.resolve();

    let release!: () => void;
    const myTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.profileTails.set(profileId, myTail);

    try {
      await Promise.all([prevGlobal, prevProfile]);
      return await task();
    } finally {
      if (this.profileTails.get(profileId) === myTail) {
        this.profileTails.delete(profileId);
      }
      release();
    }
  }

  public async runGlobal<T>(task: () => Promise<T>): Promise<T> {
    const prevGlobal = this.globalBarrier;
    const activeProfiles = Array.from(this.profileTails.values());

    let release!: () => void;
    const myGlobal = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.globalBarrier = myGlobal;

    try {
      await prevGlobal;
      await Promise.all(activeProfiles);
      return await task();
    } finally {
      release();
    }
  }
}

export const TAKEOVER_EXPIRED_OUTCOME = "rejected_before_dispatch" as const;

export interface TakeoverFreshnessCheck {
  deadlineMs?: number;
  isSocketCurrent?: () => boolean;
  nowMs?: number;
}

/**
 * Evaluate whether a queued or inbound Takeover command is still fresh for dispatch.
 * Returns `null` when eligible to execute, or a structured `TAKEOVER_EXPIRED` reason
 * distinguishing rejected-before-dispatch work from unconfirmed mutations.
 */
export function checkTakeoverDispatchFreshness(
  check: TakeoverFreshnessCheck,
): { code: "TAKEOVER_EXPIRED"; outcome: typeof TAKEOVER_EXPIRED_OUTCOME; message: string } | null {
  const nowMs = check.nowMs ?? Date.now();
  if (typeof check.deadlineMs === "number" && Number.isFinite(check.deadlineMs) && nowMs >= check.deadlineMs) {
    return {
      code: "TAKEOVER_EXPIRED",
      outcome: TAKEOVER_EXPIRED_OUTCOME,
      message: "Takeover request deadline elapsed before dispatch",
    };
  }
  if (check.isSocketCurrent && !check.isSocketCurrent()) {
    return {
      code: "TAKEOVER_EXPIRED",
      outcome: TAKEOVER_EXPIRED_OUTCOME,
      message: "Takeover request originated from a superseded relay connection",
    };
  }
  return null;
}

export function relayTakeoverFailure(err: unknown) {
  const details =
    err && typeof err === "object" && "details" in err
      ? (err as { details?: Record<string, unknown> }).details
      : undefined;
  const reasonCode = typeof details?.reasonCode === "string" ? details.reasonCode : undefined;
  const isConflictReason =
    reasonCode === "WATCH_MODE_READ_ONLY" ||
    reasonCode === "TAKEOVER_ACTIVE" ||
    reasonCode === "PENDING_RECOVERY_REQUIRES_CONFIRM";
  const code =
    isConflictReason || reasonCode === "NODES_PAUSED" || reasonCode === "PROFILE_PROTECTED"
      ? reasonCode
      : err && typeof err === "object" && "code" in err && typeof err.code === "string"
        ? err.code
        : "TAKEOVER_ERROR";
  const message = err instanceof Error ? err.message : "Remote takeover operation failed";
  const status = isConflictReason
    ? 409
    : reasonCode === "NODES_PAUSED"
      ? 503
      : reasonCode === "PROFILE_PROTECTED" || code === "FORBIDDEN"
        ? 403
        : code === "SESSION_EXPIRED"
          ? 410
          : code === "BROWSER_UNAVAILABLE"
            ? 503
            : 400;
  const safe = pendingRecoveryDetails(code, details);
  return { status, ok: false, error: { code, message, ...(safe ? { details: safe } : {}) } };
}

export const takeoverOptionsSchema = z.object({
  confirm: z.boolean().optional(),
  handoffId: z.string().uuid().optional(),
  pending: z.string().uuid().nullable().optional(),
  ackPending: z.string().uuid().optional(),
  targetId: z.string().uuid().optional(),
  origin: z.string().optional(),
  remote: z.boolean().optional(),
  force: z.boolean().optional(),
  lockId: z.string().min(1).max(128).optional(),
  sessionId: z.string().min(1).max(128).optional(),
  mode: z.enum(["watch", "control"]).optional(),
  bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]).optional(),
  viewport: z
    .object({
      width: z.number().int().min(320).max(1920),
      height: z.number().int().min(400).max(1600),
      deviceScaleFactor: z.number().finite().min(1).max(3).optional(),
      isMobile: z.boolean().optional(),
    })
    .optional(),
});

/**
 * Canonicalize and authorize an operator takeover/autofill/resume origin identically
 * for both loopback Admin API requests and remote Relay takeover frames.
 */
export function validateTakeoverOrigin(
  store: IStateStore,
  profileId: string,
  rawOrigin: string | undefined,
  actionName: "takeover" | "autofill" | "resume",
): string | undefined {
  const recoveryState = store.recovery?.state(profileId);
  // Cloud snapshots omit the local journal. Always show the interrupted site before confirmation.
  if (actionName === "takeover" && recoveryState?.pending && recoveryState.origin) {
    rawOrigin = recoveryState.origin;
  }
  if (!rawOrigin) {
    if (actionName === "autofill") {
      throw new HansonError("FORBIDDEN", "Select an approved HTTPS site.");
    }
    return undefined;
  }
  const origin = parseCanonicalOrigin(rawOrigin);
  const matchesPendingOrigin = Boolean(recoveryState?.pending && recoveryState.origin === origin);
  const profileRec = store.getProfile(profileId);
  if (!profileRec) throw new HansonError("PROFILE_NOT_FOUND", "Profile not found.");
  const controls = store.controls?.read().controls;
  const resolved = controls && resolveControls(controls, { profileId, origin });
  const optOutAllowed = !profileRec.isProtected && (resolved
    ? resolved.read && !resolved.strictMode
    : profileRec.browseMode === "open_browsing");
  const hasMatchingPolicy = optOutAllowed || store.listPolicies({ profileId, activeOnly: true }).some((p) => {
    const active = store.getActivePolicy(p.clientId, profileId, origin);
    return active?.readAllowed && active.actionRules?.read !== "block";
  });

  if (actionName === "autofill") {
    if (!origin.startsWith("https://") || !hasMatchingPolicy) {
      throw new HansonError("FORBIDDEN", "Select an approved HTTPS site.");
    }
  } else if (!matchesPendingOrigin && (!origin.startsWith("https://") || !hasMatchingPolicy)) {
    throw new HansonError("FORBIDDEN", "Select an approved HTTPS site.");
  }
  return origin;
}
