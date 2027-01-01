import { randomUUID } from "node:crypto";
import type { Dialog, Page } from "playwright-core";
import type { TakeoverDialogPrompt } from "@hansonhub/contracts/relay-protocol";
import type { IPolicyEvaluator } from "../../contracts";
import { normalizeTakeoverDialogType } from "../browser-permissions";
import type { OwnedClientTab } from "./types";

interface PendingExternalDialog {
  dialog: Dialog;
  dialogId: string;
}

const externalPageDialogs = new WeakMap<Page, PendingExternalDialog>();
const externalDialogListenersAttached = new WeakSet<Page>();
const dialogChangeListeners = new WeakMap<Map<string, OwnedClientTab>, (page: Page) => void>();

export function setDialogChangeListenerForTabs(
  tabsById: Map<string, OwnedClientTab>,
  listener: ((page: Page) => void) | undefined,
): void {
  if (listener) {
    dialogChangeListeners.set(tabsById, listener);
  } else {
    dialogChangeListeners.delete(tabsById);
  }
}

function findOwnerTabForPage(tabsById: Map<string, OwnedClientTab>, page: Page): OwnedClientTab | undefined {
  return [...tabsById.values()].find(
    (tab) =>
      !tab.page.isClosed() &&
      (tab.page === page || tab.interceptor.ownsPopupPage(page)),
  );
}

function buildDialogPrompt(
  policy: IPolicyEvaluator,
  page: Page,
  dialog: Dialog,
  dialogId: string,
): TakeoverDialogPrompt {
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
 * Attach an idempotent JS dialog interceptor to a dedicated takeover page (not tracked
 * as an agent `OwnedClientTab`) so modal `alert`/`confirm`/`prompt` dialogs surface in
 * the Take Over HUD instead of being auto-dismissed by Playwright.
 */
export function attachTakeoverPageDialogListener(
  tabsById: Map<string, OwnedClientTab>,
  page: Page,
  blocked?: () => boolean,
): void {
  if (page.isClosed() || externalDialogListenersAttached.has(page)) return;
  if (findOwnerTabForPage(tabsById, page)) return;
  externalDialogListenersAttached.add(page);
  page.on?.("dialog", (dialog: Dialog) => {
    if (blocked?.()) {
      void dialog.dismiss().catch(() => {});
      return;
    }
    const existing = externalPageDialogs.get(page);
    if (existing) {
      void existing.dialog.dismiss().catch(() => {});
    }
    externalPageDialogs.set(page, {
      dialog,
      dialogId: `dlg_${randomUUID()}`,
    });
    dialogChangeListeners.get(tabsById)?.(page);
  });
  page.once?.("close", () => {
    externalPageDialogs.delete(page);
  });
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
  if (ownerTab?.pendingDialog) {
    const dialogId = ownerTab.pendingDialogId ?? `dlg_${randomUUID()}`;
    ownerTab.pendingDialogId = dialogId;
    return buildDialogPrompt(policy, page, ownerTab.pendingDialog, dialogId);
  }
  const external = externalPageDialogs.get(page);
  if (!external) return null;
  return buildDialogPrompt(policy, page, external.dialog, external.dialogId);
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
  if (ownerTab?.pendingDialog && ownerTab.pendingDialogId === dialogId) {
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

  const external = externalPageDialogs.get(page);
  if (!external || external.dialogId !== dialogId) {
    return false;
  }
  externalPageDialogs.delete(page);
  if (action === "accept") {
    await external.dialog.accept(promptText).catch(() => {});
  } else {
    await external.dialog.dismiss().catch(() => {});
  }
  return true;
}

/**
 * Create the per-tab Playwright `dialog` listener that either applies an armed rule
 * immediately or records the pending dialog for Take Over / explicit tool resolution.
 */
export function createTabDialogHandler(
  ownedTab: OwnedClientTab,
  tabsById?: Map<string, OwnedClientTab>,
  policy?: IPolicyEvaluator,
): (dialog: Dialog) => void {
  return (dialog: Dialog) => {
    const origin = policy?.normalizeOrigin(ownedTab.page.url());
    const mode = policy?.evaluatePopups?.(ownedTab.clientId, ownedTab.profileId, ownedTab.page.url()).mode;
    if (mode === "block") {
      ownedTab.armedDialog = null;
      void dialog.dismiss().catch(() => {});
      return;
    }
    if (mode === "ask" || (ownedTab.armedDialog?.origin && ownedTab.armedDialog.origin !== origin)) {
      ownedTab.armedDialog = null;
    }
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
    if (tabsById) {
      dialogChangeListeners.get(tabsById)?.(ownedTab.page);
    }
  };
}
