import type { Page } from "playwright-core";

export type BlindFillReasonCode =
  | "shadow_dom_input"
  | "cross_origin_iframe"
  | "late_render_timeout"
  | "nested_oauth_popup_unverified"
  | "visible_input_ready";

export interface BlindFillDomObservation {
  hasVisibleTopLevelInput: boolean;
  hasShadowDomInput: boolean;
  hasCrossOriginAuthIframe: boolean;
  timedOutWaitingForRender: boolean;
  nestedOAuthPopupUnverified?: boolean;
}

export function classifyBlindFillFailure(obs: BlindFillDomObservation): {
  reasonCode: BlindFillReasonCode;
  retryable: boolean;
  guidance: string;
} {
  if (obs.nestedOAuthPopupUnverified) {
    return {
      reasonCode: "nested_oauth_popup_unverified",
      retryable: false,
      guidance:
        "Nested OAuth popup origin could not be verified against the bound account origin. Confirm the popup site in Take Over.",
    };
  }
  if (obs.hasVisibleTopLevelInput) {
    return {
      reasonCode: "visible_input_ready",
      retryable: true,
      guidance: "Login input is visible in the top-level document.",
    };
  }
  if (obs.hasShadowDomInput) {
    return {
      reasonCode: "shadow_dom_input",
      retryable: true,
      guidance:
        "Sign-in input is encapsulated inside Shadow DOM. Use deep shadow piercing or Take Over if closed shadow root blocks fill.",
    };
  }
  if (obs.hasCrossOriginAuthIframe) {
    return {
      reasonCode: "cross_origin_iframe",
      retryable: false,
      guidance:
        "A cross-origin sign-in frame is present. Verify its origin. Complete sign-in in Take Over.",
    };
  }
  return {
    reasonCode: "late_render_timeout",
    retryable: true,
    guidance:
      "Sign-in form inputs did not render before timeout (late-hydrated SPA/bank shell). Retry once after page settle or use Take Over.",
  };
}

export interface TwoFactorGuidanceInput {
  method: "totp" | "sms" | "email" | "push" | "qr" | "security_key";
  sourceLabel?: string;
  accountHint?: string;
  layeredOrder?: string[];
  totpRemainingSeconds?: number;
  previousCodeRejected?: boolean;
  hasVaultSeedBackup?: boolean;
}

export interface TwoFactorGuidanceResult {
  summary: string;
  steps: string[];
  waitForNextTotpWindow: boolean;
  suggestVaultSeedBackup: boolean;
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
  const waitForNextTotpWindow =
    input.method === "totp" &&
    typeof input.totpRemainingSeconds === "number" &&
    input.totpRemainingSeconds <= 5;

  const summary = `Complete ${input.method.toUpperCase()} verification${sourceSuffix}${accountSuffix}.`;

  if (input.layeredOrder && input.layeredOrder.length > 1) {
    steps.push(`Layered verification order: ${input.layeredOrder.join(" -> ")}.`);
  }
  if (waitForNextTotpWindow) {
    steps.push(
      `Current 30s authenticator window expires in ${input.totpRemainingSeconds}s — wait for the next fresh code before submitting.`,
    );
  }
  if (input.previousCodeRejected) {
    steps.push(
      "Previous code was rejected. Verify the exact account and wait for a fresh code (or select 'Try another way') before retrying; never loop stale codes.",
    );
  }
  if (input.method === "totp" && input.hasVaultSeedBackup === false) {
    steps.push(
      "Save the enrollment TOTP seed/URI in your connected password vault so future sign-ins can auto-fill codes safely.",
    );
  }
  if (steps.length === 0) {
    steps.push("Respond in the active Portal challenge card; never paste verification codes into chat.");
  }

  return {
    summary,
    steps,
    waitForNextTotpWindow,
    suggestVaultSeedBackup: input.method === "totp" && input.hasVaultSeedBackup === false,
  };
}

/** Probe structural facts only. Never read fields, frame content, or markup into an error. */
export async function diagnoseMissingPassword(page: Page, origin: string): Promise<string> {
  const facts = await page.evaluate(expected => {
    if (location.origin !== expected) return null;
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const hasPassword = (root: Document | ShadowRoot): boolean =>
      Array.from(root.querySelectorAll('input[type="password"]')).some(visible);
    return {
      hasVisibleTopLevelInput: hasPassword(document),
      hasShadowDomInput: Array.from(document.querySelectorAll("*")).some(el => el.shadowRoot && hasPassword(el.shadowRoot)),
      hasCrossOriginAuthIframe: Array.from(document.querySelectorAll("iframe")).some(el => {
        try {
          return visible(el) && /auth|login|sign.?in/i.test(el.src) && new URL(el.src).origin !== expected;
        } catch { return false; }
      }),
      timedOutWaitingForRender: true,
    };
  }, origin).catch(() => null);
  if (!facts) return "Inspect the current sign-in step and verify the origin before continuing.";
  const result = classifyBlindFillFailure(facts);
  return `[${result.reasonCode}] ${result.guidance}`;
}
