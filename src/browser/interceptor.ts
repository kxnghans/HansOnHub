import { managedDownloadPath } from "./managed-downloads";
import path from "node:path";
import { Readable } from "node:stream";
import type { BrowserContext, CDPSession, Download, Page, Route, WebSocketRoute } from "playwright-core";
import {
  HansonError,
  parseWebSocketCanonicalOrigin,
  type BlockedOriginSummary,
  type IPolicyEvaluator,
  type IStateStore,
  type NetworkResourceType,
} from "../contracts";
import {
  DEFAULT_MAX_STAGING_FILE_BYTES,
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  type CapturedDownload,
} from "./staging";
import {
  attachWorkerTargetGuards,
  createWorkerBridgeToken,
  installAgentWorkerInitScript,
  type WorkerTargetGuardHandle,
} from "./worker-guard";

const DEFAULT_MAX_BLOCKED_ORIGINS = 200;
const DEFAULT_MAX_HIDDEN_TRACKERS = 100;
const DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS = 30_000;
const MAX_TRACKED_CDP_TARGETS = 2_000;
const MAX_OPENER_CHAIN_DEPTH = 16;
const CDP_TARGET_LOOKUP_TIMEOUT_MS = 1_000;

/**
 * Well-known ad, analytics, and telemetry tracker base domains.
 * Requests to these origins remain hard-blocked with zero network traffic,
 * and are silently omitted from BlockedOriginTracker so they never flood operator queues.
 */
const SILENT_TRACKER_SUFFIXES: readonly string[] = [
  "doubleclick.net",
  "google-analytics.com",
  "analytics.google.com",
  "googletagmanager.com",
  "googlesyndication.com",
  "googleadservices.com",
  "adservice.google.com",
  "facebook.net",
  "scorecardresearch.com",
  "quantserve.com",
  "hotjar.com",
  "clarity.ms",
  "segment.io",
  "segment.com",
  "mixpanel.com",
  "fullstory.com",
  "amplitude.com",
  "newrelic.com",
  "nr-data.net",
  "datadoghq.com",
  "sentry.io",
  "bugsnag.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "amazon-adsystem.com",
  "ads-twitter.com",
  "ogads-pa.clients6.google.com",
  "collector.github.com",
  "csp.withgoogle.com",
  "analytics.yahoo.com",
  "gemini.yahoo.com",
  "log.pinterest.com",
  "bat.bing.com",
  "snap.licdn.com",
  "stats.g.doubleclick.net",
  "cdn.usefathom.com",
  "cdn.heapanalytics.com",
  "api-js.mixpanel.com",
  "px.ads.linkedin.com",
  "browser-intake-datadoghq.com",
];

/** Return true when `originOrUrl` belongs to a known ad/analytics/telemetry tracker domain. */
export function isSilentTrackerOrigin(originOrUrl: string): boolean {
  let host: string;
  try {
    host = new URL(originOrUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return SILENT_TRACKER_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

interface CdpTargetMetadata {
  targetId: string;
  openerId?: string;
  openerFrameId?: string;
}

interface CdpTargetInfoEvent {
  targetInfo?: CdpTargetMetadata;
}

type PageClassification =
  | { kind: "agent"; owner: PagePolicyInterceptor }
  | { kind: "operator" }
  | { kind: "unknown" };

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
  private readonly ttl = 24 * 60 * 60 * 1000;
  private readonly clock: () => number;
  private readonly maxEntries: number;
  private readonly auditCooldownMs: number;
  private readonly entries = new Map<string, TrackedBlockedOrigin>();
  private readonly trackerEntries = new Map<string, TrackedBlockedOrigin>();
  private readonly lastAuditAtByKey = new Map<string, number>();

  constructor(options: {
    store?: IStateStore;
    maxEntries?: number;
    clock?: () => number;
    auditCooldownMs?: number;
  } = {}) {
    this.store = options.store;
    this.clock = options.clock ?? Date.now;
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_BLOCKED_ORIGINS);
    this.auditCooldownMs = Math.max(
      0,
      options.auditCooldownMs ?? DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS
    );
    const since = new Date(this.clock() - this.ttl).toISOString();
    for (const row of this.store?.loadBlocked?.(since).slice(-this.maxEntries) ?? []) {
      this.entries.set([row.clientId, row.profileId, row.origin].join(":"), {
        ...row, resourceTypes: new Set(row.resourceTypes),
      });
    }
  }

  public record(params: {
    clientId: string;
    profileId: string;
    requestUrl: string;
    resourceType: NetworkResourceType;
    nowMs?: number;
    isTracker?: boolean;
  }): BlockedOriginSummary | null {
    const origin = canonicalizeCompanionOrigin(params.requestUrl);
    if (!origin) {
      return null;
    }

    const isTracker = params.isTracker === true;
    const bucket = isTracker ? this.trackerEntries : this.entries;
    const cap = isTracker ? DEFAULT_MAX_HIDDEN_TRACKERS : this.maxEntries;

    const nowMs = params.nowMs ?? this.clock();
    const lastSeenAt = new Date(nowMs).toISOString();
    const key = `${params.clientId}:${params.profileId}:${origin}`;
    const existing = bucket.get(key);

    let entry: TrackedBlockedOrigin;
    if (existing) {
      // Refresh LRU position so recently hit companion origins stay at the front.
      bucket.delete(key);
      existing.resourceTypes.add(params.resourceType);
      existing.count += 1;
      existing.lastSeenAt = lastSeenAt;
      entry = existing;
    } else {
      while (bucket.size >= cap) {
        const oldestKey = bucket.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        bucket.delete(oldestKey);
        if (!isTracker) {
          this.lastAuditAtByKey.delete(oldestKey);
        }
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

    bucket.set(key, entry);
    if (!isTracker) {
      this.maybeAppendAudit(key, params.clientId, params.profileId, origin, nowMs);
    }

    const summary = {
      clientId: entry.clientId,
      profileId: entry.profileId,
      origin: entry.origin,
      resourceTypes: Array.from(entry.resourceTypes),
      count: entry.count,
      lastSeenAt: entry.lastSeenAt,
      ...(isTracker ? { isTracker: true } : {}),
    };
    if (!isTracker) this.store?.saveBlocked?.(summary, new Date(nowMs - this.ttl).toISOString(), this.maxEntries);
    return summary;
  }

  public list(filter?: {
    clientId?: string;
    profileId?: string;
    includeTrackers?: boolean;
  }): BlockedOriginSummary[] {
    const results: BlockedOriginSummary[] = [];
    const cutoff = this.clock() - this.ttl;
    const appendFrom = (map: Map<string, TrackedBlockedOrigin>, isTracker: boolean) => {
      for (const [key, entry] of map) {
        if (Date.parse(entry.lastSeenAt) < cutoff) {
          map.delete(key);
          this.lastAuditAtByKey.delete(key);
          if (!isTracker) this.store?.clearBlocked?.(entry);
          continue;
        }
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
          ...(isTracker ? { isTracker: true } : {}),
        });
      }
    };
    appendFrom(this.entries, false);
    if (filter?.includeTrackers) {
      appendFrom(this.trackerEntries, true);
    }
    // Most recently observed blocked origins appear first.
    return results.reverse();
  }

  public clear(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    const hasFilter = Boolean(filter?.clientId || filter?.profileId || filter?.origin);
    if (!hasFilter) {
      this.store?.clearBlocked?.();
      this.entries.clear();
      this.trackerEntries.clear();
      this.lastAuditAtByKey.clear();
      return;
    }

    const normalizedOrigin = filter?.origin
      ? (canonicalizeCompanionOrigin(filter.origin) ?? filter.origin)
      : undefined;

    this.store?.clearBlocked?.({ ...filter, origin: normalizedOrigin });
    for (const map of [this.entries, this.trackerEntries]) {
      for (const [key, entry] of map.entries()) {
        if (filter?.clientId && entry.clientId !== filter.clientId) {
          continue;
        }
        if (filter?.profileId && entry.profileId !== filter.profileId) {
          continue;
        }
        if (normalizedOrigin && entry.origin !== normalizedOrigin) {
          continue;
        }
        map.delete(key);
        this.lastAuditAtByKey.delete(key);
      }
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
 * Close a set of agent pages while keeping at least one tab open in the context so detached
 * Chromium processes (and their signed-in operator cookies) survive daemon restarts.
 */
async function forceClosePageWithCdpFallback(context: BrowserContext, page: Page): Promise<void> {
  if (page.isClosed()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const closed = await Promise.race([
      page.close().then(() => true, () => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 2500);
        timer.unref?.();
      }),
    ]);
    if (closed || page.isClosed()) return;
  } finally {
    clearTimeout(timer);
  }
  // Wedged renderer fallback: evict the target via CDP Target.closeTarget so an agent can
  // always self-heal and close its own hung tab without affecting sibling tabs or the browser.
  try {
    const cdp = await context.newCDPSession(page);
    try {
      const info = (await cdp.send("Target.getTargetInfo")) as { targetInfo?: { targetId?: string } };
      const targetId = info?.targetInfo?.targetId;
      if (targetId) {
        await cdp.send("Target.closeTarget", { targetId });
      }
    } finally {
      await cdp.detach().catch(() => {});
    }
  } catch {
    await page.close({ runBeforeUnload: false }).catch(() => {});
  }
}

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

  await Promise.all(openPages.map((item) => forceClosePageWithCdpFallback(context, item)));
}

/**
 * CDP Fetch patterns for agent pages and popups:
 * - Standard (Opt-Out / Allow) mode: pause Document Request navigations only so SSRF targets
 *   (`127.0.0.1`, private LAN, `file://`, `chrome://`) and explicitly Blocked sites are stopped
 *   without touching scripts, XHR/fetch, CSS, images, iframes, workers, or Cloudflare Turnstile.
 * - Download-capture armed (Standard mode): temporarily add Document Response interception while
 *   `capture_download` is actively capturing an attachment over CDP, then immediately disarm.
 * - Strict / Protected mode: full default-deny interception across all subresources plus
 *   Document Response interception.
 */
const STANDARD_AGENT_FETCH_PATTERNS = [
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Request" as const },
];
const DOWNLOAD_ARMED_FETCH_PATTERNS = [
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Request" as const },
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Response" as const },
];
const STRICT_AGENT_FETCH_PATTERNS = [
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

export type { CapturedDownload } from "./staging";

function findHeader(
  headers: Array<{ name: string; value: string }> | undefined,
  wanted: string
): string | undefined {
  return headers?.find((item) => item.name.toLowerCase() === wanted)?.value;
}

/** Derive a download filename from Content-Disposition, falling back to the URL's last segment. */
function parseDownloadFilename(
  headers: Array<{ name: string; value: string }> | undefined,
  url: string
): string {
  const disposition = findHeader(headers, "content-disposition") ?? "";
  const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim());
    } catch {
      // Fall through to the plain filename parameter.
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition);
  const plainName = (plain?.[1] ?? plain?.[2])?.trim();
  if (plainName) {
    return plainName;
  }
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "") || "download.bin";
  } catch {
    return "download.bin";
  }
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
type CdpFrameTreeNode = {
  frame: { id: string; url?: string; securityOrigin?: string };
  childFrames?: CdpFrameTreeNode[];
};

function findCanonicalFrameUrlInTree(
  node: CdpFrameTreeNode | undefined,
  frameId: string,
): string | undefined {
  if (!node) return undefined;
  if (node.frame.id === frameId) {
    const secOrigin = node.frame.securityOrigin?.trim();
    if (secOrigin === "null" || secOrigin === "://") {
      return undefined;
    }
    const rawUrl = node.frame.url?.trim();
    if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
      return rawUrl;
    }
    if (secOrigin && /^https?:\/\//i.test(secOrigin)) {
      return secOrigin;
    }
    return undefined;
  }
  for (const child of node.childFrames ?? []) {
    const found = findCanonicalFrameUrlInTree(child, frameId);
    if (found !== undefined) return found;
  }
  return undefined;
}

interface TrackedNativeDownload {
  guid: string;
  frameId: string;
  url: string;
  suggestedFilename: string;
  sourcePage: Page;
  captureEpoch: number;
  frameUrlPromise: Promise<string | undefined>;
  receivedBytes: number;
  totalBytes: number | null;
  state: "inProgress" | "completed" | "canceled";
  claimed: boolean;
  createdAt: number;
  maxBytes?: number;
  cancelFn?: () => void;
  listeners: Set<(progress: { receivedBytes: number; totalBytes: number | null }) => void>;
}

interface PendingDownloadCapture {
  resolve: (download: CapturedDownload) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  maxBytes: number;
  resolveMaxBytesForUrl?: (responseUrl: string) => number | null;
  captureEpoch: number;
  deadlineAt: number;
  aborted: boolean;
  onAbort?: (err: Error) => void;
}

const NATIVE_BEGIN_CORRELATION_WAIT_MS = 1500;
const NATIVE_FRAME_LOOKUP_TIMEOUT_MS = 1500;
const DOWNLOAD_GUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Extract the authoritative Chromium download GUID from Playwright's Download artifact initializer
 * (`<downloadsPath>/<guid>`). Returns `null` when unavailable or not a valid UUID so correlation
 * strictly fails closed instead of falling back to ambiguous (url, filename) heuristics.
 */
function extractAuthoritativeDownloadGuid(download: Download): string | null {
  const internal = download as unknown as {
    guid?: unknown;
    _artifact?: { _initializer?: { absolutePath?: unknown } };
  };
  if (typeof internal.guid === "string" && DOWNLOAD_GUID_RE.test(internal.guid.trim())) {
    return internal.guid.trim().toLowerCase();
  }
  const absPath = internal._artifact?._initializer?.absolutePath;
  if (typeof absPath !== "string" || absPath.trim().length === 0) {
    return null;
  }
  const base = path.basename(absPath.trim());
  return DOWNLOAD_GUID_RE.test(base) ? base.toLowerCase() : null;
}

export class PagePolicyInterceptor {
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
  private downloadCaptureArmed = false;
  private downloadCaptureEpoch = 0;
  private readonly correlatingCaptureEpochs = new Set<number>();
  private readonly bootstrapId = crypto.randomUUID();
  private activeDownloadCapture: PendingDownloadCapture | null = null;
  private readonly popupSessions = new Map<CDPSession, () => void>();
  private readonly frameSessions = new Map<string, { session: CDPSession; page: Page }>();
  private readonly popupPages = new Set<Page>();
  private readonly popupGuards = new WeakMap<Page, "pending" | "ready" | "failed">();
  private readonly inFlightPopups = new Map<Page, Promise<void>>();
  private popupListener: ((popup: Page) => void) | null = null;
  private closeListener: (() => void) | null = null;
  private readonly trackedNativeDownloads = new Map<string, TrackedNativeDownload>();
  private readonly nativeBeginWaiters = new Set<() => void>();

  private forgetDownload(guid: string): void {
    this.trackedNativeDownloads.delete(guid);
    this.coordinator.releaseDownload(guid, this);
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

  private recordCdpDownloadWillBegin(
    session: CDPSession,
    sourcePage: Page,
    event: { frameId?: string; guid?: string; url?: string; suggestedFilename?: string },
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
              frameId,
            ),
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
    if (!this.coordinator.registerDownload(guid, this)) return;
    this.trackedNativeDownloads.set(guid, tracked);
    for (const wake of this.nativeBeginWaiters) {
      wake();
    }
  }

  private handleCdpDownloadProgress(event: {
    guid?: string;
    receivedBytes?: number;
    totalBytes?: number;
    state?: string;
  }): void {
    const guid = typeof event.guid === "string" ? event.guid.trim().toLowerCase() : "";
    if (!guid) return;
    const tracked = this.trackedNativeDownloads.get(guid);
    if (!tracked) return;

    const receivedBytes =
      typeof event.receivedBytes === "number" && Number.isFinite(event.receivedBytes)
        ? Math.max(0, Math.floor(event.receivedBytes))
        : tracked.receivedBytes;
    const totalBytes =
      typeof event.totalBytes === "number" && Number.isSafeInteger(event.totalBytes) && event.totalBytes > 0
        ? event.totalBytes
        : tracked.totalBytes;
    tracked.receivedBytes = Math.max(tracked.receivedBytes, receivedBytes);
    tracked.totalBytes = totalBytes;
    if (event.state === "completed" || event.state === "canceled" || event.state === "inProgress") {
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

  private lookupTrackedByGuid(
    guid: string,
    dlUrl: string,
    dlName: string,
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

  public get isCorrelatingDownload(): boolean {
    return this.correlatingCaptureEpochs.size > 0;
  }

  public recordBrowserDownloadWillBegin(event: {
    frameId?: string;
    guid?: string;
    url?: string;
    suggestedFilename?: string;
  }): void {
    const frameId = typeof event.frameId === "string" ? event.frameId : "";
    if (!frameId) return;
    // Direct main-frame / popup-frame attribution (never spoof a popup download as opener `this.page`).
    const direct = this.frameSessions.get(frameId);
    if (direct) {
      this.recordCdpDownloadWillBegin(direct.session, direct.page, event);
      return;
    }
    // For subframes not in `frameSessions`, verify which owned session actually contains `frameId`
    // before recording (prevents attributing foreign operator downloads or wrong popups).
    if (!this.awaitingDownload && !this.isCorrelatingDownload) return;
    const candidates = Array.from(this.frameSessions.values());
    for (const candidate of candidates) {
      if (candidate.page.isClosed()) continue;
      void candidate.session
        .send("Page.getFrameTree")
        .then((res) => {
          const matchedUrl = findCanonicalFrameUrlInTree(
            (res as { frameTree?: CdpFrameTreeNode })?.frameTree,
            frameId,
          );
          if (matchedUrl !== undefined) {
            this.recordCdpDownloadWillBegin(candidate.session, candidate.page, event);
          }
        })
        .catch(() => {});
    }
  }

  public recordBrowserDownloadProgress(event: {
    guid?: string;
    receivedBytes?: number;
    totalBytes?: number;
    state?: string;
  }): void {
    this.handleCdpDownloadProgress(event);
  }

  private async correlateNativeDownload(
    download: Download,
    isAborted: () => boolean,
    signalAbortWaiters: Set<() => void>,
  ): Promise<{ tracked: TrackedNativeDownload | null; ambiguous: boolean }> {
    const guid = extractAuthoritativeDownloadGuid(download);
    if (!guid) {
      // Fail closed unconditionally when authoritative download GUID cannot be established.
      return { tracked: null, ambiguous: true };
    }
    const dlUrl = typeof download.url === "function" ? download.url() : "";
    const dlName = typeof download.suggestedFilename === "function" ? download.suggestedFilename() : "";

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

  private readonly handleDownload = (download: Download): void => {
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

      void this.correlateNativeDownload(
        download,
        () => pending.aborted,
        abortWaiters,
      )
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
            const remainingMs = Math.max(25, Math.min(NATIVE_FRAME_LOOKUP_TIMEOUT_MS, pending.deadlineAt - Date.now()));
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
              void tracked.frameUrlPromise.then((val) => finish(val), () => finish(undefined));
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
                  listener({ receivedBytes: tracked.receivedBytes, totalBytes: tracked.totalBytes });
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
  };

  private workerGuardHandle: WorkerTargetGuardHandle | null = null;
  private readonly popupWorkerGuards = new Map<CDPSession, WorkerTargetGuardHandle>();
  private readonly popupStrictStates = new WeakMap<CDPSession, boolean>();
  private strictIsolation = false;
  private strictSyncChain: Promise<void> = Promise.resolve();
  private pendingStrictUpgradeUrl: string | null = null;
  private readonly routedWebSockets = new WeakSet<Page>();

  private resolveStrictIsolation(targetUrl?: string): boolean {
    if (typeof this.policy.requiresStrictIsolation === "function") {
      let origin: string | undefined;
      const rawUrl = targetUrl ?? (this.page.isClosed() ? "" : this.page.url());
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            origin = parsed.origin;
          }
        } catch {
          // Ignore non-URL targets such as about:blank.
        }
      }
      return this.policy.requiresStrictIsolation(this.clientId, this.profileId, origin);
    }
    // Preserve strict allowlist isolation for mock policy evaluators that do not implement opt-out controls.
    return true;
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

  private activeFetchPatterns(strict = this.strictIsolation) {
    if (strict) return STRICT_AGENT_FETCH_PATTERNS;
    return this.downloadCaptureArmed ? DOWNLOAD_ARMED_FETCH_PATTERNS : STANDARD_AGENT_FETCH_PATTERNS;
  }

  private async attachStrictPageGuards(page: Page, session: CDPSession, isPopup: boolean): Promise<void> {
    const workerToken = createWorkerBridgeToken();
    await session.send("Network.setBypassServiceWorker", { bypass: true }).catch(() => {});
    const script = await installAgentWorkerInitScript(page, workerToken);
    const targets = await attachWorkerTargetGuards({
      session,
      ownerPage: page,
      token: workerToken,
      evaluateRequest: (url, type, parentUrl) => this.evaluateRequest(url, type, parentUrl),
    }).catch(async error => {
      await script?.dispose().catch(() => {});
      throw error;
    });
    const workerGuard = {
      cleanup: async () => {
        // Remove the strict prelude from future documents on this same tab.
        await script?.dispose().catch(() => {});
        await targets.cleanup();
      },
    };
    if (isPopup) {
      this.popupWorkerGuards.set(session, workerGuard);
    } else {
      this.workerGuardHandle = workerGuard;
    }

    // Playwright keeps the route for the page lifetime. Reuse its live policy
    // callback across toggles instead of stacking handlers on every upgrade.
    if (this.routedWebSockets.has(page)) return;
    const wsHandler = (ws: WebSocketRoute) => {
      const parentUrl = page.isClosed() ? undefined : page.url();
      const check = this.evaluateRequest(ws.url(), "websocket", parentUrl);
      if (!check.allowed) {
        void ws.close({ code: 1008, reason: "Origin not allowed" }).catch(() => {});
        return;
      }
      ws.connectToServer();
    };
    await page.routeWebSocket("**/*", wsHandler);
    this.routedWebSockets.add(page);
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
        await this.cdpSession.send("Network.setBypassServiceWorker", { bypass: false }).catch(() => {});
        this.strictIsolation = false;
      }
      await this.coordinator.syncContextRoute();
    };
    const next = this.strictSyncChain.then(run, run);
    this.strictSyncChain = next.catch(() => {});
    return next;
  }

  private async syncPopupStrictIsolation(popup: Page, popupSession: CDPSession, targetUrl?: string): Promise<void> {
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
        await popupSession.send("Network.setBypassServiceWorker", { bypass: false }).catch(() => {});
        this.popupStrictStates.set(popupSession, false);
      }
      await this.coordinator.syncContextRoute();
    };
    const next = this.strictSyncChain.then(run, run);
    this.strictSyncChain = next.catch(() => {});
    return next;
  }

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
    this.strictIsolation = this.resolveStrictIsolation();
    this.blockedOrigins = params.blockedOrigins;
    this.onPopupRegistered = params.onPopupRegistered;
    this.onPopupClosed = params.onPopupClosed;
  }

  public recordBlocked(record: BlockedRequestRecord): void {
    this.lastBlocked = record;
    if (record.resourceType === "document") {
      this.lastBlockedDocument = record;
      // A blocked top-level navigation to a real origin never emits a browser download event.
      // Ignore transient blank/internal scheme frames (origin === null) from closing popups.
      if (record.origin !== null && this.downloadCaptureArmed && this.activeDownloadCapture) {
        this.disarmDownloadCapture(new HansonError("ORIGIN_NOT_ALLOWED", "Download origin blocked", {
          origin: record.origin, reasonCode: record.reasonCode,
        }));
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
    resolveMaxBytesForUrl?: (responseUrl: string) => number | null,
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
    const ready=this.setDownloadCaptureArmed(true);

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
        Math.max(1, Math.floor(maxBytes ?? DEFAULT_MAX_STAGING_FILE_BYTES)),
      ),
      ...(resolveMaxBytesForUrl ? { resolveMaxBytesForUrl } : {}),
    };

    captureObj.timer = setTimeout(() => {
      const timeoutErr = new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Timed out waiting for the click to start a browser download",
        { reasonCode: "DOWNLOAD_TIMEOUT" },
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
          this.disarmDownloadCapture();
        } else if (captureObj.onAbort) {
          captureObj.onAbort(
            new HansonError("FORBIDDEN", "Download capture cancelled", {
              reasonCode: "DOWNLOAD_CANCELLED",
            }),
          );
        }
      },
    };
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
    const sessions = [this.cdpSession, ...this.popupSessions.keys()].filter(
      (s): s is CDPSession => s !== null,
    );
    const patterns = this.activeFetchPatterns();
    await Promise.all(
      sessions.map(async (session) => {
        await session.send("Network.setCacheDisabled", { cacheDisabled: armed }).catch(() => {});
        if (!this.strictIsolation) {
          await session.send("Fetch.enable", { patterns }).catch(() => {});
        }
      }),
    );
  }

  public get popupBootstrap(): string {
    return `<!doctype html><html id="${this.bootstrapId}"></html>`;
  }

  public get awaitingDownload(): boolean {
    return this.downloadCaptureArmed;
  }

  private disarmDownloadCapture(error = new HansonError("FORBIDDEN", "Download capture cancelled",
    { reasonCode: "DOWNLOAD_CANCELLED" })): void {
    this.setDownloadCaptureArmed(false);
    if (this.activeDownloadCapture) {
      const pending = this.activeDownloadCapture;
      this.activeDownloadCapture = null;
      this.purgeUnclaimedNativeDownloads(pending.captureEpoch);
      clearTimeout(pending.timer);
      pending.reject(error);
    }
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

  /**
   * Return currently open, policy-guarded popup pages owned by this client tab.
   */
  public popupReady(popup: Page): boolean {
    return this.attached && this.popupGuards.get(popup) === "ready" && this.popupPages.has(popup) && !popup.isClosed();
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
      this.recordCdpDownloadWillBegin(
        session,
        this.page,
        event as { frameId?: string; guid?: string; url?: string; suggestedFilename?: string },
      );
    });
    session.on("Page.downloadProgress", (event) => {
      this.handleCdpDownloadProgress(
        event as { guid?: string; receivedBytes?: number; totalBytes?: number; state?: string },
      );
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
      resourceType, parentUrl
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
    const deadline = new Promise<void>(resolve => {
      timer = setTimeout(() => {
        this.popupGuards.set(popup, "failed");
        void popup.close().catch(() => {});
        resolve();
      }, 5000);
      timer.unref?.();
    });
    const guardPromise = Promise.race([this.enforcePopupPageInternal(popup), deadline]).finally(() => {
      clearTimeout(timer);
      if (!this.popupReady(popup)) this.popupGuards.set(popup, "failed");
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
      const popupSession = await this.context.newCDPSession(popup);
      // Own the session before the first guard RPC. The page can disappear
      // during any await, including a failed Fetch.enable or target lookup.
      let registeredId: string | undefined;
      const release = () => {
        popup.off("download", this.handleDownload);
        popup.off("close", closed);
        this.popupPages.delete(popup);
        this.popupSessions.delete(popupSession);
      };
      const closed = () => {
        release();
        const guard = this.popupWorkerGuards.get(popupSession);
        this.popupWorkerGuards.delete(popupSession);
        for (const [fId, entry] of this.frameSessions.entries()) {
          if (entry.session === popupSession) this.frameSessions.delete(fId);
        }
        void Promise.resolve(guard?.cleanup()).catch(() => {}).finally(() => {
          void popupSession.detach().catch(() => {});
        });
        if (registeredId) this.onPopupClosed?.(registeredId, popup);
      };
      this.popupSessions.set(popupSession, release);
      popup.once("close", closed);
      popup.on("download", this.handleDownload);
      if (popup.isClosed()) return closed();
      if (!this.attached || this.page.isClosed() || this.popupGuards.get(popup) !== "pending") throw new Error("Opener detached");
      const [popupTreeRes, popupTargetRes] = await Promise.all([
        popupSession.send("Page.getFrameTree").catch(() => null),
        popupSession.send("Target.getTargetInfo").catch(() => null),
      ]);
      if (popup.isClosed()) return;
      if (!this.attached || this.page.isClosed() || this.popupGuards.get(popup) !== "pending") throw new Error("Opener detached");
      const popupMainFrameId = popupTreeRes?.frameTree.frame.id ?? null;
      if (popupMainFrameId) {
        this.frameSessions.set(popupMainFrameId, { session: popupSession, page: popup });
      }
      const popupTargetId = popupTargetRes?.targetInfo?.targetId;
      if (popupTargetId) {
        this.coordinator.registerPopupTarget(popup, this, popupTargetId, popupMainFrameId);
        this.onPopupRegistered?.(popupTargetId, popup);
        registeredId = popupTargetId;
      } else if (this.onPopupRegistered) {
        // Fail closed when ownership persistence is active so no surviving popup lacks a targetId.
        throw new Error("Popup CDP targetId could not be resolved");
      }

      popupSession.on("Fetch.requestPaused", (event) => {
        void this.handleCdpRequestPaused(popupSession, event, popupMainFrameId, popup);
      });
      popupSession.on("Page.downloadWillBegin", (event) => {
        this.recordCdpDownloadWillBegin(
          popupSession,
          popup,
          event as { frameId?: string; guid?: string; url?: string; suggestedFilename?: string },
        );
      });
      popupSession.on("Page.downloadProgress", (event) => {
        this.handleCdpDownloadProgress(
          event as { guid?: string; receivedBytes?: number; totalBytes?: number; state?: string },
        );
      });

      await popupSession.send("Page.enable").catch(() => {});
      const initialPopupUrl = popup.url();
      const popupStrict = this.resolveStrictIsolation(isBlankUrl(initialPopupUrl) ? undefined : initialPopupUrl);
      await popupSession.send("Fetch.enable", { patterns: this.activeFetchPatterns(popupStrict) });
      if (popupStrict) {
        await this.attachStrictPageGuards(popup, popupSession, true);
        this.popupStrictStates.set(popupSession, true);
      } else {
        this.popupStrictStates.set(popupSession, false);
        // Without context.route in standard mode, verify the popup's initial URL against Document policy
        // (blocking SSRF loopback/LAN or explicitly Blocked sites immediately).
        if (!isBlankUrl(initialPopupUrl) && !this.evaluateRequest(initialPopupUrl, "document").allowed) {
          throw new Error("Popup initial origin blocked by policy");
        }
      }

      if (!this.attached || this.page.isClosed() || popup.isClosed() || this.popupGuards.get(popup) !== "pending") {
        throw new Error("Popup guard expired");
      }
      this.popupGuards.set(popup, "ready");
      // Never hold the initial route on a renderer evaluation. Only reload our own
      // inert document, under Fetch interception, with the original OAuth URL intact.
      const reloadBootstrap = () => {
        const currentUrl = popup.url();
        if (isBlankUrl(currentUrl) || !this.popupReady(popup)) return false;
        void popup.evaluate(id => document.documentElement?.id === id, this.bootstrapId).then(bootstrap => {
          if (bootstrap && this.popupReady(popup) && popup.url() === currentUrl) {
            return popup.reload({ waitUntil: "commit", timeout: 5000 });
          }
        }).catch(() => {});
        return true;
      };
      if (!reloadBootstrap()) {
        const onCommit = () => {
          if (reloadBootstrap() || !this.popupReady(popup)) {
            popup.off("domcontentloaded", onCommit);
          }
        };
        popup.on("domcontentloaded", onCommit);
        popup.once("close", () => popup.off("domcontentloaded", onCommit));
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
    this.disarmDownloadCapture();
    for (const guid of this.trackedNativeDownloads.keys()) this.forgetDownload(guid);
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

  private async captureDownloadResponse(
    session: CDPSession,
    event: PausedCdpFetchEvent,
    sourcePage: Page = this.page,
  ): Promise<boolean> {
    const pending = this.activeDownloadCapture;
    const status = event.responseStatusCode ?? 0;
    if (!pending || !this.downloadCaptureArmed || status < 200 || status >= 300) {
      return false;
    }
    // Reject over-limit attachments immediately at header time so zero bytes enter Chromium's
    // download manager and repeated captures never stall waiting on a native download event.
    const declared = Number(findHeader(event.responseHeaders, "content-length"));
    // The response belongs to staging. Abort only the intercepted navigation so
    // Chromium preserves the original document and its existing element references.
    const retireNavigation = async () => {
      await session.send("Fetch.failRequest", {
        requestId: event.requestId, errorReason: "Aborted",
      }).catch(() => {});
      // An asynchronous transfer may finish after the next capture has armed.
      if (!this.downloadCaptureArmed) {
        await this.cdpSession?.send("Network.setCacheDisabled", { cacheDisabled: false }).catch(() => {});
        if (!this.strictIsolation) {
          await session.send("Fetch.enable", { patterns: STANDARD_AGENT_FETCH_PATTERNS }).catch(() => {});
        }
      }
    };
    const effectiveHeaderCap = pending.resolveMaxBytesForUrl
      ? pending.resolveMaxBytesForUrl(event.request.url)
      : pending.maxBytes;
    if (effectiveHeaderCap !== null && Number.isSafeInteger(declared) && declared > effectiveHeaderCap) {
      this.downloadCaptureArmed = false;
      clearTimeout(pending.timer);
      if (this.activeDownloadCapture === pending) {
        this.activeDownloadCapture = null;
      }
      await retireNavigation();
      pending.reject(this.downloadTooLarge(declared, effectiveHeaderCap, event.request.url));
      return true;
    }
    // Keep HTTP attachments out of Chromium's download manager. Its native handling
    // can suppress a second capture of the same link, even with the cache disabled.
    this.downloadCaptureArmed = false;
    const requestId = event.requestId;
    // Keep CDP backpressure all the way to the staging file, including unknown/compressed lengths.
    let stream: string | undefined;
    // Cancellation and staging cleanup must both wait for the same navigation to retire.
    let releasing: Promise<void> | undefined;
    const release = () => releasing ??= (async () => {
      if (stream) await session.send("IO.close", { handle: stream }).catch(() => {});
      await retireNavigation();
    })();
    try {
      const result = await session.send("Fetch.takeResponseBodyAsStream", { requestId });
      stream = result.stream;
      if (this.activeDownloadCapture !== pending) {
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
      if (this.activeDownloadCapture === pending) this.activeDownloadCapture = null;
    }
    return true;
  }

  private downloadTooLarge(bytes: number, maxBytes: number, responseUrl?: string): HansonError {
    let responseOrigin: string | undefined;
    if (responseUrl) {
      try {
        const parsed = new URL(responseUrl);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          responseOrigin = parsed.origin;
        }
      } catch {
        // Ignore unparseable response URLs.
      }
    }
    return new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
      reasonCode: "DOWNLOAD_TOO_LARGE",
      bytes,
      maxBytes,
      ...(responseOrigin ? { origin: responseOrigin } : {}),
    });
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
        const isDownload =
          event.responseErrorReason === undefined &&
          isDownloadDocumentResponse(event.responseHeaders);
        if (isDownload && !this.downloadCaptureArmed) {
          await session.send("Fetch.failRequest", {
            requestId: event.requestId,
            errorReason: "BlockedByClient",
          });
        } else if (
          isDownload &&
          (await this.captureDownloadResponse(session, event, closeOnBlockPage ?? this.page))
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
    const check = this.evaluateRequest(event.request.url, resourceType,
      !isSubFrame && event.frameId && mainFrameId ? (closeOnBlockPage ?? this.page).url() : undefined);

    try {
      if (check.allowed) {
        if (resourceType === "document" && !isSubFrame) {
          const isPopup = Boolean(closeOnBlockPage);
          const targetPage = closeOnBlockPage ?? this.page;
          const currentStrict = isPopup ? (this.popupStrictStates.get(session) ?? false) : this.strictIsolation;
          const desiredStrict = this.resolveStrictIsolation(event.request.url);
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
              void this.syncPopupStrictIsolation(targetPage, session, event.request.url).catch(() => {});
              if (closeOnBlockPage && !closeOnBlockPage.isClosed()) {
                await closeOnBlockPage.close().catch(() => {});
              }
            } else {
              this.pendingStrictUpgradeUrl = event.request.url;
              void this.syncStrictIsolation(event.request.url).catch(() => {});
            }
            return;
          }
          await session.send("Fetch.continueRequest", { requestId: event.requestId });
          if (!desiredStrict && currentStrict) {
            // Schedule downgrade after the navigation unwinds (failing safe/strict during the hop
            // without deadlocking Chromium's paused Fetch queue).
            if (isPopup) {
              void this.syncPopupStrictIsolation(targetPage, session, event.request.url).catch(() => {});
            } else {
              void this.syncStrictIsolation(event.request.url).catch(() => {});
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
  private readonly externalBrowser: boolean;
  private readonly operatorPages = new WeakSet<Page>();
  private readonly ownedPages = new Map<Page, PagePolicyInterceptor>();
  private readonly popupOwners = new WeakMap<Page, PagePolicyInterceptor>();
  private readonly trackedPopups = new Set<Page>();
  private readonly pageTargetIds = new WeakMap<Page, string>();
  private readonly assignedTargetIds = new Set<string>();
  private readonly ownedTargetIds = new Map<string, PagePolicyInterceptor>();
  private readonly downloadOwners = new Map<string, PagePolicyInterceptor>();

  public registerDownload(guid: string, owner: PagePolicyInterceptor): boolean {
    if (this.downloadOwners.has(guid)) return false;
    this.downloadOwners.set(guid, owner);
    return true;
  }

  public releaseDownload(guid: string, owner: PagePolicyInterceptor): void {
    if (this.downloadOwners.get(guid) === owner) this.downloadOwners.delete(guid);
  }

  private readonly ownedFrameOwners = new Map<string, PagePolicyInterceptor>();
  private readonly popupTargetOwners = new Map<string, PagePolicyInterceptor>();
  private readonly operatorTargetIds = new Set<string>();
  private readonly targetMetaById = new Map<string, CdpTargetMetadata>();
  private readonly pendingTargetLookups = new WeakMap<Page, Promise<CdpTargetMetadata | null>>();
  private browserCdpSession: CDPSession | null = null;
  private cdpDiscoveryAvailable = false;
  private discoverTargetsEnabled = false;
  private targetCreatedListener: ((event: CdpTargetInfoEvent) => void) | null = null;
  private targetInfoChangedListener: ((event: CdpTargetInfoEvent) => void) | null = null;
  private browserDownloadBeginListener: ((event: { frameId?: string; guid?: string; url?: string; suggestedFilename?: string }) => void) | null = null;
  private browserDownloadProgressListener: ((event: { guid?: string; receivedBytes?: number; totalBytes?: number; state?: string }) => void) | null = null;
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
    options?: { externalBrowser?: boolean },
  ) {
    this.context = context;
    this.policy = policy;
    this.externalBrowser = options?.externalBrowser === true;

    // Preserve pre-existing operator tabs so human sign-in flows remain unobstructed.
    for (const existingPage of context.pages()) {
      this.operatorPages.add(existingPage);
    }
  }

  /**
   * Create a new agent-owned tab and register it before `context.on("page")` runs CDP target
   * classification, avoiding a redundant concurrent CDP session attach/detach on agent tabs.
   */
  public async createOwnedPage(
    createInterceptor: (page: Page) => PagePolicyInterceptor
  ): Promise<{ page: Page; interceptor: PagePolicyInterceptor }> {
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

  public registerOwnedPage(page: Page, interceptor: PagePolicyInterceptor): void {
    this.operatorPages.delete(page);
    const knownTargetId = this.pageTargetIds.get(page);
    if (knownTargetId) {
      this.operatorTargetIds.delete(knownTargetId);
      this.ownedTargetIds.set(knownTargetId, interceptor);
    }
    this.ownedPages.set(page, interceptor);
    void this.syncContextRoute();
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

  public registerOwnedPageTarget(
    page: Page,
    interceptor: PagePolicyInterceptor,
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
          owner.isStrictIsolationActive(),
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

  public registerPopupOwner(popup: Page, owner: PagePolicyInterceptor): void {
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
    owner: PagePolicyInterceptor,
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
        if (this.ownedFrameOwners.get(mainFrameId) === owner) this.ownedFrameOwners.delete(mainFrameId);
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

    await this.uninstallBrowserCdpDiscovery();

    this.deferredNewPages.length = 0;
    this.ownedPages.clear();
    this.assignedTargetIds.clear();
    this.ownedTargetIds.clear();
    this.ownedFrameOwners.clear();
    this.popupTargetOwners.clear();
    this.operatorTargetIds.clear();
    this.targetMetaById.clear();
  }

  private async installInternal(): Promise<void> {
    await this.installBrowserCdpDiscovery();

    // On an unmanaged everyday browser, browser-level CDP target discovery is mandatory so we
    // can distinguish agent-owned pages/popups from the operator's personal tabs reliably.
    if (this.externalBrowser && !this.cdpDiscoveryAvailable) {
      await this.uninstallBrowserCdpDiscovery();
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Unable to establish safe personal-tab isolation on this external browser (CDP target discovery unavailable).",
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

  /**
   * Attach a browser-level CDP session for `Target.targetCreated` discovery so manually opened
   * operator tabs (no `openerId`/`openerFrameId`) can be distinguished from agent popups
   * (including `rel="noopener"` links). Falls back cleanly on mock contexts without CDP.
   */
  private async installBrowserCdpDiscovery(): Promise<void> {
    const browser = typeof this.context.browser === "function" ? this.context.browser() : null;
    if (!browser || typeof browser.newBrowserCDPSession !== "function") {
      this.cdpDiscoveryAvailable = false;
      return;
    }

    let session: CDPSession;
    try {
      session = await browser.newBrowserCDPSession();
    } catch {
      this.cdpDiscoveryAvailable = false;
      return;
    }

    this.browserCdpSession = session;
    this.targetCreatedListener = (event: CdpTargetInfoEvent) => {
      if (event.targetInfo?.targetId) {
        this.recordTargetMetadata(event.targetInfo);
      }
    };
    this.targetInfoChangedListener = (event: CdpTargetInfoEvent) => {
      if (event.targetInfo?.targetId) {
        this.recordTargetMetadata(event.targetInfo);
      }
    };
    this.browserDownloadBeginListener = (event) => {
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
    };
    this.browserDownloadProgressListener = (event) => {
      const guid = event.guid?.trim().toLowerCase();
      if (guid) this.downloadOwners.get(guid)?.recordBrowserDownloadProgress(event);
    };

    session.on("Target.targetCreated", this.targetCreatedListener);
    session.on("Target.targetInfoChanged", this.targetInfoChangedListener);
    session.on("Browser.downloadWillBegin", this.browserDownloadBeginListener as never);
    session.on("Browser.downloadProgress", this.browserDownloadProgressListener as never);
    const downloadPath = !this.externalBrowser && managedDownloadPath(browser);
    if (downloadPath) {
      // Chromium enables events per CDP session. Keep Page telemetry as a fallback.
      await session.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName", eventsEnabled: true, downloadPath,
      }).catch(() => {});
    }

    try {
      await session.send("Target.setDiscoverTargets", { discover: true });
      this.discoverTargetsEnabled = true;
      this.cdpDiscoveryAvailable = true;
    } catch {
      // Fallback to one-shot Target.getTargets when continuous target discovery is unavailable.
      try {
        const snapshot = await session.send("Target.getTargets");
        for (const info of snapshot.targetInfos) {
          if (info.targetId) {
            this.recordTargetMetadata(info);
          }
        }
        this.discoverTargetsEnabled = false;
        this.cdpDiscoveryAvailable = true;
      } catch {
        await this.uninstallBrowserCdpDiscovery();
        return;
      }
    }

    // Seed target IDs for pre-existing operator tabs so operator OAuth popups stay unrestricted.
    for (const existingPage of this.context.pages()) {
      if (this.operatorPages.has(existingPage) && !this.ownedPages.has(existingPage)) {
        const meta = await this.getPageTargetMetadata(existingPage);
        if (meta && !this.ownedPages.has(existingPage) && !this.ownedTargetIds.has(meta.targetId)) {
          this.operatorTargetIds.add(meta.targetId);
        }
      }
    }
  }

  private async uninstallBrowserCdpDiscovery(): Promise<void> {
    const session = this.browserCdpSession;
    const wasDiscovering = this.discoverTargetsEnabled;
    this.browserCdpSession = null;
    this.downloadOwners.clear();
    this.cdpDiscoveryAvailable = false;
    this.discoverTargetsEnabled = false;

    if (!session) {
      return;
    }

    if (this.targetCreatedListener) {
      session.off("Target.targetCreated", this.targetCreatedListener);
      this.targetCreatedListener = null;
    }
    if (this.targetInfoChangedListener) {
      session.off("Target.targetInfoChanged", this.targetInfoChangedListener);
      this.targetInfoChangedListener = null;
    }
    if (this.browserDownloadBeginListener) {
      session.off("Browser.downloadWillBegin", this.browserDownloadBeginListener as never);
      this.browserDownloadBeginListener = null;
    }
    if (this.browserDownloadProgressListener) {
      session.off("Browser.downloadProgress", this.browserDownloadProgressListener as never);
      this.browserDownloadProgressListener = null;
    }

    if (wasDiscovering) {
      await session.send("Target.setDiscoverTargets", { discover: false }).catch(() => {});
    }
    await session.detach().catch(() => {});
  }

  /**
   * Merge and store CDP target opener metadata while preserving any creation-time opener fields.
   */
  private recordTargetMetadata(info: CdpTargetMetadata): CdpTargetMetadata {
    const existing = this.targetMetaById.get(info.targetId);
    const merged: CdpTargetMetadata = {
      targetId: info.targetId,
      openerId: info.openerId ?? existing?.openerId,
      openerFrameId: info.openerFrameId ?? existing?.openerFrameId,
    };

    if (!existing && this.targetMetaById.size >= MAX_TRACKED_CDP_TARGETS) {
      const oldestKey = this.targetMetaById.keys().next().value;
      if (oldestKey !== undefined) {
        this.targetMetaById.delete(oldestKey);
      }
    }

    this.targetMetaById.set(info.targetId, merged);
    return merged;
  }

  /**
   * Look up and cache a page's CDP target metadata (`targetId`, `openerId`, `openerFrameId`).
   * Deduplicates concurrent lookups between `context.on("page")` and `context.route`.
   */
  private async getPageTargetMetadata(page: Page): Promise<CdpTargetMetadata | null> {
    const cachedTargetId = this.pageTargetIds.get(page);
    if (cachedTargetId) {
      const cachedMeta = this.targetMetaById.get(cachedTargetId);
      if (cachedMeta) {
        return cachedMeta;
      }
    }

    const pending = this.pendingTargetLookups.get(page);
    if (pending) {
      return pending;
    }

    const lookupPromise = this.fetchPageTargetMetadata(page).finally(() => {
      if (this.pendingTargetLookups.get(page) === lookupPromise) {
        this.pendingTargetLookups.delete(page);
      }
    });
    this.pendingTargetLookups.set(page, lookupPromise);
    return lookupPromise;
  }

  private async fetchPageTargetMetadata(page: Page): Promise<CdpTargetMetadata | null> {
    if (page.isClosed()) {
      return null;
    }

    // Fast path: resolve via the browser-level CDP session (`Target.getTargets`) so we never
    // stall `context.newCDPSession(page)` while `context.route` is pausing a brand-new tab's
    // initial navigation on Linux/macOS Chromium.
    if (this.browserCdpSession) {
      try {
        const snapshot = await this.browserCdpSession.send("Target.getTargets");
        if (page.isClosed()) {
          return null;
        }
        const unassignedPages: Array<{ targetId: string; url: string }> = [];
        for (const item of snapshot.targetInfos) {
          if (!item.targetId) {
            continue;
          }
          this.recordTargetMetadata(item);
          if (
            item.type === "page" &&
            !item.url.startsWith("devtools://") &&
            !item.url.startsWith("chrome-extension://") &&
            !this.assignedTargetIds.has(item.targetId) &&
            !this.ownedTargetIds.has(item.targetId) &&
            !this.popupTargetOwners.has(item.targetId) &&
            !this.operatorTargetIds.has(item.targetId)
          ) {
            unassignedPages.push({ targetId: item.targetId, url: item.url });
          }
        }

        // If this page already has a bound targetId (for example after targetMetaById LRU
        // eviction), return its refreshed metadata directly instead of matching another tab.
        const knownId = this.pageTargetIds.get(page);
        if (knownId) {
          const refreshedKnown = this.targetMetaById.get(knownId);
          if (refreshedKnown) {
            return refreshedKnown;
          }
        }

        let matchedTargetId: string | null = null;
        if (unassignedPages.length === 1) {
          matchedTargetId = unassignedPages[0]!.targetId;
        } else if (unassignedPages.length > 1) {
          const pageUrl = page.url();
          if (!isBlankUrl(pageUrl)) {
            const urlMatches = unassignedPages.filter((candidate) => candidate.url === pageUrl);
            if (urlMatches.length === 1) {
              matchedTargetId = urlMatches[0]!.targetId;
            }
          }
        }

        if (matchedTargetId) {
          const matchedMeta = this.targetMetaById.get(matchedTargetId);
          if (matchedMeta) {
            this.bindPageTargetId(page, matchedTargetId);
            return matchedMeta;
          }
        }
      } catch {
        // Fall through to per-page CDP lookup below.
      }
    }

    if (typeof this.context.newCDPSession !== "function") {
      return null;
    }

    let timedOut = false;
    let tempSession: CDPSession | null = null;
    const lookup = (async (): Promise<CdpTargetMetadata | null> => {
      try {
        const session = await this.context.newCDPSession(page);
        if (timedOut) {
          void session.detach().catch(() => {});
          return null;
        }
        tempSession = session;
        const response = await session.send("Target.getTargetInfo");
        const targetInfo = response?.targetInfo;
        if (!targetInfo?.targetId) {
          return null;
        }

        this.bindPageTargetId(page, targetInfo.targetId);
        let merged = this.recordTargetMetadata({
          targetId: targetInfo.targetId,
          openerId: targetInfo.openerId,
          openerFrameId: targetInfo.openerFrameId,
        });

        // When continuous target discovery is off, refresh via Target.getTargets if opener info is absent.
        if (
          !merged.openerId &&
          !merged.openerFrameId &&
          !this.discoverTargetsEnabled &&
          this.browserCdpSession
        ) {
          try {
            const snapshot = await this.browserCdpSession.send("Target.getTargets");
            for (const item of snapshot.targetInfos) {
              if (item.targetId) {
                this.recordTargetMetadata(item);
              }
            }
            merged = this.targetMetaById.get(targetInfo.targetId) ?? merged;
          } catch {
            // Keep Target.getTargetInfo result if Target.getTargets fails.
          }
        }

        return merged;
      } catch {
        return null;
      } finally {
        if (tempSession) {
          const toDetach = tempSession;
          tempSession = null;
          if (timedOut) {
            void toDetach.detach().catch(() => {});
          } else {
            await toDetach.detach().catch(() => {});
          }
        }
      }
    })();

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        lookup,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, CDP_TARGET_LOOKUP_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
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

    const classification = await this.classifyPage(newPage, null);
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
      const armedOwners = Array.from(this.ownedPages.values()).filter((tab) => tab.awaitingDownload);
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
    const resourceType = isSubFrame && rawResourceType === "document" ? "sub_frame" : rawResourceType;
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
      classification = await this.classifyPage(reqPage, refererHeader);
    } else if (refererHeader && !this.externalBrowser) {
      // On a popup's very first document navigation in a managed profile, Playwright may not have
      // attached a Page yet. Attribute uniquely via Referer so policy-allowed same-origin/companion
      // popups can proceed while unapproved or ambiguous popups still abort fail-closed.
      // Never use Referer attribution on an external everyday browser where a personal tab may share an origin.
      const refererMatch = this.matchRefererOwner(refererHeader);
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
        const armedOwners = Array.from(this.ownedPages.values()).filter((tab) => tab.awaitingDownload);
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
      // A new popup has no Page for Fetch interception yet. Commit an inert document first,
      // then reload under the popup guards. Only the guarded navigation hits the server.
      // Let Chromium handle the real GET and its redirect chain, including Set-Cookie,
      // SameSite and repeated headers. Never replay a POST to bootstrap a popup.
      if (resourceType === "document" && request.method() === "GET") {
        await route.fulfill({
          contentType: "text/html", headers: { "cache-control": "no-store" },
          body: owner.popupBootstrap,
        }).catch(() => {});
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
      return;
    }

    await route.continue().catch(() => {});
  }

  /**
   * Classify a page as an agent-owned tab/popup, a genuinely user-initiated operator tab,
   * or unknown (fail-closed) by combining direct ownership, DOM opener chains, browser-level
   * CDP `openerId`/`openerFrameId` chains, and `Referer` fallback matching.
   */
  private async classifyPage(page: Page, referer: string | null): Promise<PageClassification> {
    const direct = this.ownedPages.get(page);
    if (direct) {
      return { kind: "agent", owner: direct };
    }

    const popupOwner = this.popupOwners.get(page);
    if (popupOwner) {
      return { kind: "agent", owner: popupOwner };
    }

    if (this.operatorPages.has(page)) {
      return { kind: "operator" };
    }

    // 1. Walk Playwright DOM opener chain when `window.opener` is intact.
    let hasDomOpener = false;
    let domOpenerIsOperator = false;
    const visitedPages = new Set<Page>([page]);
    let domCursor = await page.opener().catch(() => null);
    for (let depth = 0; domCursor && depth < MAX_OPENER_CHAIN_DEPTH; depth += 1) {
      hasDomOpener = true;
      const openerOwner = this.ownedPages.get(domCursor) ?? this.popupOwners.get(domCursor);
      if (openerOwner) {
        this.registerPopupOwner(page, openerOwner);
        return { kind: "agent", owner: openerOwner };
      }
      if (this.operatorPages.has(domCursor)) {
        domOpenerIsOperator = true;
        break;
      }
      if (visitedPages.has(domCursor)) {
        break;
      }
      visitedPages.add(domCursor);
      domCursor = await domCursor.opener().catch(() => null);
    }

    // Re-check direct ownership in case an agent tab was registered during `page.opener()`.
    const postDomOwner = this.ownedPages.get(page) ?? this.popupOwners.get(page);
    if (postDomOwner) {
      return { kind: "agent", owner: postDomOwner };
    }

    // 2. Inspect browser-level CDP target metadata (`openerId` / `openerFrameId`).
    let meta: CdpTargetMetadata | null = null;
    let hasCdpOpener = false;
    let cdpOpenerIsOperator = false;

    if (this.cdpDiscoveryAvailable) {
      meta = await this.getPageTargetMetadata(page);

      // Re-check direct ownership after async CDP lookup so newly created agent tabs cannot leak.
      const postCdpOwner = this.ownedPages.get(page) ?? this.popupOwners.get(page);
      if (postCdpOwner) {
        return { kind: "agent", owner: postCdpOwner };
      }

      if (meta) {
        const directTargetOwner =
          this.ownedTargetIds.get(meta.targetId) ?? this.popupTargetOwners.get(meta.targetId);
        if (directTargetOwner) {
          this.registerPopupOwner(page, directTargetOwner);
          return { kind: "agent", owner: directTargetOwner };
        }

        hasCdpOpener = Boolean(meta.openerId || meta.openerFrameId);
        const visitedTargets = new Set<string>([meta.targetId]);
        let currentOpenerId = meta.openerId;
        let currentOpenerFrameId = meta.openerFrameId;

        for (let depth = 0; depth < MAX_OPENER_CHAIN_DEPTH; depth += 1) {
          if (!currentOpenerId && !currentOpenerFrameId) {
            break;
          }

          if (currentOpenerId) {
            const targetOwner =
              this.ownedTargetIds.get(currentOpenerId) ??
              this.popupTargetOwners.get(currentOpenerId);
            if (targetOwner) {
              this.registerPopupOwner(page, targetOwner);
              this.registerPopupTarget(page, targetOwner, meta.targetId);
              return { kind: "agent", owner: targetOwner };
            }
            if (this.operatorTargetIds.has(currentOpenerId)) {
              cdpOpenerIsOperator = true;
              break;
            }
          }

          if (currentOpenerFrameId) {
            const frameOwner = this.ownedFrameOwners.get(currentOpenerFrameId);
            if (frameOwner) {
              this.registerPopupOwner(page, frameOwner);
              this.registerPopupTarget(page, frameOwner, meta.targetId);
              return { kind: "agent", owner: frameOwner };
            }
          }

          if (!currentOpenerId || visitedTargets.has(currentOpenerId)) {
            break;
          }
          visitedTargets.add(currentOpenerId);
          const parentMeta = this.targetMetaById.get(currentOpenerId);
          currentOpenerId = parentMeta?.openerId;
          currentOpenerFrameId = parentMeta?.openerFrameId;
        }

        if (cdpOpenerIsOperator) {
          if (this.markOperatorPage(page, meta.targetId)) {
            return { kind: "operator" };
          }
          const racedOwner = this.ownedPages.get(page) ?? this.popupOwners.get(page);
          return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
        }
      }
    }

    // 3. Fallback `Referer` matching for `rel="noopener"` popups in managed profiles when CDP did
    //    not match an owner. Disabled on external everyday browsers so a personal tab visiting the
    //    same origin as an active agent can never be misattributed and closed.
    if (referer && !this.externalBrowser) {
      const refererMatch = this.matchRefererOwner(referer);
      if (refererMatch.kind === "ambiguous") {
        // Fail closed when multiple distinct clients share the same Referer origin/URL.
        return { kind: "unknown" };
      }
      if (refererMatch.kind === "matched") {
        this.registerPopupOwner(page, refererMatch.owner);
        if (meta?.targetId) {
          this.registerPopupTarget(page, refererMatch.owner, meta.targetId);
        }
        return { kind: "agent", owner: refererMatch.owner };
      }
    }

    // 4. Promote genuinely user-initiated manual tabs (verified via CDP to have no opener
    //    and no agent-matching Referer) or popups opened by known operator tabs.
    if (domOpenerIsOperator) {
      if (this.markOperatorPage(page, meta?.targetId)) {
        return { kind: "operator" };
      }
      const racedOwner = this.ownedPages.get(page) ?? this.popupOwners.get(page);
      return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
    }

    if (this.cdpDiscoveryAvailable && meta !== null && !hasCdpOpener && !hasDomOpener) {
      if (this.markOperatorPage(page, meta.targetId)) {
        return { kind: "operator" };
      }
      const racedOwner = this.ownedPages.get(page) ?? this.popupOwners.get(page);
      return racedOwner ? { kind: "agent", owner: racedOwner } : { kind: "unknown" };
    }

    return { kind: "unknown" };
  }

  /**
   * Match an HTTP `Referer` header against active agent tabs (and tracked agent popups).
   * Returns `"ambiguous"` if multiple distinct clients share the same origin/URL.
   */
  private matchRefererOwner(
    referer: string
  ):
    | { kind: "matched"; owner: PagePolicyInterceptor }
    | { kind: "ambiguous" }
    | { kind: "none" } {
    const refererOrigin = this.policy.normalizeOrigin(referer);
    const exactMatches: PagePolicyInterceptor[] = [];
    const originMatches: PagePolicyInterceptor[] = [];

    const checkCandidate = (candidatePage: Page, interceptor: PagePolicyInterceptor): void => {
      const candidateUrl = candidatePage.url();
      if (candidateUrl === referer) {
        exactMatches.push(interceptor);
      } else if (refererOrigin && this.policy.normalizeOrigin(candidateUrl) === refererOrigin) {
        originMatches.push(interceptor);
      }
    };

    for (const [ownedPage, interceptor] of this.ownedPages.entries()) {
      checkCandidate(ownedPage, interceptor);
    }
    for (const popupPage of this.trackedPopups) {
      const popupInterceptor = this.popupOwners.get(popupPage);
      if (popupInterceptor) {
        checkCandidate(popupPage, popupInterceptor);
      }
    }

    const candidates = exactMatches.length > 0 ? exactMatches : originMatches;
    if (candidates.length === 0) {
      return { kind: "none" };
    }

    const distinctClientIds = new Set(candidates.map((item) => item.clientId));
    if (distinctClientIds.size > 1) {
      return { kind: "ambiguous" };
    }
    const singleOwner = candidates[0];
    return singleOwner ? { kind: "matched", owner: singleOwner } : { kind: "none" };
  }
}
