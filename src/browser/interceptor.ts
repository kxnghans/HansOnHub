import type { BrowserContext, CDPSession, Download, Page, Route } from "playwright-core";
import {
  parseWebSocketCanonicalOrigin,
  type BlockedOriginSummary,
  type IPolicyEvaluator,
  type IStateStore,
  type NetworkResourceType,
} from "../contracts";

const DEFAULT_MAX_BLOCKED_ORIGINS = 200;
const DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS = 30_000;

interface TrackedBlockedOrigin {
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes: Set<NetworkResourceType>;
  count: number;
  lastSeenAt: string;
}

/**
 * Canonicalize an http/https/ws/wss URL to its `http://` or `https://` origin.
 * Returns null for non-HTTP/WS schemes (data:, blob:, about:, javascript:, etc.) or credentials.
 */
export function canonicalizeCompanionOrigin(rawUrl: string): string | null {
  try {
    return parseWebSocketCanonicalOrigin(rawUrl);
  } catch {
    return null;
  }
}

/**
 * Bounded in-memory tracker of denied subresource/companion origins with rate-limited
 * minimal audit logging so chatty SPAs remain visible without flooding SQLite.
 */
export class BlockedOriginTracker {
  private readonly store?: IStateStore;
  private readonly maxEntries: number;
  private readonly auditCooldownMs: number;
  private readonly entries = new Map<string, TrackedBlockedOrigin>();
  private readonly lastAuditAtByKey = new Map<string, number>();

  constructor(options: {
    store?: IStateStore;
    maxEntries?: number;
    auditCooldownMs?: number;
  } = {}) {
    this.store = options.store;
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_BLOCKED_ORIGINS);
    this.auditCooldownMs = Math.max(
      0,
      options.auditCooldownMs ?? DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS
    );
  }

  public record(params: {
    clientId: string;
    profileId: string;
    requestUrl: string;
    resourceType: NetworkResourceType;
    nowMs?: number;
  }): BlockedOriginSummary | null {
    const origin = canonicalizeCompanionOrigin(params.requestUrl);
    if (!origin) {
      return null;
    }

    const nowMs = params.nowMs ?? Date.now();
    const lastSeenAt = new Date(nowMs).toISOString();
    const key = `${params.clientId}:${params.profileId}:${origin}`;
    const existing = this.entries.get(key);

    let entry: TrackedBlockedOrigin;
    if (existing) {
      // Refresh LRU position so recently hit companion origins stay at the front.
      this.entries.delete(key);
      existing.resourceTypes.add(params.resourceType);
      existing.count += 1;
      existing.lastSeenAt = lastSeenAt;
      entry = existing;
    } else {
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.entries.delete(oldestKey);
        this.lastAuditAtByKey.delete(oldestKey);
      }
      entry = {
        clientId: params.clientId,
        profileId: params.profileId,
        origin,
        resourceTypes: new Set([params.resourceType]),
        count: 1,
        lastSeenAt,
      };
    }

    this.entries.set(key, entry);
    this.maybeAppendAudit(key, params.clientId, params.profileId, origin, nowMs);

    return {
      clientId: entry.clientId,
      profileId: entry.profileId,
      origin: entry.origin,
      resourceTypes: Array.from(entry.resourceTypes),
      count: entry.count,
      lastSeenAt: entry.lastSeenAt,
    };
  }

  public list(filter?: { clientId?: string; profileId?: string }): BlockedOriginSummary[] {
    const results: BlockedOriginSummary[] = [];
    for (const entry of this.entries.values()) {
      if (filter?.clientId && entry.clientId !== filter.clientId) {
        continue;
      }
      if (filter?.profileId && entry.profileId !== filter.profileId) {
        continue;
      }
      results.push({
        clientId: entry.clientId,
        profileId: entry.profileId,
        origin: entry.origin,
        resourceTypes: Array.from(entry.resourceTypes),
        count: entry.count,
        lastSeenAt: entry.lastSeenAt,
      });
    }
    // Most recently observed blocked origins appear first.
    return results.reverse();
  }

  public clear(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    const hasFilter = Boolean(filter?.clientId || filter?.profileId || filter?.origin);
    if (!hasFilter) {
      this.entries.clear();
      this.lastAuditAtByKey.clear();
      return;
    }

    const normalizedOrigin = filter?.origin
      ? (canonicalizeCompanionOrigin(filter.origin) ?? filter.origin)
      : undefined;

    for (const [key, entry] of this.entries.entries()) {
      if (filter?.clientId && entry.clientId !== filter.clientId) {
        continue;
      }
      if (filter?.profileId && entry.profileId !== filter.profileId) {
        continue;
      }
      if (normalizedOrigin && entry.origin !== normalizedOrigin) {
        continue;
      }
      this.entries.delete(key);
      this.lastAuditAtByKey.delete(key);
    }
  }

  private maybeAppendAudit(
    key: string,
    clientId: string,
    profileId: string,
    origin: string,
    nowMs: number
  ): void {
    const lastAuditAt = this.lastAuditAtByKey.get(key);
    if (lastAuditAt !== undefined && nowMs - lastAuditAt < this.auditCooldownMs) {
      return;
    }

    if (this.lastAuditAtByKey.size >= this.maxEntries * 2 && !this.lastAuditAtByKey.has(key)) {
      const oldestAuditKey = this.lastAuditAtByKey.keys().next().value;
      if (oldestAuditKey !== undefined) {
        this.lastAuditAtByKey.delete(oldestAuditKey);
      }
    }
    this.lastAuditAtByKey.set(key, nowMs);

    if (this.store && typeof this.store.appendAudit === "function") {
      try {
        this.store.appendAudit({
          clientId,
          profileId,
          action: "network.subresource",
          origin,
          decision: "deny",
          reasonCode: "ORIGIN_NOT_ALLOWED",
        });
      } catch {
        // Keep network interception resilient if the audit sink is unavailable.
      }
    }
  }
}

/** Download listener for agent tabs: cancel immediately so nothing is written to disk. */
function cancelDownload(download: Download): void {
  void download.cancel().catch(() => {});
}

export interface BlockedRequestRecord {
  origin: string | null;
  reasonCode: string;
  resourceType: NetworkResourceType;
  timestamp: number;
}

/**
 * Normalize Playwright `Request.resourceType()` strings into our canonical
 * `NetworkResourceType` domain union.
 */
export function mapPlaywrightResourceType(rawType: string): NetworkResourceType {
  switch (rawType.toLowerCase()) {
    case "document":
      return "document";
    case "iframe":
    case "frame":
    case "sub_frame":
      return "sub_frame";
    case "stylesheet":
      return "stylesheet";
    case "script":
      return "script";
    case "image":
    case "imageset":
      return "image";
    case "font":
      return "font";
    case "xhr":
      return "xhr";
    case "fetch":
      return "fetch";
    case "websocket":
      return "websocket";
    case "eventsource":
      return "eventsource";
    case "media":
      return "media";
    case "ping":
    case "beacon":
      return "ping";
    default:
      return "other";
  }
}

/**
 * Normalize Chromium CDP `Network.ResourceType` strings into `NetworkResourceType`.
 * Subframe document navigations are identified via `frameId` when available.
 */
export function mapCdpResourceType(
  rawType: string | undefined,
  isSubFrame: boolean
): NetworkResourceType {
  if (!rawType) {
    return isSubFrame ? "sub_frame" : "other";
  }
  switch (rawType) {
    case "Document":
      return isSubFrame ? "sub_frame" : "document";
    case "Stylesheet":
      return "stylesheet";
    case "Script":
      return "script";
    case "Image":
      return "image";
    case "Font":
      return "font";
    case "XHR":
      return "xhr";
    case "Fetch":
      return "fetch";
    case "WebSocket":
      return "websocket";
    case "EventSource":
      return "eventsource";
    case "Media":
      return "media";
    case "Ping":
      return "ping";
    default:
      return "other";
  }
}

/**
 * Safely extract the `Page` associated with a Playwright `Route`, returning `null`
 * if the frame or page has already been detached.
 */
function safeRoutePage(route: Route): Page | null {
  try {
    return route.request().frame().page();
  } catch {
    return null;
  }
}

/**
 * Return `true` when a URL is an internal blank page that carries no external network origin.
 */
function isBlankUrl(url: string): boolean {
  return url === "" || url === "about:blank";
}

/**
 * Init script installed on every agent page and allowed popup. Runs before page scripts across
 * initial loads, redirects, cross-origin iframes, and `about:blank` iframes to lock out
 * Worker, SharedWorker, and ServiceWorker registration (whose scopes sit outside page WS guards)
 * with non-configurable, non-writable descriptors so page JS cannot restore them.
 */
async function installWorkerBlockInitScript(targetPage: Page): Promise<void> {
  await targetPage.addInitScript(() => {
    const deny = (name: string) =>
      function blockedWorker() {
        throw new DOMException(`${name} is blocked by HansOnHub policy`, "SecurityError");
      };
    for (const ctor of ["Worker", "SharedWorker"] as const) {
      if (ctor in globalThis) {
        Object.defineProperty(globalThis, ctor, {
          value: deny(ctor),
          writable: false,
          configurable: false,
        });
      }
    }
    const swProto = globalThis.ServiceWorkerContainer?.prototype;
    if (swProto) {
      Object.defineProperty(swProto, "register", {
        value: () =>
          Promise.reject(
            new DOMException("Service Worker registration blocked by HansOnHub policy", "SecurityError")
          ),
        writable: false,
        configurable: false,
      });
    }
  });
}

/**
 * Close a set of agent pages while keeping at least one tab open in the context so detached
 * Chromium processes (and their signed-in operator cookies) survive daemon restarts.
 */
async function closePagesPreservingBrowser(context: BrowserContext, pages: Page[]): Promise<void> {
  const openPages = pages.filter((item) => !item.isClosed());
  if (openPages.length === 0) {
    return;
  }

  const closingSet = new Set(openPages);
  const hasOtherPage = context.pages().some((item) => !closingSet.has(item));
  if (!hasOtherPage) {
    await context.newPage().catch(() => null);
  }

  await Promise.all(openPages.map((item) => item.close().catch(() => {})));
}

/**
 * CDP Fetch patterns for agent pages and popups: pause every request for default-deny origin
 * checks, and pause document responses solely to fail attachment/binary downloads per-page
 * (without setting context-wide download denial that would block operator downloads).
 */
const AGENT_FETCH_PATTERNS = [
  { urlPattern: "*", requestStage: "Request" as const },
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Response" as const },
];

interface PausedCdpFetchEvent {
  requestId: string;
  request: { url: string };
  resourceType?: string;
  frameId?: string;
  responseStatusCode?: number;
  responseErrorReason?: string;
  responseHeaders?: Array<{ name: string; value: string }>;
}

/** Return true when a document response carries download headers rather than a renderable page. */
function isDownloadDocumentResponse(headers: Array<{ name: string; value: string }> | undefined): boolean {
  if (!headers) {
    return false;
  }
  for (const item of headers) {
    const name = item.name.toLowerCase();
    if (name === "content-disposition" && /^\s*attachment\b/i.test(item.value)) {
      return true;
    }
    if (name === "content-type" && /^application\/octet-stream\b/i.test(item.value.trim())) {
      return true;
    }
  }
  return false;
}

/**
 * Per-page default-deny policy interceptor backed by Chromium CDP `Fetch.enable`.
 * Intercepting at the CDP Fetch layer catches HTTP 302/307 redirects, JS redirects,
 * subframes, and subresources BEFORE a single byte reaches an unapproved origin.
 */
export class PagePolicyInterceptor {
  public readonly profileId: string;
  public readonly clientId: string;
  public readonly page: Page;
  private readonly context: BrowserContext;
  private readonly policy: IPolicyEvaluator;
  private readonly coordinator: ContextPolicyCoordinator;
  private readonly blockedOrigins?: BlockedOriginTracker;
  private cdpSession: CDPSession | null = null;
  private mainFrameId: string | null = null;
  private attached = false;
  private lastBlocked: BlockedRequestRecord | null = null;
  private lastBlockedDocument: BlockedRequestRecord | null = null;
  private readonly popupSessions = new Set<CDPSession>();
  private readonly popupPages = new Set<Page>();
  private readonly guardedPopups = new WeakSet<Page>();
  private readonly inFlightPopups = new Map<Page, Promise<void>>();
  private popupListener: ((popup: Page) => void) | null = null;
  private closeListener: (() => void) | null = null;

  constructor(params: {
    profileId: string;
    clientId: string;
    page: Page;
    context: BrowserContext;
    policy: IPolicyEvaluator;
    coordinator: ContextPolicyCoordinator;
    blockedOrigins?: BlockedOriginTracker;
  }) {
    this.profileId = params.profileId;
    this.clientId = params.clientId;
    this.page = params.page;
    this.context = params.context;
    this.policy = params.policy;
    this.coordinator = params.coordinator;
    this.blockedOrigins = params.blockedOrigins;
  }

  public recordBlocked(record: BlockedRequestRecord): void {
    this.lastBlocked = record;
    if (record.resourceType === "document") {
      this.lastBlockedDocument = record;
    }
  }

  public getLastBlocked(): BlockedRequestRecord | null {
    return this.lastBlocked;
  }

  public getLastBlockedDocument(): BlockedRequestRecord | null {
    return this.lastBlockedDocument;
  }

  public clearLastBlocked(): void {
    this.lastBlocked = null;
    this.lastBlockedDocument = null;
  }

  /**
   * Ensure both context-level route interception (for newly created popups) and
   * page-level CDP `Fetch.enable` (for 302 redirects and frames) are active.
   */
  public async ensureAttached(): Promise<void> {
    if (this.attached && this.cdpSession) {
      return;
    }

    await this.coordinator.ensureInstalled();
    this.coordinator.registerOwnedPage(this.page, this);

    const session = await this.context.newCDPSession(this.page);
    this.cdpSession = session;

    // Identify the main frame ID so subframe Document fetches report `sub_frame`.
    try {
      const frameTree = await session.send("Page.getFrameTree");
      this.mainFrameId = frameTree.frameTree.frame.id;
    } catch {
      this.mainFrameId = null;
    }

    session.on("Fetch.requestPaused", (event) => {
      void this.handleCdpRequestPaused(session, event, this.mainFrameId);
    });

    await session.send("Fetch.enable", { patterns: AGENT_FETCH_PATTERNS });

    // Bypass Service Workers already registered by operator browsing so they cannot answer
    // agent-tab fetches, and lock out new Worker/SharedWorker/ServiceWorker creation across
    // redirects, cross-origin iframes, and about:blank iframes (fails closed if attach fails).
    await session.send("Network.setBypassServiceWorker", { bypass: true });
    await installWorkerBlockInitScript(this.page);

    // Cancel any remaining browser download triggered from this agent tab (e.g. `<a download>`)
    // without touching Chromium's context-wide download setting used by operator tabs.
    this.page.on("download", cancelDownload);

    // Enforce default-deny origin policy on WebSocket upgrades before connecting upstream.
    await this.page.routeWebSocket("**/*", (ws) => {
      const check = this.evaluateRequest(ws.url(), "websocket");
      if (!check.allowed) {
        void ws.close({ code: 1008, reason: "Origin not allowed" }).catch(() => {});
        return;
      }
      ws.connectToServer();
    });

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
    resourceType: NetworkResourceType
  ): { allowed: boolean; origin: string | null; reasonCode: string } {
    if (isBlankUrl(requestUrl)) {
      return { allowed: true, origin: null, reasonCode: "BLANK_ALLOWED" };
    }

    const decision = this.policy.evaluateNetworkRequest(
      this.clientId,
      this.profileId,
      requestUrl,
      resourceType
    );

    if (!decision.allowed) {
      this.recordBlocked({
        origin: decision.origin,
        reasonCode: decision.reasonCode,
        resourceType,
        timestamp: Date.now(),
      });
      if (resourceType !== "document") {
        this.blockedOrigins?.record({
          clientId: this.clientId,
          profileId: this.profileId,
          requestUrl,
          resourceType,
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
    if (popup.isClosed()) {
      return;
    }

    // Track immediately (before any await) so closing the opener also closes pending popups.
    this.popupPages.add(popup);
    if (!this.attached || this.page.isClosed()) {
      this.popupPages.delete(popup);
      await popup.close().catch(() => {});
      return;
    }

    if (this.guardedPopups.has(popup)) {
      return;
    }
    const pending = this.inFlightPopups.get(popup);
    if (pending) {
      return pending;
    }

    const guardPromise = this.enforcePopupPageInternal(popup).finally(() => {
      if (this.inFlightPopups.get(popup) === guardPromise) {
        this.inFlightPopups.delete(popup);
      }
    });
    this.inFlightPopups.set(popup, guardPromise);
    return guardPromise;
  }

  private async enforcePopupPageInternal(popup: Page): Promise<void> {
    if (popup.isClosed()) {
      this.popupPages.delete(popup);
      return;
    }

    const popupUrl = popup.url();
    if (!isBlankUrl(popupUrl)) {
      const check = this.evaluateRequest(popupUrl, "document");
      if (!check.allowed) {
        this.popupPages.delete(popup);
        await popup.close().catch(() => {});
        return;
      }
    }

    try {
      popup.on("download", cancelDownload);
      const popupSession = await this.context.newCDPSession(popup);
      this.popupSessions.add(popupSession);
      let popupMainFrameId: string | null = null;
      try {
        const tree = await popupSession.send("Page.getFrameTree");
        popupMainFrameId = tree.frameTree.frame.id;
      } catch {
        popupMainFrameId = null;
      }

      popupSession.on("Fetch.requestPaused", (event) => {
        void this.handleCdpRequestPaused(popupSession, event, popupMainFrameId, popup);
      });

      await popupSession.send("Fetch.enable", { patterns: AGENT_FETCH_PATTERNS });
      await popupSession.send("Network.setBypassServiceWorker", { bypass: true });
      await installWorkerBlockInitScript(popup);

      await popup.routeWebSocket("**/*", (ws) => {
        const check = this.evaluateRequest(ws.url(), "websocket");
        if (!check.allowed) {
          void ws.close({ code: 1008, reason: "Origin not allowed" }).catch(() => {});
          return;
        }
        ws.connectToServer();
      });

      this.guardedPopups.add(popup);

      popup.once("close", () => {
        this.popupPages.delete(popup);
        this.popupSessions.delete(popupSession);
        void popupSession.detach().catch(() => {});
      });

      // Re-check opener liveness after awaits so popups cannot outlive an opener that closed mid-attach.
      if (!this.attached || this.page.isClosed()) {
        this.popupPages.delete(popup);
        if (!popup.isClosed()) {
          await popup.close().catch(() => {});
        }
      }
    } catch {
      // Fail closed if any popup guard cannot attach while the popup is still open.
      this.popupPages.delete(popup);
      if (!popup.isClosed()) {
        await popup.close().catch(() => {});
      }
    }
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
    this.popupPages.clear();
    await closePagesPreservingBrowser(this.context, pagesToClose);
  }

  /**
   * Detach CDP Fetch handlers cleanly without closing the underlying page or browser.
   */
  public async detach(): Promise<void> {
    this.attached = false;
    this.page.off("download", cancelDownload);

    if (this.popupListener) {
      this.page.off("popup", this.popupListener);
      this.popupListener = null;
    }
    if (this.closeListener) {
      this.page.off("close", this.closeListener);
      this.closeListener = null;
    }

    const session = this.cdpSession;
    this.cdpSession = null;

    if (session) {
      await session.send("Fetch.disable").catch(() => {});
      await session.detach().catch(() => {});
    }

    const popups = Array.from(this.popupSessions);
    this.popupSessions.clear();
    await Promise.all(
      popups.map(async (popupSession) => {
        await popupSession.send("Fetch.disable").catch(() => {});
        await popupSession.detach().catch(() => {});
      })
    );
  }

  private async handleCdpRequestPaused(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    mainFrameId: string | null,
    closeOnBlockPage?: Page
  ): Promise<void> {
    // Response-stage pauses check document responses for download headers strictly on this page
    // and otherwise pass through untouched via Fetch.continueResponse (preserving OOPIFs & cookies).
    if (event.responseStatusCode !== undefined || event.responseErrorReason !== undefined) {
      try {
        if (
          event.responseErrorReason === undefined &&
          isDownloadDocumentResponse(event.responseHeaders)
        ) {
          await session.send("Fetch.failRequest", {
            requestId: event.requestId,
            errorReason: "BlockedByClient",
          });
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
    const check = this.evaluateRequest(event.request.url, resourceType);

    try {
      if (check.allowed) {
        await session.send("Fetch.continueRequest", { requestId: event.requestId });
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
}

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
  private readonly operatorPages = new WeakSet<Page>();
  private readonly ownedPages = new Map<Page, PagePolicyInterceptor>();
  private readonly popupOwners = new WeakMap<Page, PagePolicyInterceptor>();
  private readonly trackedPopups = new Set<Page>();
  private installed = false;
  private installPromise: Promise<void> | null = null;
  private routeHandler: ((route: Route) => Promise<void>) | null = null;
  private pageListener: ((page: Page) => void) | null = null;

  constructor(context: BrowserContext, policy: IPolicyEvaluator) {
    this.context = context;
    this.policy = policy;

    // Preserve pre-existing operator tabs so human sign-in flows remain unobstructed.
    for (const existingPage of context.pages()) {
      this.operatorPages.add(existingPage);
    }
  }

  public registerOwnedPage(page: Page, interceptor: PagePolicyInterceptor): void {
    this.operatorPages.delete(page);
    this.ownedPages.set(page, interceptor);
  }

  public unregisterOwnedPage(page: Page): void {
    this.ownedPages.delete(page);
  }

  public registerPopupOwner(popup: Page, owner: PagePolicyInterceptor): void {
    this.operatorPages.delete(popup);
    this.popupOwners.set(popup, owner);
    if (!this.trackedPopups.has(popup)) {
      this.trackedPopups.add(popup);
      popup.once("close", () => {
        this.trackedPopups.delete(popup);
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
    this.ownedPages.clear();
  }

  private async installInternal(): Promise<void> {
    this.routeHandler = async (route: Route) => {
      await this.handleContextRoute(route);
    };
    await this.context.route("**/*", this.routeHandler);

    this.pageListener = (newPage: Page) => {
      void this.handleNewContextPage(newPage);
    };
    this.context.on("page", this.pageListener);
    this.installed = true;
  }

  private async handleNewContextPage(newPage: Page): Promise<void> {
    if (this.ownedPages.has(newPage) || this.operatorPages.has(newPage)) {
      return;
    }

    const owner = await this.resolveOwnerForPage(newPage, null);
    if (owner) {
      this.registerPopupOwner(newPage, owner);
      await owner.enforcePopupPage(newPage);
      return;
    }

    // If client tabs are active and a non-operator popup opens to an external URL,
    // fail closed by closing it so `noopener` popups cannot escape policy.
    if (this.ownedPages.size > 0 && !isBlankUrl(newPage.url())) {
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
    const resourceType = isSubFrame && rawResourceType === "document" ? "sub_frame" : rawResourceType;
    const reqPage = safeRoutePage(route);

    // Operator's own manual tabs are unrestricted so interactive login works normally.
    if (reqPage && this.operatorPages.has(reqPage)) {
      await route.continue().catch(() => {});
      return;
    }

    const refererHeader = request.headers()["referer"] ?? null;
    const owner = reqPage ? await this.resolveOwnerForPage(reqPage, refererHeader) : null;

    if (!owner) {
      // No active client tabs at all -> allow operator-initiated browsing.
      if (this.ownedPages.size === 0) {
        await route.continue().catch(() => {});
        return;
      }

      // Default-deny unattributed popups/subrequests while client tabs are active.
      await route.abort("blockedbyclient").catch(() => {});
      if (reqPage && !this.ownedPages.has(reqPage) && !reqPage.isClosed()) {
        await reqPage.close().catch(() => {});
      }
      return;
    }

    const check = owner.evaluateRequest(requestUrl, resourceType);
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
      if (reqPage.isClosed()) {
        await route.abort("blockedbyclient").catch(() => {});
        return;
      }
    }

    await route.continue().catch(() => {});
  }

  /**
   * Resolve which client interceptor owns a page (direct tab, recorded popup,
   * DOM opener, or `Referer`-matched client tab for `rel="noopener"` popups).
   */
  private async resolveOwnerForPage(
    page: Page,
    referer: string | null
  ): Promise<PagePolicyInterceptor | null> {
    const direct = this.ownedPages.get(page);
    if (direct) {
      return direct;
    }

    const popupOwner = this.popupOwners.get(page);
    if (popupOwner) {
      return popupOwner;
    }

    const opener = await page.opener().catch(() => null);
    if (opener) {
      const openerOwner = this.ownedPages.get(opener) ?? this.popupOwners.get(opener);
      if (openerOwner) {
        this.registerPopupOwner(page, openerOwner);
        return openerOwner;
      }
    }

    if (referer) {
      const refererOrigin = this.policy.normalizeOrigin(referer);
      const exactMatches: PagePolicyInterceptor[] = [];
      const originMatches: PagePolicyInterceptor[] = [];

      for (const [ownedPage, interceptor] of this.ownedPages.entries()) {
        const ownedUrl = ownedPage.url();
        if (ownedUrl === referer) {
          exactMatches.push(interceptor);
        } else if (refererOrigin && this.policy.normalizeOrigin(ownedUrl) === refererOrigin) {
          originMatches.push(interceptor);
        }
      }

      const candidates = exactMatches.length > 0 ? exactMatches : originMatches;
      if (candidates.length > 0) {
        const distinctClientIds = new Set(candidates.map((item) => item.clientId));
        // Fail closed when multiple distinct clients share the same Referer origin/URL.
        if (distinctClientIds.size > 1) {
          return null;
        }
        const singleOwner = candidates[0] ?? null;
        if (singleOwner) {
          this.registerPopupOwner(page, singleOwner);
        }
        return singleOwner;
      }
    }

    return null;
  }
}
