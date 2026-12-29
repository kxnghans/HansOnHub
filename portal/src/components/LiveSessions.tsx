import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PortalAdapter, PortalProfile, PortalSnapshot } from "../types";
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

export function liveSessions(snapshot: PortalSnapshot): Session[] {
  return sessionAvailability(snapshot).sessions;
}

const WatchContext = createContext<(ReturnType<typeof sessionAvailability> & {
  mode: PortalAdapter["mode"]; open: (key: string) => void;
}) | null>(null);

export function LiveSessions({ snapshot, adapter, offline, refresh, children }: {
  snapshot: PortalSnapshot;
  adapter: PortalAdapter;
  offline: boolean;
  refresh: () => void;
  children: ReactNode;
}) {
  const [key, setKey] = useState<string | null>(null);
  const { sessions, unavailable } = sessionAvailability(snapshot, offline, Boolean(adapter.takeover));
  const active = sessions.find(s => s.key === key);
  // Never reconnect a previous viewer automatically after protection or connectivity changes.
  useEffect(() => {
    if (key && !active) setKey(null);
  }, [key, active]);

  return (
    <WatchContext.Provider value={{ mode: adapter.mode, sessions, unavailable, open: setKey }}>
      {children}
      {active && (
        <Suspense fallback={<div role="status" className="toast-bar">Opening live view…</div>}>
          <Studio key={active.key} studioOnly initialMode="watch" adapter={adapter}
            clients={snapshot.clients} nodes={snapshot.nodes} policies={snapshot.policies}
            profiles={[active.profile]} focus={active.profile.id} refresh={refresh}
            onStudioClose={() => setKey(null)} />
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

function WatchButton({ session, compact, showName }: { session: Session; compact?: boolean; showName?: boolean }) {
  const watch = useContext(WatchContext)!;
  const { profile, device, key } = session;
  const kind = profile.local?.browserKind ?? profile.browserKind;
  const mode = browserMode(profile);
  const controlled = profile.streamMode === "control";
  const host = controlled ? undefined : profile.watchHost;
  const action = controlled ? `${profile.name} · Take Over in progress` : `Watch ${profile.name} live`;
  const label = `${action} · ${resolveBrowserIdentity(kind).label} on ${device}${mode ? " · " + mode : ""}${host ? " · " + host : ""}`;
  return (
    <button type="button" aria-haspopup={controlled ? undefined : "dialog"} aria-label={label} title={label}
      aria-disabled={controlled || undefined}
      className={compact ? (showName ? "icon-btn session-icon is-named" : "icon-btn session-icon") : "btn-watch-live"}
      onClick={controlled ? undefined : () => watch.open(key)}>
      {compact && <SessionGlint profile={profile} />}
      <span className="session-icon-media" aria-hidden="true">
        {compact ? <PortalIcon name="globe" size={18} /> : <BrowserIdentityIcon browserKind={kind} size={16} decorative />}
        {controlled && <span className="session-control"><PortalIcon name="hand" size={11} /></span>}
        {compact && host && (
          <SiteFavicon key={host} originOrHost={host} mode={watch.mode}
            size={13} className="session-site" fallback="none" />
        )}
      </span>
      {compact && showName && (
        <span className="session-icon-copy">
          <span className="session-icon-name">{profile.name}</span>
          {host && <span className="session-icon-host mono">{host}</span>}
          <span className="session-icon-cue">{controlled ? "In control" : "Watch"}</span>
        </span>
      )}
      {!compact && "Watch live"}
    </button>
  );
}

export function SessionIcons({ label = "Live", showNames = false }: { label?: string; showNames?: boolean } = {}) {
  const watch = useContext(WatchContext);
  if (!watch) return null;
  const { sessions, unavailable } = watch;
  if (!sessions.length && !(showNames && unavailable.length)) return null;
  return (
    <div className={showNames ? "session-icons is-labeled" : "session-icons"} role="group" aria-label="Active browser sessions">
      <span className="session-icons-label">
        {sessions.length > 0 && <span className="session-live-dot" aria-hidden="true" />}
        <span>{label}</span>
      </span>
      <div className="session-icons-list">
        {sessions.map(session => <WatchButton key={session.key} session={session} compact showName={showNames} />)}
        {showNames && unavailable.map(({ key, name, reason }) => (
          <small key={key} className="session-unavailable">{name} · {reason}</small>
        ))}
      </div>
    </div>
  );
}

export function WatchLive({ profile }: { profile: PortalProfile }) {
  const session = useContext(WatchContext)?.sessions.find(s => s.key === makeProfileKey(profile.nodeId, profile.id));
  if (!session || profile.streamMode === "control") return null;
  return <WatchButton session={session} />;
}
