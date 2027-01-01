import type { BrowserContext, CDPSession, Download, Page, WebSocketRoute } from "playwright-core";
import type { NetworkResourceType } from "../../contracts";
import {
  attachWorkerTargetGuards,
  createWorkerBridgeToken,
  installAgentWorkerInitScript,
  type WorkerTargetGuardHandle,
} from "../worker-guard";
import type {
  CdpDownloadProgressEvent,
  CdpDownloadWillBeginEvent,
  FrameSessionEntry,
  PausedCdpFetchEvent,
} from "./constants-and-types";
import { isBlankUrl } from "./request-utils";

type FetchPattern = {
  urlPattern: string;
  resourceType?: "Document";
  requestStage: "Request" | "Response";
};

export interface StrictGuardInstallParams {
  page: Page;
  session: CDPSession;
  routedWebSockets: WeakSet<Page>;
  evaluateRequest: (
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ) => { allowed: boolean; origin: string | null; reasonCode: string };
}

/**
 * Install worker init script, worker CDP target guards, ServiceWorker bypass, and
 * once-per-page live WebSocket policy routing for Strict Mode / Protected isolation.
 */
export async function installStrictPageGuards(
  params: StrictGuardInstallParams
): Promise<WorkerTargetGuardHandle> {
  const { page, session, routedWebSockets, evaluateRequest } = params;
  const workerToken = createWorkerBridgeToken();
  await session.send("Network.setBypassServiceWorker", { bypass: true }).catch(() => {});
  const script = await installAgentWorkerInitScript(page, workerToken);
  const targets = await attachWorkerTargetGuards({
    session,
    ownerPage: page,
    token: workerToken,
    evaluateRequest,
  }).catch(async (error) => {
    await script?.dispose().catch(() => {});
    throw error;
  });

  const workerGuard: WorkerTargetGuardHandle = {
    cleanup: async () => {
      // Remove the strict prelude from future documents on this same tab.
      await script?.dispose().catch(() => {});
      await targets.cleanup();
    },
  };

  // Playwright keeps the route for the page lifetime. Reuse its live policy
  // callback across toggles instead of stacking handlers on every upgrade.
  if (!routedWebSockets.has(page)) {
    const wsHandler = (ws: WebSocketRoute) => {
      const parentUrl = page.isClosed() ? undefined : page.url();
      const check = evaluateRequest(ws.url(), "websocket", parentUrl);
      if (!check.allowed) {
        void ws.close({ code: 1008, reason: "Origin not allowed" }).catch(() => {});
        return;
      }
      ws.connectToServer();
    };
    await page.routeWebSocket("**/*", wsHandler);
    routedWebSockets.add(page);
  }

  return workerGuard;
}

export interface PopupGuardHost {
  readonly context: BrowserContext;
  readonly openerPage: Page;
  readonly bootstrapId: string;
  readonly popupPages: Set<Page>;
  readonly popupGuards: WeakMap<Page, "pending" | "ready" | "failed">;
  readonly popupSessions: Map<CDPSession, () => void>;
  readonly popupWorkerGuards: Map<CDPSession, WorkerTargetGuardHandle>;
  readonly popupStrictStates: WeakMap<CDPSession, boolean>;
  readonly frameSessions: Map<string, FrameSessionEntry>;
  readonly handleDownload: (download: Download) => void;
  readonly hasOnPopupRegistered: boolean;
  isAttached(): boolean;
  popupReady(popup: Page): boolean;
  evaluateRequest(
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): { allowed: boolean; origin: string | null; reasonCode: string };
  resolveStrictIsolation(targetUrl?: string): boolean;
  activeFetchPatterns(strict?: boolean): FetchPattern[];
  attachStrictPageGuards(page: Page, session: CDPSession, isPopup: boolean): Promise<void>;
  registerPopupTarget(popup: Page, targetId: string, mainFrameId: string | null): void;
  onPopupRegistered(targetId: string, popup: Page): void;
  onPopupClosed(targetId: string, popup: Page): void;
  onRequestPaused(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    mainFrameId: string | null,
    popup: Page
  ): void;
  onDownloadWillBegin(session: CDPSession, popup: Page, event: CdpDownloadWillBeginEvent): void;
  onDownloadProgress(event: CdpDownloadProgressEvent): void;
}

/**
 * Attach CDP Fetch interception, download cancellation, optional Strict Mode guards, and target
 * ownership tracking to a popup page. Fails closed by closing the popup on any guard error.
 */
export async function attachPopupGuards(host: PopupGuardHost, popup: Page): Promise<void> {
  if (popup.isClosed()) {
    host.popupPages.delete(popup);
    return;
  }

  const popupUrl = popup.url();
  if (!isBlankUrl(popupUrl)) {
    const check = host.evaluateRequest(popupUrl, "document");
    if (!check.allowed) {
      host.popupPages.delete(popup);
      await popup.close().catch(() => {});
      return;
    }
  }

  try {
    const popupSession = await host.context.newCDPSession(popup);
    // Own the session before the first guard RPC. The page can disappear
    // during any await, including a failed Fetch.enable or target lookup.
    let registeredId: string | undefined;
    const release = () => {
      popup.off("download", host.handleDownload);
      popup.off("close", closed);
      host.popupPages.delete(popup);
      host.popupSessions.delete(popupSession);
    };
    const closed = () => {
      release();
      const guard = host.popupWorkerGuards.get(popupSession);
      host.popupWorkerGuards.delete(popupSession);
      for (const [fId, entry] of host.frameSessions.entries()) {
        if (entry.session === popupSession) host.frameSessions.delete(fId);
      }
      void Promise.resolve(guard?.cleanup())
        .catch(() => {})
        .finally(() => {
          void popupSession.detach().catch(() => {});
        });
      if (registeredId) host.onPopupClosed(registeredId, popup);
    };
    host.popupSessions.set(popupSession, release);
    popup.once("close", closed);
    popup.on("download", host.handleDownload);
    if (popup.isClosed()) return closed();
    if (
      !host.isAttached() ||
      host.openerPage.isClosed() ||
      host.popupGuards.get(popup) !== "pending"
    ) {
      throw new Error("Opener detached");
    }
    const [popupTreeRes, popupTargetRes] = await Promise.all([
      popupSession.send("Page.getFrameTree").catch(() => null),
      popupSession.send("Target.getTargetInfo").catch(() => null),
    ]);
    if (popup.isClosed()) return;
    if (
      !host.isAttached() ||
      host.openerPage.isClosed() ||
      host.popupGuards.get(popup) !== "pending"
    ) {
      throw new Error("Opener detached");
    }
    const popupMainFrameId = popupTreeRes?.frameTree.frame.id ?? null;
    if (popupMainFrameId) {
      host.frameSessions.set(popupMainFrameId, { session: popupSession, page: popup });
    }
    const popupTargetId = popupTargetRes?.targetInfo?.targetId;
    if (popupTargetId) {
      host.registerPopupTarget(popup, popupTargetId, popupMainFrameId);
      host.onPopupRegistered(popupTargetId, popup);
      registeredId = popupTargetId;
    } else if (host.hasOnPopupRegistered) {
      // Fail closed when ownership persistence is active so no surviving popup lacks a targetId.
      throw new Error("Popup CDP targetId could not be resolved");
    }

    popupSession.on("Fetch.requestPaused", (event) => {
      host.onRequestPaused(popupSession, event, popupMainFrameId, popup);
    });
    popupSession.on("Page.downloadWillBegin", (event) => {
      host.onDownloadWillBegin(popupSession, popup, event as CdpDownloadWillBeginEvent);
    });
    popupSession.on("Page.downloadProgress", (event) => {
      host.onDownloadProgress(event as CdpDownloadProgressEvent);
    });

    await popupSession.send("Page.enable").catch(() => {});
    const initialPopupUrl = popup.url();
    const popupStrict = host.resolveStrictIsolation(
      isBlankUrl(initialPopupUrl) ? undefined : initialPopupUrl
    );
    await popupSession.send("Fetch.enable", { patterns: host.activeFetchPatterns(popupStrict) });
    if (popupStrict) {
      await host.attachStrictPageGuards(popup, popupSession, true);
      host.popupStrictStates.set(popupSession, true);
    } else {
      host.popupStrictStates.set(popupSession, false);
      // Without context.route in standard mode, verify the popup's initial URL against Document policy
      // (blocking SSRF loopback/LAN or explicitly Blocked sites immediately).
      if (
        !isBlankUrl(initialPopupUrl) &&
        !host.evaluateRequest(initialPopupUrl, "document").allowed
      ) {
        throw new Error("Popup initial origin blocked by policy");
      }
    }

    if (
      !host.isAttached() ||
      host.openerPage.isClosed() ||
      popup.isClosed() ||
      host.popupGuards.get(popup) !== "pending"
    ) {
      throw new Error("Popup guard expired");
    }
    host.popupGuards.set(popup, "ready");
    // Never hold the initial route on a renderer evaluation. Only reload our own
    // inert document, under Fetch interception, with the original OAuth URL intact.
    const reloadBootstrap = () => {
      const currentUrl = popup.url();
      if (isBlankUrl(currentUrl) || !host.popupReady(popup)) return false;
      void popup
        .evaluate((id) => document.documentElement?.id === id, host.bootstrapId)
        .then((bootstrap) => {
          if (bootstrap && host.popupReady(popup) && popup.url() === currentUrl) {
            return popup.reload({ waitUntil: "commit", timeout: 5000 });
          }
        })
        .catch(() => {});
      return true;
    };
    if (!reloadBootstrap()) {
      const onCommit = () => {
        if (reloadBootstrap() || !host.popupReady(popup)) {
          popup.off("domcontentloaded", onCommit);
        }
      };
      popup.on("domcontentloaded", onCommit);
      popup.once("close", () => popup.off("domcontentloaded", onCommit));
    }
  } catch {
    // Fail closed if any popup guard cannot attach while the popup is still open.
    host.popupPages.delete(popup);
    if (!popup.isClosed()) {
      await popup.close().catch(() => {});
    }
  }
}
