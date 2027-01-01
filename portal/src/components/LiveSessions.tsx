import { createPortal } from "react-dom";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PortalAdapter, PortalProfile, PortalSnapshot, TakeoverMode } from "../types";
import { makeProfileKey } from "../utils/workspace";
import { SiteFavicon } from "./SiteFavicon";
import { BrowserIdentityIcon, PortalIcon, resolveBrowserIdentity } from "./Icons";

const Studio = lazy(() => import("./Recovery").then(({ Recovery }) => ({ default: Recovery })));

type Session = { key: string; profile: PortalProfile; device: string };

export function sessionAvailability(snapshot: PortalSnapshot, offline = false, takeover = true) {
  const sessions: Session[] = [];
  const unavailable: { key: string; name: string; reason: string }[] = [];
  const nodes = new Map(snapshot.nodes.map(node => [node.id, node]));
  for (const profile of snapshot.profiles) {
    if (!profile.browserRunning && !profile.lastReportedRunning && !profile.streamMode && !profile.watchHost && !profile.tabCount) continue;
    const node = profile.nodeId ? nodes.get(profile.nodeId) : undefined;
    const key = makeProfileKey(profile.nodeId, profile.id);
    const reason = snapshot.auth.requiresSignIn ? "Sign in to watch"
      : offline ? "Portal disconnected"
      : snapshot.status.paused ? "Hub paused"
      : node?.status === "paused" ? "Device paused"
      : !node || node.status !== "online" ? "Device offline"
      : profile.isProtected ? "Protected profile"
      : profile.local?.unmanaged ? "Unmanaged browser"
      : !profile.browserRunning ? "Browser not running"
      : !takeover ? "Live view unavailable" : null;
    if (reason) unavailable.push({ key, name: profile.name, reason });
    else if (node) sessions.push({ key, profile, device: node.name });
  }
  return { sessions, unavailable };
}

const WatchContext = createContext<(ReturnType<typeof sessionAvailability> & {
  mode: PortalAdapter["mode"];
  recentlyStopped: ReadonlySet<string>;
  close: (profile: PortalProfile, targetId: string) => void;
  open: (key: string, initialMode?: TakeoverMode) => void;
}) | null>(null);

const RECENT_STOP_GRACE_MS = 8_000;

export function LiveSessions({ snapshot, adapter, offline, refresh, children }: {
  snapshot: PortalSnapshot;
  adapter: PortalAdapter;
  offline: boolean;
  refresh: () => void;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<{ key: string; mode: TakeoverMode } | null>(null);
  const [stoppedKeys, setStoppedKeys] = useState<Record<string, number>>({});
  const { sessions, unavailable } = sessionAvailability(snapshot, offline, Boolean(adapter.takeover));
  const active = selected ? sessions.find(s => s.key === selected.key) : undefined;
  // Never reconnect a previous viewer automatically after protection or connectivity changes.
  useEffect(() => {
    if (selected && !active) setSelected(null);
  }, [selected, active]);

  // Clear optimistic stopped markers once the backend snapshot catches up or the grace window expires.
  useEffect(() => {
    const entries = Object.entries(stoppedKeys);
    if (!entries.length) return;
    const now = Date.now();
    const byKey = new Map(sessions.map((s) => [s.key, s]));
    let changed = false;
    let soonestExpiry = Infinity;
    const next: Record<string, number> = {};
    for (const [k, ts] of entries) {
      const s = byKey.get(k);
      const remaining = RECENT_STOP_GRACE_MS - (now - ts);
      if (!s || s.profile.streamMode !== "control" || remaining <= 0) {
        changed = true;
      } else {
        next[k] = ts;
        if (remaining < soonestExpiry) soonestExpiry = remaining;
      }
    }
    if (changed) {
      setStoppedKeys(next);
      return;
    }
    if (Number.isFinite(soonestExpiry)) {
      const timer = window.setTimeout(() => {
        setStoppedKeys((prev) => {
          const cutoff = Date.now() - RECENT_STOP_GRACE_MS;
          let pruned = false;
          const kept: Record<string, number> = {};
          for (const [k, ts] of Object.entries(prev)) {
            if (ts > cutoff) kept[k] = ts;
            else pruned = true;
          }
          return pruned ? kept : prev;
        });
      }, Math.max(50, soonestExpiry));
      return () => window.clearTimeout(timer);
    }
  }, [stoppedKeys, sessions]);

  const openSession = useCallback((key: string, initialMode: TakeoverMode = "watch") => {
    setStoppedKeys((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSelected({ key, mode: initialMode });
  }, []);

  const recentlyStopped = new Set(Object.keys(stoppedKeys));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  async function act(profile: PortalProfile, targetId: string, action: "close_session" | "ack_fence") {
    if (!adapter.takeover || busy) return;
    setBusy(targetId);
    setError("");
    try {
      await adapter.takeover(profile.id, action, { nodeId: profile.nodeId, targetId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update session.");
    } finally {
      setBusy(null);
      refresh();
    }
  }

  return (
    <WatchContext.Provider value={{ mode: adapter.mode, sessions, unavailable, recentlyStopped, open: openSession,
      close: (profile, pageId) => void act(profile, pageId, "close_session") }}>
      {error && <div role="alert" className="toast-bar">{error}<button type="button" onClick={() => setError("")}>Dismiss</button></div>}
      {snapshot.profiles.flatMap(profile => profile.runtimeState?.fencedOps.map(op => (
        <div className="session-review" key={makeProfileKey(profile.nodeId, profile.id) + op.opId}>
          <strong>Review interrupted {op.action ?? "write"} · {profile.name}</strong>
          <span>{op.origin} · {new Date(op.recordedAt).toLocaleString()}</span>
          <span>Check the site first. Clearing this notice won’t repeat the action.</span>
          <button type="button" className="btn-ghost" disabled={offline || !adapter.takeover || !!busy}
            onClick={() => void act(profile, op.opId, "ack_fence")}>Confirm and clear</button>
        </div>
      )) ?? [])}
      {children}
      {active && selected && (
        <Suspense fallback={<div role="status" className="toast-bar">Opening live view…</div>}>
          <Studio key={active.key} studioOnly initialMode={selected.mode}
            claimControl={selected.mode === "control"} adapter={adapter}
            clients={snapshot.clients} nodes={snapshot.nodes} policies={snapshot.policies}
            profiles={[active.profile]} focus={active.profile.id} refresh={refresh}
            onStudioClose={() => {
              const closedKey = active.key;
              if (selected?.mode === "control" && !active.profile.runtimeState?.watchers.length) {
                setStoppedKeys((prev) => ({ ...prev, [closedKey]: Date.now() }));
              }
              setSelected(null);
              refresh();
            }} />
        </Suspense>
      )}
    </WatchContext.Provider>
  );
}

export function browserMode(profile: PortalProfile) {
  if (!profile.browserRunning || typeof profile.headless !== "boolean") return null;
  return profile.headless ? "Headless" : "Headed";
}

function SessionGlint({ profile }: { profile: PortalProfile }) {
  const { watchHost, streamMode, tabCount } = profile;
  const previous = useRef({ watchHost, streamMode, tabCount });
  const arc = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const last = previous.current;
    previous.current = { watchHost, streamMode, tabCount };
    const changedSite = watchHost && last.watchHost && watchHost !== last.watchHost;
    const openedTab = tabCount != null && last.tabCount != null && tabCount > last.tabCount;
    const startedStream = streamMode && streamMode !== last.streamMode;
    if (!changedSite && !openedTab && !startedStream) return;
    if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = arc.current?.animate?.([
      { transform: "rotate(35deg)", opacity: 0 },
      { opacity: 1, offset: 0.32 },
      { transform: "rotate(305deg)", opacity: 0 },
    ], { duration: 680, easing: "ease-out" });
    // A newer snapshot or unmount can cancel the effect before it finishes.
    void animation?.finished.catch(() => {});
    return () => animation?.cancel();
  }, [watchHost, streamMode, tabCount]);
  return <span className="session-glint" aria-hidden="true" ref={arc} />;
}

function SessionSparks({ avoidTopRight }: { avoidTopRight: boolean }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const avoidRef = useRef(avoidTopRight);
  avoidRef.current = avoidTopRight;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof Element === "undefined" || typeof Element.prototype.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    // Pooled WAAPI micro-sparks (Dispatch pattern): zero per-burst DOM churn, pure GPU transform/opacity,
    // and automatic pause whenever the document is hidden.
    const pool = Array.from({ length: 5 }, () => {
      const node = document.createElement("span");
      node.className = "session-spark";
      node.dataset.kind = "bolt";
      node.dataset.tone = "accent";
      host.appendChild(node);
      return { node, anim: null as Animation | null, busy: false };
    });

    let alive = true;
    let lastAngle = Math.random() * Math.PI * 2;
    const timers = new Set<number>();

    const trackTimeout = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (alive) fn();
      }, ms);
      timers.add(id);
    };

    const pickAngle = () => {
      // Sample around the full 360° globe rim while lightly avoiding the top-right favicon wedge.
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const angle = Math.random() * Math.PI * 2 - Math.PI;
        const inFaviconWedge = avoidRef.current && angle > -1.25 && angle < -0.12;
        if (!inFaviconWedge && Math.abs(angle - lastAngle) > 0.55) {
          lastAngle = angle;
          return angle;
        }
      }
      lastAngle = (lastAngle + 1.7 + Math.random() * 1.1) % (Math.PI * 2) - Math.PI;
      return lastAngle;
    };

    const emitOne = () => {
      if (!alive || document.hidden) return;
      const slot = pool.find((entry) => !entry.busy);
      if (!slot) return;

      const angle = pickAngle();
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rimR = 10.2 + Math.random() * 1.1;
      const roll = Math.random();
      const kind = roll < 0.48 ? "bolt" : roll < 0.78 ? "star" : "ember";
      const toneRoll = Math.random();
      const tone = toneRoll < 0.55 ? "accent" : toneRoll < 0.85 ? "good" : "ink";

      slot.node.dataset.kind = kind;
      slot.node.dataset.tone = tone;
      slot.busy = true;

      const sx = cos * rimR;
      const sy = sin * rimR;
      const radialDeg = (angle * 180) / Math.PI + 90;

      let keyframes: Keyframe[];
      let duration: number;
      if (kind === "bolt") {
        // Quick jagged electric discharge hugging the globe rim with authentic double-flicker.
        const jitter = (Math.random() - 0.5) * 28;
        const rot = radialDeg + jitter;
        const drift = 2.6 + Math.random() * 2.4;
        const mx = cos * (rimR + drift * 0.55);
        const my = sin * (rimR + drift * 0.55);
        const ex = cos * (rimR + drift);
        const ey = sin * (rimR + drift);
        duration = 260 + Math.random() * 190;
        keyframes = [
          { transform: `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) rotate(${rot.toFixed(0)}deg) scale(0.45)`, opacity: 0 },
          { transform: `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0) rotate(${(rot + 6).toFixed(0)}deg) scale(1.05)`, opacity: 0.96, offset: 0.22 },
          { transform: `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0) rotate(${(rot - 5).toFixed(0)}deg) scale(0.75)`, opacity: 0.24, offset: 0.44 },
          { transform: `translate3d(${ex.toFixed(1)}px, ${ey.toFixed(1)}px, 0) rotate(${(rot + 4).toFixed(0)}deg) scale(1.0)`, opacity: 0.88, offset: 0.66 },
          { transform: `translate3d(${ex.toFixed(1)}px, ${ey.toFixed(1)}px, 0) rotate(${rot.toFixed(0)}deg) scale(0.3)`, opacity: 0 },
        ];
      } else {
        // Dispatch-style star glint or tangential ember drifting smoothly off the globe edge.
        const drift = 4.2 + Math.random() * 4.6;
        const tangent = (Math.random() - 0.5) * 4.4;
        const ex = cos * (rimR + drift) - sin * tangent;
        const ey = sin * (rimR + drift) + cos * tangent;
        const mx = sx + (ex - sx) * 0.36;
        const my = sy + (ey - sy) * 0.36;
        const spin = kind === "star" ? (Math.random() < 0.5 ? 1 : -1) * (28 + Math.random() * 42) : 0;
        const peak = kind === "star" ? 0.72 + Math.random() * 0.36 : 0.8 + Math.random() * 0.35;
        duration = (kind === "star" ? 640 : 480) + Math.random() * 380;
        keyframes = [
          { transform: `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(0.25) rotate(0deg)`, opacity: 0 },
          { transform: `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0) scale(${peak.toFixed(2)}) rotate(${(spin * 0.45).toFixed(0)}deg)`, opacity: 0.88, offset: 0.28 },
          { transform: `translate3d(${ex.toFixed(1)}px, ${ey.toFixed(1)}px, 0) scale(0.12) rotate(${spin.toFixed(0)}deg)`, opacity: 0 },
        ];
      }

      const anim = slot.node.animate(keyframes, {
        duration,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "none",
      });
      slot.anim = anim;
      const done = () => {
        slot.busy = false;
        slot.anim = null;
      };
      anim.onfinish = done;
      anim.oncancel = done;
    };

    const scheduleNext = (initial = false) => {
      if (!alive) return;
      const delay = initial
        ? 450 + Math.random() * 1400
        : 1350 + Math.random() * 2400;
      trackTimeout(() => {
        if (!document.hidden) {
          emitOne();
          // Occasional rapid twin crackle for natural lightning feel, followed by quiet rest.
          if (Math.random() < 0.44) {
            trackTimeout(() => emitOne(), 75 + Math.random() * 115);
          }
        }
        scheduleNext(false);
      }, delay);
    };

    scheduleNext(true);
    return () => {
      alive = false;
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
      for (const slot of pool) {
        slot.anim?.cancel();
        slot.node.remove();
      }
    };
  }, []);

  return <span className="session-live-sparks" aria-hidden="true" ref={hostRef} />;
}

function WatchButton({ session, compact }: { session: Session; compact?: boolean }) {
  const watch = useContext(WatchContext)!;
  const { profile, device, key } = session;
  const kind = profile.local?.browserKind ?? profile.browserKind;
  const mode = browserMode(profile);
  const controlled = profile.streamMode === "control" && !watch.recentlyStopped.has(key);
  const host = controlled ? undefined : profile.watchHost;
  const tabsNote = profile.tabCount && profile.tabCount > 1 ? ` · ${profile.tabCount} tabs` : "";
  const action = controlled ? `${profile.name} · Reopen Take Over` : `Watch ${profile.name} live`;
  const label = `${action}${tabsNote} · ${resolveBrowserIdentity(kind).label} on ${device}${mode ? " · " + mode : ""}${host ? " · " + host : ""}`;
  const [menu, setMenu] = useState<{ x: number; y: number; pageId?: string } | null>(null);
  const showMenu = (button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    setMenu({ x: Math.max(8, Math.min(rect.left, window.innerWidth - 214)),
      y: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - (controlled ? 172 : 120))), pageId: profile.runtimeState?.activePageId });
  };
  const longPressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenu(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const clearLongPress = () => {
    pressOriginRef.current = null;
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <span className="session-btn-wrap" style={{ position: "relative", display: "inline-flex" }}>
    <button type="button" aria-haspopup="dialog" aria-label={label} title={label}
      className={compact ? (controlled ? "icon-btn session-icon is-controlled" : "icon-btn session-icon is-live") : "btn-watch-live"}
      onContextMenu={(e) => {
        if (!compact) return;
        e.preventDefault();
        clearLongPress();
        showMenu(e.currentTarget);
      }}
      onPointerDown={(e) => {
        if (!compact || e.button !== 0) return;
        const button = e.currentTarget;
        longPressedRef.current = false;
        clearLongPress();
        pressOriginRef.current = { x: e.clientX, y: e.clientY };
        longPressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(10);
          }
          showMenu(button);
        }, 480);
      }}
      onPointerMove={(e) => {
        const start = pressOriginRef.current;
        if (!start || longPressTimerRef.current === null) return;
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
          clearLongPress();
        }
      }}
      onPointerUp={clearLongPress}
      onPointerLeave={clearLongPress}
      onPointerCancel={clearLongPress}
      onClick={event => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        if (controlled) { showMenu(event.currentTarget); return; }
        setMenu(null);
        watch.open(key, "watch");
      }}>
      <span className="session-icon-media" aria-hidden="true">
        {compact && !controlled && (
          <>
            <span className="session-live-aura" aria-hidden="true" />
            <SessionSparks avoidTopRight={Boolean(host)} />
          </>
        )}
        {compact && <SessionGlint profile={profile} />}
        {compact ? <PortalIcon name="globe" size={24} /> : <BrowserIdentityIcon browserKind={kind} size={16} decorative />}
        {controlled && <span className="session-control"><PortalIcon name="hand" size={11} /></span>}
        {compact && host && (
          <SiteFavicon key={host} originOrHost={host} mode={watch.mode}
            size={12} className="session-site" fallback="none" />
        )}
      </span>
      {!compact && (controlled ? "Open Take Over" : "Watch live")}
    </button>
    {menu && createPortal(
      <div className="session-menu-layer" onPointerDown={e => { if (e.target === e.currentTarget) setMenu(null); }}>
        <div role="group" aria-label={profile.name + " session actions"} className="session-context-menu"
          style={{ left: menu.x, top: menu.y }}>
          <button type="button" autoFocus className={controlled ? "btn-primary" : "btn-ghost"}
            onClick={() => { setMenu(null); watch.open(key, "watch"); }}>{controlled ? "Join as Watch" : "Open session"}</button>
          {controlled && <button type="button" className="btn-ghost"
            onClick={() => { setMenu(null); watch.open(key, "control"); }}>Take over control</button>}
          <button type="button" className="btn-ghost" disabled={!menu.pageId}
            title={menu.pageId ? "Close only this tab" : "Refresh or update the device to close this tab"}
            onClick={() => { setMenu(null); if (menu.pageId) watch.close(profile, menu.pageId); }}>Close session</button>
        </div>
      </div>, document.body)}
    </span>
  );
}

export function SessionIcons({ label = "Watch active sessions" }: { label?: string } = {}) {
  const watch = useContext(WatchContext);
  const sessions = watch?.sessions ?? [];
  const hasActive = sessions.length > 0;
  const [phase, setPhase] = useState<"closed" | "opening" | "open" | "closing">(hasActive ? "open" : "closed");

  useEffect(() => {
    if (hasActive) {
      if (phase === "open") return;
      if (phase === "closed") {
        setPhase("opening");
        return;
      }
      if (phase === "opening") {
        const raf = typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
          ? window.requestAnimationFrame(() => setPhase("open"))
          : null;
        if (raf === null) {
          setPhase("open");
          return;
        }
        return () => window.cancelAnimationFrame(raf);
      }
      setPhase("open");
      return;
    }
    if (phase === "open" || phase === "opening") {
      setPhase("closing");
      const timer = window.setTimeout(() => setPhase("closed"), 290);
      return () => window.clearTimeout(timer);
    }
  }, [hasActive, phase]);

  if (!watch || phase === "closed") return null;
  const isOpen = phase === "open" && hasActive;
  return (
    <div
      className={isOpen ? "session-icons-collapse is-open" : "session-icons-collapse"}
      aria-hidden={!hasActive || undefined}
    >
      <div className="session-icons-collapse-inner">
        <div
          className={hasActive ? "session-icons is-carousel" : "session-icons is-carousel is-closing"}
          role={hasActive ? "group" : undefined}
          aria-label={hasActive ? "Watch active browser sessions" : undefined}
        >
          <span className="session-icons-label">
            {hasActive && <span className="session-live-dot" aria-hidden="true" />}
            <span>{label}</span>
          </span>
          <div className="session-icons-list" role={hasActive ? "list" : undefined}>
            {hasActive ? (
              sessions.map(session => (
                <span key={session.key} className="session-carousel-item" role="listitem">
                  <WatchButton session={session} compact />
                </span>
              ))
            ) : (
              <span className="session-carousel-spacer" aria-hidden="true" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function WatchLive({ profile }: { profile: PortalProfile }) {
  const session = useContext(WatchContext)?.sessions.find(s => s.key === makeProfileKey(profile.nodeId, profile.id));
  if (!session) return null;
  return <WatchButton session={session} />;
}
