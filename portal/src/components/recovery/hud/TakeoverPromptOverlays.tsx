import { useState } from "react";
import type { TakeoverFrameSnapshot } from "../../../types";
import { formatHost } from "../../../utils/workspace";

export interface TakeoverPromptOverlaysProps {
  takeover: boolean;
  frame: TakeoverFrameSnapshot | null;
  onRespondDialog?: (payload: { dialogId: string; accept: boolean; promptText?: string }) => void;
  onRespondPermission?: (payload: {
    promptId: string;
    decision: "allow_once" | "remember_site" | "deny";
  }) => void;
}

export function TakeoverPromptOverlays({
  takeover,
  frame,
  onRespondDialog,
  onRespondPermission,
}: TakeoverPromptOverlaysProps) {
  const [dialogPromptText, setDialogPromptText] = useState("");
  const [dismissedDialogId, setDismissedDialogId] = useState<string | null>(null);
  const [dismissedPermId, setDismissedPermId] = useState<string | null>(null);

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

  if (activeDialog) {
    return (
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
    );
  }

  if (activePermission) {
    return (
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
    );
  }

  return null;
}
