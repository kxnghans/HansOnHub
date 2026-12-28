import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from "react";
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

function WatchButton({ session, compact }: { session: Session; compact?: boolean }) {
  const watch = useContext(WatchContext)!;
  const { profile, device, key } = session;
  const kind = profile.local?.browserKind ?? profile.browserKind;
  const mode = browserMode(profile);
  const label = `Watch ${profile.name} live · ${resolveBrowserIdentity(kind).label} on ${device}${mode ? " · " + mode : ""}${profile.watchHost ? " · " + profile.watchHost : ""}`;
  return (
    <button type="button" aria-haspopup="dialog" aria-label={label} title={label}
      className={compact ? "icon-btn session-icon" : "btn-watch-live"}
      onClick={() => watch.open(key)}>
      {compact ? <PortalIcon name="globe" size={20} /> : <BrowserIdentityIcon browserKind={kind} size={16} decorative />}
      {compact && profile.watchHost && (
        <SiteFavicon key={profile.watchHost} originOrHost={profile.watchHost} mode={watch.mode}
          size={13} className="session-site" fallback="none" />
      )}
      {!compact && "Watch live"}
    </button>
  );
}

export function SessionIcons() {
  const watch = useContext(WatchContext);
  const sessions = watch?.sessions.filter(s => s.profile.streamMode !== "control");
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
