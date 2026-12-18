import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PortalSnapshot,
  PortalAdapter,
  TakeoverCallResult,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
} from "../types";
import { PortalModal } from "./Modals";
import { PortalIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";
import { matchesPolicyOrigin } from "../utils/origin-scope";
import { formatHost, normalizeSiteOriginInput } from "../utils/workspace";

type Props = Pick<PortalSnapshot, "profiles" | "clients" | "nodes" | "policies"> & {
  focus?: string;
  manual?: string;
  adapter: PortalAdapter;
  refresh: () => void;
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

export function Recovery({ focus, manual, profiles, clients, nodes, policies, adapter, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [destination, setDestination] = useState("");
  const [takeover, setTakeover] = useState(false);
  const [connState, setConnState] = useState<TakeoverConnectionState>("idle");
  const [frame, setFrame] = useState<TakeoverFrameSnapshot | null>(null);
  const takeoverActiveRef = useRef(false);
  const frameKickRef = useRef<(() => void) | null>(null);
  const inputRefreshTimerRef = useRef<number | null>(null);
  const profileRef = useRef<{ id: string; nodeId?: string } | null>(null);

  const p =
    profiles.find((item) => item.id === focus) ??
    profiles.find((item) => item.recovery?.pending) ??
    profiles.find(
      (item) => item.recovery?.paused || ["waiting_for_login", "needs_reauth"].includes(item.healthStatus)
    ) ??
    profiles.find((item) => item.id === manual);

  const activeProfileKey = p ? `${p.nodeId}:${p.id}` : "";
  profileRef.current = p ? { id: p.id, nodeId: p.nodeId } : null;
  takeoverActiveRef.current = takeover;

  const clearInputRefreshTimer = useCallback(() => {
    if (inputRefreshTimerRef.current !== null) {
      window.clearTimeout(inputRefreshTimerRef.current);
      inputRefreshTimerRef.current = null;
    }
  }, []);

  const dispatchStop = useCallback(() => {
    clearInputRefreshTimer();
    const target = profileRef.current;
    if (!target || !takeoverActiveRef.current || !adapter.takeover) return;
    takeoverActiveRef.current = false;
    setTakeover(false);
    setConnState("idle");
    void adapter.takeover(target.id, "stop", { nodeId: target.nodeId }).catch(() => {
      // Ignore stop cleanup errors when modal closes or unmounts.
    });
  }, [adapter, clearInputRefreshTimer]);

  const handleTerminalFailure = useCallback(
    (kind: "expired" | "disconnected") => {
      clearInputRefreshTimer();
      takeoverActiveRef.current = false;
      setTakeover(false);
      setConnState(kind);
      setError(
        kind === "expired"
          ? "Takeover session expired. Start takeover again to continue. No pending writes were replayed."
          : "Disconnected from the remote browser. Reconnect takeover when the device is online. No pending writes were replayed."
      );
    },
    [clearInputRefreshTimer]
  );

  useEffect(() => {
    clearInputRefreshTimer();
    setDestination("");
    setTakeover(false);
    setConnState("idle");
    setFrame(null);
    setStatusNote("");
    setError("");
  }, [activeProfileKey, clearInputRefreshTimer]);

  // Poll frames every 1.5s (40/min stays under the 60 req/min Free Relay burst cap, input calls included).
  useEffect(() => {
    if (!open || !takeover || !p || !adapter.takeover) return;
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    const poll = async () => {
      if (cancelled || inFlight || document.hidden || !adapter.takeover) return;
      inFlight = true;
      try {
        const res = await adapter.takeover(p.id, "frame", { nodeId: p.nodeId });
        const snap = extractFrame(res);
        if (!cancelled) {
          consecutiveFailures = 0;
          if (snap) {
            setFrame(snap);
            setConnState("connected");
          }
        }
      } catch (err) {
        if (cancelled) return;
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
  }, [open, takeover, p, adapter, handleTerminalFailure]);

  // Always stop takeover session on unmount if active.
  useEffect(() => {
    return () => {
      dispatchStop();
    };
  }, [dispatchStop]);

  if (!p) return null;

  const pending = p.recovery?.pending;
  const optional =
    !pending && !p.recovery?.paused && !["waiting_for_login", "needs_reauth"].includes(p.healthStatus);
  const readable = policies.filter(
    (r) =>
      r.profileId === p.id &&
      r.nodeId === p.nodeId &&
      r.readAllowed &&
      !r.revokedAt &&
      (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
      r.origin.startsWith("https://") &&
      r.actionRules?.read !== "block"
  );
  const sites = [...new Set(readable.filter((r) => !r.origin.includes("*")).map((r) => r.origin))];
  const wildcard = readable.some((r) => r.origin.includes("*"));
  const parsed = normalizeSiteOriginInput(destination);
  const selected =
    parsed.ok && !parsed.isWildcard && readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin))
      ? parsed.origin
      : undefined;
  const origin =
    (pending || p.recovery?.paused ? p.recovery?.origin : undefined) ??
    (destination ? selected : p.loginOrigin ?? sites[0]);
  const invalidSite = !pending && !p.recovery?.paused && !!destination && !selected;
  const device = nodes.find((n) => n.id === p.nodeId);
  const matches = policies.filter(
    (r) => r.nodeId === p.nodeId && r.profileId === p.id && r.origin === origin && !r.revokedAt
  );
  const client =
    matches.length === 1
      ? clients.find((c) => c.nodeId === p.nodeId && c.id === matches[0]?.clientId)
      : undefined;
  const canTakeover = Boolean(adapter.takeover);

  const handleClose = () => {
    dispatchStop();
    setOpen(false);
  };

  const runAction = async (kind: "start" | "autofill" | "resume") => {
    if (!adapter.takeover) return;
    setBusy(true);
    setError("");
    setStatusNote("");
    if (kind === "start") {
      setConnState("connecting");
    }
    try {
      const res = await adapter.takeover(p.id, kind, {
        nodeId: p.nodeId,
        origin,
        pending,
        confirm: true,
        remote: true,
      });
      const snap = extractFrame(res);
      if (snap) setFrame(snap);
      if (kind === "autofill") {
        setStatusNote("Local vault autofill dispatched to device.");
        clearInputRefreshTimer();
        inputRefreshTimerRef.current = window.setTimeout(() => frameKickRef.current?.(), 400);
      } else if (kind === "start") {
        setTakeover(true);
        takeoverActiveRef.current = true;
        setConnState("connected");
      } else if (kind === "resume") {
        dispatchStop();
        setOpen(false);
      }
      refresh();
    } catch (e) {
      const failure = classifyTakeoverFailure(e);
      if (kind === "start" && (failure === "expired" || failure === "disconnected")) {
        setConnState(failure);
      }
      setError(
        e instanceof Error && e.message
          ? e.message
          : "Couldn't reach the remote browser view. Verify the device is online and try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const sendInput = async (event: TakeoverInputEvent) => {
    if (!adapter.takeover || !takeover) return;
    try {
      const res = await adapter.takeover(p.id, "input", { nodeId: p.nodeId, event });
      const snap = extractFrame(res);
      if (snap) {
        setFrame(snap);
        setConnState("connected");
      }
      // Follow up once after delayed client-side navigation or animation settles.
      clearInputRefreshTimer();
      inputRefreshTimerRef.current = window.setTimeout(() => frameKickRef.current?.(), 350);
    } catch (err) {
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
    e.currentTarget.focus();
    const { x, y } = mapPointerCoords(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
    void sendInput({ type: "click", x, y, button: "left", clickCount: e.detail > 1 ? 2 : 1 });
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

  return (
    <section className="panel-card sign-strip">
      <div className="line-row">
        <div className="person">
          <strong>
            {pending ? "Verify outcome" : optional ? "Browser session" : "Sign-in required"}
            {client && " · " + client.name}
          </strong>
          <small>
            {origin && <SiteFavicon originOrHost={origin} mode={adapter.mode} size={14} />}{" "}
            {origin ? formatHost(origin) : p.name}
          </small>
        </div>
        <button
          type="button"
          className="btn-primary btn-sm"
          onClick={() => {
            setOpen(true);
            if (!takeover && canTakeover) {
              void runAction("start");
            }
          }}
        >
          {pending ? "Check site" : "Take over"}
        </button>
      </div>

      <PortalModal
        icon="monitor"
        open={open}
        onClose={handleClose}
        title={pending ? "Check before retrying" : "Remote Interactive Takeover"}
      >
        <div className="modal-body">
          <div className="line-row">
            <strong>{displayHost}</strong>
            <small>
              {device?.name ? `${device.name} · ` : ""}
              {p.name}
            </small>
          </div>

          {!pending && !p.recovery?.paused && wildcard && (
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
          {!pending && !p.recovery?.paused && !wildcard && sites.length > 1 && (
            <label>
              Approved site
              <select
                className="select-input"
                value={origin}
                onChange={(e) => setDestination(e.target.value)}
              >
                {sites.map((site) => (
                  <option key={site} value={site}>
                    {formatHost(site)}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="takeover-viewport" aria-label="Remote browser takeover viewport">
            <div className="takeover-viewport-bar">
              <span className={statusBadgeClass}>
                <span className="takeover-status-dot" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
              <span className="mono">{displayHost}</span>
            </div>
            <div
              className="takeover-stage"
              tabIndex={0}
              role="application"
              aria-label="Interactive remote browser viewport. Click and type to sign in."
              onClick={handleViewportClick}
              onWheel={handleViewportWheel}
              onKeyDown={handleViewportKeyDown}
            >
              {frameDataUrl && connState !== "expired" && connState !== "disconnected" ? (
                <img src={frameDataUrl} alt={`Remote browser snapshot for ${displayHost}`} draggable={false} />
              ) : (
                <div className="takeover-stage-placeholder">
                  <PortalIcon name="monitor" size={24} />
                  <span>
                    {busy
                      ? "Connecting to remote browser…"
                      : connState === "expired"
                        ? "This takeover session expired. Restart takeover to capture a fresh snapshot."
                        : connState === "disconnected"
                          ? "Connection to the remote browser dropped. Reconnect when the device is online."
                          : "Start remote takeover to view snapshots and interact, or autofill from your local vault."}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={busy || invalidSite || !canTakeover}
                    onClick={(e) => {
                      e.stopPropagation();
                      void runAction("start");
                    }}
                  >
                    {connState === "expired" || connState === "disconnected"
                      ? "Reconnect takeover"
                      : takeover
                        ? "Refresh view"
                        : "Start takeover"}
                  </button>
                </div>
              )}
            </div>
          </div>

          {pending ? (
            <p>
              The last action may have succeeded. Inspect the remote view before resuming or requesting a new
              approval. Interrupted writes are never auto-replayed after resume.
            </p>
          ) : (
            <p>
              Click or type in the remote view, or dispatch local vault autofill. Agent clients stay paused
              on this profile until you resume, and interrupted writes are never auto-replayed.
            </p>
          )}

          <div className="takeover-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !canTakeover}
              onClick={() => void runAction("autofill")}
            >
              <PortalIcon name="key" size={14} />
              <span>Autofill locally</span>
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !canTakeover}
              onClick={() => void runAction("resume")}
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
