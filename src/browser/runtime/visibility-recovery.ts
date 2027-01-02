import type { Page } from "playwright-core";
import type { ActiveChallengeHint, VisibilityEvidenceCategory, VisibilityRecovery } from "../../contracts";
import { observeAccountIdentity } from "../page/auth-observation";
import type { PromotionOutcome } from "./headless-fallback/recovery";
import type { RuntimeContext } from "./types";

/**
 * Attach the bounded `visibilityRecovery` result to a navigate / read_page / session_status
 * result. Evidence is re-observed on the page the result describes; an automatic promotion that
 * already happened keeps its category so the agent still receives the old->new tab mapping.
 */
export async function attachVisibilityRecovery<T extends { activeChallenge?: ActiveChallengeHint; visibilityRecovery?: VisibilityRecovery }>(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  result: T,
  input: {
    page: Page;
    origin: string;
    tab: { tabId?: string; popupIndex?: number };
    hints?: { httpStatus?: number | null; title?: string; url?: string };
    priorCategory?: VisibilityEvidenceCategory | null;
    promotion?: PromotionOutcome;
    resume?: "same_url" | "restart_from_entry";
    expectedAccount?: string;
  },
): Promise<T> {
  let observed: VisibilityEvidenceCategory | null = result.activeChallenge
    ? "otp_required"
    : await ctx.classifyVisibility(input.page, input.hints);
  if (!observed && input.expectedAccount && input.origin) {
    const identity = await observeAccountIdentity(input.page, input.origin, input.expectedAccount);
    if (identity === "mismatch") observed = "account_mismatch";
  }
  const category = observed ?? (input.promotion?.tab ? input.priorCategory ?? null : null);
  if (!category) return result;
  if (input.promotion?.tab && (category === "passkey_required" || category === "human_verification")) {
    ctx.emitVisibilityNotice?.(profileId, "human_check");
  }
  const visibilityRecovery = await ctx.visibilityRecovery(clientId, profileId, {
    category,
    origin: input.origin,
    tab: input.tab,
    ...(input.promotion ? { promotion: input.promotion } : {}),
    ...(input.resume ? { resume: input.resume } : {}),
  });
  return { ...result, visibilityRecovery };
}
