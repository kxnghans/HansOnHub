import { Select } from "@hansonhub/ui";
import type {
  ClipboardEvent,
  CompositionEvent,
  FocusEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  RefObject,
  TouchEvent,
  WheelEvent,
} from "react";
import type {
  TakeoverFrameSnapshot,
  TakeoverMode,
} from "../../../types";
import { PortalIcon } from "../../Icons";
import { formatHost } from "../../../utils/workspace";
import { inputModeForRemoteType } from "../geometry";
import { compactBarrierLabel, type TakeoverConnectionState } from "../protocol";
import type { createPreviewPainter } from "../../preview-painter";

export interface TakeoverStageProps {
  stageRef: RefObject<HTMLDivElement | null>;
  cursorRef: RefObject<HTMLDivElement | null>;
  kbdProxyRef: RefObject<HTMLInputElement | null>;
  takeover: boolean;
  studioOnly: boolean;
  isWatchMode: boolean;
  handoffId?: string;
  fixedOrigin?: string | null;
  needsHost: boolean;
  sites: string[];
  destination: string;
  origin?: string;
  invalidSite: boolean;
  busy: boolean;
  canTakeover: boolean;
  canImmediateStart: boolean;
  magnified: boolean;
  trackpadMode: boolean;
  stageTransitioning: boolean;
  cursorDragging: boolean;
  virtualCursorPx: { left: number; top: number; scale: number } | null;
  tapRipple: { id: number; left: number; top: number } | null;
  visibleBarrier: NonNullable<TakeoverFrameSnapshot["barrier"]> | null;
  barrierKey: string | null;
  remoteInputType?: string;
  frame: TakeoverFrameSnapshot | null;
  connState: TakeoverConnectionState;
  error: string;
  takeoverConflict: boolean;
  displayHost: string;
  painter: ReturnType<typeof createPreviewPainter>;
  onDestinationChange: (value: string) => void;
  onStart: (opts?: { force?: boolean; mode?: TakeoverMode }) => void;
  onTuckHud: () => void;
  onViewportClick: (e: MouseEvent<HTMLDivElement>) => void;
  onViewportMouseDown?: (e: MouseEvent<HTMLDivElement>) => void;
  onViewportMouseMove?: (e: MouseEvent<HTMLDivElement>) => void;
  onViewportMouseUp?: (e: MouseEvent<HTMLDivElement>) => void;
  onViewportContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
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
}

export function TakeoverStage({
  stageRef,
  cursorRef,
  kbdProxyRef,
  takeover,
  studioOnly,
  isWatchMode,
  handoffId,
  fixedOrigin,
  needsHost,
  sites,
  destination,
  origin,
  invalidSite,
  busy,
  canTakeover,
  canImmediateStart,
  magnified,
  trackpadMode,
  stageTransitioning,
  cursorDragging,
  virtualCursorPx,
  tapRipple,
  visibleBarrier,
  barrierKey,
  remoteInputType,
  frame,
  connState,
  error,
  takeoverConflict,
  displayHost,
  painter,
  onDestinationChange,
  onStart,
  onTuckHud,
  onViewportClick,
  onViewportMouseDown,
  onViewportMouseMove,
  onViewportMouseUp,
  onViewportContextMenu,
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
}: TakeoverStageProps) {
  if (!takeover && !studioOnly && !isWatchMode && !handoffId && !fixedOrigin && (needsHost || sites.length > 1)) {
    return (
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
    );
  }

  return (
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
      onMouseDown={onViewportMouseDown}
      onMouseMove={onViewportMouseMove}
      onMouseUp={onViewportMouseUp}
      onContextMenu={onViewportContextMenu}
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
  );
}
