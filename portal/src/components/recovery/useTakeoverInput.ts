import type {
  ClipboardEvent,
  CompositionEvent,
  Dispatch,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  MutableRefObject,
  SetStateAction,
  WheelEvent,
} from "react";
import type {
  PortalAdapter,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
} from "../../types";
import { mapPointerToRemoteCoords, previewRect } from "./geometry";
import {
  classifyTakeoverFailure,
  enqueueAtomicInputBatch,
  extractClipboardReadResult,
  extractFrame,
  sameActiveInput,
  shouldForwardProxyKey,
  splitPasteIntoInputEvents,
  type createFrameRevisionGate,
  type createSerialInputQueue,
} from "./protocol";
import type { DesktopMouseState } from "./useTakeoverState";
import type { ViewerLink } from "./viewer-link";

export interface UseTakeoverInputOptions {
  profile: { id: string; nodeId?: string } | undefined;
  adapter: PortalAdapter;
  takeover: boolean;
  busy: boolean;
  isWatchMode: boolean;
  frame: TakeoverFrameSnapshot | null;
  visualHeight: number | null;
  viewerSessionId: string;
  lockIdRef: MutableRefObject<string | undefined>;
  streamModeRef: MutableRefObject<TakeoverMode>;
  switchingRef: MutableRefObject<boolean>;
  takeoverSessionSeqRef: MutableRefObject<number>;
  viewportRevRef: MutableRefObject<number>;
  frameGateRef: MutableRefObject<ReturnType<typeof createFrameRevisionGate>>;
  viewerLinkRef: MutableRefObject<ViewerLink | null>;
  desktopMouseRef?: MutableRefObject<DesktopMouseState>;
  inputQueueRef: MutableRefObject<ReturnType<typeof createSerialInputQueue>>;
  inputInFlightCountRef: MutableRefObject<number>;
  streamWsActiveRef: MutableRefObject<boolean>;
  frameKickRef: MutableRefObject<(() => void) | null>;
  inputRefreshTimerRef: MutableRefObject<number | null>;
  overlayRef: MutableRefObject<HTMLDivElement | null>;
  stageRef: MutableRefObject<HTMLDivElement | null>;
  closeBtnRef: MutableRefObject<HTMLButtonElement | null>;
  kbdProxyRef: MutableRefObject<HTMLInputElement | null>;
  pasteFallbackRef: MutableRefObject<HTMLInputElement | null>;
  composingRef: MutableRefObject<boolean>;
  probingKeyboard: MutableRefObject<boolean>;
  keyboardTarget: MutableRefObject<Promise<boolean> | null>;
  keyboardViewport: MutableRefObject<{ height: number; reduced: boolean } | null>;
  touchKeyboardOpenRef: MutableRefObject<boolean>;
  clearInputRefreshTimer: () => void;
  applyFrameIfFresh: (
    snap: TakeoverFrameSnapshot | null,
    reqSeq: number,
    sessionSeq: number,
    viewportRev: number,
    modeImage?: Blob | "response",
  ) => boolean;
  handleTerminalFailure: (kind: "expired" | "disconnected") => void;
  tuckHud: () => void;
  setFrame: Dispatch<SetStateAction<TakeoverFrameSnapshot | null>>;
  setError: Dispatch<SetStateAction<string>>;
  setStatusNote: Dispatch<SetStateAction<string>>;
  setPasteFallbackOpen: Dispatch<SetStateAction<boolean>>;
  setPasteFallbackText: Dispatch<SetStateAction<string>>;
  setTouchKeyboardOpen: Dispatch<SetStateAction<boolean>>;
  setRemoteInputType: Dispatch<SetStateAction<string | undefined>>;
}

export function createTakeoverInputHandlers(opts: UseTakeoverInputOptions) {
  const {
    profile: p,
    adapter,
    takeover,
    busy,
    isWatchMode,
    frame,
    visualHeight,
    viewerSessionId,
    lockIdRef,
    streamModeRef,
    switchingRef,
    takeoverSessionSeqRef,
    viewportRevRef,
    frameGateRef,
    viewerLinkRef,
    desktopMouseRef,
    inputQueueRef,
    inputInFlightCountRef,
    streamWsActiveRef,
    frameKickRef,
    inputRefreshTimerRef,
    overlayRef,
    stageRef,
    closeBtnRef,
    kbdProxyRef,
    pasteFallbackRef,
    composingRef,
    probingKeyboard,
    keyboardTarget,
    keyboardViewport,
    touchKeyboardOpenRef,
    clearInputRefreshTimer,
    applyFrameIfFresh,
    handleTerminalFailure,
    tuckHud,
    setFrame,
    setError,
    setStatusNote,
    setPasteFallbackOpen,
    setPasteFallbackText,
    setTouchKeyboardOpen,
    setRemoteInputType,
  } = opts;

  const dispatchSingleInput = async (
    event: TakeoverInputEvent,
    sessionSeq: number,
    retried = false,
  ): Promise<{ frame: TakeoverFrameSnapshot | null; raw: TakeoverCallResult } | null> => {
    if (
      !p ||
      !adapter.takeover ||
      streamModeRef.current !== "control" ||
      takeoverSessionSeqRef.current !== sessionSeq
    ) {
      return null;
    }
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
        setFrame((prev) =>
          prev && prev.origin === snap.origin && !sameActiveInput(prev.activeInput, snap.activeInput)
            ? { ...prev, activeInput: snap.activeInput }
            : prev,
        );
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
      if (takeoverSessionSeqRef.current === sessionSeq) {
        inputInFlightCountRef.current = Math.max(0, inputInFlightCountRef.current - 1);
      }
    }
  };

  const sendInputRaw = (event: TakeoverInputEvent): Promise<TakeoverCallResult> => {
    if (
      !p ||
      !adapter.takeover ||
      !takeover ||
      switchingRef.current ||
      streamModeRef.current !== "control"
    ) {
      return Promise.resolve(undefined);
    }
    const sessionSeq = takeoverSessionSeqRef.current;
    return inputQueueRef.current
      .enqueue(
        () => dispatchSingleInput(event, sessionSeq),
        () => takeoverSessionSeqRef.current === sessionSeq,
      )
      .then((res) => (res ? res.raw : undefined));
  };

  const sendInput = (event: TakeoverInputEvent): Promise<TakeoverFrameSnapshot | null> => {
    if (
      !p ||
      !adapter.takeover ||
      !takeover ||
      switchingRef.current ||
      streamModeRef.current !== "control"
    ) {
      return Promise.resolve(null);
    }
    const sessionSeq = takeoverSessionSeqRef.current;
    if (event.type === "move" || event.type === "scroll") {
      // Keep motion behind pending HTTP presses, typing, resize and clipboard work.
      inputQueueRef.current.enqueueMotion(
        event,
        async (next) => {
          if (
            streamWsActiveRef.current &&
            viewerLinkRef.current?.sendMotion(next, viewerSessionId, lockIdRef.current)
          ) {
            return;
          }
          await dispatchSingleInput(next, sessionSeq);
        },
        () => takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control",
      );
      return Promise.resolve(null);
    }
    if (event.type === "type" && event.text.length > 0) {
      return inputQueueRef.current
        .enqueueText(
          event.text,
          (combined) => dispatchSingleInput({ type: "type", text: combined }, sessionSeq),
          () => takeoverSessionSeqRef.current === sessionSeq && streamModeRef.current === "control",
        )
        .then((res) => (res ? res.frame : null));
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
    if (!p || !adapter.takeover || !takeover || switchingRef.current || events.length === 0) {
      return Promise.resolve(false);
    }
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
    if (stage?.height) {
      overlayRef.current?.style.setProperty("--takeover-stage-height", `${stage.height}px`);
    }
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
      void sendProxyBatch([
        { type: "key", key: input.inputType === "insertLineBreak" ? "Enter" : "Backspace" },
      ]);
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
    const isImeEvent = composingRef.current || e.nativeEvent?.isComposing || e.keyCode === 229;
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
    // Normalize line/page wheel modes (Firefox/mouse wheels) into pixel deltas.
    const modeScale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 480 : 1;
    const dx = Math.round(e.deltaX * modeScale);
    const dy = Math.round(e.deltaY * modeScale);
    if (dx === 0 && dy === 0) return;
    const { x, y } = mapPointerToRemoteCoords(
      previewRect(e.currentTarget),
      frame?.width ?? 1280,
      frame?.height ?? 800,
      e.clientX,
      e.clientY,
    );
    const dm = desktopMouseRef?.current;
    if (dm && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      // Coalesce high-frequency 120 Hz trackpad wheel ticks into one smooth 60 Hz packet per frame.
      dm.wheelAccX = Math.max(-10_000, Math.min(10_000, dm.wheelAccX + dx));
      dm.wheelAccY = Math.max(-10_000, Math.min(10_000, dm.wheelAccY + dy));
      dm.wheelPos = { x, y };
      if (dm.wheelRaf === null) {
        dm.wheelRaf = window.requestAnimationFrame(() => {
          dm.wheelRaf = null;
          const deltaX = dm.wheelAccX;
          const deltaY = dm.wheelAccY;
          const pos = dm.wheelPos ?? { x, y };
          dm.wheelAccX = 0;
          dm.wheelAccY = 0;
          if (deltaX !== 0 || deltaY !== 0) {
            void sendInput({ type: "scroll", x: pos.x, y: pos.y, deltaX, deltaY });
          }
        });
      }
      return;
    }
    void sendInput({
      type: "scroll",
      x,
      y,
      deltaX: dx,
      deltaY: dy,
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

  return {
    sendInput,
    sendInputRaw,
    submitRemotePaste,
    handleQuickPaste,
    handleQuickCopy,
    toggleTouchKeyboard,
    handleKbdFocus,
    handleKbdBlur,
    handleKbdCompositionStart,
    handleKbdCompositionEnd,
    handleKbdInput,
    handleKbdPaste,
    handleKbdProxyKeyDown,
    handleViewportWheel,
    handleViewportKeyDown,
  };
}
