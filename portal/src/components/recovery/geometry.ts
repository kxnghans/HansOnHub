import type { TakeoverFrameSnapshot, TakeoverViewportSpec } from "../../types";

export const ACCESSORY_HEIGHT = 48;

export function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

export function viewportKey(spec: TakeoverViewportSpec): string {
  return `${spec.width}x${spec.height}:${spec.isMobile ? 1 : 0}@${spec.deviceScaleFactor}`;
}

export function computeDesiredViewport(
  stageEl: HTMLElement | null,
): TakeoverViewportSpec {
  if (typeof window === "undefined") {
    return { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false };
  }
  const rect = stageEl?.getBoundingClientRect();
  const rawW = rect && rect.width >= 200 ? rect.width : window.innerWidth;
  const rawH =
    rect && rect.height >= 240
      ? rect.height
      : window.innerHeight;
  const mobile = window.innerWidth <= 768;
  const width = Math.min(1920, Math.max(360, Math.round(rawW)));
  const height = Math.min(1600, Math.max(480, Math.round(rawH)));
  const dpr = Math.min(3, Math.max(1, Math.round((window.devicePixelRatio || 1) * 10) / 10));
  return { width, height, deviceScaleFactor: dpr, isMobile: mobile };
}

/**
 * Map client pointer coordinates strictly against the rendered `object-fit: contain` image
 * bounds inside the stage so letterboxed views never offset clicks vertically or horizontally.
 */
export function mapPointerToRemoteCoords(
  stageRect: DOMRect,
  frameWidth: number,
  frameHeight: number,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const targetW = frameWidth > 0 ? frameWidth : 1280;
  const targetH = frameHeight > 0 ? frameHeight : 800;
  const stageW = Math.max(1, stageRect.width);
  const stageH = Math.max(1, stageRect.height);
  const scale = Math.min(stageW / targetW, stageH / targetH);
  const renderedW = targetW * scale;
  const renderedH = targetH * scale;
  const offsetX = (stageW - renderedW) / 2;
  const offsetY = (stageH - renderedH) / 2;
  const relX = (clientX - stageRect.left - offsetX) / Math.max(1, renderedW);
  const relY = (clientY - stageRect.top - offsetY) / Math.max(1, renderedH);
  return {
    x: Math.max(0, Math.min(targetW, Math.round(relX * targetW))),
    y: Math.max(0, Math.min(targetH, Math.round(relY * targetH))),
  };
}

/** Project normalized field bounds into the letterboxed, unshifted preview. */
export function keyboardShift(
  frame: Pick<TakeoverFrameSnapshot, "width" | "height" | "activeInput"> | null,
  stage: { width: number; height: number } | null,
  visibleHeight: number | null,
) {
  const rect = frame?.activeInput?.rect;
  if (!stage || !frame?.activeInput?.editable || !rect || !visibleHeight || !rect.height ||
      !Number.isFinite(rect.y + rect.height) || frame.width <= 0 || frame.height <= 0) return 0;
  const height = Math.min(stage.height, stage.width * frame.height / frame.width);
  const top = (stage.height - height) / 2 + height * rect.y;
  const covered = top + height * rect.height + 12 - (visibleHeight - ACCESSORY_HEIGHT);
  return Math.round(Math.max(0, Math.min(covered, top - 8, stage.height - visibleHeight + ACCESSORY_HEIGHT)));
}

export function previewRect(stage: HTMLElement) {
  return (stage.querySelector("canvas") ?? stage).getBoundingClientRect();
}

export function mapRemoteToStagePx(
  stageWidth: number,
  stageHeight: number,
  frameWidth: number,
  frameHeight: number,
  remoteX: number,
  remoteY: number,
): { left: number; top: number; scale: number } {
  const targetW = frameWidth > 0 ? frameWidth : 1280;
  const targetH = frameHeight > 0 ? frameHeight : 800;
  const stageW = Math.max(1, stageWidth);
  const stageH = Math.max(1, stageHeight);
  const scale = Math.min(stageW / targetW, stageH / targetH);
  const renderedW = targetW * scale;
  const renderedH = targetH * scale;
  const offsetX = (stageW - renderedW) / 2;
  const offsetY = (stageH - renderedH) / 2;
  return {
    left: offsetX + Math.max(0, Math.min(targetW, remoteX)) * scale,
    top: offsetY + Math.max(0, Math.min(targetH, remoteY)) * scale,
    scale,
  };
}

export type RemoteInputMode = "search" | "text" | "none" | "tel" | "url" | "email" | "numeric" | "decimal";

export function inputModeForRemoteType(inputType?: string): RemoteInputMode {
  switch (inputType) {
    case "email":
      return "email";
    case "tel":
      return "tel";
    case "number":
      return "numeric";
    case "url":
      return "url";
    case "search":
      return "search";
    default:
      return "text";
  }
}
