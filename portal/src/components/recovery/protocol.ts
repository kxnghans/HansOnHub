import type {
  BrowserPermissionPrompt,
  TakeoverDialogPrompt,
} from "@hansonhub/contracts/relay-protocol";
import type {
  TakeoverAgentAction,
  TakeoverBandwidthProfile,
  TakeoverBarrierClassification,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../../types";

export const BANDWIDTH_CYCLE: ReadonlyArray<{ id: TakeoverBandwidthProfile; label: string }> = [
  { id: "high", label: "HD" },
  { id: "balanced", label: "Auto" },
  { id: "low", label: "Low" },
  { id: "cellular", label: "Saver" },
];

export type TakeoverConnectionState = "idle" | "connecting" | "connected" | "expired" | "disconnected";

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

function parseDialogPrompt(v: unknown): TakeoverDialogPrompt | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== "object") return undefined;
  const obj = v as Record<string, unknown>;
  if (
    typeof obj.dialogId !== "string" ||
    typeof obj.dialogType !== "string" ||
    typeof obj.origin !== "string" ||
    typeof obj.message !== "string"
  ) {
    return undefined;
  }
  const dialogType =
    obj.dialogType === "alert" ||
    obj.dialogType === "confirm" ||
    obj.dialogType === "prompt" ||
    obj.dialogType === "beforeunload"
      ? obj.dialogType
      : "alert";
  return {
    dialogId: obj.dialogId,
    dialogType,
    origin: obj.origin,
    message: obj.message,
    ...(typeof obj.defaultValue === "string" ? { defaultValue: obj.defaultValue } : {}),
  };
}

function parsePermissionPrompt(v: unknown): BrowserPermissionPrompt | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== "object") return undefined;
  const obj = v as Record<string, unknown>;
  if (
    typeof obj.promptId !== "string" ||
    typeof obj.permission !== "string" ||
    typeof obj.origin !== "string"
  ) {
    return undefined;
  }
  const decisionMode =
    obj.decisionMode === "auto" ||
    obj.decisionMode === "allow" ||
    obj.decisionMode === "ask" ||
    obj.decisionMode === "block"
      ? obj.decisionMode
      : "ask";
  return {
    promptId: obj.promptId,
    permission: obj.permission,
    origin: obj.origin,
    decisionMode,
  };
}

function dialogPromptsEqual(
  a: TakeoverDialogPrompt | null | undefined,
  b: TakeoverDialogPrompt | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.dialogId === b.dialogId && a.dialogType === b.dialogType && a.message === b.message;
}

function permissionPromptsEqual(
  a: BrowserPermissionPrompt | null | undefined,
  b: BrowserPermissionPrompt | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.promptId === b.promptId && a.permission === b.permission && a.decisionMode === b.decisionMode;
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
export function sameActiveInput(a: TakeoverFrameSnapshot["activeInput"], b: TakeoverFrameSnapshot["activeInput"]) {
  return a === b || (!!a && !!b && a.editable === b.editable && a.inputType === b.inputType &&
    a.hasSelection === b.hasSelection && a.hasLoginForm === b.hasLoginForm &&
    a.rect?.x === b.rect?.x && a.rect?.y === b.rect?.y &&
    a.rect?.width === b.rect?.width && a.rect?.height === b.rect?.height);
}

export function isHttpsOrigin(value?: string | null): value is string {
  if (!value || !value.startsWith("https://")) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function compactBarrierLabel(barrier: NonNullable<TakeoverFrameSnapshot["barrier"]>): string {
  switch (barrier.barrierKind) {
    case "hardware_key": return "Security key · Use another option or host";
    case "os_biometric": return "Biometric prompt · Use password or host";
    case "passkey": return "Passkey prompt · Use password or host";
    case "os_native_dialog": return "Host prompt · Approve on device";
    case "human_check": return "Human check · Tap to verify";
    default: return barrier.title;
  }
}

export function samePreviewMetadata(a: TakeoverFrameSnapshot | null, b: TakeoverFrameSnapshot): boolean {
  return !!a && a.width === b.width && a.height === b.height && a.url === b.url &&
    a.origin === b.origin && a.hasVaultEntry === b.hasVaultEntry && a.mode === b.mode &&
    a.bandwidthProfile === b.bandwidthProfile && agentActionsEqual(a.agentAction, b.agentAction) &&
    a.viewerCount === b.viewerCount &&
    openPagesEqual(a.openPages, b.openPages) && a.barrier?.barrierKind === b.barrier?.barrierKind &&
    a.barrier?.message === b.barrier?.message && a.lockId === b.lockId && sameActiveInput(a.activeInput, b.activeInput) &&
    dialogPromptsEqual(a.dialogPrompt, b.dialogPrompt) &&
    permissionPromptsEqual(a.permissionPrompt, b.permissionPrompt);
}

export function extractFrame(res: TakeoverCallResult): TakeoverFrameSnapshot | null {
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
  const topViewerCount =
    typeof top.viewerCount === "number" &&
    Number.isInteger(top.viewerCount) &&
    top.viewerCount >= 0 &&
    top.viewerCount <= 64
      ? top.viewerCount
      : rawFrame.viewerCount;
  const topPages = parseOpenPages(top.openPages);
  const topDialog = parseDialogPrompt(top.dialogPrompt);
  const topPermission = parsePermissionPrompt(top.permissionPrompt);
  if (
    topMode === rawFrame.mode &&
    topSuspended === rawFrame.suspendedAgents &&
    topBw === rawFrame.bandwidthProfile &&
    topAction === undefined &&
    topViewerCount === rawFrame.viewerCount &&
    topPages === undefined &&
    topDialog === undefined &&
    topPermission === undefined
  ) {
    return rawFrame;
  }
  return {
    ...rawFrame,
    ...(topMode ? { mode: topMode } : {}),
    ...(typeof topSuspended === "boolean" ? { suspendedAgents: topSuspended } : {}),
    ...(topBw ? { bandwidthProfile: topBw } : {}),
    ...(topAction !== undefined ? { agentAction: topAction } : {}),
    ...(topViewerCount !== undefined ? { viewerCount: topViewerCount } : {}),
    ...(topPages !== undefined ? { openPages: topPages } : {}),
    ...(topDialog !== undefined ? { dialogPrompt: topDialog } : {}),
    ...(topPermission !== undefined ? { permissionPrompt: topPermission } : {}),
  };
}

export function extractResponseMode(res: TakeoverCallResult): TakeoverMode | undefined {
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

export function createViewerSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `viewer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function extractResponseLockId(res: TakeoverCallResult): string | undefined {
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
  viewerCount?: number;
  openPages?: TakeoverOpenPageSummary[];
  barrier?: TakeoverBarrierClassification | null;
  dialogPrompt?: TakeoverDialogPrompt | null;
  permissionPrompt?: BrowserPermissionPrompt | null;
}

export function isUnchangedFrameResponse(res: TakeoverCallResult): boolean {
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
  if (
    typeof candidate.viewerCount === "number" &&
    Number.isInteger(candidate.viewerCount) &&
    candidate.viewerCount >= 0 &&
    candidate.viewerCount <= 64
  ) {
    meta.viewerCount = candidate.viewerCount;
  }
  const parsedPages = parseOpenPages(candidate.openPages);
  if (parsedPages !== undefined) meta.openPages = parsedPages;
  if ("barrier" in candidate) {
    meta.barrier = (candidate.barrier as TakeoverBarrierClassification | null) ?? null;
  }
  const parsedDialog = parseDialogPrompt(candidate.dialogPrompt);
  if (parsedDialog !== undefined) meta.dialogPrompt = parsedDialog;
  const parsedPermission = parsePermissionPrompt(candidate.permissionPrompt);
  if (parsedPermission !== undefined) meta.permissionPrompt = parsedPermission;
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
  const nextViewerCount = meta.viewerCount !== undefined ? meta.viewerCount : prev.viewerCount;
  const nextOpenPages = meta.openPages !== undefined ? meta.openPages : prev.openPages;
  const nextBarrier = meta.barrier !== undefined ? meta.barrier : prev.barrier;
  const nextDialog = meta.dialogPrompt !== undefined ? meta.dialogPrompt : prev.dialogPrompt;
  const nextPermission = meta.permissionPrompt !== undefined ? meta.permissionPrompt : prev.permissionPrompt;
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
    nextViewerCount === prev.viewerCount &&
    openPagesEqual(nextOpenPages, prev.openPages) &&
    nextBarrier === prev.barrier &&
    dialogPromptsEqual(nextDialog, prev.dialogPrompt) &&
    permissionPromptsEqual(nextPermission, prev.permissionPrompt)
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
    ...(nextViewerCount !== undefined ? { viewerCount: nextViewerCount } : {}),
    openPages: nextOpenPages,
    barrier: nextBarrier,
    dialogPrompt: nextDialog,
    permissionPrompt: nextPermission,
    ...(nextHash ? { frameHash: nextHash } : {}),
  };
  return merged;
}

export function extractFrameHash(snap: TakeoverFrameSnapshot): string | undefined {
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
export function createSerialInputQueue(beforeCommand?: () => Promise<void> | undefined) {
  let tail: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let motion: Motion | null = null;
  let pendingText: { text: string } | null = null;
  return {
    // Merge only adjacent, unsent motion. Click, drag, resize, typing and
    // clipboard operations are ordering barriers, including atomic batches.
    enqueueMotion(event: Motion, dispatch: (event: Motion) => Promise<unknown>, isActive: () => boolean) {
      pendingText = null;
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
      }, undefined, true);
      motion = queued;
    },
    // Coalesce consecutive unsent character keystrokes behind an in-flight HTTP/Relay POST
    // so rapid typing over WAN never backs up behind per-character round-trips while keeping strict FIFO order.
    enqueueText<T>(
      text: string,
      dispatch: (combined: string) => Promise<T>,
      isActive?: () => boolean,
    ): Promise<T | null> {
      if (pendingText && pendingText.text.length + text.length <= 1_024) {
        pendingText.text += text;
        return Promise.resolve(null);
      }
      const bucket = { text };
      const promise = this.enqueue(async () => {
        if (pendingText === bucket) pendingText = null;
        return dispatch(bucket.text);
      }, isActive);
      pendingText = bucket;
      return promise;
    },
    enqueue<T>(fn: () => Promise<T>, isActive?: () => boolean, isMotion = false): Promise<T | null> {
      motion = null;
      pendingText = null;
      const gen = generation;
      const run = tail
        .catch(() => {})
        .then(async () => {
          if (generation !== gen || (isActive && !isActive())) return null;
          if (!isMotion && beforeCommand) {
            await beforeCommand();
            if (generation !== gen || (isActive && !isActive())) return null;
          }
          return fn();
        });
      tail = run;
      return run;
    },
    reset(): void {
      motion = null;
      pendingText = null;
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

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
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

export function classifyTakeoverFailure(err: unknown): "expired" | "disconnected" | "reconnecting" | "transient" {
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
    code === "BROWSER_UNAVAILABLE" ||
    /no active.*takeover/i.test(message)
  ) {
    return "disconnected";
  }
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code === "NODE_OFFLINE" ||
    code === "BAD_GATEWAY" ||
    /offline|disconnected/i.test(message)
  ) {
    return "reconnecting";
  }
  return "transient";
}
