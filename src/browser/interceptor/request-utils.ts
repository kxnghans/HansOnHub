import path from "node:path";
import type { BrowserContext, Download, Page, Route } from "playwright-core";
import { parseWebSocketCanonicalOrigin, type NetworkResourceType } from "../../contracts";
import {
  DOWNLOAD_GUID_RE,
  SILENT_TRACKER_SUFFIXES,
  type CdpFrameTreeNode,
} from "./constants-and-types";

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

/** Download listener for agent tabs: cancel immediately so nothing is written to disk. */
export function cancelDownload(download: Download): void {
  void download.cancel().catch(() => {});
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
export function safeRoutePage(route: Route): Page | null {
  try {
    return route.request().frame().page();
  } catch {
    return null;
  }
}

/**
 * Return `true` when a URL is an internal blank page that carries no external network origin.
 */
export function isBlankUrl(url: string): boolean {
  return url === "" || url === "about:blank";
}

/**
 * Close a page with a short timeout and fall back to CDP `Target.closeTarget` for wedged renderers
 * so an agent can always self-heal and close its own hung tab without affecting sibling tabs.
 */
export async function forceClosePageWithCdpFallback(
  context: BrowserContext,
  page: Page
): Promise<void> {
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
  try {
    const cdp = await context.newCDPSession(page);
    try {
      const info = (await cdp.send("Target.getTargetInfo")) as {
        targetInfo?: { targetId?: string };
      };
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

/**
 * Close a set of agent pages while keeping at least one tab open in the context so detached
 * Chromium processes (and their signed-in operator cookies) survive daemon restarts.
 */
export async function closePagesPreservingBrowser(
  context: BrowserContext,
  pages: Page[]
): Promise<void> {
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

export function findHeader(
  headers: Array<{ name: string; value: string }> | undefined,
  wanted: string
): string | undefined {
  return headers?.find((item) => item.name.toLowerCase() === wanted)?.value;
}

/** Derive a download filename from Content-Disposition, falling back to the URL's last segment. */
export function parseDownloadFilename(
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
export function isDownloadDocumentResponse(
  headers: Array<{ name: string; value: string }> | undefined
): boolean {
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

export function findCanonicalFrameUrlInTree(
  node: CdpFrameTreeNode | undefined,
  frameId: string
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

/**
 * Extract the authoritative Chromium download GUID from Playwright's Download artifact initializer
 * (`<downloadsPath>/<guid>`). Returns `null` when unavailable or not a valid UUID so correlation
 * strictly fails closed instead of falling back to ambiguous (url, filename) heuristics.
 */
export function extractAuthoritativeDownloadGuid(download: Download): string | null {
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

export function extractHttpOrigin(rawUrl: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Ignore non-URL targets such as about:blank.
  }
  return undefined;
}
