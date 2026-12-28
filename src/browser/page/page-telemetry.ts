import type { Page, Request as PlaywrightRequest, Response as PlaywrightResponse } from "playwright-core";
import type { InspectConsoleEntry, InspectNetworkEntry, InspectPageOptions } from "../../contracts";
import { diagnosticPath, redactSensitiveValue } from "../../core/redaction";
import { safeCanonicalOrigin } from "./common";

const DEFAULT_MAX_CONSOLE_ENTRIES = 100;
const DEFAULT_MAX_NETWORK_ENTRIES = 150;
const MAX_CONSOLE_TEXT_CHARS = 300;
const MAX_SOURCE_CHARS = 120;
const MAX_PATHNAME_CHARS = 180;
const MAX_FAILURE_TEXT_CHARS = 120;

type ConsoleLevel = InspectConsoleEntry["level"];

interface InternalConsoleEntry extends InspectConsoleEntry {
  /** Canonical origin of the page document when recorded (`undefined` for direct unit-test injection). */
  documentOrigin?: string;
}

interface InternalNetworkEntry extends InspectNetworkEntry {
  /** Canonical origin of the page document when recorded (`undefined` for direct unit-test injection). */
  documentOrigin?: string;
}

function normalizeConsoleLevel(raw: string): ConsoleLevel {
  switch (raw.toLowerCase()) {
    case "error":
    case "assert":
      return "error";
    case "warning":
    case "warn":
      return "warning";
    case "info":
      return "info";
    case "debug":
    case "trace":
      return "debug";
    default:
      return "log";
  }
}

/**
 * Strip query strings, fragments, and credentials down to canonical `origin` + bounded `pathname`.
 * Returns `null` for non-HTTP(S) schemes (e.g. `data:`, `blob:`, `chrome-extension:`).
 */
export function sanitizeNetworkUrlParts(rawUrl: string): { origin: string; pathname: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const cleanPath = diagnosticPath(parsed.pathname || "/");
    const boundedPath =
      cleanPath.length > MAX_PATHNAME_CHARS
        ? `${cleanPath.slice(0, MAX_PATHNAME_CHARS - 3)}...`
        : cleanPath;
    return { origin: parsed.origin, pathname: boundedPath };
  } catch {
    return null;
  }
}

function sanitizeConsoleSource(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const parts = sanitizeNetworkUrlParts(url);
  if (!parts) return undefined;
  const combined = `${parts.origin}${parts.pathname}`;
  return combined.length > MAX_SOURCE_CHARS ? `${combined.slice(0, MAX_SOURCE_CHARS - 3)}...` : combined;
}

function sanitizeConsoleText(raw: string): string {
  const compact = redactSensitiveValue(raw).replace(/\s+/g, " ").trim();
  if (compact.length <= MAX_CONSOLE_TEXT_CHARS) {
    return compact;
  }
  return `${compact.slice(0, MAX_CONSOLE_TEXT_CHARS - 3)}...`;
}

/**
 * Lightweight bounded per-page ring buffer capturing sanitized console messages and
 * network request metadata (origin + pathname only — NEVER query strings, headers,
 * cookies, or request/response bodies). Zero unbounded memory growth.
 */
export class PageTelemetryBuffer {
  private readonly maxConsole: number;
  private readonly maxNetwork: number;
  private readonly consoleRing: InternalConsoleEntry[] = [];
  private readonly networkRing: InternalNetworkEntry[] = [];
  private readonly requestStarts = new WeakMap<object, { time: number; actionId?: number }>();
  private actionSequence = 0;
  private activeAction?: number;
  private incomingDocument?: InternalNetworkEntry;

  beginAction(): () => void {
    const id = ++this.actionSequence;
    this.activeAction = id;
    return () => { if (this.activeAction === id) this.activeAction = undefined; };
  }
  private currentDocumentOrigin: string | undefined = undefined;
  private navigationGeneration = 0;
  private totalConsoleErrors = 0;
  private totalNetworkErrors = 0;

  constructor(options?: { maxConsole?: number; maxNetwork?: number }) {
    this.maxConsole = Math.max(10, Math.min(500, Math.floor(options?.maxConsole ?? DEFAULT_MAX_CONSOLE_ENTRIES)));
    this.maxNetwork = Math.max(10, Math.min(500, Math.floor(options?.maxNetwork ?? DEFAULT_MAX_NETWORK_ENTRIES)));
  }

  public getNavigationGeneration(): number {
    return this.navigationGeneration;
  }

  /**
   * Track main-frame document origin transitions and drop prior-origin buffered console/network
   * entries so cross-navigation or revoked-origin data never leaks into `inspect_page`.
   */
  public onMainFrameNavigation(rawUrl: string): void {
    const nextOrigin = safeCanonicalOrigin(rawUrl) ?? "";
    if (this.currentDocumentOrigin !== undefined && this.currentDocumentOrigin !== nextOrigin) {
      this.consoleRing.length = 0;
      this.networkRing.length = 0;
      // Chromium emits a main response before committing a cross-origin document.
      if (this.incomingDocument?.origin === nextOrigin) this.networkRing.push(this.incomingDocument);
      this.navigationGeneration += 1;
    }
    this.incomingDocument = undefined;
    this.currentDocumentOrigin = nextOrigin;
  }

  public recordConsole(levelRaw: string, text: string, sourceUrl?: string, documentOrigin?: string): void {
    const level = normalizeConsoleLevel(levelRaw);
    if (level === "error") {
      this.totalConsoleErrors += 1;
    }
    const sanitizedText = sanitizeConsoleText(text);
    if (!sanitizedText) return;
    const source = sanitizeConsoleSource(sourceUrl);
    if (this.consoleRing.length >= this.maxConsole) {
      this.consoleRing.shift();
    }
    const resolvedDocOrigin = documentOrigin ?? this.currentDocumentOrigin;
    this.consoleRing.push({
      level,
      text: sanitizedText,
      ts: new Date().toISOString(),
      ...(source ? { source } : {}),
      ...(resolvedDocOrigin !== undefined ? { documentOrigin: resolvedDocOrigin } : {}),
    });
  }

  public recordPageError(err: Error | string, documentOrigin?: string): void {
    const raw = err instanceof Error ? err.message : String(err);
    this.recordConsole("error", raw || "Uncaught page error", undefined, documentOrigin);
  }

  public markRequestStart(request: object): void {
    this.requestStarts.set(request, { time: Date.now(), actionId: this.activeAction });
  }

  public recordResponse(params: {
    request: object;
    method: string;
    url: string;
    status: number;
    incoming?: boolean;
    resourceType: string;
    documentOrigin?: string;
  }): void {
    const failed = params.status >= 400;
    if (failed) {
      this.totalNetworkErrors += 1;
    }
    const parts = sanitizeNetworkUrlParts(params.url);
    if (!parts) return;
    const startedAt = this.requestStarts.get(params.request);
    const durationMs = startedAt !== undefined ? Math.max(0, Date.now() - startedAt.time) : null;
    const resolvedDocOrigin = params.documentOrigin ?? this.currentDocumentOrigin;
    const entry: InternalNetworkEntry = {
      ...(startedAt?.actionId ? { actionId: startedAt.actionId } : {}),
      method: params.method.toUpperCase().slice(0, 16),
      origin: parts.origin,
      pathname: parts.pathname,
      status: params.status,
      resourceType: params.resourceType.slice(0, 32),
      durationMs,
      failed,
      ts: new Date().toISOString(),
      ...(resolvedDocOrigin !== undefined ? { documentOrigin: resolvedDocOrigin } : {}),
    };
    if (params.incoming) this.incomingDocument = entry;
    else {
      if (this.networkRing.length >= this.maxNetwork) this.networkRing.shift();
      this.networkRing.push(entry);
    }
  }

  public recordRequestFailed(params: {
    request: object;
    method: string;
    url: string;
    resourceType: string;
    failureText?: string | null;
    documentOrigin?: string;
  }): void {
    this.totalNetworkErrors += 1;
    const parts = sanitizeNetworkUrlParts(params.url);
    if (!parts) return;
    const startedAt = this.requestStarts.get(params.request);
    const durationMs = startedAt !== undefined ? Math.max(0, Date.now() - startedAt.time) : null;
    const failureText = params.failureText
      ? redactSensitiveValue(params.failureText).replace(/\s+/g, " ").trim().slice(0, MAX_FAILURE_TEXT_CHARS)
      : undefined;
    if (this.networkRing.length >= this.maxNetwork) {
      this.networkRing.shift();
    }
    const resolvedDocOrigin = params.documentOrigin ?? this.currentDocumentOrigin;
    this.networkRing.push({
      ...(startedAt?.actionId ? { actionId: startedAt.actionId } : {}),
      method: params.method.toUpperCase().slice(0, 16),
      origin: parts.origin,
      pathname: parts.pathname,
      status: null,
      resourceType: params.resourceType.slice(0, 32),
      durationMs,
      failed: true,
      ...(failureText ? { failureText } : {}),
      ts: new Date().toISOString(),
      ...(resolvedDocOrigin !== undefined ? { documentOrigin: resolvedDocOrigin } : {}),
    });
  }

  public getErrorCounts(): { consoleErrors: number; networkErrors: number } {
    return {
      consoleErrors: this.totalConsoleErrors,
      networkErrors: this.totalNetworkErrors,
    };
  }

  public getRecentConsoleErrorCount(expectedOrigin?: string): number {
    let count = 0;
    for (const entry of this.consoleRing) {
      if (
        expectedOrigin &&
        entry.documentOrigin !== undefined &&
        entry.documentOrigin !== expectedOrigin
      ) {
        continue;
      }
      if (entry.level === "error") count += 1;
    }
    return count;
  }

  public snapshot(
    options?: Pick<
      InspectPageOptions,
      "includeConsole" | "includeNetwork" | "consoleLevels" | "onlyFailedNetwork" | "limit" | "clear"
    > & {
      /** Only return entries captured while the document was on `expectedOrigin`. */
      expectedOrigin?: string;
      /** Filter network request entries to origins still permitted by live policy. */
      isOriginAllowed?: (origin: string) => boolean;
    },
  ): {
    consoleMessages: InspectConsoleEntry[];
    networkRequests: InspectNetworkEntry[];
    counts: {
      consoleTotal: number;
      consoleErrors: number;
      consoleWarnings: number;
      networkTotal: number;
      networkFailed: number;
    };
    truncated: boolean;
  } {
    const includeConsole = options?.includeConsole !== false;
    const includeNetwork = options?.includeNetwork !== false;
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 50)));
    const levelFilter = options?.consoleLevels?.length ? new Set(options.consoleLevels) : null;
    const expectedOrigin = options?.expectedOrigin;
    const isOriginAllowed = options?.isOriginAllowed;

    const visibleConsole = this.consoleRing.filter((entry) => {
      if (expectedOrigin && entry.documentOrigin !== undefined && entry.documentOrigin !== expectedOrigin) {
        return false;
      }
      return true;
    });
    const visibleNetwork = this.networkRing.filter((entry) => {
      if (expectedOrigin && entry.documentOrigin !== undefined && entry.documentOrigin !== expectedOrigin) {
        return false;
      }
      if (isOriginAllowed && !isOriginAllowed(entry.origin)) {
        return false;
      }
      return true;
    });

    let consoleErrors = 0;
    let consoleWarnings = 0;
    for (const entry of visibleConsole) {
      if (entry.level === "error") consoleErrors += 1;
      else if (entry.level === "warning") consoleWarnings += 1;
    }
    let networkFailed = 0;
    for (const entry of visibleNetwork) {
      if (entry.failed) networkFailed += 1;
    }

    const filteredConsole = includeConsole
      ? levelFilter
        ? visibleConsole.filter((entry) => levelFilter.has(entry.level))
        : visibleConsole
      : [];
    const filteredNetwork = includeNetwork
      ? options?.onlyFailedNetwork
        ? visibleNetwork.filter((entry) => entry.failed)
        : visibleNetwork
      : [];

    const stripConsole = (entry: InternalConsoleEntry): InspectConsoleEntry => ({
      level: entry.level,
      text: entry.text,
      ts: entry.ts,
      ...(entry.source ? { source: entry.source } : {}),
    });
    const stripNetwork = (entry: InternalNetworkEntry): InspectNetworkEntry => ({
      phase: entry.status === null ? "failed" : "response",
      ...(entry.actionId ? { actionId: entry.actionId } : {}),
      method: entry.method,
      origin: entry.origin,
      pathname: entry.pathname,
      status: entry.status,
      resourceType: entry.resourceType,
      durationMs: entry.durationMs,
      failed: entry.failed,
      ...(entry.failureText ? { failureText: entry.failureText } : {}),
      ts: entry.ts,
    });

    // Return newest-most entries up to `limit` in chronological order.
    const consoleSlice = (
      filteredConsole.length > limit ? filteredConsole.slice(-limit) : filteredConsole
    ).map(stripConsole);
    const networkSlice = (
      filteredNetwork.length > limit ? filteredNetwork.slice(-limit) : filteredNetwork
    ).map(stripNetwork);
    const truncated = filteredConsole.length > limit || filteredNetwork.length > limit;

    const counts = {
      consoleTotal: visibleConsole.length,
      consoleErrors,
      consoleWarnings,
      networkTotal: visibleNetwork.length,
      networkFailed,
    };

    if (options?.clear === true) {
      if (includeConsole) this.consoleRing.length = 0;
      if (includeNetwork) this.networkRing.length = 0;
    }

    return {
      consoleMessages: consoleSlice,
      networkRequests: networkSlice,
      counts,
      truncated,
    };
  }

  /**
   * Attach lightweight Playwright page listeners and return a clean disposer.
   * Safe against mock pages in unit tests that implement only a subset of Page events.
   */
  public attachToPage(page: Page): () => void {
    const readCurrentDocOrigin = (): string => {
      try {
        const rawUrl = typeof page.url === "function" ? page.url() : "";
        const nextOrigin = safeCanonicalOrigin(rawUrl) ?? "";
        if (this.currentDocumentOrigin !== undefined && this.currentDocumentOrigin !== nextOrigin) {
          this.onMainFrameNavigation(rawUrl);
        } else if (this.currentDocumentOrigin === undefined) {
          this.currentDocumentOrigin = nextOrigin;
        }
        return nextOrigin;
      } catch {
        return this.currentDocumentOrigin ?? "";
      }
    };

    // Initialize current document origin from the live page if available.
    readCurrentDocOrigin();

    const onFrameNavigated = (frame: { url?: () => string }) => {
      try {
        if (typeof page.mainFrame === "function" && frame !== page.mainFrame()) {
          return;
        }
        const nextUrl = typeof frame.url === "function" ? frame.url() : (typeof page.url === "function" ? page.url() : "");
        this.onMainFrameNavigation(nextUrl);
      } catch {
        // Ignore telemetry listener errors.
      }
    };
    const onConsole = (msg: { type?: () => string; text?: () => string; location?: () => { url?: string } }) => {
      try {
        const docOrigin = readCurrentDocOrigin();
        const level = typeof msg.type === "function" ? msg.type() : "log";
        const text = typeof msg.text === "function" ? msg.text() : "";
        const source = typeof msg.location === "function" ? msg.location()?.url : undefined;
        this.recordConsole(level, text, source, docOrigin);
      } catch {
        // Ignore telemetry listener errors.
      }
    };
    const onPageError = (err: Error) => {
      try {
        const docOrigin = readCurrentDocOrigin();
        this.recordPageError(err, docOrigin);
      } catch {
        // Ignore telemetry listener errors.
      }
    };
    const onRequest = (req: PlaywrightRequest) => {
      try {
        this.markRequestStart(req);
        if (req.isNavigationRequest?.() && req.frame() === page.mainFrame()) this.incomingDocument = undefined;
      } catch {
        // Ignore telemetry listener errors.
      }
    };
    const onResponse = (res: PlaywrightResponse) => {
      try {
        const docOrigin = readCurrentDocOrigin();
        const req = typeof res.request === "function" ? res.request() : null;
        const url = typeof res.url === "function" ? res.url() : (typeof req?.url === "function" ? req.url() : "");
        const method = typeof req?.method === "function" ? req.method() : "GET";
        const resourceType = typeof req?.resourceType === "function" ? req.resourceType() : "other";
        const status = typeof res.status === "function" ? res.status() : 0;
        const incoming = req?.isNavigationRequest?.() && req.frame() === page.mainFrame() &&
          (status < 300 || status >= 400) && safeCanonicalOrigin(url) !== docOrigin;
        this.recordResponse({
          request: req ?? res,
          method,
          url,
          status,
          resourceType,
          incoming,
          documentOrigin: incoming ? safeCanonicalOrigin(url) ?? "" : docOrigin,
        });
      } catch {
        // Ignore telemetry listener errors.
      }
    };
    const onRequestFailed = (req: PlaywrightRequest) => {
      try {
        const docOrigin = readCurrentDocOrigin();
        const url = typeof req.url === "function" ? req.url() : "";
        const method = typeof req.method === "function" ? req.method() : "GET";
        const resourceType = typeof req.resourceType === "function" ? req.resourceType() : "other";
        const failureText = typeof req.failure === "function" ? req.failure()?.errorText : undefined;
        this.recordRequestFailed({
          request: req,
          method,
          url,
          resourceType,
          failureText,
          documentOrigin: docOrigin,
        });
      } catch {
        // Ignore telemetry listener errors.
      }
    };

    page.on?.("framenavigated", onFrameNavigated as never);
    page.on?.("console", onConsole as never);
    page.on?.("pageerror", onPageError as never);
    page.on?.("request", onRequest as never);
    page.on?.("response", onResponse as never);
    page.on?.("requestfailed", onRequestFailed as never);

    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      page.off?.("framenavigated", onFrameNavigated as never);
      page.off?.("console", onConsole as never);
      page.off?.("pageerror", onPageError as never);
      page.off?.("request", onRequest as never);
      page.off?.("response", onResponse as never);
      page.off?.("requestfailed", onRequestFailed as never);
    };
  }
}

const pageTelemetryRegistry = new WeakMap<Page, { buffer: PageTelemetryBuffer; dispose: () => void }>();

/**
 * Return the dedicated per-`Page` telemetry buffer (attaching once per page, including popups,
 * and auto-disposing on `page.once("close")`). Guarantees popup and main-tab telemetry never mix.
 */
export function getOrAttachPageTelemetry(page: Page): PageTelemetryBuffer {
  const existing = pageTelemetryRegistry.get(page);
  if (existing) {
    return existing.buffer;
  }
  const buffer = new PageTelemetryBuffer();
  const detachListeners = buffer.attachToPage(page);
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    page.off?.("close", dispose);
    detachListeners();
    if (pageTelemetryRegistry.get(page)?.buffer === buffer) {
      pageTelemetryRegistry.delete(page);
    }
  };
  pageTelemetryRegistry.set(page, { buffer, dispose });
  page.once?.("close", dispose);
  return buffer;
}

/** Explicitly detach and remove the registered telemetry buffer for `page`. */
export function disposePageTelemetry(page: Page): void {
  const existing = pageTelemetryRegistry.get(page);
  if (existing) {
    existing.dispose();
  }
}
