import type { Page } from "playwright-core";
import type { ObservedViewport, ScreenshotEvidenceMetadata } from "../contracts";

// Chromium writes the dimensions in the PNG IHDR or a JPEG start-of-frame header.
// Only inspect headers, including when verifying a staged file.
export const SCREENSHOT_HEADER_LIMIT = 1024 * 1024;

export function readScreenshotDimensions(
  buffer: Buffer,
  mimeType: ScreenshotEvidenceMetadata["mimeType"],
): { width: number; height: number } | null {
  if (mimeType === "image/png") {
    if (
      buffer.length < 33 ||
      !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      buffer.readUInt32BE(8) !== 13 ||
      buffer.toString("ascii", 12, 16) !== "IHDR"
    ) return null;
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return width && height ? { width, height } : null;
  }

  if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0xffd8) return null;
  const limit = Math.min(buffer.length, SCREENSHOT_HEADER_LIMIT);
  let offset = 2;
  while (offset < limit && buffer[offset++] === 0xff) {
    while (offset < limit && buffer[offset] === 0xff) offset++;
    const marker = buffer[offset++];
    if (marker === undefined || marker === 0xda || marker === 0xd9 || offset + 2 > limit) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > limit) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) break;
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      return width && height ? { width, height } : null;
    }
    offset += length;
  }
  return null;
}

export async function observeViewport(page: Page): Promise<ObservedViewport | null> {
  const viewport = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    const { innerWidth, innerHeight, visualViewport, devicePixelRatio } = window;
    return {
      width: innerWidth,
      height: innerHeight,
      visualWidth: visualViewport?.width ?? innerWidth,
      visualHeight: visualViewport?.height ?? innerHeight,
      visualScale: visualViewport?.scale ?? 1,
      devicePixelRatio,
      scrollableWidth: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth,
        body?.scrollWidth ?? 0, body?.offsetWidth ?? 0, body?.clientWidth ?? 0),
      scrollableHeight: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight,
        body?.scrollHeight ?? 0, body?.offsetHeight ?? 0, body?.clientHeight ?? 0),
    };
  }).catch(() => null);
  return viewport && [
    viewport.width, viewport.height, viewport.visualWidth, viewport.visualHeight,
    viewport.visualScale, viewport.devicePixelRatio, viewport.scrollableWidth, viewport.scrollableHeight,
  ].every((value) => Number.isFinite(value) && value > 0) ? viewport : null;
}

// Mobile page scale can expand the layout viewport on pages without a viewport meta
// tag. Use the scaled visible area there, and include classic desktop scrollbars.
export function visibleViewportSize(viewport: ObservedViewport): { width: number; height: number } {
  const width = viewport.visualWidth * viewport.visualScale;
  const height = viewport.visualHeight * viewport.visualScale;
  return {
    width: Math.abs(viewport.width - width) <= 24 ? viewport.width : width,
    height: Math.abs(viewport.height - height) <= 24 ? viewport.height : height,
  };
}

export function matchesScreenshotGeometry(
  dimensions: { width: number; height: number },
  cssGeometry: { width: number; height: number },
  viewport: Pick<ObservedViewport, "devicePixelRatio" | "visualScale">,
  fullPage: boolean,
): boolean {
  const { devicePixelRatio, visualScale } = viewport;
  const scaleFactor = fullPage ? 1 : visualScale;
  const dprTolerance = Math.ceil(devicePixelRatio * scaleFactor) + 2;
  const matchesDevicePixels =
    Math.abs(dimensions.width - cssGeometry.width * devicePixelRatio) <= dprTolerance &&
    Math.abs(dimensions.height - cssGeometry.height * devicePixelRatio) <= dprTolerance;
  if (matchesDevicePixels) return true;

  // CDP Emulation.setDeviceMetricsOverride with deviceScaleFactor > 1 can cause
  // Page.captureScreenshot (via Playwright page.screenshot) to emit 1x CSS pixels
  // (e.g. 390x844 on a DPR 2 mobile preset) instead of device-scaled pixels.
  if (devicePixelRatio > 1) {
    const cssTolerance = Math.ceil(scaleFactor) + 2;
    return (
      Math.abs(dimensions.width - cssGeometry.width) <= cssTolerance &&
      Math.abs(dimensions.height - cssGeometry.height) <= cssTolerance
    );
  }
  return false;
}
