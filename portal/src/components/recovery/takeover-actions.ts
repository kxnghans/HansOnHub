import { pendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  PortalAdapter,
  TakeoverBandwidthProfile,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverMode,
} from "../../types";
import { computeDesiredViewport, viewportKey } from "./geometry";
import {
  BANDWIDTH_CYCLE,
  classifyTakeoverFailure,
  extractFrame,
  extractResponseLockId,
  extractResponseMode,
  type createFrameRevisionGate,
  type createSerialInputQueue,
  type TakeoverConnectionState,
} from "./protocol";
import { readStreamTicket, type StreamTicket } from "./viewer-link";
import type { DesktopMouseState, TakeoverState, TrackpadState } from "./useTakeoverState";

export function readRemoteRecovery(res: TakeoverCallResult) {
  return res && "pending" in res && res.pending !== undefined
    ? { pending: res.pending, origin: res.origin }
    : null;
}

export interface TakeoverActionContext {
  adapter: PortalAdapter;
  profile: { id: string; nodeId?: string } | undefined;
  origin: string | undefined;
  pending: string | null | undefined;
  handoffId: string | undefined;
  studioOnly: boolean;
  takeover: boolean;
  busy: boolean;
  fitViewport: boolean;
  bandwidthProfile: TakeoverBandwidthProfile;
  touchKeyboardOpen: boolean;
  viewerSessionId: string;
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
  inputQueueRef: MutableRefObject<ReturnType<typeof createSerialInputQueue>>;
  lastFrameHashRef: MutableRefObject<string | undefined>;
  frameKickRef: MutableRefObject<(() => void) | null>;
  inputRefreshTimerRef: MutableRefObject<number | null>;
  lastViewportRef: MutableRefObject<string>;
  resizeInFlightKeyRef: MutableRefObject<string>;
  lastAckFitViewportRef: MutableRefObject<boolean>;
  profileRef: MutableRefObject<{ id: string; nodeId?: string } | null>;
  stageRef: MutableRefObject<HTMLDivElement | null>;
  kbdProxyRef: MutableRefObject<HTMLInputElement | null>;
  manualBandwidthRef: MutableRefObject<TakeoverBandwidthProfile | null>;
  trackpadRef: MutableRefObject<TrackpadState>;
  desktopMouseRef?: MutableRefObject<DesktopMouseState>;
  cursorPosRef: MutableRefObject<{ x: number; y: number } | null>;
  touchDragRef: MutableRefObject<unknown>;
  clearTrackpadHoldTimer: () => void;
  clearInputRefreshTimer: () => void;
  resetSwitch: () => void;
  dispatchStop: (leaving?: boolean) => void;
  applyFrameIfFresh: (
    snap: TakeoverFrameSnapshot | null,
    reqSeq: number,
    sessionSeq: number,
    viewportRev: number,
    modeImage?: Blob | "response",
  ) => boolean;
  showHud: () => void;
  setOpen: Dispatch<SetStateAction<boolean>>;
  setFullscreen: Dispatch<SetStateAction<boolean>>;
  setMagnified: Dispatch<SetStateAction<boolean>>;
  setTakeoverConflict: Dispatch<SetStateAction<boolean>>;
  setStreamMode: Dispatch<SetStateAction<TakeoverMode>>;
  setSwitchingMode: Dispatch<SetStateAction<boolean>>;
  setStageTransitioning: Dispatch<SetStateAction<boolean>>;
  setBandwidthProfile: Dispatch<SetStateAction<TakeoverBandwidthProfile>>;
  setTouchKeyboardOpen: Dispatch<SetStateAction<boolean>>;
  setTrackpadMode: Dispatch<SetStateAction<boolean>>;
  setCursorDragging: Dispatch<SetStateAction<boolean>>;
  setTakeover: Dispatch<SetStateAction<boolean>>;
  setConnState: Dispatch<SetStateAction<TakeoverConnectionState>>;
  setFrame: Dispatch<SetStateAction<TakeoverFrameSnapshot | null>>;
  setRemoteRecovery: Dispatch<SetStateAction<{ pending: string | null; origin?: string } | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  setStatusNote: Dispatch<SetStateAction<string>>;
  setStreamTicketState: Dispatch<SetStateAction<StreamTicket | null>>;
}

export async function runTakeoverAction(
  ctx: TakeoverActionContext,
  kind: "start" | "autofill" | "resume",
  explicitOrigin?: string,
  actionOpts?: {
    force?: boolean;
    mode?: TakeoverMode;
    accountId?: string;
    fillMode?: "login" | "totp" | "secret";
    scope?: "origin" | "search";
  },
): Promise<void> {
  const { profile: p, adapter, busy } = ctx;
  if (!p || !adapter.takeover || busy) return;
  const effectiveOrigin = explicitOrigin ?? ctx.origin;
  const requestedMode = actionOpts?.mode ?? ctx.streamModeRef.current;
  const sessionSeq =
    kind === "start" ? ++ctx.takeoverSessionSeqRef.current : ctx.takeoverSessionSeqRef.current;
  if (kind === "start") {
    ctx.resetSwitch();
    ctx.frameGateRef.current.reset();
    ctx.inputQueueRef.current.reset();
    ctx.lastFrameHashRef.current = undefined;
    ctx.lastViewportRef.current = "";
    ctx.resizeInFlightKeyRef.current = "";
  }
  const reqSeq = ctx.frameGateRef.current.next();
  ctx.setBusy(true);
  ctx.setError("");
  ctx.setStatusNote("");
  ctx.setTakeoverConflict(false);
  if (kind === "start") {
    ctx.setFrame(null);
    ctx.setConnState("connecting");
  }
  try {
    await ctx.cleanupRef.current;
    if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    const initialViewport =
      kind === "start" && requestedMode === "control" && ctx.fitViewport
        ? computeDesiredViewport(ctx.stageRef.current)
        : undefined;
    const request = adapter.takeover(p.id, kind, {
      nodeId: p.nodeId,
      origin:
        kind === "start" &&
        (ctx.handoffId || requestedMode === "watch" || (ctx.studioOnly && actionOpts?.force))
          ? undefined
          : effectiveOrigin,
      ...(kind === "autofill"
        ? {
            accountId: actionOpts?.accountId,
            fillMode: actionOpts?.fillMode,
            ...(actionOpts?.scope ? { scope: actionOpts.scope } : {}),
          }
        : {}),
      ...(kind === "start" && ctx.handoffId ? { handoffId: ctx.handoffId } : {}),
      ...(kind === "start"
        ? {
            mode: requestedMode,
            ...(actionOpts?.force ? { force: true } : {}),
            ...(ctx.manualBandwidthRef.current
              ? { bandwidthProfile: ctx.manualBandwidthRef.current }
              : {}),
          }
        : {}),
      ...(initialViewport ? { viewport: initialViewport } : {}),
      ...(kind !== "start" && ctx.lockIdRef.current ? { lockId: ctx.lockIdRef.current } : {}),
      sessionId: ctx.viewerSessionId,
      pending: ctx.pending,
      ...(kind === "resume" && actionOpts?.force && !ctx.pending ? { force: true } : {}),
      confirm: true,
      remote: true,
    });
    if (kind === "start") {
      ctx.profileRef.current = { id: p.id, nodeId: p.nodeId };
      ctx.cleanupRef.current = request.then(() => {}, () => {});
    }
    const res = await request;
    if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    const snap = extractFrame(res);
    const resMode = extractResponseMode(res) ?? requestedMode;
    const resLockId = extractResponseLockId(res);
    if (resLockId) ctx.lockIdRef.current = resLockId;
    if (kind === "start") {
      ctx.viewportRevRef.current += 1;
      const ackViewportRev = ctx.viewportRevRef.current;
      ctx.controlGenerationRef.current =
        res && "frame" in res ? (res.frame?.controlGeneration ?? 0) : 0;
      ctx.streamModeRef.current = resMode;
      ctx.setStreamMode(resMode);
      if (snap) ctx.applyFrameIfFresh(snap, reqSeq, sessionSeq, ackViewportRev);
      if (initialViewport) {
        ctx.lastViewportRef.current = viewportKey(initialViewport);
        ctx.lastAckFitViewportRef.current = true;
      } else {
        ctx.lastViewportRef.current = "";
        ctx.lastAckFitViewportRef.current = false;
      }
      ctx.setRemoteRecovery(readRemoteRecovery(res));
      ctx.setStreamTicketState(readStreamTicket(res, sessionSeq));
      ctx.takeoverActiveRef.current = true;
      ctx.setTakeover(true);
      ctx.setConnState(snap ? "connected" : "connecting");
    } else if (kind === "autofill") {
      const viewportRev = ctx.viewportRevRef.current;
      if (snap) ctx.applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev);
      ctx.setStatusNote("Vault autofill sent");
      ctx.clearInputRefreshTimer();
      ctx.inputRefreshTimerRef.current = window.setTimeout(() => {
        if (
          ctx.takeoverSessionSeqRef.current === sessionSeq &&
          ctx.viewportRevRef.current === viewportRev
        ) {
          ctx.frameKickRef.current?.();
        }
      }, 400);
    } else if (kind === "resume") {
      ctx.profileRef.current = null;
      ctx.setRemoteRecovery(null);
      ctx.setFullscreen(false);
      ctx.setTouchKeyboardOpen(false);
      ctx.dispatchStop();
      ctx.setOpen(false);
      ctx.onStudioCloseRef.current?.();
    }
    ctx.refreshRef.current();
  } catch (e) {
    if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    if (kind === "start") ctx.profileRef.current = null;
    const errCode =
      e && typeof e === "object" && "code" in e && typeof e.code === "string" ? e.code : undefined;
    const errStatus =
      e && typeof e === "object" && "status" in e && typeof e.status === "number"
        ? e.status
        : undefined;
    const errMsg = e instanceof Error && e.message ? e.message : "";
    if (
      kind === "start" &&
      (errCode === "TAKEOVER_ACTIVE" ||
        errStatus === 409 ||
        /owns this stream|active takeover|another session holds/i.test(errMsg))
    ) {
      ctx.setTakeoverConflict(true);
    }
    const failure = classifyTakeoverFailure(e);
    if (kind === "start") {
      ctx.setConnState(
        failure === "transient" ? "idle" : failure === "reconnecting" ? "disconnected" : failure,
      );
    }
    ctx.setError(errMsg || "Couldn't connect. Check that the device is online.");
  } finally {
    if (ctx.takeoverSessionSeqRef.current === sessionSeq) ctx.setBusy(false);
  }
}

export async function switchTakeoverStreamMode(
  ctx: TakeoverActionContext,
  nextMode: TakeoverMode,
): Promise<void> {
  const { profile: p, adapter } = ctx;
  if (
    !p ||
    !adapter.takeover ||
    !ctx.takeover ||
    ctx.busy ||
    ctx.switchingRef.current ||
    nextMode === ctx.streamModeRef.current
  ) {
    return;
  }
  if (nextMode === "watch" && ctx.pending) {
    ctx.setStatusNote("Finish verifying the interrupted action before handing back.");
    return;
  }
  const sessionSeq = ctx.takeoverSessionSeqRef.current;
  ctx.switchingRef.current = true;
  ctx.switchingFrame.current = null;
  ctx.viewportRevRef.current += 1;
  ctx.setSwitchingMode(true);
  ctx.setMagnified(false);
  ctx.showHud();
  ctx.touchDragRef.current = null;
  // Clean up any held desktop mouse button or queued wheel rAF before releasing Control.
  const dm = ctx.desktopMouseRef?.current;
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
    if (nextMode === "watch" && dm.pressedButton && dm.lastPos) {
      const btn = dm.pressedButton;
      const pos = dm.lastPos;
      const clickCount = dm.pressedClickCount;
      dm.pressedButton = null;
      dm.pressedClickCount = 1;
      await adapter
        .takeover(p.id, "input", {
          nodeId: p.nodeId,
          ...(ctx.lockIdRef.current ? { lockId: ctx.lockIdRef.current } : {}),
          sessionId: ctx.viewerSessionId,
          event: { type: "mouse_up", x: pos.x, y: pos.y, button: btn, clickCount },
        })
        .catch(() => {});
      if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    } else {
      dm.pressedButton = null;
      dm.pressedClickCount = 1;
    }
  }
  // Finish in-flight input before releasing the lock. New gestures are blocked.
  await ctx.inputQueueRef.current.enqueue(async () => true);
  if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
  ctx.setError("");
  ctx.setStatusNote("");
  if (nextMode === "watch") {
    ctx.clearTrackpadHoldTimer();
    const shouldReleaseDrag = ctx.trackpadRef.current.dragActive && ctx.cursorPosRef.current;
    const dragPos = ctx.cursorPosRef.current;
    ctx.trackpadRef.current.mode = "idle";
    ctx.trackpadRef.current.dragActive = false;
    ctx.setCursorDragging(false);
    ctx.setTrackpadMode(false);
    if (shouldReleaseDrag && dragPos) {
      await adapter
        .takeover(p.id, "input", {
          nodeId: p.nodeId,
          ...(ctx.lockIdRef.current ? { lockId: ctx.lockIdRef.current } : {}),
          sessionId: ctx.viewerSessionId,
          event: { type: "mouse_up", x: dragPos.x, y: dragPos.y, button: "left" },
        })
        .catch(() => {});
      if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    }
  }
  if (nextMode === "watch" && ctx.touchKeyboardOpen) {
    ctx.setTouchKeyboardOpen(false);
    ctx.kbdProxyRef.current?.blur();
  }
  try {
    const action = nextMode === "control" ? "take_control" : "release_control";
    const precomputedViewport =
      nextMode === "control" && ctx.fitViewport
        ? computeDesiredViewport(ctx.stageRef.current)
        : undefined;
    const res = await adapter.takeover(p.id, action, {
      nodeId: p.nodeId,
      mode: nextMode,
      ...(nextMode === "control" ? { force: true } : {}),
      ...(precomputedViewport ? { viewport: precomputedViewport } : {}),
      ...(ctx.lockIdRef.current ? { lockId: ctx.lockIdRef.current } : {}),
      sessionId: ctx.viewerSessionId,
    });
    if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    const confirmedMode = extractResponseMode(res) ?? nextMode;
    const recovery = readRemoteRecovery(res);
    if (recovery) ctx.setRemoteRecovery(recovery);
    const resLockId = extractResponseLockId(res);
    if (resLockId) ctx.lockIdRef.current = resLockId;
    if (confirmedMode === "watch") {
      ctx.lastViewportRef.current = "";
      ctx.resizeInFlightKeyRef.current = "";
      ctx.lastAckFitViewportRef.current = false;
    } else if (confirmedMode === "control" && precomputedViewport) {
      ctx.lastViewportRef.current = viewportKey(precomputedViewport);
      ctx.resizeInFlightKeyRef.current = "";
      ctx.lastAckFitViewportRef.current = true;
    }
    if (res && "controlGeneration" in res && typeof res.controlGeneration === "number") {
      ctx.controlGenerationRef.current = res.controlGeneration;
    }
    ctx.streamModeRef.current = confirmedMode;
    ctx.switchingRef.current = false;
    const viewportRev = ++ctx.viewportRevRef.current;
    const reqSeq = ctx.frameGateRef.current.next();
    ctx.setStreamMode(confirmedMode);
    const snap = extractFrame(res);
    const buffered = ctx.switchingFrame.current as {
      snap: TakeoverFrameSnapshot;
      image: Blob;
    } | null;
    if (
      buffered &&
      buffered.snap.mode === confirmedMode &&
      (!snap?.base64 || (buffered.snap.frameRevision ?? 0) > (snap.frameRevision ?? 0))
    ) {
      ctx.applyFrameIfFresh(buffered.snap, reqSeq, sessionSeq, viewportRev, buffered.image);
    } else if (snap) {
      ctx.applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev, "response");
    } else {
      ctx.frameKickRef.current?.();
    }
    ctx.setStatusNote(
      confirmedMode === "control" && recovery?.pending
        ? "Check the interrupted action before tapping Resume."
        : "",
    );
    ctx.refreshRef.current();
  } catch (err) {
    if (ctx.takeoverSessionSeqRef.current !== sessionSeq) return;
    ctx.setStageTransitioning(false);
    ctx.setStatusNote("");
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      err.code === "PENDING_RECOVERY_REQUIRES_CONFIRM"
    ) {
      const details = pendingRecoveryDetails(err.code, "details" in err ? err.details : undefined);
      ctx.setRemoteRecovery(
        details ? { pending: details.pending, origin: details.origin ?? undefined } : null,
      );
    }
    ctx.setError(err instanceof Error && err.message ? err.message : "Could not switch stream mode.");
    ctx.refreshRef.current();
  } finally {
    if (ctx.takeoverSessionSeqRef.current === sessionSeq) ctx.resetSwitch();
  }
}

export async function cycleTakeoverBandwidth(ctx: TakeoverActionContext): Promise<void> {
  const { profile: p, adapter } = ctx;
  if (!p || !adapter.takeover || !ctx.takeover || ctx.busy) return;
  const idx = BANDWIDTH_CYCLE.findIndex((item) => item.id === ctx.bandwidthProfile);
  const nextEntry = BANDWIDTH_CYCLE[(idx + 1) % BANDWIDTH_CYCLE.length]!;
  const prevBw = ctx.bandwidthProfile;
  const prevManual = ctx.manualBandwidthRef.current;
  ctx.manualBandwidthRef.current = nextEntry.id;
  ctx.setBandwidthProfile(nextEntry.id);
  ctx.setStatusNote(`Stream quality: ${nextEntry.label}`);
  try {
    await adapter.takeover(p.id, "set_bandwidth", {
      nodeId: p.nodeId,
      bandwidthProfile: nextEntry.id,
      ...(ctx.lockIdRef.current ? { lockId: ctx.lockIdRef.current } : {}),
      sessionId: ctx.viewerSessionId,
    });
    ctx.frameKickRef.current?.();
  } catch {
    ctx.manualBandwidthRef.current = prevManual;
    ctx.setBandwidthProfile(prevBw);
    ctx.setStatusNote("");
  }
}

export interface CloseTakeoverOverlayOptions {
  adapter: PortalAdapter;
  state: TakeoverState;
  clearTrackpadHoldTimer: () => void;
  clearChipHoldTimer: () => void;
  dispatchStop: () => void;
  onStudioClose?: () => void;
}

export function closeTakeoverOverlay({
  adapter,
  state: s,
  clearTrackpadHoldTimer,
  clearChipHoldTimer,
  dispatchStop,
  onStudioClose,
}: CloseTakeoverOverlayOptions): void {
  clearTrackpadHoldTimer();
  clearChipHoldTimer();
  const hadActiveDrag = s.trackpadRef.current.dragActive;
  const dragPos = s.cursorPosRef.current;
  const dm = s.desktopMouseRef.current;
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
  const desktopDragBtn = dm.pressedButton;
  const desktopDragPos = dm.lastPos;
  const desktopDragCount = dm.pressedClickCount;
  dm.pressedButton = null;
  dm.pressedClickCount = 1;
  s.trackpadRef.current.mode = "idle";
  s.trackpadRef.current.dragActive = false;
  s.setCursorDragging(false);
  s.setTrackpadMode(false);
  s.setPagesExpanded(false);
  s.setMoreMenuOpen(false);
  s.cursorPosRef.current = null;
  if ((hadActiveDrag && dragPos) || (desktopDragBtn && desktopDragPos)) {
    if (s.profileRef.current && adapter.takeover) {
      const target = s.profileRef.current;
      const activeLockId = s.lockIdRef.current;
      const releasePos = hadActiveDrag && dragPos ? dragPos : desktopDragPos!;
      const releaseBtn = hadActiveDrag && dragPos ? "left" : desktopDragBtn!;
      const releaseCount = hadActiveDrag && dragPos ? 1 : desktopDragCount;
      s.cleanupRef.current = s.cleanupRef.current
        .then(() =>
          adapter.takeover?.(target.id, "input", {
            nodeId: target.nodeId,
            ...(activeLockId ? { lockId: activeLockId } : {}),
            sessionId: s.viewerSessionId,
            event: {
              type: "mouse_up",
              x: releasePos.x,
              y: releasePos.y,
              button: releaseBtn,
              clickCount: releaseCount,
            },
          }),
        )
        .then(() => {}, () => {});
    }
  }
  dispatchStop();
  s.setRemoteRecovery(null);
  s.setFullscreen(false);
  s.setTouchKeyboardOpen(false);
  s.setPasteFallbackOpen(false);
  s.setPasteFallbackText("");
  s.setOpen(false);
  onStudioClose?.();
}
