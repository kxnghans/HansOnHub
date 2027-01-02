import { useRef, useState } from "react";
import type {
  TakeoverBandwidthProfile,
  TakeoverFrameSnapshot,
  TakeoverMode,
} from "../../types";
import { createPreviewPainter } from "../preview-painter";
import {
  createFrameRevisionGate,
  createSerialInputQueue,
  createViewerSessionId,
  type TakeoverConnectionState,
} from "./protocol";
import type { StreamTicket, ViewerLink } from "./viewer-link";

export interface TrackpadState {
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
}

export interface TouchDragState {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  accX: number;
  accY: number;
  lastScrollSentAt: number;
  moved: boolean;
}

export interface DesktopMouseState {
  pressedButton: "left" | "middle" | "right" | null;
  pressedClickCount: number;
  lastMoveSentAt: number;
  lastPos: { x: number; y: number } | null;
  dragCleanup: (() => void) | null;
  wheelAccX: number;
  wheelAccY: number;
  wheelPos: { x: number; y: number } | null;
  wheelRaf: number | null;
}

export function createInitialDesktopMouseState(): DesktopMouseState {
  return {
    pressedButton: null,
    pressedClickCount: 1,
    lastMoveSentAt: 0,
    lastPos: null,
    dragCleanup: null,
    wheelAccX: 0,
    wheelAccY: 0,
    wheelPos: null,
    wheelRaf: null,
  };
}

export function createInitialTrackpadState(): TrackpadState {
  return {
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
  };
}

function detectInitialBandwidth(): TakeoverBandwidthProfile {
  if (typeof navigator === "undefined") return "balanced";
  const conn = (
    navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  ).connection;
  if (!conn) return "balanced";
  if (conn.saveData || /^(?:slow-2g|2g)$/i.test(conn.effectiveType ?? "")) return "cellular";
  if (/^3g$/i.test(conn.effectiveType ?? "")) return "low";
  return "balanced";
}

export function useTakeoverState(
  studioOnly: boolean,
  initialMode: TakeoverMode | undefined,
  refresh: () => void,
  onStudioClose: (() => void) | undefined,
) {
  const [open, setOpen] = useState(studioOnly);
  const [fullscreen, setFullscreen] = useState(true);
  const [fitViewport, setFitViewport] = useState(true);
  const [magnified, setMagnified] = useState(false);
  const [takeoverConflict, setTakeoverConflict] = useState(false);
  const [streamMode, setStreamMode] = useState<TakeoverMode>(initialMode ?? "control");
  const [switchingMode, setSwitchingMode] = useState(false);
  const [stageTransitioning, setStageTransitioning] = useState(false);
  const [bandwidthProfile, setBandwidthProfile] = useState<TakeoverBandwidthProfile>(detectInitialBandwidth);
  const [touchKeyboardOpen, setTouchKeyboardOpen] = useState(false);
  const [vaultScope, setVaultScope] = useState<string | null>(null);
  const [dismissedBarrierKey, setDismissedBarrierKey] = useState<string | null>(null);
  const [trackpadMode, setTrackpadMode] = useState(false);
  const [pagesExpanded, setPagesExpanded] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [cursorDragging, setCursorDragging] = useState(false);
  const [tapRipple, setTapRipple] = useState<{ id: number; left: number; top: number } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const [remoteInputType, setRemoteInputType] = useState<string | undefined>(undefined);
  const [visualHeight, setVisualHeight] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [pasteFallbackOpen, setPasteFallbackOpen] = useState(false);
  const [pasteFallbackText, setPasteFallbackText] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const [connState, setConnState] = useState<TakeoverConnectionState>("idle");
  const [frame, setFrame] = useState<TakeoverFrameSnapshot | null>(null);
  const [remoteRecovery, setRemoteRecovery] = useState<{
    pending: string | null;
    origin?: string;
  } | null>(null);
  const [hudTucked, setHudTucked] = useState(false);
  const [viewerSessionId] = useState(createViewerSessionId);
  const [painter] = useState(createPreviewPainter);
  const [streamTicketState, setStreamTicketState] = useState<StreamTicket | null>(null);

  const manualBandwidthRef = useRef<TakeoverBandwidthProfile | null>(null);
  const touchKeyboardOpenRef = useRef(false);
  touchKeyboardOpenRef.current = touchKeyboardOpen;
  const cursorRef = useRef<HTMLDivElement>(null);
  const tapRippleTimerRef = useRef<number | null>(null);
  const directTapRef = useRef<{ lastTs: number; lastPos: { x: number; y: number } | null }>({
    lastTs: 0,
    lastPos: null,
  });
  const autoStartKeyRef = useRef<string | null>(null);
  const controlGenerationRef = useRef(0);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const onStudioCloseRef = useRef(onStudioClose);
  onStudioCloseRef.current = onStudioClose;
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
  const viewerLinkRef = useRef<ViewerLink | null>(null);
  const inputQueueRef = useRef(createSerialInputQueue(() => viewerLinkRef.current?.beforeCommand()));
  const inputInFlightCountRef = useRef(0);
  const lastFrameHashRef = useRef<string | undefined>(undefined);
  const frameKickRef = useRef<(() => void) | null>(null);
  const streamWsRef = useRef<WebSocket | null>(null);
  const streamWsActiveRef = useRef(false);
  const inputRefreshTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const lastViewportRef = useRef<string>("");
  const resizeInFlightKeyRef = useRef<string>("");
  const lastAckFitViewportRef = useRef(false);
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
  const revealTimer = useRef<number | null>(null);
  const touchDragRef = useRef<TouchDragState | null>(null);
  const cursorPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const suppressTouchMouseUntilRef = useRef(0);
  const chipHoldTimerRef = useRef<number | null>(null);
  const chipLongPressedRef = useRef(false);
  const trackpadRef = useRef(createInitialTrackpadState());
  const desktopMouseRef = useRef<DesktopMouseState>(createInitialDesktopMouseState());

  return {
    open, setOpen,
    fullscreen, setFullscreen,
    fitViewport, setFitViewport,
    magnified, setMagnified,
    takeoverConflict, setTakeoverConflict,
    streamMode, setStreamMode,
    switchingMode, setSwitchingMode,
    stageTransitioning, setStageTransitioning,
    bandwidthProfile, setBandwidthProfile,
    touchKeyboardOpen, setTouchKeyboardOpen,
    vaultScope, setVaultScope,
    dismissedBarrierKey, setDismissedBarrierKey,
    trackpadMode, setTrackpadMode,
    pagesExpanded, setPagesExpanded,
    moreMenuOpen, setMoreMenuOpen,
    cursorDragging, setCursorDragging,
    tapRipple, setTapRipple,
    stageSize, setStageSize,
    remoteInputType, setRemoteInputType,
    visualHeight, setVisualHeight,
    busy, setBusy,
    error, setError,
    statusNote, setStatusNote,
    pasteFallbackOpen, setPasteFallbackOpen,
    pasteFallbackText, setPasteFallbackText,
    destination, setDestination,
    takeover, setTakeover,
    connState, setConnState,
    frame, setFrame,
    remoteRecovery, setRemoteRecovery,
    hudTucked, setHudTucked,
    viewerSessionId,
    painter,
    streamTicketState, setStreamTicketState,
    manualBandwidthRef,
    touchKeyboardOpenRef,
    cursorRef,
    tapRippleTimerRef,
    directTapRef,
    autoStartKeyRef,
    controlGenerationRef,
    refreshRef,
    onStudioCloseRef,
    lockIdRef,
    streamModeRef,
    switchingRef,
    switchingFrame,
    probingKeyboard,
    cleanupRef,
    takeoverSessionSeqRef,
    viewportRevRef,
    takeoverActiveRef,
    frameGateRef,
    viewerLinkRef,
    inputQueueRef,
    inputInFlightCountRef,
    lastFrameHashRef,
    frameKickRef,
    streamWsRef,
    streamWsActiveRef,
    inputRefreshTimerRef,
    resizeTimerRef,
    lastViewportRef,
    resizeInFlightKeyRef,
    lastAckFitViewportRef,
    profileRef,
    overlayRef,
    closeBtnRef,
    triggerElementRef,
    stageRef,
    kbdProxyRef,
    pasteFallbackRef,
    composingRef,
    keyboardTarget,
    keyboardViewport,
    revealTimer,
    touchDragRef,
    cursorPosRef,
    suppressClickUntilRef,
    suppressTouchMouseUntilRef,
    chipHoldTimerRef,
    chipLongPressedRef,
    trackpadRef,
    desktopMouseRef,
  };
}

export type TakeoverState = ReturnType<typeof useTakeoverState>;
