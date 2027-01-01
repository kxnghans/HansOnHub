import type { BrowserContext, Page, Route } from "playwright-core";
import { HansonError, type IPolicyEvaluator } from "../../contracts";
import { BrowserCdpDiscovery } from "./cdp-discovery";
import type {
  CdpDownloadProgressEvent,
  CdpDownloadWillBeginEvent,
  OwnedInterceptorHandle,
  PageClassification,
} from "./constants-and-types";
import { classifyPage, matchRefererOwner, type PageClassifierContext } from "./page-classifier";
import {
  closePagesPreservingBrowser,
  isBlankUrl,
  isDownloadDocumentResponse,
  mapPlaywrightResourceType,
  safeRoutePage,
} from "./request-utils";

/**
 * Coordinates Playwright catch-all context routing and `context.on("page")` across all
 * client-owned tabs in a single Chromium `BrowserContext`.
 *
 * Why both `context.route` AND page-level CDP `Fetch.enable` are required:
 * - `context.route` pauses newly created popup targets (`window.open` / `target="_blank"`)
 *   BEFORE their very first HTTP request leaves Chromium, preventing popup hit leaks.
 * - Page-level CDP `Fetch.enable` pauses HTTP 302/307 redirect follow-up targets BEFORE
 *   Chromium connects to the redirect destination, preventing redirect hit leaks.
 */
export class ContextPolicyCoordinator {
  private readonly context: BrowserContext;
  private readonly policy: IPolicyEvaluator;
  private readonly externalBrowser: boolean;
  private readonly operatorPages = new WeakSet<Page>();
  private readonly ownedPages = new Map<Page, OwnedInterceptorHandle>();
  private readonly popupOwners = new WeakMap<Page, OwnedInterceptorHandle>();
  private readonly trackedPopups = new Set<Page>();
  private readonly pageTargetIds = new WeakMap<Page, string>();
  private readonly assignedTargetIds = new Set<string>();
  private readonly ownedTargetIds = new Map<string, OwnedInterceptorHandle>();
  private readonly downloadOwners = new Map<string, OwnedInterceptorHandle>();
  private readonly ownedFrameOwners = new Map<string, OwnedInterceptorHandle>();
  private readonly popupTargetOwners = new Map<string, OwnedInterceptorHandle>();
  private readonly operatorTargetIds = new Set<string>();
  private readonly discovery: BrowserCdpDiscovery;
  private readonly classifierCtx: PageClassifierContext;

  private installed = false;
  private installPromise: Promise<void> | null = null;
  private routeHandler: ((route: Route) => Promise<void>) | null = null;
  private routeSyncChain: Promise<void> = Promise.resolve();
  private pageListener: ((page: Page) => void) | null = null;
  private pendingAgentCreations = 0;
  private readonly deferredNewPages: Page[] = [];

  constructor(
    context: BrowserContext,
    policy: IPolicyEvaluator,
    options?: { externalBrowser?: boolean }
  ) {
    this.context = context;
    this.policy = policy;
    this.externalBrowser = options?.externalBrowser === true;

    this.discovery = new BrowserCdpDiscovery({
      context,
      externalBrowser: this.externalBrowser,
      pageTargetIds: this.pageTargetIds,
      assignedTargetIds: this.assignedTargetIds,
      ownedTargetIds: this.ownedTargetIds,
      popupTargetOwners: this.popupTargetOwners,
      operatorTargetIds: this.operatorTargetIds,
      isOperatorPage: (page) => this.operatorPages.has(page),
      isOwnedPage: (page) => this.ownedPages.has(page),
      bindPageTargetId: (page, targetId) => this.bindPageTargetId(page, targetId),
      onDownloadWillBegin: (event) => this.routeBrowserDownloadWillBegin(event),
      onDownloadProgress: (event) => this.routeBrowserDownloadProgress(event),
    });

    this.classifierCtx = {
      policy: this.policy,
      externalBrowser: this.externalBrowser,
      ownedPages: this.ownedPages,
      popupOwners: this.popupOwners,
      operatorPages: this.operatorPages,
      trackedPopups: this.trackedPopups,
      ownedTargetIds: this.ownedTargetIds,
      popupTargetOwners: this.popupTargetOwners,
      ownedFrameOwners: this.ownedFrameOwners,
      operatorTargetIds: this.operatorTargetIds,
      cdpDiscoveryAvailable: () => this.discovery.available,
      getPageTargetMetadata: (page) => this.discovery.getPageTargetMetadata(page),
      getTargetMetadataById: (targetId) => this.discovery.getTargetMetadataById(targetId),
      registerPopupOwner: (popup, owner) => this.registerPopupOwner(popup, owner),
      registerPopupTarget: (popup, owner, targetId, mainFrameId) =>
        this.registerPopupTarget(popup, owner, targetId, mainFrameId),
      markOperatorPage: (page, targetId) => this.markOperatorPage(page, targetId),
    };

    // Preserve pre-existing operator tabs so human sign-in flows remain unobstructed.
    for (const existingPage of context.pages()) {
      this.operatorPages.add(existingPage);
    }
  }

  public registerDownload(guid: string, owner: OwnedInterceptorHandle): boolean {
    if (this.downloadOwners.has(guid)) return false;
    this.downloadOwners.set(guid, owner);
    return true;
  }

  public releaseDownload(guid: string, owner: OwnedInterceptorHandle): void {
    if (this.downloadOwners.get(guid) === owner) this.downloadOwners.delete(guid);
  }

  /**
   * Create a new agent-owned tab and register it before `context.on("page")` runs CDP target
   * classification, avoiding a redundant concurrent CDP session attach/detach on agent tabs.
   */
  public async createOwnedPage<T extends OwnedInterceptorHandle>(
    createInterceptor: (page: Page) => T
  ): Promise<{ page: Page; interceptor: T }> {
    this.pendingAgentCreations += 1;
    try {
      const page = await this.context.newPage();
      const interceptor = createInterceptor(page);
      this.registerOwnedPage(page, interceptor);
      return { page, interceptor };
    } finally {
      this.pendingAgentCreations -= 1;
      if (this.pendingAgentCreations === 0 && this.deferredNewPages.length > 0) {
        const queued = this.deferredNewPages.splice(0, this.deferredNewPages.length);
        for (const candidate of queued) {
          if (!this.ownedPages.has(candidate) && !this.operatorPages.has(candidate)) {
            void this.handleNewContextPage(candidate);
          }
        }
      }
    }
  }

  public registerOwnedPage(page: Page, interceptor: OwnedInterceptorHandle): void {
    this.operatorPages.delete(page);
    const knownTargetId = this.pageTargetIds.get(page);
    if (knownTargetId) {
      this.operatorTargetIds.delete(knownTargetId);
      this.ownedTargetIds.set(knownTargetId, interceptor);
    }
    this.ownedPages.set(page, interceptor);
    void this.syncContextRoute();
  }

  public registerOwnedPageTarget(
    page: Page,
    interceptor: OwnedInterceptorHandle,
    targetId: string,
    mainFrameId?: string | null
  ): void {
    this.operatorPages.delete(page);
    this.operatorTargetIds.delete(targetId);
    this.bindPageTargetId(page, targetId);
    this.ownedTargetIds.set(targetId, interceptor);
    if (mainFrameId) {
      this.ownedFrameOwners.set(mainFrameId, interceptor);
    }
  }

  public unregisterOwnedPage(page: Page): void {
    const interceptor = this.ownedPages.get(page);
    this.ownedPages.delete(page);
    const targetId = this.pageTargetIds.get(page);
    if (targetId) {
      this.ownedTargetIds.delete(targetId);
    }
    if (interceptor) {
      for (const [frameId, owner] of this.ownedFrameOwners.entries()) {
        if (owner === interceptor) {
          this.ownedFrameOwners.delete(frameId);
        }
      }
    }
    void this.syncContextRoute();
  }

  /**
   * Install Playwright's context-wide catch-all route ONLY while at least one owned
   * agent tab requires Strict-Mode / Protected isolation. In normal Opt-Out mode, leave the
   * BrowserContext completely free of context-wide Fetch interception so Chrome loads subresources
   * and anti-bot challenges natively with zero CDP pausing.
   */
  public syncContextRoute(): Promise<void> {
    this.routeSyncChain = this.routeSyncChain
      .catch(() => {})
      .then(async () => {
        if (!this.installed) return;
        const needsStrictRoute = Array.from(this.ownedPages.values()).some((owner) =>
          owner.isStrictIsolationActive()
        );
        if (needsStrictRoute && !this.routeHandler) {
          const handler = async (route: Route) => {
            await this.handleContextRoute(route);
          };
          this.routeHandler = handler;
          await this.context.route("**/*", handler);
        } else if (!needsStrictRoute && this.routeHandler) {
          const handler = this.routeHandler;
          this.routeHandler = null;
          await this.context.unroute("**/*", handler).catch(() => {});
        }
      });
    return this.routeSyncChain;
  }

  public registerPopupOwner(popup: Page, owner: OwnedInterceptorHandle): void {
    this.operatorPages.delete(popup);
    const knownTargetId = this.pageTargetIds.get(popup);
    if (knownTargetId) {
      this.operatorTargetIds.delete(knownTargetId);
      this.popupTargetOwners.set(knownTargetId, owner);
    }
    this.popupOwners.set(popup, owner);
    if (!this.trackedPopups.has(popup)) {
      this.trackedPopups.add(popup);
      popup.once("close", () => {
        this.trackedPopups.delete(popup);
        const closedTargetId = this.pageTargetIds.get(popup);
        if (closedTargetId) {
          this.popupTargetOwners.delete(closedTargetId);
        }
      });
    }
  }

  public registerPopupTarget(
    popup: Page,
    owner: OwnedInterceptorHandle,
    targetId: string,
    mainFrameId?: string | null
  ): void {
    this.operatorPages.delete(popup);
    this.operatorTargetIds.delete(targetId);
    this.bindPageTargetId(popup, targetId);
    this.popupTargetOwners.set(targetId, owner);
    if (mainFrameId) {
      this.ownedFrameOwners.set(mainFrameId, owner);
      popup.once("close", () => {
        if (this.ownedFrameOwners.get(mainFrameId) === owner) {
          this.ownedFrameOwners.delete(mainFrameId);
        }
      });
    }
  }

  public async ensureInstalled(): Promise<void> {
    if (this.installed) {
      return;
    }
    if (this.installPromise) {
      return this.installPromise;
    }

    this.installPromise = this.installInternal();
    try {
      await this.installPromise;
    } finally {
      this.installPromise = null;
    }
  }

  public async uninstall(): Promise<void> {
    if (!this.installed) {
      return;
    }
    this.installed = false;

    // Close any agent popups still open (even if their opener closed earlier) before removing routes.
    const survivingPopups = Array.from(this.trackedPopups);
    this.trackedPopups.clear();
    await closePagesPreservingBrowser(this.context, survivingPopups);

    if (this.routeHandler) {
      await this.context.unroute("**/*", this.routeHandler).catch(() => {});
      this.routeHandler = null;
    }
    if (this.pageListener) {
      this.context.off("page", this.pageListener);
      this.pageListener = null;
    }

    this.downloadOwners.clear();
    await this.discovery.uninstall();

    this.deferredNewPages.length = 0;
    this.ownedPages.clear();
    this.assignedTargetIds.clear();
    this.ownedTargetIds.clear();
    this.ownedFrameOwners.clear();
    this.popupTargetOwners.clear();
    this.operatorTargetIds.clear();
    this.discovery.clearMetadata();
  }

  private async installInternal(): Promise<void> {
    await this.discovery.install();

    // On an unmanaged everyday browser, browser-level CDP target discovery is mandatory so we
    // can distinguish agent-owned pages/popups from the operator's personal tabs reliably.
    if (this.externalBrowser && !this.discovery.available) {
      this.downloadOwners.clear();
      await this.discovery.uninstall();
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Unable to establish safe personal-tab isolation on this external browser (CDP target discovery unavailable)."
      );
    }

    this.pageListener = (newPage: Page) => {
      if (this.pendingAgentCreations > 0 && isBlankUrl(newPage.url())) {
        this.deferredNewPages.push(newPage);
        return;
      }
      void this.handleNewContextPage(newPage);
    };
    this.context.on("page", this.pageListener);
    this.installed = true;
    await this.syncContextRoute();
  }

  private routeBrowserDownloadWillBegin(event: CdpDownloadWillBeginEvent): void {
    const frameOwner = event.frameId ? this.ownedFrameOwners.get(event.frameId) : undefined;
    if (frameOwner) {
      frameOwner.recordBrowserDownloadWillBegin(event);
      return;
    }
    for (const interceptor of this.ownedPages.values()) {
      if (interceptor.awaitingDownload || interceptor.isCorrelatingDownload) {
        interceptor.recordBrowserDownloadWillBegin(event);
      }
    }
  }

  private routeBrowserDownloadProgress(event: CdpDownloadProgressEvent): void {
    const guid = event.guid?.trim().toLowerCase();
    if (guid) this.downloadOwners.get(guid)?.recordBrowserDownloadProgress(event);
  }

  private bindPageTargetId(page: Page, targetId: string): void {
    if (page.isClosed()) {
      return;
    }
    const previous = this.pageTargetIds.get(page);
    if (previous === targetId && this.assignedTargetIds.has(targetId)) {
      return;
    }
    if (previous && previous !== targetId) {
      this.assignedTargetIds.delete(previous);
    }
    this.pageTargetIds.set(page, targetId);
    this.assignedTargetIds.add(targetId);
    if (!previous) {
      page.once("close", () => {
        const closedId = this.pageTargetIds.get(page);
        if (closedId) {
          this.assignedTargetIds.delete(closedId);
          this.operatorTargetIds.delete(closedId);
        }
      });
    }
  }

  /**
   * Mark a page as operator-owned only if it has not been claimed as an agent page or popup
   * while an async CDP target lookup was in flight.
   */
  private markOperatorPage(page: Page, targetId?: string): boolean {
    if (this.ownedPages.has(page) || this.popupOwners.has(page)) {
      return false;
    }
    if (targetId && (this.ownedTargetIds.has(targetId) || this.popupTargetOwners.has(targetId))) {
      return false;
    }
    this.operatorPages.add(page);
    if (targetId) {
      this.operatorTargetIds.add(targetId);
    }
    return true;
  }

  private async handleNewContextPage(newPage: Page): Promise<void> {
    if (this.ownedPages.has(newPage) || this.operatorPages.has(newPage)) {
      return;
    }

    const classification = await classifyPage(this.classifierCtx, newPage, null);
    // If `newPage` was registered as a directly owned agent tab while async classification ran,
    // never treat it as a popup of itself.
    if (this.ownedPages.has(newPage)) {
      return;
    }
    if (classification.kind === "operator") {
      return;
    }
    if (classification.kind === "agent") {
      if (classification.owner.page === newPage) {
        return;
      }
      this.registerPopupOwner(newPage, classification.owner);
      await classification.owner.enforcePopupPage(newPage);
      return;
    }

    // On an unmanaged everyday browser, NEVER close an unattributed page — only pages with
    // positive agent ownership (direct or DOM/CDP opener chain) are governed by agent policy.
    if (this.externalBrowser) {
      return;
    }

    // If client tabs are active and an unattributed non-operator popup opens to an external URL,
    // fail closed by closing it so `noopener` popups cannot escape policy.
    if (this.ownedPages.size > 0 && !isBlankUrl(newPage.url())) {
      const armedOwners = Array.from(this.ownedPages.values()).filter(
        (tab) => tab.awaitingDownload
      );
      if (armedOwners.length === 1) {
        armedOwners[0]!.evaluateRequest(newPage.url(), "document");
      }
      await newPage.close().catch(() => {});
    }
  }

  private async handleContextRoute(route: Route): Promise<void> {
    const request = route.request();
    const requestUrl = request.url();
    let isSubFrame = false;
    try {
      isSubFrame = request.frame().parentFrame() !== null;
    } catch {
      isSubFrame = false;
    }
    const rawResourceType = mapPlaywrightResourceType(request.resourceType());
    const resourceType =
      isSubFrame && rawResourceType === "document" ? "sub_frame" : rawResourceType;
    const reqPage = safeRoutePage(route);

    // Operator's own manual tabs are unrestricted so interactive login works normally.
    if (
      reqPage &&
      !this.ownedPages.has(reqPage) &&
      !this.popupOwners.has(reqPage) &&
      this.operatorPages.has(reqPage)
    ) {
      await route.continue().catch(() => {});
      return;
    }

    const refererHeader = request.headers()["referer"] ?? null;
    let classification: PageClassification;
    if (reqPage) {
      classification = await classifyPage(this.classifierCtx, reqPage, refererHeader);
    } else if (refererHeader && !this.externalBrowser) {
      // On a popup's very first document navigation in a managed profile, Playwright may not have
      // attached a Page yet. Attribute uniquely via Referer so policy-allowed same-origin/companion
      // popups can proceed while unapproved or ambiguous popups still abort fail-closed.
      // Never use Referer attribution on an external everyday browser where a personal tab may share an origin.
      const refererMatch = matchRefererOwner(this.classifierCtx, refererHeader);
      classification =
        refererMatch.kind === "matched"
          ? { kind: "agent", owner: refererMatch.owner }
          : { kind: "unknown" };
    } else {
      classification = { kind: "unknown" };
    }

    if (classification.kind === "operator") {
      await route.continue().catch(() => {});
      return;
    }

    const owner = classification.kind === "agent" ? classification.owner : null;

    if (!owner) {
      // On an unmanaged everyday browser, never block or close pages lacking positive agent ownership.
      if (this.externalBrowser || this.ownedPages.size === 0) {
        await route.continue().catch(() => {});
        return;
      }

      // Default-deny unattributed popups/subrequests while client tabs are active.
      // If a single client tab is actively awaiting a download capture, surface a blocked
      // top-level origin immediately (still aborting fail-closed) instead of hanging to timeout.
      if (resourceType === "document") {
        const armedOwners = Array.from(this.ownedPages.values()).filter(
          (tab) => tab.awaitingDownload
        );
        if (armedOwners.length === 1) {
          armedOwners[0]!.evaluateRequest(requestUrl, "document");
        }
      }
      await route.abort("blockedbyclient").catch(() => {});
      if (reqPage && !this.ownedPages.has(reqPage) && !reqPage.isClosed()) {
        await reqPage.close().catch(() => {});
      }
      return;
    }

    const parentUrl = !isSubFrame ? reqPage?.url() : undefined;
    const check = owner.evaluateRequest(requestUrl, resourceType, parentUrl);
    if (!check.allowed) {
      await route.abort("blockedbyclient").catch(() => {});
      if (reqPage && !this.ownedPages.has(reqPage) && !reqPage.isClosed()) {
        await reqPage.close().catch(() => {});
      }
      return;
    }

    // Arm popup CDP Fetch, worker initScript, and WebSocket guards BEFORE releasing the popup's
    // first HTTP request so 302 hops and page scripts never outrace guard attachment.
    if (reqPage && !this.ownedPages.has(reqPage)) {
      await owner.enforcePopupPage(reqPage);
      if (!owner.popupReady(reqPage)) {
        await route.abort("blockedbyclient").catch(() => {});
        return;
      }
    }

    // When a brand-new popup's first document request arrives before Playwright attaches a Page,
    // CDP Fetch is not yet armed on that target. Fetch with maxRedirects: 0 so a 3xx redirect
    // from an allowed origin can NEVER leak a single byte to an unapproved destination.
    if (!reqPage) {
      await this.handlePrePagePopupRoute(route, owner, requestUrl, resourceType, parentUrl);
      return;
    }

    await route.continue().catch(() => {});
  }

  private async handlePrePagePopupRoute(
    route: Route,
    owner: OwnedInterceptorHandle,
    requestUrl: string,
    resourceType: ReturnType<typeof mapPlaywrightResourceType>,
    parentUrl: string | undefined
  ): Promise<void> {
    const request = route.request();
    // A new popup has no Page for Fetch interception yet. Commit an inert document first,
    // then reload under the popup guards. Only the guarded navigation hits the server.
    // Let Chromium handle the real GET and its redirect chain, including Set-Cookie,
    // SameSite and repeated headers. Never replay a POST to bootstrap a popup.
    if (resourceType === "document" && request.method() === "GET") {
      await route
        .fulfill({
          contentType: "text/html",
          headers: { "cache-control": "no-store" },
          body: owner.popupBootstrap,
        })
        .catch(() => {});
      return;
    }
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 5000 });
      const status = response.status();
      const headers = response.headers();
      if (status >= 300 && status < 400) {
        const location = headers["location"];
        if (!location) {
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        let resolvedLocation: string;
        try {
          resolvedLocation = new URL(location, requestUrl).toString();
        } catch {
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        const hopCheck = owner.evaluateRequest(resolvedLocation, resourceType, parentUrl);
        if (!hopCheck.allowed) {
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        // Commit the popup on its allowed origin so CDP Fetch attaches before following the allowed hop.
        // Never turn a method-preserving redirect into a GET.
        if (status === 307 || status === 308) {
          await route.abort("blockedbyclient").catch(() => {});
          return;
        }
        const escapedTarget = JSON.stringify(resolvedLocation).replaceAll("<", "\\u003c");
        await route
          .fulfill({
            status: 200,
            contentType: "text/html; charset=utf-8",
            body: `<!doctype html><html><head><script>window.location.replace(${escapedTarget});</script></head><body></body></html>`,
          })
          .catch(() => {});
        return;
      }

      const headerEntries = Object.entries(headers).map(([name, value]) => ({ name, value }));
      if (isDownloadDocumentResponse(headerEntries) && !owner.awaitingDownload) {
        await route.abort("blockedbyclient").catch(() => {});
        return;
      }

      await route.fulfill({ response }).catch(() => {});
    } catch {
      await route.abort("blockedbyclient").catch(() => {});
    }
  }
}
