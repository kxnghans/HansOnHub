import { Readable } from "node:stream";
import type { CDPSession, Page } from "playwright-core";
import { HansonError } from "../../contracts";
import {
  STANDARD_AGENT_FETCH_PATTERNS,
  type PausedCdpFetchEvent,
  type PendingDownloadCapture,
} from "./constants-and-types";
import { extractHttpOrigin, findHeader, parseDownloadFilename } from "./request-utils";

export function createDownloadTooLargeError(
  bytes: number,
  maxBytes: number,
  responseUrl?: string
): HansonError {
  const responseOrigin = responseUrl ? extractHttpOrigin(responseUrl) : undefined;
  return new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
    reasonCode: "DOWNLOAD_TOO_LARGE",
    bytes,
    maxBytes,
    ...(responseOrigin ? { origin: responseOrigin } : {}),
  });
}

export interface StreamDownloadResponseParams {
  session: CDPSession;
  event: PausedCdpFetchEvent;
  sourcePage: Page;
  pending: PendingDownloadCapture;
  isArmed: () => boolean;
  setArmed: (armed: boolean) => void;
  isActiveCapture: (capture: PendingDownloadCapture) => boolean;
  clearActiveCapture: (capture: PendingDownloadCapture) => void;
  getRootCdpSession: () => CDPSession | null;
  isStrictIsolation: () => boolean;
}

/**
 * Capture an HTTP attachment response directly over CDP (`Fetch.takeResponseBodyAsStream` +
 * 1 MiB `IO.read` chunks) so Chromium's native download manager never suppresses repeat captures
 * and RAM stays flat even on multi-hundred-MiB transfers.
 */
export async function captureDownloadResponseFromCdp(
  params: StreamDownloadResponseParams
): Promise<boolean> {
  const {
    session,
    event,
    sourcePage,
    pending,
    isArmed,
    setArmed,
    isActiveCapture,
    clearActiveCapture,
    getRootCdpSession,
    isStrictIsolation,
  } = params;

  const status = event.responseStatusCode ?? 0;
  if (!isArmed() || status < 200 || status >= 300) {
    return false;
  }

  // Reject over-limit attachments immediately at header time so zero bytes enter Chromium's
  // download manager and repeated captures never stall waiting on a native download event.
  const declared = Number(findHeader(event.responseHeaders, "content-length"));
  // The response belongs to staging. Abort only the intercepted navigation so
  // Chromium preserves the original document and its existing element references.
  const retireNavigation = async () => {
    await session
      .send("Fetch.failRequest", {
        requestId: event.requestId,
        errorReason: "Aborted",
      })
      .catch(() => {});
    // An asynchronous transfer may finish after the next capture has armed.
    if (!isArmed()) {
      await getRootCdpSession()
        ?.send("Network.setCacheDisabled", { cacheDisabled: false })
        .catch(() => {});
      if (!isStrictIsolation()) {
        await session
          .send("Fetch.enable", { patterns: STANDARD_AGENT_FETCH_PATTERNS })
          .catch(() => {});
      }
    }
  };

  const effectiveHeaderCap = pending.resolveMaxBytesForUrl
    ? pending.resolveMaxBytesForUrl(event.request.url)
    : pending.maxBytes;
  if (
    effectiveHeaderCap !== null &&
    Number.isSafeInteger(declared) &&
    declared > effectiveHeaderCap
  ) {
    setArmed(false);
    clearTimeout(pending.timer);
    clearActiveCapture(pending);
    await retireNavigation();
    pending.reject(createDownloadTooLargeError(declared, effectiveHeaderCap, event.request.url));
    return true;
  }

  // Keep HTTP attachments out of Chromium's download manager. Its native handling
  // can suppress a second capture of the same link, even with the cache disabled.
  setArmed(false);
  const requestId = event.requestId;
  // Keep CDP backpressure all the way to the staging file, including unknown/compressed lengths.
  let stream: string | undefined;
  // Cancellation and staging cleanup must both wait for the same navigation to retire.
  let releasing: Promise<void> | undefined;
  const release = () =>
    (releasing ??= (async () => {
      if (stream) await session.send("IO.close", { handle: stream }).catch(() => {});
      await retireNavigation();
    })());

  try {
    const result = await session.send("Fetch.takeResponseBodyAsStream", { requestId });
    stream = result.stream;
    if (!isActiveCapture(pending)) {
      await release();
      return true;
    }
    async function* chunks(handle: string) {
      while (true) {
        // 1 MiB streaming chunks keep CDP round-trips 4x lower on 637 MB–1 GiB captures while holding RAM flat.
        const part = await session.send("IO.read", { handle, size: 1024 * 1024 });
        yield Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8");
        if (part.eof) break;
      }
    }
    pending.resolve({
      suggestedFilename: () => parseDownloadFilename(event.responseHeaders, event.request.url),
      createReadStream: async () => Readable.from(chunks(result.stream)),
      cancel: release,
      delete: release,
      isStreamingCdp: true,
      sourceUrl: event.request.url,
      sourcePage,
      sourcePageUrl: sourcePage.url(),
      ...(Number.isSafeInteger(declared) && declared > 0 ? { expectedBytes: declared } : {}),
    });
  } catch (err) {
    await release();
    pending.reject(err instanceof Error ? err : new Error("Download capture failed"));
  } finally {
    clearTimeout(pending.timer);
    clearActiveCapture(pending);
  }
  return true;
}
