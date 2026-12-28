import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PortalAdapter, PortalProfile, PortalSnapshot } from "../types";
import { makeProfileKey } from "../utils/workspace";
import { SiteFavicon } from "./SiteFavicon";
import { BrowserIdentityIcon, PortalIcon, resolveBrowserIdentity } from "./Icons";

const Studio = lazy(() => import("./Recovery").then(({ Recovery }) => ({ default: Recovery })));

type Session = { key: string; profile: PortalProfile; device: string };

export function liveSessions(snapshot: PortalSnapshot): Session[] {
  if (snapshot.auth.requiresSignIn || snapshot.status.paused) return [];
  const online = new Map(snapshot.nodes.filter(n => n.status === "online").map(n => [n.id, n.name]));
  return snapshot.profiles.flatMap(profile => {
    const device = profile.nodeId && online.get(profile.nodeId);
    if (!device || profile.isProtected || profile.local?.unmanaged || !profile.browserRunning) return [];
    return [{ key: makeProfileKey(profile.nodeId, profile.id), profile, device }];
  });
}

const WatchContext = createContext<{ mode: PortalAdapter["mode"]; sessions: Session[]; open: (key: string) => void } | null>(null);

export function LiveSessions({ snapshot, adapter, offline, refresh, children }: {
  snapshot: PortalSnapshot;
  adapter: PortalAdapter;
  offline: boolean;
  refresh: () => void;
  children: ReactNode;
}) {
  const [key, setKey] = useState<string | null>(null);
  const sessions = adapter.takeover && !offline ? liveSessions(snapshot) : [];
  const active = sessions.find(s => s.key === key);
  // Never reconnect a previous viewer automatically after protection or connectivity changes.
  useEffect(() => {
    if (key && !active) setKey(null);
  }, [key, active]);

  return (
    <WatchContext.Provider value={{ mode: adapter.mode, sessions, open: setKey }}>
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

function WatchButton({ session, compact }: { session: Session; compact?: boolean }) {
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
      className={compact ? "icon-btn session-icon" : "btn-watch-live"}
      onClick={controlled ? undefined : () => watch.open(key)}>
      {compact && <SessionGlint profile={profile} />}
      {compact ? <PortalIcon name="globe" size={20} /> : <BrowserIdentityIcon browserKind={kind} size={16} decorative />}
      {controlled && <span className="session-control" aria-hidden="true"><PortalIcon name="hand" size={11} /></span>}
      {compact && host && (
        <SiteFavicon key={host} originOrHost={host} mode={watch.mode}
          size={13} className="session-site" fallback="none" />
      )}
      {!compact && "Watch live"}
    </button>
  );
}

export function SessionIcons() {
  const watch = useContext(WatchContext);
  const sessions = watch?.sessions;
  if (!sessions?.length) return null;
  return (
    <div className="session-icons" role="group" aria-label="Active browser sessions">
      {sessions.map(session => <WatchButton key={session.key} session={session} compact />)}
    </div>
  );
}

export function WatchLive({ profile }: { profile: PortalProfile }) {
  const session = useContext(WatchContext)?.sessions.find(s => s.key === makeProfileKey(profile.nodeId, profile.id));
  if (!session || profile.streamMode === "control") return null;
  return <WatchButton session={session} />;
}
