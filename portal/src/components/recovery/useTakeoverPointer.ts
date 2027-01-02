import type { Dispatch, MouseEvent, MutableRefObject, SetStateAction, TouchEvent } from "react";
import type { PortalAdapter, TakeoverFrameSnapshot, TakeoverInputEvent } from "../../types";
import {
  isNarrowViewport,
  mapPointerToRemoteCoords,
  mapRemoteToStagePx,
  previewRect,
} from "./geometry";
import type { TouchDragState, TrackpadState } from "./useTakeoverState";

export type { TouchDragState };

export interface CreateTakeoverPointerOptions {
  adapterMode: PortalAdapter["mode"];
  takeover: boolean;
  isWatchMode: boolean;
  trackpadMode: boolean;
  pagesExpanded: boolean;
  moreMenuOpen?: boolean;
  hudHidden: boolean;
  frame: TakeoverFrameSnapshot | null;
  deviceName: string | undefined;
  switchingRef: MutableRefObject<boolean>;
  trackpadRef: MutableRefObject<TrackpadState>;
  cursorPosRef: MutableRefObject<{ x: number; y: number } | null>;
  cursorRef: MutableRefObject<HTMLDivElement | null>;
  stageRef: MutableRefObject<HTMLDivElement | null>;
  touchDragRef: MutableRefObject<TouchDragState | null>;
  directTapRef: MutableRefObject<{ lastTs: number; lastPos: { x: number; y: number } | null }>;
  suppressClickUntilRef: MutableRefObject<number>;
  tapRippleTimerRef: MutableRefObject<number | null>;
  kbdProxyRef: MutableRefObject<HTMLInputElement | null>;
  probingKeyboard: MutableRefObject<boolean>;
  keyboardTarget: MutableRefObject<Promise<boolean> | null>;
  touchKeyboardOpenRef: MutableRefObject<boolean>;
  clearTrackpadHoldTimer: () => void;
  sendInput: (event: TakeoverInputEvent) => Promise<TakeoverFrameSnapshot | null>;
  showHud: () => void;
  tuckHud: () => void;
  setPagesExpanded: Dispatch<SetStateAction<boolean>>;
  setMoreMenuOpen?: Dispatch<SetStateAction<boolean>>;
  setCursorDragging: Dispatch<SetStateAction<boolean>>;
  setTrackpadMode: Dispatch<SetStateAction<boolean>>;
  setStageSize: Dispatch<SetStateAction<{ width: number; height: number } | null>>;
  setStatusNote: Dispatch<SetStateAction<string>>;
  setTouchKeyboardOpen: Dispatch<SetStateAction<boolean>>;
  setRemoteInputType: Dispatch<SetStateAction<string | undefined>>;
  setTapRipple: Dispatch<SetStateAction<{ id: number; left: number; top: number } | null>>;
}

export function createTakeoverPointerHandlers(opts: CreateTakeoverPointerOptions) {
  const {
    adapterMode,
    takeover,
    isWatchMode,
    trackpadMode,
    pagesExpanded,
    moreMenuOpen,
    hudHidden,
    frame,
    deviceName,
    switchingRef,
    trackpadRef,
    cursorPosRef,
    cursorRef,
    stageRef,
    touchDragRef,
    directTapRef,
    suppressClickUntilRef,
    tapRippleTimerRef,
    kbdProxyRef,
    probingKeyboard,
    keyboardTarget,
    touchKeyboardOpenRef,
    clearTrackpadHoldTimer,
    sendInput,
    showHud,
    tuckHud,
    setPagesExpanded,
    setMoreMenuOpen,
    setCursorDragging,
    setTrackpadMode,
    setStageSize,
    setStatusNote,
    setTouchKeyboardOpen,
    setRemoteInputType,
    setTapRipple,
  } = opts;

  const releaseTrackpadDrag = () => {
    clearTrackpadHoldTimer();
    const tp = trackpadRef.current;
    if (tp.dragActive && cursorPosRef.current) {
      tp.dragActive = false;
      setCursorDragging(false);
      void sendInput({
        type: "mouse_up",
        x: cursorPosRef.current.x,
        y: cursorPosRef.current.y,
        button: "left",
      });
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
      (frame?.activeInput != null &&
        !frame.activeInput.editable &&
        frame.activeInput.hasLoginForm === false);
    const proxy = touch && !suppressProbe ? kbdProxyRef.current : null;
    if (proxy) {
      probingKeyboard.current = true;
      proxy.focus({ preventScroll: true });
      probingKeyboard.current = false;
    }
    const click = sendInput({ type: "click", x, y, button: "left", clickCount });
    if (frame?.barrier && frame.barrier.remoteCompletable === false) {
      setStatusNote(
        `Prompt may open on ${deviceName || "host"} · Approve there or pick another option`,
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
    if (pagesExpanded || moreMenuOpen) {
      setPagesExpanded(false);
      setMoreMenuOpen?.(false);
      e.preventDefault();
      return;
    }
    if (switchingRef.current || !takeover) return;
    if (isWatchMode) {
      if (hudHidden) showHud();
      else tuckHud();
      return;
    }
    if (trackpadMode || Date.now() < suppressClickUntilRef.current) return;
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
    if (!coarseTouch) e.currentTarget.focus({ preventScroll: true });
    tapRemote(x, y, e.detail > 1 ? 2 : 1, coarseTouch);
  };

  const handleViewportTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target instanceof HTMLCanvasElement)) return;
    if (pagesExpanded || moreMenuOpen) {
      setPagesExpanded(false);
      setMoreMenuOpen?.(false);
      e.preventDefault();
      return;
    }
    if (!takeover || switchingRef.current || isWatchMode) return;
    if (trackpadMode) {
      const tp = trackpadRef.current;
      const fw = frame?.width ?? 1280;
      const fh = frame?.height ?? 800;
      if (!cursorPosRef.current) {
        cursorPosRef.current = { x: Math.round(fw / 2), y: Math.round(fh / 2) };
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
        if (Math.hypot(midX - tp.startX, midY - tp.startY) > 12) tp.moved = true;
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
              void sendInput({
                type: "scroll",
                x: cursorPosRef.current.x,
                y: cursorPosRef.current.y,
                deltaX,
                deltaY,
              });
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
      const scrollCadenceMs = adapterMode === "cloud" ? 85 : 42;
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
      setTapRipple({
        id: Date.now(),
        left: Math.round(drag.startX - stageRect.left),
        top: Math.round(drag.startY - stageRect.top),
      });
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

  return {
    setTrackpadEnabled,
    handleViewportClick,
    handleViewportTouchStart,
    handleViewportTouchMove,
    handleViewportTouchEnd,
    handleViewportTouchCancel,
  };
}
