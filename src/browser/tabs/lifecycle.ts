import type { Page } from "playwright-core";
import type { IStateStore } from "../../contracts";
import type { ContextPolicyCoordinator } from "../interceptor";
import { makeTabKey, type OwnedClientTab } from "./types";

export interface TabLifecycleDeps {
  tabsByKey: Map<string, OwnedClientTab>;
  tabsById: Map<string, OwnedClientTab>;
  ownerByPage: Map<Page, { profileId: string; clientId: string }>;
  listenerDisposers: WeakMap<OwnedClientTab, () => void>;
  coordinatorsByProfile: Map<string, ContextPolicyCoordinator>;
  store?: IStateStore;
}

function disposeTabListeners(deps: TabLifecycleDeps, tabs: OwnedClientTab[]): void {
  for (const tab of tabs) {
    deps.listenerDisposers.get(tab)?.();
  }
}

/**
 * Close agent pages one at a time (closing in parallel could race the keep-alive check that
 * protects the browser's last window), then detach every interceptor.
 */
async function closeAndDetachTabs(tabs: OwnedClientTab[]): Promise<void> {
  for (const tab of tabs) {
    await tab.humanActivity?.detachAll().catch(() => {});
    await tab.interceptor.closeAgentPages().catch(() => {});
  }
  await Promise.all(tabs.map((tab) => tab.interceptor.detach().catch(() => {})));
}

/**
 * Drop in-memory tab bindings after an unexpected browser/CDP disconnect WITHOUT deleting
 * persisted SQLite `agent_tabs` rows so surviving tabs can be re-adopted on reconnect.
 */
export async function releaseProfileTabsInMemory(deps: TabLifecycleDeps, profileId: string): Promise<void> {
  const matching: OwnedClientTab[] = [];
  for (const [tabId, tab] of deps.tabsById.entries()) {
    if (tab.profileId === profileId) {
      matching.push(tab);
      deps.tabsById.delete(tabId);
      deps.tabsByKey.delete(makeTabKey(profileId, tab.clientId));
      deps.ownerByPage.delete(tab.page);
    }
  }
  await Promise.all(
    matching.map(async (tab) => {
      deps.listenerDisposers.get(tab)?.();
      await tab.humanActivity?.detachAll().catch(() => {});
      await tab.interceptor.detach().catch(() => {});
    }),
  );
  const coordinator = deps.coordinatorsByProfile.get(profileId);
  if (coordinator) {
    deps.coordinatorsByProfile.delete(profileId);
    await coordinator.uninstall().catch(() => {});
  }
}

/**
 * Close all agent tabs for a single profile, then release their in-memory bindings and
 * CDP interceptors. Operator tabs and the browser process itself are left running.
 */
export async function releaseProfileTabs(deps: TabLifecycleDeps, profileId: string): Promise<void> {
  const matching: OwnedClientTab[] = [];
  for (const [tabId, tab] of deps.tabsById.entries()) {
    if (tab.profileId === profileId) {
      matching.push(tab);
      deps.tabsById.delete(tabId);
      deps.tabsByKey.delete(makeTabKey(profileId, tab.clientId));
      deps.ownerByPage.delete(tab.page);
    }
  }

  disposeTabListeners(deps, matching);
  await closeAndDetachTabs(matching);
  for (const tab of matching) {
    // Only erase durable ownership when closure is confirmed; surviving pages stay persisted for recovery.
    if (tab.page.isClosed()) {
      deps.store?.deleteAgentTab?.(tab.tabId);
    }
  }

  const coordinator = deps.coordinatorsByProfile.get(profileId);
  if (coordinator) {
    deps.coordinatorsByProfile.delete(profileId);
    await coordinator.uninstall().catch(() => {});
  }
}

/**
 * Close every agent tab and release all bindings across profiles during `detachAll()`.
 */
export async function releaseAllTabs(deps: TabLifecycleDeps): Promise<void> {
  const tabs = Array.from(deps.tabsById.values());
  deps.tabsById.clear();
  deps.tabsByKey.clear();
  deps.ownerByPage.clear();

  disposeTabListeners(deps, tabs);
  await closeAndDetachTabs(tabs);
  for (const tab of tabs) {
    // Only erase durable ownership when closure is confirmed; surviving pages stay persisted for recovery.
    if (tab.page.isClosed()) {
      deps.store?.deleteAgentTab?.(tab.tabId);
    }
  }

  const coordinators = Array.from(deps.coordinatorsByProfile.values());
  deps.coordinatorsByProfile.clear();
  await Promise.all(coordinators.map((coord) => coord.uninstall().catch(() => {})));
}

/**
 * Release in-memory bindings, listeners, human-activity trackers, interceptors, and
 * coordinators WITHOUT closing agent pages or deleting persisted `agent_tabs` rows so
 * the next daemon after an `idle_memory_recycle` restart re-adopts the exact same tabs.
 */
export async function detachAllTabsPreservingPages(deps: TabLifecycleDeps): Promise<void> {
  const tabs = Array.from(deps.tabsById.values());
  deps.tabsById.clear();
  deps.tabsByKey.clear();
  deps.ownerByPage.clear();

  disposeTabListeners(deps, tabs);
  await Promise.all(
    tabs.map(async (tab) => {
      await tab.humanActivity?.detachAll().catch(() => {});
      await tab.interceptor.detach().catch(() => {});
    }),
  );

  const coordinators = Array.from(deps.coordinatorsByProfile.values());
  deps.coordinatorsByProfile.clear();
  await Promise.all(coordinators.map((coord) => coord.uninstall().catch(() => {})));
}
