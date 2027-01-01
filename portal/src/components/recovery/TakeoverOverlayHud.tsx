import { useState } from "react";
import { createPortal } from "react-dom";
import type {
  ClipboardEvent,
  CSSProperties,
  CompositionEvent,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  RefObject,
  TouchEvent,
  WheelEvent,
} from "react";
import { Select } from "@hansonhub/ui";
import type {
  PortalAdapter,
  TakeoverAgentAction,
  TakeoverFrameSnapshot,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../../types";
import { TakeoverVault } from "../TakeoverVault";
import type { createPreviewPainter } from "../preview-painter";
import { PortalIcon } from "../Icons";
import { SiteFavicon } from "../SiteFavicon";
import { formatHost } from "../../utils/workspace";
import { inputModeForRemoteType } from "./geometry";
import { compactBarrierLabel, type TakeoverConnectionState } from "./protocol";

export interface TakeoverOverlayHudProps {
  open: boolean;
  overlayRef: RefObject<HTMLDivElement | null>;
  closeBtnRef: RefObject<HTMLButtonElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  cursorRef: RefObject<HTMLDivElement | null>;
  kbdProxyRef: RefObject<HTMLInputElement | null>;
  pasteFallbackRef: RefObject<HTMLInputElement | null>;
  overlayClass: string;
  overlayStyle: CSSProperties;
  fullscreen: boolean;
  isWatchMode: boolean;
  hudHidden: boolean;
  hudPinned: boolean;
  takeover: boolean;
  studioOnly: boolean;
  busy: boolean;
  switchingMode: boolean;
  stageTransitioning: boolean;
  magnified: boolean;
  fitViewport: boolean;
  trackpadMode: boolean;
  cursorDragging: boolean;
  touchKeyboardOpen: boolean;
  pasteFallbackOpen: boolean;
  pasteFallbackText: string;
  pagesExpanded: boolean;
  hasMultiplePages: boolean;
  openPages: TakeoverOpenPageSummary[];
  visibleOtherPages: TakeoverOpenPageSummary[];
  overflowPageCount: number;
  profileId: string;
  profileName: string;
  nodeId?: string;
  profilePaused: boolean;
  deviceName?: string;
  adapter: PortalAdapter;
  painter: ReturnType<typeof createPreviewPainter>;
  frame: TakeoverFrameSnapshot | null;
  origin?: string;
  displayHost: string;
  statusDotClass: string;
  currentBwLabel: string;
  connState: TakeoverConnectionState;
  error: string;
  statusNote: string;
  takeoverConflict: boolean;
  canTakeover: boolean;
  canImmediateStart: boolean;
  pending: string | null | undefined;
  handoffId?: string;
  fixedOrigin?: string | null;
  needsHost: boolean;
  sites: string[];
  destination: string;
  invalidSite: boolean;
  remoteInputType?: string;
  activeAgentAction: TakeoverAgentAction | null;
  visibleBarrier: NonNullable<TakeoverFrameSnapshot["barrier"]> | null;
  barrierKey: string | null;
  tapRipple: { id: number; left: number; top: number } | null;
  virtualCursorPx: { left: number; top: number; scale: number } | null;
  showCopyBtn: boolean;
  showPasteBtn: boolean;
  showKeyboardBtn: boolean;
  showVaultBtn: boolean;
  vaultKey: string;
  vaultOrigin: string;
  vaultOpen: boolean;
  viewerSessionId: string;
  lockId?: string;
  keyboardTarget: Promise<boolean> | null;
  onClose: () => void;
  onShowHud: () => void;
  onTuckHud: () => void;
  onToggleHud?: () => void;
  onNavigateBack?: () => void;
  onReloadPage?: () => void;
  onRespondDialog?: (payload: { dialogId: string; accept: boolean; promptText?: string }) => void;
  onRespondPermission?: (payload: {
    promptId: string;
    decision: "allow_once" | "remember_site" | "deny";
  }) => void;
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
  onDestinationChange: (value: string) => void;
  onStart: (opts?: { force?: boolean; mode?: TakeoverMode }) => void;
  onResume: (opts?: { force?: boolean }) => void;
  onSwitchMode: (mode: TakeoverMode) => void;
  onViewportClick: (e: MouseEvent<HTMLDivElement>) => void;
  onViewportTouchStart: (e: TouchEvent<HTMLDivElement>) => void;
  onViewportTouchMove: (e: TouchEvent<HTMLDivElement>) => void;
  onViewportTouchEnd: (e: TouchEvent<HTMLDivElement>) => void;
  onViewportTouchCancel: () => void;
  onViewportWheel: (e: WheelEvent<HTMLDivElement>) => void;
  onViewportKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onDismissBarrier: (key: string) => void;
  onKbdFocus: (e: FocusEvent<HTMLInputElement>) => void;
  onKbdBlur: (e: FocusEvent<HTMLInputElement>) => void;
  onKbdCompositionStart: () => void;
  onKbdCompositionEnd: (e: CompositionEvent<HTMLInputElement>) => void;
  onKbdInput: (e: FormEvent<HTMLInputElement>) => void;
  onKbdPaste: (e: ClipboardEvent<HTMLInputElement>) => void;
  onKbdKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onDismissToast: () => void;
  onPasteFallbackTextChange: (value: string) => void;
  onSubmitPasteFallback: (raw: string) => void;
  onClosePasteFallback: () => void;
  onQuickCopy: () => void;
  onQuickPaste: () => void;
  onToggleKeyboard: () => void;
  onSetTrackpadEnabled: (enabled: boolean) => void;
  onShowVault: () => void;
  onCloseVault: () => void;
  onVaultFill: (accountId: string, fillMode: "login" | "totp" | "secret", scope?: "origin" | "search") => void;
  onVaultDone: () => void;
}

export function TakeoverOverlayHud({
  open,
  overlayRef,
  closeBtnRef,
  stageRef,
  cursorRef,
  kbdProxyRef,
  pasteFallbackRef,
  overlayClass,
  overlayStyle,
  fullscreen,
  isWatchMode,
  hudHidden,
  takeover,
  studioOnly,
  busy,
  switchingMode,
  stageTransitioning,
  magnified,
  fitViewport,
  trackpadMode,
  cursorDragging,
  touchKeyboardOpen,
  pasteFallbackOpen,
  pasteFallbackText,
  pagesExpanded,
  hasMultiplePages,
  openPages,
  visibleOtherPages,
  overflowPageCount,
  profileId,
  profileName,
  nodeId,
  profilePaused,
  deviceName,
  adapter,
  painter,
  frame,
  origin,
  displayHost,
  statusDotClass,
  currentBwLabel,
  connState,
  error,
  statusNote,
  takeoverConflict,
  canTakeover,
  canImmediateStart,
  pending,
  handoffId,
  fixedOrigin,
  needsHost,
  sites,
  destination,
  invalidSite,
  remoteInputType,
  activeAgentAction,
  visibleBarrier,
  barrierKey,
  tapRipple,
  virtualCursorPx,
  showCopyBtn,
  showPasteBtn,
  showKeyboardBtn,
  showVaultBtn,
  vaultKey,
  vaultOrigin,
  vaultOpen,
  viewerSessionId,
  lockId,
  keyboardTarget,
  onClose,
  onShowHud,
  onTuckHud,
  onToggleHud,
  onNavigateBack,
  onReloadPage,
  onRespondDialog,
  onRespondPermission,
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
  onDestinationChange,
  onStart,
  onResume,
  onSwitchMode,
  onViewportClick,
  onViewportTouchStart,
  onViewportTouchMove,
  onViewportTouchEnd,
  onViewportTouchCancel,
  onViewportWheel,
  onViewportKeyDown,
  onDismissBarrier,
  onKbdFocus,
  onKbdBlur,
  onKbdCompositionStart,
  onKbdCompositionEnd,
  onKbdInput,
  onKbdPaste,
  onKbdKeyDown,
  onDismissToast,
  onPasteFallbackTextChange,
  onSubmitPasteFallback,
  onClosePasteFallback,
  onQuickCopy,
  onQuickPaste,
  onToggleKeyboard,
  onSetTrackpadEnabled,
  onShowVault,
  onCloseVault,
  onVaultFill,
  onVaultDone,
}: TakeoverOverlayHudProps) {
  const [dialogPromptText, setDialogPromptText] = useState("");
  const [dismissedDialogId, setDismissedDialogId] = useState<string | null>(null);
  const [dismissedPermId, setDismissedPermId] = useState<string | null>(null);
  if (!open || typeof document === "undefined") return null;

  const activeDialog =
    takeover && frame?.dialogPrompt && frame.dialogPrompt.dialogId !== dismissedDialogId
      ? frame.dialogPrompt
      : null;
  const activePermission =
    takeover &&
    frame?.permissionPrompt &&
    frame.permissionPrompt.promptId !== dismissedPermId
      ? frame.permissionPrompt
      : null;
  const isSuccessToast =
    !error &&
    Boolean(statusNote) &&
    /^(copied|pasted|filled|done|resumed|reloaded|saved|allowed|navigated)/i.test(
      statusNote.trim(),
    );
  const toastClass = error
    ? "takeover-toast is-error"
    : isSuccessToast
      ? "takeover-toast is-success"
      : "takeover-toast";

  return createPortal(
    <div
      ref={overlayRef}
      className={overlayClass}
      style={overlayStyle}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={isWatchMode ? `Watching ${profileName} live` : `Remote browser takeover for ${displayHost}`}
      onClick={(e) => {
        if (!fullscreen && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="takeover-shell" onClick={(e) => e.stopPropagation()}>
        {/* Single-row floating glassmorphic top HUD with inline favicon tab/popup switcher */}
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

        {/* Site picker overlay when starting manually in control mode without an origin */}
        {!takeover && !studioOnly && !isWatchMode && !handoffId && !fixedOrigin && (needsHost || sites.length > 1) ? (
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
                    onChange={(e) => onDestinationChange(e.target.value)}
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
                  onChange={(e) => onDestinationChange(e.target.value)}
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
                onClick={() => onStart()}
              >
                Open
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={stageRef}
            className={
              takeover
                ? isWatchMode
                  ? `takeover-canvas-stage is-watching${magnified ? " is-magnified" : ""}${stageTransitioning ? " is-transitioning" : ""}`
                  : `takeover-canvas-stage is-interactive${trackpadMode ? " is-trackpad" : ""}${stageTransitioning ? " is-transitioning" : ""}`
                : "takeover-canvas-stage"
            }
            tabIndex={0}
            role="application"
            aria-label={
              isWatchMode
                ? "Live read-only browser watch stream. Agents remain active. Choose Take over to interact."
                : trackpadMode
                  ? "Trackpad cursor mode. Drag to move pointer, tap to click, hold and drag to select or move, two-finger tap to right-click, two-finger drag to scroll."
                  : "Interactive remote browser viewport. Click and type to sign in. Press Escape to return to the toolbar; press Escape again to close."
            }
            onClick={onViewportClick}
            onScroll={isWatchMode && magnified ? onTuckHud : undefined}
            onTouchStart={onViewportTouchStart}
            onTouchMove={onViewportTouchMove}
            onTouchEnd={onViewportTouchEnd}
            onTouchCancel={onViewportTouchCancel}
            onWheel={onViewportWheel}
            onKeyDown={onViewportKeyDown}
          >
            {virtualCursorPx && (
              <div
                ref={cursorRef}
                className={cursorDragging ? "takeover-virtual-cursor is-dragging" : "takeover-virtual-cursor"}
                style={{ transform: `translate3d(${virtualCursorPx.left}px, ${virtualCursorPx.top}px, 0)` }}
                aria-hidden="true"
              >
                {cursorDragging && <span className="takeover-cursor-ring" />}
                <PortalIcon name="mousePointerFilled" size={19} className="takeover-cursor-arrow" />
              </div>
            )}
            {tapRipple && (
              <span
                key={tapRipple.id}
                className="takeover-tap-ripple"
                style={{ left: `${tapRipple.left}px`, top: `${tapRipple.top}px` }}
                aria-hidden="true"
              />
            )}
            {takeover && !isWatchMode && (
              <span className="takeover-stage-hint" aria-hidden="true">
                Press Esc to exit viewport
              </span>
            )}
            {takeover && visibleBarrier && (
              <div className="takeover-barrier-pill" role="status">
                <PortalIcon name="alert" size={13} />
                <span>{compactBarrierLabel(visibleBarrier)}</span>
                <button
                  type="button"
                  className="takeover-barrier-close"
                  aria-label="Dismiss notice"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (barrierKey) onDismissBarrier(barrierKey);
                  }}
                >
                  <PortalIcon name="close" size={12} />
                </button>
              </div>
            )}
            <input
              ref={kbdProxyRef}
              type="text"
              className="takeover-kbd-proxy"
              aria-label="Remote browser touch keyboard input"
              disabled={!takeover || isWatchMode}
              inputMode={inputModeForRemoteType(remoteInputType)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect={remoteInputType === "search" ? "on" : "off"}
              spellCheck={false}
              tabIndex={-1}
              onFocus={onKbdFocus}
              onBlur={onKbdBlur}
              onCompositionStart={onKbdCompositionStart}
              onCompositionEnd={onKbdCompositionEnd}
              onInput={onKbdInput}
              onPaste={onKbdPaste}
              onKeyDown={onKbdKeyDown}
            />
            {frame && connState !== "expired" && connState !== "disconnected" ? (
              <canvas ref={painter.attach} role="img" aria-label={`Remote browser view for ${displayHost}`} />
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
                  <div className="takeover-stage-actions">
                    {takeoverConflict && (
                      <button
                        type="button"
                        className="btn-primary btn-sm takeover-retry-btn"
                        disabled={!canTakeover}
                        onClick={(e) => {
                          e.stopPropagation();
                          onStart({ mode: "control", force: true });
                        }}
                      >
                        Take over here
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-sm takeover-retry-btn"
                      disabled={
                        !canTakeover ||
                        (!isWatchMode && !studioOnly && (invalidSite || (!origin && !handoffId)))
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onStart();
                      }}
                    >
                      {error || connState === "expired" || connState === "disconnected" ? "Retry" : "Start"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Live JS dialog & browser permission overlays */}
        {activeDialog && (
          <div className="takeover-prompt-layer" role="alertdialog" aria-modal="false" aria-label={`Browser ${activeDialog.dialogType} dialog`}>
            <div className="takeover-prompt-card">
              <div className="takeover-prompt-head">
                <span className="badge is-warn mono">{activeDialog.dialogType}</span>
                <span className="takeover-prompt-origin mono">{formatHost(activeDialog.origin)}</span>
              </div>
              <p className="takeover-prompt-msg">{activeDialog.message}</p>
              {activeDialog.dialogType === "prompt" && (
                <input
                  type="text"
                  className="text-input takeover-prompt-input"
                  aria-label="Dialog response text"
                  placeholder={activeDialog.defaultValue ?? "Enter value…"}
                  value={dialogPromptText}
                  onChange={(e) => setDialogPromptText(e.target.value)}
                />
              )}
              <div className="takeover-prompt-actions">
                {activeDialog.dialogType !== "alert" && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      setDismissedDialogId(activeDialog.dialogId);
                      setDialogPromptText("");
                      onRespondDialog?.({ dialogId: activeDialog.dialogId, accept: false });
                    }}
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => {
                    const value = activeDialog.dialogType === "prompt"
                      ? (dialogPromptText || activeDialog.defaultValue || "")
                      : undefined;
                    setDismissedDialogId(activeDialog.dialogId);
                    setDialogPromptText("");
                    onRespondDialog?.({
                      dialogId: activeDialog.dialogId,
                      accept: true,
                      ...(value !== undefined ? { promptText: value } : {}),
                    });
                  }}
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        )}

        {activePermission && !activeDialog && (
          <div className="takeover-prompt-layer" role="region" aria-label="Browser permission prompt">
            <div className="takeover-prompt-card">
              <div className="takeover-prompt-head">
                <span className="badge is-muted">Permission</span>
                <span className="takeover-prompt-origin mono">{formatHost(activePermission.origin)}</span>
                <span className="badge is-warn mono">{activePermission.decisionMode}</span>
              </div>
              <p className="takeover-prompt-msg">
                <strong>{formatHost(activePermission.origin)}</strong> requested{" "}
                <span className="mono">{activePermission.permission}</span>.
              </p>
              <div className="takeover-prompt-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setDismissedPermId(activePermission.promptId);
                    onRespondPermission?.({ promptId: activePermission.promptId, decision: "deny" });
                  }}
                >
                  Deny
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setDismissedPermId(activePermission.promptId);
                    onRespondPermission?.({
                      promptId: activePermission.promptId,
                      decision: "remember_site",
                    });
                  }}
                >
                  Remember for this site
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => {
                    setDismissedPermId(activePermission.promptId);
                    onRespondPermission?.({
                      promptId: activePermission.promptId,
                      decision: "allow_once",
                    });
                  }}
                >
                  Allow once
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating glass bottom dock + live agent action ticker */}
        <div className="takeover-floating-bottom" onFocusCapture={onShowHud} onPointerDownCapture={onShowHud}>
          {takeover && activeAgentAction && (
            <div className="takeover-action-ticker" role="status" aria-live="polite">
              <span className="takeover-ticker-pulse" aria-hidden="true" />
              <span className="takeover-ticker-label">{activeAgentAction.label}</span>
              {activeAgentAction.tabUrl && (
                <span className="takeover-ticker-url mono">{formatHost(activeAgentAction.tabUrl)}</span>
              )}
            </div>
          )}
          {(statusNote || error) && (
            <div
              className={toastClass}
              role={error ? "alert" : "status"}
            >
              <span className="takeover-toast-text">
                {(error || statusNote).split("|").map((part, idx) => (
                  <span key={idx} className="takeover-toast-seg">
                    {idx > 0 && <span className="takeover-toast-sep" aria-hidden="true" />}
                    <span>{part}</span>
                  </span>
                ))}
              </span>
              <button
                type="button"
                className="takeover-toast-close"
                aria-label="Dismiss notice"
                onClick={onDismissToast}
              >
                <PortalIcon name="close" size={11} />
              </button>
            </div>
          )}
          {pasteFallbackOpen && takeover && !isWatchMode && (
            <form
              className="takeover-paste-fallback"
              onSubmit={(e) => {
                e.preventDefault();
                onSubmitPasteFallback(pasteFallbackText);
              }}
            >
              <input
                ref={pasteFallbackRef}
                type="text"
                className="takeover-paste-input"
                aria-label="Paste text to send to remote browser"
                placeholder="Paste here…"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={pasteFallbackText}
                onChange={(e) => onPasteFallbackTextChange(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData("text");
                  if (pasted) {
                    e.preventDefault();
                    onSubmitPasteFallback(pasted);
                  }
                }}
              />
              <button
                type="submit"
                className="takeover-paste-submit"
                disabled={busy || !pasteFallbackText}
              >
                Send
              </button>
              <button
                type="button"
                className="takeover-paste-close"
                aria-label="Close paste input"
                onClick={onClosePasteFallback}
              >
                <PortalIcon name="close" size={14} />
              </button>
            </form>
          )}
          {isWatchMode ? (
            <div className="takeover-dock-pill is-watch-dock">
              <span className="takeover-watch-indicator">
                <span className="takeover-pill-dot is-live" aria-hidden="true" />
                <span>{activeAgentAction ? "Agent active" : "Watching"}</span>
              </span>
              <button
                type="button"
                className="takeover-dock-primary"
                aria-label="Take over browser control"
                title="Take over"
                disabled={busy || switchingMode || !takeover || !canTakeover}
                onClick={() => onSwitchMode("control")}
              >
                <PortalIcon name="takeControl" size={15} />
                <span>Take over</span>
              </button>
            </div>
          ) : (
            <div className="takeover-dock-pill is-control-dock">
              {showCopyBtn && (
                <button
                  type="button"
                  className="takeover-dock-icon-btn"
                  aria-label="Copy from remote browser"
                  title="Copy (Ctrl/Cmd+C)"
                  disabled={busy || !takeover || !canTakeover}
                  onClick={onQuickCopy}
                >
                  <PortalIcon name="copy" size={15} />
                </button>
              )}
              {showPasteBtn && (
                <button
                  type="button"
                  className={pasteFallbackOpen ? "takeover-dock-icon-btn is-active" : "takeover-dock-icon-btn"}
                  aria-label="Paste to remote browser"
                  title="Paste (Ctrl/Cmd+V)"
                  disabled={busy || !takeover || !canTakeover}
                  onClick={onQuickPaste}
                >
                  <PortalIcon name="clipboard" size={15} />
                </button>
              )}
              {showKeyboardBtn && (
                <button
                  type="button"
                  className={touchKeyboardOpen ? "takeover-dock-icon-btn is-active" : "takeover-dock-icon-btn"}
                  aria-label={touchKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                  aria-pressed={touchKeyboardOpen}
                  title={touchKeyboardOpen ? "Hide keyboard" : "Keyboard"}
                  disabled={busy || !takeover || !canTakeover}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onToggleKeyboard}
                >
                  <PortalIcon name="keyboard" size={15} />
                </button>
              )}
              <div
                className={trackpadMode ? "takeover-input-toggle is-trackpad" : "takeover-input-toggle"}
                role="group"
                aria-label="Pointer input mode"
              >
                <span className="takeover-input-thumb" aria-hidden="true" />
                <button
                  type="button"
                  className={!trackpadMode ? "takeover-input-opt is-active" : "takeover-input-opt"}
                  aria-label="Direct touch mode"
                  aria-pressed={!trackpadMode}
                  title="Direct touch"
                  disabled={busy || !takeover || !canTakeover}
                  onClick={() => onSetTrackpadEnabled(false)}
                >
                  <PortalIcon name="touchPointer" size={14} />
                </button>
                <button
                  type="button"
                  className={trackpadMode ? "takeover-input-opt is-active" : "takeover-input-opt"}
                  aria-label="Trackpad cursor mode"
                  aria-pressed={trackpadMode}
                  title="Trackpad cursor (tap click, hold drag, 2-finger right-click)"
                  disabled={busy || !takeover || !canTakeover}
                  onClick={() => onSetTrackpadEnabled(true)}
                >
                  <PortalIcon name="mousePointer" size={14} />
                </button>
              </div>
              {showVaultBtn && (
                <button
                  type="button"
                  className="takeover-dock-icon-btn"
                  aria-label="Open vaults"
                  title={vaultKey ? "Vaults" : "Vault unavailable on this page"}
                  disabled={busy || !takeover || !canTakeover || !vaultKey}
                  onClick={onShowVault}
                >
                  <PortalIcon name="key" size={15} />
                </button>
              )}
              <span className="takeover-dock-divider" aria-hidden="true" />
              {studioOnly && !profilePaused && !pending ? (
                <button
                  type="button"
                  className="takeover-dock-primary"
                  aria-label="Hand back control to agent"
                  title="Hand back to agent"
                  disabled={busy || switchingMode || !takeover || !canTakeover}
                  onClick={() => onSwitchMode("watch")}
                >
                  <PortalIcon name="handBack" size={15} />
                  <span>Hand back</span>
                </button>
              ) : (
                <>
                  {!pending && (
                    <button
                      type="button"
                      className="takeover-dock-icon-btn"
                      aria-label="Hand back control to agent"
                      title="Hand back to agent"
                      disabled={busy || switchingMode || !takeover || !canTakeover}
                      onClick={() => onSwitchMode("watch")}
                    >
                      <PortalIcon name="handBack" size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="takeover-dock-primary"
                    aria-label={pending ? "Resume agent" : "Done signing in, resume agent"}
                    disabled={busy || !takeover || !canTakeover}
                    onClick={() => onResume({ force: !pending })}
                  >
                    <PortalIcon name="check" size={15} />
                    <span>{pending ? "Resume" : "Done"}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {takeover && !isWatchMode && (vaultOpen || touchKeyboardOpen) && (
          <TakeoverVault
            key={vaultKey}
            adapter={adapter}
            profileId={profileId}
            nodeId={nodeId}
            origin={vaultOrigin}
            sessionId={viewerSessionId}
            lockId={lockId}
            keyboardTarget={keyboardTarget}
            sheetOpen={vaultOpen}
            onOpen={onShowVault}
            onClose={onCloseVault}
            onCopy={onQuickCopy}
            onPaste={onQuickPaste}
            onDone={onVaultDone}
            onFill={onVaultFill}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
