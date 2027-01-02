import type { Page } from "playwright-core";
import type { AgentAuthBlockerPayload, VisibilityEvidenceCategory } from "../../../contracts";
import type { PromotionOutcome } from "../headless-fallback/recovery";
import type { OwnedClientTab } from "../../tab-manager";
import type { RuntimeVaultSignInHost } from "./types";

const STATUS_CATEGORY: Partial<Record<AgentAuthBlockerPayload["status"], VisibilityEvidenceCategory>> = {
  captcha_required: "human_verification",
  otp_required: "otp_required",
  push_approval_required: "otp_required",
  qr_required: "otp_required",
  passkey_required: "passkey_required",
};
// A form that disappeared is not proof of sign-in when the destination shows one of these.
const CONTRADICTS_SIGNED_IN = new Set<VisibilityEvidenceCategory>([
  "browser_rejected", "human_verification", "rate_limited", "passkey_required",
]);

/**
 * Final, truthful sign-in outcome. Classifies the destination page with the shared visibility
 * contract, downgrades an apparent `signed_in` that the page or the observed account contradicts,
 * and attaches the bounded `visibilityRecovery`. Dispatch success is never the auth outcome.
 */
export async function finalizeSignInOutcome(
  host: RuntimeVaultSignInHost,
  clientId: string,
  profileId: string,
  result: AgentAuthBlockerPayload,
  input: { page: Page; tab: OwnedClientTab; promotion?: PromotionOutcome },
): Promise<AgentAuthBlockerPayload> {
  if (!host.classifyVisibility || !host.visibilityRecovery) return result;
  let category: VisibilityEvidenceCategory | null =
    result.identity_observation === "mismatch" ? "account_mismatch"
      : result.headless_rejected ? "browser_rejected"
      : STATUS_CATEGORY[result.status] ?? null;
  const signedIn = result.status === "signed_in";
  if (!category || signedIn) {
    const observed = await host.classifyVisibility(input.page);
    if (!category || (signedIn && observed && CONTRADICTS_SIGNED_IN.has(observed))) category = observed ?? category;
  }
  if (!category && !input.promotion?.tab) return result;
  let next = result;
  if (signedIn && category && category !== "otp_required") {
    next = {
      ...result,
      status: "blocked",
      summary: category === "account_mismatch"
        ? "The signed-in account differs from the selected vault account."
        : "The sign-in form cleared, but the destination did not accept this browser session.",
      next_action: category === "account_mismatch"
        ? "Confirm the intended account with the operator before continuing."
        : "Do not treat this as signed in. Follow visibilityRecovery.",
    };
  }
  if (!category) category = "browser_rejected";
  if (input.promotion?.tab && (category === "passkey_required" || category === "human_verification")) {
    host.emitVisibilityNotice?.(profileId, "human_check");
  }
  const visibilityRecovery = await host.visibilityRecovery(clientId, profileId, {
    category,
    origin: result.origin,
    tab: { tabId: input.tab.tabId },
    ...(input.promotion ? { promotion: input.promotion } : {}),
  });
  return { ...next, visibilityRecovery };
}
