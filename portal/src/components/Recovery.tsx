import { pendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import { NotificationAge } from "./NotificationAge";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  ClipboardEvent,
  CompositionEvent,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  TouchEvent,
  WheelEvent,
} from "react";
import type {
  PortalAdapter,
  PortalSnapshot,
  TakeoverBandwidthProfile,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../types";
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
import {
  ACCESSORY_HEIGHT,
  computeDesiredViewport,
  viewportKey,
  isNarrowViewport,
  keyboardShift,
  mapPointerToRemoteCoords,
  mapRemoteToStagePx,
  previewRect,
} from "./recovery/geometry";
import {
  BANDWIDTH_CYCLE,
  classifyTakeoverFailure,
  createFrameRevisionGate,
  createSerialInputQueue,
  createViewerSessionId,
  enqueueAtomicInputBatch,
  extractClipboardReadResult,
  extractFrame,
  extractFrameHash,
  extractResponseLockId,
  extractResponseMode,
  isHttpsOrigin,
  sameActiveInput,
  shouldForwardProxyKey,
  splitPasteIntoInputEvents,
  type TakeoverConnectionState,
} from "./recovery/protocol";
import { TakeoverOverlayHud } from "./recovery/TakeoverOverlayHud";
import { readStreamTicket, type StreamTicket, type ViewerLink } from "./recovery/viewer-link";
import { useTakeoverStream } from "./recovery/useTakeoverStream";
import { useTakeoverViewport } from "./recovery/useTakeoverViewport";

export {
  extractClipboardReadResult,
  type UnchangedFrameMetadata,
  extractUnchangedMetadata,
  mergeUnchangedFrameMetadata,
  splitPasteIntoInputEvents,
  shouldForwardProxyKey,
  createFrameRevisionGate,
  createSerialInputQueue,
  enqueueAtomicInputBatch,
} from "./recovery/protocol";
export { keyboardShift } from "./recovery/geometry";

type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  autoStart?: boolean;
  handoffId?: string;
  initialMode?: TakeoverMode;
  claimControl?: boolean;
  studioOnly?: boolean;
  adapter: PortalAdapter;
  refresh: () => void;
  nowMs?: number;
  onDismiss?: () => void;
  onStudioClose?: () => void;
};

export function Recovery({
  focus,
  manual,
  autoStart,
  handoffId,
  initialMode,
  claimControl,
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
  const [painter] = useState(createPreviewPainter);
  const [streamTicketState, setStreamTicketState] = useState<StreamTicket | null>(null);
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
    lastScrollSentAt: number;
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

  const p =
    profiles.find((item) => item.id === focus) ??
    profiles.find((item) => item.recovery?.pending) ??
    profiles.find(
      (item) => item.recovery?.paused || ["waiting_for_login", "needs_reauth"].includes(item.healthStatus),
    ) ??
    profiles.find((item) => item.id === manual);

  const activeProfileId = p?.id ?? "";
  const activeNodeId = p?.nodeId;
  const activeProfileKey = p ? `${p.nodeId}:${p.id}` : "";

  const closeStreamSocket = useCallback(() => {
    streamWsActiveRef.current = false;
    viewerLinkRef.current?.dispose();
    viewerLinkRef.current = null;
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
        const mime = snap.mimeType === "image/webp" ? "image/webp" : "image/jpeg";
        painter.push(`data:${mime};base64,${snap.base64}`, undefined, () => setStageTransitioning(false));
      }
      setFrame(snap);
      setConnState("connected");
      return true;
    },
    [painter],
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
    if (tapRippleTimerRef.current !== null) {
      window.clearTimeout(tapRippleTimerRef.current);
      tapRippleTimerRef.current = null;
    }
    setTapRipple(null);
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
  }, [adapter, clearInputRefreshTimer, closeStreamSocket, resetSwitch, viewerSessionId]);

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
      lastViewportRef.current = "";
      lastAckFitViewportRef.current = false;
      setBusy(false);
      setFrame(null);
      setTakeover(false);
      setConnState(kind);
      setError(
        kind === "expired"
          ? "Session expired. Tap retry to reconnect."
          : "Connection lost. Reconnect when the device is online.",
      );
    },
    [clearInputRefreshTimer, closeStreamSocket, resetSwitch],
  );

  useEffect(() => {
    closeStreamSocket();
    clearInputRefreshTimer();
    if (tapRippleTimerRef.current !== null) {
      window.clearTimeout(tapRippleTimerRef.current);
      tapRippleTimerRef.current = null;
    }
    setTapRipple(null);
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
  }, [activeProfileKey, clearInputRefreshTimer, closeStreamSocket, resetSwitch, studioOnly, initialMode]);

  useTakeoverViewport({
    open,
    takeover,
    fullscreen,
    fitViewport,
    streamMode,
    trackpadMode,
    touchKeyboardOpen,
    activeProfileId,
    activeNodeId,
    viewerSessionId,
    adapter,
    overlayRef,
    stageRef,
    closeBtnRef,
    triggerElementRef,
    kbdProxyRef,
    composingRef,
    touchKeyboardOpenRef,
    keyboardViewport,
    takeoverActiveRef,
    takeoverSessionSeqRef,
    viewportRevRef,
    streamModeRef,
    switchingRef,
    lockIdRef,
    frameGateRef,
    inputQueueRef,
    inputInFlightCountRef,
    lastFrameHashRef,
    frameKickRef,
    inputRefreshTimerRef,
    resizeTimerRef,
    lastViewportRef,
    resizeInFlightKeyRef,
    lastAckFitViewportRef,
    onStudioCloseRef,
    dispatchStop,
    clearInputRefreshTimer,
    applyFrameIfFresh,
    setVisualHeight,
    setStageSize,
    setVaultScope,
    setRemoteRecovery,
    setFullscreen,
    setFitViewport,
    setTouchKeyboardOpen,
    setOpen,
    setStageTransitioning,
    setError,
  });

  useTakeoverStream({
    open,
    takeover,
    activeProfileId,
    activeNodeId,
    adapter,
    painter,
    controlGenerationRef,
    onControlTransferred: () => {
      inputQueueRef.current.reset();
      streamModeRef.current = "watch";
      setStreamMode("watch");
      setRemoteRecovery(null);
      setTouchKeyboardOpen(false);
      setTrackpadMode(false);
      setCursorDragging(false);
      setStatusNote("Another device took control. You’re watching.");
    },
    streamTicketState,
    setStreamTicketState,
    viewerSessionId,
    viewerLinkRef,
    takeoverSessionSeqRef,
    viewportRevRef,
    streamModeRef,
    switchingRef,
    switchingFrame,
    inputInFlightCountRef,
    frameGateRef,
    lastFrameHashRef,
    lockIdRef,
    streamWsRef,
    streamWsActiveRef,
    frameKickRef,
    applyFrameIfFresh,
    handleTerminalFailure,
    setBandwidthProfile,
    setFrame,
    setConnState,
    setStageTransitioning,
    setStatusNote,
  });

  useEffect(() => {
    // A tab close or reload need not unmount React. Release only this viewer's
    // acquired lock. A backgrounded or back-forward cached page can still return.
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted && lockIdRef.current) dispatchStop(true);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      dispatchStop();
    };
  }, [dispatchStop, activeProfileKey]);

  // Treat an explicit null as authoritative and keep the operation paired with its own origin.
  const pending = remoteRecovery ? remoteRecovery.pending : p?.recovery?.pending;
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
        r.actionRules?.read !== "block",
    );
    return {
      readable: list,
      sites: [...new Set(list.filter((r) => !r.origin.includes("*")).map((r) => r.origin))].sort(),
      wildcard: list.some((r) => r.origin.includes("*")),
    };
  }, [policies, p?.id, p?.nodeId]);
  const needsHost = wildcard || sites.length === 0;
  const fixedOrigin = remoteRecovery
    ? remoteRecovery.origin
    : pending || p?.recovery?.paused ? p?.recovery?.origin : undefined;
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
      (r) => r.nodeId === p?.nodeId && r.profileId === p?.id && r.origin === origin && !r.revokedAt,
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

  function readRemoteRecovery(res: TakeoverCallResult) {
    return res && "pending" in res && res.pending !== undefined
      ? { pending: res.pending, origin: res.origin }
      : null;
  }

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
        origin: kind === "start" && (handoffId || requestedMode === "watch" || (studioOnly && opts?.force)) ? undefined : effectiveOrigin,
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
        controlGenerationRef.current = res && "frame" in res ? res.frame?.controlGeneration ?? 0 : 0;
        streamModeRef.current = resMode;
        setStreamMode(resMode);
        if (snap) applyFrameIfFresh(snap, reqSeq, sessionSeq, ackViewportRev);
        if (initialViewport) {
          lastViewportRef.current = viewportKey(initialViewport);
          lastAckFitViewportRef.current = true;
        } else {
          lastViewportRef.current = "";
          lastAckFitViewportRef.current = false;
        }
        setRemoteRecovery(readRemoteRecovery(res));
        setStreamTicketState(readStreamTicket(res, sessionSeq));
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
      if (kind === "start") {
        setConnState(failure === "transient" ? "idle" : failure === "reconnecting" ? "disconnected" : failure);
      }
      setError(errMsg || "Couldn't connect. Check that the device is online.");
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) setBusy(false);
    }
  };

  const showHud = useCallback(() => {
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    revealTimer.current = null;
    setHudTucked(false);
  }, []);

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
          ? computeDesiredViewport(stageRef.current)
          : undefined;
      const res = await adapter.takeover(p.id, action, {
        nodeId: p.nodeId,
        mode: nextMode,
        ...(nextMode === "control" ? { force: true } : {}),
        ...(precomputedViewport ? { viewport: precomputedViewport } : {}),
        ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
      });
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const confirmedMode = extractResponseMode(res) ?? nextMode;
      const recovery = readRemoteRecovery(res);
      if (recovery) setRemoteRecovery(recovery);
      const resLockId = extractResponseLockId(res);
      if (resLockId) lockIdRef.current = resLockId;
      if (confirmedMode === "watch") {
        lastViewportRef.current = "";
        resizeInFlightKeyRef.current = "";
        lastAckFitViewportRef.current = false;
      } else if (confirmedMode === "control" && precomputedViewport) {
        lastViewportRef.current = viewportKey(precomputedViewport);
        resizeInFlightKeyRef.current = "";
        lastAckFitViewportRef.current = true;
      }
      if (res && "controlGeneration" in res && typeof res.controlGeneration === "number")
        controlGenerationRef.current = res.controlGeneration;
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
      setStatusNote(confirmedMode === "watch" ? "Watching live" : recovery?.pending
        ? "Check the interrupted action before tapping Resume."
        : "In control");
      refresh();
    } catch (err) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      setStageTransitioning(false);
      setStatusNote("");
      if (err && typeof err === "object" && "code" in err && err.code === "PENDING_RECOVERY_REQUIRES_CONFIRM") {
        const details = pendingRecoveryDetails(err.code, "details" in err ? err.details : undefined);
        // Older daemons return just the code. Let a refreshed profile supply the journal in that case.
        setRemoteRecovery(details ? { pending: details.pending, origin: details.origin ?? undefined } : null);
      }
      setError(err instanceof Error && err.message ? err.message : "Could not switch stream mode.");
      refresh();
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
        void runActionRef.current("start", undefined, { mode: targetMode, force: claimControl });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [autoStart, studioOnly, activeProfileKey, canTakeover, handoffId, initialMode, claimControl]);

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
    retried = false,
  ): Promise<{ frame: TakeoverFrameSnapshot | null; raw: TakeoverCallResult } | null> => {
    if (!adapter.takeover || streamModeRef.current !== "control" || takeoverSessionSeqRef.current !== sessionSeq) return null;
    const viewportRev = viewportRevRef.current;
    const reqSeq = frameGateRef.current.next();
    inputInFlightCountRef.current += 1;
    try {
      viewerLinkRef.current?.activity();
      const res = await adapter.takeover(p.id, "input", {
        nodeId: p.nodeId,
        ...(lockIdRef.current ? { lockId: lockIdRef.current } : {}),
        sessionId: viewerSessionId,
        event,
      });
      if (takeoverSessionSeqRef.current !== sessionSeq) return null;
      if (retried) setStatusNote("");
      const snap = extractFrame(res);
      if (streamWsActiveRef.current && snap?.activeInput !== undefined) {
        setFrame((prev) => prev && prev.origin === snap.origin && !sameActiveInput(prev.activeInput, snap.activeInput)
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
      if (failure === "reconnecting") {
        setStatusNote("Reconnecting…");
        // 503 NODE_OFFLINE means the Relay rejected before the daemon received the input.
        // Wait briefly for the daemon's ~1.4s auto-reconnect and retry once without dropping the view.
        if (!retried && code === "NODE_OFFLINE") {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 1600));
          if (takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control") {
            return dispatchSingleInput(event, sessionSeq, true);
          }
          return null;
        }
        frameKickRef.current?.();
        return null;
      }
      setError("Failed to forward input.");
      return null;
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) inputInFlightCountRef.current = Math.max(0, inputInFlightCountRef.current - 1);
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
      // Keep motion behind pending HTTP presses, typing, resize and clipboard work.
      inputQueueRef.current.enqueueMotion(
        event,
        async (next) => {
          if (streamWsActiveRef.current && viewerLinkRef.current?.sendMotion(next, viewerSessionId, lockIdRef.current)) return;
          await dispatchSingleInput(next, sessionSeq);
        },
        () => takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control",
      );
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
      async (event) => (target && !(await target) ? null : dispatchSingleInput(event, sessionSeq)),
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
    const suppressProbe =
      Boolean(frame?.barrier) ||
      (frame?.activeInput != null && !frame.activeInput.editable && frame.activeInput.hasLoginForm === false);
    const proxy = touch && !suppressProbe ? kbdProxyRef.current : null;
    if (proxy) {
      probingKeyboard.current = true;
      proxy.focus({ preventScroll: true });
      probingKeyboard.current = false;
    }
    const click = sendInput({ type: "click", x, y, button: "left", clickCount });
    if (frame?.barrier && frame.barrier.remoteCompletable === false) {
      setStatusNote(
        `Prompt may open on ${device?.name || "host"} · Approve there or pick another option`,
      );
    }
    if (!proxy) return;
    const target = click.then((snap) => {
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

  const handleViewportClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target instanceof HTMLCanvasElement)) return;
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

  const handleViewportTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target instanceof HTMLCanvasElement)) return;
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
      lastScrollSentAt: 0,
      moved: false,
    };
  };

  const handleViewportTouchMove = (e: TouchEvent<HTMLDivElement>) => {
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
    if (drag.moved || totalDist > 9) {
      drag.moved = true;
      drag.accX += dx;
      drag.accY += dy;
      const now = Date.now();
      const scrollCadenceMs = adapter.mode === "cloud" ? 85 : 42;
      if (now - drag.lastScrollSentAt >= scrollCadenceMs) {
        const deltaX = Math.round(drag.accX * 1.4);
        const deltaY = Math.round(drag.accY * 1.4);
        drag.accX = 0;
        drag.accY = 0;
        drag.lastScrollSentAt = now;
        if (deltaX !== 0 || deltaY !== 0) {
          const rect = previewRect(e.currentTarget);
          const { x, y } = mapPointerToRemoteCoords(
            rect,
            frame?.width ?? 1280,
            frame?.height ?? 800,
            t.clientX,
            t.clientY,
          );
          void sendInput({ type: "scroll", x, y, deltaX, deltaY });
        }
      }
    }
  };

  const handleViewportTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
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

  const handleKbdFocus = (e: FocusEvent<HTMLInputElement>) => {
    resetProxy(e.currentTarget);
    // Keep the pre-keyboard canvas scale and avoid remote resize/reflow during OS animation.
    keyboardViewport.current = { height: visualHeight ?? window.innerHeight, reduced: false };
    const stage = stageRef.current?.getBoundingClientRect();
    if (stage?.height) overlayRef.current?.style.setProperty("--takeover-stage-height", `${stage.height}px`);
    if (!probingKeyboard.current) {
      touchKeyboardOpenRef.current = true;
      setTouchKeyboardOpen(true);
    }
  };

  const handleKbdBlur = (e: FocusEvent<HTMLInputElement>) => {
    keyboardViewport.current = null;
    keyboardTarget.current = null;
    composingRef.current = false;
    e.currentTarget.value = "";
    overlayRef.current?.style.removeProperty("--takeover-stage-height");
    touchKeyboardOpenRef.current = false;
    setTouchKeyboardOpen(false);
    setRemoteInputType(undefined);
  };

  const handleKbdCompositionStart = () => {
    composingRef.current = true;
  };

  const handleKbdCompositionEnd = (e: CompositionEvent<HTMLInputElement>) => {
    composingRef.current = false;
    flushProxyText(e.currentTarget);
  };

  const handleKbdInput = (e: FormEvent<HTMLInputElement>) => {
    const input = e.nativeEvent as InputEvent;
    if (composingRef.current || input.isComposing) return;
    if (input.inputType === "deleteContentBackward" || input.inputType === "insertLineBreak") {
      resetProxy(e.currentTarget);
      void sendProxyBatch([{ type: "key", key: input.inputType === "insertLineBreak" ? "Enter" : "Backspace" }]);
    } else {
      flushProxyText(e.currentTarget);
    }
  };

  const handleKbdPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text");
    if (pasted) void sendProxyBatch(splitPasteIntoInputEvents(pasted));
  };

  const handleKbdProxyKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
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

  const handleViewportWheel = (e: WheelEvent<HTMLDivElement>) => {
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

  const handleViewportKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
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
  const isReconnecting = statusNote === "Reconnecting…";
  const statusDotClass =
    connState === "expired" || isReconnecting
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
  const handleCardTouchStart = (e: TouchEvent<HTMLElement>) => {
    if (!showDismiss || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    cardSwipeRef.current = { startX: t.clientX, startY: t.clientY, locked: null };
  };

  const handleCardTouchMove = (e: TouchEvent<HTMLElement>) => {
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

  const handleCardTouchEnd = (event: TouchEvent<HTMLElement>) => {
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
  } as CSSProperties;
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

  const takeoverOverlay = (
    <TakeoverOverlayHud
      open={open}
      overlayRef={overlayRef}
      closeBtnRef={closeBtnRef}
      stageRef={stageRef}
      cursorRef={cursorRef}
      kbdProxyRef={kbdProxyRef}
      pasteFallbackRef={pasteFallbackRef}
      overlayClass={overlayClass}
      overlayStyle={overlayStyle}
      fullscreen={fullscreen}
      isWatchMode={isWatchMode}
      hudHidden={hudHidden}
      hudPinned={hudPinned}
      takeover={takeover}
      studioOnly={studioOnly}
      busy={busy}
      switchingMode={switchingMode}
      stageTransitioning={stageTransitioning}
      magnified={magnified}
      fitViewport={fitViewport}
      trackpadMode={trackpadMode}
      cursorDragging={cursorDragging}
      touchKeyboardOpen={touchKeyboardOpen}
      pasteFallbackOpen={pasteFallbackOpen}
      pasteFallbackText={pasteFallbackText}
      pagesExpanded={pagesExpanded}
      hasMultiplePages={hasMultiplePages}
      openPages={openPages}
      visibleOtherPages={visibleOtherPages}
      overflowPageCount={overflowPageCount}
      profileId={p.id}
      profileName={p.name}
      nodeId={p.nodeId}
      profilePaused={Boolean(p.recovery?.paused)}
      deviceName={device?.name}
      adapter={adapter}
      painter={painter}
      frame={frame}
      origin={origin}
      displayHost={displayHost}
      statusDotClass={statusDotClass}
      currentBwLabel={currentBwLabel}
      connState={connState}
      error={error}
      statusNote={statusNote}
      takeoverConflict={takeoverConflict}
      canTakeover={canTakeover}
      canImmediateStart={canImmediateStart}
      pending={pending}
      handoffId={handoffId}
      fixedOrigin={fixedOrigin}
      needsHost={needsHost}
      sites={sites}
      destination={destination}
      invalidSite={invalidSite}
      remoteInputType={remoteInputType}
      activeAgentAction={activeAgentAction}
      visibleBarrier={visibleBarrier}
      barrierKey={barrierKey}
      tapRipple={tapRipple}
      virtualCursorPx={virtualCursorPx}
      showCopyBtn={showCopyBtn}
      showPasteBtn={showPasteBtn}
      showKeyboardBtn={showKeyboardBtn}
      showVaultBtn={showVaultBtn}
      vaultKey={vaultKey}
      vaultOrigin={vaultOrigin}
      vaultOpen={vaultOpen}
      viewerSessionId={viewerSessionId}
      lockId={lockIdRef.current}
      keyboardTarget={keyboardTarget.current}
      onClose={handleClose}
      onShowHud={showHud}
      onTuckHud={tuckHud}
      onTogglePagesExpanded={() => setPagesExpanded((prev) => !prev)}
      onClosePagesExpanded={() => setPagesExpanded(false)}
      onBeginTabChipHold={beginTabChipHold}
      onEndTabChipHold={endTabChipHold}
      onTabChipClick={handleTabChipClick}
      onSwitchPage={(pageIndex) => void sendInput({ type: "switch_page", pageIndex })}
      onCycleBandwidth={() => void cycleBandwidthProfile()}
      onToggleMagnified={() => {
        showHud();
        setMagnified((value) => !value);
      }}
      onToggleFitViewport={() => setFitViewport((prev) => !prev)}
      onToggleFullscreen={() => setFullscreen((prev) => !prev)}
      onDestinationChange={setDestination}
      onStart={(opts) => void runAction("start", undefined, opts)}
      onResume={(opts) => void runAction("resume", undefined, opts)}
      onSwitchMode={(mode) => void switchStreamMode(mode)}
      onViewportClick={handleViewportClick}
      onViewportTouchStart={handleViewportTouchStart}
      onViewportTouchMove={handleViewportTouchMove}
      onViewportTouchEnd={handleViewportTouchEnd}
      onViewportTouchCancel={handleViewportTouchCancel}
      onViewportWheel={handleViewportWheel}
      onViewportKeyDown={handleViewportKeyDown}
      onDismissBarrier={(key) => setDismissedBarrierKey(key)}
      onKbdFocus={handleKbdFocus}
      onKbdBlur={handleKbdBlur}
      onKbdCompositionStart={handleKbdCompositionStart}
      onKbdCompositionEnd={handleKbdCompositionEnd}
      onKbdInput={handleKbdInput}
      onKbdPaste={handleKbdPaste}
      onKbdKeyDown={handleKbdProxyKeyDown}
      onDismissToast={() => {
        setError("");
        setStatusNote("");
      }}
      onPasteFallbackTextChange={setPasteFallbackText}
      onSubmitPasteFallback={(raw) => void submitRemotePaste(raw)}
      onClosePasteFallback={() => {
        setPasteFallbackOpen(false);
        setPasteFallbackText("");
      }}
      onQuickCopy={() => void handleQuickCopy()}
      onQuickPaste={() => void handleQuickPaste()}
      onToggleKeyboard={toggleTouchKeyboard}
      onSetTrackpadEnabled={setTrackpadEnabled}
      onShowVault={showVault}
      onCloseVault={() => setVaultScope(null)}
      onVaultFill={(accountId, fillMode, scope) => {
        setVaultScope(null);
        kbdProxyRef.current?.blur();
        void runAction("autofill", vaultOrigin, { accountId, fillMode, ...(scope ? { scope } : {}) });
      }}
      onVaultDone={() => kbdProxyRef.current?.blur()}
    />
  );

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
