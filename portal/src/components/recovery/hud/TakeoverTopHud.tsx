import type { RefObject } from "react";
import type {
  PortalAdapter,
  TakeoverFrameSnapshot,
  TakeoverOpenPageSummary,
} from "../../../types";
import { PortalIcon } from "../../Icons";
import { SiteFavicon } from "../../SiteFavicon";
import { formatHost } from "../../../utils/workspace";

export interface TakeoverTopHudProps {
  closeBtnRef: RefObject<HTMLButtonElement | null>;
  hudHidden: boolean;
  takeover: boolean;
  isWatchMode: boolean;
  touchKeyboardOpen: boolean;
  fullscreen: boolean;
  busy: boolean;
  canTakeover: boolean;
  pagesExpanded: boolean;
  hasMultiplePages: boolean;
  openPages: TakeoverOpenPageSummary[];
  visibleOtherPages: TakeoverOpenPageSummary[];
  overflowPageCount: number;
  profileName: string;
  deviceName?: string;
  adapter: PortalAdapter;
  frame: TakeoverFrameSnapshot | null;
  origin?: string;
  displayHost: string;
  statusDotClass: string;
  statusNote: string;
  currentBwLabel: string;
  magnified: boolean;
  fitViewport: boolean;
  onClose: () => void;
  onShowHud: () => void;
  onTuckHud: () => void;
  onToggleHud?: () => void;
  onNavigateBack?: () => void;
  onReloadPage?: () => void;
  onTogglePagesExpanded: () => void;
  onClosePagesExpanded: () => void;
  onBeginTabChipHold: () => void;
  onEndTabChipHold: () => void;
  onTabChipClick: (pg: TakeoverOpenPageSummary) => void;
  onSwitchPage: (pageIndex: number) => void;
  onCycleBandwidth: () => void;
  onToggleMagnified: () => void;
  onToggleFitViewport: () => void;
  onToggleFullscreen: () => void;
}

export function TakeoverTopHud({
  closeBtnRef,
  hudHidden,
  takeover,
  isWatchMode,
  touchKeyboardOpen,
  fullscreen,
  busy,
  canTakeover,
  pagesExpanded,
  hasMultiplePages,
  openPages,
  visibleOtherPages,
  overflowPageCount,
  profileName,
  deviceName,
  adapter,
  frame,
  origin,
  displayHost,
  statusDotClass,
  statusNote,
  currentBwLabel,
  magnified,
  fitViewport,
  onClose,
  onShowHud,
  onTuckHud,
  onToggleHud,
  onNavigateBack,
  onReloadPage,
  onTogglePagesExpanded,
  onClosePagesExpanded,
  onBeginTabChipHold,
  onEndTabChipHold,
  onTabChipClick,
  onSwitchPage,
  onCycleBandwidth,
  onToggleMagnified,
  onToggleFitViewport,
  onToggleFullscreen,
}: TakeoverTopHudProps) {
  const viewerCount = Math.max(1, frame?.viewerCount ?? 1);
  return (
    <>
      {hudHidden && (
        <button
          type="button"
          className="takeover-hud-reveal"
          aria-label="Show browser controls"
          title="Show controls"
          onClick={onShowHud}
        >
          <PortalIcon name="eye" size={16} />
        </button>
      )}
      <div className="takeover-floating-top" onFocusCapture={onShowHud} onPointerDownCapture={onShowHud}>
        <button
          ref={closeBtnRef}
          type="button"
          className="takeover-glass-circle"
          aria-label="Close remote studio"
          onClick={onClose}
        >
          <PortalIcon name="close" size={16} />
        </button>

        <div className="takeover-hud-center">
          <div className={hasMultiplePages ? "takeover-glass-pill has-tabs" : "takeover-glass-pill"}>
            <button
              type="button"
              className="takeover-pill-main"
              title={frame?.url || origin || profileName}
              aria-expanded={takeover ? pagesExpanded : undefined}
              aria-haspopup={takeover ? "menu" : undefined}
              disabled={!takeover}
              onClick={() => {
                if (takeover) onTogglePagesExpanded();
              }}
            >
              <span className={statusDotClass} aria-hidden="true" />
              <SiteFavicon
                originOrHost={frame?.origin || origin || ""}
                mode={adapter.mode}
                size={14}
                className="site-favicon-inline takeover-pill-favicon"
              />
              <span className="takeover-pill-host mono">{displayHost}</span>
              {takeover && (
                <span className="takeover-pill-state">
                  {statusNote === "Reconnecting…" ? "Reconnecting…" : isWatchMode ? "Watching" : "In control"}
                </span>
              )}
              {deviceName && (
                <span className="takeover-pill-sub">{deviceName}</span>
              )}
              {takeover && (
                <PortalIcon
                  name={pagesExpanded ? "chevronUp" : "chevronDown"}
                  size={12}
                  className="takeover-pill-chevron"
                />
              )}
            </button>

            {hasMultiplePages && visibleOtherPages.length > 0 && (
              <>
                <span className="takeover-pill-divider" aria-hidden="true" />
                <div className="takeover-tab-chips" role="group" aria-label="Switch tabs and popups">
                  {visibleOtherPages.map((pg) => {
                    const hostLabel = pg.origin ? formatHost(pg.origin) : (pg.title || `Tab ${pg.index + 1}`);
                    const label = pg.isPopup ? `Popup · ${hostLabel}` : hostLabel;
                    const parts = hostLabel.split(".").filter(Boolean);
                    const siteCore = parts.length >= 2 ? parts[parts.length - 2]! : (parts[0] ?? "?");
                    const monogram = siteCore.charAt(0).toUpperCase() || "?";
                    return (
                      <button
                        key={pg.index}
                        type="button"
                        className={pg.isPopup ? "takeover-tab-chip is-popup" : "takeover-tab-chip"}
                        aria-label={isWatchMode ? `${label} (tap to view tabs)` : `Switch to ${label} (hold to expand)`}
                        title={isWatchMode ? label : `${label} — tap to switch, hold to expand`}
                        disabled={busy}
                        onPointerDown={onBeginTabChipHold}
                        onPointerUp={onEndTabChipHold}
                        onPointerLeave={onEndTabChipHold}
                        onPointerCancel={onEndTabChipHold}
                        onClick={() => onTabChipClick(pg)}
                      >
                        {adapter.mode === "cloud" ? (
                          <SiteFavicon
                            originOrHost={pg.origin || ""}
                            mode="cloud"
                            size={14}
                            className="site-favicon-inline"
                          />
                        ) : (
                          <span className="takeover-tab-monogram mono" aria-hidden="true">{monogram}</span>
                        )}
                        {pg.isPopup && <span className="takeover-tab-popup-dot" aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {overflowPageCount > 0 && (
                    <button
                      type="button"
                      className="takeover-tab-chip is-more mono"
                      aria-label={`Show ${overflowPageCount} more open tabs`}
                      onClick={onTogglePagesExpanded}
                    >
                      +{overflowPageCount}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {takeover && pagesExpanded && (
          <div className="takeover-pages-popover" role="menu" aria-label="Browser actions and open tabs">
            {!isWatchMode && (
              <div className="takeover-nav-actions" role="group" aria-label="Page navigation">
                <button
                  type="button"
                  className="takeover-nav-btn"
                  aria-label="Go back"
                  disabled={busy || !canTakeover}
                  onClick={() => {
                    onClosePagesExpanded();
                    onNavigateBack?.();
                  }}
                >
                  <PortalIcon name="arrowLeft" size={14} />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  className="takeover-nav-btn"
                  aria-label="Refresh page"
                  disabled={busy || !canTakeover}
                  onClick={() => {
                    onClosePagesExpanded();
                    onReloadPage?.();
                  }}
                >
                  <PortalIcon name="refresh" size={14} />
                  <span>Refresh</span>
                </button>
              </div>
            )}
            {hasMultiplePages && openPages.map((pg) => {
              const hostLabel = pg.origin ? formatHost(pg.origin) : (pg.title || `Tab ${pg.index + 1}`);
              return (
                <button
                  key={pg.index}
                  type="button"
                  role="menuitemradio"
                  aria-checked={pg.active}
                  className={pg.active ? "takeover-pages-row is-active" : "takeover-pages-row"}
                  disabled={busy || (isWatchMode && !pg.active)}
                  onClick={() => {
                    onClosePagesExpanded();
                    if (!pg.active && !isWatchMode) {
                      onSwitchPage(pg.index);
                    }
                  }}
                >
                  <SiteFavicon
                    originOrHost={pg.origin || ""}
                    mode={adapter.mode}
                    size={15}
                    className="site-favicon-inline"
                  />
                  <span className="takeover-pages-row-meta">
                    <span className="takeover-pages-row-host mono">{hostLabel}</span>
                    <small className="takeover-pages-row-sub">
                      {pg.isPopup ? "Popup" : "Main tab"}
                      {pg.title && pg.title !== hostLabel ? ` · ${pg.title}` : ""}
                    </small>
                  </span>
                  {pg.active && <PortalIcon name="check" size={14} className="takeover-pages-check" />}
                </button>
              );
            })}
            {isWatchMode && (
              <small className="takeover-pages-hint">Tap Take over to switch tabs</small>
            )}
          </div>
        )}

        <div className="takeover-top-actions">
          {takeover && (
            <span
              className={
                viewerCount > 1
                  ? "takeover-glass-circle takeover-viewer-badge is-multi"
                  : "takeover-glass-circle takeover-viewer-badge"
              }
              role="status"
              aria-live="polite"
              aria-label={
                viewerCount === 1
                  ? "1 device watching live"
                  : `${viewerCount} devices watching live · 60 FPS`
              }
              title={
                viewerCount === 1
                  ? "1 device watching live"
                  : `${viewerCount} devices watching live · 60 FPS enforced`
              }
            >
              <PortalIcon name={viewerCount > 1 ? "users" : "user"} size={15} />
              <span className="takeover-viewer-count mono" aria-hidden="true">
                {viewerCount}
              </span>
              <span className="takeover-sr-only">
                {viewerCount === 1
                  ? "1 device watching live"
                  : `${viewerCount} devices watching live`}
              </span>
            </span>
          )}
          {takeover && !isWatchMode && !touchKeyboardOpen && (
            <button
              type="button"
              className="takeover-glass-circle"
              aria-label={hudHidden ? "Show browser controls" : "Hide browser controls"}
              title={hudHidden ? "Show controls" : "Hide controls"}
              onClick={() => (onToggleHud ? onToggleHud() : onTuckHud())}
            >
              <PortalIcon name={hudHidden ? "eye" : "eyeOff"} size={16} />
            </button>
          )}
          {takeover && (
            <>
              <button
                type="button"
                className="takeover-glass-badge takeover-desktop-only"
                aria-label={`Stream quality: ${currentBwLabel}. Click to change.`}
                title={`Stream quality: ${currentBwLabel}`}
                onClick={onCycleBandwidth}
              >
                <PortalIcon name="signal" size={13} />
                <span>{currentBwLabel}</span>
              </button>
              {isWatchMode ? (
                <button
                  type="button"
                  className={magnified ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                  aria-label="Magnify live preview"
                  title={magnified ? "Fit preview to screen" : "Magnify preview and pan locally"}
                  aria-pressed={magnified}
                  disabled={!frame}
                  onClick={onToggleMagnified}
                >
                  <PortalIcon name="search" size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className={!fitViewport ? "takeover-glass-circle is-active" : "takeover-glass-circle"}
                  aria-label={fitViewport ? "Restore original browser size" : "Fit browser to this screen"}
                  aria-pressed={!fitViewport}
                  title={fitViewport ? "Original size" : "Fit to screen"}
                  onClick={onToggleFitViewport}
                >
                  <PortalIcon name={fitViewport ? "monitor" : "smartphone"} size={15} />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className={fullscreen ? "takeover-glass-circle takeover-expand-btn is-active" : "takeover-glass-circle takeover-expand-btn"}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            aria-pressed={fullscreen}
            title={fullscreen ? "Exit full screen" : "Full screen"}
            onClick={onToggleFullscreen}
          >
            <PortalIcon name={fullscreen ? "minimize" : "expand"} size={15} />
          </button>
        </div>
      </div>
    </>
  );
}
