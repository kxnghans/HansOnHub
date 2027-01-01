import type { Page } from "playwright-core";

export type BlindFillReasonCode =
  | "shadow_dom_input"
  | "cross_origin_iframe"
  | "late_render_timeout"
  | "nested_oauth_popup_unverified"
  | "visible_input_ready";

export type BlindFillCategory =
  | "shadow_dom"
  | "cross_origin_iframe"
  | "late_render"
  | "nested_oauth_popup"
  | "ready";

export type BlindFillRecommendedAction =
  | "retry_deep_shadow"
  | "escalate_takeover"
  | "wait_and_retry"
  | "proceed";

export interface BlindFillDomObservation {
  hasVisibleTopLevelInput: boolean;
  hasShadowDomInput: boolean;
  hasCrossOriginAuthIframe: boolean;
  timedOutWaitingForRender: boolean;
  nestedOAuthPopupUnverified?: boolean;
}

export function classifyBlindFillFailure(obs: BlindFillDomObservation): {
  reasonCode: BlindFillReasonCode;
  category: BlindFillCategory;
  retryable: boolean;
  recommendedAction: BlindFillRecommendedAction;
  guidance: string;
} {
  if (obs.nestedOAuthPopupUnverified) {
    return {
      reasonCode: "nested_oauth_popup_unverified",
      category: "nested_oauth_popup",
      retryable: false,
      recommendedAction: "escalate_takeover",
      guidance:
        "Nested OAuth popup origin could not be verified against the bound account origin. Confirm the popup site in Take Over.",
    };
  }
  if (obs.hasVisibleTopLevelInput) {
    return {
      reasonCode: "visible_input_ready",
      category: "ready",
      retryable: true,
      recommendedAction: "proceed",
      guidance: "Login input is visible in the top-level document.",
    };
  }
  if (obs.hasShadowDomInput) {
    return {
      reasonCode: "shadow_dom_input",
      category: "shadow_dom",
      retryable: true,
      recommendedAction: "retry_deep_shadow",
      guidance:
        "Sign-in input is encapsulated inside Shadow DOM. Use deep shadow piercing or Take Over if closed shadow root blocks fill.",
    };
  }
  if (obs.hasCrossOriginAuthIframe) {
    return {
      reasonCode: "cross_origin_iframe",
      category: "cross_origin_iframe",
      retryable: false,
      recommendedAction: "escalate_takeover",
      guidance:
        "A cross-origin sign-in frame is present. Verify its origin. Complete sign-in in Take Over.",
    };
  }
  return {
    reasonCode: "late_render_timeout",
    category: "late_render",
    retryable: true,
    recommendedAction: "wait_and_retry",
    guidance:
      "Sign-in form inputs did not render before timeout (late-hydrated SPA/bank shell). Retry once after page settle or use Take Over.",
  };
}

export const TOTP_ROLLOVER_WARNING_SECONDS = 8;

export interface TwoFactorGuidanceInput {
  method: "totp" | "sms" | "email" | "push" | "qr" | "security_key";
  sourceLabel?: string;
  accountHint?: string;
  layeredOrder?: string[];
  totpRemainingSeconds?: number;
  rolloverSecondsRemaining?: number;
  previousCodeRejected?: boolean;
  hasVaultSeedBackup?: boolean;
  isEnrollmentScreen?: boolean;
}

export interface TwoFactorGuidanceResult {
  summary: string;
  steps: string[];
  waitForNextTotpWindow: boolean;
  rolloverSecondsRemaining: number | null;
  wrongCodeRecoveryHint: string | null;
  suggestVaultSeedBackup: boolean;
  vaultSeedBackupHint: string | null;
}

/**
 * Build structured, non-secret 2FA operator/agent guidance covering method/source,
 * exact account, layered verification order, 30s TOTP rollover window, wrong-code
 * recovery, and vault enrollment seed backup.
 */
export function build2faGuidance(input: TwoFactorGuidanceInput): TwoFactorGuidanceResult {
  const steps: string[] = [];
  const accountSuffix = input.accountHint ? ` for ${input.accountHint}` : "";
  const sourceSuffix = input.sourceLabel ? ` (${input.sourceLabel})` : "";
  const rawRemaining =
    input.rolloverSecondsRemaining !== undefined
      ? input.rolloverSecondsRemaining
      : input.totpRemainingSeconds;
  const rolloverSecondsRemaining =
    input.method === "totp" && typeof rawRemaining === "number" && Number.isFinite(rawRemaining)
      ? Math.max(0, Math.min(30, Math.ceil(rawRemaining)))
      : null;
  const waitForNextTotpWindow =
    rolloverSecondsRemaining !== null && rolloverSecondsRemaining < TOTP_ROLLOVER_WARNING_SECONDS;

  const summary = `Complete ${input.method.toUpperCase()} verification${sourceSuffix}${accountSuffix}.`;

  if (input.layeredOrder && input.layeredOrder.length > 1) {
    steps.push(`Layered verification order: ${input.layeredOrder.join(" -> ")}.`);
  }
  if (waitForNextTotpWindow && rolloverSecondsRemaining !== null) {
    steps.push(
      `Current 30s authenticator window expires in ${rolloverSecondsRemaining}s — wait for the next fresh code before submitting.`,
    );
  }
  const wrongCodeRecoveryHint = input.previousCodeRejected
    ? `Previous code was rejected. Verify the exact account${input.accountHint ? ` (${input.accountHint})` : ""} and wait for a fresh code (or select 'Try another way') before retrying; never loop stale codes.`
    : null;
  if (wrongCodeRecoveryHint) {
    steps.push(wrongCodeRecoveryHint);
  }
  const suggestVaultSeedBackup =
    input.method === "totp" &&
    input.hasVaultSeedBackup !== true &&
    (input.hasVaultSeedBackup === false || input.isEnrollmentScreen === true);
  const vaultSeedBackupHint = suggestVaultSeedBackup
    ? "Save the enrollment TOTP seed/URI in your connected password vault so future sign-ins can auto-fill codes safely."
    : null;
  if (vaultSeedBackupHint) {
    steps.push(vaultSeedBackupHint);
  }
  if (steps.length === 0) {
    steps.push("Respond in the active Portal challenge card; never paste verification codes into chat.");
  }

  return {
    summary,
    steps,
    waitForNextTotpWindow,
    rolloverSecondsRemaining,
    wrongCodeRecoveryHint,
    suggestVaultSeedBackup,
    vaultSeedBackupHint,
  };
}

/** Probe structural facts only. Never read fields, frame content, or markup into an error. */
export async function diagnoseMissingPassword(page: Page, origin: string): Promise<string> {
  const facts = await page.evaluate((expected) => {
    if (location.origin !== expected) return null;
    const visible = (el: Element) =>
      el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const hasPassword = (root: Document | ShadowRoot): boolean =>
      Array.from(root.querySelectorAll('input[type="password"]')).some(visible);
    const hasAuthIframe = (root: Document | ShadowRoot): boolean =>
      Array.from(root.querySelectorAll("iframe")).some((el) => {
        try {
          if (!visible(el) || !el.src) return false;
          const hint = `${el.src} ${el.id} ${el.name} ${el.title}`;
          return /auth|login|sign.?in|verify|sso|oauth/i.test(hint) && new URL(el.src).origin !== expected;
        } catch {
          return false;
        }
      });

    let hasShadowDomInput = false;
    let hasShadowCrossOriginAuthIframe = false;
    const stack: Array<{ root: Document | ShadowRoot; depth: number }> = [];
    const seenRoots = new Set<Document | ShadowRoot>([document]);
    const pushChildShadows = (root: Document | ShadowRoot, depth: number) => {
      if (depth >= 4) return;
      const all = root.querySelectorAll("*");
      const limit = Math.min(all.length, 2000);
      for (let i = 0; i < limit; i += 1) {
        const sr = all[i]?.shadowRoot;
        if (sr && !seenRoots.has(sr)) {
          seenRoots.add(sr);
          stack.push({ root: sr, depth: depth + 1 });
        }
      }
    };
    pushChildShadows(document, 0);
    while (stack.length > 0 && (!hasShadowDomInput || !hasShadowCrossOriginAuthIframe)) {
      const current = stack.pop()!;
      if (!hasShadowDomInput && hasPassword(current.root)) hasShadowDomInput = true;
      if (!hasShadowCrossOriginAuthIframe && hasAuthIframe(current.root)) {
        hasShadowCrossOriginAuthIframe = true;
      }
      pushChildShadows(current.root, current.depth);
    }

    return {
      hasVisibleTopLevelInput: hasPassword(document),
      hasShadowDomInput,
      hasCrossOriginAuthIframe: hasAuthIframe(document) || hasShadowCrossOriginAuthIframe,
      timedOutWaitingForRender: true,
    };
  }, origin).catch(() => null);
  if (!facts) return "Inspect the current sign-in step and verify the origin before continuing.";
  const result = classifyBlindFillFailure(facts);
  return `[${result.reasonCode}] ${result.guidance}`;
}
