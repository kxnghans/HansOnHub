import {
  clearPassiveAndResetBreakers,
  rememberTakeoverTarget,
  removeTakeoverTargets,
  resolveBoundChallengePage,
  resolveBoundChallengeTabAndPage,
  runtimeSurfacePageAuthChallenge,
  watchPageChallenges,
} from "./auth-challenges";
import {
  runtimeAutoPromoteVisible,
  runtimeTryAutoHeadedFallback,
  type RuntimeHeadlessFallbackHost,
} from "./headless-fallback";
import { classifyVisibilityEvidence } from "./headless-fallback/detection";
import { buildVisibilityRecovery } from "./headless-fallback/recovery";
import {
  runtimeAssertProfileIdleForManagement,
  runtimeRestoreOwnedTabsAfterModeSwitch,
} from "./idle-maintenance";
import { resolveRunInBackgroundMode } from "./profile-lifecycle";
import { runtimeYieldForHumanActivity } from "./tab-operations";
import type { RuntimeContext } from "./types";
import type { RuntimeVaultChallengesHost } from "./vault-challenges";
import type { RuntimeVaultSignInHost } from "./vault-sign-in";

function buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string {
  const base = (dashboardBaseUrl ?? "http://127.0.0.1:4321").replace(/\/+$/, "");
  return `${base}/?focus=takeover:${encodeURIComponent(profileId)}`;
}

export function createVaultSignInHost(
  ctx: RuntimeContext,
  getHeadlessFallbackHost: () => RuntimeHeadlessFallbackHost,
): RuntimeVaultSignInHost {
  return {
    homeDir: ctx.homeDir,
    policy: ctx.policy,
    store: ctx.store,
    authChallenges: ctx.authChallenges,
    signInBreaker: ctx.signInBreaker,
    keepAlive: ctx.keepAlive,
    tabs: ctx.tabs,
    buildTakeoverUrl,
    clearPassiveAndResetBreakers: (id, origin, page) => clearPassiveAndResetBreakers(ctx, id, origin, page),
    enqueueClientOp: (profileId, clientId, op, opts) => ctx.enqueueClientOp(profileId, clientId, op, opts),
    rememberTakeoverTarget: (tab, page) => rememberTakeoverTarget(ctx, tab, page),
    requireExistingClientTab: (clientId, profileId, tabId) =>
      ctx.requireExistingClientTab(clientId, profileId, tabId),
    surfacePageAuthChallenge: (clientId, id, page, origin) =>
      runtimeSurfacePageAuthChallenge(ctx, clientId, id, page, origin),
    tryAutoHeadedFallback: (clientId, id, c) =>
      runtimeTryAutoHeadedFallback(getHeadlessFallbackHost(), clientId, id, c),
    autoPromoteVisible: (clientId, id, c) =>
      runtimeAutoPromoteVisible(getHeadlessFallbackHost(), clientId, id, c),
    classifyVisibility: (page) => classifyVisibilityEvidence(page),
    visibilityRecovery: (clientId, id, input) =>
      buildVisibilityRecovery(getHeadlessFallbackHost(), clientId, id, input),
    watchPageChallenges: (page) => watchPageChallenges(ctx, page),
    yieldForHumanActivity: (tab, targetPage) =>
      runtimeYieldForHumanActivity(ctx, tab, targetPage ? { targetPage } : undefined),
    onPendingRequestCreated: () => ctx.onPendingRequestCreated(),
    emitVisibilityNotice: (profileId, stage) => ctx.emitVisibilityNotice?.(profileId, stage),
  };
}

export function createVaultChallengesHost(
  ctx: RuntimeContext,
  getPublicJwk: () => JsonWebKey | null,
  setPublicJwk: (value: JsonWebKey | null) => void,
): RuntimeVaultChallengesHost {
  return {
    homeDir: ctx.homeDir,
    policy: ctx.policy,
    store: ctx.store,
    authChallenges: ctx.authChallenges,
    signInBreaker: ctx.signInBreaker,
    challengeE2ee: ctx.challengeE2ee,
    get challengeE2eePublicJwk() {
      return getPublicJwk();
    },
    set challengeE2eePublicJwk(value: JsonWebKey | null) {
      setPublicJwk(value);
    },
    keepAlive: ctx.keepAlive,
    tabs: ctx.tabs,
    buildTakeoverUrl,
    enqueueClientOp: (profileId, clientId, op, opts) => ctx.enqueueClientOp(profileId, clientId, op, opts),
    requireExistingClientTab: (clientId, profileId, tabId) =>
      ctx.requireExistingClientTab(clientId, profileId, tabId),
    resolveBoundChallengePage: (tab, pageId) => resolveBoundChallengePage(tab, pageId),
    resolveBoundChallengeTabAndPage: (clientId, id, pageId) =>
      resolveBoundChallengeTabAndPage(ctx, clientId, id, pageId),
    watchPageChallenges: (page) => watchPageChallenges(ctx, page),
    onVerificationCompleted: (page) => removeTakeoverTargets(ctx, page),
    yieldForHumanActivity: (tab, targetPage) =>
      runtimeYieldForHumanActivity(ctx, tab, targetPage ? { targetPage } : undefined),
    onPendingRequestCreated: () => ctx.onPendingRequestCreated(),
  };
}

export function createHeadlessFallbackHost(
  ctx: RuntimeContext,
  hasOwnStopOverride: () => boolean,
): RuntimeHeadlessFallbackHost {
  return {
    store: ctx.store,
    launcher: ctx.launcher,
    tabs: ctx.tabs,
    authChallenges: ctx.authChallenges,
    takeoverSessions: ctx.takeoverSessions,
    profileRestarts: ctx.profileRestarts,
    opQueues: ctx.opQueues,
    canonicalTabProfileId: (id) => ctx.canonicalTabProfileId(id),
    isContextReconciled: (context) => ctx.reconciledCompleteContexts.has(context),
    ensureContextReconciled: (id, handle) => ctx.ensureContextReconciled(id, handle),
    attachExistingProfile: async (id) => {
      const attached = await ctx.attachProfile(id).catch(() => null);
      return attached ? ctx.launcher.getAttachedHandle(id) : null;
    },
    enqueueClientOp: (profileId, clientId, op, opts) => ctx.enqueueClientOp(profileId, clientId, op, opts),
    assertProfileIdleForManagement: (id) => runtimeAssertProfileIdleForManagement(ctx, id),
    launchProfile: (id, opts) => ctx.launchProfile(id, opts),
    requireClientTab: (clientId, profileId, opts) => ctx.requireClientTab(clientId, profileId, opts),
    resolveRunInBackgroundMode: (id, profile, scope) =>
      resolveRunInBackgroundMode(ctx.store, id, profile, scope),
    stopProfileBrowser: (id) => ctx.stopProfileBrowser(id),
    stopProfileBrowserDetailed: async (profileId) => {
      if (hasOwnStopOverride()) {
        const exited = await ctx.stopProfileBrowser(profileId);
        return { exited, method: exited ? "cdp" : "already_dead", flushCompleted: exited };
      }
      return ctx.stopProfileBrowserDetailed(profileId);
    },
    restoreOwnedTabsAfterModeSwitch: (clientId, profileId, captured) =>
      runtimeRestoreOwnedTabsAfterModeSwitch(ctx, clientId, profileId, captured),
    markAutoEscalated: (profileId, clientId, origin) => {
      const now = Date.now();
      ctx.autoEscalatedProfiles.set(profileId, {
        escalatedAt: now,
        lastActivityAt: now,
        clientId,
        ...(origin ? { origin } : {}),
      });
    },
    clearAutoEscalated: (profileId) => {
      ctx.autoEscalatedProfiles.delete(profileId);
    },
    emitVisibilityNotice: (profileId, stage) => ctx.emitVisibilityNotice?.(profileId, stage),
  };
}
