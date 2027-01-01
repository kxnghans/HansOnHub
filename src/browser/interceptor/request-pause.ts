import type { CDPSession, Page } from "playwright-core";
import type { NetworkResourceType } from "../../contracts";
import type { PausedCdpFetchEvent } from "./constants-and-types";
import { isDownloadDocumentResponse, mapCdpResourceType } from "./request-utils";

export interface CdpRequestPauseHost {
  readonly page: Page;
  isDownloadCaptureArmed(): boolean;
  isStrictIsolation(): boolean;
  isPopupStrict(session: CDPSession): boolean;
  resolveStrictIsolation(targetUrl?: string): boolean;
  evaluateRequest(
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): { allowed: boolean; origin: string | null; reasonCode: string };
  captureDownloadResponse(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    sourcePage: Page
  ): Promise<boolean>;
  setPendingStrictUpgradeUrl(url: string): void;
  scheduleRootStrictSync(targetUrl: string): void;
  schedulePopupStrictSync(popup: Page, session: CDPSession, targetUrl: string): void;
}

/**
 * Handle a paused Chromium CDP `Fetch.requestPaused` event for either the root agent page
 * or one of its policy-guarded popups. Enforces download-header blocking, streaming CDP
 * download capture, fail-closed Strict Mode upgrades, and origin policy denials.
 */
export async function handleCdpRequestPausedEvent(
  host: CdpRequestPauseHost,
  session: CDPSession,
  event: PausedCdpFetchEvent,
  mainFrameId: string | null,
  closeOnBlockPage?: Page
): Promise<void> {
  // Response-stage pauses check document responses for download headers strictly on this page
  // and otherwise pass through untouched via Fetch.continueResponse (preserving OOPIFs & cookies).
  if (event.responseStatusCode !== undefined || event.responseErrorReason !== undefined) {
    try {
      const isDownload =
        event.responseErrorReason === undefined &&
        isDownloadDocumentResponse(event.responseHeaders);
      if (isDownload && !host.isDownloadCaptureArmed()) {
        await session.send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "BlockedByClient",
        });
      } else if (
        isDownload &&
        (await host.captureDownloadResponse(session, event, closeOnBlockPage ?? host.page))
      ) {
        // Body captured over CDP; the browser never starts its own download.
      } else {
        await session.send("Fetch.continueResponse", { requestId: event.requestId });
      }
    } catch {
      // Request or target already terminated while handling interception.
    }
    return;
  }

  const isSubFrame = Boolean(mainFrameId && event.frameId && event.frameId !== mainFrameId);
  const resourceType = mapCdpResourceType(event.resourceType, isSubFrame);
  const check = host.evaluateRequest(
    event.request.url,
    resourceType,
    !isSubFrame && event.frameId && mainFrameId
      ? (closeOnBlockPage ?? host.page).url()
      : undefined
  );

  try {
    if (check.allowed) {
      if (resourceType === "document" && !isSubFrame) {
        const isPopup = Boolean(closeOnBlockPage);
        const targetPage = closeOnBlockPage ?? host.page;
        const currentStrict = isPopup ? host.isPopupStrict(session) : host.isStrictIsolation();
        const desiredStrict = host.resolveStrictIsolation(event.request.url);
        if (desiredStrict && !currentStrict) {
          // Fail closed before any unguarded document bytes reach the renderer: Chromium deadlocks
          // renderer CDP commands (`Page.addScriptToEvaluateOnNewDocument`) while a main-frame Fetch
          // request is paused. Arm strict isolation immediately after failing so the caller can retry
          // cleanly under full Strict Mode lockdown.
          await session.send("Fetch.failRequest", {
            requestId: event.requestId,
            errorReason: "BlockedByClient",
          });
          if (isPopup) {
            host.schedulePopupStrictSync(targetPage, session, event.request.url);
            if (closeOnBlockPage && !closeOnBlockPage.isClosed()) {
              await closeOnBlockPage.close().catch(() => {});
            }
          } else {
            host.setPendingStrictUpgradeUrl(event.request.url);
            host.scheduleRootStrictSync(event.request.url);
          }
          return;
        }
        await session.send("Fetch.continueRequest", { requestId: event.requestId });
        if (!desiredStrict && currentStrict) {
          // Schedule downgrade after the navigation unwinds (failing safe/strict during the hop
          // without deadlocking Chromium's paused Fetch queue).
          if (isPopup) {
            host.schedulePopupStrictSync(targetPage, session, event.request.url);
          } else {
            host.scheduleRootStrictSync(event.request.url);
          }
        }
      } else {
        await session.send("Fetch.continueRequest", { requestId: event.requestId });
      }
    } else {
      await session.send("Fetch.failRequest", {
        requestId: event.requestId,
        errorReason: "BlockedByClient",
      });
      if (closeOnBlockPage && !closeOnBlockPage.isClosed()) {
        await closeOnBlockPage.close().catch(() => {});
      }
    }
  } catch {
    // Request or target already terminated while handling interception.
  }
}
