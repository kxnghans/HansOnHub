import { randomUUID } from "node:crypto";
import { HansonError, type DownloadReceipt } from "../contracts";
import type { DownloadProgressSnapshot } from "./staging";

interface CaptureOwner {
  homeDir: string;
  clientId: string;
  profileId: string;
  origin: string;
}

export type TransferPhase = "capture" | "native_download" | "delivery";

export type CaptureStatus =
  | {
      status: "pending";
      phase: TransferPhase;
      bytesTransferred: number;
      totalBytes: number | null;
      elapsedMs: number;
    }
  | { status: "completed"; downloadReceipt: DownloadReceipt }
  | {
      status: "failed";
      reasonCode: string;
      origin?: string;
      retry?: false;
      approvalId?: string;
      bytes?: number;
      maxBytes?: number;
      requestedMaxBytes?: number;
    };

export interface DownloadJobOptions {
  /** Maximum idle gap with zero new bytes during capture phase before aborting a stalled transfer. Defaults to 60s. */
  stallTimeoutMs?: number;
  /** Maximum total wall-clock duration across capture + delivery. Defaults to 20m. */
  maxDurationMs?: number;
}

export interface DownloadJobContext {
  signal: AbortSignal;
  reportProgress: (progress: DownloadProgressSnapshot) => void;
  setPhase: (phase: TransferPhase) => void;
}

export const DEFAULT_DOWNLOAD_STALL_TIMEOUT_MS = 60_000;
export const DEFAULT_DOWNLOAD_MAX_DURATION_MS = 20 * 60_000;

export function resolveAdaptiveMaxDurationMs(expectedOrMaxBytes?: number | null): number {
  if (expectedOrMaxBytes === null) {
    // Unlimited operator cap: allow long multi-100-GiB streams (up to 6h) while the 60s stall timer catches dead streams.
    return 6 * 60 * 60_000;
  }
  if (!expectedOrMaxBytes || !Number.isFinite(expectedOrMaxBytes) || expectedOrMaxBytes <= 0) {
    return DEFAULT_DOWNLOAD_MAX_DURATION_MS;
  }
  // Allow at least 20 minutes and scale conservatively up to 6 hours for multi-100-GiB files.
  const scaledMs = Math.ceil(expectedOrMaxBytes / (1024 * 1024)) * 1_500;
  return Math.max(120_000, Math.min(6 * 60 * 60_000, Math.max(DEFAULT_DOWNLOAD_MAX_DURATION_MS, scaledMs)));
}

export interface AdaptiveWatchdog {
  signal: AbortSignal;
  abortReason: () => "stalled" | "timeout" | "cancelled" | null;
  phase: () => TransferPhase;
  setPhase: (nextPhase: TransferPhase) => void;
  touch: () => void;
  cancel: () => void;
  dispose: () => void;
}

/**
 * Create a phase-aware stall + hard-ceiling AbortController for streaming downloads & deliveries.
 * - `"capture"` phase: enforces `stallTimeoutMs` inactivity timer, reset on every `touch()`.
 * - `"native_download"` / `"delivery"` phases: disables the chunk-inactivity timer while retaining
 *   immediate revocation (`cancel()`) and the bounded overall `maxDurationMs` ceiling so slow
 *   native downloads or 1 GiB Drive/iCloud/S3 deliveries are never falsely killed as stalled.
 */
export function createAdaptiveDownloadWatchdog(options?: {
  stallTimeoutMs?: number;
  maxDurationMs?: number;
  parentSignal?: AbortSignal;
  onAbort?: (reason: "stalled" | "timeout" | "cancelled", phase: TransferPhase) => void;
}): AdaptiveWatchdog {
  const stallTimeoutMs = Math.max(100, Math.floor(options?.stallTimeoutMs ?? DEFAULT_DOWNLOAD_STALL_TIMEOUT_MS));
  const maxDurationMs = Math.max(stallTimeoutMs, Math.floor(options?.maxDurationMs ?? DEFAULT_DOWNLOAD_MAX_DURATION_MS));
  const controller = new AbortController();
  let reason: "stalled" | "timeout" | "cancelled" | null = null;
  let currentPhase: TransferPhase = "capture";
  let disposed = false;

  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const clearStallTimer = () => {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const trigger = (nextReason: "stalled" | "timeout" | "cancelled") => {
    if (disposed || controller.signal.aborted) return;
    reason = nextReason;
    clearStallTimer();
    controller.abort();
    options?.onAbort?.(nextReason, currentPhase);
  };

  const armStallTimer = () => {
    clearStallTimer();
    if (disposed || controller.signal.aborted || currentPhase !== "capture") return;
    stallTimer = setTimeout(() => trigger("stalled"), stallTimeoutMs);
    stallTimer.unref?.();
  };

  const hardTimer = setTimeout(() => trigger("timeout"), maxDurationMs);
  hardTimer.unref?.();
  armStallTimer();

  const onParentAbort = () => trigger("cancelled");
  if (options?.parentSignal) {
    if (options.parentSignal.aborted) {
      trigger("cancelled");
    } else {
      options.parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    abortReason: () => reason,
    phase: () => currentPhase,
    setPhase: (nextPhase: TransferPhase) => {
      currentPhase = nextPhase;
      if (nextPhase === "capture") {
        armStallTimer();
      } else {
        clearStallTimer();
      }
    },
    touch: () => {
      armStallTimer();
    },
    cancel: () => {
      trigger("cancelled");
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearStallTimer();
      clearTimeout(hardTimer);
      options?.parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}

interface TrackedJob {
  owner: CaptureOwner;
  watchdog: AdaptiveWatchdog;
  startedAt: number;
  phase: TransferPhase;
  bytesTransferred: number;
  totalBytes: number | null;
  result: CaptureStatus;
  evictionScheduled: boolean;
}

const jobs = new Map<string, TrackedJob>();
const activeTransfers = new Set<{ owner: CaptureOwner; controller: AbortController }>();

/** Register an in-flight synchronous capture so pause, takeover, or policy revocation aborts it immediately. */
export function registerActiveDownload(owner: CaptureOwner, controller: AbortController): () => void {
  const entry = { owner, controller };
  activeTransfers.add(entry);
  return () => {
    activeTransfers.delete(entry);
  };
}

/** Bound concurrent transfers and retained receipts independently of MCP session lifetime. */
export function startDownloadJob(
  owner: CaptureOwner,
  transfer: (
    signal: AbortSignal,
    reportProgress?: (progress: DownloadProgressSnapshot) => void,
    setPhase?: (phase: TransferPhase) => void,
    setOrigin?: (actualOrigin: string) => void,
  ) => Promise<DownloadReceipt>,
  options?: DownloadJobOptions,
): string {
  const active = [...jobs.values()].filter((job) => job.result.status === "pending");
  if (
    active.length >= 8 ||
    jobs.size >= 128 ||
    active.some(
      (job) =>
        job.owner.homeDir === owner.homeDir &&
        job.owner.clientId === owner.clientId &&
        job.owner.profileId === owner.profileId,
    )
  ) {
    throw new HansonError("FORBIDDEN", "Download capture capacity reached", {
      reasonCode: "DOWNLOAD_BUSY",
    });
  }

  const id = randomUUID();
  const startedAt = Date.now();

  const scheduleEviction = (target: TrackedJob) => {
    if (target.evictionScheduled) return;
    target.evictionScheduled = true;
    setTimeout(() => jobs.delete(id), 300_000).unref?.();
  };

  const jobRef: { current: TrackedJob | null } = { current: null };
  const watchdog = createAdaptiveDownloadWatchdog({
    stallTimeoutMs: options?.stallTimeoutMs,
    maxDurationMs: options?.maxDurationMs,
    onAbort: (abortKind, phaseAtAbort) => {
      const target = jobRef.current;
      if (!target || target.result.status !== "pending") return;
      if (phaseAtAbort === "delivery") {
        // An interrupted delivery has an unknown remote/local outcome: NEVER recommend blind retry.
        target.result = {
          status: "failed",
          reasonCode: "DELIVERY_UNCONFIRMED",
          retry: false,
        };
      } else {
        target.result = {
          status: "failed",
          reasonCode:
            abortKind === "stalled"
              ? "DOWNLOAD_STALLED"
              : abortKind === "timeout"
                ? "DOWNLOAD_TIMEOUT"
                : "FEATURE_DISABLED",
        };
      }
      watchdog.dispose();
      scheduleEviction(target);
    },
  });

  const job: TrackedJob = {
    owner,
    watchdog,
    startedAt,
    phase: "capture",
    bytesTransferred: 0,
    totalBytes: null,
    result: { status: "pending", phase: "capture", bytesTransferred: 0, totalBytes: null, elapsedMs: 0 },
    evictionScheduled: false,
  };
  jobRef.current = job;
  jobs.set(id, job);

  const reportProgress = (progress: DownloadProgressSnapshot) => {
    if (job.result.status !== "pending") return;
    if (progress.bytesTransferred > job.bytesTransferred) {
      job.bytesTransferred = progress.bytesTransferred;
      watchdog.touch();
    }
    if (progress.totalBytes !== null) {
      job.totalBytes = progress.totalBytes;
    }
    job.result = {
      status: "pending",
      phase: job.phase,
      bytesTransferred: job.bytesTransferred,
      totalBytes: job.totalBytes,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    };
  };

  const setPhase = (nextPhase: TransferPhase) => {
    if (job.result.status !== "pending") return;
    job.phase = nextPhase;
    watchdog.setPhase(nextPhase);
    job.result = {
      status: "pending",
      phase: job.phase,
      bytesTransferred: job.bytesTransferred,
      totalBytes: job.totalBytes,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    };
  };

  const setOrigin = (actualOrigin: string) => {
    if (actualOrigin) {
      job.owner = { ...job.owner, origin: actualOrigin };
    }
  };

  void transfer(watchdog.signal, reportProgress, setPhase, setOrigin)
    .then((downloadReceipt) => {
      if (watchdog.signal.aborted || job.result.status !== "pending") return;
      job.result = { status: "completed", downloadReceipt };
    })
    .catch((err: unknown) => {
      // Never expose browser paths, document URLs, or raw transport errors.
      if (job.result.status !== "pending") return;
      const detail = err instanceof HansonError ? err.details : undefined;
      const explicitReason = typeof detail?.reasonCode === "string" ? detail.reasonCode : null;
      if (explicitReason === "DELIVERY_UNCONFIRMED" || (err instanceof HansonError && err.code === "UNKNOWN_OUTCOME")) {
        job.result = {
          status: "failed",
          reasonCode: "DELIVERY_UNCONFIRMED",
          retry: false,
          ...(typeof detail?.origin === "string" ? { origin: detail.origin } : {}),
        };
        return;
      }
      const abortKind = watchdog.abortReason();
      const reasonCode =
        explicitReason ??
        (abortKind === "stalled"
          ? "DOWNLOAD_STALLED"
          : abortKind === "timeout"
            ? "DOWNLOAD_TIMEOUT"
            : "DOWNLOAD_FAILED");
      job.result = {
        status: "failed",
        reasonCode,
        ...(typeof detail?.origin === "string" ? { origin: detail.origin } : {}),
        ...(typeof detail?.approvalId === "string" ? { approvalId: detail.approvalId } : {}),
        ...(typeof detail?.bytes === "number" ? { bytes: detail.bytes } : {}),
        ...(typeof detail?.maxBytes === "number" ? { maxBytes: detail.maxBytes } : {}),
        ...(typeof detail?.requestedMaxBytes === "number"
          ? { requestedMaxBytes: detail.requestedMaxBytes }
          : {}),
      };
    })
    .finally(() => {
      watchdog.dispose();
      scheduleEviction(job);
    });

  return id;
}

export function downloadStatus(
  id: string,
  scope: Omit<CaptureOwner, "origin">,
  canRead: (origin: string) => boolean,
): CaptureStatus {
  const job = jobs.get(id);
  if (
    !job ||
    job.owner.clientId !== scope.clientId ||
    job.owner.profileId !== scope.profileId ||
    job.owner.homeDir !== scope.homeDir ||
    !canRead(job.owner.origin)
  ) {
    throw new HansonError("FORBIDDEN", "Download unavailable");
  }
  if (job.result.status === "pending") {
    return {
      status: "pending",
      phase: job.phase,
      bytesTransferred: job.bytesTransferred,
      totalBytes: job.totalBytes,
      elapsedMs: Math.max(0, Date.now() - job.startedAt),
    };
  }
  return job.result;
}

export function cancelDownloadJob(id: string): void {
  const job = jobs.get(id);
  if (job && job.result.status === "pending") {
    job.watchdog.cancel();
  }
}

export function cancelDownloads(revoked: (owner: CaptureOwner) => boolean) {
  for (const job of jobs.values()) {
    if (job.result.status === "pending" && revoked(job.owner)) {
      // Delegate terminal transition and eviction atomically to watchdog.onAbort so an interrupted
      // delivery preserves DELIVERY_UNCONFIRMED + retry: false while capture aborts as FEATURE_DISABLED.
      job.watchdog.cancel();
    }
  }
  for (const active of activeTransfers) {
    if (revoked(active.owner)) {
      active.controller.abort();
    }
  }
}
