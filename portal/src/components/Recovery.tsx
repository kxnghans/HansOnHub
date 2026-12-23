import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@hansonhub/ui";
import type {
  PortalSnapshot,
  PortalAdapter,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverViewportSpec,
} from "../types";
import { PortalIcon } from "./Icons";
import { ClientBadge } from "./ClientBadge";
import { SiteFavicon } from "./SiteFavicon";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import {
  formatHost,
  formatNotificationTimestamp,
  getRecoveryNotificationState,
  getRecoveryTimestamp,
  normalizeSiteOriginInput,
} from "../utils/workspace";

type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  autoStart?: boolean;
  handoffId?: string;
  adapter: PortalAdapter;
  refresh: () => void;
  onDismiss?: () => void;
};

function extractFrame(res: TakeoverCallResult): TakeoverFrameSnapshot | null {
  if (!res || typeof res !== "object") return null;
  if ("base64" in res && typeof res.base64 === "string" && res.base64.length > 0) {
    return res as TakeoverFrameSnapshot;
  }
  if ("frame" in res && res.frame && typeof res.frame === "object" && typeof res.frame.base64 === "string") {
    return res.frame;
  }
  if ("data" in res && res.data && typeof res.data === "object") {
    const d = res.data as Record<string, unknown>;
    if (typeof d.base64 === "string" && d.base64.length > 0) {
      return d as unknown as TakeoverFrameSnapshot;
    }
    if (d.frame && typeof d.frame === "object" && typeof (d.frame as Record<string, unknown>).base64 === "string") {
      return d.frame as unknown as TakeoverFrameSnapshot;
    }
  }
  return null;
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
  forceDesktop: boolean,
): TakeoverViewportSpec {
  if (forceDesktop) {
    return { width: 1280, height: 800, deviceScaleFactor: 1.5, isMobile: false };
  }
  if (typeof window === "undefined") {
    return { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false };
  }
  const rect = stageEl?.getBoundingClientRect();
  const rawW = rect && rect.width >= 200 ? rect.width : window.innerWidth;
  const rawH =
    rect && rect.height >= 240
      ? rect.height
      : (window.visualViewport?.height ?? window.innerHeight);
  const mobile = window.innerWidth <= 768;
  const width = Math.min(1600, Math.max(360, Math.round(rawW)));
  const height = Math.min(1400, Math.max(480, Math.round(rawH)));
  const dpr = Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 10) / 10));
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

function inputModeForRemoteType(inputType?: string): React.HTMLAttributes<HTMLTextAreaElement>["inputMode"] {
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

export function Recovery({ focus, manual, autoStart, handoffId, profiles, clients, nodes, policies, adapter, refresh, onDismiss }: Props) {
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);
  const [touchKeyboardOpen, setTouchKeyboardOpen] = useState(false);
  const [remoteInputType, setRemoteInputType] = useState<string | undefined>(undefined);
  const [visualHeight, setVisualHeight] = useState<number | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const [connState, setConnState] = useState<TakeoverConnectionState>("idle");
  const [frame, setFrame] = useState<TakeoverFrameSnapshot | null>(null);
  const [remoteRecovery, setRemoteRecovery] = useState<{ pending: string | null; origin?: string } | null>(null);
  const autoStartKeyRef = useRef<string | null>(null);
  const cleanupRef = useRef<Promise<void>>(Promise.resolve());
  const takeoverSessionSeqRef = useRef(0);
  const frameKickRef = useRef<(() => void) | null>(null);
  const inputRefreshTimerRef = useRef<number | null>(null);
  const resizeTimerRef = useRef<number | null>(null);
  const lastViewportRef = useRef<string>("");
  const profileRef = useRef<{ id: string; nodeId?: string } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const kbdProxyRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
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

  const clearInputRefreshTimer = useCallback(() => {
    if (inputRefreshTimerRef.current !== null) {
      window.clearTimeout(inputRefreshTimerRef.current);
      inputRefreshTimerRef.current = null;
    }
  }, []);

  const dispatchStop = useCallback(() => {
    clearInputRefreshTimer();
    if (resizeTimerRef.current !== null) {
      window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = null;
    }
    takeoverSessionSeqRef.current += 1;
    lastViewportRef.current = "";
    const target = profileRef.current;
    profileRef.current = null;
    setTakeover(false);
    setBusy(false);
    setFrame(null);
    setConnState("idle");
    if (!target || !adapter.takeover) return;
    cleanupRef.current = cleanupRef.current
      .then(() => adapter.takeover?.(target.id, "stop", { nodeId: target.nodeId }))
      .then(() => {}, () => {});
  }, [adapter, clearInputRefreshTimer]);

  const handleTerminalFailure = useCallback(
    (kind: "expired" | "disconnected") => {
      clearInputRefreshTimer();
      takeoverSessionSeqRef.current += 1;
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
    [clearInputRefreshTimer]
  );

  useEffect(() => {
    clearInputRefreshTimer();
    takeoverSessionSeqRef.current += 1;
    lastViewportRef.current = "";
    setDestination("");
    setRemoteRecovery(null);
    setOpen(false);
    setFullscreen(false);
    setDesktopMode(false);
    setTouchKeyboardOpen(false);
    setRemoteInputType(undefined);
    setTakeover(false);
    setConnState("idle");
    setFrame(null);
    setStatusNote("");
    setError("");
  }, [activeProfileKey, clearInputRefreshTimer]);

  // Pin takeover overlay cleanly to visualViewport height so iOS/Android keyboards never zoom or push it out of frame.
  useEffect(() => {
    if (!open || typeof window === "undefined") {
      setVisualHeight(null);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const updateVisualHeight = () => {
      const vv = window.visualViewport;
      setVisualHeight(vv ? Math.round(vv.height) : window.innerHeight);
    };
    updateVisualHeight();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateVisualHeight);
    vv?.addEventListener("scroll", updateVisualHeight);
    window.addEventListener("resize", updateVisualHeight);
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dispatchStop();
        setRemoteRecovery(null);
        setFullscreen(false);
        setTouchKeyboardOpen(false);
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener("resize", updateVisualHeight);
      vv?.removeEventListener("scroll", updateVisualHeight);
      window.removeEventListener("resize", updateVisualHeight);
      window.removeEventListener("keydown", onEsc);
    };
  }, [open, dispatchStop]);

  // Poll frames every 1.5s (40/min stays under the 60 req/min Free Relay burst cap, input calls included).
  useEffect(() => {
    if (!open || !takeover || !activeProfileId || !adapter.takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    const poll = async () => {
      if (cancelled || inFlight || document.hidden || !adapter.takeover) return;
      inFlight = true;
      try {
        const res = await adapter.takeover(activeProfileId, "frame", { nodeId: activeNodeId });
        if (cancelled || takeoverSessionSeqRef.current !== sessionSeq) return;
        const snap = extractFrame(res);
        consecutiveFailures = 0;
        if (snap) {
          setFrame(snap);
          setConnState("connected");
        }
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
        }
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 1500);
    frameKickRef.current = () => void poll();
    return () => {
      cancelled = true;
      frameKickRef.current = null;
      window.clearInterval(timer);
    };
  }, [open, takeover, activeProfileId, activeNodeId, adapter, handleTerminalFailure]);

  // Sync remote browser viewport size dynamically whenever the stage resizes or Desktop/Mobile mode toggles.
  useEffect(() => {
    if (!open || !takeover || !activeProfileId || !adapter.takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    const scheduleResize = () => {
      if (resizeTimerRef.current !== null) window.clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        if (takeoverSessionSeqRef.current !== sessionSeq || !adapter.takeover) return;
        const spec = computeDesiredViewport(stageRef.current, desktopMode);
        const key = `${spec.width}x${spec.height}:${spec.isMobile ? 1 : 0}`;
        if (lastViewportRef.current === key) return;
        lastViewportRef.current = key;
        void adapter.takeover(activeProfileId, "input", {
          nodeId: activeNodeId,
          event: {
            type: "resize",
            width: spec.width,
            height: spec.height,
            deviceScaleFactor: spec.deviceScaleFactor,
            isMobile: spec.isMobile,
          },
        }).then((res) => {
          if (takeoverSessionSeqRef.current !== sessionSeq) return;
          const snap = extractFrame(res);
          if (snap) {
            setFrame(snap);
            setConnState("connected");
          }
        }).catch(() => {});
      }, 220);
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
  }, [open, takeover, desktopMode, fullscreen, activeProfileId, activeNodeId, adapter]);

  useEffect(() => {
    return () => {
      dispatchStop();
    };
  }, [dispatchStop, activeProfileKey]);

  const pending = remoteRecovery?.pending ?? p?.recovery?.pending;
  const optional =
    !handoffId && !pending && !p?.recovery?.paused && !["waiting_for_login", "needs_reauth"].includes(p?.healthStatus ?? "");
  const readable = policies.filter(
    (r) =>
      r.profileId === p?.id &&
      r.nodeId === p?.nodeId &&
      r.readAllowed &&
      !r.revokedAt &&
      (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
      r.origin.startsWith("https://") &&
      r.actionRules?.read !== "block"
  );
  const sites = [...new Set(readable.filter((r) => !r.origin.includes("*")).map((r) => r.origin))].sort();
  const wildcard = readable.some((r) => r.origin.includes("*"));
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
  const device = nodes.find((n) => n.id === p?.nodeId);
  const matches = policies.filter(
    (r) => r.nodeId === p?.nodeId && r.profileId === p?.id && r.origin === origin && !r.revokedAt
  );
  const client =
    matches.length === 1
      ? clients.find((c) => c.nodeId === p?.nodeId && c.id === matches[0]?.clientId)
      : undefined;
  const canTakeover = Boolean(adapter.takeover);

  const handleClose = () => {
    dispatchStop();
    setRemoteRecovery(null);
    setFullscreen(false);
    setTouchKeyboardOpen(false);
    setOpen(false);
  };

  const runAction = async (
    kind: "start" | "autofill" | "resume",
    explicitOrigin?: string,
    opts?: { force?: boolean },
  ) => {
    if (!p || !adapter.takeover || busy) return;
    const effectiveOrigin = explicitOrigin ?? origin;
    const sessionSeq = kind === "start" ? ++takeoverSessionSeqRef.current : takeoverSessionSeqRef.current;
    setBusy(true);
    setError("");
    setStatusNote("");
    if (kind === "start") {
      setFrame(null);
      setConnState("connecting");
    }
    try {
      await cleanupRef.current;
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const initialViewport =
        kind === "start" ? computeDesiredViewport(stageRef.current, desktopMode) : undefined;
      if (initialViewport) {
        lastViewportRef.current = `${initialViewport.width}x${initialViewport.height}:${initialViewport.isMobile ? 1 : 0}`;
      }
      const request = adapter.takeover(p.id, kind, {
        nodeId: p.nodeId,
        origin: kind === "start" && handoffId ? undefined : effectiveOrigin,
        ...(kind === "start" && handoffId ? { handoffId } : {}),
        ...(initialViewport ? { viewport: initialViewport } : {}),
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
      if (snap) setFrame(snap);
      if (kind === "autofill") {
        setStatusNote("Vault autofill sent");
        clearInputRefreshTimer();
        inputRefreshTimerRef.current = window.setTimeout(() => frameKickRef.current?.(), 400);
      } else if (kind === "start") {
        if (res && !("base64" in res)) {
          setRemoteRecovery({ pending: res.pending ?? null, origin: res.origin });
        }
        setTakeover(true);
        setConnState(snap ? "connected" : "connecting");
      } else if (kind === "resume") {
        profileRef.current = null;
        setRemoteRecovery(null);
        setFullscreen(false);
        setTouchKeyboardOpen(false);
        dispatchStop();
        setOpen(false);
      }
      refresh();
    } catch (e) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      if (kind === "start") profileRef.current = null;
      const failure = classifyTakeoverFailure(e);
      if (kind === "start") setConnState(failure === "transient" ? "idle" : failure);
      setError(
        e instanceof Error && e.message
          ? e.message
          : "Couldn't connect. Check that the device is online."
      );
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) setBusy(false);
    }
  };

  const canImmediateStart = Boolean(handoffId || (origin && !invalidSite));
  useEffect(() => {
    if (!autoStart || !activeProfileKey || !canTakeover) return;
    const key = JSON.stringify([activeProfileKey, handoffId]);
    if (autoStartKeyRef.current === key) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || autoStartKeyRef.current === key) return;
      autoStartKeyRef.current = key;
      setFullscreen(isNarrowViewport());
      setOpen(true);
      if (handoffId) void runAction("start");
    });
    return () => { cancelled = true; };
  });

  if (!p) return null;

  const sendInput = async (event: TakeoverInputEvent): Promise<TakeoverFrameSnapshot | null> => {
    if (!p || !adapter.takeover || !takeover) return null;
    const sessionSeq = takeoverSessionSeqRef.current;
    try {
      const res = await adapter.takeover(p.id, "input", { nodeId: p.nodeId, event });
      if (takeoverSessionSeqRef.current !== sessionSeq) return null;
      const snap = extractFrame(res);
      if (snap) {
        setFrame(snap);
        setConnState("connected");
      }
      clearInputRefreshTimer();
      inputRefreshTimerRef.current = window.setTimeout(() => {
        if (takeoverSessionSeqRef.current === sessionSeq) {
          frameKickRef.current?.();
        }
      }, 350);
      return snap;
    } catch (err) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return null;
      const failure = classifyTakeoverFailure(err);
      if (failure === "expired" || failure === "disconnected") {
        handleTerminalFailure(failure);
        return null;
      }
      setError("Failed to forward input.");
      return null;
    }
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!takeover) return;
    const rect = e.currentTarget.getBoundingClientRect();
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
    void sendInput({ type: "click", x, y, button: "left", clickCount: e.detail > 1 ? 2 : 1 }).then((snap) => {
      if (!coarseTouch) return;
      const activeInput = snap?.activeInput;
      if (activeInput?.editable) {
        setRemoteInputType(activeInput.inputType);
        setTouchKeyboardOpen(true);
        window.setTimeout(() => {
          kbdProxyRef.current?.focus({ preventScroll: true });
        }, 0);
      } else if (activeInput && !activeInput.editable && touchKeyboardOpen) {
        setTouchKeyboardOpen(false);
        kbdProxyRef.current?.blur();
      }
    });
  };

  const handleViewportTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!takeover || e.touches.length !== 1) return;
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
    if (!takeover || !touchDragRef.current || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const drag = touchDragRef.current;
    const dx = drag.lastX - t.clientX;
    const dy = drag.lastY - t.clientY;
    drag.lastX = t.clientX;
    drag.lastY = t.clientY;
    const totalDist = Math.hypot(t.clientX - drag.startX, t.clientY - drag.startY);
    if (totalDist > 10) {
      drag.moved = true;
      drag.accX += dx;
      drag.accY += dy;
    }
  };

  const handleViewportTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const drag = touchDragRef.current;
    touchDragRef.current = null;
    if (!takeover || !drag || !drag.moved) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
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

  const toggleTouchKeyboard = () => {
    const next = !touchKeyboardOpen;
    setTouchKeyboardOpen(next);
    if (next) {
      window.setTimeout(() => {
        kbdProxyRef.current?.focus({ preventScroll: true });
      }, 0);
    } else {
      kbdProxyRef.current?.blur();
    }
  };

  const flushProxyText = (raw: string) => {
    if (!raw || !takeover) return;
    if (kbdProxyRef.current) kbdProxyRef.current.value = "";
    const parts = raw.split(/\r?\n/);
    for (let i = 0; i < parts.length; i += 1) {
      const segment = parts[i]!;
      if (segment.length > 0) {
        void sendInput({ type: "type", text: segment });
      }
      if (i < parts.length - 1) {
        void sendInput({ type: "key", key: "Enter", code: "Enter", modifiers: 0 });
      }
    }
  };

  const handleKbdProxyKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!takeover || composingRef.current) return;
    if (e.key === "Backspace" || e.key === "Enter" || e.key === "Tab" || e.key.startsWith("Arrow")) {
      e.preventDefault();
      const modifiers =
        (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
      void sendInput({ type: "key", key: e.key, code: e.code || undefined, modifiers });
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!takeover) return;
    const { x, y } = mapPointerToRemoteCoords(
      e.currentTarget.getBoundingClientRect(),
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
    if (!takeover) return;
    if (e.key === "Escape") return;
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

  const frameDataUrl = frame ? `data:${frame.mimeType};base64,${frame.base64}` : null;
  const displayHost = frame?.origin ? formatHost(frame.origin) : origin ? formatHost(origin) : p.name;
  const statusDotClass =
    connState === "expired"
      ? "takeover-pill-dot is-warn"
      : connState === "disconnected"
        ? "takeover-pill-dot is-danger"
        : connState === "connected"
          ? "takeover-pill-dot is-live"
          : "takeover-pill-dot is-muted";

  const titleLabel = pending ? "Verify outcome" : optional ? "Browser session" : "Sign in";
  const contextLabel = !client && device?.name ? device.name : "";
  const recoveryTimestamp = getRecoveryTimestamp(p);
  const formattedTime = recoveryTimestamp ? formatNotificationTimestamp(recoveryTimestamp) : "";
  const notifState = getRecoveryNotificationState(p, nodes);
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

  const handleCardTouchEnd = () => {
    cardSwipeRef.current = null;
    setSwiping(false);
    if (swipeOffset <= -72 && onDismiss) {
      setSwipeOffset(0);
      onDismiss();
      return;
    }
    setSwipeOffset(0);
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
  ]
    .filter(Boolean)
    .join(" ");

  const overlayStyle =
    fullscreen && visualHeight
      ? ({ ["--takeover-vvh" as string]: `${visualHeight}px` } as React.CSSProperties)
      : undefined;

  const takeoverOverlay =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            className={overlayClass}
            style={overlayStyle}
            role="dialog"
            aria-modal="true"
            aria-label={`Remote browser takeover for ${displayHost}`}
            onClick={(e) => {
              if (!fullscreen && e.target === e.currentTarget) handleClose();
            }}
          >
            <div className="takeover-shell" onClick={(e) => e.stopPropagation()}>
              {/* Minimal floating glass top bar */}
              <div className="takeover-floating-top">
                <button
                  type="button"
                  className="takeover-glass-circle"
                  aria-label="Close takeover"
                  onClick={handleClose}
                >
                  <PortalIcon name="close" size={16} />
                </button>

                <div className="takeover-glass-pill" title={frame?.url || origin || p.name}>
                  <span className={statusDotClass} aria-hidden="true" />
                  <span className="takeover-pill-host mono">{displayHost}</span>
                  {device?.name && (
                    <span className="takeover-pill-sub">{device.name}</span>
                  )}
                </div>

                <div className="takeover-top-actions">
                  {takeover && (
                    <>
                      <button
                        type="button"
                        className={touchKeyboardOpen ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                        aria-label={touchKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                        aria-pressed={touchKeyboardOpen}
                        title={touchKeyboardOpen ? "Hide keyboard" : "Keyboard"}
                        onClick={toggleTouchKeyboard}
                      >
                        <PortalIcon name="keyboard" size={15} />
                      </button>
                      <button
                        type="button"
                        className={desktopMode ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                        aria-label={desktopMode ? "Switch to fit viewport" : "Switch to desktop viewport"}
                        aria-pressed={desktopMode}
                        title={desktopMode ? "Fit screen" : "Desktop view"}
                        onClick={() => setDesktopMode((prev) => !prev)}
                      >
                        <PortalIcon name={desktopMode ? "smartphone" : "monitor"} size={15} />
                      </button>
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

              {/* Site picker overlay when starting manually without an origin */}
              {!takeover && !handoffId && !fixedOrigin && (needsHost || sites.length > 1) ? (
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
                <div
                  ref={stageRef}
                  className={takeover ? "takeover-canvas-stage is-interactive" : "takeover-canvas-stage"}
                  tabIndex={0}
                  role="application"
                  aria-label="Interactive remote browser viewport. Click and type to sign in."
                  onClick={handleViewportClick}
                  onTouchStart={handleViewportTouchStart}
                  onTouchMove={handleViewportTouchMove}
                  onTouchEnd={handleViewportTouchEnd}
                  onWheel={handleViewportWheel}
                  onKeyDown={handleViewportKeyDown}
                >
                  <textarea
                    ref={kbdProxyRef}
                    className="takeover-kbd-proxy"
                    aria-label="Remote browser touch keyboard input"
                    inputMode={inputModeForRemoteType(remoteInputType)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    tabIndex={-1}
                    onFocus={() => setTouchKeyboardOpen(true)}
                    onBlur={() => setTouchKeyboardOpen(false)}
                    onCompositionStart={() => {
                      composingRef.current = true;
                    }}
                    onCompositionEnd={(e) => {
                      composingRef.current = false;
                      flushProxyText(e.currentTarget.value);
                    }}
                    onChange={(e) => {
                      if (!composingRef.current) {
                        flushProxyText(e.currentTarget.value);
                      }
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData?.getData("text");
                      if (pasted) {
                        e.preventDefault();
                        flushProxyText(pasted);
                      }
                    }}
                    onKeyDown={handleKbdProxyKeyDown}
                  />
                  {frameDataUrl && connState !== "expired" && connState !== "disconnected" ? (
                    <img
                      src={frameDataUrl}
                      alt={`Remote browser view for ${displayHost}`}
                      draggable={false}
                    />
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
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={invalidSite || (!origin && !handoffId) || !canTakeover}
                          onClick={(e) => {
                            e.stopPropagation();
                            void runAction("start");
                          }}
                        >
                          {error || connState === "expired" || connState === "disconnected" ? "Retry" : "Start"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Minimal floating glass bottom dock */}
              <div className="takeover-floating-bottom">
                {(statusNote || error) && (
                  <div
                    className={error ? "takeover-toast is-error" : "takeover-toast"}
                    role={error ? "alert" : "status"}
                  >
                    {error || statusNote}
                  </div>
                )}
                <div className="takeover-dock-pill">
                  <button
                    type="button"
                    className="takeover-dock-secondary"
                    disabled={busy || !takeover || !origin || !canTakeover}
                    onClick={() => void runAction("autofill")}
                  >
                    <PortalIcon name="key" size={14} />
                    <span>Autofill</span>
                  </button>
                  <button
                    type="button"
                    className="takeover-dock-primary"
                    disabled={busy || !takeover || !canTakeover}
                    onClick={() => void runAction("resume", undefined, { force: !pending })}
                  >
                    <PortalIcon name="check" size={14} />
                    <span>{pending ? "Resume" : "I've signed in"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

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
        onTouchCancel={handleCardTouchEnd}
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
            {formattedTime && (
              <span className="notif-age" title={recoveryTimestamp ?? undefined}>
                {formattedTime}
              </span>
            )}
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
                setFullscreen(isNarrowViewport());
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
