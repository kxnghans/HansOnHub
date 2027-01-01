import type { BrowserContext, Page } from "playwright-core";
import type { IStateStore } from "../../contracts";
import type { ContextPolicyCoordinator, PagePolicyInterceptor } from "../interceptor";
import { getPageTargetId } from "../launcher";
import type { BindOwnedPageParams } from "./binding";
import { makeTabKey, type OwnedClientTab, type QuarantinedTabEntry } from "./types";

export interface ReconcilePersistedTabsDeps {
  store?: IStateStore;
  tabsByKey: Map<string, OwnedClientTab>;
  tabsById: Map<string, OwnedClientTab>;
  ownerByPage: Map<Page, { profileId: string; clientId: string }>;
  quarantinedPages: WeakSet<Page>;
  quarantinedByTargetId: Map<string, QuarantinedTabEntry>;
  getOrCreateCoordinator: (
    profileId: string,
    context: BrowserContext,
    externalBrowser: boolean,
  ) => ContextPolicyCoordinator;
  createInterceptor: (
    profileId: string,
    clientId: string,
    page: Page,
    context: BrowserContext,
    coordinator: ContextPolicyCoordinator,
  ) => PagePolicyInterceptor;
  bindPage: (params: BindOwnedPageParams) => Promise<OwnedClientTab>;
  recordRecycledTab: (profileId: string, clientId: string, tabId: string) => void;
}

/**
 * Re-adopt surviving persisted agent tabs (and popups) after a daemon restart or crash so
 * active agent pages keep their ownership and CDP guards instead of being orphaned as operator tabs.
 *
 * Fail-closed guarantee: if ANY live page's CDP targetId lookup fails or re-attachment fails,
 * returns `complete: false` and NEVER deletes unmatched persisted rows so transient CDP hiccups
 * can never erase ownership or expose another client's tabs as unowned.
 */
export async function reconcilePersistedTabs(
  deps: ReconcilePersistedTabsDeps,
  profileId: string,
  context: BrowserContext,
  options?: { headless?: boolean; externalBrowser?: boolean },
): Promise<{ adopted: number; complete: boolean }> {
  const persisted = deps.store?.listAgentTabs?.({ profileId }) ?? [];
  if (persisted.length === 0) return { adopted: 0, complete: true };

  const liveByTargetId = new Map<string, Page>();
  let hadLookupFailure = false;
  for (const page of context.pages()) {
    if (page.isClosed()) continue;
    const targetId = await getPageTargetId(page).catch(() => null);
    if (targetId) {
      liveByTargetId.set(targetId, page);
    } else if (!page.isClosed()) {
      hadLookupFailure = true;
    }
  }

  const coordinator = deps.getOrCreateCoordinator(
    profileId,
    context,
    options?.externalBrowser === true,
  );
  await coordinator.ensureInstalled();

  let adopted = 0;
  let complete = !hadLookupFailure;
  const staleTabIds: string[] = [];
  const staleOwnedRows: Array<{ profileId: string; clientId: string; tabId: string }> = [];
  // Process primary tabs before popup rows so restored popups can be re-linked onto their opener's interceptor.
  const orderedPersisted = [...persisted].sort((a, b) => {
    const aPop = a.tabId.startsWith("popup:") ? 1 : 0;
    const bPop = b.tabId.startsWith("popup:") ? 1 : 0;
    return aPop - bPop;
  });

  for (const row of orderedPersisted) {
    const client = deps.store?.getClient(row.clientId);
    const page = liveByTargetId.get(row.targetId);
    if (!client || client.revokedAt !== null) {
      // HH-63: Check live targets BEFORE deleting DB rows for revoked/missing clients!
      // Surviving pages stay quarantined with preserved ownership so guarded cleanup never
      // treats them as operator-opened unowned tabs, while keeping revoked clients strictly denied.
      if (page && !page.isClosed()) {
        deps.quarantinedPages.add(page);
        deps.ownerByPage.set(page, { profileId, clientId: row.clientId });
        if (!deps.quarantinedByTargetId.has(row.targetId)) {
          deps.quarantinedByTargetId.set(row.targetId, {
            tabId: row.tabId,
            targetId: row.targetId,
            profileId,
            clientId: row.clientId,
            page,
          });
          if (typeof page.once === "function") {
            page.once("close", () => {
              deps.quarantinedByTargetId.delete(row.targetId);
              if (deps.ownerByPage.get(page)?.clientId === row.clientId) {
                deps.ownerByPage.delete(page);
              }
              const browser = page.context?.()?.browser?.();
              const timer = setTimeout(() => {
                if (browser?.isConnected() !== true) return;
                try {
                  deps.store?.deleteAgentTab?.(row.tabId);
                } catch {
                  // Ignore if store closed during teardown.
                }
              }, 25);
              timer.unref?.();
            });
          }
        }
      } else {
        staleTabIds.push(row.tabId);
      }
      continue;
    }
    if (!page || page.isClosed()) {
      // Defer pruning unmatched persisted rows until reconciliation succeeds with zero failures.
      staleTabIds.push(row.tabId);
      staleOwnedRows.push({ profileId: row.profileId, clientId: row.clientId, tabId: row.tabId });
      continue;
    }
    if (deps.ownerByPage.has(page) || deps.tabsById.has(row.tabId)) {
      continue;
    }
    const isPopupRow = row.tabId.startsWith("popup:");
    const interceptor = deps.createInterceptor(profileId, row.clientId, page, context, coordinator);
    try {
      const ownedTab = await deps.bindPage({
        tabId: row.tabId,
        targetId: row.targetId,
        profileId,
        clientId: row.clientId,
        page,
        interceptor,
        headless: options?.headless,
        persist: false,
        isPopup: isPopupRow,
      });
      const key = makeTabKey(profileId, row.clientId);
      if (!isPopupRow) {
        if (row.isActive || !deps.tabsByKey.has(key)) {
          deps.tabsByKey.set(key, ownedTab);
        }
      } else {
        // Re-link restored popup onto the owner's primary tab so `getAllowedPopups()` and `popupIndex` rediscover it.
        const ownerPrimary = deps.tabsByKey.get(key);
        if (ownerPrimary && !ownerPrimary.page.isClosed()) {
          ownerPrimary.interceptor.adoptRestoredPopup(page);
        }
      }
      adopted += 1;
    } catch {
      // Preserve persisted ownership on transient attach failure and mark reconciliation incomplete.
      complete = false;
    }
  }

  if (complete) {
    for (const stale of staleOwnedRows) {
      deps.recordRecycledTab(stale.profileId, stale.clientId, stale.tabId);
    }
    for (const staleTabId of staleTabIds) {
      deps.store?.deleteAgentTab?.(staleTabId);
    }
  }
  return { adopted, complete };
}
