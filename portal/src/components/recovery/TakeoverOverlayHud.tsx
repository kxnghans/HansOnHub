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
import type {
  PortalAdapter,
  TakeoverAgentAction,
  TakeoverFrameSnapshot,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../../types";
import { TakeoverVault } from "../TakeoverVault";
import type { createPreviewPainter } from "../preview-painter";
import type { TakeoverConnectionState } from "./protocol";
import { TakeoverTopHud } from "./hud/TakeoverTopHud";
import { TakeoverStage } from "./hud/TakeoverStage";
import { TakeoverPromptOverlays } from "./hud/TakeoverPromptOverlays";
import { TakeoverBottomDock } from "./hud/TakeoverBottomDock";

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
  moreMenuOpen?: boolean;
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
  currentBwLabel?: string;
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
  onToggleMoreMenu?: () => void;
  onCloseMoreMenu?: () => void;
  onBeginTabChipHold: () => void;
  onEndTabChipHold: () => void;
  onTabChipClick: (pg: TakeoverOpenPageSummary) => void;
  onSwitchPage: (pageIndex: number) => void;
  onCycleBandwidth?: () => void;
  onToggleMagnified: () => void;
  onToggleFitViewport: () => void;
  onToggleFullscreen: () => void;
  onDestinationChange: (value: string) => void;
  onStart: (opts?: { force?: boolean; mode?: TakeoverMode }) => void;
  onResume: (opts?: { force?: boolean }) => void;
  onSwitchMode: (mode: TakeoverMode) => void;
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
  moreMenuOpen,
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
  onToggleMoreMenu,
  onCloseMoreMenu,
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
  if (!open || typeof document === "undefined") return null;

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
        <TakeoverTopHud
          closeBtnRef={closeBtnRef}
          hudHidden={hudHidden}
          takeover={takeover}
          isWatchMode={isWatchMode}
          touchKeyboardOpen={touchKeyboardOpen}
          fullscreen={fullscreen}
          busy={busy}
          canTakeover={canTakeover}
          pagesExpanded={pagesExpanded}
          moreMenuOpen={moreMenuOpen}
          hasMultiplePages={hasMultiplePages}
          openPages={openPages}
          visibleOtherPages={visibleOtherPages}
          overflowPageCount={overflowPageCount}
          profileName={profileName}
          deviceName={deviceName}
          adapter={adapter}
          frame={frame}
          origin={origin}
          displayHost={displayHost}
          statusDotClass={statusDotClass}
          statusNote={statusNote}
          currentBwLabel={currentBwLabel}
          magnified={magnified}
          fitViewport={fitViewport}
          onClose={onClose}
          onShowHud={onShowHud}
          onTuckHud={onTuckHud}
          onToggleHud={onToggleHud}
          onNavigateBack={onNavigateBack}
          onReloadPage={onReloadPage}
          onTogglePagesExpanded={onTogglePagesExpanded}
          onClosePagesExpanded={onClosePagesExpanded}
          onToggleMoreMenu={onToggleMoreMenu}
          onCloseMoreMenu={onCloseMoreMenu}
          onBeginTabChipHold={onBeginTabChipHold}
          onEndTabChipHold={onEndTabChipHold}
          onTabChipClick={onTabChipClick}
          onSwitchPage={onSwitchPage}
          onCycleBandwidth={onCycleBandwidth}
          onToggleMagnified={onToggleMagnified}
          onToggleFitViewport={onToggleFitViewport}
          onToggleFullscreen={onToggleFullscreen}
        />

        <TakeoverStage
          stageRef={stageRef}
          cursorRef={cursorRef}
          kbdProxyRef={kbdProxyRef}
          takeover={takeover}
          studioOnly={studioOnly}
          isWatchMode={isWatchMode}
          handoffId={handoffId}
          fixedOrigin={fixedOrigin}
          needsHost={needsHost}
          sites={sites}
          destination={destination}
          origin={origin}
          invalidSite={invalidSite}
          busy={busy}
          canTakeover={canTakeover}
          canImmediateStart={canImmediateStart}
          magnified={magnified}
          trackpadMode={trackpadMode}
          stageTransitioning={stageTransitioning}
          cursorDragging={cursorDragging}
          virtualCursorPx={virtualCursorPx}
          tapRipple={tapRipple}
          visibleBarrier={visibleBarrier}
          barrierKey={barrierKey}
          remoteInputType={remoteInputType}
          frame={frame}
          connState={connState}
          error={error}
          takeoverConflict={takeoverConflict}
          displayHost={displayHost}
          painter={painter}
          onDestinationChange={onDestinationChange}
          onStart={onStart}
          onTuckHud={onTuckHud}
          onViewportClick={onViewportClick}
          onViewportMouseDown={onViewportMouseDown}
          onViewportMouseMove={onViewportMouseMove}
          onViewportMouseUp={onViewportMouseUp}
          onViewportContextMenu={onViewportContextMenu}
          onViewportTouchStart={onViewportTouchStart}
          onViewportTouchMove={onViewportTouchMove}
          onViewportTouchEnd={onViewportTouchEnd}
          onViewportTouchCancel={onViewportTouchCancel}
          onViewportWheel={onViewportWheel}
          onViewportKeyDown={onViewportKeyDown}
          onDismissBarrier={onDismissBarrier}
          onKbdFocus={onKbdFocus}
          onKbdBlur={onKbdBlur}
          onKbdCompositionStart={onKbdCompositionStart}
          onKbdCompositionEnd={onKbdCompositionEnd}
          onKbdInput={onKbdInput}
          onKbdPaste={onKbdPaste}
          onKbdKeyDown={onKbdKeyDown}
        />

        <TakeoverPromptOverlays
          takeover={takeover}
          frame={frame}
          onRespondDialog={onRespondDialog}
          onRespondPermission={onRespondPermission}
        />

        <TakeoverBottomDock
          pasteFallbackRef={pasteFallbackRef}
          takeover={takeover}
          isWatchMode={isWatchMode}
          activeAgentAction={activeAgentAction}
          error={error}
          statusNote={statusNote}
          pasteFallbackOpen={pasteFallbackOpen}
          pasteFallbackText={pasteFallbackText}
          busy={busy}
          switchingMode={switchingMode}
          canTakeover={canTakeover}
          touchKeyboardOpen={touchKeyboardOpen}
          trackpadMode={trackpadMode}
          vaultKey={vaultKey}
          studioOnly={studioOnly}
          profilePaused={profilePaused}
          pending={pending}
          onShowHud={onShowHud}
          onDismissToast={onDismissToast}
          onPasteFallbackTextChange={onPasteFallbackTextChange}
          onSubmitPasteFallback={onSubmitPasteFallback}
          onClosePasteFallback={onClosePasteFallback}
          onSwitchMode={onSwitchMode}
          onQuickCopy={onQuickCopy}
          onQuickPaste={onQuickPaste}
          onToggleKeyboard={onToggleKeyboard}
          onSetTrackpadEnabled={onSetTrackpadEnabled}
          onShowVault={onShowVault}
          onResume={onResume}
        />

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
