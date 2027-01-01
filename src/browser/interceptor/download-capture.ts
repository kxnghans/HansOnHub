import type { CDPSession, Download, Page } from "playwright-core";
import { HansonError } from "../../contracts";
import {
  DEFAULT_MAX_STAGING_FILE_BYTES,
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  type CapturedDownload,
} from "../staging";
import { captureDownloadResponseFromCdp } from "./cdp-download-stream";
import {
  DOWNLOAD_GUID_RE,
  NATIVE_BEGIN_CORRELATION_WAIT_MS,
  NATIVE_FRAME_LOOKUP_TIMEOUT_MS,
  type CdpDownloadProgressEvent,
  type CdpDownloadWillBeginEvent,
  type CdpFrameTreeNode,
  type FrameSessionEntry,
  type PausedCdpFetchEvent,
  type PendingDownloadCapture,
  type TrackedNativeDownload,
} from "./constants-and-types";
import {
  cancelDownload,
  extractAuthoritativeDownloadGuid,
  findCanonicalFrameUrlInTree,
} from "./request-utils";

type FetchPattern = {
  urlPattern: string;
  resourceType?: "Document";
  requestStage: "Request" | "Response";
};

export interface DownloadCaptureHost {
  getPage(): Page;
  getCdpSession(): CDPSession | null;
  getPopupSessions(): Iterable<CDPSession>;
  getFrameSessions(): Map<string, FrameSessionEntry>;
  isStrictIsolation(): boolean;
  activeFetchPatterns(): FetchPattern[];
  registerDownload(guid: string): boolean;
  releaseDownload(guid: string): void;
}

/**
 * Coordinates single-use, timeout-bounded download capture for a single client tab and its popups.
 * Handles both:
 * 1. Native browser downloads correlated fail-closed via authoritative Chromium GUID telemetry.
 * 2. Direct CDP Fetch response streaming (`Fetch.takeResponseBodyAsStream` + 1 MiB `IO.read` chunks).
 */
export class DownloadCaptureController {
  private readonly host: DownloadCaptureHost;
  private downloadCaptureArmed = false;
  private downloadCaptureEpoch = 0;
  private readonly correlatingCaptureEpochs = new Set<number>();
  private activeDownloadCapture: PendingDownloadCapture | null = null;
  private readonly trackedNativeDownloads = new Map<string, TrackedNativeDownload>();
  private readonly nativeBeginWaiters = new Set<() => void>();

  constructor(host: DownloadCaptureHost) {
    this.host = host;
  }

  public get awaitingDownload(): boolean {
    return this.downloadCaptureArmed;
  }

  public get isCorrelatingDownload(): boolean {
    return this.correlatingCaptureEpochs.size > 0;
  }

  public onBlockedDocument(origin: string, reasonCode: string): void {
    // A blocked top-level navigation to a real origin never emits a browser download event.
    // Ignore transient blank/internal scheme frames (origin === null) from closing popups.
    if (this.downloadCaptureArmed && this.activeDownloadCapture) {
      this.disarm(
        new HansonError("ORIGIN_NOT_ALLOWED", "Download origin blocked", {
          origin,
          reasonCode,
        })
      );
    }
  }

  public clearAll(): void {
    this.disarm();
    for (const guid of this.trackedNativeDownloads.keys()) {
      this.forgetDownload(guid);
    }
  }

  /**
   * Arm a single-use, timeout-bounded download capture window for an authorized `capture_download`
   * action. Outside this window, downloads remain cancelled fail-closed.
   */
  public arm(
    timeoutMs: number,
    maxBytes?: number,
    resolveMaxBytesForUrl?: (responseUrl: string) => number | null
  ): {
    ready: Promise<void>;
    promise: Promise<CapturedDownload>;
    disarm: () => void;
  } {
    if (this.activeDownloadCapture) {
      throw new HansonError("FORBIDDEN", "Another download capture is pending on this tab");
    }
    const captureEpoch = ++this.downloadCaptureEpoch;
    this.purgeUnclaimedNativeDownloadsBefore(captureEpoch);
    const ready = this.setDownloadCaptureArmed(true);

    let resolveFn!: (download: CapturedDownload) => void;
    let rejectFn!: (err: Error) => void;
    const promise = new Promise<CapturedDownload>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const effectiveTimeoutMs = Math.max(250, timeoutMs);
    const deadlineAt = Date.now() + effectiveTimeoutMs;
    const captureObj: PendingDownloadCapture = {
      resolve: resolveFn,
      reject: rejectFn,
      timer: undefined as unknown as ReturnType<typeof setTimeout>,
      captureEpoch,
      deadlineAt,
      aborted: false,
      maxBytes: Math.min(
        MAX_CONFIGURABLE_STAGING_FILE_BYTES,
        Math.max(1, Math.floor(maxBytes ?? DEFAULT_MAX_STAGING_FILE_BYTES))
      ),
      ...(resolveMaxBytesForUrl ? { resolveMaxBytesForUrl } : {}),
    };

    captureObj.timer = setTimeout(() => {
      const timeoutErr = new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Timed out waiting for the click to start a browser download",
        { reasonCode: "DOWNLOAD_TIMEOUT" }
      );
      if (this.activeDownloadCapture === captureObj) {
        this.activeDownloadCapture = null;
        this.setDownloadCaptureArmed(false);
        this.purgeUnclaimedNativeDownloads(captureEpoch);
        captureObj.aborted = true;
        rejectFn(timeoutErr);
      } else if (captureObj.onAbort) {
        captureObj.onAbort(timeoutErr);
      }
    }, effectiveTimeoutMs);

    this.activeDownloadCapture = captureObj;

    return {
      ready,
      promise,
      disarm: () => {
        if (this.activeDownloadCapture === captureObj) {
          this.disarm();
        } else if (captureObj.onAbort) {
          captureObj.onAbort(
            new HansonError("FORBIDDEN", "Download capture cancelled", {
              reasonCode: "DOWNLOAD_CANCELLED",
            })
          );
        }
      },
    };
  }

  public disarm(
    error = new HansonError("FORBIDDEN", "Download capture cancelled", {
      reasonCode: "DOWNLOAD_CANCELLED",
    })
  ): void {
    this.setDownloadCaptureArmed(false);
    if (this.activeDownloadCapture) {
      const pending = this.activeDownloadCapture;
      this.activeDownloadCapture = null;
      this.purgeUnclaimedNativeDownloads(pending.captureEpoch);
      clearTimeout(pending.timer);
      pending.reject(error);
    }
  }

  public recordCdpDownloadWillBegin(
    session: CDPSession,
    sourcePage: Page,
    event: CdpDownloadWillBeginEvent
  ): void {
    const guid = typeof event.guid === "string" ? event.guid.trim().toLowerCase() : "";
    const frameId = typeof event.frameId === "string" ? event.frameId : "";
    if (!guid || !DOWNLOAD_GUID_RE.test(guid)) return;
    // Never overwrite an already-tracked/claimed download entry (e.g. when both Page.* and Browser.* fire).
    if (this.trackedNativeDownloads.has(guid)) return;

    // Only track downloads initiated within an active or correlating capture window.
    // Unarmed/stale downloads are never retained so they can never contaminate a future capture.
    const latestCorrelating =
      this.correlatingCaptureEpochs.size > 0
        ? Math.max(...this.correlatingCaptureEpochs)
        : null;
    const activeEpoch = this.activeDownloadCapture?.captureEpoch ?? latestCorrelating;
    if (activeEpoch === null) return;

    const now = Date.now();
    for (const [k, existing] of this.trackedNativeDownloads.entries()) {
      if (
        !existing.claimed &&
        existing.captureEpoch !== activeEpoch &&
        !this.correlatingCaptureEpochs.has(existing.captureEpoch)
      ) {
        this.forgetDownload(k);
      } else if (existing.state !== "inProgress" && now - existing.createdAt > 300_000) {
        this.forgetDownload(k);
      }
    }

    const frameUrlPromise = frameId
      ? session
          .send("Page.getFrameTree")
          .then((res) =>
            findCanonicalFrameUrlInTree(
              (res as { frameTree?: CdpFrameTreeNode })?.frameTree,
              frameId
            )
          )
          .catch(() => undefined)
      : Promise.resolve(undefined);

    const tracked: TrackedNativeDownload = {
      guid,
      frameId,
      url: typeof event.url === "string" ? event.url : "",
      suggestedFilename: typeof event.suggestedFilename === "string" ? event.suggestedFilename : "",
      sourcePage,
      captureEpoch: activeEpoch,
      frameUrlPromise,
      receivedBytes: 0,
      totalBytes: null,
      state: "inProgress",
      claimed: false,
      createdAt: now,
      listeners: new Set(),
    };
    if (!this.host.registerDownload(guid)) return;
    this.trackedNativeDownloads.set(guid, tracked);
    for (const wake of this.nativeBeginWaiters) {
      wake();
    }
  }

  public handleCdpDownloadProgress(event: CdpDownloadProgressEvent): void {
    const guid = typeof event.guid === "string" ? event.guid.trim().toLowerCase() : "";
    if (!guid) return;
    const tracked = this.trackedNativeDownloads.get(guid);
    if (!tracked) return;

    const receivedBytes =
      typeof event.receivedBytes === "number" && Number.isFinite(event.receivedBytes)
        ? Math.max(0, Math.floor(event.receivedBytes))
        : tracked.receivedBytes;
    const totalBytes =
      typeof event.totalBytes === "number" &&
      Number.isSafeInteger(event.totalBytes) &&
      event.totalBytes > 0
        ? event.totalBytes
        : tracked.totalBytes;
    tracked.receivedBytes = Math.max(tracked.receivedBytes, receivedBytes);
    tracked.totalBytes = totalBytes;
    if (
      event.state === "completed" ||
      event.state === "canceled" ||
      event.state === "inProgress"
    ) {
      tracked.state = event.state;
    }
    if (tracked.state === "canceled" && !tracked.claimed) {
      this.forgetDownload(guid);
      return;
    }

    // Immediately cancel over-limit native downloads at CDP event arrival, even before stageDownload opens.
    if (
      tracked.maxBytes !== undefined &&
      (tracked.receivedBytes > tracked.maxBytes ||
        (tracked.totalBytes !== null && tracked.totalBytes > tracked.maxBytes))
    ) {
      tracked.cancelFn?.();
    }

    for (const listener of tracked.listeners) {
      try {
        listener({ receivedBytes: tracked.receivedBytes, totalBytes: tracked.totalBytes });
      } catch {
        // Listener errors must never disrupt CDP event handling.
      }
    }
  }

  public recordBrowserDownloadWillBegin(event: CdpDownloadWillBeginEvent): void {
    const frameId = typeof event.frameId === "string" ? event.frameId : "";
    if (!frameId) return;
    const frameSessions = this.host.getFrameSessions();
    // Direct main-frame / popup-frame attribution (never spoof a popup download as opener `this.page`).
    const direct = frameSessions.get(frameId);
    if (direct) {
      this.recordCdpDownloadWillBegin(direct.session, direct.page, event);
      return;
    }
    // For subframes not in `frameSessions`, verify which owned session actually contains `frameId`
    // before recording (prevents attributing foreign operator downloads or wrong popups).
    if (!this.awaitingDownload && !this.isCorrelatingDownload) return;
    const candidates = Array.from(frameSessions.values());
    for (const candidate of candidates) {
      if (candidate.page.isClosed()) continue;
      void candidate.session
        .send("Page.getFrameTree")
        .then((res) => {
          const matchedUrl = findCanonicalFrameUrlInTree(
            (res as { frameTree?: CdpFrameTreeNode })?.frameTree,
            frameId
          );
          if (matchedUrl !== undefined) {
            this.recordCdpDownloadWillBegin(candidate.session, candidate.page, event);
          }
        })
        .catch(() => {});
    }
  }

  public recordBrowserDownloadProgress(event: CdpDownloadProgressEvent): void {
    this.handleCdpDownloadProgress(event);
  }

  public handleDownload(download: Download): void {
    if (this.downloadCaptureArmed && this.activeDownloadCapture) {
      const pending = this.activeDownloadCapture;
      this.activeDownloadCapture = null;
      this.correlatingCaptureEpochs.add(pending.captureEpoch);
      this.setDownloadCaptureArmed(false);
      const dlPage = typeof download.page === "function" ? download.page() : undefined;

      const abortWaiters = new Set<() => void>();
      let boundTracked: TrackedNativeDownload | null = null;
      let settled = false;

      const cleanupTracked = (entry: TrackedNativeDownload | null) => {
        if (entry) {
          entry.listeners.clear();
          this.forgetDownload(entry.guid);
        }
      };

      const abortInFlight = (err: Error) => {
        if (settled) return;
        settled = true;
        pending.aborted = true;
        clearTimeout(pending.timer);
        for (const wake of abortWaiters) {
          wake();
        }
        abortWaiters.clear();
        cleanupTracked(boundTracked);
        void download.cancel().catch(() => {});
        pending.reject(err);
      };
      // Keep disarm() and timeout effective throughout correlation AND frame-tree lookup.
      pending.onAbort = abortInFlight;

      void this.correlateNativeDownload(download, () => pending.aborted, abortWaiters)
        .then(async ({ tracked, ambiguous }) => {
          if (settled || pending.aborted) {
            cleanupTracked(tracked);
            return;
          }
          boundTracked = tracked;

          let sourceFrameUrl: string | undefined;
          let subscribeProgress: CapturedDownload["subscribeProgress"];
          let effectiveSourcePage = dlPage;
          if (tracked && !ambiguous) {
            // Bind limit & cancelFn IMMEDIATELY (before awaiting frameUrlPromise) so buffered or
            // arriving over-limit progress cancels Chromium right away even if frame lookup is slow.
            tracked.maxBytes = pending.maxBytes;
            tracked.cancelFn = () => {
              void download.cancel().catch(() => {});
            };
            if (
              tracked.receivedBytes > pending.maxBytes ||
              (tracked.totalBytes !== null && tracked.totalBytes > pending.maxBytes)
            ) {
              tracked.cancelFn();
            }
            effectiveSourcePage = tracked.sourcePage;

            // Bound frame-tree lookup strictly to remaining capture budget & abort signal.
            const remainingMs = Math.max(
              25,
              Math.min(NATIVE_FRAME_LOOKUP_TIMEOUT_MS, pending.deadlineAt - Date.now())
            );
            sourceFrameUrl = await new Promise<string | undefined>((resolve) => {
              let doneFlag = false;
              const finish = (val: string | undefined) => {
                if (doneFlag) return;
                doneFlag = true;
                clearTimeout(lookupTimer);
                abortWaiters.delete(onAbortLookup);
                resolve(val);
              };
              const onAbortLookup = () => finish(undefined);
              const lookupTimer = setTimeout(() => finish(undefined), remainingMs);
              abortWaiters.add(onAbortLookup);
              void tracked.frameUrlPromise.then(
                (val) => finish(val),
                () => finish(undefined)
              );
            });

            if (settled || pending.aborted) {
              cleanupTracked(tracked);
              return;
            }

            subscribeProgress = (listener) => {
              tracked.listeners.add(listener);
              // Replay early buffered progress synchronously so bytes received before subscription are never lost.
              if (tracked.receivedBytes > 0 || tracked.totalBytes !== null) {
                try {
                  listener({
                    receivedBytes: tracked.receivedBytes,
                    totalBytes: tracked.totalBytes,
                  });
                } catch {
                  // Ignore listener errors during initial replay.
                }
              }
              return () => {
                tracked.listeners.delete(listener);
              };
            };
          }

          if (settled || pending.aborted) {
            cleanupTracked(boundTracked);
            return;
          }
          settled = true;
          clearTimeout(pending.timer);

          const wrapped: CapturedDownload = {
            suggestedFilename: () => download.suggestedFilename(),
            createReadStream: () => download.createReadStream(),
            cancel: async () => {
              cleanupTracked(boundTracked);
              await download.cancel();
            },
            delete: async () => {
              cleanupTracked(boundTracked);
              await download.delete();
            },
            url: () => download.url(),
            isStreamingCdp: false,
            isNativeBrowserDownload: true,
            ...(effectiveSourcePage
              ? { sourcePage: effectiveSourcePage, sourcePageUrl: effectiveSourcePage.url() }
              : {}),
            ...(sourceFrameUrl ? { sourceFrameUrl } : {}),
            ...(subscribeProgress ? { subscribeProgress } : {}),
          };
          pending.resolve(wrapped);
        })
        .finally(() => {
          this.correlatingCaptureEpochs.delete(pending.captureEpoch);
          // Scope cleanup strictly to this capture's epoch so a delayed frame lookup never wipes a newer capture's GUID.
          this.purgeUnclaimedNativeDownloads(pending.captureEpoch);
        });
      return;
    }
    cancelDownload(download);
  }

  public async captureDownloadResponse(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    sourcePage: Page = this.host.getPage()
  ): Promise<boolean> {
    const pending = this.activeDownloadCapture;
    if (!pending) {
      return false;
    }
    return captureDownloadResponseFromCdp({
      session,
      event,
      sourcePage,
      pending,
      isArmed: () => this.downloadCaptureArmed,
      setArmed: (armed) => {
        this.downloadCaptureArmed = armed;
      },
      isActiveCapture: (capture) => this.activeDownloadCapture === capture,
      clearActiveCapture: (capture) => {
        if (this.activeDownloadCapture === capture) {
          this.activeDownloadCapture = null;
        }
      },
      getRootCdpSession: () => this.host.getCdpSession(),
      isStrictIsolation: () => this.host.isStrictIsolation(),
    });
  }

  private forgetDownload(guid: string): void {
    this.trackedNativeDownloads.delete(guid);
    this.host.releaseDownload(guid);
  }

  private purgeUnclaimedNativeDownloads(targetEpoch?: number): void {
    for (const [k, existing] of this.trackedNativeDownloads.entries()) {
      if (existing.claimed) continue;
      if (targetEpoch !== undefined && existing.captureEpoch !== targetEpoch) continue;
      this.forgetDownload(k);
    }
  }

  private purgeUnclaimedNativeDownloadsBefore(epoch: number): void {
    for (const [k, existing] of this.trackedNativeDownloads.entries()) {
      if (
        !existing.claimed &&
        existing.captureEpoch < epoch &&
        !this.correlatingCaptureEpochs.has(existing.captureEpoch)
      ) {
        this.forgetDownload(k);
      }
    }
  }

  private lookupTrackedByGuid(
    guid: string,
    dlUrl: string,
    dlName: string
  ): TrackedNativeDownload | null {
    const entry = this.trackedNativeDownloads.get(guid);
    if (!entry || entry.claimed || entry.state === "canceled") {
      return null;
    }
    const urlMatches =
      entry.url === dlUrl ||
      (entry.url.startsWith("data:") &&
        dlUrl.startsWith("data:") &&
        (dlUrl.startsWith(entry.url) || entry.url.startsWith(dlUrl)));
    if (!urlMatches || entry.suggestedFilename !== dlName) {
      return null;
    }
    return entry;
  }

  private async correlateNativeDownload(
    download: Download,
    isAborted: () => boolean,
    signalAbortWaiters: Set<() => void>
  ): Promise<{ tracked: TrackedNativeDownload | null; ambiguous: boolean }> {
    const guid = extractAuthoritativeDownloadGuid(download);
    if (!guid) {
      // Fail closed unconditionally when authoritative download GUID cannot be established.
      return { tracked: null, ambiguous: true };
    }
    const dlUrl = typeof download.url === "function" ? download.url() : "";
    const dlName =
      typeof download.suggestedFilename === "function" ? download.suggestedFilename() : "";

    let matched = this.lookupTrackedByGuid(guid, dlUrl, dlName);
    if (!matched) {
      // CDP `Page.downloadWillBegin` on our session can trail Playwright's `download` event by a few ms.
      await new Promise<void>((resolve) => {
        if (isAborted() || this.lookupTrackedByGuid(guid, dlUrl, dlName)) {
          resolve();
          return;
        }
        const done = () => {
          clearTimeout(timer);
          this.nativeBeginWaiters.delete(onWake);
          signalAbortWaiters.delete(done);
          resolve();
        };
        const onWake = () => {
          if (isAborted() || this.lookupTrackedByGuid(guid, dlUrl, dlName)) {
            done();
          }
        };
        const timer = setTimeout(done, NATIVE_BEGIN_CORRELATION_WAIT_MS);
        this.nativeBeginWaiters.add(onWake);
        signalAbortWaiters.add(done);
      });
      if (isAborted()) return { tracked: null, ambiguous: false };
      matched = this.lookupTrackedByGuid(guid, dlUrl, dlName);
    }

    if (matched) {
      matched.claimed = true;
    }
    return { tracked: matched, ambiguous: false };
  }

  /**
   * Flip the armed flag and bypass Chromium's HTTP cache only while a capture window is open, so
   * back-to-back clicks on the same URL always reach CDP `Fetch.requestPaused` instead of being
   * served from cache. Cache behavior is restored as soon as the window closes.
   */
  private async setDownloadCaptureArmed(armed: boolean): Promise<void> {
    if (this.downloadCaptureArmed === armed) {
      return;
    }
    this.downloadCaptureArmed = armed;
    const cdpSession = this.host.getCdpSession();
    const sessions = [cdpSession, ...this.host.getPopupSessions()].filter(
      (s): s is CDPSession => s !== null
    );
    const patterns = this.host.activeFetchPatterns();
    await Promise.all(
      sessions.map(async (session) => {
        await session.send("Network.setCacheDisabled", { cacheDisabled: armed }).catch(() => {});
        if (!this.host.isStrictIsolation()) {
          await session.send("Fetch.enable", { patterns }).catch(() => {});
        }
      })
    );
  }

}
