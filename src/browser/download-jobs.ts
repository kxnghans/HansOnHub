import { randomUUID } from "node:crypto";
import { HansonError, type DownloadReceipt } from "../contracts";

interface CaptureOwner {
  homeDir: string;
  clientId: string;
  profileId: string;
  origin: string;
}

type CaptureStatus =
  | { status: "pending" }
  | { status: "completed"; downloadReceipt: DownloadReceipt }
  | { status: "failed"; reasonCode: string; origin?: string };

const jobs = new Map<string, { owner: CaptureOwner; controller: AbortController; result: CaptureStatus }>();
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
  transfer: (signal: AbortSignal) => Promise<DownloadReceipt>
): string {
  const active = [...jobs.values()].filter((job) => job.result.status === "pending");
  if (active.length >= 8 || jobs.size >= 128 ||
      active.some((job) => job.owner.homeDir === owner.homeDir && job.owner.clientId === owner.clientId &&
        job.owner.profileId === owner.profileId)) {
    throw new HansonError("FORBIDDEN", "Download capture capacity reached", { reasonCode: "DOWNLOAD_BUSY" });
  }
  const id = randomUUID();
  const controller = new AbortController();
  const job: { owner: CaptureOwner; controller:AbortController; result: CaptureStatus } = { owner, controller, result: { status: "pending" } };
  jobs.set(id, job);
  const timeout = setTimeout(() => controller.abort(), 120_000);
  timeout.unref();
  void transfer(controller.signal).then((downloadReceipt) => {
    if (controller.signal.aborted) return;
    job.result = { status: "completed", downloadReceipt };
  }).catch((err: unknown) => {
    // Never expose browser paths, document URLs, or raw transport errors.
    if (job.result.status !== "pending") return;
    const detail = err instanceof HansonError ? err.details : undefined;
    job.result = {
      status: "failed",
      reasonCode: controller.signal.aborted ? "DOWNLOAD_TIMEOUT" :
        typeof detail?.reasonCode === "string" ? detail.reasonCode : "DOWNLOAD_FAILED",
      ...(typeof detail?.origin === "string" ? { origin: detail.origin } : {}),
    };
  }).finally(() => {
    clearTimeout(timeout);
    setTimeout(() => jobs.delete(id), 300_000).unref();
  });
  return id;
}

export function downloadStatus(
  id: string, scope: Omit<CaptureOwner, "origin">, canRead: (origin: string) => boolean
): CaptureStatus {
  const job = jobs.get(id);
  if (!job || job.owner.clientId !== scope.clientId || job.owner.profileId !== scope.profileId ||
      job.owner.homeDir !== scope.homeDir || !canRead(job.owner.origin)) {
    throw new HansonError("FORBIDDEN", "Download unavailable");
  }
  return job.result;
}

export function cancelDownloads(revoked: (owner: CaptureOwner) => boolean) {
  for (const job of jobs.values()) {
    if (job.result.status === "pending" && revoked(job.owner)) {
      job.controller.abort();
      job.result = { status: "failed", reasonCode: "FEATURE_DISABLED" };
    }
  }
  for (const active of activeTransfers) {
    if (revoked(active.owner)) {
      active.controller.abort();
    }
  }
}
