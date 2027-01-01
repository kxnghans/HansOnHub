import type { RefObject } from "react";
import type { TakeoverAgentAction, TakeoverMode } from "../../../types";
import { PortalIcon } from "../../Icons";
import { formatHost } from "../../../utils/workspace";

export interface TakeoverBottomDockProps {
  pasteFallbackRef: RefObject<HTMLInputElement | null>;
  takeover: boolean;
  isWatchMode: boolean;
  activeAgentAction: TakeoverAgentAction | null;
  error: string;
  statusNote: string;
  pasteFallbackOpen: boolean;
  pasteFallbackText: string;
  busy: boolean;
  switchingMode: boolean;
  canTakeover: boolean;
  showCopyBtn: boolean;
  showPasteBtn: boolean;
  showKeyboardBtn: boolean;
  showVaultBtn: boolean;
  touchKeyboardOpen: boolean;
  trackpadMode: boolean;
  vaultKey: string;
  studioOnly: boolean;
  profilePaused: boolean;
  pending: string | null | undefined;
  onShowHud: () => void;
  onDismissToast: () => void;
  onPasteFallbackTextChange: (value: string) => void;
  onSubmitPasteFallback: (raw: string) => void;
  onClosePasteFallback: () => void;
  onSwitchMode: (mode: TakeoverMode) => void;
  onQuickCopy: () => void;
  onQuickPaste: () => void;
  onToggleKeyboard: () => void;
  onSetTrackpadEnabled: (enabled: boolean) => void;
  onShowVault: () => void;
  onResume: (opts?: { force?: boolean }) => void;
}

export function TakeoverBottomDock({
  pasteFallbackRef,
  takeover,
  isWatchMode,
  activeAgentAction,
  error,
  statusNote,
  pasteFallbackOpen,
  pasteFallbackText,
  busy,
  switchingMode,
  canTakeover,
  showCopyBtn,
  showPasteBtn,
  showKeyboardBtn,
  showVaultBtn,
  touchKeyboardOpen,
  trackpadMode,
  vaultKey,
  studioOnly,
  profilePaused,
  pending,
  onShowHud,
  onDismissToast,
  onPasteFallbackTextChange,
  onSubmitPasteFallback,
  onClosePasteFallback,
  onSwitchMode,
  onQuickCopy,
  onQuickPaste,
  onToggleKeyboard,
  onSetTrackpadEnabled,
  onShowVault,
  onResume,
}: TakeoverBottomDockProps) {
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

  return (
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
  );
}
