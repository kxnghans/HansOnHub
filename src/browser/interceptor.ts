import type { BrowserContext, CDPSession, Download, Page } from "playwright-core";
import type { IPolicyEvaluator, NetworkResourceType } from "../contracts";
import type { CapturedDownload } from "./staging";
import type { WorkerTargetGuardHandle } from "./worker-guard";
import type { BlockedOriginTracker } from "./interceptor/blocked-origins";
import {
  DOWNLOAD_ARMED_FETCH_PATTERNS,
  STANDARD_AGENT_FETCH_PATTERNS,
  STRICT_AGENT_FETCH_PATTERNS,
  type BlockedRequestRecord,
  type CdpDownloadProgressEvent,
  type CdpDownloadWillBeginEvent,
  type FrameSessionEntry,
  type OwnedInterceptorHandle,
  type PausedCdpFetchEvent,
} from "./interceptor/constants-and-types";
import type { ContextPolicyCoordinator } from "./interceptor/context-coordinator";
import { DownloadCaptureController } from "./interceptor/download-capture";
import { attachPopupGuards, installStrictPageGuards } from "./interceptor/popup-guards";
import { handleCdpRequestPausedEvent } from "./interceptor/request-pause";
import {
  closePagesPreservingBrowser,
  extractHttpOrigin,
  isBlankUrl,
  isSilentTrackerOrigin,
} from "./interceptor/request-utils";

export { BlockedOriginTracker } from "./interceptor/blocked-origins";
export type { BlockedRequestRecord } from "./interceptor/constants-and-types";
export { ContextPolicyCoordinator } from "./interceptor/context-coordinator";
export {
  canonicalizeCompanionOrigin,
  isSilentTrackerOrigin,
  mapCdpResourceType,
  mapPlaywrightResourceType,
} from "./interceptor/request-utils";
export type { CapturedDownload } from "./staging";

/**
 * Per-page default-deny policy interceptor backed by Chromium CDP `Fetch.enable`.
 * Intercepting at the CDP Fetch layer catches HTTP 302/307 redirects, JS redirects,
 * subframes, and subresources BEFORE a single byte reaches an unapproved origin.
 */
export class PagePolicyInterceptor implements OwnedInterceptorHandle {
  public readonly profileId: string;
  public readonly clientId: string;
  public readonly page: Page;
  private readonly context: BrowserContext;
  private readonly policy: IPolicyEvaluator;
  private readonly coordinator: ContextPolicyCoordinator;
  private readonly blockedOrigins?: BlockedOriginTracker;
  private readonly onPopupRegistered?: (targetId: string, popup: Page) => void;
  private readonly onPopupClosed?: (targetId: string, popup: Page) => void;
  private cdpSession: CDPSession | null = null;
  private mainFrameId: string | null = null;
  private attached = false;
  private lastBlocked: BlockedRequestRecord | null = null;
  private lastBlockedDocument: BlockedRequestRecord | null = null;
  private readonly recentBlocked: BlockedRequestRecord[] = [];
  private readonly bootstrapId = crypto.randomUUID();
  private readonly popupSessions = new Map<CDPSession, () => void>();
  private readonly frameSessions = new Map<string, FrameSessionEntry>();
  private readonly popupPages = new Set<Page>();
  private readonly popupGuards = new WeakMap<Page, "pending" | "ready" | "failed">();
  private readonly inFlightPopups = new Map<Page, Promise<void>>();
  private popupListener: ((popup: Page) => void) | null = null;
  private closeListener: (() => void) | null = null;
  private workerGuardHandle: WorkerTargetGuardHandle | null = null;
  private readonly popupWorkerGuards = new Map<CDPSession, WorkerTargetGuardHandle>();
  private readonly popupStrictStates = new WeakMap<CDPSession, boolean>();
  private strictIsolation = false;
  private strictSyncChain: Promise<void> = Promise.resolve();
  private pendingStrictUpgradeUrl: string | null = null;
  private readonly routedWebSockets = new WeakSet<Page>();
  private readonly downloads: DownloadCaptureController;

  // Kept as delegating private members for direct unit test coverage of native GUID correlation.
  private recordCdpDownloadWillBegin(
    session: CDPSession,
    sourcePage: Page,
    event: CdpDownloadWillBeginEvent
  ): void {
    this.downloads.recordCdpDownloadWillBegin(session, sourcePage, event);
  }

  private handleCdpDownloadProgress(event: CdpDownloadProgressEvent): void {
    this.downloads.handleCdpDownloadProgress(event);
  }

  private readonly handleDownload = (download: Download): void => {
    this.downloads.handleDownload(download);
  };

  constructor(params: {
    profileId: string;
    clientId: string;
    page: Page;
    context: BrowserContext;
    policy: IPolicyEvaluator;
    coordinator: ContextPolicyCoordinator;
    blockedOrigins?: BlockedOriginTracker;
    onPopupRegistered?: (targetId: string, popup: Page) => void;
    onPopupClosed?: (targetId: string, popup: Page) => void;
  }) {
    this.profileId = params.profileId;
    this.clientId = params.clientId;
    this.page = params.page;
    this.context = params.context;
    this.policy = params.policy;
    this.coordinator = params.coordinator;
    this.blockedOrigins = params.blockedOrigins;
    this.onPopupRegistered = params.onPopupRegistered;
    this.onPopupClosed = params.onPopupClosed;

    this.downloads = new DownloadCaptureController({
      getPage: () => this.page,
      getCdpSession: () => this.cdpSession,
      getPopupSessions: () => this.popupSessions.keys(),
      getFrameSessions: () => this.frameSessions,
      isStrictIsolation: () => this.strictIsolation,
      activeFetchPatterns: () => this.activeFetchPatterns(),
      registerDownload: (guid) => this.coordinator.registerDownload(guid, this),
      releaseDownload: (guid) => this.coordinator.releaseDownload(guid, this),
    });

    this.strictIsolation = this.resolveStrictIsolation();
  }

  public get isCorrelatingDownload(): boolean {
    return this.downloads.isCorrelatingDownload;
  }

  public get popupBootstrap(): string {
    return `<!doctype html><html id="${this.bootstrapId}"></html>`;
  }

  public get awaitingDownload(): boolean {
    return this.downloads.awaitingDownload;
  }

  public recordBrowserDownloadWillBegin(event: CdpDownloadWillBeginEvent): void {
    this.downloads.recordBrowserDownloadWillBegin(event);
  }

  public recordBrowserDownloadProgress(event: CdpDownloadProgressEvent): void {
    this.downloads.recordBrowserDownloadProgress(event);
  }

  public isStrictIsolationActive(): boolean {
    return this.strictIsolation;
  }

  /**
   * When an opt-out tab redirects into a site-level `strictMode: true` origin, `handleCdpRequestPaused`
   * fails the unguarded request closed (Chromium blocks `Page.addScriptToEvaluateOnNewDocument` while a
   * main-frame Fetch request is paused) and schedules strict guard installation. Callers can await this
   * to complete the upgrade and safely replay the navigation under full Strict Mode lockdown.
   */
  public async consumePendingStrictUpgrade(): Promise<string | null> {
    const url = this.pendingStrictUpgradeUrl;
    if (!url) return null;
    this.pendingStrictUpgradeUrl = null;
    await this.strictSyncChain;
    await this.ensureAttached(url);
    return url;
  }

  public recordBlocked(record: BlockedRequestRecord): void {
    this.lastBlocked = record;
    if (record.resourceType === "document") {
      this.lastBlockedDocument = record;
      if (record.origin !== null) {
        this.downloads.onBlockedDocument(record.origin, record.reasonCode);
      }
    }
    if (this.recentBlocked.length >= 64) {
      this.recentBlocked.shift();
    }
    this.recentBlocked.push(record);
  }

  public getLastBlocked(): BlockedRequestRecord | null {
    return this.lastBlocked;
  }

  public getLastBlockedDocument(): BlockedRequestRecord | null {
    return this.lastBlockedDocument;
  }

  public getRecentBlocked(): readonly BlockedRequestRecord[] {
    return this.recentBlocked;
  }

  public clearLastBlocked(): void {
    this.lastBlocked = null;
    this.lastBlockedDocument = null;
    this.recentBlocked.length = 0;
  }

  /**
   * Arm a single-use, timeout-bounded download capture window for an authorized `capture_download`
   * action. Outside this window, downloads remain cancelled fail-closed.
   */
  public armDownloadCapture(
    timeoutMs: number,
    maxBytes?: number,
    resolveMaxBytesForUrl?: (responseUrl: string) => number | null
  ): {
    ready: Promise<void>;
    promise: Promise<CapturedDownload>;
    disarm: () => void;
  } {
    return this.downloads.arm(timeoutMs, maxBytes, resolveMaxBytesForUrl);
  }

  /** Return true if `page` is a live policy-guarded popup page owned by this client tab. */
  public ownsPopupPage(page: Page): boolean {
    return this.popupPages.has(page);
  }

  /**
   * Re-link a surviving persisted popup page onto its owner tab's interceptor after restart
   * reconciliation so `getAllowedPopups()` and `popupIndex` flows immediately rediscover it.
   */
  public adoptRestoredPopup(popup: Page): void {
    if (popup.isClosed() || this.popupPages.has(popup)) {
      return;
    }
    // bindOwnedPage has already installed a full interceptor on this restored target.
    this.popupPages.add(popup);
    this.popupGuards.set(popup, "ready");
    popup.once("close", () => {
      this.popupPages.delete(popup);
    });
  }

  /** Return currently open, policy-guarded popup pages owned by this client tab. */
  public popupReady(popup: Page): boolean {
    return (
      this.attached &&
      this.popupGuards.get(popup) === "ready" &&
      this.popupPages.has(popup) &&
      !popup.isClosed()
    );
  }

  public getAllowedPopups(): Page[] {
    const allowed: Page[] = [];
    for (const popup of this.popupPages) {
      if (popup.isClosed()) {
        this.popupPages.delete(popup);
        continue;
      }
      if (!this.popupReady(popup)) continue;
      const popupUrl = popup.url();
      if (isBlankUrl(popupUrl)) {
        continue;
      }
      const decision = this.policy.evaluateNavigation(this.clientId, this.profileId, popupUrl);
      if (decision.allowed) {
        allowed.push(popup);
      }
    }
    return allowed;
  }

  /**
   * Ensure both context-level route interception (for newly created popups) and
   * page-level CDP `Fetch.enable` (for 302 redirects and frames) are active.
   */
  public async ensureAttached(targetUrl?: string): Promise<void> {
    if (this.attached && this.cdpSession) {
      await this.syncStrictIsolation(targetUrl);
      return;
    }

    this.strictIsolation = this.resolveStrictIsolation(targetUrl);
    await this.coordinator.ensureInstalled();
    this.coordinator.registerOwnedPage(this.page, this);
    await this.coordinator.syncContextRoute();

    const session = await this.context.newCDPSession(this.page);
    this.cdpSession = session;

    // Identify the main frame ID and CDP target ID in parallel to avoid extra attach round-trips.
    const [frameTreeRes, targetInfoRes] = await Promise.all([
      session.send("Page.getFrameTree").catch(() => null),
      session.send("Target.getTargetInfo").catch(() => null),
    ]);
    this.mainFrameId = frameTreeRes?.frameTree.frame.id ?? null;
    if (this.mainFrameId) {
      this.frameSessions.set(this.mainFrameId, { session, page: this.page });
    }
    const targetId = targetInfoRes?.targetInfo?.targetId;
    if (targetId) {
      this.coordinator.registerOwnedPageTarget(this.page, this, targetId, this.mainFrameId);
    }

    session.on("Fetch.requestPaused", (event) => {
      void this.handleCdpRequestPaused(session, event, this.mainFrameId);
    });
    session.on("Page.downloadWillBegin", (event) => {
      this.recordCdpDownloadWillBegin(session, this.page, event as CdpDownloadWillBeginEvent);
    });
    session.on("Page.downloadProgress", (event) => {
      this.handleCdpDownloadProgress(event as CdpDownloadProgressEvent);
    });

    await session.send("Page.enable").catch(() => {});
    await session.send("Fetch.enable", { patterns: this.activeFetchPatterns() });

    // Cancel browser downloads fail-closed unless an authorized `capture_download` window is armed.
    this.page.on("download", this.handleDownload);

    // Only inject worker/ServiceWorker/WebSocket lockdown when Strict Mode or Protected profile is active.
    // In normal Opt-Out mode, leave Chrome's native JS runtime, workers, ServiceWorkers, and WebSockets untouched.
    if (this.strictIsolation) {
      await this.attachStrictPageGuards(this.page, session, false);
    }

    // Guard popups spawned by this page immediately upon creation.
    this.popupListener = (popup: Page) => {
      this.coordinator.registerPopupOwner(popup, this);
      void this.enforcePopupPage(popup);
    };
    this.page.on("popup", this.popupListener);

    // Closing an agent tab must also close its popups before detaching their CDP guards so
    // popups cannot outlive their opener as unguarded pages.
    this.closeListener = () => {
      this.coordinator.unregisterOwnedPage(this.page);
      void this.closeAgentPages().finally(() => this.detach());
    };
    this.page.once("close", this.closeListener);

    this.attached = true;
  }

  /**
   * Evaluate a request against this client's live policy and record any denial.
   */
  public evaluateRequest(
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): { allowed: boolean; origin: string | null; reasonCode: string } {
    if (isBlankUrl(requestUrl)) {
      return { allowed: true, origin: null, reasonCode: "BLANK_ALLOWED" };
    }

    const decision = this.policy.evaluateNetworkRequest(
      this.clientId,
      this.profileId,
      requestUrl,
      resourceType,
      parentUrl
    );

    if (!decision.allowed) {
      this.recordBlocked({
        origin: decision.origin,
        reasonCode: decision.reasonCode,
        resourceType,
        timestamp: Date.now(),
      });
      if (resourceType !== "ping") {
        this.blockedOrigins?.record({
          clientId: this.clientId,
          profileId: this.profileId,
          requestUrl,
          resourceType,
          isTracker: isSilentTrackerOrigin(requestUrl),
        });
      }
    }

    return {
      allowed: decision.allowed,
      origin: decision.origin,
      reasonCode: decision.reasonCode,
    };
  }

  /**
   * Enforce policy on a popup page opened by this client's tab.
   * Deduplicated so `context.route` can await guard attachment before releasing the popup's
   * very first HTTP request (ensuring 302 hops, workers, and WebSockets are armed from byte 0).
   */
  public async enforcePopupPage(popup: Page): Promise<void> {
    if (popup === this.page || popup.isClosed() || this.popupGuards.get(popup) === "failed") {
      return;
    }

    if (this.policy.evaluatePopups?.(this.clientId, this.profileId, this.page.url()).mode === "block") {
      await popup.close().catch(() => {});
      return;
    }
    // Track immediately (before any await) so closing the opener also closes pending popups.
    this.popupPages.add(popup);
    if (!this.attached || this.page.isClosed()) {
      this.popupPages.delete(popup);
      await popup.close().catch(() => {});
      return;
    }

    if (this.popupReady(popup)) {
      return;
    }
    const pending = this.inFlightPopups.get(popup);
    if (pending) {
      return pending;
    }

    this.popupGuards.set(popup, "pending");
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.popupGuards.set(popup, "failed");
        void popup.close().catch(() => {});
        resolve();
      }, 5000);
      timer.unref?.();
    });
    const guardPromise = Promise.race([
      attachPopupGuards(
        {
          context: this.context,
          openerPage: this.page,
          bootstrapId: this.bootstrapId,
          popupPages: this.popupPages,
          popupGuards: this.popupGuards,
          popupSessions: this.popupSessions,
          popupWorkerGuards: this.popupWorkerGuards,
          popupStrictStates: this.popupStrictStates,
          frameSessions: this.frameSessions,
          handleDownload: this.handleDownload,
          hasOnPopupRegistered: Boolean(this.onPopupRegistered),
          isAttached: () => this.attached,
          popupReady: (p) => this.popupReady(p),
          evaluateRequest: (url, type, parentUrl) => this.evaluateRequest(url, type, parentUrl),
          resolveStrictIsolation: (url) => this.resolveStrictIsolation(url),
          activeFetchPatterns: (strict) => this.activeFetchPatterns(strict),
          attachStrictPageGuards: (p, s, isPopup) => this.attachStrictPageGuards(p, s, isPopup),
          registerPopupTarget: (p, targetId, mainFrameId) =>
            this.coordinator.registerPopupTarget(p, this, targetId, mainFrameId),
          onPopupRegistered: (targetId, p) => this.onPopupRegistered?.(targetId, p),
          onPopupClosed: (targetId, p) => this.onPopupClosed?.(targetId, p),
          onRequestPaused: (session, event, mainFrameId, p) => {
            void this.handleCdpRequestPaused(session, event, mainFrameId, p);
          },
          onDownloadWillBegin: (session, p, event) =>
            this.recordCdpDownloadWillBegin(session, p, event),
          onDownloadProgress: (event) => this.handleCdpDownloadProgress(event),
        },
        popup
      ),
      deadline,
    ]).finally(() => {
      clearTimeout(timer);
      if (!this.popupReady(popup)) this.popupGuards.set(popup, "failed");
      if (this.inFlightPopups.get(popup) === guardPromise) {
        this.inFlightPopups.delete(popup);
      }
    });
    this.inFlightPopups.set(popup, guardPromise);
    return guardPromise;
  }

  /**
   * Close this client's tab and its popups while their guards are still armed. Used when the
   * daemon releases a profile: once interception is gone, a surviving agent tab would keep
   * running unguarded scripts and be adopted as an unrestricted operator tab on reattach.
   * Opens a blank tab first when agent pages are the only ones left, so closing them does
   * not end the detached browser process and its signed-in session.
   */
  public async closeAgentPages(): Promise<void> {
    const pagesToClose = [this.page, ...this.popupPages];
    await closePagesPreservingBrowser(this.context, pagesToClose);
    for (const page of pagesToClose) {
      if (page.isClosed()) {
        this.popupPages.delete(page);
      }
    }
  }

  /**
   * Detach CDP Fetch handlers cleanly without closing the underlying page or browser.
   */
  public async detach(): Promise<void> {
    this.attached = false;
    this.downloads.clearAll();
    this.frameSessions.clear();
    this.page.off("download", this.handleDownload);

    if (this.popupListener) {
      this.page.off("popup", this.popupListener);
      this.popupListener = null;
    }
    if (this.closeListener) {
      this.page.off("close", this.closeListener);
      this.closeListener = null;
    }

    const workerGuard = this.workerGuardHandle;
    this.workerGuardHandle = null;
    if (workerGuard) {
      await workerGuard.cleanup().catch(() => {});
    }

    const session = this.cdpSession;
    this.cdpSession = null;

    if (session) {
      await session.send("Fetch.disable").catch(() => {});
      await session.detach().catch(() => {});
    }

    const popups = Array.from(this.popupSessions);
    await Promise.all(
      popups.map(async ([popupSession, release]) => {
        release();
        const guard = this.popupWorkerGuards.get(popupSession);
        this.popupWorkerGuards.delete(popupSession);
        for (const [fId, entry] of this.frameSessions.entries()) {
          if (entry.session === popupSession) this.frameSessions.delete(fId);
        }
        if (guard) {
          await guard.cleanup().catch(() => {});
        }
        await popupSession.send("Fetch.disable").catch(() => {});
        await popupSession.detach().catch(() => {});
      })
    );
  }

  private resolveStrictIsolation(targetUrl?: string): boolean {
    if (typeof this.policy.requiresStrictIsolation === "function") {
      const rawUrl = targetUrl ?? (this.page.isClosed() ? "" : this.page.url());
      return this.policy.requiresStrictIsolation(
        this.clientId,
        this.profileId,
        extractHttpOrigin(rawUrl)
      );
    }
    // Preserve strict allowlist isolation for mock policy evaluators that do not implement opt-out controls.
    return true;
  }

  private activeFetchPatterns(strict = this.strictIsolation) {
    if (strict) return STRICT_AGENT_FETCH_PATTERNS;
    return this.downloads.awaitingDownload
      ? DOWNLOAD_ARMED_FETCH_PATTERNS
      : STANDARD_AGENT_FETCH_PATTERNS;
  }

  private async attachStrictPageGuards(
    page: Page,
    session: CDPSession,
    isPopup: boolean
  ): Promise<void> {
    const workerGuard = await installStrictPageGuards({
      page,
      session,
      routedWebSockets: this.routedWebSockets,
      evaluateRequest: (url, type, parentUrl) => this.evaluateRequest(url, type, parentUrl),
    });
    if (isPopup) {
      this.popupWorkerGuards.set(session, workerGuard);
    } else {
      this.workerGuardHandle = workerGuard;
    }
  }

  private async syncStrictIsolation(targetUrl?: string): Promise<void> {
    const run = async (): Promise<void> => {
      const desired = this.resolveStrictIsolation(targetUrl);
      if (desired === this.strictIsolation || !this.cdpSession || !this.attached) {
        return;
      }
      const patterns = this.activeFetchPatterns(desired);
      if (desired) {
        // Install guards and enable strict Fetch before recording strictIsolation=true; fail closed on error.
        if (!this.workerGuardHandle) {
          await this.attachStrictPageGuards(this.page, this.cdpSession, false);
        }
        await this.cdpSession.send("Fetch.enable", { patterns });
        this.strictIsolation = true;
      } else {
        await this.cdpSession.send("Fetch.enable", { patterns }).catch(() => {});
        const rootGuard = this.workerGuardHandle;
        this.workerGuardHandle = null;
        if (rootGuard) await rootGuard.cleanup().catch(() => {});
        await this.cdpSession
          .send("Network.setBypassServiceWorker", { bypass: false })
          .catch(() => {});
        this.strictIsolation = false;
      }
      await this.coordinator.syncContextRoute();
    };
    const next = this.strictSyncChain.then(run, run);
    this.strictSyncChain = next.catch(() => {});
    return next;
  }

  private async syncPopupStrictIsolation(
    popup: Page,
    popupSession: CDPSession,
    targetUrl?: string
  ): Promise<void> {
    const run = async (): Promise<void> => {
      if (!this.attached || popup.isClosed()) return;
      const desired = this.resolveStrictIsolation(targetUrl ?? popup.url());
      const current = this.popupStrictStates.get(popupSession) ?? false;
      if (desired === current) return;
      const patterns = this.activeFetchPatterns(desired);
      if (desired) {
        if (!this.popupWorkerGuards.has(popupSession)) {
          await this.attachStrictPageGuards(popup, popupSession, true);
        }
        await popupSession.send("Fetch.enable", { patterns });
        this.popupStrictStates.set(popupSession, true);
      } else {
        await popupSession.send("Fetch.enable", { patterns }).catch(() => {});
        const guard = this.popupWorkerGuards.get(popupSession);
        this.popupWorkerGuards.delete(popupSession);
        if (guard) await guard.cleanup().catch(() => {});
        await popupSession
          .send("Network.setBypassServiceWorker", { bypass: false })
          .catch(() => {});
        this.popupStrictStates.set(popupSession, false);
      }
      await this.coordinator.syncContextRoute();
    };
    const next = this.strictSyncChain.then(run, run);
    this.strictSyncChain = next.catch(() => {});
    return next;
  }

  private handleCdpRequestPaused(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    mainFrameId: string | null,
    closeOnBlockPage?: Page
  ): Promise<void> {
    return handleCdpRequestPausedEvent(
      {
        page: this.page,
        isDownloadCaptureArmed: () => this.downloads.awaitingDownload,
        isStrictIsolation: () => this.strictIsolation,
        isPopupStrict: (s) => this.popupStrictStates.get(s) ?? false,
        resolveStrictIsolation: (url) => this.resolveStrictIsolation(url),
        evaluateRequest: (url, type, parentUrl) => this.evaluateRequest(url, type, parentUrl),
        captureDownloadResponse: (s, e, p) => this.downloads.captureDownloadResponse(s, e, p),
        setPendingStrictUpgradeUrl: (url) => {
          this.pendingStrictUpgradeUrl = url;
        },
        scheduleRootStrictSync: (url) => {
          void this.syncStrictIsolation(url).catch(() => {});
        },
        schedulePopupStrictSync: (popup, s, url) => {
          void this.syncPopupStrictIsolation(popup, s, url).catch(() => {});
        },
      },
      session,
      event,
      mainFrameId,
      closeOnBlockPage
    );
  }
}
