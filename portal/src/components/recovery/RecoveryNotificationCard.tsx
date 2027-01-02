import { useRef, useState, type ReactNode, type TouchEvent } from "react";
import type { PortalAdapter } from "../../types";
import { formatHost } from "../../utils/workspace";
import { ClientBadge } from "../ClientBadge";
import { PortalIcon } from "../Icons";
import { NotificationAge } from "../NotificationAge";
import { SiteFavicon } from "../SiteFavicon";

export interface RecoveryNotificationCardProps {
  titleLabel: string;
  clientName: string | undefined;
  contextLabel: string;
  origin: string | undefined;
  profileName: string;
  adapterMode: PortalAdapter["mode"];
  recoveryTimestamp: string | null | undefined;
  nowMs: number | undefined;
  isLiveTakeover: boolean;
  isExpired: boolean;
  isOffline: boolean;
  showDismiss: boolean;
  showQuickResume: boolean;
  busy: boolean;
  pending: string | null | undefined;
  open: boolean;
  error: string;
  onDismiss: (() => void) | undefined;
  onQuickResume: () => void;
  onTakeOver: () => void;
  children: ReactNode;
}

export function RecoveryNotificationCard({
  titleLabel,
  clientName,
  contextLabel,
  origin,
  profileName,
  adapterMode,
  recoveryTimestamp,
  nowMs,
  isLiveTakeover,
  isExpired,
  isOffline,
  showDismiss,
  showQuickResume,
  busy,
  pending,
  open,
  error,
  onDismiss,
  onQuickResume,
  onTakeOver,
  children,
}: RecoveryNotificationCardProps) {
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const cardSwipeRef = useRef<{ startX: number; startY: number; locked: "h" | "v" | null } | null>(
    null,
  );

  // Horizontal swipe-left to dismiss on touch devices (preserves vertical scrolling & live-pause guard).
  const handleCardTouchStart = (e: TouchEvent<HTMLElement>) => {
    if (!showDismiss || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    cardSwipeRef.current = { startX: t.clientX, startY: t.clientY, locked: null };
  };

  const handleCardTouchMove = (e: TouchEvent<HTMLElement>) => {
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

  const resetCardSwipe = () => {
    cardSwipeRef.current = null;
    setSwiping(false);
    setSwipeOffset(0);
  };

  const handleCardTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const swipe = cardSwipeRef.current;
    const touch = event.changedTouches[0];
    resetCardSwipe();
    if (showDismiss && swipe?.locked === "h" && touch && touch.clientX - swipe.startX <= -72) {
      onDismiss?.();
    }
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

  return (
    <div className={showDismiss ? "notif-swipe-shell" : undefined}>
      {showDismiss && swipeOffset !== 0 && (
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
        onTouchCancel={resetCardSwipe}
      >
        <div className="notif-card-top">
          <div className="needs-you-title-row">
            <strong>{titleLabel}</strong>
            {clientName ? (
              <>
                <span className="needs-you-sep" aria-hidden="true">
                  ·
                </span>
                <ClientBadge client={clientName} size="xs" />
              </>
            ) : contextLabel ? (
              <>
                <span className="needs-you-sep" aria-hidden="true">
                  ·
                </span>
                <span className="notif-context-label">{contextLabel}</span>
              </>
            ) : null}
            {isExpired && <span className="notif-state-pill is-expired">Expired</span>}
            {isOffline && <span className="notif-state-pill is-offline">Device offline</span>}
          </div>
          <div className="notif-card-top-meta">
            <NotificationAge timestamp={recoveryTimestamp} nowMs={nowMs} />
            {showDismiss && onDismiss && (
              <button
                type="button"
                className="notif-dismiss"
                aria-label={`Clear ${titleLabel.toLowerCase()} notification for ${origin ? formatHost(origin) : profileName}`}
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
                <SiteFavicon
                  originOrHost={origin}
                  mode={adapterMode}
                  size={14}
                  className="site-favicon-inline"
                />
              ) : (
                <PortalIcon name="globe" size={14} className="needs-you-url-globe" />
              )}
              <span className={origin ? "mono needs-you-site-host" : "needs-you-site-host"}>
                {origin ? formatHost(origin) : profileName}
              </span>
            </small>
          </div>
          <div className="notif-card-actions">
            {showQuickResume && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={busy}
                onClick={onQuickResume}
              >
                Resume agents
              </button>
            )}
            <button
              type="button"
              className={isExpired || isOffline ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
              disabled={isOffline}
              title={isOffline ? "Device is offline" : undefined}
              onClick={onTakeOver}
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
        {children}
      </section>
    </div>
  );
}
