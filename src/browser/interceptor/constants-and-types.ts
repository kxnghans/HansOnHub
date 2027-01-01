import type { CDPSession, Page } from "playwright-core";
import type { NetworkResourceType } from "../../contracts";
import type { CapturedDownload } from "../staging";

export const DEFAULT_MAX_BLOCKED_ORIGINS = 200;
export const DEFAULT_MAX_HIDDEN_TRACKERS = 100;
export const DEFAULT_SUBRESOURCE_AUDIT_COOLDOWN_MS = 30_000;
export const MAX_TRACKED_CDP_TARGETS = 2_000;
export const MAX_OPENER_CHAIN_DEPTH = 16;
export const CDP_TARGET_LOOKUP_TIMEOUT_MS = 1_000;

export const NATIVE_BEGIN_CORRELATION_WAIT_MS = 1500;
export const NATIVE_FRAME_LOOKUP_TIMEOUT_MS = 1500;
export const DOWNLOAD_GUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Well-known ad, analytics, and telemetry tracker base domains.
 * Requests to these origins remain hard-blocked with zero network traffic,
 * and are silently omitted from BlockedOriginTracker so they never flood operator queues.
 */
export const SILENT_TRACKER_SUFFIXES: readonly string[] = [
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
export const STANDARD_AGENT_FETCH_PATTERNS = [
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Request" as const },
];
export const DOWNLOAD_ARMED_FETCH_PATTERNS = [
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Request" as const },
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Response" as const },
];
export const STRICT_AGENT_FETCH_PATTERNS = [
  { urlPattern: "*", requestStage: "Request" as const },
  { urlPattern: "*", resourceType: "Document" as const, requestStage: "Response" as const },
];

export interface CdpTargetMetadata {
  targetId: string;
  openerId?: string;
  openerFrameId?: string;
}

export interface CdpTargetInfoEvent {
  targetInfo?: CdpTargetMetadata;
}

export interface BlockedRequestRecord {
  origin: string | null;
  reasonCode: string;
  resourceType: NetworkResourceType;
  timestamp: number;
}

export interface TrackedBlockedOrigin {
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes: Set<NetworkResourceType>;
  count: number;
  lastSeenAt: string;
}

export interface PausedCdpFetchEvent {
  requestId: string;
  request: { url: string };
  resourceType?: string;
  frameId?: string;
  responseStatusCode?: number;
  responseErrorReason?: string;
  responseHeaders?: Array<{ name: string; value: string }>;
}

export interface CdpFrameTreeNode {
  frame: { id: string; url?: string; securityOrigin?: string };
  childFrames?: CdpFrameTreeNode[];
}

export interface CdpDownloadWillBeginEvent {
  frameId?: string;
  guid?: string;
  url?: string;
  suggestedFilename?: string;
}

export interface CdpDownloadProgressEvent {
  guid?: string;
  receivedBytes?: number;
  totalBytes?: number;
  state?: string;
}

export interface TrackedNativeDownload {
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

export interface PendingDownloadCapture {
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

/**
 * Structural contract used by `ContextPolicyCoordinator` and `PageClassifier` to interact
 * with an owning `PagePolicyInterceptor` without introducing circular imports.
 */
export interface OwnedInterceptorHandle {
  readonly clientId: string;
  readonly page: Page;
  readonly popupBootstrap: string;
  readonly awaitingDownload: boolean;
  readonly isCorrelatingDownload: boolean;
  isStrictIsolationActive(): boolean;
  evaluateRequest(
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): { allowed: boolean; origin: string | null; reasonCode: string };
  enforcePopupPage(popup: Page): Promise<void>;
  popupReady(popup: Page): boolean;
  recordBrowserDownloadWillBegin(event: CdpDownloadWillBeginEvent): void;
  recordBrowserDownloadProgress(event: CdpDownloadProgressEvent): void;
}

export type PageClassification =
  | { kind: "agent"; owner: OwnedInterceptorHandle }
  | { kind: "operator" }
  | { kind: "unknown" };

export interface FrameSessionEntry {
  session: CDPSession;
  page: Page;
}
