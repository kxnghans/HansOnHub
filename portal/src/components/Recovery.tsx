import { useCallback, useEffect, useMemo } from "react";
import type {
  PortalAdapter,
  PortalSnapshot,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../types";
import { isHttpsOrigin } from "./recovery/protocol";
import {
  deriveHudPresentation,
  deriveReadableSites,
  deriveRecoveryOrigin,
  selectActiveRecoveryProfile,
} from "./recovery/recovery-model";
import { RecoveryNotificationCard } from "./recovery/RecoveryNotificationCard";
import { closeTakeoverOverlay } from "./recovery/takeover-actions";
import { TakeoverOverlayHud } from "./recovery/TakeoverOverlayHud";
import { createTakeoverInputHandlers } from "./recovery/useTakeoverInput";
import { createTakeoverPointerHandlers } from "./recovery/useTakeoverPointer";
import { useTakeoverSession } from "./recovery/useTakeoverSession";
import { useTakeoverState } from "./recovery/useTakeoverState";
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
  const s = useTakeoverState(studioOnly, initialMode, refresh, onStudioClose);

  useEffect(() => {
    if (!s.stageTransitioning) return;
    const timer = window.setTimeout(() => s.setStageTransitioning(false), 650);
    return () => window.clearTimeout(timer);
  }, [s.stageTransitioning, s.setStageTransitioning]);

  useEffect(() => {
    if (!s.statusNote && !s.error) return;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(10);
    if (!s.statusNote) return;
    const ms = s.statusNote.length > 26 ? 4500 : 2200;
    const timer = window.setTimeout(() => s.setStatusNote(""), ms);
    return () => window.clearTimeout(timer);
  }, [s.statusNote, s.error, s.setStatusNote]);

  const p = selectActiveRecoveryProfile(profiles, focus, manual);

  const activeProfileId = p?.id ?? "";
  const activeNodeId = p?.nodeId;
  const activeProfileKey = p ? `${p.nodeId}:${p.id}` : "";

  const clearTrackpadHoldTimer = useCallback(() => {
    if (s.trackpadRef.current.holdTimer !== null) window.clearTimeout(s.trackpadRef.current.holdTimer);
    s.trackpadRef.current.holdTimer = null;
  }, [s.trackpadRef]);
  const clearChipHoldTimer = () => {
    if (s.chipHoldTimerRef.current !== null) window.clearTimeout(s.chipHoldTimerRef.current);
    s.chipHoldTimerRef.current = null;
  };
  const showHud = useCallback(() => {
    if (s.revealTimer.current !== null) window.clearTimeout(s.revealTimer.current);
    s.revealTimer.current = null;
    s.setHudTucked(false);
  }, [s.revealTimer, s.setHudTucked]);

  // Treat an explicit null as authoritative and keep the operation paired with its own origin.
  const pending = s.remoteRecovery ? s.remoteRecovery.pending : p?.recovery?.pending;
  const optional =
    !handoffId &&
    !pending &&
    !p?.recovery?.paused &&
    !["waiting_for_login", "needs_reauth"].includes(p?.healthStatus ?? "");
  const { readable, sites, wildcard } = useMemo(
    () => deriveReadableSites(policies, p?.id, p?.nodeId),
    [policies, p?.id, p?.nodeId],
  );
  const needsHost = wildcard || sites.length === 0;
  const { fixedOrigin, origin, invalidSite } = deriveRecoveryOrigin({
    profile: p,
    remoteRecovery: s.remoteRecovery,
    pending,
    destination: s.destination,
    readable,
    sites,
  });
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

  const {
    clearInputRefreshTimer,
    applyFrameIfFresh,
    dispatchStop,
    handleTerminalFailure,
    runAction,
    switchStreamMode,
    cycleBandwidthProfile,
  } = useTakeoverSession({
    adapter,
    painter: s.painter,
    viewerSessionId: s.viewerSessionId,
    activeProfileKey,
    activeProfile: p,
    origin,
    pending,
    handoffId,
    initialMode,
    claimControl,
    studioOnly,
    autoStart,
    canTakeover,
    takeover: s.takeover,
    busy: s.busy,
    fitViewport: s.fitViewport,
    bandwidthProfile: s.bandwidthProfile,
    touchKeyboardOpen: s.touchKeyboardOpen,
    controlGenerationRef: s.controlGenerationRef,
    refreshRef: s.refreshRef,
    onStudioCloseRef: s.onStudioCloseRef,
    lockIdRef: s.lockIdRef,
    streamModeRef: s.streamModeRef,
    switchingRef: s.switchingRef,
    switchingFrame: s.switchingFrame,
    cleanupRef: s.cleanupRef,
    takeoverSessionSeqRef: s.takeoverSessionSeqRef,
    viewportRevRef: s.viewportRevRef,
    takeoverActiveRef: s.takeoverActiveRef,
    frameGateRef: s.frameGateRef,
    viewerLinkRef: s.viewerLinkRef,
    inputQueueRef: s.inputQueueRef,
    inputInFlightCountRef: s.inputInFlightCountRef,
    lastFrameHashRef: s.lastFrameHashRef,
    frameKickRef: s.frameKickRef,
    streamWsRef: s.streamWsRef,
    streamWsActiveRef: s.streamWsActiveRef,
    inputRefreshTimerRef: s.inputRefreshTimerRef,
    resizeTimerRef: s.resizeTimerRef,
    tapRippleTimerRef: s.tapRippleTimerRef,
    lastViewportRef: s.lastViewportRef,
    resizeInFlightKeyRef: s.resizeInFlightKeyRef,
    lastAckFitViewportRef: s.lastAckFitViewportRef,
    profileRef: s.profileRef,
    stageRef: s.stageRef,
    kbdProxyRef: s.kbdProxyRef,
    manualBandwidthRef: s.manualBandwidthRef,
    autoStartKeyRef: s.autoStartKeyRef,
    trackpadRef: s.trackpadRef,
    desktopMouseRef: s.desktopMouseRef,
    cursorPosRef: s.cursorPosRef,
    touchDragRef: s.touchDragRef,
    clearTrackpadHoldTimer,
    showHud,
    setOpen: s.setOpen,
    setFullscreen: s.setFullscreen,
    setFitViewport: s.setFitViewport,
    setMagnified: s.setMagnified,
    setTakeoverConflict: s.setTakeoverConflict,
    setStreamMode: s.setStreamMode,
    setSwitchingMode: s.setSwitchingMode,
    setStageTransitioning: s.setStageTransitioning,
    setBandwidthProfile: s.setBandwidthProfile,
    setTouchKeyboardOpen: s.setTouchKeyboardOpen,
    setTrackpadMode: s.setTrackpadMode,
    setCursorDragging: s.setCursorDragging,
    setTapRipple: s.setTapRipple,
    setRemoteInputType: s.setRemoteInputType,
    setPasteFallbackOpen: s.setPasteFallbackOpen,
    setPasteFallbackText: s.setPasteFallbackText,
    setDestination: s.setDestination,
    setTakeover: s.setTakeover,
    setConnState: s.setConnState,
    setFrame: s.setFrame,
    setRemoteRecovery: s.setRemoteRecovery,
    setBusy: s.setBusy,
    setError: s.setError,
    setStatusNote: s.setStatusNote,
    setStreamTicketState: s.setStreamTicketState,
  });

  useTakeoverViewport({
    open: s.open,
    takeover: s.takeover,
    fullscreen: s.fullscreen,
    fitViewport: s.fitViewport,
    streamMode: s.streamMode,
    trackpadMode: s.trackpadMode,
    touchKeyboardOpen: s.touchKeyboardOpen,
    activeProfileId,
    activeNodeId,
    viewerSessionId: s.viewerSessionId,
    adapter,
    overlayRef: s.overlayRef,
    stageRef: s.stageRef,
    closeBtnRef: s.closeBtnRef,
    triggerElementRef: s.triggerElementRef,
    kbdProxyRef: s.kbdProxyRef,
    composingRef: s.composingRef,
    touchKeyboardOpenRef: s.touchKeyboardOpenRef,
    keyboardViewport: s.keyboardViewport,
    takeoverActiveRef: s.takeoverActiveRef,
    takeoverSessionSeqRef: s.takeoverSessionSeqRef,
    viewportRevRef: s.viewportRevRef,
    streamModeRef: s.streamModeRef,
    switchingRef: s.switchingRef,
    lockIdRef: s.lockIdRef,
    frameGateRef: s.frameGateRef,
    inputQueueRef: s.inputQueueRef,
    inputInFlightCountRef: s.inputInFlightCountRef,
    lastFrameHashRef: s.lastFrameHashRef,
    frameKickRef: s.frameKickRef,
    inputRefreshTimerRef: s.inputRefreshTimerRef,
    resizeTimerRef: s.resizeTimerRef,
    lastViewportRef: s.lastViewportRef,
    resizeInFlightKeyRef: s.resizeInFlightKeyRef,
    lastAckFitViewportRef: s.lastAckFitViewportRef,
    onStudioCloseRef: s.onStudioCloseRef,
    dispatchStop,
    clearInputRefreshTimer,
    applyFrameIfFresh,
    setVisualHeight: s.setVisualHeight,
    setStageSize: s.setStageSize,
    setVaultScope: s.setVaultScope,
    setRemoteRecovery: s.setRemoteRecovery,
    setFullscreen: s.setFullscreen,
    setFitViewport: s.setFitViewport,
    setTouchKeyboardOpen: s.setTouchKeyboardOpen,
    setOpen: s.setOpen,
    setStageTransitioning: s.setStageTransitioning,
    setError: s.setError,
  });

  useTakeoverStream({
    open: s.open,
    takeover: s.takeover,
    activeProfileId,
    activeNodeId,
    adapter,
    painter: s.painter,
    controlGenerationRef: s.controlGenerationRef,
    onControlTransferred: () => {
      s.inputQueueRef.current.reset();
      s.streamModeRef.current = "watch";
      s.setStreamMode("watch");
      s.setRemoteRecovery(null);
      s.setTouchKeyboardOpen(false);
      s.setTrackpadMode(false);
      s.setCursorDragging(false);
      s.setStatusNote("Another device took control. You’re watching.");
    },
    streamTicketState: s.streamTicketState,
    setStreamTicketState: s.setStreamTicketState,
    viewerSessionId: s.viewerSessionId,
    viewerLinkRef: s.viewerLinkRef,
    takeoverSessionSeqRef: s.takeoverSessionSeqRef,
    viewportRevRef: s.viewportRevRef,
    streamModeRef: s.streamModeRef,
    switchingRef: s.switchingRef,
    switchingFrame: s.switchingFrame,
    inputInFlightCountRef: s.inputInFlightCountRef,
    frameGateRef: s.frameGateRef,
    lastFrameHashRef: s.lastFrameHashRef,
    lockIdRef: s.lockIdRef,
    streamWsRef: s.streamWsRef,
    streamWsActiveRef: s.streamWsActiveRef,
    frameKickRef: s.frameKickRef,
    applyFrameIfFresh,
    handleTerminalFailure,
    setBandwidthProfile: s.setBandwidthProfile,
    setFrame: s.setFrame,
    setConnState: s.setConnState,
    setStageTransitioning: s.setStageTransitioning,
    setStatusNote: s.setStatusNote,
  });

  const canImmediateStart = Boolean(
    studioOnly || initialMode === "watch" || handoffId || (origin && !invalidSite),
  );
  const vaultOrigin = isHttpsOrigin(s.frame?.origin) ? s.frame.origin : "";
  const vaultKey =
    s.open && s.takeover && s.streamMode === "control" && s.connState === "connected" && vaultOrigin
      ? JSON.stringify([activeProfileKey, s.viewerSessionId, s.lockIdRef.current, vaultOrigin])
      : "";
  const vaultOpen = !!vaultKey && s.vaultScope === vaultKey;
  useEffect(() => {
    s.setVaultScope(null);
  }, [vaultKey, s.setVaultScope]);
  const barrierKey = s.frame?.barrier ? `${s.frame.url}|${s.frame.barrier.barrierKind}` : null;
  const visibleBarrier =
    s.frame?.barrier && barrierKey !== s.dismissedBarrierKey ? s.frame.barrier : null;
  const hudPinned =
    vaultOpen ||
    !s.open ||
    !s.takeover ||
    s.busy ||
    s.switchingMode ||
    s.pagesExpanded ||
    s.moreMenuOpen ||
    s.pasteFallbackOpen ||
    !!s.error ||
    !!visibleBarrier;
  useEffect(() => {
    showHud();
    return () => {
      if (s.revealTimer.current !== null) window.clearTimeout(s.revealTimer.current);
    };
  }, [hudPinned, s.streamMode, activeProfileKey, showHud, s.revealTimer]);

  if (!p) return null;

  const isWatchMode = s.streamMode === "watch";
  const hudHidden = s.hudTucked && !hudPinned && !s.touchKeyboardOpen;
  const toggleHud = () => {
    if (s.revealTimer.current !== null) window.clearTimeout(s.revealTimer.current);
    s.revealTimer.current = null;
    s.setHudTucked((prev) => !prev);
  };
  const tuckHud = () => {
    if (hudPinned) return;
    if (s.revealTimer.current !== null) window.clearTimeout(s.revealTimer.current);
    else s.setHudTucked(true);
    s.revealTimer.current = window.setTimeout(showHud, 2700);
  };

  const handleClose = () =>
    closeTakeoverOverlay({
      adapter,
      state: s,
      clearTrackpadHoldTimer,
      clearChipHoldTimer,
      dispatchStop,
      onStudioClose,
    });

  const inputHandlers = createTakeoverInputHandlers({
    profile: p,
    adapter,
    takeover: s.takeover,
    busy: s.busy,
    isWatchMode,
    frame: s.frame,
    visualHeight: s.visualHeight,
    viewerSessionId: s.viewerSessionId,
    lockIdRef: s.lockIdRef,
    streamModeRef: s.streamModeRef,
    switchingRef: s.switchingRef,
    takeoverSessionSeqRef: s.takeoverSessionSeqRef,
    viewportRevRef: s.viewportRevRef,
    frameGateRef: s.frameGateRef,
    viewerLinkRef: s.viewerLinkRef,
    desktopMouseRef: s.desktopMouseRef,
    inputQueueRef: s.inputQueueRef,
    inputInFlightCountRef: s.inputInFlightCountRef,
    streamWsActiveRef: s.streamWsActiveRef,
    frameKickRef: s.frameKickRef,
    inputRefreshTimerRef: s.inputRefreshTimerRef,
    overlayRef: s.overlayRef,
    stageRef: s.stageRef,
    closeBtnRef: s.closeBtnRef,
    kbdProxyRef: s.kbdProxyRef,
    pasteFallbackRef: s.pasteFallbackRef,
    composingRef: s.composingRef,
    probingKeyboard: s.probingKeyboard,
    keyboardTarget: s.keyboardTarget,
    keyboardViewport: s.keyboardViewport,
    touchKeyboardOpenRef: s.touchKeyboardOpenRef,
    clearInputRefreshTimer,
    applyFrameIfFresh,
    handleTerminalFailure,
    tuckHud,
    setFrame: s.setFrame,
    setError: s.setError,
    setStatusNote: s.setStatusNote,
    setPasteFallbackOpen: s.setPasteFallbackOpen,
    setPasteFallbackText: s.setPasteFallbackText,
    setTouchKeyboardOpen: s.setTouchKeyboardOpen,
    setRemoteInputType: s.setRemoteInputType,
  });

  const pointerHandlers = createTakeoverPointerHandlers({
    adapterMode: adapter.mode,
    takeover: s.takeover,
    isWatchMode,
    trackpadMode: s.trackpadMode,
    pagesExpanded: s.pagesExpanded,
    moreMenuOpen: s.moreMenuOpen,
    hudHidden,
    frame: s.frame,
    deviceName: device?.name,
    switchingRef: s.switchingRef,
    trackpadRef: s.trackpadRef,
    desktopMouseRef: s.desktopMouseRef,
    cursorPosRef: s.cursorPosRef,
    cursorRef: s.cursorRef,
    stageRef: s.stageRef,
    touchDragRef: s.touchDragRef,
    directTapRef: s.directTapRef,
    suppressClickUntilRef: s.suppressClickUntilRef,
    suppressTouchMouseUntilRef: s.suppressTouchMouseUntilRef,
    tapRippleTimerRef: s.tapRippleTimerRef,
    kbdProxyRef: s.kbdProxyRef,
    probingKeyboard: s.probingKeyboard,
    keyboardTarget: s.keyboardTarget,
    touchKeyboardOpenRef: s.touchKeyboardOpenRef,
    clearTrackpadHoldTimer,
    sendInput: inputHandlers.sendInput,
    showHud,
    tuckHud,
    setPagesExpanded: s.setPagesExpanded,
    setMoreMenuOpen: s.setMoreMenuOpen,
    setCursorDragging: s.setCursorDragging,
    setTrackpadMode: s.setTrackpadMode,
    setStageSize: s.setStageSize,
    setStatusNote: s.setStatusNote,
    setTouchKeyboardOpen: s.setTouchKeyboardOpen,
    setRemoteInputType: s.setRemoteInputType,
    setTapRipple: s.setTapRipple,
  });

  const vm = deriveHudPresentation({
    profile: p,
    client,
    device,
    nodes,
    origin,
    pending,
    optional,
    frame: s.frame,
    connState: s.connState,
    streamMode: s.streamMode,
    statusNote: s.statusNote,
    bandwidthProfile: s.bandwidthProfile,
    fullscreen: s.fullscreen,
    hudHidden,
    touchKeyboardOpen: s.touchKeyboardOpen,
    pasteFallbackOpen: s.pasteFallbackOpen,
    vaultKey,
    vaultOpen,
    takeover: s.takeover,
    canTakeover,
    trackpadMode: s.trackpadMode,
    cursorPos: s.cursorPosRef.current,
    stageSize: s.stageSize,
    visualHeight: s.visualHeight,
    nowMs,
    onDismiss,
  });

  const beginTabChipHold = () => {
    clearChipHoldTimer();
    s.chipLongPressedRef.current = false;
    s.chipHoldTimerRef.current = window.setTimeout(() => {
      s.chipHoldTimerRef.current = null;
      s.chipLongPressedRef.current = true;
      s.setPagesExpanded(true);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
      }
    }, 350);
  };

  const handleTabChipClick = (pg: TakeoverOpenPageSummary) => {
    clearChipHoldTimer();
    if (s.chipLongPressedRef.current) {
      s.chipLongPressedRef.current = false;
      return;
    }
    if (isWatchMode) {
      s.setPagesExpanded((prev) => !prev);
      return;
    }
    s.setPagesExpanded(false);
    void inputHandlers.sendInput({ type: "switch_page", pageIndex: pg.index });
  };

  const takeoverOverlay = (
    <TakeoverOverlayHud
      open={s.open}
      overlayRef={s.overlayRef}
      closeBtnRef={s.closeBtnRef}
      stageRef={s.stageRef}
      cursorRef={s.cursorRef}
      kbdProxyRef={s.kbdProxyRef}
      pasteFallbackRef={s.pasteFallbackRef}
      overlayClass={vm.overlayClass}
      overlayStyle={vm.overlayStyle}
      fullscreen={s.fullscreen}
      isWatchMode={isWatchMode}
      hudHidden={hudHidden}
      hudPinned={hudPinned}
      takeover={s.takeover}
      studioOnly={studioOnly}
      busy={s.busy}
      switchingMode={s.switchingMode}
      stageTransitioning={s.stageTransitioning}
      magnified={s.magnified}
      fitViewport={s.fitViewport}
      trackpadMode={s.trackpadMode}
      cursorDragging={s.cursorDragging}
      touchKeyboardOpen={s.touchKeyboardOpen}
      pasteFallbackOpen={s.pasteFallbackOpen}
      pasteFallbackText={s.pasteFallbackText}
      pagesExpanded={s.pagesExpanded}
      moreMenuOpen={s.moreMenuOpen}
      hasMultiplePages={s.takeover && vm.openPages.length > 1}
      openPages={vm.openPages}
      visibleOtherPages={vm.visibleOtherPages}
      overflowPageCount={vm.overflowPageCount}
      profileId={p.id}
      profileName={p.name}
      nodeId={p.nodeId}
      profilePaused={Boolean(p.recovery?.paused)}
      deviceName={device?.name}
      adapter={adapter}
      painter={s.painter}
      frame={s.frame}
      origin={origin}
      displayHost={vm.displayHost}
      statusDotClass={vm.statusDotClass}
      currentBwLabel={vm.currentBwLabel}
      connState={s.connState}
      error={s.error}
      statusNote={s.statusNote}
      takeoverConflict={s.takeoverConflict}
      canTakeover={canTakeover}
      canImmediateStart={canImmediateStart}
      pending={pending}
      handoffId={handoffId}
      fixedOrigin={fixedOrigin}
      needsHost={needsHost}
      sites={sites}
      destination={s.destination}
      invalidSite={invalidSite}
      remoteInputType={s.remoteInputType}
      activeAgentAction={s.frame?.agentAction ?? null}
      visibleBarrier={visibleBarrier}
      barrierKey={barrierKey}
      tapRipple={s.tapRipple}
      virtualCursorPx={vm.virtualCursorPx}
      vaultKey={vaultKey}
      vaultOrigin={vaultOrigin}
      vaultOpen={vaultOpen}
      viewerSessionId={s.viewerSessionId}
      lockId={s.lockIdRef.current}
      keyboardTarget={s.keyboardTarget.current}
      onClose={handleClose}
      onShowHud={showHud} onTuckHud={tuckHud} onToggleHud={toggleHud}
      onNavigateBack={() => { void inputHandlers.sendInput({ type: "key", key: "ArrowLeft", code: "ArrowLeft", modifiers: 1 }); s.setStatusNote("Navigated back"); }}
      onReloadPage={() => { void inputHandlers.sendInput({ type: "key", key: "F5", code: "F5" }); s.setStatusNote("Reloaded"); }}
      onRespondDialog={({ dialogId, accept, promptText }) => {
        void inputHandlers.sendInput({ type: "resolve_dialog", dialogId, action: accept ? "accept" : "dismiss", ...(promptText !== undefined ? { promptText } : {}) });
        s.setStatusNote(accept ? "Done" : "Dismissed");
      }}
      onRespondPermission={({ promptId, decision }) => {
        const perm = s.frame?.permissionPrompt;
        if (perm?.promptId === promptId) {
          void inputHandlers.sendInput({ type: "resolve_permission", promptId, origin: perm.origin, permission: perm.permission, decision: decision === "remember_site" ? "remember" : decision });
        }
        s.setStatusNote(decision === "deny" ? "Denied" : decision === "remember_site" ? "Saved for site" : "Allowed once");
      }}
      onTogglePagesExpanded={() => {
        s.setMoreMenuOpen(false);
        s.setPagesExpanded((prev) => !prev);
      }}
      onClosePagesExpanded={() => s.setPagesExpanded(false)}
      onToggleMoreMenu={() => {
        s.setPagesExpanded(false);
        s.setMoreMenuOpen((prev) => !prev);
      }}
      onCloseMoreMenu={() => s.setMoreMenuOpen(false)}
      onBeginTabChipHold={beginTabChipHold}
      onEndTabChipHold={clearChipHoldTimer}
      onTabChipClick={handleTabChipClick}
      onSwitchPage={(pageIndex) => void inputHandlers.sendInput({ type: "switch_page", pageIndex })}
      onCycleBandwidth={() => void cycleBandwidthProfile()}
      onToggleMagnified={() => {
        showHud();
        s.setMagnified((value) => !value);
      }}
      onToggleFitViewport={() => s.setFitViewport((prev) => !prev)}
      onToggleFullscreen={() => s.setFullscreen((prev) => !prev)}
      onDestinationChange={s.setDestination}
      onStart={(opts) => void runAction("start", undefined, opts)}
      onResume={(opts) => void runAction("resume", undefined, opts)}
      onSwitchMode={(mode) => void switchStreamMode(mode)}
      onViewportClick={pointerHandlers.handleViewportClick}
      onViewportMouseDown={pointerHandlers.handleViewportMouseDown}
      onViewportMouseMove={pointerHandlers.handleViewportMouseMove}
      onViewportMouseUp={pointerHandlers.handleViewportMouseUp}
      onViewportContextMenu={pointerHandlers.handleViewportContextMenu}
      onViewportTouchStart={pointerHandlers.handleViewportTouchStart}
      onViewportTouchMove={pointerHandlers.handleViewportTouchMove}
      onViewportTouchEnd={pointerHandlers.handleViewportTouchEnd}
      onViewportTouchCancel={pointerHandlers.handleViewportTouchCancel}
      onViewportWheel={inputHandlers.handleViewportWheel}
      onViewportKeyDown={inputHandlers.handleViewportKeyDown}
      onDismissBarrier={(key) => s.setDismissedBarrierKey(key)}
      onKbdFocus={inputHandlers.handleKbdFocus}
      onKbdBlur={inputHandlers.handleKbdBlur}
      onKbdCompositionStart={inputHandlers.handleKbdCompositionStart}
      onKbdCompositionEnd={inputHandlers.handleKbdCompositionEnd}
      onKbdInput={inputHandlers.handleKbdInput}
      onKbdPaste={inputHandlers.handleKbdPaste}
      onKbdKeyDown={inputHandlers.handleKbdProxyKeyDown}
      onDismissToast={() => {
        s.setError("");
        s.setStatusNote("");
      }}
      onPasteFallbackTextChange={s.setPasteFallbackText}
      onSubmitPasteFallback={(raw) => void inputHandlers.submitRemotePaste(raw)}
      onClosePasteFallback={() => {
        s.setPasteFallbackOpen(false);
        s.setPasteFallbackText("");
      }}
      onQuickCopy={() => void inputHandlers.handleQuickCopy()}
      onQuickPaste={() => void inputHandlers.handleQuickPaste()}
      onToggleKeyboard={inputHandlers.toggleTouchKeyboard}
      onSetTrackpadEnabled={pointerHandlers.setTrackpadEnabled}
      onShowVault={() => {
        if (!vaultKey) return;
        s.setPagesExpanded(false);
        s.setMoreMenuOpen(false);
        s.setVaultScope(vaultKey);
        s.kbdProxyRef.current?.blur();
      }}
      onCloseVault={() => s.setVaultScope(null)}
      onVaultFill={(accountId, fillMode, scope) => {
        s.setVaultScope(null); s.kbdProxyRef.current?.blur();
        void runAction("autofill", vaultOrigin, { accountId, fillMode, ...(scope ? { scope } : {}) });
      }}
      onVaultDone={() => s.kbdProxyRef.current?.blur()}
    />
  );

  if (studioOnly) return takeoverOverlay;
  return (
    <RecoveryNotificationCard
      titleLabel={vm.titleLabel} clientName={client?.name} contextLabel={vm.contextLabel}
      origin={origin} profileName={p.name} adapterMode={adapter.mode}
      recoveryTimestamp={vm.recoveryTimestamp} nowMs={nowMs}
      isLiveTakeover={vm.isLiveTakeover} isExpired={vm.isExpired} isOffline={vm.isOffline}
      showDismiss={vm.showDismiss} showQuickResume={vm.showQuickResume}
      busy={s.busy} pending={pending} open={s.open} error={s.error} onDismiss={onDismiss}
      onQuickResume={() => void runAction("resume", origin, { force: true })}
      onTakeOver={() => { s.setFullscreen(true); s.setOpen(true); if (!s.takeover && canTakeover && canImmediateStart) void runAction("start", origin); }}
    >
      {takeoverOverlay}
    </RecoveryNotificationCard>
  );
}
