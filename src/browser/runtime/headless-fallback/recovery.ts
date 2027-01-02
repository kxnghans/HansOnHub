import type { Page } from "playwright-core";
import type { VisibilityBlocker, VisibilityEvidenceCategory, VisibilityRecovery } from "../../../contracts";
import { resolveControls } from "../../../contracts/controls";
import type { OwnedClientTab } from "../../tab-manager";
import { VISIBLE_SESSION_CATEGORIES } from "./detection";
import type { RuntimeHeadlessFallbackHost } from "./types";

/** One promotion per (profile, origin) inside this window; prevents headless<->headed loops. */
export const VISIBILITY_PROMOTION_COOLDOWN_MS = 5 * 60_000;

interface PromotionLedger {
  promotedAt: Map<string, number>;
  inflight: Map<string, Promise<PromotionOutcome>>;
}
// Keyed by the runtime's restart-barrier map so state is per runtime instance and never global.
const ledgers = new WeakMap<object, PromotionLedger>();
function ledgerFor(host: RuntimeHeadlessFallbackHost): PromotionLedger {
  let ledger = ledgers.get(host.profileRestarts);
  if (!ledger) ledgers.set(host.profileRestarts, (ledger = { promotedAt: new Map(), inflight: new Map() }));
  return ledger;
}

export type PromotionAssessment =
  | { ok: true }
  | { ok: false; blocker: VisibilityBlocker; approvalNeeded?: boolean };
export interface PromotionOutcome {
  tab: OwnedClientTab | null;
  blocker?: VisibilityBlocker;
  approvalNeeded?: boolean;
  tabIdMap?: Record<string, string>;
}

const noDisplay = () =>
  process.env.HANSONHUB_HEADLESS === "1" ||
  (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

export function promotionKey(profileId: string, origin: string): string {
  return `${profileId}|${origin}`;
}

/** Side-effect-free safety check for promoting ONE managed profile from headless to visible. */
export function assessAutoHeadedPromotion(
  host: RuntimeHeadlessFallbackHost,
  clientId: string,
  profileId: string,
  context: { origin: string; tabId?: string },
  now = Date.now(),
): PromotionAssessment | Promise<PromotionAssessment> {
  // Synchronous unless context reconciliation must run, so the restart barrier can be taken in the same tick.
  if (noDisplay()) return { ok: false, blocker: "no_display" };
  const handle = host.launcher.getAttachedHandle(profileId);
  if (!handle?.state.headless) return { ok: false, blocker: "already_visible" };
  const storedProfile = host.store?.getProfile(profileId);
  if (!storedProfile) return { ok: false, blocker: "unmanaged_profile" };
  if (storedProfile.isProtected) return { ok: false, blocker: "protected_profile" };
  if (storedProfile.unmanaged) return { ok: false, blocker: "unmanaged_profile" };
  const controls = host.store?.controls?.read().controls;
  const systemManagement = controls
    ? resolveControls(controls, { profileId, clientId, origin: context.origin }).systemManagement
    : "ask";
  if (systemManagement === "block") return { ok: false, blocker: "system_management_blocked" };
  const bg = host.resolveRunInBackgroundMode(profileId, storedProfile, { clientId, origin: context.origin });
  if (bg !== "auto") return { ok: false, blocker: bg === "on" ? "run_in_background_on" : "run_in_background_off" };
  if (host.store?.getPaused()) return { ok: false, blocker: "paused" };
  const recovery = host.store?.recovery?.state(profileId);
  if (recovery?.pending || host.store?.recovery?.isInFlight(profileId)) return { ok: false, blocker: "pending_write" };
  if (recovery?.paused) return { ok: false, blocker: "paused" };
  if (host.takeoverSessions.isActive(profileId) || host.tabs.isAnyHumanActiveOnProfile?.(profileId)) {
    return { ok: false, blocker: "human_control" };
  }
  if (host.profileRestarts.has(profileId)) return { ok: false, blocker: "restart_in_progress" };
  const ledger = ledgerFor(host);
  const last = ledger.promotedAt.get(promotionKey(profileId, context.origin));
  if (last !== undefined) {
    return { ok: false, blocker: now - last < VISIBILITY_PROMOTION_COOLDOWN_MS ? "cooldown" : "transition_used" };
  }
  const finish = (): PromotionAssessment => {
    if (host.tabs.hasOtherActiveClients(profileId, clientId)) return { ok: false, blocker: "other_clients" };
    // Preserve manually opened operator tabs and live popups; ignore orphaned pre-restart tabs.
    const ownTab = host.tabs.getExistingTab(profileId, clientId);
    if (
      !ownTab ||
      handle.context.pages().some((page: Page) =>
        !page.isClosed() &&
        page !== ownTab.page &&
        (host.tabs.getPageOwner(page) !== null || !handle.reattachedOrphanPages?.has(page)) &&
        !(page === handle.startupPage && (page.url() === "about:blank" || page.url().startsWith("chrome://newtab"))),
      )
    ) return { ok: false, blocker: "other_tabs_or_popup" };
    const ownQueueKey = `${profileId}:${clientId}`;
    const ownTabQueueKey = context.tabId ? `${ownQueueKey}:${context.tabId}` : null;
    for (const key of host.opQueues.keys()) {
      if (key.startsWith(`${profileId}:`) && key !== ownQueueKey && key !== ownTabQueueKey) {
        return { ok: false, blocker: "queued_operations" };
      }
    }
    if (systemManagement === "ask" && !hasSystemApproval(host, clientId, profileId)) {
      return { ok: false, blocker: "approval_required", approvalNeeded: true };
    }
    return { ok: true };
  };
  if (host.isContextReconciled(handle.context)) return finish();
  return host.ensureContextReconciled(profileId, handle).then((ok) =>
    ok ? finish() : ({ ok: false, blocker: "reconcile_incomplete" } as const));
}

const SYSTEM_ORIGIN = "https://localhost";
function hasSystemApproval(host: RuntimeHeadlessFallbackHost, clientId: string, profileId: string): boolean {
  return ["system:headed", "system:restart"].some((expectedHandle) =>
    Boolean(host.authChallenges.findApproved({ clientId, profileId, kind: "auto_launch", origin: SYSTEM_ORIGIN, expectedHandle })));
}

/** Record a completed promotion so the same origin cannot loop headless<->headed. */
export function recordPromotion(host: RuntimeHeadlessFallbackHost, profileId: string, origin: string, now = Date.now()): void {
  ledgerFor(host).promotedAt.set(promotionKey(profileId, origin), now);
}

export function coalescePromotion(
  host: RuntimeHeadlessFallbackHost,
  key: string,
  start: () => Promise<PromotionOutcome>,
): Promise<PromotionOutcome> {
  const { inflight } = ledgerFor(host);
  const existing = inflight.get(key);
  if (existing) return existing;
  const running = start().finally(() => {
    if (inflight.get(key) === running) inflight.delete(key);
  });
  inflight.set(key, running);
  return running;
}

/**
 * Build the bounded `visibilityRecovery` contract for a category observed on a tab. It reports
 * the current mode, eligibility under the live policy, and exactly one next action or blocker.
 * Dispatch status stays separate; this never contains URLs, page text or account labels.
 */
export async function buildVisibilityRecovery(
  host: RuntimeHeadlessFallbackHost,
  clientId: string,
  profileId: string,
  input: {
    category: VisibilityEvidenceCategory;
    origin: string;
    tab?: { tabId?: string; popupIndex?: number };
    /** Outcome of an automatic promotion already attempted for this very observation. */
    promotion?: PromotionOutcome;
    resume?: "same_url" | "restart_from_entry";
  },
): Promise<VisibilityRecovery> {
  const handle = host.launcher.getAttachedHandle(profileId);
  const mode = handle ? (handle.state.headless ? "headless" : "headed") : "unknown";
  const storedProfile = host.store?.getProfile(profileId);
  const runInBackground = host.resolveRunInBackgroundMode(profileId, storedProfile ?? null, { clientId, origin: input.origin });
  const base = { category: input.category, mode, runInBackground, ...(input.tab ? { tab: input.tab } : {}) } as const;
  const promoted = input.promotion?.tab && mode === "headed";
  const refsNote = promoted ? { refsInvalidated: true as const, ...(input.resume ? { resume: input.resume } : {}), ...(input.promotion?.tabIdMap ? { tabIdMap: input.promotion.tabIdMap } : {}) } : {};
  const wantsVisible = VISIBLE_SESSION_CATEGORIES.has(input.category);

  if (input.category === "rate_limited") {
    return { ...base, eligible: false, approvalNeeded: false, transition: "none", nextAction: "wait_or_official_api" };
  }
  if (input.category === "otp_required" || input.category === "account_mismatch") {
    return { ...base, eligible: false, approvalNeeded: false, transition: "none", nextAction: "operator_complete" };
  }
  if (input.category === "passkey_required") {
    // Native passkey UI needs a person; a visible profile is held visible until it is resolved.
    return { ...base, ...refsNote, eligible: false, approvalNeeded: false, transition: promoted ? "used" : "none", nextAction: "operator_complete" };
  }
  if (promoted) {
    return { ...base, ...refsNote, eligible: false, approvalNeeded: false, transition: "used", nextAction: "visible_browser_opened" };
  }
  if (mode !== "headless") {
    return { ...base, eligible: false, approvalNeeded: false, transition: "used", nextAction: "operator_handoff", blocker: "already_visible" };
  }
  const assessment = input.promotion?.blocker
    ? ({ ok: false, blocker: input.promotion.blocker, approvalNeeded: input.promotion.approvalNeeded } as PromotionAssessment)
    : await assessAutoHeadedPromotion(host, clientId, profileId, { origin: input.origin, tabId: input.tab?.tabId });
  if (assessment.ok) {
    return { ...base, eligible: wantsVisible, approvalNeeded: false, transition: "available", nextAction: wantsVisible ? "restart_headed" : "operator_handoff" };
  }
  const used = assessment.blocker === "cooldown" || assessment.blocker === "transition_used";
  return {
    ...base,
    eligible: false,
    approvalNeeded: assessment.approvalNeeded === true,
    transition: used ? "used" : "available",
    nextAction: "operator_handoff",
    blocker: assessment.blocker,
  };
}
