import type { Page } from "playwright-core";
import { HansonError, type IStateStore } from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import { summarizeNodeHealth } from "../../server/node-health";
import { restartBlockerHint } from "../internal-page-hints";
import { navigatePage } from "../page-ops";
import type { OwnedClientTab } from "../tab-manager";
import {
  extractTaskPrefix,
  isSafeRestorableTabUrl,
  prepareSystemManagementApproval,
  type CapturedOwnedTabState,
  type ModeSwitchRestoreSummary,
} from "./headless-fallback";
import {
  isExternalAttachOnlyProfile,
  resolveRunInBackgroundMode,
  runtimeGetProfileRuntimeStatus,
} from "./profile-lifecycle";
import type { RuntimeContext } from "./types";
import { isAnyUnownedHumanActiveOnContext } from "./unowned-tabs";

export async function runtimeRestoreOwnedTabsAfterModeSwitch(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  captured: readonly CapturedOwnedTabState[],
): Promise<ModeSwitchRestoreSummary> {
  const handle = ctx.launcher.getAttachedHandle(profileId);
  if (!handle || captured.length === 0) {
    return { restoredTabCount: 0, skippedTabCount: captured.length, failedTabCount: 0, tabIdMap: {} };
  }
  const storedProfile = ctx.store?.getProfile(profileId);
  let restoredTabCount = 0;
  let skippedTabCount = 0;
  let failedTabCount = 0;
  const tabIdMap: Record<string, string> = {};
  let activeRestored: OwnedClientTab | null = null;
  let firstRestored: OwnedClientTab | null = null;

  for (const item of captured) {
    if (!isSafeRestorableTabUrl(item.url) || !ctx.policy.evaluateNavigation(clientId, profileId, item.url).allowed) {
      skippedTabCount += 1;
      continue;
    }
    let tab: OwnedClientTab | null = null;
    try {
      tab = await ctx.tabs.openTab(profileId, clientId, handle.context, {
        headless: handle.state.headless,
        externalBrowser: isExternalAttachOnlyProfile(storedProfile),
        activate: item.isActive,
        taskPrefixOverride: item.taskPrefixOverride,
      });
      await navigatePage({ tab, policy: ctx.policy, url: item.url });
      const liveUrl = tab.page.url();
      if (tab.page.isClosed() || !ctx.policy.evaluateNavigation(clientId, profileId, liveUrl).allowed) {
        await ctx.tabs.closeOwnedTab(tab).catch(() => {});
        skippedTabCount += 1;
        continue;
      }
      tabIdMap[item.oldTabId] = tab.tabId;
      restoredTabCount += 1;
      if (!firstRestored) firstRestored = tab;
      if (item.isActive) activeRestored = tab;
    } catch {
      if (tab) {
        await ctx.tabs.closeOwnedTab(tab).catch(() => {});
      }
      failedTabCount += 1;
    }
  }

  const toSelect = activeRestored ?? firstRestored;
  if (toSelect && !toSelect.page.isClosed()) {
    ctx.tabs.selectTab(toSelect);
  }

  return { restoredTabCount, skippedTabCount, failedTabCount, tabIdMap };
}

/**
 * Principle #6: Automatically return `auto` profiles that were escalated from headless -> headed
 * (either by auto-fallback or agent-initiated `restart_profile(mode: "headed")`) back to
 * background headless mode once completely idle, preserving caller-owned tabs and never
 * disturbing profiles pinned to headed (`runInBackground: "off"`).
 */
const HOLD_VISIBLE_CATEGORIES = new Set(["passkey_required", "otp_required", "human_verification"]);

async function isVisibleSessionStillNeeded(ctx: RuntimeContext, ownTabs: readonly OwnedClientTab[]): Promise<boolean> {
  const targets = ctx.takeoverSessions.profiles?.targets;
  if (targets && Array.from(targets.entries()).some(([, ref]) => !ref.target.dismissed && ownTabs.includes(ref.target.tab))) {
    return true;
  }
  for (const tab of ownTabs) {
    if (tab.page.isClosed()) continue;
    const category = await ctx.classifyVisibility?.(tab.page);
    if (category && HOLD_VISIBLE_CATEGORIES.has(category)) return true;
  }
  return false;
}

export async function runtimeSweepAutoStepDown(
  ctx: RuntimeContext,
  nowMs = Date.now(),
): Promise<string[]> {
  const steppedDown: string[] = [];
  for (const [profileId, entry] of Array.from(ctx.autoEscalatedProfiles.entries())) {
    if (nowMs - entry.lastActivityAt < ctx.autoStepDownIdleMs) continue;
    if (!ctx.isProfileIdle(profileId) || ctx.hasActiveBackgroundWork()) continue;
    if (ctx.profileRestarts.has(profileId)) continue;
    if (ctx.takeoverSessions.isActive(profileId) || ctx.getDedicatedTakeoverPage(profileId)) continue;
    if (ctx.store?.getPaused()) continue;
    const recovery = ctx.store?.recovery?.state(profileId);
    if (recovery?.paused || recovery?.pending) continue;
    if (ctx.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;

    const storedProfile = ctx.store?.getProfile(profileId);
    if (
      !storedProfile ||
      storedProfile.isProtected ||
      storedProfile.unmanaged ||
      isExternalAttachOnlyProfile(storedProfile)
    ) {
      ctx.autoEscalatedProfiles.delete(profileId);
      continue;
    }
    const controlsSnapshot = ctx.store?.controls?.read().controls;
    const scopeAllowsStepDown = (origin?: string): boolean => {
      const scoped = { clientId: entry.clientId, ...(origin ? { origin } : {}) };
      if (resolveRunInBackgroundMode(ctx.store, profileId, storedProfile, scoped) !== "auto") {
        return false;
      }
      if (controlsSnapshot) {
        const effective = resolveControls(controlsSnapshot, {
          profileId,
          clientId: entry.clientId,
          ...(origin ? { origin } : {}),
        });
        if (effective.systemManagement === "block") {
          return false;
        }
      }
      return true;
    };
    if (!scopeAllowsStepDown(entry.origin)) {
      ctx.autoEscalatedProfiles.delete(profileId);
      continue;
    }
    const handle = ctx.launcher.getAttachedHandle(profileId);
    if (!handle || handle.state.headless) {
      ctx.autoEscalatedProfiles.delete(profileId);
      continue;
    }
    if (!ctx.reconciledCompleteContexts.has(handle.context)) {
      if (!(await ctx.ensureContextReconciled(profileId, handle))) continue;
    }
    if (ctx.tabs.hasOtherActiveClients(profileId, entry.clientId)) continue;
    if (
      ctx.tabs.isAnyHumanActiveOnProfile(profileId) ||
      isAnyUnownedHumanActiveOnContext(ctx.unownedActivityTrackers, handle.context)
    ) {
      entry.lastActivityAt = nowMs;
      continue;
    }

    const ownTabs = ctx.tabs.ownedTabs(profileId, entry.clientId);
    const tabOriginBlocksStepDown = ownTabs.some((tab) => {
      if (tab.page.isClosed()) return false;
      const tabOrigin = ctx.policy.normalizeOrigin(tab.page.url());
      return Boolean(tabOrigin && !scopeAllowsStepDown(tabOrigin));
    });
    if (tabOriginBlocksStepDown) {
      ctx.autoEscalatedProfiles.delete(profileId);
      continue;
    }
    const activeOwn = ctx.tabs.getExistingTab(profileId, entry.clientId);
    const hasLiveOwnPopup = ownTabs.some((t) =>
      (t.interceptor?.getAllowedPopups?.() ?? []).some((p) => !p.isClosed()),
    );
    if (hasLiveOwnPopup) continue;
    // Unresolved handoffs and native passkey / OTP / human-verification stages count as active use
    // even when challengeDetected is false: keep the window visible and restart the idle clock.
    if (await isVisibleSessionStillNeeded(ctx, ownTabs)) {
      entry.lastActivityAt = nowMs;
      continue;
    }
    const ownPagesSet = new Set<Page>(ownTabs.map((t) => t.page));
    const livePages = handle.reattachedOrphanPages
      ? handle.context
          .pages()
          .filter((p) => !handle.reattachedOrphanPages!.has(p) || ctx.tabs.getPageOwner(p) !== null)
      : handle.context.pages();
    const stepDownBlocker = restartBlockerHint(livePages, ownPagesSet, handle.startupPage);
    const internalPagesMode = ctx.store?.controls
      ? resolveControls(ctx.store.controls.read().controls, { profileId, clientId: entry.clientId }).internalPages
      : "block";
    if (
      stepDownBlocker !== null &&
      !(
        internalPagesMode === "allow" &&
        (stepDownBlocker === "browser_onboarding" || stepDownBlocker === "browser_navigation_error")
      )
    ) {
      continue;
    }

    const captured: CapturedOwnedTabState[] = [];
    let hasNonRestorableTab = false;
    for (const tab of ownTabs) {
      if (tab.page.isClosed()) continue;
      const url = tab.page.url();
      if (isSafeRestorableTabUrl(url)) {
        captured.push({
          oldTabId: tab.tabId,
          url,
          isActive: activeOwn ? tab === activeOwn : captured.length === 0,
          taskPrefixOverride: extractTaskPrefix(tab.tabId),
        });
      } else if (url && url !== "about:blank") {
        hasNonRestorableTab = true;
      }
    }
    if (hasNonRestorableTab) continue;

    let releaseRestart!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseRestart = resolve;
    });
    ctx.profileRestarts.set(profileId, barrier);
    try {
      const shutdown = await ctx.stopProfileBrowserDetailed(profileId);
      if (!shutdown.exited) continue;
      const relaunched = await ctx.launchProfile(profileId, { headless: true });
      if (relaunched.headless) {
        ctx.autoEscalatedProfiles.delete(profileId);
        if (captured.length > 0) {
          await runtimeRestoreOwnedTabsAfterModeSwitch(ctx, entry.clientId, profileId, captured);
        }
        ctx.store?.appendAudit({
          clientId: entry.clientId,
          profileId,
          action: "browser.auto_headless_stepdown",
          decision: "allow",
          reasonCode: "AUTO_IDLE_STEPDOWN",
        });
        steppedDown.push(profileId);
      }
    } catch {
      // Non-fatal: keep profile usable and retry on the next idle window if still eligible.
    } finally {
      if (ctx.profileRestarts.get(profileId) === barrier) {
        ctx.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  }
  return steppedDown;
}

/**
 * Two-tier managed browser hygiene:
 * - Tier 1: Prune extra unowned `about:blank` starter/residue tabs on managed profiles while keeping active tabs untouched.
 * - Tier 2: After `idleBrowserShutdownMs` of complete inactivity (0 ops, 0 Watch/Take Over viewers, 0 pending challenges,
 *   0 human activity), cleanly flush cookies and hibernate managed Chromium processes. Never touches attached everyday
 *   browsers (`unmanaged` / external attach) or `Protected` profiles.
 */
export async function runtimeSweepIdleBrowsers(
  ctx: RuntimeContext,
  nowMs = Date.now(),
): Promise<{ hibernated: string[]; prunedBlankTabs: number }> {
  const hibernated: string[] = [];
  let prunedBlankTabs = 0;
  const attachedIds =
    typeof ctx.launcher.listAttachedProfileIds === "function"
      ? ctx.launcher.listAttachedProfileIds()
      : [];
  for (let i = 0; i < attachedIds.length; i += 1) {
    const profileId = attachedIds[i]!;
    if (!ctx.isProfileIdle(profileId) || ctx.hasActiveBackgroundWork()) continue;
    if (ctx.profileRestarts.has(profileId)) continue;
    if (ctx.takeoverSessions.isActive(profileId) || ctx.getDedicatedTakeoverPage(profileId)) continue;
    if (ctx.store?.getPaused()) continue;
    const recovery = ctx.store?.recovery?.state(profileId);
    if (recovery?.paused || recovery?.pending) continue;
    if (ctx.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;

    const storedProfile = ctx.store?.getProfile(profileId);
    if (
      !storedProfile ||
      storedProfile.isProtected ||
      storedProfile.unmanaged ||
      isExternalAttachOnlyProfile(storedProfile)
    ) {
      continue;
    }
    const handle = ctx.launcher.getAttachedHandle(profileId);
    if (!handle) continue;
    const getLatestHumanEventAt = (): number => {
      let latest = ctx.tabs.getLastHumanEventAtOnProfile(profileId);
      for (const page of handle.context.pages()) {
        if (page.isClosed()) continue;
        const ts = ctx.unownedActivityTrackers.get(page)?.getState(page).lastHumanEventAt ?? 0;
        if (ts > latest) latest = ts;
      }
      return latest;
    };
    const humanEventBefore = getLatestHumanEventAt();
    if (humanEventBefore > (ctx.profileLastActivityAt.get(profileId) ?? 0)) {
      ctx.profileLastActivityAt.set(profileId, humanEventBefore);
    }
    if (
      ctx.tabs.isAnyHumanActiveOnProfile(profileId) ||
      isAnyUnownedHumanActiveOnContext(ctx.unownedActivityTrackers, handle.context)
    ) {
      ctx.profileLastActivityAt.set(profileId, nowMs);
      continue;
    }

    // Tier 1: Close stray unowned `about:blank` residue tabs when other pages are open.
    const pages = handle.context.pages().filter((p) => !p.isClosed());
    if (pages.length > 1) {
      let remaining = pages.length;
      for (let pIdx = 0; pIdx < pages.length && remaining > 1; pIdx += 1) {
        const page = pages[pIdx]!;
        if (page === handle.startupPage) continue;
        if (ctx.tabs.getPageOwner(page) !== null) continue;
        const url = page.url();
        if (url !== "about:blank" && url !== "") continue;
        try {
          await page.close();
          prunedBlankTabs += 1;
          remaining -= 1;
        } catch {
          // Non-fatal if page closed concurrently.
        }
      }
    }

    // Tier 2: Re-check all guards after async tab pruning before hibernating idle managed browser.
    if (ctx.idleBrowserShutdownMs <= 0) continue;
    if (!ctx.isProfileIdle(profileId) || ctx.hasActiveBackgroundWork()) continue;
    if (ctx.profileRestarts.has(profileId)) continue;
    if (ctx.takeoverSessions.isActive(profileId) || ctx.getDedicatedTakeoverPage(profileId)) continue;
    if (ctx.store?.getPaused()) continue;
    const freshRecovery = ctx.store?.recovery?.state(profileId);
    if (freshRecovery?.paused || freshRecovery?.pending) continue;
    if (ctx.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;
    const freshProfile = ctx.store?.getProfile(profileId);
    if (
      !freshProfile ||
      freshProfile.isProtected ||
      freshProfile.unmanaged ||
      isExternalAttachOnlyProfile(freshProfile)
    ) {
      continue;
    }
    if (
      ctx.tabs.isAnyHumanActiveOnProfile(profileId) ||
      isAnyUnownedHumanActiveOnContext(ctx.unownedActivityTrackers, handle.context)
    ) {
      ctx.profileLastActivityAt.set(profileId, nowMs);
      continue;
    }
    const startedAtMs = Date.parse(handle.state.startedAt);
    const lastHumanAt = getLatestHumanEventAt();
    const recordedActivity = ctx.profileLastActivityAt.get(profileId) ?? 0;
    const baseActivity =
      recordedActivity > 0 ? recordedActivity : Number.isFinite(startedAtMs) ? startedAtMs : 0;
    const effectiveLastActivityAt = Math.max(baseActivity, lastHumanAt);
    if (effectiveLastActivityAt === 0 || nowMs - effectiveLastActivityAt < ctx.idleBrowserShutdownMs) {
      continue;
    }

    const livePages = handle.context.pages().filter((p) => !p.isClosed());
    const ownedPages = new Set<Page>();
    let hasLiveOwnedPopup = false;
    for (const page of livePages) {
      const owner = ctx.tabs.getPageOwner(page);
      if (owner) {
        ownedPages.add(page);
        const tab = ctx.tabs.ownedTabs(profileId, owner.clientId).find((t) => t.page === page);
        if (tab && (tab.interceptor?.getAllowedPopups?.() ?? []).some((popup) => !popup.isClosed())) {
          hasLiveOwnedPopup = true;
        }
      }
    }
    if (hasLiveOwnedPopup) continue;
    const checkPages = handle.reattachedOrphanPages
      ? livePages.filter((p) => !handle.reattachedOrphanPages!.has(p) || ctx.tabs.getPageOwner(p) !== null)
      : livePages;
    if (!handle.state.headless && restartBlockerHint(checkPages, ownedPages, handle.startupPage) !== null) {
      continue;
    }

    let releaseRestart!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseRestart = resolve;
    });
    ctx.profileRestarts.set(profileId, barrier);
    try {
      const shutdown = await ctx.stopProfileBrowserDetailed(profileId, { preserveDurableTabs: true });
      if (shutdown.exited) {
        ctx.store?.appendAudit({
          profileId,
          action: "browser.auto_idle_hibernate",
          decision: "allow",
          reasonCode: "AUTO_IDLE_HIBERNATE",
        });
        hibernated.push(profileId);
      }
    } catch {
      // Non-fatal: retry on next idle sweep.
    } finally {
      if (ctx.profileRestarts.get(profileId) === barrier) {
        ctx.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  }
  return { hibernated, prunedBlankTabs };
}

export function runtimeAssertProfileIdleForManagement(
  ctx: RuntimeContext,
  id: string,
  recoveryOnly = false,
): void {
  if (ctx.store?.getPaused()) {
    throw new HansonError("PROFILE_PAUSED", "Hub paused.", { reasonCode: "NODES_PAUSED" });
  }
  if (ctx.store?.getProfile(id)?.isProtected) {
    throw new HansonError("FORBIDDEN", "Protected profile.");
  }
  const mode = ctx.takeoverSessions.getMode(id);
  if (mode === "control" || (!recoveryOnly && mode !== "watch" && ctx.getDedicatedTakeoverPage(id))) {
    throw new HansonError("PROFILE_PAUSED", "The operator is controlling this browser. Wait for handback.", {
      reasonCode: "TAKEOVER_ACTIVE",
      profileId: id,
    });
  }
  const context = ctx.launcher.getAttachedHandle(id)?.context;
  if (
    ctx.tabs.isAnyHumanActiveOnProfile(id) ||
    (context && isAnyUnownedHumanActiveOnContext(ctx.unownedActivityTrackers, context))
  ) {
    throw new HansonError("HUMAN_ACTIVE", "The operator is using this browser. Wait until input stops.");
  }
  if (ctx.store?.recovery?.isInFlight(id)) {
    throw new HansonError("UNKNOWN_OUTCOME", "A browser write is still in progress. Wait and inspect the page.");
  }
}

export function runtimeAcknowledgeInterruption(
  ctx: RuntimeContext,
  clientId: string,
  id: string,
  opId: string,
): void {
  ctx.assertTakeoverAllowed(id);
  runtimeAssertProfileIdleForManagement(ctx, id, true);
  const recovery = ctx.store?.recovery;
  const state = recovery?.state(id);
  const legacy = state?.pending === opId && state.owner === clientId;
  if (
    !recovery ||
    (!legacy && !recovery.listFencedOps(id).some((op) => op.clientId === clientId && op.opId === opId))
  ) {
    throw new HansonError("SESSION_EXPIRED", "No matching interrupted action for this client.");
  }
  prepareSystemManagementApproval(
    { store: ctx.store, authChallenges: ctx.authChallenges },
    id,
    clientId,
    "acknowledge",
    opId,
  )();
  if (legacy) {
    recovery.settleInterruption(id, opId);
    recovery.releasePause(id);
  } else {
    recovery.ackFencedOp(id, opId);
  }
  ctx.onPendingRequestCreated();
}

export async function runtimeRecoverProfileForClient(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
): Promise<{
  profileId: string;
  mode: "recovered";
  headless: boolean | null;
  restarted: false;
  message: string;
  healed: string[];
}> {
  const safeId = ctx.canonicalTabProfileId(profileId);
  if (ctx.store?.getPaused()) {
    throw new HansonError(
      "PROFILE_PAUSED",
      "All HansOnHub nodes are currently paused by the operator.",
      { reasonCode: "NODES_PAUSED", profileId: safeId },
    );
  }
  const profile = ctx.store?.getProfile(safeId);
  if (!profile) {
    throw new HansonError("PROFILE_NOT_FOUND", `Profile "${safeId}" not found.`);
  }
  if (profile.isProtected) {
    throw new HansonError("FORBIDDEN", `Profile "${safeId}" is Protected and cannot be self-recovered by an agent.`);
  }

  const healed: string[] = [];
  // 1. Actively expire any idle-timed-out remote takeover sessions first.
  const expired = ctx.takeoverSessions.sweepExpiredSessions();
  if (expired.includes(safeId)) {
    healed.push("expired_takeover_session");
  }

  runtimeAssertProfileIdleForManagement(ctx, safeId, true);
  const recovery = ctx.store?.recovery;
  const interrupted = recovery?.state(safeId).pending;
  const consumeApproval = prepareSystemManagementApproval(
    { store: ctx.store, authChallenges: ctx.authChallenges },
    safeId,
    clientId,
    "recover",
  );
  consumeApproval();
  if (recovery?.releasePause(safeId)) {
    healed.push("orphaned_pause");
    ctx.store?.appendAudit({
      clientId,
      profileId: safeId,
      action: "mcp.profile.recover_pause",
      origin: null,
      decision: "allow",
      reasonCode: "ORPHANED_PAUSE_CLEARED",
    });
    ctx.onPendingRequestCreated();
  }

  // Clean stale Chromium profile locks (never touches running browsers) and reset transient sign-in breaker.
  try {
    const cleaned = await ctx.launcher.cleanupStaleLocks();
    if (cleaned.cleanedProfileIds.includes(safeId)) {
      healed.push("stale_browser_lock");
    }
  } catch {
    // Best-effort lock hygiene.
  }
  if (ctx.signInBreaker.reset(safeId)) healed.push("sign_in_breaker");

  const status = await runtimeGetProfileRuntimeStatus(ctx, safeId);
  return {
    profileId: safeId,
    mode: "recovered",
    headless: status.runtime?.headless ?? null,
    restarted: false,
    healed,
    message: interrupted
      ? "Profile recovered. Inspect the live site with read_page before continuing. Do not repeat the interrupted write."
      : healed.length > 0
        ? `Recovered profile "${safeId}" (${healed.join(", ")}). Ready for normal tool calls.`
        : `Profile "${safeId}" is already healthy.`,
  };
}

export function getRecentMaintenanceEntry(
  store: IStateStore | undefined,
  maxAgeMs: number,
): { event: "idle_memory_recycle" | "idle_update_restart"; tsMs: number } | null {
  if (!store || typeof store.listAudit !== "function") {
    return null;
  }
  const rows = store.listAudit(25);
  const event = summarizeNodeHealth(undefined, rows).latestMaintenance;
  if (!event) {
    return null;
  }
  const targetAction =
    event === "idle_memory_recycle" ? "daemon.watchdog.restart" : "daemon.autoupdate.restart";
  const match = rows.find(
    (row) =>
      row.clientId === null &&
      row.profileId === null &&
      row.origin === null &&
      row.action === targetAction,
  );
  if (!match) {
    return null;
  }
  const tsMs = Date.parse(match.ts);
  if (!Number.isFinite(tsMs) || Date.now() - tsMs > maxAgeMs) {
    return null;
  }
  return { event, tsMs };
}

export function getRecentMaintenanceEvent(
  store: IStateStore | undefined,
  maxAgeMs = 15 * 60_000,
): "idle_memory_recycle" | "idle_update_restart" | null {
  return getRecentMaintenanceEntry(store, maxAgeMs)?.event ?? null;
}

export function hasClientActivitySince(
  store: IStateStore | undefined,
  profileId: string,
  clientId: string,
  sinceMs: number,
): boolean {
  if (!store) {
    return false;
  }
  if (typeof store.listAgentTabs === "function") {
    const rows = store.listAgentTabs({ profileId, clientId });
    if (rows.some((row) => Date.parse(row.updatedAt) > sinceMs)) {
      return true;
    }
  }
  if (typeof store.listAudit === "function") {
    const rows = store.listAudit(25);
    for (const row of rows) {
      const rowTs = Date.parse(row.ts);
      if (Number.isFinite(rowTs) && rowTs < sinceMs) {
        break;
      }
      if (
        row.clientId === null &&
        row.profileId === null &&
        row.origin === null &&
        (row.action === "daemon.watchdog.restart" || row.action === "daemon.autoupdate.restart")
      ) {
        break;
      }
      if (row.clientId === clientId && row.profileId === profileId) {
        return true;
      }
    }
  }
  return false;
}
