import { NotificationAge } from "./NotificationAge";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Select } from "@hansonhub/ui";
import { decodeTakeoverStreamPacket } from "@hansonhub/contracts/relay-protocol";
import type {
  PortalSnapshot,
  PortalAdapter,
  TakeoverAgentAction,
  TakeoverBandwidthProfile,
  TakeoverBarrierClassification,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
  TakeoverOpenPageSummary,
  TakeoverViewportSpec,
} from "../types";
import { TakeoverVault } from "./TakeoverVault";
import { createPreviewPainter } from "./preview-painter";
import { PortalIcon } from "./Icons";
import { ClientBadge } from "./ClientBadge";
import { SiteFavicon } from "./SiteFavicon";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import {
  formatHost,
  getRecoveryNotificationState,
  getRecoveryTimestamp,
  normalizeSiteOriginInput,
} from "../utils/workspace";

type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  autoStart?: boolean;
  handoffId?: string;
  initialMode?: TakeoverMode;
  studioOnly?: boolean;
  adapter: PortalAdapter;
  refresh: () => void;
  nowMs?: number;
  onDismiss?: () => void;
  onStudioClose?: () => void;
};

const BANDWIDTH_CYCLE: ReadonlyArray<{ id: TakeoverBandwidthProfile; label: string }> = [
  { id: "high", label: "HD" },
  { id: "balanced", label: "Auto" },
  { id: "low", label: "Low" },
  { id: "cellular", label: "Saver" },
];

function isBandwidthProfile(v: unknown): v is TakeoverBandwidthProfile {
  return v === "high" || v === "balanced" || v === "low" || v === "cellular";
}

function isTakeoverMode(v: unknown): v is TakeoverMode {
  return v === "watch" || v === "control";
}

function parseAgentAction(v: unknown): TakeoverAgentAction | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== "object") return undefined;
  const obj = v as Record<string, unknown>;
  if (typeof obj.type !== "string" || typeof obj.label !== "string") return undefined;
  return {
    type: obj.type,
    label: obj.label,
    ...(typeof obj.x === "number" ? { x: obj.x } : {}),
    ...(typeof obj.y === "number" ? { y: obj.y } : {}),
    ...(typeof obj.toX === "number" ? { toX: obj.toX } : {}),
    ...(typeof obj.toY === "number" ? { toY: obj.toY } : {}),
    ts: typeof obj.ts === "number" ? obj.ts : Date.now(),
    ...(typeof obj.tabUrl === "string" ? { tabUrl: obj.tabUrl } : {}),
  };
}

function parseOpenPages(v: unknown): TakeoverOpenPageSummary[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: TakeoverOpenPageSummary[] = [];
  for (const item of v) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.index !== "number") continue;
    out.push({
      index: obj.index,
      origin: typeof obj.origin === "string" ? obj.origin : null,
      title: typeof obj.title === "string" ? obj.title : "",
      active: obj.active === true,
      isPopup: obj.isPopup === true,
    });
  }
  return out;
}

function openPagesEqual(
  a: readonly TakeoverOpenPageSummary[] | undefined,
  b: readonly TakeoverOpenPageSummary[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.index !== y.index || x.origin !== y.origin || x.title !== y.title || x.active !== y.active || x.isPopup !== y.isPopup) {
      return false;
    }
  }
  return true;
}

function agentActionsEqual(
  a: TakeoverAgentAction | null | undefined,
  b: TakeoverAgentAction | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.type === b.type && a.label === b.label && a.ts === b.ts && a.tabUrl === b.tabUrl;
}

// Pixels, timestamps and revision numbers change independently of the HUD.
function sameActiveInput(a: TakeoverFrameSnapshot["activeInput"], b: TakeoverFrameSnapshot["activeInput"]) {
  return a === b || (!!a && !!b && a.editable === b.editable && a.inputType === b.inputType &&
    a.hasSelection === b.hasSelection && a.hasLoginForm === b.hasLoginForm &&
    a.rect?.x === b.rect?.x && a.rect?.y === b.rect?.y &&
    a.rect?.width === b.rect?.width && a.rect?.height === b.rect?.height);
}

function isHttpsOrigin(value?: string | null): value is string {
  if (!value || !value.startsWith("https://")) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function compactBarrierLabel(barrier: NonNullable<TakeoverFrameSnapshot["barrier"]>): string {
  switch (barrier.barrierKind) {
    case "hardware_key": return "Security key · Use another option or host";
    case "os_biometric": return "Biometric prompt · Use password or host";
    case "passkey": return "Passkey prompt · Use password or host";
    case "os_native_dialog": return "Host prompt · Approve on device";
    default: return barrier.title;
  }
}

function samePreviewMetadata(a: TakeoverFrameSnapshot | null, b: TakeoverFrameSnapshot): boolean {
  return !!a && a.width === b.width && a.height === b.height && a.url === b.url &&
    a.origin === b.origin && a.hasVaultEntry === b.hasVaultEntry && a.mode === b.mode &&
    a.bandwidthProfile === b.bandwidthProfile && agentActionsEqual(a.agentAction, b.agentAction) &&
    openPagesEqual(a.openPages, b.openPages) && a.barrier?.barrierKind === b.barrier?.barrierKind &&
    a.barrier?.message === b.barrier?.message && a.lockId === b.lockId && sameActiveInput(a.activeInput, b.activeInput);
}

function extractFrame(res: TakeoverCallResult): TakeoverFrameSnapshot | null {
  if (!res || typeof res !== "object") return null;
  const top = res as Record<string, unknown>;
  let rawFrame: TakeoverFrameSnapshot | null = null;
  if ("base64" in res && typeof res.base64 === "string" && res.base64.length > 0) {
    rawFrame = res as TakeoverFrameSnapshot;
  } else if ("frame" in res && res.frame && typeof res.frame === "object" && typeof res.frame.base64 === "string") {
    rawFrame = res.frame;
  } else if ("data" in res && res.data && typeof res.data === "object") {
    const d = res.data as Record<string, unknown>;
    if (typeof d.base64 === "string" && d.base64.length > 0) {
      rawFrame = d as unknown as TakeoverFrameSnapshot;
    } else if (d.frame && typeof d.frame === "object" && typeof (d.frame as Record<string, unknown>).base64 === "string") {
      rawFrame = d.frame as unknown as TakeoverFrameSnapshot;
    }
  }
  if (!rawFrame) return null;
  const topMode = isTakeoverMode(top.mode) ? top.mode : rawFrame.mode;
  const topSuspended = typeof top.suspendedAgents === "boolean" ? top.suspendedAgents : rawFrame.suspendedAgents;
  const topBw = isBandwidthProfile(top.bandwidthProfile) ? top.bandwidthProfile : rawFrame.bandwidthProfile;
  const topAction = parseAgentAction(top.agentAction);
  const topPages = parseOpenPages(top.openPages);
  if (
    topMode === rawFrame.mode &&
    topSuspended === rawFrame.suspendedAgents &&
    topBw === rawFrame.bandwidthProfile &&
    topAction === undefined &&
    topPages === undefined
  ) {
    return rawFrame;
  }
  return {
    ...rawFrame,
    ...(topMode ? { mode: topMode } : {}),
    ...(typeof topSuspended === "boolean" ? { suspendedAgents: topSuspended } : {}),
    ...(topBw ? { bandwidthProfile: topBw } : {}),
    ...(topAction !== undefined ? { agentAction: topAction } : {}),
    ...(topPages !== undefined ? { openPages: topPages } : {}),
  };
}

function extractResponseMode(res: TakeoverCallResult): TakeoverMode | undefined {
  if (!res || typeof res !== "object") return undefined;
  const top = res as Record<string, unknown>;
  if (isTakeoverMode(top.mode)) return top.mode;
  if (top.frame && typeof top.frame === "object" && isTakeoverMode((top.frame as Record<string, unknown>).mode)) {
    return (top.frame as Record<string, unknown>).mode as TakeoverMode;
  }
  if (top.data && typeof top.data === "object") {
    const d = top.data as Record<string, unknown>;
    if (isTakeoverMode(d.mode)) return d.mode;
    if (d.frame && typeof d.frame === "object" && isTakeoverMode((d.frame as Record<string, unknown>).mode)) {
      return (d.frame as Record<string, unknown>).mode as TakeoverMode;
    }
  }
  return undefined;
}

function createViewerSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `viewer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function extractResponseLockId(res: TakeoverCallResult): string | undefined {
  if (!res || typeof res !== "object") return undefined;
  const top = res as Record<string, unknown>;
  if (typeof top.lockId === "string" && top.lockId.length > 0) return top.lockId;
  if (top.data && typeof top.data === "object") {
    const d = top.data as Record<string, unknown>;
    if (typeof d.lockId === "string" && d.lockId.length > 0) return d.lockId;
    if (d.frame && typeof d.frame === "object") {
      const f = d.frame as Record<string, unknown>;
      if (typeof f.lockId === "string" && f.lockId.length > 0) return f.lockId;
    }
  }
  if (top.frame && typeof top.frame === "object") {
    const f = top.frame as Record<string, unknown>;
    if (typeof f.lockId === "string" && f.lockId.length > 0) return f.lockId;
  }
  return undefined;
}

/** Extract ephemeral clipboard text and redaction flag from a `clipboard_read` takeover response. */
export function extractClipboardReadResult(res: TakeoverCallResult): { copiedText: string; redacted: boolean } {
  if (!res || typeof res !== "object") return { copiedText: "", redacted: false };
  const top = res as Record<string, unknown>;
  const data = top.data && typeof top.data === "object" ? (top.data as Record<string, unknown>) : null;
  const frame =
    top.frame && typeof top.frame === "object"
      ? (top.frame as Record<string, unknown>)
      : data?.frame && typeof data.frame === "object"
        ? (data.frame as Record<string, unknown>)
        : null;
  const redacted =
    top.redacted === true || data?.redacted === true || frame?.redacted === true;
  if (redacted) return { copiedText: "", redacted: true };
  const raw =
    typeof top.copiedText === "string"
      ? top.copiedText
      : typeof data?.copiedText === "string"
        ? data.copiedText
        : typeof frame?.copiedText === "string"
          ? frame.copiedText
          : "";
  return { copiedText: raw.slice(0, 16_384), redacted: false };
}

export interface UnchangedFrameMetadata {
  activeInput?: TakeoverFrameSnapshot["activeInput"];
  url?: string;
  origin?: string | null;
  title?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  frameHash?: string;
  timestamp?: string;
  hasVaultEntry?: boolean;
  mode?: TakeoverMode;
  suspendedAgents?: boolean;
  bandwidthProfile?: TakeoverBandwidthProfile;
  agentAction?: TakeoverAgentAction | null;
  openPages?: TakeoverOpenPageSummary[];
  barrier?: TakeoverBarrierClassification | null;
}

function isUnchangedFrameResponse(res: TakeoverCallResult): boolean {
  if (!res || typeof res !== "object") return false;
  if ("unchanged" in res && (res as { unchanged?: unknown }).unchanged === true) return true;
  if ("data" in res && res.data && typeof res.data === "object") {
    return (res.data as { unchanged?: unknown }).unchanged === true;
  }
  if ("frame" in res && res.frame && typeof res.frame === "object") {
    return (res.frame as { unchanged?: unknown }).unchanged === true;
  }
  return false;
}

/** Extract updated frame metadata carried on `{ unchanged: true, ... }` poll responses. */
export function extractUnchangedMetadata(res: TakeoverCallResult): UnchangedFrameMetadata | null {
  if (!res || typeof res !== "object") return null;
  const candidate =
    "unchanged" in res && (res as { unchanged?: unknown }).unchanged === true
      ? (res as Record<string, unknown>)
      : "data" in res &&
          res.data &&
          typeof res.data === "object" &&
          (res.data as { unchanged?: unknown }).unchanged === true
        ? (res.data as Record<string, unknown>)
        : "frame" in res &&
            res.frame &&
            typeof res.frame === "object" &&
            (res.frame as { unchanged?: unknown }).unchanged === true
          ? (res.frame as unknown as Record<string, unknown>)
          : null;
  if (!candidate) return null;
  const meta: UnchangedFrameMetadata = {};
  if ("activeInput" in candidate) {
    meta.activeInput = candidate.activeInput as UnchangedFrameMetadata["activeInput"];
  }
  if (typeof candidate.url === "string") meta.url = candidate.url;
  if (candidate.origin === null || typeof candidate.origin === "string") {
    meta.origin = candidate.origin;
  }
  if (typeof candidate.title === "string") meta.title = candidate.title;
  if (
    typeof candidate.viewportWidth === "number" &&
    Number.isFinite(candidate.viewportWidth) &&
    candidate.viewportWidth > 0
  ) {
    meta.viewportWidth = candidate.viewportWidth;
  }
  if (
    typeof candidate.viewportHeight === "number" &&
    Number.isFinite(candidate.viewportHeight) &&
    candidate.viewportHeight > 0
  ) {
    meta.viewportHeight = candidate.viewportHeight;
  }
  const hash =
    typeof candidate.frameHash === "string" && candidate.frameHash.length > 0
      ? candidate.frameHash
      : typeof candidate.hash === "string" && candidate.hash.length > 0
        ? candidate.hash
        : undefined;
  if (hash) meta.frameHash = hash;
  if (typeof candidate.timestamp === "string") meta.timestamp = candidate.timestamp;
  if (typeof candidate.hasVaultEntry === "boolean") meta.hasVaultEntry = candidate.hasVaultEntry;
  if (isTakeoverMode(candidate.mode)) meta.mode = candidate.mode;
  if (typeof candidate.suspendedAgents === "boolean") meta.suspendedAgents = candidate.suspendedAgents;
  if (isBandwidthProfile(candidate.bandwidthProfile)) meta.bandwidthProfile = candidate.bandwidthProfile;
  const parsedAction = parseAgentAction(candidate.agentAction);
  if (parsedAction !== undefined) meta.agentAction = parsedAction;
  const parsedPages = parseOpenPages(candidate.openPages);
  if (parsedPages !== undefined) meta.openPages = parsedPages;
  if ("barrier" in candidate) {
    meta.barrier = (candidate.barrier as TakeoverBarrierClassification | null) ?? null;
  }
  return meta;
}

/** Merge metadata from an `{ unchanged: true }` poll into the currently displayed frame snapshot. */
export function mergeUnchangedFrameMetadata(
  prev: TakeoverFrameSnapshot,
  meta: UnchangedFrameMetadata,
): TakeoverFrameSnapshot {
  const prevWithHash = prev as TakeoverFrameSnapshot & { frameHash?: string };
  const nextWidth =
    typeof meta.viewportWidth === "number" && meta.viewportWidth > 0 ? meta.viewportWidth : prev.width;
  const nextHeight =
    typeof meta.viewportHeight === "number" && meta.viewportHeight > 0 ? meta.viewportHeight : prev.height;
  const nextUrl = meta.url !== undefined ? meta.url : prev.url;
  const nextOrigin = meta.origin !== undefined ? meta.origin : prev.origin;
  const nextTitle = meta.title !== undefined ? meta.title : prev.title;
  const nextActiveInput = meta.activeInput !== undefined ? meta.activeInput : prev.activeInput;
  const nextTimestamp = meta.timestamp !== undefined ? meta.timestamp : prev.timestamp;
  const nextHasVaultEntry =
    meta.hasVaultEntry !== undefined ? meta.hasVaultEntry : prev.hasVaultEntry;
  const nextHash = meta.frameHash ?? extractFrameHash(prev);
  const nextMode = meta.mode !== undefined ? meta.mode : prev.mode;
  const nextSuspended =
    meta.suspendedAgents !== undefined ? meta.suspendedAgents : prev.suspendedAgents;
  const nextBandwidth =
    meta.bandwidthProfile !== undefined ? meta.bandwidthProfile : prev.bandwidthProfile;
  const nextAgentAction = meta.agentAction !== undefined ? meta.agentAction : prev.agentAction;
  const nextOpenPages = meta.openPages !== undefined ? meta.openPages : prev.openPages;
  const nextBarrier = meta.barrier !== undefined ? meta.barrier : prev.barrier;
  const activeInputSame = sameActiveInput(nextActiveInput, prev.activeInput);
  if (
    nextWidth === prev.width &&
    nextHeight === prev.height &&
    nextUrl === prev.url &&
    nextOrigin === prev.origin &&
    nextTitle === prev.title &&
    activeInputSame &&
    nextTimestamp === prev.timestamp &&
    nextHasVaultEntry === prev.hasVaultEntry &&
    nextHash === prevWithHash.frameHash &&
    nextMode === prev.mode &&
    nextSuspended === prev.suspendedAgents &&
    nextBandwidth === prev.bandwidthProfile &&
    agentActionsEqual(nextAgentAction, prev.agentAction) &&
    openPagesEqual(nextOpenPages, prev.openPages) &&
    nextBarrier === prev.barrier
  ) {
    return prev;
  }
  const merged: TakeoverFrameSnapshot & { frameHash?: string } = {
    ...prev,
    width: nextWidth,
    height: nextHeight,
    url: nextUrl,
    origin: nextOrigin,
    title: nextTitle,
    activeInput: nextActiveInput,
    timestamp: nextTimestamp,
    hasVaultEntry: nextHasVaultEntry,
    mode: nextMode,
    suspendedAgents: nextSuspended,
    bandwidthProfile: nextBandwidth,
    agentAction: nextAgentAction,
    openPages: nextOpenPages,
    barrier: nextBarrier,
    ...(nextHash ? { frameHash: nextHash } : {}),
  };
  return merged;
}

function extractFrameHash(snap: TakeoverFrameSnapshot): string | undefined {
  const candidate = snap as TakeoverFrameSnapshot & { hash?: unknown; frameHash?: unknown };
  if (typeof candidate.hash === "string" && candidate.hash.length > 0) return candidate.hash;
  if (typeof candidate.frameHash === "string" && candidate.frameHash.length > 0) return candidate.frameHash;
  return undefined;
}

/**
 * Split raw text or multiline paste content into an ordered sequence of `type` and `Enter` events
 * so callers can enqueue them atomically in exact user order (HH-58).
 */
export function splitPasteIntoInputEvents(raw: string): TakeoverInputEvent[] {
  if (!raw) return [];
  const parts = raw.split(/\r?\n/);
  const events: TakeoverInputEvent[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i]!;
    if (segment.length > 0) {
      events.push({ type: "type", text: segment });
    }
    if (i < parts.length - 1) {
      events.push({ type: "key", key: "Enter", code: "Enter", modifiers: 0 });
    }
  }
  return events;
}

/** Return true for non-character navigation/editing keys handled by the proxy input directly. */
export function shouldForwardProxyKey(key: string): boolean {
  return (
    key === "Backspace" ||
    key === "Enter" ||
    key === "Tab" ||
    key === "Delete" ||
    key === "Home" ||
    key === "End" ||
    key === "PageUp" ||
    key === "PageDown" ||
    key.startsWith("Arrow")
  );
}

/** Monotonic sequence gate ensuring stale/out-of-order frame responses never overwrite newer frames (HH-61). */
export function createFrameRevisionGate() {
  let issued = 0;
  let applied = 0;
  return {
    next(): number {
      issued += 1;
      return issued;
    },
    accept(seq: number): boolean {
      if (seq < applied) return false;
      applied = seq;
      return true;
    },
    reset(): void {
      issued = 0;
      applied = 0;
    },
  };
}

type Motion = Extract<TakeoverInputEvent, { type: "move" | "scroll" }>;

/** Per-session FIFO promise queue so rapid typing and multiline pastes execute strictly in order (HH-58). */
export function createSerialInputQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let motion: Motion | null = null;
  return {
    // Merge only adjacent, unsent motion. Click, drag, resize, typing and
    // clipboard operations are ordering barriers, including atomic batches.
    enqueueMotion(event: Motion, dispatch: (event: Motion) => Promise<unknown>, isActive: () => boolean) {
      if (motion?.type === "move" && event.type === "move" && motion.buttons === event.buttons) {
        Object.assign(motion, event);
        return;
      }
      if (motion?.type === "scroll" && event.type === "scroll" &&
          Math.abs(motion.deltaX + event.deltaX) <= 10_000 && Math.abs(motion.deltaY + event.deltaY) <= 10_000) {
        motion.deltaX += event.deltaX;
        motion.deltaY += event.deltaY;
        motion.x = event.x;
        motion.y = event.y;
        return;
      }
      const queued = { ...event };
      void this.enqueue(async () => {
        if (motion === queued) motion = null;
        if (isActive()) await dispatch(queued);
      });
      motion = queued;
    },
    enqueue<T>(fn: () => Promise<T>, isActive?: () => boolean): Promise<T | null> {
      motion = null;
      const gen = generation;
      const run = tail
        .catch(() => {})
        .then(async () => {
          if (generation !== gen || (isActive && !isActive())) return null;
          return fn();
        });
      tail = run;
      return run;
    },
    reset(): void {
      motion = null;
      generation += 1;
      tail = Promise.resolve();
    },
  };
}

/**
 * Dispatch an ordered batch of input events (such as a multiline paste) as ONE atomic FIFO task.
 * Stops immediately on the first failed or null step so remaining lines and Enter events are not sent.
 */
export function enqueueAtomicInputBatch<T>(
  queue: ReturnType<typeof createSerialInputQueue>,
  events: readonly TakeoverInputEvent[],
  dispatch: (event: TakeoverInputEvent) => Promise<T | null>,
  isActive?: () => boolean,
): Promise<boolean> {
  if (events.length === 0) return Promise.resolve(true);
  return queue
    .enqueue(async () => {
      for (const event of events) {
        if (isActive && !isActive()) return false;
        let result: T | null;
        try {
          result = await dispatch(event);
        } catch {
          return false;
        }
        if (result === null) return false;
      }
      return true;
    }, isActive)
    .then((ok) => ok === true);
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "button:not([disabled])",
    "a[href]",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") return false;
    return el.getClientRects().length > 0;
  });
}

type TakeoverConnectionState = "idle" | "connecting" | "connected" | "expired" | "disconnected";

function classifyTakeoverFailure(err: unknown): "expired" | "disconnected" | "transient" {
  const status =
    err && typeof err === "object" && "status" in err && typeof err.status === "number"
      ? err.status
      : undefined;
  const code =
    err && typeof err === "object" && "code" in err && typeof err.code === "string"
      ? err.code
      : undefined;
  const message = err instanceof Error ? err.message : "";
  if (code === "SESSION_EXPIRED" || status === 410 || /session expired/i.test(message)) {
    return "expired";
  }
  if (
    status === 404 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code === "BROWSER_UNAVAILABLE" ||
    code === "NODE_OFFLINE" ||
    code === "BAD_GATEWAY" ||
    /no active.*takeover|offline|disconnected/i.test(message)
  ) {
    return "disconnected";
  }
  return "transient";
}

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

function computeDesiredViewport(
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
function mapPointerToRemoteCoords(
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

const ACCESSORY_HEIGHT = 48;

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

function previewRect(stage: HTMLElement) {
  return (stage.querySelector("canvas") ?? stage).getBoundingClientRect();
}

function mapRemoteToStagePx(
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

function inputModeForRemoteType(inputType?: string): React.HTMLAttributes<HTMLInputElement>["inputMode"] {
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

export function Recovery({
  focus,
  manual,
  autoStart,
  handoffId,
  initialMode,
  studioOnly = false,
  profiles,
  clients,
  nodes,
  policies,
  adapter,
  refresh,
  nowMs,
  onDismiss,
  onStudioClose,
}: Props) {
  const [open, setOpen] = useState(studioOnly);
  // Always default streaming / takeover to full screen; operators can minimize into a floating window anytime.
  const [fullscreen, setFullscreen] = useState(true);
  // Fit the remote browser viewport to the active device screen in Control mode (iPhone, iPad, Desktop);
  // Watch mode stays untouched, and operators can toggle back to the original desktop viewport anytime.
  const [fitViewport, setFitViewport] = useState(true);
  const [magnified, setMagnified] = useState(false);
  const [takeoverConflict, setTakeoverConflict] = useState(false);
  const [streamMode, setStreamMode] = useState<TakeoverMode>(initialMode ?? "control");
  const [switchingMode, setSwitchingMode] = useState(false);
  const [stageTransitioning, setStageTransitioning] = useState(false);
  useEffect(() => {
    if (!stageTransitioning) return;
    const timer = window.setTimeout(() => setStageTransitioning(false), 650);
    return () => window.clearTimeout(timer);
  }, [stageTransitioning]);
  const manualBandwidthRef = useRef<TakeoverBandwidthProfile | null>(null);
  const [bandwidthProfile, setBandwidthProfile] = useState<TakeoverBandwidthProfile>(() => {
    if (typeof navigator === "undefined") return "balanced";
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (!conn) return "balanced";
    if (conn.saveData || /^(?:slow-2g|2g)$/i.test(conn.effectiveType ?? "")) return "cellular";
    if (/^3g$/i.test(conn.effectiveType ?? "")) return "low";
    return "balanced";
  });
  const [touchKeyboardOpen, setTouchKeyboardOpen] = useState(false);
  const touchKeyboardOpenRef = useRef(false);
  touchKeyboardOpenRef.current = touchKeyboardOpen;
  const [vaultScope, setVaultScope] = useState<string | null>(null);
  const [dismissedBarrierKey, setDismissedBarrierKey] = useState<string | null>(null);
  const [trackpadMode, setTrackpadMode] = useState(false);
  const [pagesExpanded, setPagesExpanded] = useState(false);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [cursorDragging, setCursorDragging] = useState(false);
  const [tapRipple, setTapRipple] = useState<{ id: number; left: number; top: number } | null>(null);
  const tapRippleTimerRef = useRef<number | null>(null);
  const directTapRef = useRef<{ lastTs: number; lastPos: { x: number; y: number } | null }>({
    lastTs: 0,
    lastPos: null,
  });
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const [remoteInputType, setRemoteInputType] = useState<string | undefined>(undefined);
  const [visualHeight, setVisualHeight] = useState<number | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  useEffect(() => {
    if (!statusNote) return;
    const ms = statusNote.length > 26 ? 4500 : 2200;
    const timer = window.setTimeout(() => setStatusNote(""), ms);
    return () => window.clearTimeout(timer);
  }, [statusNote]);
  const [pasteFallbackOpen, setPasteFallbackOpen] = useState(false);
  const [pasteFallbackText, setPasteFallbackText] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const [connState, setConnState] = useState<TakeoverConnectionState>("idle");
  const [frame, setFrame] = useState<TakeoverFrameSnapshot | null>(null);
  const [remoteRecovery, setRemoteRecovery] = useState<{ pending: string | null; origin?: string } | null>(null);
  const autoStartKeyRef = useRef<string | null>(null);
  const [viewerSessionId] = useState(createViewerSessionId);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const lockIdRef = useRef<string | undefined>(undefined);
  const streamModeRef = useRef<TakeoverMode>(initialMode ?? "control");
  const switchingRef = useRef(false);
  const switchingFrame = useRef<{ snap: TakeoverFrameSnapshot; image: Blob } | null>(null);
  const probingKeyboard = useRef(false);
  const cleanupRef = useRef<Promise<void>>(Promise.resolve());
  const takeoverSessionSeqRef = useRef(0);
  const viewportRevRef = useRef(0);
  const takeoverActiveRef = useRef(false);
  const frameGateRef = useRef(createFrameRevisionGate());
  const inputQueueRef = useRef(createSerialInputQueue());
  const inputInFlightCountRef = useRef(0);
  const lastFrameHashRef = useRef<string | undefined>(undefined);
  const frameKickRef = useRef<(() => void) | null>(null);
  const streamWsRef = useRef<WebSocket | null>(null);
  const streamWsActiveRef = useRef(false);
  const [painter] = useState(createPreviewPainter);
  const [streamTicketState, setStreamTicketState] = useState<{ ticket: string; path: string; seq: number } | null>(null);
  const inputRefreshTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const lastViewportRef = useRef<string>("");
  const resizeInFlightKeyRef = useRef<string>("");
  const lastAckFitViewportRef = useRef(false);
  const precomputedViewportRef = useRef<TakeoverViewportSpec | null>(null);
  const profileRef = useRef<{ id: string; nodeId?: string } | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const triggerElementRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const kbdProxyRef = useRef<HTMLInputElement | null>(null);
  const pasteFallbackRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const keyboardTarget = useRef<Promise<boolean> | null>(null);
  const keyboardViewport = useRef<{ height: number; reduced: boolean } | null>(null);
  const [hudTucked, setHudTucked] = useState(false);
  const revealTimer = useRef<number | null>(null);
  const cardSwipeRef = useRef<{ startX: number; startY: number; locked: "h" | "v" | null } | null>(null);
  const touchDragRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    accX: number;
    accY: number;
    moved: boolean;
  } | null>(null);
  const cursorPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const chipHoldTimerRef = useRef<number | null>(null);
  const chipLongPressedRef = useRef(false);
  const trackpadRef = useRef<{
    mode: "idle" | "one" | "two";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTs: number;
    moved: boolean;
    dragActive: boolean;
    holdTimer: number | null;
    lastMoveSentAt: number;
    lastScrollSentAt: number;
    accScrollX: number;
    accScrollY: number;
    lastTapTs: number;
    lastTapPos: { x: number; y: number } | null;
  }>({
    mode: "idle",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTs: 0,
    moved: false,
    dragActive: false,
    holdTimer: null,
    lastMoveSentAt: 0,
    lastScrollSentAt: 0,
    accScrollX: 0,
    accScrollY: 0,
    lastTapTs: 0,
    lastTapPos: null,
  });

  useEffect(() => {
    if (!open || !takeover || (!trackpadMode && !touchKeyboardOpen)) return;
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, takeover, trackpadMode, touchKeyboardOpen, fullscreen]);

  const p =
    profiles.find((item) => item.id === focus) ??
    profiles.find((item) => item.recovery?.pending) ??
    profiles.find(
      (item) => item.recovery?.paused || ["waiting_for_login", "needs_reauth"].includes(item.healthStatus)
    ) ??
    profiles.find((item) => item.id === manual);

  const activeProfileId = p?.id ?? "";
  const activeNodeId = p?.nodeId;
  const activeProfileKey = p ? `${p.nodeId}:${p.id}` : "";

  const closeStreamSocket = useCallback(() => {
    streamWsActiveRef.current = false;
    const ws = streamWsRef.current;
    streamWsRef.current = null;
    if (ws) {
      try {
        ws.close(1000, "Session closed");
      } catch {
        // Ignore already-closed WebSocket.
      }
    }
    painter.reset();
    setStreamTicketState(null);
  }, [painter]);

  const clearInputRefreshTimer = useCallback(() => {
    if (inputRefreshTimerRef.current !== null) {
      window.clearTimeout(inputRefreshTimerRef.current);
      inputRefreshTimerRef.current = null;
    }
  }, []);

  const applyFrameIfFresh = useCallback(
    (
      snap: TakeoverFrameSnapshot | null,
      reqSeq: number,
      sessionSeq: number,
      viewportRev: number,
      modeImage?: Blob | "response",
    ): boolean => {
      if (
        takeoverSessionSeqRef.current !== sessionSeq ||
        viewportRevRef.current !== viewportRev ||
        !snap || switchingRef.current || (snap.mode && snap.mode !== streamModeRef.current)
      ) {
        return false;
      }
      if (!frameGateRef.current.accept(reqSeq)) return false;
      const hash = extractFrameHash(snap);
      if (hash) lastFrameHashRef.current = hash;
      if (snap.lockId) lockIdRef.current = snap.lockId;

      if (snap.bandwidthProfile) setBandwidthProfile(snap.bandwidthProfile);
      if (modeImage && modeImage !== "response") {
        painter.push(modeImage, undefined, () => setStageTransitioning(false));
      } else if (snap.base64 && (!streamWsActiveRef.current || modeImage === "response")) {
        painter.push(`data:image/jpeg;base64,${snap.base64}`, undefined, () => setStageTransitioning(false));
      }
      setFrame(snap);
      setConnState("connected");
      return true;
    },
    [painter]
  );

  const resetSwitch = useCallback(() => {
    switchingRef.current = false;
    switchingFrame.current = null;
    setSwitchingMode(false);
  }, []);

  const dispatchStop = useCallback((leaving = false) => {
    closeStreamSocket();
    clearInputRefreshTimer();
    if (resizeTimerRef.current !== null) {
      window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
    takeoverSessionSeqRef.current += 1;
    resetSwitch();
    takeoverActiveRef.current = false;
    frameGateRef.current.reset();
    inputQueueRef.current.reset();
    inputInFlightCountRef.current = 0;
    lastFrameHashRef.current = undefined;
    lastViewportRef.current = "";
    resizeInFlightKeyRef.current = "";
    lastAckFitViewportRef.current = false;
    const target = profileRef.current;
    const activeLockId = lockIdRef.current;
    profileRef.current = null;
    lockIdRef.current = undefined;
    setTakeover(false);
    setTakeoverConflict(false);
    setStageTransitioning(false);
    setBusy(false);
    setFrame(null);
    setConnState("idle");
    if (!target || !adapter.takeover) return;
    const stop = () => adapter.takeover?.(target.id, "stop", {
      nodeId: target.nodeId,
      ...(activeLockId ? { lockId: activeLockId } : {}),
      sessionId: viewerSessionId,
    });
    // During pagehide the browser can discard queued tasks, so start the keepalive fetch now.
    cleanupRef.current = (leaving ? Promise.resolve(stop()) : cleanupRef.current.then(stop))
      .then(
        () => {
          refreshRef.current();
          if (adapter.mode === "cloud" && typeof window !== "undefined") {
            window.setTimeout(() => refreshRef.current(), 700);
          }
        },
        () => {
          refreshRef.current();
        },
      );
  }, [adapter, clearInputRefreshTimer, closeStreamSocket, resetSwitch]);

  const handleTerminalFailure = useCallback(
    (kind: "expired" | "disconnected") => {
      closeStreamSocket();
      clearInputRefreshTimer();
      takeoverSessionSeqRef.current += 1;
      resetSwitch();
      takeoverActiveRef.current = false;
      frameGateRef.current.reset();
      inputQueueRef.current.reset();
      inputInFlightCountRef.current = 0;
      lastFrameHashRef.current = undefined;
      resizeInFlightKeyRef.current = "";
      lockIdRef.current = undefined;
      setBusy(false);
      setFrame(null);
      setTakeover(false);
      setConnState(kind);
      setError(
        kind === "expired"
          ? "Session expired. Tap retry to reconnect."
          : "Connection lost. Reconnect when the device is online."
      );
    },
    [clearInputRefreshTimer, closeStreamSocket, resetSwitch]
  );

  useEffect(() => {
    closeStreamSocket();
    clearInputRefreshTimer();
    takeoverSessionSeqRef.current += 1;
    resetSwitch();
    takeoverActiveRef.current = false;
    frameGateRef.current.reset();
    inputQueueRef.current.reset();
    inputInFlightCountRef.current = 0;
    lastFrameHashRef.current = undefined;
    lastViewportRef.current = "";
    resizeInFlightKeyRef.current = "";
    lastAckFitViewportRef.current = false;
    lockIdRef.current = undefined;
    setDestination("");
    setRemoteRecovery(null);
    setOpen(studioOnly);
    setFullscreen(true);
    setFitViewport(true);
    setMagnified(false);
    setTakeoverConflict(false);
    streamModeRef.current = initialMode ?? "control";
    setStreamMode(streamModeRef.current);
    setTouchKeyboardOpen(false);
    setRemoteInputType(undefined);
    setPasteFallbackOpen(false);
    setPasteFallbackText("");
    setTakeover(false);
    setConnState("idle");
    setFrame(null);
    setStatusNote("");
    setError("");
  }, [activeProfileKey, clearInputRefreshTimer, closeStreamSocket, studioOnly, initialMode]);

  // Pin takeover overlay cleanly to visualViewport height, trap focus, and restore trigger focus on close (HH-66).
  useEffect(() => {
    if (!open || typeof window === "undefined") {
      setVisualHeight(null);
      return;
    }
    triggerElementRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const updateVisualHeight = () => {
      const vv = window.visualViewport;
      const height = vv ? Math.round(vv.height) : window.innerHeight;
      // Android Back can dismiss the keyboard without firing blur on the proxy.
      const keyboard = keyboardViewport.current;
      if (keyboard && height < keyboard.height - 100) keyboard.reduced = true;
      if (keyboard?.reduced && height >= keyboard.height - 24) kbdProxyRef.current?.blur();
      // Ignore transient visualViewport shrink while speculatively probing the touch keyboard
      // before an editable remote input is confirmed, preventing stage clipping on non-input taps.
      if (keyboard && document.activeElement === kbdProxyRef.current && !touchKeyboardOpenRef.current) {
        return;
      }
      overlayRef.current?.style.setProperty("--takeover-top", `${Math.round(vv?.offsetTop ?? 0)}px`);
      setVisualHeight(height);
    };
    updateVisualHeight();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateVisualHeight);
    vv?.addEventListener("scroll", updateVisualHeight);
    window.addEventListener("resize", updateVisualHeight);

    const focusRaf = window.requestAnimationFrame(() => {
      const overlay = overlayRef.current;
      if (!overlay || document.activeElement === kbdProxyRef.current || overlay.querySelector(".takeover-vault-sheet")) return;
      if (stageRef.current) {
        stageRef.current.focus({ preventScroll: true });
        return;
      }
      const focusables = getFocusableElements(overlay);
      (focusables[0] ?? overlay).focus({ preventScroll: true });
    });

    const onModalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.defaultPrevented || event.isComposing || composingRef.current || event.keyCode === 229) {
          return;
        }
        if (overlayRef.current?.querySelector(".takeover-vault-sheet")) {
          event.preventDefault();
          setVaultScope(null);
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const inStage =
          takeoverActiveRef.current &&
          Boolean(
            active &&
              ((stageRef.current && stageRef.current.contains(active)) ||
                active === kbdProxyRef.current),
          );
        if (inStage && closeBtnRef.current) {
          event.preventDefault();
          closeBtnRef.current.focus({ preventScroll: true });
          return;
        }
        dispatchStop();
        setRemoteRecovery(null);
        setFullscreen(false);
        setTouchKeyboardOpen(false);
        setOpen(false);
        onStudioClose?.();
        return;
      }
      if (event.key !== "Tab" || !overlayRef.current) return;
      const focusables = getFocusableElements(overlayRef.current.querySelector<HTMLElement>(".takeover-vault-sheet") ?? overlayRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        overlayRef.current.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? overlayRef.current.contains(active) : false;
      if (event.shiftKey) {
        if (!inside || active === first || active === overlayRef.current) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onModalKeyDown);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener("resize", updateVisualHeight);
      vv?.removeEventListener("scroll", updateVisualHeight);
      window.removeEventListener("resize", updateVisualHeight);
      window.removeEventListener("keydown", onModalKeyDown);
      const trigger = triggerElementRef.current;
      triggerElementRef.current = null;
      if (trigger && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [open, dispatchStop]);

  // Adaptive frame polling: fast smooth cadence when frames change / in watch mode, gentle backoff when idle.
  useEffect(() => {
    if (!open || !takeover || !activeProfileId || !adapter.takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let unchangedStreak = 0;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const nextDelayMs = () => {
      const isLocal = adapter.mode === "local";
      const isWatch = streamModeRef.current === "watch";
      const fastBase = isWatch ? (isLocal ? 360 : 540) : (isLocal ? 460 : 680);
      if (unchangedStreak === 0) return fastBase;
      if (unchangedStreak <= 2) return Math.round(fastBase * 1.45);
      return isLocal ? 1000 : 1350;
    };

    const scheduleNext = (delayOverride?: number) => {
      clearTimer();
      if (cancelled || streamWsActiveRef.current || document.hidden || takeoverSessionSeqRef.current !== sessionSeq) return;
      timer = window.setTimeout(() => {
        timer = null;
        void poll();
      }, delayOverride ?? nextDelayMs());
    };

    const poll = async () => {
      if (
        cancelled ||
        inFlight ||
        streamWsActiveRef.current ||
        switchingRef.current || inputInFlightCountRef.current > 0 ||
        document.hidden ||
        !adapter.takeover
      ) {
        if (!cancelled && !document.hidden && !streamWsActiveRef.current) scheduleNext(300);
        return;
      }
      inFlight = true;
      const viewportRev = viewportRevRef.current;
      const reqSeq = frameGateRef.current.next();
      try {
        const frameInput = lastFrameHashRef.current
          ? { nodeId: activeNodeId, ifNoneMatch: lastFrameHashRef.current }
          : { nodeId: activeNodeId };
        const res = await adapter.takeover(activeProfileId, "frame", frameInput);
        if (cancelled || streamWsActiveRef.current || takeoverSessionSeqRef.current !== sessionSeq) return;
        consecutiveFailures = 0;
        if (viewportRevRef.current !== viewportRev) {
          scheduleNext(200);
          return;
        }
        if (isUnchangedFrameResponse(res)) {
          if (!frameGateRef.current.accept(reqSeq)) {
            scheduleNext();
            return;
          }
          const meta = extractUnchangedMetadata(res);
          if (meta?.mode && meta.mode !== streamModeRef.current) { scheduleNext(); return; }
          if (meta?.frameHash) {
            lastFrameHashRef.current = meta.frameHash;
          }

          if (meta?.bandwidthProfile) setBandwidthProfile(meta.bandwidthProfile);
          if (meta) {
            setFrame((prev) => (prev ? mergeUnchangedFrameMetadata(prev, meta) : prev));
          }
          unchangedStreak = meta?.agentAction ? 0 : Math.min(6, unchangedStreak + 1);
          setConnState("connected");
          scheduleNext();
          return;
        }
        const snap = extractFrame(res);
        if (snap) {
          unchangedStreak = 0;
          applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev);
        }
        scheduleNext();
      } catch (err) {
        if (cancelled || takeoverSessionSeqRef.current !== sessionSeq) return;
        const failure = classifyTakeoverFailure(err);
        if (failure === "expired" || failure === "disconnected") {
          handleTerminalFailure(failure);
          return;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= 3) {
          handleTerminalFailure("disconnected");
          return;
        }
        scheduleNext(1000);
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimer();
      } else {
        unchangedStreak = 0;
        void poll();
      }
    };
    scheduleNext(adapter.mode === "local" ? 320 : 500);
    document.addEventListener("visibilitychange", onVisibilityChange);
    frameKickRef.current = () => {
      unchangedStreak = 0;
      clearTimer();
      void poll();
    };
    return () => {
      cancelled = true;
      frameKickRef.current = null;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [open, takeover, activeProfileId, activeNodeId, adapter, applyFrameIfFresh, handleTerminalFailure]);

  // Unified zero-base64 binary WebSocket push stream (local, Tailscale, Cloudflare Relay).
  // Automatically falls back to adaptive HTTP polling above if WS is unavailable or drops.
  useEffect(() => {
    if (
      !open ||
      !takeover ||
      !streamTicketState ||
      !adapter.resolveTakeoverStreamUrl ||
      typeof WebSocket === "undefined"
    ) {
      return;
    }
    const { ticket, path, seq } = streamTicketState;
    if (takeoverSessionSeqRef.current !== seq) return;
    const wsUrl = adapter.resolveTakeoverStreamUrl(path, ticket);
    if (!wsUrl) return;
    try {
      const parsedWs = new URL(wsUrl);
      if (parsedWs.protocol !== "ws:" && parsedWs.protocol !== "wss:") return;
    } catch {
      return;
    }

    let closed = false;
    let firstFrameSeen = false;
    let firstFrameTimer: number | null = null;
    let lastMetadata: TakeoverFrameSnapshot | null = null;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
    } catch {
      return;
    }
    streamWsRef.current = ws;

    const clearTimers = () => {
      if (firstFrameTimer !== null) {
        window.clearTimeout(firstFrameTimer);
        firstFrameTimer = null;
      }
    };

    const fallbackToHttp = (reason: string) => {
      if (closed) return;
      closed = true;
      clearTimers();
      streamWsActiveRef.current = false;
      if (streamWsRef.current === ws) streamWsRef.current = null;
      try {
        ws.close(1000, reason);
      } catch {
        // Ignore already-closed WebSocket.
      }
      if (takeoverSessionSeqRef.current === seq) {
        frameKickRef.current?.();
      }
    };

    let deferredAcks = 0;
    const acknowledge = () => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send('{"type":"ack"}');
      } catch {
        fallbackToHttp("ACK failed");
      }
    };
    const resumeViewer = () => {
      if (document.hidden) return;
      while (deferredAcks > 0) {
        deferredAcks--;
        acknowledge();
      }
    };
    document.addEventListener("visibilitychange", resumeViewer);

    ws.onopen = () => {
      if (closed || takeoverSessionSeqRef.current !== seq) {
        ws.close(1000, "Stale session");
        return;
      }
      // Keep HTTP fallback armed until the first valid WS binary frame arrives.
      firstFrameTimer = window.setTimeout(() => {
        if (!firstFrameSeen) {
          fallbackToHttp("First frame timeout");
        }
      }, 4_000);
    };

    ws.onmessage = (evt) => {
      if (closed || streamWsRef.current !== ws || takeoverSessionSeqRef.current !== seq) return;
      if (!(evt.data instanceof ArrayBuffer)) {
        fallbackToHttp("Unexpected frame type");
        return;
      }
      const decoded = decodeTakeoverStreamPacket(evt.data);
      if (!decoded || decoded.header.type !== "takeover_frame_push") {
        fallbackToHttp("Frame decode error");
        return;
      }
      if (!firstFrameSeen) {
        firstFrameSeen = true;
        if (firstFrameTimer !== null) {
          window.clearTimeout(firstFrameTimer);
          firstFrameTimer = null;
        }
        streamWsActiveRef.current = true;
      }
      const hdr = decoded.header;
      // A visible viewer can acknowledge immediately. Withhold credits
      // while backgrounded so a hidden tab doesn't consume a live stream.
      if (document.hidden) deferredAcks++;
      else acknowledge();
      // Acknowledge stale packets, but only the mode RPC can change ownership.
      if (closed || (!switchingRef.current && hdr.mode && hdr.mode !== streamModeRef.current)) return;
      const nextSnap: TakeoverFrameSnapshot = {
        profileId: typeof hdr.profileId === "string" ? hdr.profileId : activeProfileId,
        mimeType: "image/jpeg",
        base64: "",
        width: typeof hdr.width === "number" ? hdr.width : 1280,
        height: typeof hdr.height === "number" ? hdr.height : 800,
        url: typeof hdr.url === "string" ? hdr.url : "",
        origin: typeof hdr.origin === "string" ? hdr.origin : null,
        title: typeof hdr.title === "string" ? hdr.title : "",
        timestamp: typeof hdr.timestamp === "string" ? hdr.timestamp : new Date().toISOString(),
        hasVaultEntry: hdr.hasVaultEntry === true,
        ...(typeof hdr.frameHash === "string" ? { frameHash: hdr.frameHash } : {}),
        ...(typeof hdr.frameRevision === "number" ? { frameRevision: hdr.frameRevision } : {}),
        ...(hdr.mode === "watch" || hdr.mode === "control" ? { mode: hdr.mode } : {}),
        ...(typeof hdr.suspendedAgents === "boolean" ? { suspendedAgents: hdr.suspendedAgents } : {}),
        ...(hdr.bandwidthProfile === "high" ||
        hdr.bandwidthProfile === "balanced" ||
        hdr.bandwidthProfile === "low" ||
        hdr.bandwidthProfile === "cellular"
          ? { bandwidthProfile: hdr.bandwidthProfile }
          : {}),
        ...(typeof hdr.lockId === "string" ? { lockId: hdr.lockId } : {}),
        ...(typeof hdr.lockExpiresAt === "string" ? { lockExpiresAt: hdr.lockExpiresAt } : {}),
        ...(hdr.agentAction !== undefined ? { agentAction: hdr.agentAction as TakeoverAgentAction | null } : {}),
        ...(hdr.barrier !== undefined ? { barrier: hdr.barrier as TakeoverBarrierClassification | null } : {}),
        ...(hdr.activeInput !== undefined ? { activeInput: hdr.activeInput as TakeoverFrameSnapshot["activeInput"] } : {}),
        ...(Array.isArray(hdr.openPages) ? { openPages: hdr.openPages as TakeoverOpenPageSummary[] } : {}),
      };
      if (switchingRef.current) {
        // A quiet page may send its only resized JPEG before the mode request returns.
        if (nextSnap.mode && nextSnap.mode !== streamModeRef.current && decoded.imageBytes.byteLength) {
          switchingFrame.current = { snap: nextSnap, image: new Blob([decoded.imageBytes], { type: "image/jpeg" }) };
        }
        return;
      }
      if (decoded.imageBytes.byteLength) {
        painter.push(
          new Blob([decoded.imageBytes], { type: "image/jpeg" }),
          () => {
            if (closed) return;
            lastFrameHashRef.current = undefined;
            fallbackToHttp("Image decode failed");
          },
          () => {
            if (!closed) setStageTransitioning(false);
          },
        );
      }
      if (decoded.imageBytes.byteLength) lastFrameHashRef.current = nextSnap.frameHash;
      if (nextSnap.lockId) lockIdRef.current = nextSnap.lockId;
      if (samePreviewMetadata(lastMetadata, nextSnap)) return;
      lastMetadata = nextSnap;
      if (nextSnap.bandwidthProfile) setBandwidthProfile(nextSnap.bandwidthProfile);
      setFrame(previous => nextSnap.activeInput === undefined && previous?.url === nextSnap.url
        ? { ...nextSnap, activeInput: previous.activeInput } : nextSnap);
      setConnState("connected");
    };

    const handleDrop = () => fallbackToHttp("Stream closed");
    ws.onerror = handleDrop;
    ws.onclose = handleDrop;

    return () => {
      document.removeEventListener("visibilitychange", resumeViewer);
      closed = true;
      clearTimers();
      streamWsActiveRef.current = false;
      if (streamWsRef.current === ws) streamWsRef.current = null;
      try {
        ws.close(1000, "Effect cleanup");
      } catch {
        // Ignore already-closed WebSocket.
      }
    };
  }, [open, takeover, streamTicketState, activeProfileId, adapter, painter]);

  // Precompute the viewer's device viewport as soon as Studio opens (even in Watch mode)
  // so tapping Take Over sends the exact target screen size atomically in a single roundtrip.
  useEffect(() => {
    if (!open) {
      precomputedViewportRef.current = null;
      return;
    }
    const updateSpec = () => {
      precomputedViewportRef.current = computeDesiredViewport(stageRef.current);
    };
    updateSpec();
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateSpec);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, fullscreen]);

  // Fit is on by default in Control. Watch always preserves the remote viewport.
  useEffect(() => {
    if (!open || !takeover || touchKeyboardOpen || streamMode !== "control" || !activeProfileId || !adapter.takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    if (!fitViewport) {
      if (!lastAckFitViewportRef.current) return;
      void inputQueueRef.current.enqueue(
        async () => {
          if (
            takeoverSessionSeqRef.current !== sessionSeq ||
            switchingRef.current ||
            streamModeRef.current !== "control" ||
            !adapter.takeover
          ) {
            return null;
          }
          const reqSeq = frameGateRef.current.next();
          inputInFlightCountRef.current += 1;
          setStageTransitioning(true);
          try {
            const res = await adapter.takeover(activeProfileId, "input", {
              nodeId: activeNodeId,
              ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
              sessionId: viewerSessionId,
              event: { type: "reset_viewport" },
            });
            if (takeoverSessionSeqRef.current !== sessionSeq) return null;
            resizeInFlightKeyRef.current = "";
            lastViewportRef.current = "";
            lastAckFitViewportRef.current = false;
            viewportRevRef.current += 1;
            const ackViewportRev = viewportRevRef.current;
            const snap = extractFrame(res);
            if (snap) {
              applyFrameIfFresh(snap, reqSeq, sessionSeq, ackViewportRev);
            } else {
              lastFrameHashRef.current = undefined;
              frameKickRef.current?.();
            }
            return snap;
          } catch {
            if (takeoverSessionSeqRef.current !== sessionSeq) return null;
            setStageTransitioning(false);
            setFitViewport(true);
            setError("Could not restore browser viewport.");
            return null;
          } finally {
            inputInFlightCountRef.current = Math.max(0, inputInFlightCountRef.current - 1);
          }
        },
        () => takeoverSessionSeqRef.current === sessionSeq,
      );
      return;
    }
    const scheduleResize = () => {
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      // Never send a remote viewport resize while the touch keyboard proxy is focused or probing.
      if (
        touchKeyboardOpenRef.current ||
        keyboardViewport.current !== null ||
        document.activeElement === kbdProxyRef.current
      ) {
        return;
      }
      const delayMs = lastViewportRef.current === "" ? 0 : 140;
      resizeTimerRef.current = window.setTimeout(() => {
        if (
          takeoverSessionSeqRef.current !== sessionSeq ||
          switchingRef.current || streamModeRef.current !== "control" ||
          touchKeyboardOpenRef.current ||
          keyboardViewport.current !== null ||
          document.activeElement === kbdProxyRef.current ||
          !adapter.takeover
        ) {
          return;
        }
        const spec = computeDesiredViewport(stageRef.current);
        const key = `${spec.width}x${spec.height}:${spec.isMobile ? 1 : 0}`;
        if (lastViewportRef.current === key || resizeInFlightKeyRef.current === key) return;
        resizeInFlightKeyRef.current = key;
        void inputQueueRef.current.enqueue(
          async () => {
            if (
              takeoverSessionSeqRef.current !== sessionSeq ||
              switchingRef.current || streamModeRef.current !== "control" ||
              !adapter.takeover
            ) {
              resizeInFlightKeyRef.current = "";
              return null;
            }
            if (lastViewportRef.current === key) {
              resizeInFlightKeyRef.current = "";
              return null;
            }
            const reqSeq = frameGateRef.current.next();
            inputInFlightCountRef.current += 1;
            setStageTransitioning(true);
            try {
              const res = await adapter.takeover(activeProfileId, "input", {
                nodeId: activeNodeId,
                ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
                sessionId: viewerSessionId,
                event: {
                  type: "resize",
                  width: spec.width,
                  height: spec.height,
                  deviceScaleFactor: spec.deviceScaleFactor,
                  isMobile: spec.isMobile,
                },
              });
              if (takeoverSessionSeqRef.current !== sessionSeq) return null;
              resizeInFlightKeyRef.current = "";
              lastViewportRef.current = key;
              lastAckFitViewportRef.current = true;
              viewportRevRef.current += 1;
              const ackViewportRev = viewportRevRef.current;
              const snap = extractFrame(res);
              if (snap) {
                applyFrameIfFresh(snap, reqSeq, sessionSeq, ackViewportRev);
              } else {
                lastFrameHashRef.current = undefined;
                clearInputRefreshTimer();
                inputRefreshTimerRef.current = window.setTimeout(() => {
                  if (
                    takeoverSessionSeqRef.current === sessionSeq &&
                    viewportRevRef.current === ackViewportRev
                  ) {
                    frameKickRef.current?.();
                  }
                }, 150);
              }
              return snap;
            } catch {
              if (takeoverSessionSeqRef.current !== sessionSeq) return null;
              setStageTransitioning(false);
              resizeInFlightKeyRef.current = "";
              if (!lastAckFitViewportRef.current) {
                setFitViewport(false);
              }
              setError("Could not resize remote viewport.");
              return null;
            } finally {
              inputInFlightCountRef.current = Math.max(0, inputInFlightCountRef.current - 1);
            }
          },
          () => takeoverSessionSeqRef.current === sessionSeq,
        );
      }, delayMs);
    };
    scheduleResize();
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return () => {
        if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      };
    }
    const ro = new ResizeObserver(() => scheduleResize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
    };
  }, [
    open,
    takeover,
    streamMode,
    touchKeyboardOpen,
    fitViewport,
    fullscreen,
    activeProfileId,
    activeNodeId,
    adapter,
    applyFrameIfFresh,
    clearInputRefreshTimer,
  ]);

  useEffect(() => {
    // A tab close or reload need not unmount React. Release only this viewer's
    // acquired lock. A backgrounded or back-forward cached page can still return.
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted && streamModeRef.current === "control" && lockIdRef.current) dispatchStop(true);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      dispatchStop();
    };
  }, [dispatchStop, activeProfileKey]);

  const pending = remoteRecovery?.pending ?? p?.recovery?.pending;
  const optional =
    !handoffId && !pending && !p?.recovery?.paused && !["waiting_for_login", "needs_reauth"].includes(p?.healthStatus ?? "");
  const { readable, sites, wildcard } = useMemo(() => {
    const now = Date.now();
    const list = policies.filter(
      (r) =>
        r.profileId === p?.id &&
        r.nodeId === p?.nodeId &&
        r.readAllowed &&
        !r.revokedAt &&
        (!r.expiresAt || Date.parse(r.expiresAt) > now) &&
        r.origin.startsWith("https://") &&
        r.actionRules?.read !== "block"
    );
    return {
      readable: list,
      sites: [...new Set(list.filter((r) => !r.origin.includes("*")).map((r) => r.origin))].sort(),
      wildcard: list.some((r) => r.origin.includes("*")),
    };
  }, [policies, p?.id, p?.nodeId]);
  const needsHost = wildcard || sites.length === 0;
  const fixedOrigin = remoteRecovery?.origin ?? (pending || p?.recovery?.paused ? p?.recovery?.origin : undefined);
  const parsed = normalizeSiteOriginInput(destination);
  const selected =
    parsed.ok && !parsed.isWildcard && parsed.origin.startsWith("https://") &&
    (readable.length === 0 || readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin)))
      ? parsed.origin
      : undefined;
  const origin =
    fixedOrigin ??
    (destination ? selected : p?.loginOrigin ?? (sites.length === 1 ? sites[0] : undefined));
  const invalidSite = !fixedOrigin && !!destination && !selected;
  const device = useMemo(() => nodes.find((n) => n.id === p?.nodeId), [nodes, p?.nodeId]);
  const client = useMemo(() => {
    const matches = policies.filter(
      (r) => r.nodeId === p?.nodeId && r.profileId === p?.id && r.origin === origin && !r.revokedAt
    );
    return matches.length === 1
      ? clients.find((c) => c.nodeId === p?.nodeId && c.id === matches[0]?.clientId)
      : undefined;
  }, [policies, clients, p?.nodeId, p?.id, origin]);
  const canTakeover = Boolean(adapter.takeover);

  const clearTrackpadHoldTimer = () => {
    if (trackpadRef.current.holdTimer !== null) {
      window.clearTimeout(trackpadRef.current.holdTimer);
      trackpadRef.current.holdTimer = null;
    }
  };

  const clearChipHoldTimer = () => {
    if (chipHoldTimerRef.current !== null) {
      window.clearTimeout(chipHoldTimerRef.current);
      chipHoldTimerRef.current = null;
    }
  };

  const handleClose = () => {
    clearTrackpadHoldTimer();
    clearChipHoldTimer();
    const hadActiveDrag = trackpadRef.current.dragActive;
    const dragPos = cursorPosRef.current;
    trackpadRef.current.mode = "idle";
    trackpadRef.current.dragActive = false;
    setCursorDragging(false);
    setTrackpadMode(false);
    setPagesExpanded(false);
    cursorPosRef.current = null;
    if (hadActiveDrag && dragPos && profileRef.current && adapter.takeover) {
      const target = profileRef.current;
      const activeLockId = lockIdRef.current;
      cleanupRef.current = cleanupRef.current
        .then(() =>
          adapter.takeover?.(target.id, "input", {
            nodeId: target.nodeId,
            ...(activeLockId ? { lockId: activeLockId } : {}),
            sessionId: viewerSessionId,
            event: { type: "mouse_up", x: dragPos.x, y: dragPos.y, button: "left" },
          }),
        )
        .then(() => {}, () => {});
    }
    dispatchStop();
    setRemoteRecovery(null);
    setFullscreen(false);
    setTouchKeyboardOpen(false);
    setPasteFallbackOpen(false);
    setPasteFallbackText("");
    setOpen(false);
    onStudioClose?.();
  };

  const runAction = async (
    kind: "start" | "autofill" | "resume",
    explicitOrigin?: string,
    opts?: {
      force?: boolean;
      mode?: TakeoverMode;
      accountId?: string;
      fillMode?: "login" | "totp" | "secret";
      scope?: "origin" | "search";
    },
  ) => {
    if (!p || !adapter.takeover || busy) return;
    const effectiveOrigin = explicitOrigin ?? origin;
    const requestedMode = opts?.mode ?? streamModeRef.current;
    const sessionSeq = kind === "start" ? ++takeoverSessionSeqRef.current : takeoverSessionSeqRef.current;
    if (kind === "start") {
      resetSwitch();
      frameGateRef.current.reset();
      inputQueueRef.current.reset();
      lastFrameHashRef.current = undefined;
      lastViewportRef.current = "";
      resizeInFlightKeyRef.current = "";
    }
    const reqSeq = frameGateRef.current.next();
    setBusy(true);
    setError("");
    setStatusNote("");
    setTakeoverConflict(false);
    if (kind === "start") {
      setFrame(null);
      setConnState("connecting");
    }
    try {
      await cleanupRef.current;
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const initialViewport =
        kind === "start" && requestedMode === "control" && fitViewport
          ? computeDesiredViewport(stageRef.current)
          : undefined;
      const request = adapter.takeover(p.id, kind, {
        nodeId: p.nodeId,
        origin: kind === "start" && (handoffId || requestedMode === "watch") ? undefined : effectiveOrigin,
        ...(kind === "autofill"
          ? { accountId: opts?.accountId, fillMode: opts?.fillMode, ...(opts?.scope ? { scope: opts.scope } : {}) }
          : {}),
        ...(kind === "start" && handoffId ? { handoffId } : {}),
        ...(kind === "start"
          ? {
              mode: requestedMode,
              ...(opts?.force ? { force: true } : {}),
              ...(manualBandwidthRef.current ? { bandwidthProfile: manualBandwidthRef.current } : {}),
            }
          : {}),
        ...(initialViewport ? { viewport: initialViewport } : {}),
        ...(kind !== "start" && lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
        pending,
        ...(kind === "resume" && opts?.force && !pending ? { force: true } : {}),
        confirm: true,
        remote: true,
      });
      if (kind === "start") {
        profileRef.current = { id: p.id, nodeId: p.nodeId };
        cleanupRef.current = request.then(() => {}, () => {});
      }
      const res = await request;
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const snap = extractFrame(res);
      const resMode = extractResponseMode(res) ?? requestedMode;
      const resLockId = extractResponseLockId(res);
      if (resLockId) lockIdRef.current = resLockId;
      if (kind === "start") {
        viewportRevRef.current += 1;
        const ackViewportRev = viewportRevRef.current;
        streamModeRef.current = resMode;
        setStreamMode(resMode);
        if (snap) applyFrameIfFresh(snap, reqSeq, sessionSeq, ackViewportRev);
        if (initialViewport) {
          lastViewportRef.current = `${initialViewport.width}x${initialViewport.height}:${initialViewport.isMobile ? 1 : 0}`;
          lastAckFitViewportRef.current = true;
        } else {
          lastViewportRef.current = "";
          lastAckFitViewportRef.current = false;
        }
        if (res && !("base64" in res)) {
          setRemoteRecovery({ pending: res.pending ?? null, origin: res.origin });
        }
        if (
          res &&
          typeof (res as { streamTicket?: unknown }).streamTicket === "string" &&
          typeof (res as { streamPath?: unknown }).streamPath === "string"
        ) {
          setStreamTicketState({
            ticket: (res as { streamTicket: string }).streamTicket,
            path: (res as { streamPath: string }).streamPath,
            seq: sessionSeq,
          });
        }
        takeoverActiveRef.current = true;
        setTakeover(true);
        setConnState(snap ? "connected" : "connecting");
      } else if (kind === "autofill") {
        const viewportRev = viewportRevRef.current;
        if (snap) applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev);
        setStatusNote("Vault autofill sent");
        clearInputRefreshTimer();
        inputRefreshTimerRef.current = window.setTimeout(() => {
          if (
            takeoverSessionSeqRef.current === sessionSeq &&
            viewportRevRef.current === viewportRev
          ) {
            frameKickRef.current?.();
          }
        }, 400);
      } else if (kind === "resume") {
        profileRef.current = null;
        setRemoteRecovery(null);
        setFullscreen(false);
        setTouchKeyboardOpen(false);
        dispatchStop();
        setOpen(false);
        onStudioClose?.();
      }
      refresh();
    } catch (e) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      if (kind === "start") profileRef.current = null;
      const errCode =
        e && typeof e === "object" && "code" in e && typeof e.code === "string" ? e.code : undefined;
      const errStatus =
        e && typeof e === "object" && "status" in e && typeof e.status === "number" ? e.status : undefined;
      const errMsg = e instanceof Error && e.message ? e.message : "";
      if (
        kind === "start" &&
        (errCode === "TAKEOVER_ACTIVE" ||
          errStatus === 409 ||
          /owns this stream|active takeover|another session holds/i.test(errMsg))
      ) {
        setTakeoverConflict(true);
      }
      const failure = classifyTakeoverFailure(e);
      if (kind === "start") setConnState(failure === "transient" ? "idle" : failure);
      setError(errMsg || "Couldn't connect. Check that the device is online.");
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) setBusy(false);
    }
  };

  const switchStreamMode = async (nextMode: TakeoverMode) => {
    if (!p || !adapter.takeover || !takeover || busy || switchingRef.current || nextMode === streamModeRef.current) return;
    if (nextMode === "watch" && pending) {
      setStatusNote("Finish verifying the interrupted action before handing back.");
      return;
    }
    const sessionSeq = takeoverSessionSeqRef.current;
    switchingRef.current = true;
    switchingFrame.current = null;
    viewportRevRef.current += 1;
    setSwitchingMode(true);
    setStageTransitioning(true);
    setMagnified(false);
    showHud();
    touchDragRef.current = null;
    // Finish in-flight input before releasing the lock. New gestures are blocked.
    await inputQueueRef.current.enqueue(async () => true);
    if (takeoverSessionSeqRef.current !== sessionSeq) return;
    setError("");
    setStatusNote(nextMode === "control" ? "Taking control…" : "Handing back…");
    if (nextMode === "watch") {
      clearTrackpadHoldTimer();
      const shouldReleaseDrag = trackpadRef.current.dragActive && cursorPosRef.current;
      const dragPos = cursorPosRef.current;
      trackpadRef.current.mode = "idle";
      trackpadRef.current.dragActive = false;
      setCursorDragging(false);
      setTrackpadMode(false);
      if (shouldReleaseDrag && dragPos) {
        await adapter.takeover(p.id, "input", {
          nodeId: p.nodeId,
          ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
          sessionId: viewerSessionId,
          event: { type: "mouse_up", x: dragPos.x, y: dragPos.y, button: "left" },
        }).catch(() => {});
        if (takeoverSessionSeqRef.current !== sessionSeq) return;
      }
    }
    if (nextMode === "watch" && touchKeyboardOpen) {
      setTouchKeyboardOpen(false);
      kbdProxyRef.current?.blur();
    }
    try {
      const action = nextMode === "control" ? "take_control" : "release_control";
      const precomputedViewport =
        nextMode === "control" && fitViewport
          ? (precomputedViewportRef.current ?? computeDesiredViewport(stageRef.current))
          : undefined;
      const res = await adapter.takeover(p.id, action, {
        nodeId: p.nodeId,
        mode: nextMode,
        ...(nextMode === "watch" && !pending ? { force: true } : {}),
        ...(precomputedViewport ? { viewport: precomputedViewport } : {}),
        ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
      });
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const confirmedMode = extractResponseMode(res) ?? nextMode;
      const resLockId = extractResponseLockId(res);
      if (resLockId) lockIdRef.current = resLockId;
      if (confirmedMode === "watch") {
        lastViewportRef.current = "";
        resizeInFlightKeyRef.current = "";
        lastAckFitViewportRef.current = false;
      } else if (confirmedMode === "control" && precomputedViewport) {
        lastViewportRef.current = `${precomputedViewport.width}x${precomputedViewport.height}:${precomputedViewport.isMobile ? 1 : 0}`;
        resizeInFlightKeyRef.current = "";
        lastAckFitViewportRef.current = true;
      }
      streamModeRef.current = confirmedMode;
      switchingRef.current = false;
      const viewportRev = ++viewportRevRef.current;
      const reqSeq = frameGateRef.current.next();
      setStreamMode(confirmedMode);
      const snap = extractFrame(res);
      const buffered = switchingFrame.current as { snap: TakeoverFrameSnapshot; image: Blob } | null;
      if (buffered && buffered.snap.mode === confirmedMode &&
          (!snap?.base64 || (buffered.snap.frameRevision ?? 0) > (snap.frameRevision ?? 0))) {
        applyFrameIfFresh(buffered.snap, reqSeq, sessionSeq, viewportRev, buffered.image);
      } else if (snap) {
        applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev, "response");
      } else {
        frameKickRef.current?.();
      }
      setStatusNote(confirmedMode === "control" ? "In control" : "Watching live");
      refresh();
    } catch (err) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      setStageTransitioning(false);
      setStatusNote("");
      setError(err instanceof Error && err.message ? err.message : "Could not switch stream mode.");
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) {
        resetSwitch();
      }
    }
  };

  const cycleBandwidthProfile = async () => {
    if (!p || !adapter.takeover || !takeover || busy) return;
    const idx = BANDWIDTH_CYCLE.findIndex((item) => item.id === bandwidthProfile);
    const nextEntry = BANDWIDTH_CYCLE[(idx + 1) % BANDWIDTH_CYCLE.length]!;
    const prevBw = bandwidthProfile;
    const prevManual = manualBandwidthRef.current;
    manualBandwidthRef.current = nextEntry.id;
    setBandwidthProfile(nextEntry.id);
    setStatusNote(`Stream quality: ${nextEntry.label}`);
    try {
      await adapter.takeover(p.id, "set_bandwidth", {
        nodeId: p.nodeId,
        bandwidthProfile: nextEntry.id,
        ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
      });
      frameKickRef.current?.();
    } catch {
      manualBandwidthRef.current = prevManual;
      setBandwidthProfile(prevBw);
      setStatusNote("");
    }
  };

  const runActionRef = useRef(runAction);
  runActionRef.current = runAction;
  const canImmediateStart = Boolean(studioOnly || initialMode === "watch" || handoffId || (origin && !invalidSite));
  useEffect(() => {
    if ((!autoStart && !studioOnly) || !activeProfileKey || !canTakeover) return;
    const targetMode = initialMode ?? "control";
    const key = JSON.stringify([activeProfileKey, handoffId ?? "", targetMode, studioOnly ? "studio" : "card"]);
    if (autoStartKeyRef.current === key) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || autoStartKeyRef.current === key) return;
      autoStartKeyRef.current = key;
      streamModeRef.current = targetMode;
      setStreamMode(targetMode);
      setFullscreen(true);
      setOpen(true);
      if (studioOnly || targetMode === "watch" || handoffId) {
        void runActionRef.current("start", undefined, { mode: targetMode });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [autoStart, studioOnly, activeProfileKey, canTakeover, handoffId, initialMode]);

  const showHud = useCallback(() => {
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    revealTimer.current = null;
    setHudTucked(false);
  }, []);
  const vaultOrigin = isHttpsOrigin(frame?.origin) ? frame.origin : "";
  const vaultKey = open && takeover && streamMode === "control" && connState === "connected" && vaultOrigin
    ? JSON.stringify([activeProfileKey, viewerSessionId, lockIdRef.current, vaultOrigin]) : "";
  const vaultOpen = !!vaultKey && vaultScope === vaultKey;
  useEffect(() => { setVaultScope(null); }, [vaultKey]);
  const barrierKey = frame?.barrier ? `${frame.url}|${frame.barrier.barrierKind}` : null;
  const visibleBarrier = frame?.barrier && barrierKey !== dismissedBarrierKey ? frame.barrier : null;
  const hudPinned = vaultOpen || !open || !takeover || busy || switchingMode || pagesExpanded ||
    pasteFallbackOpen || !!error || !!visibleBarrier;
  useEffect(() => {
    showHud();
    return () => {
      if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    };
  }, [hudPinned, streamMode, activeProfileKey, showHud]);

  if (!p) return null;

  const hudHidden = hudTucked && !hudPinned && !touchKeyboardOpen;
  const tuckHud = () => {
    if (hudPinned) return;
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    else setHudTucked(true);
    revealTimer.current = window.setTimeout(showHud, 2700);
  };

  const dispatchSingleInput = async (
    event: TakeoverInputEvent,
    sessionSeq: number,
  ): Promise<{ frame: TakeoverFrameSnapshot | null; raw: TakeoverCallResult } | null> => {
    if (!adapter.takeover || streamModeRef.current !== "control" || takeoverSessionSeqRef.current !== sessionSeq) return null;
    const viewportRev = viewportRevRef.current;
    const reqSeq = frameGateRef.current.next();
    inputInFlightCountRef.current += 1;
    try {
      const res = await adapter.takeover(p.id, "input", {
        nodeId: p.nodeId,
        ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
        event,
      });
      if (takeoverSessionSeqRef.current !== sessionSeq) return null;
      const snap = extractFrame(res);
      if (streamWsActiveRef.current && snap?.activeInput !== undefined) {
        setFrame(prev => prev && prev.origin === snap.origin && !sameActiveInput(prev.activeInput, snap.activeInput)
          ? { ...prev, activeInput: snap.activeInput } : prev);
      }
      if (snap && !streamWsActiveRef.current && event.type !== "clipboard_read") {
        applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev);
      }
      if (event.type !== "clipboard_read" && !streamWsActiveRef.current) {
        clearInputRefreshTimer();
        inputRefreshTimerRef.current = window.setTimeout(() => {
          if (
            takeoverSessionSeqRef.current === sessionSeq &&
            viewportRevRef.current === viewportRev
          ) {
            frameKickRef.current?.();
          }
        }, 350);
      }
      return { frame: snap, raw: res };
    } catch (err) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return null;
      const code =
        err && typeof err === "object" && "code" in err && typeof err.code === "string"
          ? err.code
          : undefined;
      if (code === "E2EE_UNAVAILABLE" && err instanceof Error && err.message) {
        setError(err.message);
        return null;
      }
      const failure = classifyTakeoverFailure(err);
      if (failure === "expired" || failure === "disconnected") {
        handleTerminalFailure(failure);
        return null;
      }
      setError("Failed to forward input.");
      return null;
    } finally {
      inputInFlightCountRef.current = Math.max(0, inputInFlightCountRef.current - 1);
    }
  };

  const sendInputRaw = (event: TakeoverInputEvent): Promise<TakeoverCallResult> => {
    if (!p || !adapter.takeover || !takeover || switchingRef.current || streamModeRef.current !== "control") return Promise.resolve(undefined);
    const sessionSeq = takeoverSessionSeqRef.current;
    return inputQueueRef.current
      .enqueue(
        () => dispatchSingleInput(event, sessionSeq),
        () => takeoverSessionSeqRef.current === sessionSeq,
      )
      .then((res) => (res ? res.raw : undefined));
  };

  const sendInput = (event: TakeoverInputEvent): Promise<TakeoverFrameSnapshot | null> => {
    if (!p || !adapter.takeover || !takeover || switchingRef.current || streamModeRef.current !== "control") return Promise.resolve(null);
    const sessionSeq = takeoverSessionSeqRef.current;
    if (event.type === "move" || event.type === "scroll") {
      inputQueueRef.current.enqueueMotion(event, next => dispatchSingleInput(next, sessionSeq),
        () => takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control");
      return Promise.resolve(null);
    }
    return inputQueueRef.current
      .enqueue(
        () => dispatchSingleInput(event, sessionSeq),
        () => takeoverSessionSeqRef.current === sessionSeq,
      )
      .then((res) => (res ? res.frame : null));
  };

  const submitRemotePaste = async (rawText: string) => {
    if (!takeover) return;
    const bounded = rawText.slice(0, 16_384);
    if (!bounded) {
      setError("");
      setStatusNote("Clipboard is empty");
      return;
    }
    setError("");
    setPasteFallbackOpen(false);
    setPasteFallbackText("");
    const result = await sendInputRaw({ type: "paste", text: bounded });
    if (result !== undefined) {
      setStatusNote("Pasted");
    }
  };

  const handleQuickPaste = async () => {
    if (!takeover || busy) return;
    setError("");
    if (typeof navigator === "undefined" || typeof navigator.clipboard?.readText !== "function") {
      setPasteFallbackOpen(true);
      setPasteFallbackText("");
      window.setTimeout(() => pasteFallbackRef.current?.focus({ preventScroll: true }), 0);
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        setStatusNote("Clipboard is empty");
        return;
      }
      await submitRemotePaste(text);
    } catch {
      // Browser permission denied (e.g., mobile Safari): open inline paste fallback in 1 tap.
      setPasteFallbackOpen(true);
      setPasteFallbackText("");
      window.setTimeout(() => pasteFallbackRef.current?.focus({ preventScroll: true }), 0);
    }
  };

  const handleQuickCopy = async () => {
    if (!takeover || busy) return;
    setError("");
    const res = await sendInputRaw({ type: "clipboard_read" });
    if (res === undefined) return;
    const { copiedText, redacted } = extractClipboardReadResult(res);
    if (redacted) {
      setStatusNote("Protected field");
      return;
    }
    if (!copiedText) {
      setStatusNote("Nothing selected");
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
      try {
        await navigator.clipboard.writeText(copiedText);
        setStatusNote("Copied");
        return;
      } catch {
        setError("Could not write to clipboard.");
        return;
      }
    }
    setError("Clipboard unavailable.");
  };

  const sendProxyBatch = (events: readonly TakeoverInputEvent[]): Promise<boolean> => {
    if (!p || !adapter.takeover || !takeover || switchingRef.current || events.length === 0) return Promise.resolve(false);
    const sessionSeq = takeoverSessionSeqRef.current;
    // Keystrokes during a pending tap must never reach the previous field
    // if the remote click failed or did not focus an editor.
    const target = keyboardTarget.current;
    return enqueueAtomicInputBatch(
      inputQueueRef.current,
      events,
      async event => target && !(await target) ? null : dispatchSingleInput(event, sessionSeq),
      () => takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control",
    );
  };

  const isWatchMode = streamMode === "watch";

  const releaseTrackpadDrag = () => {
    clearTrackpadHoldTimer();
    const tp = trackpadRef.current;
    if (tp.dragActive && cursorPosRef.current) {
      tp.dragActive = false;
      setCursorDragging(false);
      void sendInput({ type: "mouse_up", x: cursorPosRef.current.x, y: cursorPosRef.current.y, button: "left" });
    } else {
      tp.dragActive = false;
      setCursorDragging(false);
    }
    tp.mode = "idle";
  };

  const setTrackpadEnabled = (nextEnabled: boolean) => {
    if (!takeover || isWatchMode || nextEnabled === trackpadMode) return;
    if (!nextEnabled) {
      releaseTrackpadDrag();
      setTrackpadMode(false);
      setStatusNote("Direct touch");
      return;
    }
    const fw = frame?.width ?? 1280;
    const fh = frame?.height ?? 800;
    const initial = cursorPosRef.current
      ? {
          x: Math.max(0, Math.min(fw, cursorPosRef.current.x)),
          y: Math.max(0, Math.min(fh, cursorPosRef.current.y)),
        }
      : { x: Math.round(fw / 2), y: Math.round(fh / 2) };
    cursorPosRef.current = initial;
    const rect = stageRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      setStageSize({ width: rect.width, height: rect.height });
    }
    setTrackpadMode(true);
    setStatusNote("Trackpad|Tap click|Hold drag|2-finger right-click");
    void sendInput({ type: "move", x: initial.x, y: initial.y, buttons: 0 });
  };

  // iOS only grants keyboard activation during the gesture. Focus before
  // sending the click only when the remote page may contain an editable field,
  // avoiding pointless OS keyboard flashes and viewport clipping on buttons/passkeys/CAPTCHAs.
  const tapRemote = (x: number, y: number, clickCount: number, touch: boolean) => {
    const barrierKind = frame?.barrier?.barrierKind;
    const suppressProbe =
      barrierKind === "passkey" ||
      barrierKind === "captcha" ||
      barrierKind === "os_prompt" ||
      (frame?.activeInput != null && !frame.activeInput.editable && frame.activeInput.hasLoginForm === false);
    const proxy = touch && !suppressProbe ? kbdProxyRef.current : null;
    if (proxy) {
      probingKeyboard.current = true;
      proxy.focus({ preventScroll: true });
      probingKeyboard.current = false;
    }
    const click = sendInput({ type: "click", x, y, button: "left", clickCount });
    if (!proxy) return;
    const target = click.then(snap => {
      if (keyboardTarget.current !== target || document.activeElement !== proxy) return false;
      if (!snap?.activeInput?.editable) {
        proxy.blur();
        return false;
      }
      showHud();
      touchKeyboardOpenRef.current = true;
      setTouchKeyboardOpen(true);
      setRemoteInputType(snap.activeInput.inputType);
      return true;
    });
    keyboardTarget.current = target;
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (pagesExpanded) { setPagesExpanded(false); e.preventDefault(); return; }
    if (switchingRef.current) return;
    if (!takeover) return;
    if (isWatchMode) {
      if (hudHidden) showHud();
      else tuckHud();
      return;
    }
    if (trackpadMode || Date.now() < suppressClickUntilRef.current) {
      return;
    }
    const rect = previewRect(e.currentTarget);
    const { x, y } = mapPointerToRemoteCoords(
      rect,
      frame?.width ?? 1280,
      frame?.height ?? 800,
      e.clientX,
      e.clientY,
    );
    const coarseTouch =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(pointer: coarse)").matches || isNarrowViewport());
    if (!coarseTouch) {
      e.currentTarget.focus({ preventScroll: true });
    }
    tapRemote(x, y, e.detail > 1 ? 2 : 1, coarseTouch);
  };

  const handleViewportTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pagesExpanded) { setPagesExpanded(false); e.preventDefault(); return; }
    if (!takeover || switchingRef.current || isWatchMode) return;
    if (trackpadMode) {
      const tp = trackpadRef.current;
      const fw = frame?.width ?? 1280;
      const fh = frame?.height ?? 800;
      if (!cursorPosRef.current) {
        const center = { x: Math.round(fw / 2), y: Math.round(fh / 2) };
        cursorPosRef.current = center;
      }
      if (e.touches.length === 2) {
        releaseTrackpadDrag();
        const t0 = e.touches[0]!;
        const t1 = e.touches[1]!;
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        tp.mode = "two";
        tp.startX = midX;
        tp.startY = midY;
        tp.lastX = midX;
        tp.lastY = midY;
        tp.startTs = Date.now();
        tp.moved = false;
        tp.accScrollX = 0;
        tp.accScrollY = 0;
        return;
      }
      if (e.touches.length === 1 && tp.mode === "idle") {
        const t = e.touches[0]!;
        tp.mode = "one";
        tp.startX = t.clientX;
        tp.startY = t.clientY;
        tp.lastX = t.clientX;
        tp.lastY = t.clientY;
        tp.startTs = Date.now();
        tp.moved = false;
        tp.dragActive = false;
        clearTrackpadHoldTimer();
        tp.holdTimer = window.setTimeout(() => {
          tp.holdTimer = null;
          if (tp.mode !== "one" || tp.moved || !cursorPosRef.current) return;
          tp.dragActive = true;
          setCursorDragging(true);
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(12);
          }
          void sendInput({
            type: "mouse_down",
            x: cursorPosRef.current.x,
            y: cursorPosRef.current.y,
            button: "left",
          });
        }, 320);
      }
      return;
    }
    if (e.touches.length !== 1) return;
    const t = e.touches[0]!;
    touchDragRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      accX: 0,
      accY: 0,
      moved: false,
    };
  };

  const handleViewportTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!takeover || switchingRef.current || isWatchMode) return;
    if (trackpadMode) {
      const tp = trackpadRef.current;
      const fw = frame?.width ?? 1280;
      const fh = frame?.height ?? 800;
      if (tp.mode === "two" && e.touches.length === 2) {
        const t0 = e.touches[0]!;
        const t1 = e.touches[1]!;
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const dx = tp.lastX - midX;
        const dy = tp.lastY - midY;
        tp.lastX = midX;
        tp.lastY = midY;
        if (Math.hypot(midX - tp.startX, midY - tp.startY) > 12) {
          tp.moved = true;
        }
        if (tp.moved) {
          tp.accScrollX += dx;
          tp.accScrollY += dy;
          const now = Date.now();
          if (now - tp.lastScrollSentAt >= 65 && cursorPosRef.current) {
            const deltaX = Math.round(tp.accScrollX * 1.4);
            const deltaY = Math.round(tp.accScrollY * 1.4);
            tp.accScrollX = 0;
            tp.accScrollY = 0;
            tp.lastScrollSentAt = now;
            if (deltaX !== 0 || deltaY !== 0) {
              void sendInput({ type: "scroll", x: cursorPosRef.current.x, y: cursorPosRef.current.y, deltaX, deltaY });
            }
          }
        }
        return;
      }
      if (tp.mode === "one" && e.touches.length === 1 && cursorPosRef.current) {
        const t = e.touches[0]!;
        const dx = t.clientX - tp.lastX;
        const dy = t.clientY - tp.lastY;
        tp.lastX = t.clientX;
        tp.lastY = t.clientY;
        const totalDist = Math.hypot(t.clientX - tp.startX, t.clientY - tp.startY);
        if (!tp.dragActive && totalDist > 8) {
          clearTrackpadHoldTimer();
          tp.moved = true;
        }
        if (tp.moved || tp.dragActive) {
          const rect = previewRect(e.currentTarget);
          const { scale } = mapRemoteToStagePx(rect.width, rect.height, fw, fh, 0, 0);
          const gain = 1.35 / Math.max(0.2, scale);
          const next = {
            x: Math.max(0, Math.min(fw, Math.round(cursorPosRef.current.x + dx * gain))),
            y: Math.max(0, Math.min(fh, Math.round(cursorPosRef.current.y + dy * gain))),
          };
          cursorPosRef.current = next;
          if (cursorRef.current) {
            const px = mapRemoteToStagePx(rect.width, rect.height, fw, fh, next.x, next.y);
            cursorRef.current.style.transform = `translate3d(${px.left}px, ${px.top}px, 0)`;
          }
          const now = Date.now();
          if (now - tp.lastMoveSentAt >= 48) {
            tp.lastMoveSentAt = now;
            void sendInput({ type: "move", x: next.x, y: next.y, buttons: tp.dragActive ? 1 : 0 });
          }
        }
      }
      return;
    }
    if (!touchDragRef.current || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const drag = touchDragRef.current;
    const dx = drag.lastX - t.clientX;
    const dy = drag.lastY - t.clientY;
    drag.lastX = t.clientX;
    drag.lastY = t.clientY;
    const totalDist = Math.hypot(t.clientX - drag.startX, t.clientY - drag.startY);
    if (totalDist > 14) {
      drag.moved = true;
      drag.accX += dx;
      drag.accY += dy;
    }
  };

  const handleViewportTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!takeover || switchingRef.current || isWatchMode) return;
    if (trackpadMode) {
      if (e.touches.length > 0) return;
      e.preventDefault();
      suppressClickUntilRef.current = Date.now() + 450;
      const tp = trackpadRef.current;
      const cur = cursorPosRef.current;
      clearTrackpadHoldTimer();
      if (tp.mode === "two") {
        const elapsed = Date.now() - tp.startTs;
        if (!tp.moved && elapsed <= 320 && cur) {
          setStatusNote("Right-click");
          void sendInput({ type: "click", x: cur.x, y: cur.y, button: "right", clickCount: 1 });
        } else if (tp.moved && cur && (Math.abs(tp.accScrollX) > 2 || Math.abs(tp.accScrollY) > 2)) {
          void sendInput({
            type: "scroll",
            x: cur.x,
            y: cur.y,
            deltaX: Math.round(tp.accScrollX * 1.4),
            deltaY: Math.round(tp.accScrollY * 1.4),
          });
        }
        tp.accScrollX = 0;
        tp.accScrollY = 0;
        tp.mode = "idle";
        return;
      }
      if (tp.mode === "one" && cur) {
        if (tp.dragActive) {
          tp.dragActive = false;
          setCursorDragging(false);
          void sendInput({ type: "mouse_up", x: cur.x, y: cur.y, button: "left" });
        } else if (!tp.moved) {
          const now = Date.now();
          const isDouble =
            now - tp.lastTapTs <= 280 &&
            tp.lastTapPos !== null &&
            Math.hypot(cur.x - tp.lastTapPos.x, cur.y - tp.lastTapPos.y) <= 24;
          tp.lastTapTs = isDouble ? 0 : now;
          tp.lastTapPos = isDouble ? null : cur;
          tapRemote(cur.x, cur.y, isDouble ? 2 : 1, true);
        } else {
          // Flush final cursor position on lift so hover state stays exact.
          void sendInput({ type: "move", x: cur.x, y: cur.y, buttons: 0 });
        }
      }
      tp.mode = "idle";
      return;
    }
    const drag = touchDragRef.current;
    touchDragRef.current = null;
    if (!drag) return;
    suppressClickUntilRef.current = Date.now() + 450;
    e.preventDefault();
    const stageEl = e.currentTarget;
    const rect = previewRect(stageEl);
    if (!drag.moved) {
      // Dispatch direct-touch taps immediately on touchend so iOS Safari never drops or delays
      // synthetic clicks on a `touch-action: none` canvas stage.
      const { x, y } = mapPointerToRemoteCoords(
        rect,
        frame?.width ?? 1280,
        frame?.height ?? 800,
        drag.startX,
        drag.startY,
      );
      const stageRect = stageEl.getBoundingClientRect();
      const rippleLeft = Math.round(drag.startX - stageRect.left);
      const rippleTop = Math.round(drag.startY - stageRect.top);
      setTapRipple({ id: Date.now(), left: rippleLeft, top: rippleTop });
      if (tapRippleTimerRef.current !== null) window.clearTimeout(tapRippleTimerRef.current);
      tapRippleTimerRef.current = window.setTimeout(() => {
        tapRippleTimerRef.current = null;
        setTapRipple(null);
      }, 360);
      const now = Date.now();
      const prevTap = directTapRef.current;
      const isDouble =
        now - prevTap.lastTs <= 280 &&
        prevTap.lastPos !== null &&
        Math.hypot(x - prevTap.lastPos.x, y - prevTap.lastPos.y) <= 24;
      prevTap.lastTs = isDouble ? 0 : now;
      prevTap.lastPos = isDouble ? null : { x, y };
      tapRemote(x, y, isDouble ? 2 : 1, true);
      return;
    }
    const { x, y } = mapPointerToRemoteCoords(
      rect,
      frame?.width ?? 1280,
      frame?.height ?? 800,
      drag.lastX,
      drag.lastY,
    );
    const deltaX = Math.round(drag.accX * 1.4);
    const deltaY = Math.round(drag.accY * 1.4);
    if (deltaX !== 0 || deltaY !== 0) {
      void sendInput({ type: "scroll", x, y, deltaX, deltaY });
    }
  };

  const handleViewportTouchCancel = () => {
    touchDragRef.current = null;
    if (trackpadMode) releaseTrackpadDrag();
  };

  const toggleTouchKeyboard = () => {
    const proxy = kbdProxyRef.current;
    if (!proxy) return;
    keyboardTarget.current = null;
    if (document.activeElement === proxy) proxy.blur();
    else proxy.focus({ preventScroll: true });
  };

  // Give soft keyboards a character to delete even between commits. Never
  // retain remote field contents or keep committed text in React state.
  const resetProxy = (input: HTMLInputElement) => {
    input.value = "\u200b";
    input.setSelectionRange(1, 1);
  };

  const flushProxyText = (input: HTMLInputElement) => {
    if (!takeover || switchingRef.current || isWatchMode) return;
    const raw = input.value.replace(/^\u200b/, "");
    resetProxy(input);
    if (raw) void sendProxyBatch(splitPasteIntoInputEvents(raw));
  };

  const handleKbdProxyKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Always stop propagation from the proxy input so parent viewport never dispatches keys twice (HH-58).
    e.stopPropagation();
    const isImeEvent =
      composingRef.current || e.nativeEvent?.isComposing || e.keyCode === 229;
    if (!takeover || isWatchMode || isImeEvent) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeBtnRef.current?.focus({ preventScroll: true });
      return;
    }
    if (shouldForwardProxyKey(e.key)) {
      e.preventDefault();
      const modifiers =
        (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
      void sendProxyBatch([{ type: "key", key: e.key, code: e.code || undefined, modifiers }]);
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isWatchMode) tuckHud();
    if (!takeover || switchingRef.current || isWatchMode) return;
    const { x, y } = mapPointerToRemoteCoords(
      previewRect(e.currentTarget),
      frame?.width ?? 1280,
      frame?.height ?? 800,
      e.clientX,
      e.clientY,
    );
    void sendInput({
      type: "scroll",
      x,
      y,
      deltaX: Math.round(e.deltaX),
      deltaY: Math.round(e.deltaY),
    });
  };

  const handleViewportKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!takeover || switchingRef.current || isWatchMode) return;
    if (e.target === kbdProxyRef.current) return;
    if (composingRef.current || e.nativeEvent?.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeBtnRef.current?.focus({ preventScroll: true });
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      const lower = e.key.toLowerCase();
      if (lower === "v") {
        e.preventDefault();
        void handleQuickPaste();
        return;
      }
      if (lower === "c") {
        e.preventDefault();
        void handleQuickCopy();
        return;
      }
    }
    e.preventDefault();
    const modifiers =
      (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      void sendInput({ type: "type", text: e.key });
      return;
    }
    void sendInput({
      type: "key",
      key: e.key,
      code: e.code || undefined,
      modifiers,
    });
  };

  const displayHost = frame?.origin ? formatHost(frame.origin) : origin ? formatHost(origin) : p.name;
  const activeAgentAction = frame?.agentAction ?? null;
  const knownInputState = frame?.activeInput !== undefined && frame?.activeInput !== null;
  const inEditableField = Boolean(frame?.activeInput?.editable || touchKeyboardOpen || pasteFallbackOpen);
  const showCopyBtn = !knownInputState || Boolean(frame?.activeInput?.hasSelection);
  const showPasteBtn = !knownInputState || inEditableField;
  const showKeyboardBtn = !knownInputState || inEditableField;
  const showVaultBtn = Boolean(
    vaultKey && (!knownInputState || inEditableField || frame?.activeInput?.hasLoginForm || vaultOpen),
  );
  const currentBwLabel = BANDWIDTH_CYCLE.find((item) => item.id === bandwidthProfile)?.label ?? "Auto";
  const statusDotClass =
    connState === "expired"
      ? "takeover-pill-dot is-warn"
      : connState === "disconnected"
        ? "takeover-pill-dot is-danger"
        : connState === "connected"
          ? isWatchMode
            ? "takeover-pill-dot is-live"
            : "takeover-pill-dot is-control"
          : "takeover-pill-dot is-muted";

  const titleLabel = pending ? "Verify outcome" : optional ? "Browser session" : "Sign in";
  const contextLabel = !client && device?.name ? device.name : "";
  const recoveryTimestamp = getRecoveryTimestamp(p);
  const notifState = getRecoveryNotificationState(p, nodes, nowMs);
  const isLiveTakeover = notifState === "live";
  const isExpired = notifState === "expired";
  const isOffline = notifState === "offline";
  const isLivePaused = Boolean(isLiveTakeover && (p.recovery?.paused || p.recovery?.pending));
  const showQuickResume = Boolean(p.recovery?.paused && !pending && !takeover && canTakeover && !isOffline);
  const showDismiss = Boolean(onDismiss && !isLivePaused);

  // Horizontal swipe-left to dismiss on touch devices (preserves vertical scrolling & live-pause guard).
  const handleCardTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (!showDismiss || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    cardSwipeRef.current = { startX: t.clientX, startY: t.clientY, locked: null };
  };

  const handleCardTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const swipe = cardSwipeRef.current;
    if (!showDismiss || !swipe || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const dx = t.clientX - swipe.startX;
    const dy = t.clientY - swipe.startY;
    if (!swipe.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      swipe.locked = Math.abs(dx) > Math.abs(dy) * 1.35 ? "h" : "v";
    }
    if (swipe.locked !== "h") return;
    if (dx < 0) {
      setSwiping(true);
      setSwipeOffset(Math.max(-116, dx));
    } else {
      setSwipeOffset(0);
    }
  };

  const resetCardSwipe = () => {
    cardSwipeRef.current = null;
    setSwiping(false);
    setSwipeOffset(0);
  };

  const handleCardTouchEnd = (event: React.TouchEvent<HTMLElement>) => {
    const swipe = cardSwipeRef.current;
    const touch = event.changedTouches[0];
    resetCardSwipe();
    if (showDismiss && swipe?.locked === "h" && touch && touch.clientX - swipe.startX <= -72) {
      onDismiss?.();
    }
  };

  const cardClass = [
    "notif-card",
    "sign-strip",
    isLiveTakeover ? "is-live-takeover" : "",
    isExpired ? "is-expired" : "",
    isOffline ? "is-offline" : "",
    swiping ? "is-swiping" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const overlayClass = [
    "takeover-overlay",
    fullscreen ? "is-fullscreen" : "",
    isWatchMode ? "is-watch-mode" : "",
    hudHidden ? "is-hud-tucked" : "",
    touchKeyboardOpen ? "is-keyboard-open" : "",
    vaultOpen ? "is-vault-open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const shift = touchKeyboardOpen ? keyboardShift(frame, stageSize, visualHeight) : 0;
  const overlayStyle = {
    "--takeover-vvh": visualHeight ? `${visualHeight}px` : undefined,
    "--takeover-accessory-height": `${ACCESSORY_HEIGHT}px`,
    "--takeover-pan": `-${shift}px`,
  } as React.CSSProperties;
  const showVault = () => {
    if (!vaultKey) return;
    setPagesExpanded(false);
    setVaultScope(vaultKey);
    kbdProxyRef.current?.blur();
  };

  const openPages = frame?.openPages ?? [];
  const otherPages = openPages.filter((pg) => !pg.active);
  const visibleOtherPages = otherPages.slice(0, 2);
  const overflowPageCount = Math.max(0, otherPages.length - visibleOtherPages.length);
  const hasMultiplePages = takeover && openPages.length > 1;

  const beginTabChipHold = () => {
    clearChipHoldTimer();
    chipLongPressedRef.current = false;
    chipHoldTimerRef.current = window.setTimeout(() => {
      chipHoldTimerRef.current = null;
      chipLongPressedRef.current = true;
      setPagesExpanded(true);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
      }
    }, 350);
  };

  const endTabChipHold = () => {
    clearChipHoldTimer();
  };

  const handleTabChipClick = (pg: TakeoverOpenPageSummary) => {
    clearChipHoldTimer();
    if (chipLongPressedRef.current) {
      chipLongPressedRef.current = false;
      return;
    }
    if (isWatchMode) {
      setPagesExpanded((prev) => !prev);
      return;
    }
    setPagesExpanded(false);
    void sendInput({ type: "switch_page", pageIndex: pg.index });
  };

  const cursorPos = cursorPosRef.current;
  const virtualCursorPx =
    trackpadMode && takeover && !isWatchMode && cursorPos && stageSize
      ? mapRemoteToStagePx(
          stageSize.width,
          stageSize.height,
          frame?.width ?? 1280,
          frame?.height ?? 800,
          cursorPos.x,
          cursorPos.y,
        )
      : null;

  const takeoverOverlay =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={overlayRef}
            className={overlayClass}
            style={overlayStyle}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={isWatchMode ? `Watching ${p.name} live` : `Remote browser takeover for ${displayHost}`}
            onClick={(e) => {
              if (!fullscreen && e.target === e.currentTarget) handleClose();
            }}
          >
            <div className="takeover-shell" onClick={(e) => e.stopPropagation()}>
              {/* Single-row floating glassmorphic top HUD with inline favicon tab/popup switcher */}
              {hudHidden && (
                <button type="button" className="takeover-hud-reveal" aria-label="Show browser controls" onClick={showHud} />
              )}
              <div className="takeover-floating-top" onFocusCapture={showHud} onPointerDownCapture={showHud}>
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="takeover-glass-circle"
                  aria-label="Close remote studio"
                  onClick={handleClose}
                >
                  <PortalIcon name="close" size={16} />
                </button>

                <div className="takeover-hud-center">
                  <div className={hasMultiplePages ? "takeover-glass-pill has-tabs" : "takeover-glass-pill"}>
                    <button
                      type="button"
                      className="takeover-pill-main"
                      title={frame?.url || origin || p.name}
                      aria-expanded={hasMultiplePages ? pagesExpanded : undefined}
                      aria-haspopup={hasMultiplePages ? "menu" : undefined}
                      disabled={!hasMultiplePages}
                      onClick={() => {
                        if (hasMultiplePages) setPagesExpanded((prev) => !prev);
                      }}
                    >
                      <span className={statusDotClass} aria-hidden="true" />
                      <SiteFavicon
                        originOrHost={frame?.origin || origin || ""}
                        mode={adapter.mode}
                        size={14}
                        className="site-favicon-inline takeover-pill-favicon"
                      />
                      <span className="takeover-pill-host mono">{displayHost}</span>
                      {takeover && (
                        <span className="takeover-pill-state">
                          {isWatchMode ? "Watching" : "In control"}
                        </span>
                      )}
                      {device?.name && (
                        <span className="takeover-pill-sub">{device.name}</span>
                      )}
                      {hasMultiplePages && (
                        <PortalIcon
                          name={pagesExpanded ? "chevronUp" : "chevronDown"}
                          size={12}
                          className="takeover-pill-chevron"
                        />
                      )}
                    </button>

                    {hasMultiplePages && visibleOtherPages.length > 0 && (
                      <>
                        <span className="takeover-pill-divider" aria-hidden="true" />
                        <div className="takeover-tab-chips" role="group" aria-label="Switch tabs and popups">
                          {visibleOtherPages.map((pg) => {
                            const hostLabel = pg.origin ? formatHost(pg.origin) : (pg.title || `Tab ${pg.index + 1}`);
                            const label = pg.isPopup ? `Popup · ${hostLabel}` : hostLabel;
                            const parts = hostLabel.split(".").filter(Boolean);
                            const siteCore = parts.length >= 2 ? parts[parts.length - 2]! : (parts[0] ?? "?");
                            const monogram = siteCore.charAt(0).toUpperCase() || "?";
                            return (
                              <button
                                key={pg.index}
                                type="button"
                                className={pg.isPopup ? "takeover-tab-chip is-popup" : "takeover-tab-chip"}
                                aria-label={isWatchMode ? `${label} (tap to view tabs)` : `Switch to ${label} (hold to expand)`}
                                title={isWatchMode ? label : `${label} — tap to switch, hold to expand`}
                                disabled={busy}
                                onPointerDown={beginTabChipHold}
                                onPointerUp={endTabChipHold}
                                onPointerLeave={endTabChipHold}
                                onPointerCancel={endTabChipHold}
                                onClick={() => handleTabChipClick(pg)}
                              >
                                {adapter.mode === "cloud" ? (
                                  <SiteFavicon
                                    originOrHost={pg.origin || ""}
                                    mode="cloud"
                                    size={14}
                                    className="site-favicon-inline"
                                  />
                                ) : (
                                  <span className="takeover-tab-monogram mono" aria-hidden="true">{monogram}</span>
                                )}
                                {pg.isPopup && <span className="takeover-tab-popup-dot" aria-hidden="true" />}
                              </button>
                            );
                          })}
                          {overflowPageCount > 0 && (
                            <button
                              type="button"
                              className="takeover-tab-chip is-more mono"
                              aria-label={`Show ${overflowPageCount} more open tabs`}
                              onClick={() => setPagesExpanded((prev) => !prev)}
                            >
                              +{overflowPageCount}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {hasMultiplePages && pagesExpanded && (
                  <div className="takeover-pages-popover" role="menu" aria-label="Open tabs and popups">
                    {openPages.map((pg) => {
                      const hostLabel = pg.origin ? formatHost(pg.origin) : (pg.title || `Tab ${pg.index + 1}`);
                      return (
                        <button
                          key={pg.index}
                          type="button"
                          role="menuitemradio"
                          aria-checked={pg.active}
                          className={pg.active ? "takeover-pages-row is-active" : "takeover-pages-row"}
                          disabled={busy || (isWatchMode && !pg.active)}
                          onClick={() => {
                            setPagesExpanded(false);
                            if (!pg.active && !isWatchMode) {
                              void sendInput({ type: "switch_page", pageIndex: pg.index });
                            }
                          }}
                        >
                          <SiteFavicon
                            originOrHost={pg.origin || ""}
                            mode={adapter.mode}
                            size={15}
                            className="site-favicon-inline"
                          />
                          <span className="takeover-pages-row-meta">
                            <span className="takeover-pages-row-host mono">{hostLabel}</span>
                            <small className="takeover-pages-row-sub">
                              {pg.isPopup ? "Popup" : "Main tab"}
                              {pg.title && pg.title !== hostLabel ? ` · ${pg.title}` : ""}
                            </small>
                          </span>
                          {pg.active && <PortalIcon name="check" size={14} className="takeover-pages-check" />}
                        </button>
                      );
                    })}
                    {isWatchMode && (
                      <small className="takeover-pages-hint">Tap Take over to switch tabs</small>
                    )}
                  </div>
                )}

                <div className="takeover-top-actions">
                  {takeover && !isWatchMode && !touchKeyboardOpen && !hudPinned && (
                    <button type="button" className="takeover-glass-circle" aria-label="Temporarily hide browser controls"
                      title="Temporarily hide controls" onClick={tuckHud}>
                      <PortalIcon name="eyeOff" size={16} />
                    </button>
                  )}
                  {takeover && (
                    <>
                      <button
                        type="button"
                        className="takeover-glass-badge takeover-desktop-only"
                        aria-label={`Stream quality: ${currentBwLabel}. Click to change.`}
                        title={`Stream quality: ${currentBwLabel}`}
                        onClick={() => void cycleBandwidthProfile()}
                      >
                        <PortalIcon name="signal" size={13} />
                        <span>{currentBwLabel}</span>
                      </button>
                      {isWatchMode ? (
                        <button
                          type="button"
                          className={magnified ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                          aria-label="Magnify live preview"
                          title={magnified ? "Fit preview to screen" : "Magnify preview and pan locally"}
                          aria-pressed={magnified}
                          disabled={!frame}
                          onClick={() => { showHud(); setMagnified(value => !value); }}
                        >
                          <PortalIcon name="search" size={16} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={!fitViewport ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                          aria-label={fitViewport ? "Restore original browser size" : "Fit browser to this screen"}
                          aria-pressed={!fitViewport}
                          title={fitViewport ? "Original size" : "Fit to screen"}
                          onClick={() => setFitViewport((prev) => !prev)}
                        >
                          <PortalIcon name={fitViewport ? "monitor" : "smartphone"} size={15} />
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className={fullscreen ? "takeover-glass-circle takeover-expand-btn is-active" : "takeover-glass-circle takeover-expand-btn"}
                    aria-label={fullscreen ? "Exit full screen" : "Full screen"}
                    aria-pressed={fullscreen}
                    title={fullscreen ? "Exit full screen" : "Full screen"}
                    onClick={() => setFullscreen((prev) => !prev)}
                  >
                    <PortalIcon name={fullscreen ? "minimize" : "expand"} size={15} />
                  </button>
                </div>
              </div>

              {/* Site picker overlay when starting manually in control mode without an origin */}
              {!takeover && !studioOnly && !isWatchMode && !handoffId && !fixedOrigin && (needsHost || sites.length > 1) ? (
                <div className="takeover-picker-stage">
                  <div className="takeover-picker-card">
                    <strong>Choose site</strong>
                    {needsHost ? (
                      <>
                        <input
                          className="text-input takeover-site-input"
                          list="login-sites"
                          placeholder="https://example.com"
                          value={destination}
                          onChange={(e) => setDestination(e.target.value)}
                        />
                        <datalist id="login-sites">
                          {sites.map((site) => (
                            <option key={site} value={site} />
                          ))}
                        </datalist>
                        {invalidSite && <small className="takeover-inline-warn">Enter a valid HTTPS site.</small>}
                      </>
                    ) : (
                      <Select
                        className="select-input"
                        value={origin}
                        onChange={(e) => setDestination(e.target.value)}
                      >
                        {sites.map((site) => (
                          <option key={site} value={site}>
                            {formatHost(site)}
                          </option>
                        ))}
                      </Select>
                    )}
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy || invalidSite || !origin || !canTakeover}
                      onClick={() => void runAction("start")}
                    >
                      Open
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div
                  ref={stageRef}
                  className={
                    takeover
                      ? isWatchMode
                        ? `takeover-canvas-stage is-watching${magnified ? " is-magnified" : ""}${stageTransitioning ? " is-transitioning" : ""}`
                        : `takeover-canvas-stage is-interactive${trackpadMode ? " is-trackpad" : ""}${stageTransitioning ? " is-transitioning" : ""}`
                      : "takeover-canvas-stage"
                  }
                  tabIndex={0}
                  role="application"
                  aria-label={
                    isWatchMode
                      ? "Live read-only browser watch stream. Agents remain active. Choose Take over to interact."
                      : trackpadMode
                        ? "Trackpad cursor mode. Drag to move pointer, tap to click, hold and drag to select or move, two-finger tap to right-click, two-finger drag to scroll."
                        : "Interactive remote browser viewport. Click and type to sign in. Press Escape to return to the toolbar; press Escape again to close."
                  }
                  onClick={handleViewportClick}
                  onScroll={isWatchMode && magnified ? tuckHud : undefined}
                  onTouchStart={handleViewportTouchStart}
                  onTouchMove={handleViewportTouchMove}
                  onTouchEnd={handleViewportTouchEnd}
                  onTouchCancel={handleViewportTouchCancel}
                  onWheel={handleViewportWheel}
                  onKeyDown={handleViewportKeyDown}
                >
                  {virtualCursorPx && (
                    <div
                      ref={cursorRef}
                      className={cursorDragging ? "takeover-virtual-cursor is-dragging" : "takeover-virtual-cursor"}
                      style={{ transform: `translate3d(${virtualCursorPx.left}px, ${virtualCursorPx.top}px, 0)` }}
                      aria-hidden="true"
                    >
                      {cursorDragging && <span className="takeover-cursor-ring" />}
                      <PortalIcon name="mousePointerFilled" size={19} className="takeover-cursor-arrow" />
                    </div>
                  )}
                  {tapRipple && (
                    <span
                      key={tapRipple.id}
                      className="takeover-tap-ripple"
                      style={{ left: `${tapRipple.left}px`, top: `${tapRipple.top}px` }}
                      aria-hidden="true"
                    />
                  )}
                  {takeover && !isWatchMode && (
                    <span className="takeover-stage-hint" aria-hidden="true">
                      Press Esc to exit viewport
                    </span>
                  )}
                  {takeover && visibleBarrier && (
                    <div className="takeover-barrier-pill" role="status">
                      <PortalIcon name="alert" size={13} />
                      <span>{compactBarrierLabel(visibleBarrier)}</span>
                      <button
                        type="button"
                        className="takeover-barrier-close"
                        aria-label="Dismiss notice"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (barrierKey) setDismissedBarrierKey(barrierKey);
                        }}
                      >
                        <PortalIcon name="close" size={12} />
                      </button>
                    </div>
                  )}
                  <input
                    ref={kbdProxyRef}
                    type="text"
                    className="takeover-kbd-proxy"
                    aria-label="Remote browser touch keyboard input"
                    disabled={!takeover || isWatchMode}
                    inputMode={inputModeForRemoteType(remoteInputType)}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect={remoteInputType === "search" ? "on" : "off"}
                    spellCheck={false}
                    tabIndex={-1}
                    onFocus={e => {
                      resetProxy(e.currentTarget);
                      // Keep the pre-keyboard canvas scale and avoid remote resize/reflow during OS animation.
                      keyboardViewport.current = { height: visualHeight ?? window.innerHeight, reduced: false };
                      const stage = stageRef.current?.getBoundingClientRect();
                      if (stage?.height) overlayRef.current?.style.setProperty("--takeover-stage-height", `${stage.height}px`);
                      if (!probingKeyboard.current) {
                        touchKeyboardOpenRef.current = true;
                        setTouchKeyboardOpen(true);
                      }
                    }}
                    onBlur={e => {
                      keyboardViewport.current = null;
                      keyboardTarget.current = null;
                      composingRef.current = false;
                      e.currentTarget.value = "";
                      overlayRef.current?.style.removeProperty("--takeover-stage-height");
                      touchKeyboardOpenRef.current = false;
                      setTouchKeyboardOpen(false);
                      setRemoteInputType(undefined);
                    }}
                    onCompositionStart={() => { composingRef.current = true; }}
                    onCompositionEnd={e => {
                      composingRef.current = false;
                      flushProxyText(e.currentTarget);
                    }}
                    onInput={e => {
                      const input = e.nativeEvent as InputEvent;
                      if (composingRef.current || input.isComposing) return;
                      if (input.inputType === "deleteContentBackward" || input.inputType === "insertLineBreak") {
                        resetProxy(e.currentTarget);
                        void sendProxyBatch([{ type: "key", key: input.inputType === "insertLineBreak" ? "Enter" : "Backspace" }]);
                      } else {
                        flushProxyText(e.currentTarget);
                      }
                    }}
                    onPaste={e => {
                      e.preventDefault();
                      const pasted = e.clipboardData.getData("text");
                      if (pasted) void sendProxyBatch(splitPasteIntoInputEvents(pasted));
                    }}
                    onKeyDown={handleKbdProxyKeyDown}
                  />
                  {frame && connState !== "expired" && connState !== "disconnected" ? (
                    <canvas ref={painter.attach} role="img" aria-label={`Remote browser view for ${displayHost}`} />
                  ) : (
                    <div className="takeover-stage-placeholder">
                      <PortalIcon name="monitor" size={26} />
                      <span>
                        {busy || connState === "connecting"
                          ? "Connecting…"
                          : connState === "expired"
                            ? "Session expired."
                            : connState === "disconnected"
                              ? (error || "Disconnected.")
                              : "Ready."}
                      </span>
                      {!busy && (error || connState === "expired" || connState === "disconnected" || (!takeover && canImmediateStart)) && (
                        <div className="takeover-stage-actions">
                          {takeoverConflict && (
                            <button
                              type="button"
                              className="btn-primary btn-sm takeover-retry-btn"
                              disabled={!canTakeover}
                              onClick={(e) => {
                                e.stopPropagation();
                                void runAction("start", undefined, { mode: "control", force: true });
                              }}
                            >
                              Take over here
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-secondary btn-sm takeover-retry-btn"
                            disabled={
                              !canTakeover ||
                              (!isWatchMode && !studioOnly && (invalidSite || (!origin && !handoffId)))
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              void runAction("start");
                            }}
                          >
                            {error || connState === "expired" || connState === "disconnected" ? "Retry" : "Start"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                </>
              )}

              {/* Floating glass bottom dock + live agent action ticker */}
              <div className="takeover-floating-bottom" onFocusCapture={showHud} onPointerDownCapture={showHud}>
                {takeover && activeAgentAction && (
                  <div className="takeover-action-ticker" role="status" aria-live="polite">
                    <span className="takeover-ticker-pulse" aria-hidden="true" />
                    <span className="takeover-ticker-label">{activeAgentAction.label}</span>
                    {activeAgentAction.tabUrl && (
                      <span className="takeover-ticker-url mono">{formatHost(activeAgentAction.tabUrl)}</span>
                    )}
                  </div>
                )}
                {(statusNote || error) && (
                  <div
                    className={error ? "takeover-toast is-error" : "takeover-toast"}
                    role={error ? "alert" : "status"}
                  >
                    <span className="takeover-toast-text">
                      {(error || statusNote).split("|").map((part, idx) => (
                        <span key={idx} className="takeover-toast-seg">
                          {idx > 0 && <span className="takeover-toast-sep" aria-hidden="true" />}
                          <span>{part}</span>
                        </span>
                      ))}
                    </span>
                    <button
                      type="button"
                      className="takeover-toast-close"
                      aria-label="Dismiss notice"
                      onClick={() => {
                        setError("");
                        setStatusNote("");
                      }}
                    >
                      <PortalIcon name="close" size={11} />
                    </button>
                  </div>
                )}
                {pasteFallbackOpen && takeover && !isWatchMode && (
                  <form
                    className="takeover-paste-fallback"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitRemotePaste(pasteFallbackText);
                    }}
                  >
                    <input
                      ref={pasteFallbackRef}
                      type="text"
                      className="takeover-paste-input"
                      aria-label="Paste text to send to remote browser"
                      placeholder="Paste here…"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={pasteFallbackText}
                      onChange={(e) => setPasteFallbackText(e.target.value)}
                      onPaste={(e) => {
                        const pasted = e.clipboardData?.getData("text");
                        if (pasted) {
                          e.preventDefault();
                          void submitRemotePaste(pasted);
                        }
                      }}
                    />
                    <button
                      type="submit"
                      className="takeover-paste-submit"
                      disabled={busy || !pasteFallbackText}
                    >
                      Send
                    </button>
                    <button
                      type="button"
                      className="takeover-paste-close"
                      aria-label="Close paste input"
                      onClick={() => {
                        setPasteFallbackOpen(false);
                        setPasteFallbackText("");
                      }}
                    >
                      <PortalIcon name="close" size={14} />
                    </button>
                  </form>
                )}
                {isWatchMode ? (
                  <div className="takeover-dock-pill is-watch-dock">
                    <span className="takeover-watch-indicator">
                      <span className="takeover-pill-dot is-live" aria-hidden="true" />
                      <span>{activeAgentAction ? "Agent active" : "Watching"}</span>
                    </span>
                    <button
                      type="button"
                      className="takeover-dock-primary"
                      aria-label="Take over browser control"
                      title="Take over"
                      disabled={busy || switchingMode || !takeover || !canTakeover}
                      onClick={() => void switchStreamMode("control")}
                    >
                      <PortalIcon name="takeControl" size={15} />
                      <span>Take over</span>
                    </button>
                  </div>
                ) : (
                  <div className="takeover-dock-pill is-control-dock">
                    {showCopyBtn && (
                      <button
                        type="button"
                        className="takeover-dock-icon-btn"
                        aria-label="Copy from remote browser"
                        title="Copy (Ctrl/Cmd+C)"
                        disabled={busy || !takeover || !canTakeover}
                        onClick={() => void handleQuickCopy()}
                      >
                        <PortalIcon name="copy" size={15} />
                      </button>
                    )}
                    {showPasteBtn && (
                      <button
                        type="button"
                        className={pasteFallbackOpen ? "takeover-dock-icon-btn is-active" : "takeover-dock-icon-btn"}
                        aria-label="Paste to remote browser"
                        title="Paste (Ctrl/Cmd+V)"
                        disabled={busy || !takeover || !canTakeover}
                        onClick={() => void handleQuickPaste()}
                      >
                        <PortalIcon name="clipboard" size={15} />
                      </button>
                    )}
                    {showKeyboardBtn && (
                      <button
                        type="button"
                        className={touchKeyboardOpen ? "takeover-dock-icon-btn is-active" : "takeover-dock-icon-btn"}
                        aria-label={touchKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                        aria-pressed={touchKeyboardOpen}
                        title={touchKeyboardOpen ? "Hide keyboard" : "Keyboard"}
                        disabled={busy || !takeover || !canTakeover}
                        onMouseDown={e => e.preventDefault()}
                        onClick={toggleTouchKeyboard}
                      >
                        <PortalIcon name="keyboard" size={15} />
                      </button>
                    )}
                    <div
                      className={trackpadMode ? "takeover-input-toggle is-trackpad" : "takeover-input-toggle"}
                      role="group"
                      aria-label="Pointer input mode"
                    >
                      <span className="takeover-input-thumb" aria-hidden="true" />
                      <button
                        type="button"
                        className={!trackpadMode ? "takeover-input-opt is-active" : "takeover-input-opt"}
                        aria-label="Direct touch mode"
                        aria-pressed={!trackpadMode}
                        title="Direct touch"
                        disabled={busy || !takeover || !canTakeover}
                        onClick={() => setTrackpadEnabled(false)}
                      >
                        <PortalIcon name="touchPointer" size={14} />
                      </button>
                      <button
                        type="button"
                        className={trackpadMode ? "takeover-input-opt is-active" : "takeover-input-opt"}
                        aria-label="Trackpad cursor mode"
                        aria-pressed={trackpadMode}
                        title="Trackpad cursor (tap click, hold drag, 2-finger right-click)"
                        disabled={busy || !takeover || !canTakeover}
                        onClick={() => setTrackpadEnabled(true)}
                      >
                        <PortalIcon name="mousePointer" size={14} />
                      </button>
                    </div>
                    {showVaultBtn && (
                      <button
                        type="button"
                        className="takeover-dock-icon-btn"
                        aria-label="Open vaults"
                        title="Vaults"
                        disabled={busy || !takeover || !canTakeover}
                        onClick={showVault}
                      >
                        <PortalIcon name="key" size={15} />
                      </button>
                    )}
                    <span className="takeover-dock-divider" aria-hidden="true" />
                    {studioOnly && !p.recovery?.paused && !pending ? (
                      <button
                        type="button"
                        className="takeover-dock-primary"
                        aria-label="Hand back control to agent"
                        title="Hand back to agent"
                        disabled={busy || switchingMode || !takeover || !canTakeover}
                        onClick={() => void switchStreamMode("watch")}
                      >
                        <PortalIcon name="handBack" size={15} />
                        <span>Hand back</span>
                      </button>
                    ) : (
                      <>
                        {!pending && (
                          <button
                            type="button"
                            className="takeover-dock-icon-btn"
                            aria-label="Hand back control to agent"
                            title="Hand back to agent"
                            disabled={busy || switchingMode || !takeover || !canTakeover}
                            onClick={() => void switchStreamMode("watch")}
                          >
                            <PortalIcon name="handBack" size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="takeover-dock-primary"
                          aria-label={pending ? "Resume agent" : "Done signing in, resume agent"}
                          disabled={busy || !takeover || !canTakeover}
                          onClick={() => void runAction("resume", undefined, { force: !pending })}
                        >
                          <PortalIcon name="check" size={15} />
                          <span>{pending ? "Resume" : "Done"}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {takeover && !isWatchMode && (vaultOpen || touchKeyboardOpen) && (
                <TakeoverVault key={vaultKey} adapter={adapter} profileId={p.id} nodeId={p.nodeId}
                  origin={vaultOrigin} sessionId={viewerSessionId} lockId={lockIdRef.current}
                  keyboardTarget={keyboardTarget.current} sheetOpen={vaultOpen} onOpen={showVault} onClose={() => setVaultScope(null)}
                  onCopy={handleQuickCopy} onPaste={handleQuickPaste} onDone={() => kbdProxyRef.current?.blur()}
                  onFill={(accountId, fillMode, scope) => {
                    setVaultScope(null);
                    kbdProxyRef.current?.blur();
                    void runAction("autofill", vaultOrigin, { accountId, fillMode, ...(scope ? { scope } : {}) });
                  }} />
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  if (studioOnly) {
    return takeoverOverlay;
  }

  return (
    <div className={showDismiss ? "notif-swipe-shell" : undefined}>
      {showDismiss && (
        <div className="notif-swipe-bg" aria-hidden="true">
          <span>Clear</span>
        </div>
      )}
      <section
        className={cardClass}
        style={
          showDismiss && swipeOffset !== 0
            ? { transform: `translate3d(${swipeOffset}px, 0, 0)` }
            : undefined
        }
        onTouchStart={handleCardTouchStart}
        onTouchMove={handleCardTouchMove}
        onTouchEnd={handleCardTouchEnd}
        onTouchCancel={resetCardSwipe}
      >
        <div className="notif-card-top">
          <div className="needs-you-title-row">
            <strong>{titleLabel}</strong>
            {client ? (
              <>
                <span className="needs-you-sep" aria-hidden="true">·</span>
                <ClientBadge client={client.name} size="xs" />
              </>
            ) : contextLabel ? (
              <>
                <span className="needs-you-sep" aria-hidden="true">·</span>
                <span className="notif-context-label">{contextLabel}</span>
              </>
            ) : null}
            {isExpired && <span className="notif-state-pill is-expired">Expired</span>}
            {isOffline && <span className="notif-state-pill is-offline">Device offline</span>}
          </div>
          <div className="notif-card-top-meta">
            <NotificationAge timestamp={recoveryTimestamp} nowMs={nowMs} />
            {showDismiss && onDismiss && (
              <button
                type="button"
                className="notif-dismiss"
                aria-label={`Clear ${titleLabel.toLowerCase()} notification for ${origin ? formatHost(origin) : p.name}`}
                title="Clear"
                onClick={onDismiss}
              >
                ×
              </button>
            )}
          </div>
        </div>
        <div className="notif-divider" aria-hidden="true" />
        <div className="notif-card-body">
          <div className="person">
            <small className="needs-you-site">
              {origin ? (
                <SiteFavicon originOrHost={origin} mode={adapter.mode} size={14} className="site-favicon-inline" />
              ) : (
                <PortalIcon name="globe" size={14} className="needs-you-url-globe" />
              )}
              <span className={origin ? "mono needs-you-site-host" : "needs-you-site-host"}>
                {origin ? formatHost(origin) : p.name}
              </span>
            </small>
          </div>
          <div className="notif-card-actions">
            {showQuickResume && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={busy}
                onClick={() => void runAction("resume", origin, { force: true })}
              >
                Resume agents
              </button>
            )}
            <button
              type="button"
              className={isExpired || isOffline ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
              disabled={isOffline}
              title={isOffline ? "Device is offline" : undefined}
              onClick={() => {
                setFullscreen(true);
                setOpen(true);
                if (!takeover && canTakeover && canImmediateStart) {
                  void runAction("start", origin);
                }
              }}
            >
              {pending ? "Check site" : "Take over"}
            </button>
          </div>
        </div>
        {!open && error && (
          <p role="alert" className="notif-inline-error">
            {error}
          </p>
        )}
        {takeoverOverlay}
      </section>
    </div>
  );
}
