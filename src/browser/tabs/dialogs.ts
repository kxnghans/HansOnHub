import { randomUUID } from "node:crypto";
import type { Dialog, Page } from "playwright-core";
import type { TakeoverDialogPrompt } from "@hansonhub/contracts/relay-protocol";
import type { IPolicyEvaluator } from "../../contracts";
import { normalizeTakeoverDialogType } from "../browser-permissions";
import type { OwnedClientTab } from "./types";

function findOwnerTabForPage(tabsById: Map<string, OwnedClientTab>, page: Page): OwnedClientTab | undefined {
  return [...tabsById.values()].find(
    (tab) =>
      !tab.page.isClosed() &&
      (tab.page === page || tab.interceptor.ownsPopupPage(page)),
  );
}

/**
 * Return the active unmodified JavaScript dialog prompt on `page` for live Take Over overlays.
 */
export function getActiveTakeoverDialogPromptForPage(
  tabsById: Map<string, OwnedClientTab>,
  policy: IPolicyEvaluator,
  page: Page,
): TakeoverDialogPrompt | null {
  if (page.isClosed()) return null;
  const ownerTab = findOwnerTabForPage(tabsById, page);
  if (!ownerTab?.pendingDialog) return null;
  const dialog = ownerTab.pendingDialog;
  const dialogId = ownerTab.pendingDialogId ?? `dlg_${randomUUID()}`;
  ownerTab.pendingDialogId = dialogId;
  const dialogType = normalizeTakeoverDialogType(dialog.type());
  const rawUrl = page.url();
  const origin =
    policy.normalizeOrigin(rawUrl) ??
    (() => {
      try {
        return new URL(rawUrl).origin;
      } catch {
        return rawUrl;
      }
    })();
  const defaultValue = dialogType === "prompt" ? dialog.defaultValue() : undefined;
  return {
    dialogId,
    dialogType,
    origin,
    message: dialog.message(),
    ...(defaultValue !== undefined && defaultValue !== "" ? { defaultValue } : {}),
  };
}

/**
 * Resolve the exact active Take Over JavaScript dialog matching `dialogId`.
 * Returns `false` if no dialog is pending or `dialogId` is stale.
 */
export async function resolveTakeoverDialogForPage(
  tabsById: Map<string, OwnedClientTab>,
  page: Page,
  dialogId: string,
  action: "accept" | "dismiss",
  promptText?: string,
): Promise<boolean> {
  const ownerTab = findOwnerTabForPage(tabsById, page);
  if (!ownerTab?.pendingDialog || ownerTab.pendingDialogId !== dialogId) {
    return false;
  }
  const dialog = ownerTab.pendingDialog;
  ownerTab.pendingDialog = null;
  ownerTab.pendingDialogId = null;
  ownerTab.lastHandledDialog = {
    dialogType: dialog.type(),
    message: dialog.message().slice(0, 240),
    action,
  };
  if (action === "accept") {
    await dialog.accept(promptText).catch(() => {});
  } else {
    await dialog.dismiss().catch(() => {});
  }
  return true;
}

/**
 * Create the per-tab Playwright `dialog` listener that either applies an armed rule
 * immediately or records the pending dialog for Take Over / explicit tool resolution.
 */
export function createTabDialogHandler(ownedTab: OwnedClientTab): (dialog: Dialog) => void {
  return (dialog: Dialog) => {
    if (ownedTab.armedDialog) {
      const rule = ownedTab.armedDialog;
      ownedTab.armedDialog = null;
      ownedTab.lastHandledDialog = {
        dialogType: dialog.type(),
        message: dialog.message().slice(0, 240),
        action: rule.action,
      };
      if (rule.action === "accept") {
        void dialog.accept(rule.promptText).catch(() => {});
      } else {
        void dialog.dismiss().catch(() => {});
      }
      return;
    }

    if (ownedTab.pendingDialog) {
      void ownedTab.pendingDialog.dismiss().catch(() => {});
    }
    ownedTab.pendingDialog = dialog;
    ownedTab.pendingDialogId = `dlg_${randomUUID()}`;
  };
}
