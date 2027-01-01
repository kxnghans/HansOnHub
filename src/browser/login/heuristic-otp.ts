import { build2faGuidance } from "./blind-fill-diagnostics";
import type { VerificationGuidance } from "@hansonhub/contracts/agent-secrets";
import { assertRequestNotAborted } from "../../core/recovery";
import type { Page } from "playwright-core";
import {
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
} from "../../contracts";
import {
  type ResolvedVaultBinding,
} from "../credential-provider";
import {
  classifyQrPayload,
  detectAuthWallHeuristics,
  type DetectedAuthWall,
} from "./auth-wall-detection";
import type {
  SignInChallengeRegistry,
} from "./challenge-registry";
import {
  defaultHeuristicVaultReader,
  type HeuristicVaultReader,
} from "./heuristic-sign-in";
import {
  OTP_INPUT_SELECTOR,
  SPLIT_OTP_INPUT_SELECTOR,
  getPageId,
  isTrustedAuthFrameOrigin,
  resolveTrustedAuthFrameWithOrigin,
  safePageUrl,
  type AuthEvalTarget,
} from "./trusted-frames";
import { resolveRef } from "../element-refs";
import { fillMultiBoxOtpAtomically } from "../takeover/keyboard-and-otp";

/** Shared atomic multi-box OTP helper re-exported for callers/Tier 1 OTP cards. */
export { fillMultiBoxOtpAtomically };

/**
 * Insert an origin-bound secret into a matching input without ever exposing the raw secret value.
 */
export async function executeHeuristicInsertSecret(params: {
  page: Page;
  binding: ResolvedVaultBinding;
  expectedOrigin: string;
  takeoverUrl: string;
  ref?: string;
  selector?: string;
  vaultReader?: HeuristicVaultReader;
  /** Recheck device-local plugin authorization around asynchronous provider work. */
  authorize?: () => boolean;
}): Promise<AgentAuthBlockerPayload> {
  const {
    page,
    binding,
    expectedOrigin,
    takeoverUrl,
    ref: explicitRef,
    selector: explicitSelector,
    vaultReader = defaultHeuristicVaultReader,
  } = params;

  const pageOrigin = (() => {
    try {
      return parseCanonicalOrigin(page.url());
    } catch {
      return null;
    }
  })();
  if (!pageOrigin || pageOrigin !== expectedOrigin || binding.origin !== expectedOrigin) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Active tab origin does not match the secret binding origin.",
      next_action: "Navigate to the exact bound origin before calling insert_secret.",
      takeover_url: takeoverUrl,
    };
  }

  const policyChanged = () => ({
    status: "blocked" as const, challenge_id: null, origin: expectedOrigin,
    summary: "Local adapter approval or scope changed.",
    next_action: "Request fresh operator review on this device.",
    takeover_url: takeoverUrl,
  });
  if (params.authorize && !params.authorize()) return policyChanged();
  assertRequestNotAborted("insert_secret");
  const secretOutcome = await vaultReader.readSecret(binding);
  assertRequestNotAborted("insert_secret");
  if (params.authorize && !params.authorize()) return policyChanged();
  if (secretOutcome.locked) {
    return {
      status: "vault_locked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: `Local vault "${binding.descriptor.vault}" is locked or unauthenticated.`,
      next_action: "Unlock your local vault on the host machine and retry.",
      takeover_url: takeoverUrl,
    };
  }
  if (!secretOutcome.value) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Could not retrieve secret from local vault.",
      next_action: "Check your local vault binding or enter the secret via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  const secretValue = secretOutcome.value;
  const authFrame = resolveTrustedAuthFrameWithOrigin(page, expectedOrigin);

  // Path A: explicit @e... ref targeting a visible text/password input or textarea on the verified origin/auth frame.
  if (explicitRef) {
    let resolved: Awaited<ReturnType<typeof resolveRef>>;
    try {
      resolved = await resolveRef(page, explicitRef);
    } catch {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: `Target ref "${explicitRef}" is stale or unavailable on ${expectedOrigin}.`,
        next_action: "Call read_page for a fresh @e... ref and retry insert_secret.",
        takeover_url: takeoverUrl,
      };
    }
    const refOrigin = (() => {
      try {
        return parseCanonicalOrigin(resolved.targetUrl);
      } catch {
        return null;
      }
    })();
    const refOriginAllowed =
      refOrigin === expectedOrigin ||
      Boolean(refOrigin && isTrustedAuthFrameOrigin(expectedOrigin, refOrigin));
    if (!refOrigin || !refOriginAllowed) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Target ref belongs to an unauthorized cross-origin frame.",
        next_action: "Choose an input on the verified origin or enter the secret via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    const prepared = await resolved.handle
      .evaluate((el, origin: string) => {
        if (document.location.origin !== origin) return false;
        const isAllowedInput =
          (el instanceof HTMLTextAreaElement ||
            (el instanceof HTMLInputElement &&
              !["button", "submit", "reset", "checkbox", "radio", "file", "hidden", "image"].includes(
                (el.type || "text").toLowerCase(),
              ))) &&
          !el.disabled &&
          !el.readOnly &&
          el.getClientRects().length > 0;
        if (!isAllowedInput) return false;
        try {
          if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== origin) {
            return false;
          }
        } catch {
          return false;
        }
        el.setAttribute("data-hansonhub-secret-field", "1");
        if (el instanceof HTMLInputElement && el.type !== "password") {
          (el.style as CSSStyleDeclaration & { webkitTextSecurity?: string }).webkitTextSecurity = "disc";
        }
        if (!el.hasAttribute("data-hansonhub-secret-listener")) {
          el.setAttribute("data-hansonhub-secret-listener", "1");
          el.addEventListener("input", () => {
            if (!el.value) el.removeAttribute("data-hansonhub-secret-field");
          });
        }
        return true;
      }, refOrigin)
      .catch(() => false);
    if (!prepared) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: `Target ref "${explicitRef}" is not a fillable same-origin input.`,
        next_action: "Call read_page to select a visible input field or enter the secret via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    const filledTrusted =
      typeof resolved.handle.fill === "function"
        ? await resolved.handle
            .fill(secretValue, { timeout: 2500 })
            .then(async () => (await resolved.handle.inputValue({ timeout: 500 }).catch(() => "")).length > 0)
            .catch(() => false)
        : false;
    const filled = filledTrusted
      ? true
      : await resolved.handle
          .evaluate(
            (el, { origin, val }: { origin: string; val: string }) => {
              if (document.location.origin !== origin) return false;
              if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
              const proto =
                el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (setter) setter.call(el, val);
              else el.value = val;
              const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
              if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              return true;
            },
            { origin: refOrigin, val: secretValue },
          )
          .catch(() => false);
    if (!filled) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: `Could not insert secret into target ref "${explicitRef}".`,
        next_action: "Focus the target field or enter the secret via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    return {
      status: "secret_inserted",
      challenge_id: null,
      origin: expectedOrigin,
      summary: `Inserted secret "${binding.descriptor.label}" on ${expectedOrigin}.`,
      next_action: "Proceed with the page action.",
      takeover_url: takeoverUrl,
    };
  }

  // Path B: selector-based secret insertion (top-level page first, then verified trusted auth frame).
  const targetSelector =
    explicitSelector ??
    binding.selector ??
    'input[type="password"],input[autocomplete="current-password" i],input[autocomplete="new-password" i]';

  const tryInsertOnTarget = async (target: AuthEvalTarget, targetOrigin: string): Promise<boolean> => {
    const canTrustedFill = typeof target.locator === "function";
    const tagged = await target
      .evaluate(
        ({ origin, sel, val, trustedMode }: { origin: string; sel: string; val?: string; trustedMode: boolean }) => {
          if (document.location.origin !== origin) return false;
          for (const prev of Array.from(document.querySelectorAll('[data-hansonhub-secret-target="1"]'))) {
            prev.removeAttribute("data-hansonhub-secret-target");
          }
          const el = Array.from(document.querySelectorAll(sel)).find(
            (node): node is HTMLInputElement | HTMLTextAreaElement =>
              (node instanceof HTMLTextAreaElement ||
                (node instanceof HTMLInputElement &&
                  !["button", "submit", "reset", "checkbox", "radio", "file", "hidden", "image"].includes(
                    (node.type || "text").toLowerCase(),
                  ))) &&
              !node.disabled &&
              !node.readOnly &&
              node.getClientRects().length > 0,
          );
          if (!el) return false;
          try {
            if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== origin) {
              return false;
            }
          } catch {
            return false;
          }
          el.setAttribute("data-hansonhub-secret-field", "1");
          if (el instanceof HTMLInputElement && el.type !== "password") {
            (el.style as CSSStyleDeclaration & { webkitTextSecurity?: string }).webkitTextSecurity = "disc";
          }
          if (!el.hasAttribute("data-hansonhub-secret-listener")) {
            el.setAttribute("data-hansonhub-secret-listener", "1");
            el.addEventListener("input", () => {
              if (!el.value) el.removeAttribute("data-hansonhub-secret-field");
            });
          }
          if (trustedMode) {
            el.setAttribute("data-hansonhub-secret-target", "1");
            return true;
          }
          const proto =
            el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          if (setter) setter.call(el, val ?? "");
          else el.value = val ?? "";
          const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
          if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        },
        {
          origin: targetOrigin,
          sel: targetSelector,
          ...(canTrustedFill ? {} : { val: secretValue }),
          trustedMode: canTrustedFill,
        },
      )
      .catch(() => false);

    if (!tagged) return false;
    if (!canTrustedFill) return true;

    try {
      const stillSafe = await target
        .evaluate((origin: string) => {
          if (document.location.origin !== origin) return false;
          const el = document.querySelector('[data-hansonhub-secret-target="1"]');
          if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
          try {
            if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== origin) return false;
          } catch {
            return false;
          }
          return true;
        }, targetOrigin)
        .catch(() => false);
      if (!stillSafe) return false;

      const loc = target.locator('[data-hansonhub-secret-target="1"]').first();
      const trustedOk = await loc
        .fill(secretValue, { timeout: 2500 })
        .then(async () => (await loc.inputValue({ timeout: 500 }).catch(() => "")).length > 0)
        .catch(() => false);
      if (trustedOk) return true;

      return await target
        .evaluate(
          ({ origin, val }: { origin: string; val: string }) => {
            if (document.location.origin !== origin) return false;
            const el = document.querySelector('[data-hansonhub-secret-target="1"]');
            if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
            const proto =
              el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
            if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          },
          { origin: targetOrigin, val: secretValue },
        )
        .catch(() => false);
    } finally {
      await target
        .evaluate(() => {
          for (const el of Array.from(document.querySelectorAll('[data-hansonhub-secret-target="1"]'))) {
            el.removeAttribute("data-hansonhub-secret-target");
          }
        })
        .catch(() => undefined);
    }
  };

  let inserted = await tryInsertOnTarget(page, expectedOrigin);
  if (!inserted && authFrame) {
    inserted = await tryInsertOnTarget(authFrame.frame, authFrame.origin);
  }

  if (!inserted) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "No matching visible secret input found on the bound origin.",
      next_action: "Focus or open the target form, pass a read_page @e... ref, or enter the secret via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  return {
    status: "secret_inserted",
    challenge_id: null,
    origin: expectedOrigin,
    summary: `Inserted secret "${binding.descriptor.label}" on ${expectedOrigin}.`,
    next_action: "Proceed with the page action.",
    takeover_url: takeoverUrl,
  };
}

/**
 * Submit a one-time code for an active, origin-bound OTP challenge.
 */
export async function executeHeuristicSubmitOtp(params: {
  page: Page;
  expectedOrigin: string;
  credentialOrigin?: string;
  code: string;
  takeoverUrl: string;
  challenges?: SignInChallengeRegistry;
  clientId?: string;
  profileId?: string;
}): Promise<AgentAuthBlockerPayload> {
  const { page, expectedOrigin, credentialOrigin, code, takeoverUrl, challenges, clientId, profileId } = params;
  const cleaned = code.trim();
  if (!/^[A-Za-z0-9]{4,12}$/.test(cleaned)) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Invalid OTP format.",
      next_action: "Provide a valid 4-12 character alphanumeric verification code.",
      takeover_url: takeoverUrl,
    };
  }

  const pageOrigin = (() => {
    try {
      return parseCanonicalOrigin(page.url());
    } catch {
      return null;
    }
  })();
  if (!expectedOrigin.startsWith("https://") || !pageOrigin || !pageOrigin.startsWith("https://") || pageOrigin !== expectedOrigin) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: !expectedOrigin.startsWith("https://") || (pageOrigin && !pageOrigin.startsWith("https://"))
        ? "OTP submission requires a canonical HTTPS origin."
        : "Active tab origin does not match the OTP challenge origin.",
      next_action: "Return to the HTTPS sign-in origin or use Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  const authFrame = resolveTrustedAuthFrameWithOrigin(page, expectedOrigin);
  const submitTarget: AuthEvalTarget = authFrame?.frame ?? page;
  const targetOrigin = authFrame?.origin ?? expectedOrigin;

  const fillOtpOnTarget = (target: AuthEvalTarget, origin: string) =>
    target.evaluate(
      ({ origin: expected, otp, otpSel, splitOtpSel }: { origin: string; otp: string; otpSel: string; splitOtpSel: string }) => {
        if (document.location.origin !== expected) return false;
        const isVis = (el: Element): el is HTMLInputElement =>
          el instanceof HTMLInputElement &&
          !el.disabled &&
          !el.readOnly &&
          el.getClientRects().length > 0;
        const setNative = (el: HTMLInputElement, val: string) => {
          el.setAttribute("data-hansonhub-secret-field", "1");
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          if (setter) setter.call(el, val);
          else el.value = val;
          const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })
            ._valueTracker;
          if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const checkSameOriginForm = (el: HTMLInputElement, btn: HTMLElement | null): boolean => {
          try {
            if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== expected) {
              return false;
            }
            if (
              btn &&
              (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
              btn.hasAttribute("formaction") &&
              new URL(btn.formAction, document.baseURI).origin !== expected
            ) {
              return false;
            }
          } catch {
            return false;
          }
          return true;
        };

        const isAlternativeAuthBtn = (el: HTMLElement): boolean => {
          const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
          return /\b(passkey|security key|webauthn)\b/i.test(text) || el.id === "swp";
        };
        const isClickable = (el: Element | null): el is HTMLElement => {
          if (!(el instanceof HTMLElement)) return false;
          if (isAlternativeAuthBtn(el)) return false;
          if ((el as HTMLButtonElement).disabled || el.matches(':disabled,[aria-disabled="true"]')) return false;
          if (!el.getClientRects().length) return false;
          const st = getComputedStyle(el);
          return st.visibility !== "hidden" && st.display !== "none";
        };
        const findOtpButton = (inputEl: HTMLInputElement): HTMLElement | null => {
          const formSubmit = Array.from(
            inputEl.form?.querySelectorAll('button[type="submit"],input[type="submit"]') ?? [],
          ).find(isClickable);
          if (formSubmit) return formSubmit;
          const appleSignIn = document.querySelector("#sign-in");
          if (isClickable(appleSignIn)) return appleSignIn;
          return (
            Array.from(document.querySelectorAll("button")).find(
              (b) =>
                isClickable(b) &&
                /^(verify|submit|continue|sign in)$/i.test((b.textContent ?? "").trim()),
            ) ?? null
          );
        };

        // Handle split single-digit OTP boxes (e.g. Apple, Frontier Vue/React 6-box modals).
        let splitBoxes = Array.from(document.querySelectorAll(splitOtpSel))
          .filter(isVis)
          .filter((el) => el.maxLength === 1);
        if (splitBoxes.length < 4) {
          const genericBoxes = Array.from(document.querySelectorAll('input[maxlength="1"]')).filter(isVis);
          if (genericBoxes.length === otp.length && genericBoxes.length >= 4) {
            splitBoxes = genericBoxes;
          }
        }
        if (splitBoxes.length === otp.length && splitBoxes.length >= 4) {
          const btn = findOtpButton(splitBoxes[0]!);
          if (!checkSameOriginForm(splitBoxes[0]!, btn)) return false;
          for (const box of splitBoxes) {
            box.setAttribute("data-hansonhub-secret-field", "1");
          }
          // Try atomic synthetic ClipboardEvent("paste") first for paste-aware Vue/React OTP modals.
          const first = splitBoxes[0]!;
          first.focus?.();
          let pastedAtomically = false;
          try {
            let clipboardData: DataTransfer | null = null;
            if (typeof DataTransfer === "function") {
              clipboardData = new DataTransfer();
              clipboardData.setData("text/plain", otp);
            }
            if (typeof ClipboardEvent === "function") {
              const pasteEvent = new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                ...(clipboardData ? { clipboardData } : {}),
              });
              if (!pasteEvent.clipboardData && clipboardData) {
                Object.defineProperty(pasteEvent, "clipboardData", { value: clipboardData });
              }
              first.dispatchEvent(pasteEvent);
              pastedAtomically = splitBoxes.map((b) => b.value ?? "").join("") === otp;
            }
          } catch {
            pastedAtomically = false;
          }
          if (!pastedAtomically) {
            for (let i = 0; i < splitBoxes.length; i += 1) {
              const box = splitBoxes[i]!;
              const ch = otp[i]!;
              box.focus?.();
              box.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
              setNative(box, ch);
              box.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true, cancelable: true }));
            }
          }
          if (btn) btn.click();
          return true;
        }

        const otpInput = Array.from(document.querySelectorAll(otpSel)).find(isVis);
        if (!otpInput) return false;
        const btn = findOtpButton(otpInput);
        if (!checkSameOriginForm(otpInput, btn)) return false;
        setNative(otpInput, otp);
        if (btn) btn.click();
        return true;
      },
      { origin, otp: cleaned, otpSel: OTP_INPUT_SELECTOR, splitOtpSel: SPLIT_OTP_INPUT_SELECTOR },
    );

  // Try top-level page first when the credential belongs to the host origin; otherwise target only the matching verified auth child frame.
  const canFillHost = credentialOrigin === undefined || credentialOrigin === expectedOrigin;
  const canFillChild = submitTarget !== page && (credentialOrigin === undefined || targetOrigin === credentialOrigin);
  let usedTarget: AuthEvalTarget = page;
  let usedOrigin = expectedOrigin;
  let filled = canFillHost ? await fillOtpOnTarget(page, expectedOrigin) : false;
  if (!filled && canFillChild) {
    filled = await fillOtpOnTarget(submitTarget, targetOrigin);
    if (filled) {
      usedTarget = submitTarget;
      usedOrigin = targetOrigin;
    }
  }

  if (!filled) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "No visible same-origin OTP input field found on the challenge origin.",
      next_action: "Complete verification via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  const clearMarkedOtpFields = async (): Promise<void> => {
    await usedTarget
      .evaluate((origin: string) => {
        if (document.location.origin !== origin) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        for (const el of Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))) {
          if (el instanceof HTMLInputElement) {
            if (setter) setter.call(el, "");
            else el.value = "";
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      }, usedOrigin)
      .catch(() => undefined);
  };

  const postOtpWall = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
  if (!postOtpWall) {
    await clearMarkedOtpFields();
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Could not verify post-OTP authentication state.",
      next_action: "Complete verification via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  const pageId = getPageId(page);
  const buildPostOtpBlocker = (
    activeWall: DetectedAuthWall,
    wallOrigin: string,
  ): AgentAuthBlockerPayload | null => {
    if (!wallOrigin.startsWith("https://")) return null;
    if (activeWall.blocker === "qr_required") {
      if (activeWall.qrSuppressed) {
        return {
          status: "qr_required",
          challenge_id: null,
          origin: wallOrigin,
          summary: "Sensitive authenticator provisioning QR detected and withheld from remote relay.",
          next_action: "Complete authenticator setup directly on the host via Take Over.",
          takeover_url: takeoverUrl,
          qr_kind: "opaque",
          qr_payload_url: null,
          qr_trust: "unvetted",
          destination_host: null,
        };
      }
      const qrMeta = classifyQrPayload(activeWall.qrRawPayload, wallOrigin);
      const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
      const qrChallenge =
        challenges && clientId && profileId
          ? challenges.create({
              clientId,
              profileId,
              origin: wallOrigin,
              requestedOrigin: wallOrigin !== expectedOrigin ? expectedOrigin : undefined,
              pageId,
              kind: isUrlQr ? "qr_link" : "qr_opaque",
              portalKind: isUrlQr ? "qr_link" : "qr_opaque",
              qrUrl: qrMeta.qr_payload_url,
              qrHost: qrMeta.destination_host ?? new URL(wallOrigin).host,
              qrVetted: qrMeta.qr_trust === "vetted",
              qrDataUrl: activeWall.qrDataUrl ?? null,
            })
          : null;
      return {
        status: "qr_required",
        challenge_id: qrChallenge?.challengeId ?? null,
        origin: wallOrigin,
        summary:
          qrMeta.qr_kind === "url" && qrMeta.destination_host
            ? `QR sign-in detected (${qrMeta.qr_trust} host: ${qrMeta.destination_host}).`
            : "Opaque QR sign-in challenge detected.",
        next_action: "Ask the operator to review the QR challenge in the Portal.",
        takeover_url: takeoverUrl,
        ...qrMeta,
      };
    }
    if (activeWall.blocker === "push_approval_required") {
      const pushChallenge =
        challenges && clientId && profileId
          ? challenges.create({
              clientId,
              profileId,
              origin: wallOrigin,
              requestedOrigin: wallOrigin !== expectedOrigin ? expectedOrigin : undefined,
              pageId,
              kind: "phone_push",
              portalKind: "phone_push",
              promptText: "Approve sign-in on your trusted device",
              challengeNumber: activeWall.pushNumber ?? null,
            })
          : null;
      return {
        status: "push_approval_required",
        challenge_id: pushChallenge?.challengeId ?? null,
        origin: wallOrigin,
        summary: "Push approval required on your trusted device.",
        next_action: "Approve the push notification on your device, then resume.",
        takeover_url: takeoverUrl,
      };
    }
    if (activeWall.blocker === "captcha_required" || activeWall.blocker === "passkey_required") {
      return {
        status: activeWall.blocker,
        challenge_id: null,
        origin: wallOrigin,
        summary:
          activeWall.blocker === "captcha_required"
            ? "CAPTCHA challenge detected after OTP submission."
            : "Passkey / WebAuthn prompt detected after OTP submission.",
        next_action: "Complete verification via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    return null;
  };

  if (postOtpWall.originMatches) {
    const blockerOutcome = buildPostOtpBlocker(postOtpWall, expectedOrigin);
    if (blockerOutcome) {
      await clearMarkedOtpFields();
      return blockerOutcome;
    }
    if (postOtpWall.hasOtp || postOtpWall.hasPassword || postOtpWall.hasUsername || postOtpWall.blocker !== null) {
      await clearMarkedOtpFields();
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "One-time verification code did not clear the sign-in wall.",
        next_action: "Complete verification via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
  } else {
    const settledOrigin = (() => {
      try {
        return parseCanonicalOrigin(page.url());
      } catch {
        return null;
      }
    })();
    const settledWall = settledOrigin
      ? await detectAuthWallHeuristics(page, settledOrigin).catch(() => null)
      : null;
    if (settledWall && settledWall.originMatches && settledOrigin) {
      const redirectBlocker = buildPostOtpBlocker(settledWall, settledOrigin);
      if (redirectBlocker) {
        await clearMarkedOtpFields();
        return redirectBlocker;
      }
    }
    if (
      !settledWall ||
      !settledWall.originMatches ||
      settledWall.hasOtp ||
      settledWall.hasPassword ||
      settledWall.hasUsername ||
      settledWall.blocker !== null
    ) {
      await clearMarkedOtpFields();
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Post-OTP redirect landed on an unverified or gated page.",
        next_action: "Complete verification via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
  }

  return {
    status: "signed_in",
    challenge_id: null,
    origin: expectedOrigin,
    summary: `Submitted one-time verification code on ${expectedOrigin}.`,
    next_action: "Continue browsing on this profile.",
    takeover_url: takeoverUrl,
  };
}

export function verificationGuidance(
  wall: DetectedAuthWall,
  origin: string,
  binding?: ResolvedVaultBinding,
  returnOrigin?: string,
  candidate?: ResolvedVaultBinding,
): VerificationGuidance {
  const method = wall.blocker === "push_approval_required" ? "push" : wall.otpMethod ?? "unknown";
  const selected = binding?.origin === origin ? binding : undefined;
  const account = selected?.username || selected?.descriptor.username;
  const vault = selected ?? candidate;
  const context = {
    ...(account ? { account } : {}),
    ...(returnOrigin && returnOrigin !== origin ? { returnHost: new URL(returnOrigin).host } : {}),
  };
  if (method === "push") return { ...context, method, source: "Trusted device", action: "Review the sign-in notification on your trusted device." };
  if (method === "sms") return { ...context, method, source: "SMS", action: "Enter the latest code sent by text message." };
  if (method === "email") return { ...context, method, source: "Email", action: "Enter the latest code from the sign-in email." };
  const entry = vault?.totpKey && vault.origin === origin
    ? vault.descriptor.vault + " · " + vault.descriptor.label : undefined;
  if (method === "authenticator") {
    const guidance = build2faGuidance({ method: "totp", totpRemainingSeconds: 30 - Math.floor(Date.now() / 1000) % 30 });
    return { ...context, method, source: selected && entry ? "Check " + entry : "Authenticator app",
      ...(candidate && entry ? { hint: "Possible entry in " + entry } : {}),
      action: guidance.waitForNextTotpWindow ? guidance.steps.join(" ") : "Enter the current code for this account from your authenticator. If rejected, verify the account and use a fresh code." };
  }
  return { ...context, method, source: "Code source unknown",
    ...(entry ? { hint: "Possible entry in " + entry } : {}),
    action: "Check the site’s instructions in Take Over to confirm where to get the code." };
}

/**
 * Detect and surface an active in-page OTP, QR, or phone-push challenge into the
 * operator's Portal challenge registry (deduplicated per client/profile/origin/kind).
 * Returns ONLY a non-secret summary suitable for agent responses — raw QR URLs and
 * push challenge numbers stay strictly on the Portal surface.
 */
export async function detectAndSurfaceActiveChallenge(params: {
  page: Page;
  expectedUrl?: string;
  expectedOrigin: string;
  clientId: string;
  profileId: string;
  challenges: SignInChallengeRegistry;
  requestedOrigin?: string;
  returnOrigin?: string;
  lookupLogins?: () => Promise<ResolvedVaultBinding[]>;
}): Promise<{
  id: string;
  kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
  status: "otp_required" | "push_approval_required" | "qr_required";
  createdAt: string;
} | null> {
  const { page, expectedOrigin, clientId, profileId, challenges, requestedOrigin, returnOrigin = requestedOrigin } = params;
  if (!expectedOrigin.startsWith("https://")) return null;
  const wall = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
  if (!wall || !wall.originMatches || wall.isChallengeSelectionPage ||
      (params.expectedUrl !== undefined && (page.isClosed() || page.url() !== params.expectedUrl))) return null;
  assertRequestNotAborted();
  const pageId = getPageId(page);
  const pageUrl = safePageUrl(page, expectedOrigin);

  if (wall.blocker === "qr_required") {
    if (wall.qrSuppressed) return null;
    const qrMeta = classifyQrPayload(wall.qrRawPayload, expectedOrigin);
    const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
    const kind = isUrlQr ? "qr_link" : "qr_opaque";
    const rec = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      ...(requestedOrigin ? { requestedOrigin } : {}),
      pageId,
      pageUrl,
      kind,
      portalKind: kind,
      qrUrl: qrMeta.qr_payload_url,
      qrHost: qrMeta.destination_host ?? new URL(expectedOrigin).host,
      qrVetted: qrMeta.qr_trust === "vetted",
      qrDataUrl: wall.qrDataUrl ?? null,
    });
    return { id: rec.challengeId, kind, status: "qr_required", createdAt: new Date(rec.createdAt).toISOString() };
  }

  if (wall.blocker === "push_approval_required") {
    const rec = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      ...(requestedOrigin ? { requestedOrigin } : {}),
      pageId,
      pageUrl,
      guidance: verificationGuidance(wall, expectedOrigin, undefined, returnOrigin),
      kind: "phone_push",
      portalKind: "phone_push",
      promptText: "Approve sign-in on your trusted device",
      challengeNumber: wall.pushNumber ?? null,
    });
    return { id: rec.challengeId, kind: "phone_push", status: "push_approval_required", createdAt: new Date(rec.createdAt).toISOString() };
  }

  if (wall.blocker === "passkey_required" || wall.blocker === "captcha_required") {
    return null;
  }

  if (wall.blocker === "otp_required" || wall.hasOtp) {
    const candidates = wall.otpMethod === "sms" || wall.otpMethod === "email" ? [] :
      (await params.lookupLogins?.() ?? []).filter(item => item.origin === expectedOrigin && item.totpKey);
    assertRequestNotAborted();
    if (page.isClosed?.() || safePageUrl(page, expectedOrigin) !== pageUrl) return null;
    const rec = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      ...(requestedOrigin ? { requestedOrigin } : {}),
      pageId,
      pageUrl,
      kind: "otp",
      portalKind: "otp",
      guidance: verificationGuidance(wall, expectedOrigin, undefined, returnOrigin, candidates.length === 1 ? candidates[0] : undefined),
    });
    return { id: rec.challengeId, kind: "otp", status: "otp_required", createdAt: new Date(rec.createdAt).toISOString() };
  }

  return null;
}

