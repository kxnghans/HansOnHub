import type { Page } from "playwright-core";
import type { NavigateResult, ReadPageResult } from "../../contracts";
import { listResolvedVaultBindingsAsync } from "../credential-provider";
import {
  AUTH_SUBDOMAIN_PATTERN,
  detectAndSurfaceActiveChallenge,
  getPageId,
} from "../local-login";
import { isLikelySsoTarget, LOGIN_PATH_PATTERN, withBoundedTimeout } from "../page/common";
import type { OwnedClientTab } from "../tab-manager";
import type { RuntimeContext, SurfacedAuthChallengeSummary } from "./types";

export type EscalationTier = 1 | 2 | 3;

export interface EscalationGuidance {
  tier: EscalationTier;
  tool: "request_verification" | "request_form_input" | "takeover_handoff";
  reason: string;
}

const TIER1_CHALLENGE_KINDS = new Set(["otp", "phone_push", "qr_link", "qr_opaque"]);
const TIER1_BLOCKER_STATUSES = new Set(["otp_required", "push_approval_required", "qr_required"]);

/**
 * Enforce the Beta.3 3-tier hybrid escalation ladder so Tier 3 `takeover_handoff`
 * is reserved strictly as a last resort for genuine human-surface blockers.
 */
export function classifyEscalationTier(context: {
  activeChallengeKind?: string | null;
  blockerStatus?: string | null;
  hasFormFields?: boolean;
  isCaptcha?: boolean;
  isPasskey?: boolean;
  isStaleSelector?: boolean;
  isComplexInteraction?: boolean;
  explicitUserTakeover?: boolean;
}): EscalationGuidance {
  if (context.explicitUserTakeover) {
    return { tier: 3, tool: "takeover_handoff", reason: "Explicit operator takeover requested." };
  }
  if (context.isCaptcha || context.blockerStatus === "captcha_required") {
    return { tier: 3, tool: "takeover_handoff", reason: "CAPTCHA requires direct human browser interaction." };
  }
  if (context.isPasskey || context.blockerStatus === "passkey_required") {
    return { tier: 3, tool: "takeover_handoff", reason: "Passkey/WebAuthn prompt requires direct human verification." };
  }
  if (context.isStaleSelector) {
    return { tier: 3, tool: "takeover_handoff", reason: "Bound form target became stale; fall back to Take Over." };
  }
  if (context.isComplexInteraction) {
    return { tier: 3, tool: "takeover_handoff", reason: "Complex canvas/drag interaction requires human browser control." };
  }
  if (
    (context.activeChallengeKind && TIER1_CHALLENGE_KINDS.has(context.activeChallengeKind)) ||
    (context.blockerStatus && TIER1_BLOCKER_STATUSES.has(context.blockerStatus))
  ) {
    return { tier: 1, tool: "request_verification", reason: "Structured 2FA/push/QR prompt should use Tier 1 request_verification." };
  }
  if (context.activeChallengeKind === "complete_form" || context.hasFormFields) {
    return { tier: 2, tool: "request_form_input", reason: "Multi-field sensitive form input should use Tier 2 Complete Form E2EE." };
  }
  return { tier: 3, tool: "takeover_handoff", reason: "No structured Tier 1 or Tier 2 prompt matched; use Take Over as last resort." };
}

export function isAuthPopupUrl(origin: string, url: string): boolean {
  if (isLikelySsoTarget(origin, url)) return true;
  try {
    const parsed = new URL(url);
    return AUTH_SUBDOMAIN_PATTERN.test(parsed.hostname) || LOGIN_PATH_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function takeoverRouteKey(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.startsWith("https://")) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

export function sameTakeoverRoute(a: string | undefined, b: string | undefined): boolean {
  const keyA = takeoverRouteKey(a);
  return keyA !== null && keyA === takeoverRouteKey(b);
}

export function rememberBreakerReset(
  ctx: RuntimeContext,
  page: Page,
  profileId: string,
  challengeOrigin: string,
  requestedOrigin?: string,
): void {
  let entries = ctx.pendingBreakerResets.get(page);
  if (!entries) {
    entries = [];
    ctx.pendingBreakerResets.set(page, entries);
  }
  const exists = entries.some(
    (e) =>
      e.profileId === profileId &&
      e.challengeOrigin === challengeOrigin &&
      e.requestedOrigin === requestedOrigin,
  );
  if (!exists) {
    entries.push({ profileId, challengeOrigin, ...(requestedOrigin ? { requestedOrigin } : {}) });
  }
}

export function watchPageChallenges(ctx: RuntimeContext, page: Page): void {
  if (ctx.watchedChallengePages.has(page)) return;
  ctx.watchedChallengePages.add(page);
  const pageId = getPageId(page);
  page.on("close", () => {
    ctx.pendingBreakerResets.delete(page);
    ctx.authChallenges.invalidateByPage(pageId, null);
    removeTakeoverTargets(ctx, page);
  });
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    removeTakeoverTargets(ctx, page, frame.url());
    ctx.authChallenges.invalidateByPage(pageId, frame.url(), (retired) => {
      if (
        retired.kind === "phone_push" ||
        retired.kind === "qr_link" ||
        retired.kind === "qr_opaque"
      ) {
        rememberBreakerReset(ctx, page, retired.profileId, retired.origin, retired.requestedOrigin);
      }
    });
  });
}

export function resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null {
  if (!pageId) return null;
  const candidates: Page[] = [tab.page, ...tab.interceptor.getAllowedPopups()];
  for (const candidate of candidates) {
    if (!candidate.isClosed() && getPageId(candidate) === pageId) {
      return candidate;
    }
  }
  return null;
}

export function resolveBoundChallengeTabAndPage(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  pageId?: string,
): { tab: OwnedClientTab; page: Page } | null {
  if (!pageId) return null;
  const active = ctx.tabs.getExistingTab(profileId, clientId);
  if (active) {
    const activeMatch = resolveBoundChallengePage(active, pageId);
    if (activeMatch) return { tab: active, page: activeMatch };
  }
  for (const tab of ctx.tabs.ownedTabs(profileId, clientId)) {
    if (tab === active) continue;
    const match = resolveBoundChallengePage(tab, pageId);
    if (match) return { tab, page: match };
  }
  return null;
}

export function clearPassiveAndResetBreakers(
  ctx: RuntimeContext,
  profileId: string,
  origin: string,
  page: Page,
): void {
  removeTakeoverTargets(ctx, page);
  const requestedOrigins = ctx.authChallenges.clearPassiveByOrigin(profileId, origin, getPageId(page));
  const settledOrigin = !page.isClosed() ? ctx.policy.normalizeOrigin(page.url()) : null;
  const pending = ctx.pendingBreakerResets.get(page);
  if (pending && pending.length > 0 && settledOrigin) {
    const remaining: typeof pending = [];
    for (const entry of pending) {
      if (
        entry.profileId === profileId &&
        (entry.challengeOrigin === settledOrigin || entry.requestedOrigin === settledOrigin)
      ) {
        ctx.signInBreaker.reset(profileId, entry.challengeOrigin);
        ctx.keepAlive.markSignedIn(profileId, entry.challengeOrigin);
        if (entry.requestedOrigin) {
          ctx.signInBreaker.reset(profileId, entry.requestedOrigin);
          ctx.keepAlive.markSignedIn(profileId, entry.requestedOrigin);
        }
      } else {
        remaining.push(entry);
      }
    }
    if (remaining.length > 0) ctx.pendingBreakerResets.set(page, remaining);
    else ctx.pendingBreakerResets.delete(page);
  }
  if (requestedOrigins.length > 0 && settledOrigin === origin) {
    ctx.signInBreaker.reset(profileId, origin);
    for (const reqOrigin of requestedOrigins) {
      ctx.signInBreaker.reset(profileId, reqOrigin);
      ctx.keepAlive.markSignedIn(profileId, reqOrigin);
    }
  }
}

export function isTakeoverTargetAvailable(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
  page: Page,
  url: string,
): boolean {
  const { profileId, clientId, tabId } = tab;
  const profile = ctx.store?.getProfile(profileId);
  const liveUrl = page.isClosed() ? "" : page.url();
  if (
    !profile ||
    profile.unmanaged ||
    profile.isProtected ||
    ctx.store?.getPaused() ||
    page.isClosed() ||
    !sameTakeoverRoute(liveUrl, url) ||
    (page !== tab.page && !tab.interceptor.getAllowedPopups().includes(page)) ||
    page.context() !== ctx.launcher.getAttachedHandle(profileId)?.context
  ) {
    return false;
  }
  try {
    return (
      ctx.tabs.requireOwnedTab(profileId, clientId, tabId) === tab &&
      ctx.policy.evaluateNavigation(clientId, profileId, liveUrl).allowed &&
      (!ctx.policy.evaluateScreenshot || ctx.policy.evaluateScreenshot(clientId, profileId, liveUrl).allowed)
    );
  } catch {
    return false;
  }
}

export function rememberTakeoverTarget(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
  page: Page = tab.page,
  url = page.url(),
): string | undefined {
  if (!isTakeoverTargetAvailable(ctx, tab, page, url)) return undefined;
  const liveUrl = page.url();
  const matches = (target: { tab: OwnedClientTab; page: Page; url: string }) =>
    target.tab === tab && target.page === page && sameTakeoverRoute(target.url, liveUrl);
  const existing = ctx.takeoverSessions.profiles.targets.entries().find(([, ref]) => matches(ref.target));
  if (existing?.[1].target.dismissed) return undefined;
  if (existing) existing[1].target.url = liveUrl;
  const id = ctx.takeoverSessions.profiles.targets.remember(
    existing?.[1].target ?? { tab, page, url: liveUrl },
    Date.now(),
    matches,
  );
  if (!existing) {
    watchPageChallenges(ctx, page);
    ctx.onPendingRequestCreated();
  }
  return id;
}

export function removeTakeoverTargets(ctx: RuntimeContext, page: Page, keepUrl?: string): void {
  const keepKey = takeoverRouteKey(keepUrl);
  if (
    ctx.takeoverSessions.profiles.targets.deleteMatching(
      (target) => target.page === page && (!keepKey || takeoverRouteKey(target.url) !== keepKey),
    )
  ) {
    ctx.onPendingRequestCreated();
  }
}

export function dismissTakeoverTargets(ctx: RuntimeContext, page: Page | undefined): void {
  if (!page) return;
  for (const [id, { target }] of ctx.takeoverSessions.profiles.targets.entries()) {
    if (target.page === page) ctx.clearTakeoverHandoff(id);
  }
}

export function authTakeoverHint(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
  page: Page,
  url: string,
  signal?: ReadPageResult["signal_reason"],
) {
  if (signal === "auth_method_selector") {
    if (!page.isClosed() && page.url() === url) {
      const origin = ctx.policy.normalizeOrigin(url);
      if (origin) {
        ctx.signInBreaker.watchVerification(
          tab.profileId,
          origin,
          getPageId(page),
          (release) => page.once("close", release),
        );
      }
      removeTakeoverTargets(ctx, page);
      if (ctx.authChallenges.invalidateByPage(getPageId(page), null)) {
        ctx.onPendingRequestCreated();
      }
    }
    return {};
  }
  const takeoverHandoffId = rememberTakeoverTarget(ctx, tab, page, url);
  return takeoverHandoffId ? { takeoverHandoffId } : {};
}

export function findAuthPopupTarget(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
): { page: Page; url: string; origin: string; popupIndex: number } | null {
  const popups = tab.interceptor?.getAllowedPopups?.() ?? [];
  for (let i = popups.length - 1; i >= 0; i -= 1) {
    const popup = popups[i];
    if (!popup || popup.isClosed()) continue;
    const url = popup.url();
    if (!url.startsWith("https://")) continue;
    const origin = ctx.policy.normalizeOrigin(url);
    if (!origin || !isAuthPopupUrl(origin, url)) continue;
    return { page: popup, url, origin, popupIndex: i };
  }
  return null;
}

export function rememberAuthPopupHandoff(ctx: RuntimeContext, tab: OwnedClientTab) {
  const found = findAuthPopupTarget(ctx, tab);
  if (!found) return null;
  const takeoverHandoffId = rememberTakeoverTarget(ctx, tab, found.page, found.url);
  return takeoverHandoffId ? { ...found, takeoverHandoffId } : null;
}

export function attachTakeoverTarget<T extends NavigateResult | ReadPageResult>(
  ctx: RuntimeContext,
  result: T,
  tab: OwnedClientTab,
  page: Page = tab.page,
): T {
  const hasInlineChallenge = "challengeDetected" in result && result.challengeDetected === true;
  if (result.authStatus === "needs_reauth" || result.activeChallenge || hasInlineChallenge) {
    const hint = authTakeoverHint(ctx, tab, page, result.url, result.signal_reason);
    if (hint.takeoverHandoffId || result.signal_reason === "auth_method_selector") {
      return { ...result, ...hint };
    }
  }
  if (page !== tab.page) return result;
  const popupHandoff = rememberAuthPopupHandoff(ctx, tab);
  return popupHandoff ? { ...result, takeoverHandoffId: popupHandoff.takeoverHandoffId } : result;
}

/**
 * Detect an active in-page OTP, QR, or phone-push screen on an already policy-allowed
 * HTTPS page and surface it to the operator's Portal (bound to the exact tab/popup).
 */
export async function runtimeSurfacePageAuthChallenge(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  page: Page,
  origin: string,
): Promise<SurfacedAuthChallengeSummary | null> {
  if (!origin || !origin.startsWith("https://")) return null;
  if (ctx.store?.getProfile(profileId)?.isProtected) return null;
  if (!ctx.policy.evaluateNavigation(clientId, profileId, origin).allowed) return null;
  if ((ctx.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask") === "block") {
    return null;
  }
  const owner = resolveBoundChallengeTabAndPage(ctx, clientId, profileId, getPageId(page))?.tab;
  const opener = owner && owner.page !== page ? ctx.policy.normalizeOrigin(owner.page.url()) : null;
  const surfaced = await detectAndSurfaceActiveChallenge({
    page,
    returnOrigin:
      opener?.startsWith("https://") && ctx.policy.evaluateNavigation(clientId, profileId, opener).allowed
        ? opener
        : undefined,
    expectedUrl: page.url(),
    expectedOrigin: origin,
    lookupLogins: () =>
      withBoundedTimeout(
        1200,
        listResolvedVaultBindingsAsync(
          ctx.homeDir,
          profileId,
          origin,
          "login",
          ctx.store?.controls?.read().controls.vaults,
        ),
        [],
      ),
    clientId,
    profileId,
    challenges: ctx.authChallenges,
  });
  if (surfaced) {
    watchPageChallenges(ctx, page);
    ctx.onPendingRequestCreated();
  }
  return surfaced;
}

export function listTakeoverHandoffs(ctx: RuntimeContext): Array<Record<string, unknown>> {
  ctx.takeoverSessions.profiles.targets.deleteMatching(
    ({ page, url }) => page.isClosed() || !sameTakeoverRoute(page.url(), url),
  );
  return ctx.takeoverSessions.profiles.targets.entries().flatMap(([id, { target, createdAt, expiresAt }]) => {
    const { tab, page, url, dismissed } = target;
    if (dismissed || !isTakeoverTargetAvailable(ctx, tab, page, url)) return [];
    const origin = ctx.policy.normalizeOrigin(url);
    if (!origin) return [];
    return [
      {
        id,
        kind: "takeover_handoff",
        status: "pending",
        profileId: tab.profileId,
        clientId: tab.clientId,
        clientName: ctx.store?.getClient(tab.clientId)?.name,
        origin,
        createdAt: new Date(createdAt).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
      },
    ];
  });
}

export function runtimeClearTakeoverHandoff(
  ctx: RuntimeContext,
  handoffId: string,
  scope?: { clientId: string; profileId: string },
): boolean {
  const target = ctx.takeoverSessions.profiles.targets.get(handoffId);
  if (!target || (scope && (scope.clientId !== target.tab.clientId || scope.profileId !== target.tab.profileId))) {
    return false;
  }
  if (!target.dismissed) {
    target.dismissed = true;
    ctx.onPendingRequestCreated();
  }
  return true;
}
