import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@hansonhub/ui";
import type {
  PortalSnapshot,
  PortalAdapter,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
} from "../types";
import { PortalModal } from "./Modals";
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

export function Recovery({ focus, manual, autoStart, handoffId, profiles, clients, nodes, policies, adapter, refresh, onDismiss }: Props) {
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [touchKeyboardOpen, setTouchKeyboardOpen] = useState(false);
  const [quickText, setQuickText] = useState("");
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
  const profileRef = useRef<{ id: string; nodeId?: string } | null>(null);
  const kbdProxyRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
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
    takeoverSessionSeqRef.current += 1;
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
          ? "Takeover session expired. Retry takeover to continue. No pending writes were replayed."
          : "Disconnected from the remote browser. Reconnect takeover when the device is online. No pending writes were replayed."
      );
    },
    [clearInputRefreshTimer]
  );

  useEffect(() => {
    clearInputRefreshTimer();
    takeoverSessionSeqRef.current += 1;
    setDestination("");
    setRemoteRecovery(null);
    setOpen(false);
    setFullscreen(false);
    setTouchKeyboardOpen(false);
    setQuickText("");
    setTakeover(false);
    setConnState("idle");
    setFrame(null);
    setStatusNote("");
    setError("");
  }, [activeProfileKey, clearInputRefreshTimer]);

  // Poll frames every 1.5s (40/min stays under the 60 req/min Free Relay burst cap, input calls included).
  // Depend on stable profile/node IDs so 4s snapshot refreshes never reset the consecutive-failure counter.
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

  // Keep cleanup bound to the profile that started the stream, even after a snapshot changes selection.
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
  // Sort deterministically so tied Postgres updated_at timestamps never flicker the card across polls.
  const sites = [...new Set(readable.filter((r) => !r.origin.includes("*")).map((r) => r.origin))].sort();
  const wildcard = readable.some((r) => r.origin.includes("*"));
  // A profile in opt-out mode can have no saved sites. The daemon makes the final authorization decision.
  const needsHost = wildcard || sites.length === 0;
  const fixedOrigin = remoteRecovery?.origin ?? (pending || p?.recovery?.paused ? p?.recovery?.origin : undefined);
  const parsed = normalizeSiteOriginInput(destination);
  const selected =
    parsed.ok && !parsed.isWildcard && parsed.origin.startsWith("https://") &&
    (readable.length === 0 || readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin)))
      ? parsed.origin
      : undefined;
  // Only fall back to a policy origin when there is a single unambiguous site; otherwise show profile name
  // instead of picking an arbitrary unrelated origin from a multi-site profile.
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
    setQuickText("");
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
      const request = adapter.takeover(p.id, kind, {
        nodeId: p.nodeId,
        origin: kind === "start" && handoffId ? undefined : effectiveOrigin,
        ...(kind === "start" && handoffId ? { handoffId } : {}),
        pending,
        ...(kind === "resume" && opts?.force && !pending ? { force: true } : {}),
        confirm: true,
        remote: true,
      });
      if (kind === "start") {
        // Closing during a slow start must stop that stream before a new start can run.
        profileRef.current = { id: p.id, nodeId: p.nodeId };
        cleanupRef.current = request.then(() => {}, () => {});
      }
      const res = await request;
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const snap = extractFrame(res);
      if (snap) setFrame(snap);
      if (kind === "autofill") {
        setStatusNote("Local vault autofill dispatched to device.");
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
        setQuickText("");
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
          : "Couldn't reach the remote browser view. Verify the device is online and try again."
      );
    } finally {
      if (takeoverSessionSeqRef.current === sessionSeq) setBusy(false);
    }
  };

  // Explicit links open one modal. Deferring until after mount avoids a duplicate
  // start on React's development mount/cleanup replay; do not auto-retry failures.
  const canImmediateStart = Boolean(handoffId || (origin && !invalidSite));
  useEffect(() => {
    if (!autoStart || !activeProfileKey || !canTakeover) return;
    const key = JSON.stringify([activeProfileKey, handoffId]);
    if (autoStartKeyRef.current === key) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || autoStartKeyRef.current === key) return;
      autoStartKeyRef.current = key;
      setOpen(true);
      // A bare profile link has no daemon-issued correlation and cannot start
      // an operator session merely because an external page linked to it.
      if (handoffId) void runAction("start");
    });
    return () => { cancelled = true; };
  });

  if (!p) return null;

  const sendInput = async (event: TakeoverInputEvent) => {
    if (!p || !adapter.takeover || !takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    try {
      const res = await adapter.takeover(p.id, "input", { nodeId: p.nodeId, event });
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const snap = extractFrame(res);
      if (snap) {
        setFrame(snap);
        setConnState("connected");
      }
      // Follow up once after delayed client-side navigation or animation settles.
      clearInputRefreshTimer();
      inputRefreshTimerRef.current = window.setTimeout(() => {
        if (takeoverSessionSeqRef.current === sessionSeq) {
          frameKickRef.current?.();
        }
      }, 350);
    } catch (err) {
      if (takeoverSessionSeqRef.current !== sessionSeq) return;
      const failure = classifyTakeoverFailure(err);
      if (failure === "expired" || failure === "disconnected") {
        handleTerminalFailure(failure);
        return;
      }
      setError("Failed to forward input to the remote browser.");
    }
  };

  const mapPointerCoords = (rect: DOMRect, clientX: number, clientY: number) => {
    const targetW = frame?.width && frame.width > 0 ? frame.width : 1280;
    const targetH = frame?.height && frame.height > 0 ? frame.height : 800;
    const x = Math.max(0, Math.min(targetW, Math.round(((clientX - rect.left) / Math.max(1, rect.width)) * targetW)));
    const y = Math.max(0, Math.min(targetH, Math.round(((clientY - rect.top) / Math.max(1, rect.height)) * targetH)));
    return { x, y };
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!takeover) return;
    if (touchKeyboardOpen && kbdProxyRef.current) {
      kbdProxyRef.current.focus({ preventScroll: true });
    } else {
      e.currentTarget.focus();
    }
    const { x, y } = mapPointerCoords(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
    void sendInput({ type: "click", x, y, button: "left", clickCount: e.detail > 1 ? 2 : 1 });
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
    const { x, y } = mapPointerCoords(rect, drag.lastX, drag.lastY);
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
    // Dispatch typed text cleanly without retaining it in the local DOM.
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

  const handleQuickSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!takeover || !quickText) return;
    const text = quickText;
    setQuickText("");
    void sendInput({ type: "type", text });
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!takeover) return;
    const { x, y } = mapPointerCoords(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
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
  const statusLabel =
    connState === "connected"
      ? "Remote view · Active"
      : connState === "connecting"
        ? "Connecting…"
        : connState === "expired"
          ? "Session expired"
          : connState === "disconnected"
            ? "Disconnected"
            : "Ready";
  const statusBadgeClass =
    connState === "expired"
      ? "takeover-status-badge is-warn"
      : connState === "disconnected"
        ? "takeover-status-badge is-danger"
        : connState === "connected"
          ? "takeover-status-badge"
          : "takeover-status-badge is-muted";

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

  const cardClass = [
    "notif-card",
    "sign-strip",
    isLiveTakeover ? "is-live-takeover" : "",
    isExpired ? "is-expired" : "",
    isOffline ? "is-offline" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={cardClass}>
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

      <PortalModal
        icon="monitor"
        open={open}
        wide
        fullscreen={fullscreen}
        className="takeover-modal"
        onClose={handleClose}
        title={pending ? "Check before retrying" : "Remote Interactive Takeover"}
        headerActions={
          <button
            type="button"
            className={fullscreen ? "icon-btn is-active" : "icon-btn"}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            aria-pressed={fullscreen}
            title={fullscreen ? "Exit full screen" : "Full screen"}
            onClick={() => setFullscreen((prev) => !prev)}
          >
            <PortalIcon name={fullscreen ? "minimize" : "expand"} size={15} />
          </button>
        }
      >
        <div className="modal-body">
          <div className="line-row takeover-modal-head">
            <strong className="takeover-modal-host">{displayHost}</strong>
            <small>
              {device?.name ? `${device.name} · ` : ""}
              {p.name}
            </small>
          </div>

          {!takeover && !handoffId && !fixedOrigin && needsHost && (
            <label>
              Approved site
              <input
                className="text-input"
                list="login-sites"
                placeholder="Enter an approved host"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
              <datalist id="login-sites">
                {sites.map((site) => (
                  <option key={site} value={site} />
                ))}
              </datalist>
              {invalidSite && <small>Choose an exact HTTPS site covered by this profile.</small>}
            </label>
          )}
          {!takeover && !handoffId && !fixedOrigin && !needsHost && sites.length > 1 && (
            <label>
              Approved site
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
            </label>
          )}

          <div className="takeover-viewport" aria-label="Remote browser takeover viewport">
            <div className="takeover-viewport-bar">
              <span className={statusBadgeClass}>
                <span className="takeover-status-dot" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <div className="takeover-viewport-bar-right">
                <span className="mono takeover-viewport-host">{displayHost}</span>
                {takeover && (
                  <button
                    type="button"
                    className={touchKeyboardOpen ? "takeover-kbd-btn is-active" : "takeover-kbd-btn"}
                    aria-label={touchKeyboardOpen ? "Hide touch keyboard" : "Show touch keyboard"}
                    aria-pressed={touchKeyboardOpen}
                    title={touchKeyboardOpen ? "Hide touch keyboard" : "Show touch keyboard (iPad / touch)"}
                    onClick={toggleTouchKeyboard}
                  >
                    <PortalIcon name="keyboard" size={14} />
                    <span>Keyboard</span>
                  </button>
                )}
              </div>
            </div>
            <div
              className={takeover ? "takeover-stage is-interactive" : "takeover-stage"}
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
                <img src={frameDataUrl} alt={`Remote browser snapshot for ${displayHost}`} draggable={false} />
              ) : (
                <div className="takeover-stage-placeholder">
                  <PortalIcon name="monitor" size={24} />
                  <span>
                    {busy || connState === "connecting"
                      ? "Connecting to remote browser…"
                      : connState === "expired"
                        ? "This takeover session expired. Restart takeover to capture a fresh snapshot."
                        : connState === "disconnected"
                          ? (error || "Connection to the remote browser dropped. Reconnect when the device is online.")
                          : "Choose an approved site to open its live browser view."}
                  </span>
                  {!busy && (error || (!takeover && (!autoStart || !canImmediateStart || !handoffId))) && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={invalidSite || (!origin && !handoffId) || !canTakeover}
                      onClick={(e) => {
                        e.stopPropagation();
                        void runAction("start");
                      }}
                    >
                      {error ? "Retry takeover" : "Open selected site"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {takeover && (
            <form className="takeover-send-bar" onSubmit={handleQuickSend}>
              <input
                type="text"
                className="text-input takeover-send-input"
                aria-label="Type or paste text to send to remote browser"
                placeholder="Type or paste email, password, or code…"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
              />
              <button
                type="submit"
                className="btn-secondary btn-sm"
                disabled={!quickText}
              >
                Send
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                aria-label="Send Enter key"
                title="Send Enter"
                onClick={() => void sendInput({ type: "key", key: "Enter", code: "Enter", modifiers: 0 })}
              >
                Enter
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                aria-label="Send Backspace key"
                title="Send Backspace"
                onClick={() => void sendInput({ type: "key", key: "Backspace", code: "Backspace", modifiers: 0 })}
              >
                ⌫
              </button>
            </form>
          )}

          {pending ? (
            <p className="card-sub">
              Check the page before resuming. Interrupted writes never auto-replay.
            </p>
          ) : (
            <p className="card-sub">
              Click or type directly, or autofill from your vault. Agents stay paused until you resume;
              interrupted writes never replay.
            </p>
          )}

          <div className="takeover-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !takeover || !origin || !canTakeover}
              onClick={() => void runAction("autofill")}
            >
              <PortalIcon name="key" size={14} />
              <span>Autofill locally</span>
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !takeover || !canTakeover}
              onClick={() => void runAction("resume", undefined, { force: !pending })}
            >
              <PortalIcon name="check" size={14} />
              <span>{pending ? "I checked the site · Resume" : "I've signed in"}</span>
            </button>
          </div>

          {statusNote && <p role="status">{statusNote}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
      </PortalModal>
    </section>
  );
}
