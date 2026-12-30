import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type {
  PortalAdapter,
  TakeoverFrameSnapshot,
  TakeoverMode,
  TakeoverViewportSpec,
} from "../../types";
import { computeDesiredViewport } from "./geometry";
import {
  extractFrame,
  getFocusableElements,
  type createFrameRevisionGate,
  type createSerialInputQueue,
} from "./protocol";

export interface UseTakeoverViewportOptions {
  open: boolean;
  takeover: boolean;
  fullscreen: boolean;
  fitViewport: boolean;
  streamMode: TakeoverMode;
  trackpadMode: boolean;
  touchKeyboardOpen: boolean;
  activeProfileId: string;
  activeNodeId: string | undefined;
  viewerSessionId: string;
  adapter: PortalAdapter;
  overlayRef: MutableRefObject<HTMLDivElement | null>;
  stageRef: MutableRefObject<HTMLDivElement | null>;
  closeBtnRef: MutableRefObject<HTMLButtonElement | null>;
  triggerElementRef: MutableRefObject<HTMLElement | null>;
  kbdProxyRef: MutableRefObject<HTMLInputElement | null>;
  composingRef: MutableRefObject<boolean>;
  touchKeyboardOpenRef: MutableRefObject<boolean>;
  keyboardViewport: MutableRefObject<{ height: number; reduced: boolean } | null>;
  takeoverActiveRef: MutableRefObject<boolean>;
  takeoverSessionSeqRef: MutableRefObject<number>;
  viewportRevRef: MutableRefObject<number>;
  streamModeRef: MutableRefObject<TakeoverMode>;
  switchingRef: MutableRefObject<boolean>;
  lockIdRef: MutableRefObject<string | undefined>;
  frameGateRef: MutableRefObject<ReturnType<typeof createFrameRevisionGate>>;
  inputQueueRef: MutableRefObject<ReturnType<typeof createSerialInputQueue>>;
  inputInFlightCountRef: MutableRefObject<number>;
  lastFrameHashRef: MutableRefObject<string | undefined>;
  frameKickRef: MutableRefObject<(() => void) | null>;
  inputRefreshTimerRef: MutableRefObject<number | null>;
  resizeTimerRef: MutableRefObject<number | null>;
  lastViewportRef: MutableRefObject<string>;
  resizeInFlightKeyRef: MutableRefObject<string>;
  lastAckFitViewportRef: MutableRefObject<boolean>;
  precomputedViewportRef: MutableRefObject<TakeoverViewportSpec | null>;
  onStudioCloseRef: MutableRefObject<(() => void) | undefined>;
  dispatchStop: (leaving?: boolean) => void;
  clearInputRefreshTimer: () => void;
  applyFrameIfFresh: (
    snap: TakeoverFrameSnapshot | null,
    reqSeq: number,
    sessionSeq: number,
    viewportRev: number,
    modeImage?: Blob | "response",
  ) => boolean;
  setVisualHeight: Dispatch<SetStateAction<number | null>>;
  setStageSize: Dispatch<SetStateAction<{ width: number; height: number } | null>>;
  setVaultScope: Dispatch<SetStateAction<string | null>>;
  setRemoteRecovery: Dispatch<SetStateAction<{ pending: string | null; origin?: string } | null>>;
  setFullscreen: Dispatch<SetStateAction<boolean>>;
  setFitViewport: Dispatch<SetStateAction<boolean>>;
  setTouchKeyboardOpen: Dispatch<SetStateAction<boolean>>;
  setOpen: Dispatch<SetStateAction<boolean>>;
  setStageTransitioning: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
}

export function useTakeoverViewport({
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
  precomputedViewportRef,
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
}: UseTakeoverViewportOptions): void {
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
        onStudioCloseRef.current?.();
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
}
