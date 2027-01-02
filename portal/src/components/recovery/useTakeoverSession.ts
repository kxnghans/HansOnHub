import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type {
  PortalAdapter,
  TakeoverBandwidthProfile,
  TakeoverFrameSnapshot,
  TakeoverMode,
} from "../../types";
import type { createPreviewPainter } from "../preview-painter";
import {
  extractFrameHash,
  type createFrameRevisionGate,
  type createSerialInputQueue,
  type TakeoverConnectionState,
} from "./protocol";
import {
  cycleTakeoverBandwidth,
  runTakeoverAction,
  switchTakeoverStreamMode,
  type TakeoverActionContext,
} from "./takeover-actions";
import type { StreamTicket, ViewerLink } from "./viewer-link";
import { createInitialTrackpadState, type DesktopMouseState, type TrackpadState } from "./useTakeoverState";

export { createInitialTrackpadState, type TrackpadState };

export interface UseTakeoverSessionOptions {
  adapter: PortalAdapter;
  painter: ReturnType<typeof createPreviewPainter>;
  viewerSessionId: string;
  activeProfileKey: string;
  activeProfile: { id: string; nodeId?: string } | undefined;
  origin: string | undefined;
  pending: string | null | undefined;
  handoffId: string | undefined;
  initialMode: TakeoverMode | undefined;
  claimControl: boolean | undefined;
  studioOnly: boolean;
  autoStart: boolean | undefined;
  canTakeover: boolean;
  takeover: boolean;
  busy: boolean;
  fitViewport: boolean;
  bandwidthProfile: TakeoverBandwidthProfile;
  touchKeyboardOpen: boolean;
  controlGenerationRef: MutableRefObject<number>;
  refreshRef: MutableRefObject<() => void>;
  onStudioCloseRef: MutableRefObject<(() => void) | undefined>;
  lockIdRef: MutableRefObject<string | undefined>;
  streamModeRef: MutableRefObject<TakeoverMode>;
  switchingRef: MutableRefObject<boolean>;
  switchingFrame: MutableRefObject<{ snap: TakeoverFrameSnapshot; image: Blob } | null>;
  cleanupRef: MutableRefObject<Promise<void>>;
  takeoverSessionSeqRef: MutableRefObject<number>;
  viewportRevRef: MutableRefObject<number>;
  takeoverActiveRef: MutableRefObject<boolean>;
  frameGateRef: MutableRefObject<ReturnType<typeof createFrameRevisionGate>>;
  viewerLinkRef: MutableRefObject<ViewerLink | null>;
  inputQueueRef: MutableRefObject<ReturnType<typeof createSerialInputQueue>>;
  inputInFlightCountRef: MutableRefObject<number>;
  lastFrameHashRef: MutableRefObject<string | undefined>;
  frameKickRef: MutableRefObject<(() => void) | null>;
  streamWsRef: MutableRefObject<WebSocket | null>;
  streamWsActiveRef: MutableRefObject<boolean>;
  inputRefreshTimerRef: MutableRefObject<number | null>;
  resizeTimerRef: MutableRefObject<number | null>;
  tapRippleTimerRef: MutableRefObject<number | null>;
  lastViewportRef: MutableRefObject<string>;
  resizeInFlightKeyRef: MutableRefObject<string>;
  lastAckFitViewportRef: MutableRefObject<boolean>;
  profileRef: MutableRefObject<{ id: string; nodeId?: string } | null>;
  stageRef: MutableRefObject<HTMLDivElement | null>;
  kbdProxyRef: MutableRefObject<HTMLInputElement | null>;
  manualBandwidthRef: MutableRefObject<TakeoverBandwidthProfile | null>;
  autoStartKeyRef: MutableRefObject<string | null>;
  trackpadRef: MutableRefObject<TrackpadState>;
  desktopMouseRef?: MutableRefObject<DesktopMouseState>;
  cursorPosRef: MutableRefObject<{ x: number; y: number } | null>;
  touchDragRef: MutableRefObject<unknown>;
  clearTrackpadHoldTimer: () => void;
  showHud: () => void;
  setOpen: Dispatch<SetStateAction<boolean>>;
  setFullscreen: Dispatch<SetStateAction<boolean>>;
  setFitViewport: Dispatch<SetStateAction<boolean>>;
  setMagnified: Dispatch<SetStateAction<boolean>>;
  setTakeoverConflict: Dispatch<SetStateAction<boolean>>;
  setStreamMode: Dispatch<SetStateAction<TakeoverMode>>;
  setSwitchingMode: Dispatch<SetStateAction<boolean>>;
  setStageTransitioning: Dispatch<SetStateAction<boolean>>;
  setBandwidthProfile: Dispatch<SetStateAction<TakeoverBandwidthProfile>>;
  setTouchKeyboardOpen: Dispatch<SetStateAction<boolean>>;
  setTrackpadMode: Dispatch<SetStateAction<boolean>>;
  setCursorDragging: Dispatch<SetStateAction<boolean>>;
  setTapRipple: Dispatch<SetStateAction<{ id: number; left: number; top: number } | null>>;
  setRemoteInputType: Dispatch<SetStateAction<string | undefined>>;
  setPasteFallbackOpen: Dispatch<SetStateAction<boolean>>;
  setPasteFallbackText: Dispatch<SetStateAction<string>>;
  setDestination: Dispatch<SetStateAction<string>>;
  setTakeover: Dispatch<SetStateAction<boolean>>;
  setConnState: Dispatch<SetStateAction<TakeoverConnectionState>>;
  setFrame: Dispatch<SetStateAction<TakeoverFrameSnapshot | null>>;
  setRemoteRecovery: Dispatch<SetStateAction<{ pending: string | null; origin?: string } | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  setStatusNote: Dispatch<SetStateAction<string>>;
  setStreamTicketState: Dispatch<SetStateAction<StreamTicket | null>>;
}

export function useTakeoverSession(opts: UseTakeoverSessionOptions) {
  const {
    adapter,
    painter,
    viewerSessionId,
    activeProfileKey,
    initialMode,
    studioOnly,
    autoStart,
    canTakeover,
    handoffId,
    claimControl,
    refreshRef,
    lockIdRef,
    streamModeRef,
    switchingRef,
    switchingFrame,
    cleanupRef,
    takeoverSessionSeqRef,
    viewportRevRef,
    takeoverActiveRef,
    frameGateRef,
    viewerLinkRef,
    inputQueueRef,
    inputInFlightCountRef,
    lastFrameHashRef,
    streamWsRef,
    streamWsActiveRef,
    inputRefreshTimerRef,
    resizeTimerRef,
    tapRippleTimerRef,
    lastViewportRef,
    resizeInFlightKeyRef,
    lastAckFitViewportRef,
    profileRef,
    autoStartKeyRef,
    desktopMouseRef,
    setOpen,
    setFullscreen,
    setFitViewport,
    setMagnified,
    setTakeoverConflict,
    setStreamMode,
    setSwitchingMode,
    setStageTransitioning,
    setBandwidthProfile,
    setTouchKeyboardOpen,
    setTapRipple,
    setRemoteInputType,
    setPasteFallbackOpen,
    setPasteFallbackText,
    setDestination,
    setTakeover,
    setConnState,
    setFrame,
    setRemoteRecovery,
    setBusy,
    setError,
    setStatusNote,
    setStreamTicketState,
  } = opts;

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
  }, [painter, setStreamTicketState, streamWsActiveRef, streamWsRef, viewerLinkRef]);

  const clearInputRefreshTimer = useCallback(() => {
    if (inputRefreshTimerRef.current !== null) {
      window.clearTimeout(inputRefreshTimerRef.current);
      inputRefreshTimerRef.current = null;
    }
  }, [inputRefreshTimerRef]);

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
        !snap ||
        switchingRef.current ||
        (snap.mode && snap.mode !== streamModeRef.current)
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
        painter.push(`data:${mime};base64,${snap.base64}`, undefined, () =>
          setStageTransitioning(false),
        );
      }
      setFrame(snap);
      setConnState("connected");
      return true;
    },
    [
      frameGateRef,
      lastFrameHashRef,
      lockIdRef,
      painter,
      setBandwidthProfile,
      setConnState,
      setFrame,
      setStageTransitioning,
      streamModeRef,
      streamWsActiveRef,
      switchingRef,
      takeoverSessionSeqRef,
      viewportRevRef,
    ],
  );

  const resetSwitch = useCallback(() => {
    switchingRef.current = false;
    switchingFrame.current = null;
    setSwitchingMode(false);
  }, [setSwitchingMode, switchingFrame, switchingRef]);

  const dispatchStop = useCallback(
    (leaving = false) => {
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
      const dm = desktopMouseRef?.current;
      if (dm) {
        if (dm.dragCleanup) {
          dm.dragCleanup();
          dm.dragCleanup = null;
        }
        if (dm.wheelRaf !== null && typeof window !== "undefined") {
          window.cancelAnimationFrame(dm.wheelRaf);
          dm.wheelRaf = null;
        }
        dm.wheelAccX = 0;
        dm.wheelAccY = 0;
        dm.pressedButton = null;
        dm.pressedClickCount = 1;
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
      const stop = () =>
        adapter.takeover?.(target.id, "stop", {
          nodeId: target.nodeId,
          ...(activeLockId ? { lockId: activeLockId } : {}),
          sessionId: viewerSessionId,
        });
      // During pagehide the browser can discard queued tasks, so start the keepalive fetch now.
      cleanupRef.current = (leaving ? Promise.resolve(stop()) : cleanupRef.current.then(stop)).then(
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
    },
    [
      adapter,
      cleanupRef,
      clearInputRefreshTimer,
      closeStreamSocket,
      frameGateRef,
      inputInFlightCountRef,
      inputQueueRef,
      lastAckFitViewportRef,
      lastFrameHashRef,
      lastViewportRef,
      lockIdRef,
      profileRef,
      refreshRef,
      resetSwitch,
      resizeInFlightKeyRef,
      resizeTimerRef,
      setBusy,
      setConnState,
      setFrame,
      setStageTransitioning,
      setTakeover,
      setTakeoverConflict,
      setTapRipple,
      takeoverActiveRef,
      takeoverSessionSeqRef,
      tapRippleTimerRef,
      viewerSessionId,
    ],
  );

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
    [
      clearInputRefreshTimer,
      closeStreamSocket,
      frameGateRef,
      inputInFlightCountRef,
      inputQueueRef,
      lastAckFitViewportRef,
      lastFrameHashRef,
      lastViewportRef,
      resetSwitch,
      resizeInFlightKeyRef,
      setBusy,
      setConnState,
      setError,
      setFrame,
      setTakeover,
      takeoverActiveRef,
      takeoverSessionSeqRef,
    ],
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
  }, [
    activeProfileKey,
    clearInputRefreshTimer,
    closeStreamSocket,
    frameGateRef,
    initialMode,
    inputInFlightCountRef,
    inputQueueRef,
    lastAckFitViewportRef,
    lastFrameHashRef,
    lastViewportRef,
    lockIdRef,
    resetSwitch,
    resizeInFlightKeyRef,
    setConnState,
    setDestination,
    setError,
    setFitViewport,
    setFrame,
    setFullscreen,
    setMagnified,
    setOpen,
    setPasteFallbackOpen,
    setPasteFallbackText,
    setRemoteInputType,
    setRemoteRecovery,
    setStatusNote,
    setStreamMode,
    setTakeover,
    setTakeoverConflict,
    setTapRipple,
    setTouchKeyboardOpen,
    streamModeRef,
    studioOnly,
    takeoverActiveRef,
    takeoverSessionSeqRef,
    tapRippleTimerRef,
  ]);

  useEffect(() => {
    const leave = (event: PageTransitionEvent) => {
      if (!event.persisted && lockIdRef.current) dispatchStop(true);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      dispatchStop();
    };
  }, [dispatchStop, activeProfileKey, lockIdRef]);

  const actionCtx: TakeoverActionContext = {
    ...opts,
    profile: opts.activeProfile,
    clearInputRefreshTimer,
    resetSwitch,
    dispatchStop,
    applyFrameIfFresh,
  };

  const runAction = (
    kind: "start" | "autofill" | "resume",
    explicitOrigin?: string,
    actionOpts?: {
      force?: boolean;
      mode?: TakeoverMode;
      accountId?: string;
      fillMode?: "login" | "totp" | "secret";
      scope?: "origin" | "search";
    },
  ) => runTakeoverAction(actionCtx, kind, explicitOrigin, actionOpts);

  const switchStreamMode = (nextMode: TakeoverMode) => switchTakeoverStreamMode(actionCtx, nextMode);
  const cycleBandwidthProfile = () => cycleTakeoverBandwidth(actionCtx);

  const runActionRef = useRef(runAction);
  runActionRef.current = runAction;
  useEffect(() => {
    if ((!autoStart && !studioOnly) || !activeProfileKey || !canTakeover) return;
    const targetMode = initialMode ?? "control";
    const key = JSON.stringify([
      activeProfileKey,
      handoffId ?? "",
      targetMode,
      studioOnly ? "studio" : "card",
    ]);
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
  }, [
    autoStart,
    studioOnly,
    activeProfileKey,
    canTakeover,
    handoffId,
    initialMode,
    claimControl,
    autoStartKeyRef,
    setFullscreen,
    setOpen,
    setStreamMode,
    streamModeRef,
  ]);

  return {
    closeStreamSocket,
    clearInputRefreshTimer,
    applyFrameIfFresh,
    dispatchStop,
    handleTerminalFailure,
    runAction,
    switchStreamMode,
    cycleBandwidthProfile,
  };
}
