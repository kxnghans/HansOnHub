import { diagnoseMissingPassword } from "./blind-fill-diagnostics";
import { discoverCombinedForm } from "./combined-form";
import { getActiveRequestSignal } from "../../core/recovery";
import type { Frame, Page } from "playwright-core";
import {
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
} from "../../contracts";
import {
  parseLoginSecretValue,
  readCredentialFromProvidersWithStatus,
  readTotpFromProviders,
  type ResolvedVaultBinding,
} from "../credential-provider";
import {
  classifyQrPayload,
  detectAuthWallHeuristics,
  type DetectedAuthWall,
} from "./auth-wall-detection";
import { executeHeuristicSubmitOtp, verificationGuidance } from "./heuristic-otp";
import {
  AuthCooldownTracker,
  buildAuthCooldownSummary,
  fillInputHumanPaced,
  moveAndClickHumanPaced,
  type HumanPaceOptions,
} from "./spa-pacing";
import type {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
} from "./challenge-registry";

const cooldownTrackersByBreaker = new WeakMap<SignInCircuitBreaker, AuthCooldownTracker>();

function getCooldownTracker(breaker: SignInCircuitBreaker): AuthCooldownTracker {
  let tracker = cooldownTrackersByBreaker.get(breaker);
  if (!tracker) {
    tracker = new AuthCooldownTracker();
    cooldownTrackersByBreaker.set(breaker, tracker);
  }
  return tracker;
}
import {
  AUTH_PASSWORD_INPUT_SELECTOR,
  AUTH_USERNAME_INPUT_SELECTOR,
  OTP_INPUT_SELECTOR,
  PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
  SPLIT_OTP_INPUT_SELECTOR,
  TRY_ANOTHER_WAY_BUTTON_TEXT_SOURCE,
  getPageId,
  isLiveTrustedAuthFrame,
  isTrustedAuthFrameOrigin,
  resolveTrustedAuthFrameWithOrigin,
  waitForTrustedAuthFrame,
  type AuthEvalTarget,
} from "./trusted-frames";

export interface HeuristicVaultReader {
  readSecret(binding: ResolvedVaultBinding): Promise<{
    value?: string;
    locked: boolean;
    errorCode?: AgentAuthBlockerPayload["error_code"];
  }>;
  readTotp?(binding: ResolvedVaultBinding): Promise<string | undefined>;
}

export const defaultHeuristicVaultReader: HeuristicVaultReader = {
  readSecret: (binding) => readCredentialFromProvidersWithStatus(binding.sources, binding.secretKey),
  readTotp: (binding) =>
    binding.totpKey ? readTotpFromProviders(binding.sources, binding.totpKey) : Promise.resolve(undefined),
};

/**
 * Execute an origin-bound smart heuristic sign-in on the active page.
 * Verifies exact canonical origin before reading or filling any credential,
 * supports combined and 2-step Next -> Password walls, detects blockers (CAPTCHA, Passkey,
 * QR with vetted/unvetted trust label, Push approval, OTP, vault_locked),
 * and serializes sign-in attempts while respecting provider rate limits.
 */
export async function executeHeuristicSignIn(params: {
  page: Page;
  binding: ResolvedVaultBinding;
  expectedOrigin: string;
  requestedOrigin?: string;
  returnOrigin?: string;
  authorize?: () => boolean;
  takeoverUrl: string;
  clientId: string;
  profileId: string;
  challenges: SignInChallengeRegistry;
  circuitBreaker: SignInCircuitBreaker;
  authCooldown?: AuthCooldownTracker;
  humanPace?: HumanPaceOptions;
  vaultReader?: HeuristicVaultReader;
  onVerifiedCredentialSubmit?: () => void;
  canSurfaceOrigin?: (origin: string) => boolean;
}): Promise<AgentAuthBlockerPayload> {
  const {
    page,
    binding,
    expectedOrigin,
    requestedOrigin = expectedOrigin,
    returnOrigin = requestedOrigin,
    authorize,
    takeoverUrl,
    clientId,
    profileId,
    challenges,
    circuitBreaker,
    authCooldown = getCooldownTracker(circuitBreaker),
    humanPace,
    vaultReader = defaultHeuristicVaultReader,
    canSurfaceOrigin,
  } = params;
  const pageId = getPageId(page);

  const getPageOrigin = () => {
    try {
      return parseCanonicalOrigin(page.url());
    } catch {
      return null;
    }
  };
  const pageOrigin = getPageOrigin();
  const isDirectPageMatch = Boolean(pageOrigin && pageOrigin === expectedOrigin);
  const isEmbeddedTrustedAuthFrame =
    !isDirectPageMatch && pageOrigin === requestedOrigin && isTrustedAuthFrameOrigin(requestedOrigin, expectedOrigin);
  if (!pageOrigin || binding.origin !== expectedOrigin || (!isDirectPageMatch && !isEmbeddedTrustedAuthFrame)) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Active tab origin does not match the vault account origin.",
      next_action: "Navigate to the exact bound origin before calling sign_in.",
      takeover_url: takeoverUrl,
    };
  }
  // `hostOrigin` is the verified top-level tab origin (`expectedOrigin` normally, or the verified
  // embedding parent origin when `binding.origin` targets an allowlisted first-party auth iframe).
  const hostOrigin = pageOrigin;
  const requiredChildOrigin = isEmbeddedTrustedAuthFrame ? expectedOrigin : undefined;
  const wallDetectOptions = requiredChildOrigin ? { requiredChildOrigin } : { topLevelOnly: true };
  const originChanged = (): AgentAuthBlockerPayload => ({
    status: "blocked",
    challenge_id: null,
    origin: expectedOrigin,
    summary: "The authorized sign-in destination changed or is unavailable.",
    next_action: "Open the approved sign-in form or complete sign-in via Take Over.",
    takeover_url: takeoverUrl,
  });
  const resetSignInBreakers = () => {
    circuitBreaker.reset(profileId, expectedOrigin);
    authCooldown.clearCooldown(profileId, expectedOrigin);
    if (hostOrigin !== expectedOrigin) {
      circuitBreaker.reset(profileId, hostOrigin);
      authCooldown.clearCooldown(profileId, hostOrigin);
    }
  };

  const duplicateAttempt = (): AgentAuthBlockerPayload => {
    const rejection = circuitBreaker.getRejectionReason(profileId, expectedOrigin);
    const summary =
      rejection === "rate_limited"
        ? "Sign-in was paused because the identity provider rate-limited attempts. No credentials were resubmitted."
        : "A sign-in attempt is already in progress. No credentials were resubmitted.";
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary,
      next_action:
        "Inspect the tab with read_page. Wait for the current attempt or provider rate limit to clear.",
      takeover_url: takeoverUrl,
    };
  };
  const verificationStep = (): AgentAuthBlockerPayload => ({
    status: "verification_required",
    challenge_id: null,
    origin: expectedOrigin,
    summary: "The page is asking for a verification method.",
    next_action: "Inspect this tab with read_page and select the operator’s preferred method. Check for an active challenge before asking for approval.",
    takeover_url: takeoverUrl,
  });

  let wall = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions);
  if (!wall.originMatches) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Document origin changed during sign-in inspection.",
      next_action: "Open Take Over to verify the page.",
      takeover_url: takeoverUrl,
    };
  }

  // If the parent host embeds an allowlisted first-party auth iframe (e.g. appstoreconnect.apple.com
  // -> idmsa.apple.com) that loads asynchronously, wait briefly before inspecting again.
  if (
    !wall.blocker &&
    !wall.hasUsername &&
    !wall.hasPassword &&
    !wall.hasAccountChooser &&
    requiredChildOrigin &&
    !resolveTrustedAuthFrameWithOrigin(page, hostOrigin, requiredChildOrigin)
  ) {
    const waitedFrame = await waitForTrustedAuthFrame(page, hostOrigin, 4000, requiredChildOrigin);
    if (waitedFrame) {
      wall = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions);
      if (!wall.originMatches) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: expectedOrigin,
          summary: "Document origin changed during sign-in inspection.",
          next_action: "Open Take Over to verify the page.",
          takeover_url: takeoverUrl,
        };
      }
    }
  }

  // Resolve the active evaluation target (either the allowlisted first-party auth iframe or top-level page).
  // Fail closed when `isEmbeddedTrustedAuthFrame`: a credential bound to an embedded child origin
  // (e.g. idmsa.apple.com) may ONLY execute inside that verified child frame, never on the parent document.
  const initialAuthFrame = requiredChildOrigin
    ? resolveTrustedAuthFrameWithOrigin(page, hostOrigin, requiredChildOrigin)
    : null;
  if (isEmbeddedTrustedAuthFrame && (!initialAuthFrame || initialAuthFrame.origin !== expectedOrigin)) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: `Expected trusted sign-in iframe (${expectedOrigin}) is not present on ${hostOrigin}.`,
      next_action: "Reload or open the sign-in form on this page, or complete sign-in via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  let activeTarget: AuthEvalTarget = initialAuthFrame?.frame ?? page;
  const targetOrigin = expectedOrigin;
  const credentialTargetIsLive = () => {
    if (getActiveRequestSignal()?.aborted || authorize?.() === false || getPageOrigin() !== hostOrigin) return false;
    if (!requiredChildOrigin && activeTarget === page) return true;
    return activeTarget !== page &&
      isLiveTrustedAuthFrame(page, hostOrigin, activeTarget as Frame, expectedOrigin);
  };
  if (!credentialTargetIsLive()) return originChanged();

  const watchVerification = () => {
    circuitBreaker.watchVerification(profileId, expectedOrigin, pageId, release => {
      if (page.isClosed?.()) release();
      else page.once?.("close", release);
    });
  };

  // A method menu is a non-secret continuation, even when a submission is reserved.
  if (wall.isChallengeSelectionPage && !wall.authErrorCode && !wall.hasPassword && !wall.blocker) {
    watchVerification();
    return verificationStep();
  }
  if (circuitBreaker.isTripped(profileId, expectedOrigin)) return duplicateAttempt();
  const activeCooldown = authCooldown.getActiveCooldown(profileId, expectedOrigin);
  if (activeCooldown) {
    const { summary, next_action } = buildAuthCooldownSummary(activeCooldown);
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary,
      next_action,
      takeover_url: takeoverUrl,
    };
  }

  // Handle IdP account-chooser screens (e.g. Google /v3/signin/accountchooser) before touching the 1-try breaker.
  if (!isEmbeddedTrustedAuthFrame && !wall.hasUsername && !wall.hasPassword && !wall.blocker && wall.hasAccountChooser) {
    const chooserClick = await page
      .evaluate(
        ({
          origin,
          targetEmail,
          useTrustedChooser,
        }: {
          origin: string;
          targetEmail: string;
          useTrustedChooser: boolean;
        }) => {
          if (document.location.origin !== origin) return "origin_mismatch";
          const isVisible = (el: Element | null): el is HTMLElement => {
            if (!(el instanceof HTMLElement)) return false;
            if (!el.getClientRects().length) return false;
            const style = getComputedStyle(el);
            return style.visibility !== "hidden" && style.display !== "none";
          };
          const normalized = targetEmail.trim().toLowerCase();
          if (normalized) {
            const rawDirectCards = Array.from(
              document.querySelectorAll("[data-identifier],[data-email]"),
            ).filter((el): el is HTMLElement => {
              if (!isVisible(el)) return false;
              const attr = (
                el.getAttribute("data-identifier") ||
                el.getAttribute("data-email") ||
                ""
              )
                .trim()
                .toLowerCase();
              return attr === normalized;
            });
            // Deduplicate nested [data-identifier] / [data-email] wrappers inside the same account tile.
            const directCards = rawDirectCards.filter(
              (el) => !rawDirectCards.some((other) => other !== el && other.contains(el)),
            );
            if (directCards.length === 1) {
              directCards[0]!.setAttribute("data-hansonhub-chooser-target", "1");
              if (!useTrustedChooser) directCards[0]!.click();
              return "clicked_account";
            }
            if (directCards.length > 1) {
              return "ambiguous";
            }
            // Fallback: inspect leaf interactive account tiles (never both parent listitem AND child link)
            // using `innerText` (preserves block newlines between display name and email) + leaf text nodes
            // so concatenated `textContent` like "Hans On Creationshansoncreation@gmail.com" matches cleanly.
            const rawTiles = Array.from(
              document.querySelectorAll('li [role="link"],li button,[data-authuser]'),
            ).filter(isVisible);
            const tileCandidates =
              rawTiles.length > 0
                ? rawTiles
                : Array.from(document.querySelectorAll('[role="listitem"]')).filter(isVisible);
            const extractEmails = (el: HTMLElement): string[] => {
              const found = new Set<string>();
              const addFrom = (raw: string) => {
                for (const tok of raw.split(/[\s,;()<>[\]]+/)) {
                  const clean = tok.trim().toLowerCase();
                  if (clean.includes("@") && !clean.startsWith("@") && !clean.endsWith("@")) {
                    found.add(clean);
                  }
                }
              };
              if (typeof el.innerText === "string" && el.innerText.trim()) {
                addFrom(el.innerText);
              }
              const leafNodes = el.querySelectorAll("div,span,p,small");
              for (const child of Array.from(leafNodes)) {
                if (child.children.length === 0) {
                  addFrom(child.textContent ?? "");
                }
              }
              if (found.size === 0) {
                addFrom(el.textContent ?? "");
              }
              return [...found];
            };
            const textCards = tileCandidates.filter((el) => {
              const emailTokens = extractEmails(el);
              return emailTokens.length === 1 && emailTokens[0] === normalized;
            });
            if (textCards.length === 1) {
              textCards[0]!.setAttribute("data-hansonhub-chooser-target", "1");
              if (!useTrustedChooser) textCards[0]!.click();
              return "clicked_account";
            }
            if (textCards.length > 1) {
              return "ambiguous";
            }
          }
          const useAnother = Array.from(
            document.querySelectorAll('li [role="link"],li button,[role="link"],button,a,[role="button"],li'),
          ).find((el) => {
            if (!isVisible(el)) return false;
            const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
            return /^(?:use another account|sign in with a different account|add another account|switch account)$/i.test(
              text,
            );
          });
          if (useAnother && useAnother instanceof HTMLElement) {
            useAnother.setAttribute("data-hansonhub-chooser-target", "1");
            if (!useTrustedChooser) useAnother.click();
            return "clicked_use_another";
          }
          return "none";
        },
        {
          origin: expectedOrigin,
          targetEmail: binding.username ?? "",
          useTrustedChooser: typeof page.locator === "function",
        },
      )
      .catch(() => "none");

    if (
      (chooserClick === "clicked_account" || chooserClick === "clicked_use_another") &&
      typeof page.locator === "function"
    ) {
      await page
        .locator('[data-hansonhub-chooser-target="1"]')
        .first()
        .click({ timeout: 2500 })
        .catch(() => undefined);
    }

    if (chooserClick === "clicked_account" || chooserClick === "clicked_use_another") {
      await Promise.race([
        page
          .locator('input[type="password"],input[type="email"],input[autocomplete~="username" i],input[autocomplete~="one-time-code" i]')
          .first()
          .waitFor({ state: "visible", timeout: 4000 })
          .catch(() => undefined),
        page.waitForURL((u) => u.origin !== expectedOrigin, { timeout: 4000 }).catch(() => undefined),
      ]);
      const nextOrigin = (() => {
        try {
          return parseCanonicalOrigin(page.url());
        } catch {
          return null;
        }
      })();
      if (nextOrigin && nextOrigin !== expectedOrigin) {
        const settled = await detectAuthWallHeuristics(page, nextOrigin).catch(() => null);
        if (
          settled &&
          (settled.authErrorCode === "invalid_credentials" || settled.authErrorCode === "rate_limited")
        ) {
          circuitBreaker.recordFailure(profileId, expectedOrigin, settled.authErrorCode);
          if (settled.authErrorCode === "rate_limited") {
            authCooldown.recordCooldown(profileId, expectedOrigin, "rate_limited");
          }
          return {
            status: "blocked",
            challenge_id: null,
            origin: expectedOrigin,
            summary:
              settled.authErrorCode === "invalid_credentials"
                ? "Identity provider reported invalid email or password."
                : "Identity provider rate-limited or temporarily locked sign-in attempts.",
            next_action:
              "Do not resubmit credentials. Confirm the account with the operator or complete sign-in via Take Over.",
            takeover_url: takeoverUrl,
            ...(settled.ssoOptions?.length ? { sso_options: settled.ssoOptions } : {}),
          };
        }
        if (
          settled &&
          settled.originMatches &&
          !settled.authErrorCode &&
          !settled.hasHeadlessRejection &&
          !settled.hasPassword &&
          !settled.hasUsername &&
          !settled.hasOtp &&
          !settled.isChallengeSelectionPage && !settled.hasChallengeRoute && settled.blocker === null
        ) {
          circuitBreaker.reset(profileId, expectedOrigin);
          return {
            status: "signed_in",
            challenge_id: null,
            origin: nextOrigin,
            summary: `Selected saved account ${binding.descriptor.label} on account chooser.`,
            next_action: "Continue using read_page or interact on the signed-in session.",
            takeover_url: takeoverUrl,
          };
        }
      }
      wall = await detectAuthWallHeuristics(page, expectedOrigin, wallDetectOptions);
      if (!wall.originMatches) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: expectedOrigin,
          summary: "Account chooser redirected to a different sign-in wall.",
          next_action: "Inspect the current page with read_page or complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
    }
  }

  if (wall.authErrorCode === "invalid_credentials" || wall.authErrorCode === "rate_limited") {
    circuitBreaker.recordFailure(profileId, expectedOrigin, wall.authErrorCode);
    if (wall.authErrorCode === "rate_limited") {
      authCooldown.recordCooldown(profileId, expectedOrigin, "rate_limited");
    }
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary:
        wall.authErrorCode === "invalid_credentials"
          ? "Identity provider reported invalid email or password."
          : "Identity provider rate-limited or temporarily locked sign-in attempts.",
      next_action:
        "Do not resubmit credentials. Confirm the account with the operator or complete sign-in via Take Over.",
      takeover_url: takeoverUrl,
      ...(wall.ssoOptions?.length ? { sso_options: wall.ssoOptions } : {}),
    };
  }

  if (wall.isChallengeSelectionPage && !wall.authErrorCode && !wall.hasPassword && !wall.blocker) {
    return verificationStep();
  }

  // The ordinary wall probe only sees light DOM. Before assuming a single-field flow,
  // look for one complete, visible pair without ever combining separate documents.
  const discovery = !wall.blocker && !wall.hasHeadlessRejection && (!wall.hasUsername || !wall.hasPassword) &&
    !binding.usernameSelector && !binding.passwordSelector && !binding.submitSelector &&
    typeof page.frames === "function" && typeof activeTarget.evaluateHandle === "function"
      ? await discoverCombinedForm(page, expectedOrigin, activeTarget)
      : null;
  const combined = discovery?.form;
  const fieldFailure = (submitted = false): AgentAuthBlockerPayload => ({
    status: "blocked", challenge_id: null, origin: expectedOrigin, takeover_url: takeoverUrl,
    field_detection: discovery?.reason ?? "no-match",
    summary: (submitted ? "Sign-in still needs verification for " : "Could not verify the login fields for ") +
      (binding.username || binding.descriptor.label) + " on " + new URL(expectedOrigin).host +
      (submitted ? " after the submission attempt." : " before submission."),
    next_action: "Use Take Over to finish signing in on this tab.",
  });
  if (combined) {
    activeTarget = combined.target;
    wall = { ...wall, hasUsername: true, hasPassword: true };
  } else if (discovery?.reason === "ambiguous") return fieldFailure();
  else if (discovery) {
    if (!credentialTargetIsLive()) return originChanged();
    wall = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions);
    if (!wall.originMatches) return originChanged();
    if (wall.authErrorCode) return fieldFailure();
    if (wall.isChallengeSelectionPage) return verificationStep();
  }

  // Avoid tripping the 1-try circuit breaker when no login input fields or blockers exist on the page.
  if (!wall.blocker && !wall.hasUsername && !wall.hasPassword) {
    if (wall.hasHeadlessRejection) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Identity provider rejected automated sign-in (headless/browser security check).",
        next_action: "Relaunch this profile in headed mode or complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
        headless_rejected: true,
      };
    }
    if (!wall.ssoOptions?.length) return fieldFailure();
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: `No password form detected. SSO options available (${wall.ssoOptions.join(", ")}).`,
      next_action: "Click an approved SSO option via interact or sign in via Take Over.",
      takeover_url: takeoverUrl,
      sso_options: wall.ssoOptions,
      ...(wall.availableAuthOptions?.length ? { available_auth_options: wall.availableAuthOptions } : {}),
    };
  }

  const buildBlockerOutcome = (activeWall: DetectedAuthWall): AgentAuthBlockerPayload | null => {
    if (activeWall.blocker === "captcha_required") {
      return {
        status: "captcha_required",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "CAPTCHA challenge detected on sign-in wall.",
        next_action: "Complete the CAPTCHA via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    if (activeWall.blocker === "passkey_required") {
      return {
        status: "passkey_required",
        challenge_id: null,
        origin: expectedOrigin,
        summary: activeWall.hasPasskeyFallback
          ? "Passkey / WebAuthn prompt detected; an alternative sign-in control is available."
          : "Passkey / WebAuthn prompt detected on sign-in wall.",
        next_action: activeWall.hasPasskeyFallback
          ? "Inspect the available sign-in options before using Take Over."
          : "Complete the passkey verification on device via Take Over.",
        takeover_url: takeoverUrl,
        ...(activeWall.availableAuthOptions?.length ? { available_auth_options: activeWall.availableAuthOptions } : {}),
        ...(activeWall.hasPasskeyFallback ? { passkey_fallback_available: true } : {}),
        ...(activeWall.ssoOptions?.length ? { sso_options: activeWall.ssoOptions } : {}),
      };
    }
    if (activeWall.blocker === "qr_required") {
      if (activeWall.qrSuppressed) {
        const isUnclassified = activeWall.qrSuppressionReason === "unclassified";
        return {
          status: "qr_required",
          challenge_id: null,
          origin: expectedOrigin,
          summary: isUnclassified
            ? "Unclassified QR image could not be verified as a sign-in challenge and was withheld from remote relay."
            : "Sensitive authenticator provisioning QR detected and withheld from remote relay.",
          next_action: isUnclassified
            ? "Complete sign-in directly on the host via Take Over."
            : "Complete authenticator setup directly on the host via Take Over.",
          takeover_url: takeoverUrl,
          qr_kind: "opaque",
          qr_payload_url: null,
          qr_trust: "unvetted",
          destination_host: null,
        };
      }
      const qrMeta = classifyQrPayload(activeWall.qrRawPayload, targetOrigin);
      const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
      const qrChallenge = challenges.create({
        clientId,
        profileId,
        origin: hostOrigin,
        ...(hostOrigin !== expectedOrigin ? { requestedOrigin: expectedOrigin } : {}),
        pageId,
        pageUrl: page.url(),
        kind: isUrlQr ? "qr_link" : "qr_opaque",
        portalKind: isUrlQr ? "qr_link" : "qr_opaque",
        qrUrl: qrMeta.qr_payload_url,
        qrHost: qrMeta.destination_host ?? new URL(targetOrigin).host,
        qrVetted: qrMeta.qr_trust === "vetted",
        qrDataUrl: activeWall.qrDataUrl ?? null,
      });
      return {
        status: "qr_required",
        challenge_id: qrChallenge.challengeId,
        origin: hostOrigin,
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
      const pushChallenge = challenges.create({
        clientId,
        profileId,
        origin: hostOrigin,
        ...(hostOrigin !== expectedOrigin ? { requestedOrigin: expectedOrigin } : {}),
        pageId,
        pageUrl: page.url(),
        kind: "phone_push",
        portalKind: "phone_push",
        promptText: "Approve sign-in on your trusted device",
        challengeNumber: activeWall.pushNumber ?? null,
        accountHandle: binding.descriptor.account_handle,
        guidance: verificationGuidance(activeWall, hostOrigin, binding, returnOrigin),
      });
      return {
        status: "push_approval_required",
        challenge_id: pushChallenge.challengeId,
        origin: hostOrigin,
        summary: "Push approval required on your trusted device.",
        next_action: "Ask the operator to review the Portal challenge card and approve sign-in on their trusted device, then resume.",
        takeover_url: takeoverUrl,
      };
    }
    return null;
  };

  const preBlocker = buildBlockerOutcome(wall);
  if (preBlocker) return preBlocker;

  if (wall.blocker === "otp_required") {
    // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) after reserving the attempt guard.
    if (wall.otpMethod !== "sms" && wall.otpMethod !== "email" && binding.totpKey && vaultReader.readTotp) {
      if (!circuitBreaker.tryReserve(profileId, expectedOrigin, pageId)) return duplicateAttempt();
      try {
        if (!credentialTargetIsLive()) {
          circuitBreaker.releaseInFlight(profileId, expectedOrigin, { refundAttempt: true });
          return originChanged();
        }
        const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
        if (!credentialTargetIsLive()) {
          circuitBreaker.releaseInFlight(profileId, expectedOrigin, { refundAttempt: true });
          return originChanged();
        }
        if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
          const otpOutcome = await executeHeuristicSubmitOtp({
            page,
            expectedOrigin: hostOrigin,
            credentialOrigin: expectedOrigin,
            code: vaultCode.trim(),
            takeoverUrl,
            challenges,
            clientId,
            profileId,
          });
          if (otpOutcome.status === "signed_in") {
            resetSignInBreakers();
            return otpOutcome;
          }
          return otpOutcome;
        }
        circuitBreaker.releaseInFlight(profileId, expectedOrigin, { refundAttempt: true });
      } finally {
        circuitBreaker.releaseInFlight(profileId, expectedOrigin);
      }
    }
    const otpChallenge = challenges.create({
      clientId,
      profileId,
      origin: hostOrigin,
      ...(hostOrigin !== expectedOrigin ? { requestedOrigin: expectedOrigin } : {}),
      pageId,
      pageUrl: page.url(),
      kind: "otp",
      portalKind: "otp",
      accountHandle: binding.descriptor.account_handle,
      guidance: verificationGuidance(wall, hostOrigin, binding, returnOrigin),
    });
    return {
      status: "otp_required",
      challenge_id: otpChallenge.challengeId,
      origin: hostOrigin,
      summary: "One-time verification code required to complete sign-in.",
      next_action: "Have the operator respond in the Portal challenge card; never request codes in chat.",
      ...(wall.availableAuthOptions?.length ? { available_auth_options: wall.availableAuthOptions } : {}),
      takeover_url: takeoverUrl,
    };
  }

  // Atomically reserve an in-flight sign-in slot BEFORE reading or filling so concurrent calls cannot double-fill.
  if (!circuitBreaker.tryReserve(profileId, expectedOrigin, pageId)) {
    await combined?.dispose();
    return duplicateAttempt();
  }
  let credentialsSubmitted = false;
  try {

  const observeVerification = (step: DetectedAuthWall) => {
    if (step.authErrorCode || step.hasHeadlessRejection || step.hasPassword || step.hasUsername) return false;
    const picker = step.isChallengeSelectionPage && !step.blocker;
    if (picker || step.blocker === "push_approval_required" || step.blocker === "otp_required" ||
        (step.blocker === "qr_required" && !step.qrSuppressed)) {
      watchVerification();
    }
    return picker;
  };

  // Read secret from local vault before typing; never burn an attempt when local vault lookup fails before submit.
  if (!credentialTargetIsLive()) return originChanged();
  const secretOutcome = await vaultReader.readSecret(binding);
  if (!credentialTargetIsLive()) return originChanged();
  if (secretOutcome.locked) {
    return {
      status: "vault_locked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: `Local vault "${binding.descriptor.vault}" is locked or unauthenticated.`,
      next_action: "Unlock your local vault on the host machine and retry, or use Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  if (!secretOutcome.value) {
    const errorCode = secretOutcome.errorCode ?? "VAULT_PROVIDER_ERROR";
    const summaryByCode: Record<NonNullable<AgentAuthBlockerPayload["error_code"]>, string> = {
      VAULT_SECRET_NOT_FOUND: `Vault key "${binding.secretKey}" was not found in local vault "${binding.descriptor.vault}".`,
      VAULT_TIMEOUT: `Local vault "${binding.descriptor.vault}" timed out while reading "${binding.secretKey}".`,
      VAULT_EXECUTABLE_MISSING: `Local vault executable for "${binding.descriptor.vault}" was not found on the host.`,
      VAULT_PROVIDER_ERROR: `Could not retrieve credential "${binding.secretKey}" from local vault "${binding.descriptor.vault}".`,
    };
    const nextActionByCode: Record<NonNullable<AgentAuthBlockerPayload["error_code"]>, string> = {
      VAULT_SECRET_NOT_FOUND:
        "Verify the key name in your local vault or re-bind this login with `hansonhub vault bind`, or sign in via Take Over.",
      VAULT_TIMEOUT: "Confirm the local vault CLI is responsive on the host and retry, or sign in via Take Over.",
      VAULT_EXECUTABLE_MISSING:
        "Re-verify vault setup with `hansonhub vault status` on the host, or sign in via Take Over.",
      VAULT_PROVIDER_ERROR: "Verify vault configuration (`hansonhub vault status`) or sign in via Take Over.",
    };
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      error_code: errorCode,
      summary: summaryByCode[errorCode],
      next_action: nextActionByCode[errorCode],
      takeover_url: takeoverUrl,
    };
  }

  const parsedLoginSecret = parseLoginSecretValue(secretOutcome.value, binding.username);
  const username = parsedLoginSecret.username ?? "";
  const password = parsedLoginSecret.password;
  const userSelector = binding.usernameSelector ?? AUTH_USERNAME_INPUT_SELECTOR;
  const passSelector = binding.passwordSelector ?? AUTH_PASSWORD_INPUT_SELECTOR;

  if (combined && !await combined.fill(username, password, credentialTargetIsLive, () => {
    credentialsSubmitted = true;
  }).catch(() => false)) {
    return fieldFailure(credentialsSubmitted);
  }
  const fillAndSubmitCombined = combined ? "submitted_combined" : await activeTarget.evaluate(
    ({
      origin,
      uSel,
      pSel,
      submitSel,
    }: {
      origin: string;
      uSel: string;
      pSel: string;
      submitSel?: string;
    }) => {
      // Step 1 classification before trusted fill/click (flows into clicked_next or submitted_combined).
      if (document.location.origin !== origin) return "origin_mismatch";
      const isVisible = (el: Element): el is HTMLInputElement => {
        if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return false;
        if (!el.getClientRects().length) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) return false;
        let cur: Element | null = el;
        while (cur && cur instanceof HTMLElement) {
          if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
          const st = getComputedStyle(cur);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity || "1") <= 0.01) {
            return false;
          }
          if (cur !== el && (st.overflow === "hidden" || st.overflowY === "hidden" || st.overflow === "clip")) {
            const cRect = cur.getBoundingClientRect();
            if (cRect.height <= 1 || cRect.width <= 1) return false;
          }
          cur = cur.parentElement;
        }
        return true;
      };
      const sameOriginForm = (el: HTMLInputElement, btn?: HTMLElement | null): boolean => {
        try {
          if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== origin) {
            return false;
          }
          if (
            btn &&
            (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
            btn.hasAttribute("formaction") &&
            new URL(btn.formAction, document.baseURI).origin !== origin
          ) {
            return false;
          }
        } catch {
          return false;
        }
        return true;
      };
      const isTextEntryInput = (el: Element): el is HTMLInputElement =>
        el instanceof HTMLInputElement &&
        !el.readOnly &&
        /^(?:text|email|tel|search|url|)$/i.test(el.type);
      const users = Array.from(document.querySelectorAll(uSel))
        .filter(isVisible)
        .filter(isTextEntryInput)
        .filter(el => !el.matches(pSel));
      const passwords = Array.from(document.querySelectorAll(pSel)).filter(isVisible);
      const uEl = users[0], pEl = passwords[0];
      if (users.length > 1 || passwords.length > 1 || (uEl && pEl && uEl.form !== pEl.form)) return "ambiguous";

      const findSubmitButton = (inputEl: HTMLInputElement): HTMLElement | null => {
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
        if (submitSel) {
          const explicit = Array.from(document.querySelectorAll(submitSel)).find(isClickable);
          return explicit ?? null;
        }
        const appleSignIn = document.querySelector("#sign-in");
        if (isClickable(appleSignIn)) return appleSignIn;
        const formSubmit = Array.from(
          inputEl.form?.querySelectorAll('button[type="submit"],input[type="submit"]') ?? [],
        ).find(isClickable);
        if (formSubmit) return formSubmit;
        return (
          Array.from(document.querySelectorAll("button")).find(
            (b) => isClickable(b) && /^(next|continue|sign in|log in|submit)$/i.test((b.textContent ?? "").trim()),
          ) ?? null
        );
      };

      const isContinueLabel = (el: HTMLElement | null): boolean => {
        if (!el) return false;
        const lbl = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
        return /^(?:next|continue)$/i.test(lbl);
      };

      for (const stale of Array.from(
        document.querySelectorAll('[data-hansonhub-auth-user],[data-hansonhub-auth-pass],[data-hansonhub-auth-btn]'),
      )) {
        stale.removeAttribute("data-hansonhub-auth-user");
        stale.removeAttribute("data-hansonhub-auth-pass");
        stale.removeAttribute("data-hansonhub-auth-btn");
      }

      if (uEl && pEl) {
        const btn = findSubmitButton(pEl);
        if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
        uEl.setAttribute("data-hansonhub-auth-user", "1");
        if (btn) btn.setAttribute("data-hansonhub-auth-btn", "1");
        // Two-step SPAs (e.g. Apple idmsa.apple.com) mount the password field during step 1 while
        // the primary submit button still says "Continue"/"Next". Never inject the password in step 1 —
        // doing so causes Apple Shield (`shld/v2/verify.js`) to fire /auth/signin immediately upon
        // /federate with untrusted events and reject with HTTP 503.
        if (isContinueLabel(btn)) {
          if (!sameOriginForm(uEl, btn)) return "origin_mismatch";
          return "two_step_continue_ready";
        }
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        pEl.setAttribute("data-hansonhub-auth-pass", "1");
        return btn ? "combined_ready" : "combined_ready_no_btn";
      }
      if (uEl && !pEl) {
        const nextBtn = findSubmitButton(uEl);
        if (!sameOriginForm(uEl, nextBtn)) return "origin_mismatch";
        uEl.setAttribute("data-hansonhub-auth-user", "1");
        if (nextBtn) nextBtn.setAttribute("data-hansonhub-auth-btn", "1");
        return nextBtn ? "step1_user_ready" : "missing_next";
      }
      if (!uEl && pEl) {
        const btn = findSubmitButton(pEl);
        if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        pEl.setAttribute("data-hansonhub-auth-pass", "1");
        if (btn) btn.setAttribute("data-hansonhub-auth-btn", "1");
        return btn ? "password_only_ready" : "password_only_ready_no_btn";
      }
      return "no_fields";
    },
    {
      origin: targetOrigin,
      uSel: userSelector,
      pSel: passSelector,
      submitSel: binding.nextSelector ?? binding.submitSelector,
    },
  );

  // Helper: fill + submit using Playwright's trusted input pipeline (isTrusted: true) when available,
  // falling back cleanly to synthetic DOM setters only for minimal unit-test mocks without `.locator`.
  const hasTrustedLocator = typeof activeTarget.locator === "function";
  if (requiredChildOrigin && !hasTrustedLocator) return originChanged();
  // Re-verify document origin + same-origin form.action / formaction immediately before any async
  // trusted password fill or submit click so intermediate JS cannot redirect credentials cross-origin.
  const verifyTrustedSecretAndFormOrigin = async (mode: "password" | "submit"): Promise<boolean> =>
    credentialTargetIsLive() && activeTarget
      .evaluate(
        ({
          origin,
          pSel,
          checkMode,
        }: {
          origin: string;
          pSel: string;
          checkMode: "password" | "submit";
        }) => {
          if (document.location.origin !== origin) return false;
          const isSameOriginUrl = (raw: string | null | undefined): boolean => {
            if (!raw) return true;
            try {
              return new URL(raw, document.baseURI).origin === origin;
            } catch {
              return false;
            }
          };
          const isVisInput = (el: Element): el is HTMLInputElement =>
            el instanceof HTMLInputElement &&
            !el.disabled &&
            !el.readOnly &&
            el.getClientRects().length > 0 &&
            el.getBoundingClientRect().width > 1 &&
            el.getBoundingClientRect().height > 1;
          const taggedPass = document.querySelector('[data-hansonhub-auth-pass="1"]');
          const pEl =
            (taggedPass && isVisInput(taggedPass) ? taggedPass : null) ??
            Array.from(document.querySelectorAll(pSel)).find(isVisInput) ??
            null;
          if (checkMode === "password") {
            if (!pEl) return false;
            if (!isSameOriginUrl(pEl.form?.action)) return false;
            pEl.setAttribute("data-hansonhub-secret-field", "1");
            pEl.setAttribute("data-hansonhub-auth-pass", "1");
            return true;
          }
          if (pEl && !isSameOriginUrl(pEl.form?.action)) return false;
          const submitButtons = Array.from(
            document.querySelectorAll('[data-hansonhub-auth-btn="1"], #sign-in, button[type="submit"], input[type="submit"]'),
          );
          for (const btn of submitButtons) {
            if (
              (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
              btn.hasAttribute("formaction") &&
              !isSameOriginUrl(btn.formAction)
            ) {
              return false;
            }
          }
          return true;
        },
        { origin: targetOrigin, pSel: passSelector, checkMode: mode },
      )
      .catch(() => false);

  // An element handle stays in the verified document if the iframe navigates during Playwright input.
  const fillEmbeddedInput = async (selector: string, value: string): Promise<boolean> => {
    if (!credentialTargetIsLive()) return false;
    const handle = await activeTarget.evaluateHandle(({ origin, parentOrigin, selector }) => {
      if (window.origin !== origin || location.origin !== origin || !location.ancestorOrigins.length ||
        Array.from(location.ancestorOrigins).some((ancestor) => ancestor !== parentOrigin)) return null;
      const input = document.querySelector(selector);
      if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly ||
        (input.form && new URL(input.form.action, document.baseURI).origin !== origin)) return null;
      return input;
    }, { origin: targetOrigin, parentOrigin: hostOrigin, selector }).catch(() => null);
    if (!handle) return false;
    try {
      const input = handle.asElement();
      return !!input && credentialTargetIsLive() && await input.fill(value, { timeout: 2500 })
        .then(() => true).catch(() => false);
    } finally {
      await handle.dispose().catch(() => undefined);
    }
  };
  const taggedUsername = '[data-hansonhub-auth-user="1"]';
  const taggedPassword = '[data-hansonhub-auth-pass="1"]';
  const fillUsernameTrusted = async (): Promise<boolean> => {
    if (!username) return true;
    if (requiredChildOrigin) return fillEmbeddedInput(taggedUsername, username);
    if (!credentialTargetIsLive()) return false;
    await fillInputHumanPaced(activeTarget.locator(taggedUsername).first(), username, humanPace).catch(() => false);
    return true;
  };

  // Fill password via trusted Playwright input after re-verifying origin + same-origin form,
  // confirming the field actually received the value before allowing submit.
  const fillPasswordTrusted = async (): Promise<boolean> => {
    if (!password) return true;
    const safe = await verifyTrustedSecretAndFormOrigin("password");
    if (!safe) return false;
    if (requiredChildOrigin) return fillEmbeddedInput(taggedPassword, password);
    const taggedLoc = activeTarget.locator(taggedPassword).first();
    const filledTagged = await fillInputHumanPaced(taggedLoc, password, humanPace);
    if (filledTagged) return true;
    if (!await verifyTrustedSecretAndFormOrigin("password")) return false;
    const fallbackLoc = activeTarget.locator(`${passSelector}:visible`).first();
    return fillInputHumanPaced(fallbackLoc, password, humanPace);
  };

  // Helper: click the exact verified visible button tagged in `evaluate` first (avoiding DOM-order
  // mismatch with earlier hidden buttons), then fall back to a single combined locator without burning
  // sequential per-selector timeouts. Always re-verifies origin + formaction before clicking.
  const clickTaggedOrFallbackButton = async (fallbackSelectors: readonly string[]): Promise<boolean> => {
    if (!(await verifyTrustedSecretAndFormOrigin("submit"))) return false;
    const taggedBtn = activeTarget.locator('[data-hansonhub-auth-btn="1"]:visible:not(:disabled)').first();
    const hasTagged = (await taggedBtn.count().catch(() => 0)) > 0;
    if (hasTagged) {
      const clickedTagged = await moveAndClickHumanPaced(page, taggedBtn, { ...humanPace, timeout: 2000 });
      if (clickedTagged) return true;
    }
    const combined = fallbackSelectors.join(", ");
    if (!combined) return false;
    return moveAndClickHumanPaced(page, activeTarget.locator(combined).first(), { ...humanPace, timeout: 2500 });
  };

  // Never use substring `:has-text("Continue")` — on sites like Cloudflare `/login`, that matches
  // `"Continue with SSO"` / `"Continue with Google"` instead of the form's `"Sign in"` button.
  const NON_FEDERATED_GUARD =
    ':not(#swp):not(:disabled):not(:has-text("Passkey")):not(:has-text("SSO")):not(:has-text("Google")):not(:has-text("Apple")):not(:has-text("GitHub")):not(:has-text("Microsoft"))';
  const TRUSTED_NEXT_BTN_SELECTORS: readonly string[] = binding.nextSelector ?? binding.submitSelector
    ? [binding.nextSelector ?? binding.submitSelector!]
    : [
        `#sign-in:visible${NON_FEDERATED_GUARD}`,
        `button[type="submit"]:visible${NON_FEDERATED_GUARD}`,
        `input[type="submit"]:visible:not(:disabled)`,
        `button:visible:text-is("Continue")${NON_FEDERATED_GUARD}`,
        `button:visible:text-is("Next")${NON_FEDERATED_GUARD}`,
      ];
  const TRUSTED_SUBMIT_BTN_SELECTORS: readonly string[] = binding.submitSelector
    ? [binding.submitSelector]
    : [
        `#sign-in:visible${NON_FEDERATED_GUARD}`,
        `button[type="submit"]:visible${NON_FEDERATED_GUARD}`,
        `input[type="submit"]:visible:not(:disabled)`,
        `button:visible:text-is("Sign in")${NON_FEDERATED_GUARD}`,
        `button:visible:text-is("Sign In")${NON_FEDERATED_GUARD}`,
        `button:visible:text-is("Log in")${NON_FEDERATED_GUARD}`,
        `button:visible:text-is("Log In")${NON_FEDERATED_GUARD}`,
        `button:visible:text-is("Continue")${NON_FEDERATED_GUARD}`,
      ];

  const syntheticFillAndClick = async (mode: "combined" | "user_only" | "password_only"): Promise<string> =>
    requiredChildOrigin || !credentialTargetIsLive() ? Promise.resolve("origin_mismatch" as const) : activeTarget.evaluate(
      ({
        origin,
        uSel,
        pSel,
        uVal,
        pVal,
        submitSel,
        fillMode,
      }: {
        origin: string;
        uSel: string;
        pSel: string;
        uVal: string;
        pVal: string;
        submitSel?: string;
        fillMode: "combined" | "user_only" | "password_only";
      }) => {
        if (document.location.origin !== origin) return "origin_mismatch";
        const isVisible = (el: Element): el is HTMLInputElement => {
          if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return false;
          if (!el.getClientRects().length) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1;
        };
        const setNative = (el: HTMLInputElement, val: string) => {
          el.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          if (setter) setter.call(el, val);
          else el.value = val;
          const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
          if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const isAlt = (el: HTMLElement): boolean =>
          /\b(passkey|security key|webauthn)\b/i.test((el.textContent ?? "").replace(/\s+/g, " ").trim()) || el.id === "swp";
        const isClickable = (el: Element | null): el is HTMLElement => {
          if (!(el instanceof HTMLElement) || isAlt(el)) return false;
          if ((el as HTMLButtonElement).disabled || el.matches(':disabled,[aria-disabled="true"]')) return false;
          if (!el.getClientRects().length) return false;
          const st = getComputedStyle(el);
          return st.visibility !== "hidden" && st.display !== "none";
        };
        const findBtn = (inputEl: HTMLInputElement): HTMLElement | null => {
          if (submitSel) return Array.from(document.querySelectorAll(submitSel)).find(isClickable) ?? null;
          const appleSignIn = document.querySelector("#sign-in");
          if (isClickable(appleSignIn)) return appleSignIn;
          const formSubmit = Array.from(
            inputEl.form?.querySelectorAll('button[type="submit"],input[type="submit"]') ?? [],
          ).find(isClickable);
          if (formSubmit) return formSubmit;
          return (
            Array.from(document.querySelectorAll("button")).find(
              (b) => isClickable(b) && /^(next|continue|sign in|log in|submit)$/i.test((b.textContent ?? "").trim()),
            ) ?? null
          );
        };
        const sameOriginForm = (el: HTMLInputElement, btn?: HTMLElement | null): boolean => {
          try {
            if (el.form?.action && new URL(el.form.action, document.baseURI).origin !== origin) return false;
            if (
              btn &&
              (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
              btn.hasAttribute("formaction") &&
              new URL(btn.formAction, document.baseURI).origin !== origin
            ) {
              return false;
            }
          } catch {
            return false;
          }
          return true;
        };
        const uEl = Array.from(document.querySelectorAll(uSel)).find(isVisible) ?? null;
        const pEl = Array.from(document.querySelectorAll(pSel)).find(isVisible) ?? null;
        if (fillMode === "user_only" && uEl) {
          const btn = findBtn(uEl);
          if (!sameOriginForm(uEl, btn)) return "origin_mismatch";
          if (uVal) setNative(uEl, uVal);
          if (btn) {
            btn.click();
            return "clicked_next";
          }
          return "missing_next";
        }
        if (fillMode === "password_only" && pEl) {
          const btn = findBtn(pEl);
          if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
          pEl.setAttribute("data-hansonhub-secret-field", "1");
          setNative(pEl, pVal);
          if (btn) btn.click();
          return btn ? "submitted_password_only" : "submitted_password_only_no_btn";
        }
        if (fillMode === "combined" && uEl && pEl) {
          const btn = findBtn(pEl);
          if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
          if (uVal) setNative(uEl, uVal);
          pEl.setAttribute("data-hansonhub-secret-field", "1");
          setNative(pEl, pVal);
          if (btn) btn.click();
          return btn ? "submitted_combined" : "submitted_combined_no_btn";
        }
        return "no_fields";
      },
      {
        origin: targetOrigin,
        uSel: userSelector,
        pSel: passSelector,
        uVal: username,
        pVal: password,
        submitSel: binding.nextSelector ?? binding.submitSelector,
        fillMode: mode,
      },
    );

  // Execute Step 1 using trusted Playwright events on real browsers so behavioral fraud shields
  // (Apple idmsa `shld/v2/verify.js`) and controlled React/Ember forms (Cloudflare, Stripe, Okta)
  // observe genuine `isTrusted: true` events.
  if (fillAndSubmitCombined === "ambiguous") return { ...fieldFailure(), field_detection: "ambiguous" };
  let step1Status = fillAndSubmitCombined;
  if (step1Status === "two_step_continue_ready" || step1Status === "step1_user_ready" || step1Status === "missing_next") {
    const wasMountedPassContinue = step1Status === "two_step_continue_ready";
    if (hasTrustedLocator) {
      if (!await fillUsernameTrusted()) return originChanged();
      const userLoc = activeTarget.locator(taggedUsername).first();
      const clickedNext = await clickTaggedOrFallbackButton(TRUSTED_NEXT_BTN_SELECTORS);
      if (clickedNext) {
        step1Status = "clicked_next";
      } else {
        const pressed = await userLoc
          .press("Enter", { timeout: 2000 })
          .then(() => true)
          .catch(() => false);
        step1Status = pressed ? "clicked_next" : await syntheticFillAndClick("user_only");
      }
    } else {
      step1Status = await syntheticFillAndClick("user_only");
    }
    if (wasMountedPassContinue && step1Status === "clicked_next") {
      // Allow Step 1 `/federate` to transition the Continue button -> Sign In (or passkey fallback)
      // before Step 2 fills the password field.
      const step2Deadline = Date.now() + 4500;
      while (Date.now() < step2Deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        const transitioned = await activeTarget
          .evaluate(() => {
            const signInBtn = Array.from(document.querySelectorAll('#sign-in, button, input[type="submit"]')).some(
              (b) => {
                if (!(b instanceof HTMLElement) || !b.getClientRects().length) return false;
                const txt = (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();
                return /^(?:sign in|log in)$/i.test(txt);
              },
            );
            const passEl = document.querySelector('input[type="password"]');
            const passFocused = Boolean(passEl && document.activeElement === passEl);
            return signInBtn || passFocused;
          })
          .catch(() => true);
        if (transitioned) break;
      }
    }
  } else if (step1Status === "combined_ready" || step1Status === "combined_ready_no_btn") {
    if (hasTrustedLocator) {
      if (!await fillUsernameTrusted()) return originChanged();
      const passFilled = await fillPasswordTrusted();
      if (!passFilled) {
        step1Status = "origin_mismatch";
      } else {
        const clickedSubmit = await clickTaggedOrFallbackButton(TRUSTED_SUBMIT_BTN_SELECTORS);
        if (!clickedSubmit && (await verifyTrustedSecretAndFormOrigin("submit"))) {
          await activeTarget.locator('[data-hansonhub-auth-pass="1"]').first().press("Enter", { timeout: 2000 }).catch(() => undefined);
        }
        step1Status = "submitted_combined";
      }
    } else {
      const syn = await syntheticFillAndClick("combined");
      step1Status = syn === "submitted_combined_no_btn" ? "submitted_combined" : syn;
    }
  } else if (step1Status === "password_only_ready" || step1Status === "password_only_ready_no_btn") {
    if (hasTrustedLocator) {
      const passFilled = await fillPasswordTrusted();
      if (!passFilled) {
        step1Status = "origin_mismatch";
      } else {
        const clickedSubmit = await clickTaggedOrFallbackButton(TRUSTED_SUBMIT_BTN_SELECTORS);
        if (!clickedSubmit && (await verifyTrustedSecretAndFormOrigin("submit"))) {
          await activeTarget.locator('[data-hansonhub-auth-pass="1"]').first().press("Enter", { timeout: 2000 }).catch(() => undefined);
        }
        step1Status = "submitted_password_only";
      }
    } else {
      const syn = await syntheticFillAndClick("password_only");
      step1Status = syn === "submitted_password_only_no_btn" ? "submitted_password_only" : syn;
    }
  }

  if (step1Status === "clicked_next") {
    // Re-check live trusted auth frame handle in case step 1 reloaded the iframe.
    const refreshTarget = (): AuthEvalTarget | null => requiredChildOrigin
      ? resolveTrustedAuthFrameWithOrigin(page, hostOrigin, requiredChildOrigin)?.frame ?? null
      : page;

    // Ensure Step 1 actually triggered a transition if the SPA ignored synthetic `setNative` input events
    // (when trusted locator fill wasn't used on step 1).
    if (!hasTrustedLocator && username) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const stillOnUnchangedStep1 = await activeTarget
        .evaluate(
          ({ uSel, pSel }: { uSel: string; pSel: string }) => {
            const isVis = (el: Element | null): el is HTMLInputElement => {
              if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return false;
              const r = el.getBoundingClientRect();
              if (r.width <= 1 || r.height <= 1) return false;
              let cur: Element | null = el;
              while (cur && cur instanceof HTMLElement) {
                if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
                const st = getComputedStyle(cur);
                if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity || "1") <= 0.01) return false;
                cur = cur.parentElement;
              }
              return true;
            };
            const uEl = Array.from(document.querySelectorAll(uSel)).find(isVis);
            const pEl = Array.from(document.querySelectorAll(pSel)).find(isVis);
            return Boolean(uEl && !pEl && uEl.value.length === 0);
          },
          { uSel: userSelector, pSel: passSelector },
        )
        .catch(() => false);
      if (stillOnUnchangedStep1) {
        const userLoc = activeTarget.locator(userSelector).first();
        await userLoc.fill(username, { timeout: 2500 }).catch(() => undefined);
        const nextBtnSelector =
          binding.nextSelector ??
          binding.submitSelector ??
          '#sign-in:not(:disabled), button[type="submit"]:not(#swp):not(:disabled):not(:has-text("Passkey")), button:has-text("Continue"):not(#swp):not(:disabled):not(:has-text("Passkey")), button:has-text("Next"):not(:disabled)';
        const clicked = await activeTarget
          .locator(nextBtnSelector)
          .first()
          .click({ timeout: 2000 })
          .then(() => true)
          .catch(() => false);
        if (!clicked) {
          await userLoc.press("Enter", { timeout: 2000 }).catch(() => undefined);
        }
      }
    }

    const waitForPasswordOrPasskeyFallback = async (): Promise<boolean> => {
      const deadline = Date.now() + 5500;
      const remainingBudget = () => Math.max(0, deadline - Date.now());
      const withRemainingDeadline = async <T>(promise: Promise<T>, fallback: T): Promise<T> => {
        const ms = remainingBudget();
        if (ms <= 0) return fallback;
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          return await Promise.race([
            promise,
            new Promise<T>((resolve) => {
              timer = setTimeout(() => resolve(fallback), Math.max(1, ms));
            }),
          ]);
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
      };
      const consumedControlsByDoc = new Map<string, Set<string>>();
      const getDocKey = (target: AuthEvalTarget, origin: string): string => {
        const maybeUrl =
          typeof (target as { url?: () => string }).url === "function"
            ? (target as { url: () => string }).url()
            : "";
        return `${origin}|${maybeUrl || page.url()}`;
      };
      const getConsumedForDoc = (docKey: string): Set<string> => {
        let set = consumedControlsByDoc.get(docKey);
        if (!set) {
          set = new Set<string>();
          consumedControlsByDoc.set(docKey, set);
        }
        return set;
      };
      const sleepBounded = async (ms: number): Promise<void> => {
        const waitMs = Math.min(ms, remainingBudget());
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
      };
      const checkPasswordOrOtpVisible = async (
        target: AuthEvalTarget,
        origin: string,
      ): Promise<"password_visible" | "otp_visible" | "origin_mismatch" | "waiting"> => {
        return withRemainingDeadline(
          target
            .evaluate(
              ({
                expected,
                pSel,
                otpSel,
                splitOtpSel,
              }: {
                expected: string;
                pSel: string;
                otpSel: string;
                splitOtpSel: string;
              }) => {
                if (document.location.origin !== expected) return "origin_mismatch" as const;
                const isVis = (el: Element | null): el is HTMLElement => {
                  if (!(el instanceof HTMLElement) || !el.getClientRects().length) return false;
                  const rect = el.getBoundingClientRect();
                  if (rect.width <= 1 || rect.height <= 1) return false;
                  let cur: Element | null = el;
                  while (cur && cur instanceof HTMLElement) {
                    if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
                    const st = getComputedStyle(cur);
                    if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity || "1") <= 0.01) {
                      return false;
                    }
                    if (cur !== el && (st.overflow === "hidden" || st.overflowY === "hidden" || st.overflow === "clip")) {
                      const cRect = cur.getBoundingClientRect();
                      if (cRect.height <= 1 || cRect.width <= 1) return false;
                    }
                    cur = cur.parentElement;
                  }
                  return true;
                };
                const isEditableVisibleInput = (el: Element): boolean =>
                  el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVis(el);
                if (Array.from(document.querySelectorAll(pSel)).some(isEditableVisibleInput)) {
                  return "password_visible" as const;
                }
                if (Array.from(document.querySelectorAll(`${otpSel},${splitOtpSel}`)).some(isEditableVisibleInput)) {
                  return "otp_visible" as const;
                }
                return "waiting" as const;
              },
              {
                expected: origin,
                pSel: passSelector,
                otpSel: OTP_INPUT_SELECTOR,
                splitOtpSel: SPLIT_OTP_INPUT_SELECTOR,
              },
            )
            .catch(() => "waiting" as const),
          "waiting" as const,
        );
      };

      const clickedTryAnotherWayDocs = new Set<string>();
      while (remainingBudget() > 0) {
        if (parseCanonicalOrigin(page.url()) !== hostOrigin) return false;
        const current = refreshTarget();
        if (!current) return false;
        activeTarget = current;
        const docKey = getDocKey(activeTarget, targetOrigin);
        const consumedControls = getConsumedForDoc(docKey);

        const evalResult = await withRemainingDeadline(
          activeTarget
            .evaluate(
              ({
                expected,
                pSel,
                fallbackSource,
                tryAnotherWaySource,
                allowTryAnotherWay,
                allowExactPasswordChoice,
                consumedControlKeys,
                otpSel,
                splitOtpSel,
              }: {
                expected: string;
                pSel: string;
                fallbackSource: string;
                tryAnotherWaySource: string;
                allowTryAnotherWay: boolean;
                allowExactPasswordChoice: boolean;
                consumedControlKeys: string[];
                otpSel: string;
                splitOtpSel: string;
              }) => {
                if (document.location.origin !== expected) return { state: "origin_mismatch" as const, controlKey: null };
                const consumedSet = new Set(consumedControlKeys);
                const isVis = (el: Element | null): el is HTMLElement => {
                  if (!(el instanceof HTMLElement) || !el.getClientRects().length) return false;
                  const rect = el.getBoundingClientRect();
                  if (rect.width <= 1 || rect.height <= 1) return false;
                  let cur: Element | null = el;
                  while (cur && cur instanceof HTMLElement) {
                    if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
                    const st = getComputedStyle(cur);
                    if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity || "1") <= 0.01) {
                      return false;
                    }
                    if (cur !== el && (st.overflow === "hidden" || st.overflowY === "hidden" || st.overflow === "clip")) {
                      const cRect = cur.getBoundingClientRect();
                      if (cRect.height <= 1 || cRect.width <= 1) return false;
                    }
                    cur = cur.parentElement;
                  }
                  return true;
                };
                const isEditableVisibleInput = (el: Element): boolean =>
                  el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVis(el);
                if (Array.from(document.querySelectorAll(pSel)).some(isEditableVisibleInput)) {
                  return { state: "password_visible" as const, controlKey: null };
                }
                if (Array.from(document.querySelectorAll(`${otpSel},${splitOtpSel}`)).some(isEditableVisibleInput)) {
                  return { state: "otp_visible" as const, controlKey: null };
                }

                const controlSignature = (el: HTMLElement): string => {
                  const txt = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
                  const role = el.getAttribute("role") ?? "";
                  return `${el.tagName.toLowerCase()}|${el.id}|${role}|${txt}`;
                };
                const isUnconsumed = (el: HTMLElement): boolean =>
                  !el.hasAttribute("data-hansonhub-fallback-clicked") && !consumedSet.has(controlSignature(el));

                const re = new RegExp(fallbackSource, "i");
                const directBtn = document.querySelector("#continue-password");
                const clickable = Array.from(
                  document.querySelectorAll('button,a,[role="button"],[role="link"],li[data-challengetype]'),
                );
                const candidates = [...(directBtn ? [directBtn] : []), ...clickable];
                const fallbackBtn = candidates.find((el): el is HTMLElement => {
                  if (!isVis(el) || el.matches(':disabled,[aria-disabled="true"]')) return false;
                  if (!isUnconsumed(el)) return false;
                  if (el.id === "continue-password") return true;
                  const txt = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
                  if (!txt || /\bforgot\b/i.test(txt)) return false;
                  if (re.test(txt)) return true;
                  if (allowExactPasswordChoice && /^password$/i.test(txt)) return true;
                  return false;
                });
                if (fallbackBtn) {
                  const key = controlSignature(fallbackBtn);
                  fallbackBtn.setAttribute("data-hansonhub-fallback-clicked", "1");
                  fallbackBtn.click();
                  return { state: "clicked_password_fallback" as const, controlKey: key };
                }

                if (allowTryAnotherWay) {
                  const tryRe = new RegExp(`^(?:${tryAnotherWaySource})$`, "i");
                  const tryBtn = clickable.find((el): el is HTMLElement => {
                    if (!isVis(el) || el.matches(':disabled,[aria-disabled="true"]')) return false;
                    if (!isUnconsumed(el)) return false;
                    const txt = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
                    return tryRe.test(txt);
                  });
                  if (tryBtn) {
                    const key = controlSignature(tryBtn);
                    tryBtn.setAttribute("data-hansonhub-fallback-clicked", "1");
                    tryBtn.click();
                    return { state: "clicked_try_another_way" as const, controlKey: key };
                  }
                }
                return { state: "waiting" as const, controlKey: null };
              },
              {
                expected: targetOrigin,
                pSel: passSelector,
                fallbackSource: PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
                tryAnotherWaySource: TRY_ANOTHER_WAY_BUTTON_TEXT_SOURCE,
                allowTryAnotherWay: !clickedTryAnotherWayDocs.has(docKey),
                allowExactPasswordChoice: clickedTryAnotherWayDocs.has(docKey),
                consumedControlKeys: [...consumedControls],
                otpSel: OTP_INPUT_SELECTOR,
                splitOtpSel: SPLIT_OTP_INPUT_SELECTOR,
              },
            )
            .catch(() => ({ state: "waiting" as const, controlKey: null })),
          { state: "waiting" as const, controlKey: null },
        );

        const state = evalResult.state;
        if (state === "password_visible") return true;
        if (state === "otp_visible" || state === "origin_mismatch") return false;
        if (Date.now() >= deadline) break;
        if (state === "clicked_try_another_way") {
          clickedTryAnotherWayDocs.add(docKey);
          if (evalResult.controlKey) consumedControls.add(evalResult.controlKey);
          await sleepBounded(350);
          continue;
        }
        if (state === "clicked_password_fallback") {
          if (evalResult.controlKey) consumedControls.add(evalResult.controlKey);
          // Poll using the exact same visible+editable helper across ALL matching password inputs,
          // strictly bounded by the remaining outer deadline budget.
          while (remainingBudget() > 0) {
            if (parseCanonicalOrigin(page.url()) !== hostOrigin) return false;
            const followUpTarget = refreshTarget();
            if (!followUpTarget) return false;
            activeTarget = followUpTarget;
            const followUpState = await checkPasswordOrOtpVisible(activeTarget, targetOrigin);
            if (followUpState === "password_visible") return true;
            if (followUpState === "otp_visible" || followUpState === "origin_mismatch") return false;
            if (Date.now() >= deadline) break;
            await sleepBounded(150);
          }
          return false;
        }
        await sleepBounded(150);
      }
      return false;
    };

    // Two-step Next -> Password wall (including Apple passkey interstitial): wait for password input
    // and re-verify both parent and target origin before typing password.
    const passVisible = await waitForPasswordOrPasskeyFallback();
    if (!passVisible) {
      const step1Post = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions).catch(() => null);
      if (step1Post?.originMatches) {
        const hasAlternatives = Boolean(step1Post.availableAuthOptions?.length);
        const step1Blocker = buildBlockerOutcome(step1Post);
        if (step1Blocker) {
          if (step1Blocker.status === "passkey_required" && hasAlternatives) {
            // No password was submitted yet; allow one follow-up sign_in after switching to a password fallback.
            resetSignInBreakers();
          }
          return step1Blocker;
        }
        if (step1Post.hasHeadlessRejection) {
          // No password was submitted; clear the 1-try reservation so an automatic headed step-up can run once.
          resetSignInBreakers();
          return {
            status: "blocked",
            challenge_id: null,
            origin: expectedOrigin,
            summary: "Identity provider rejected automated sign-in (headless/browser security check).",
            next_action: "Relaunch this profile in headed mode or complete sign-in via Take Over.",
            takeover_url: takeoverUrl,
            headless_rejected: true,
          };
        }
        if (hasAlternatives) {
          // No password was submitted yet; allow one follow-up sign_in after switching to a password fallback.
          resetSignInBreakers();
        }
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Two-step sign-in did not reveal a password input on the bound origin.",
        next_action: await diagnoseMissingPassword(page, hostOrigin),
        takeover_url: takeoverUrl,
        ...(step1Post?.originMatches && step1Post.availableAuthOptions?.length
          ? { available_auth_options: step1Post.availableAuthOptions } : {}),
      };
    }

    // Re-verify parent page origin before typing secret into step 2 target.
    if (parseCanonicalOrigin(page.url()) !== hostOrigin) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Failed to fill password on step 2 (origin changed or field unavailable).",
        next_action: "Complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    const refreshed = refreshTarget();
    if (!refreshed) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Failed to fill password on step 2 (trusted sign-in iframe detached).",
        next_action: "Complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    activeTarget = refreshed;
    if (!credentialTargetIsLive()) return originChanged();

    const step2Result = await activeTarget.evaluate(
      ({
        origin,
        pSel,
        pVal,
        submitSel,
        useTrustedFill,
      }: {
        origin: string;
        pSel: string;
        pVal: string;
        submitSel?: string;
        useTrustedFill: boolean;
      }) => {
        if (document.location.origin !== origin) return "failed";
        const pEl = Array.from(document.querySelectorAll(pSel)).find(
          (el): el is HTMLInputElement =>
            el instanceof HTMLInputElement &&
            !el.disabled &&
            !el.readOnly &&
            el.getClientRects().length > 0,
        );
        if (!pEl) return "failed";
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
        const btn = (submitSel
          ? Array.from(document.querySelectorAll(submitSel)).find(isClickable)
          : (() => {
              const appleSignIn = document.querySelector("#sign-in");
              if (isClickable(appleSignIn)) return appleSignIn;
              const formSubmit = Array.from(
                pEl.form?.querySelectorAll('button[type="submit"],input[type="submit"]') ?? [],
              ).find(isClickable);
              if (formSubmit) return formSubmit;
              return Array.from(document.querySelectorAll("button")).find(
                (b) =>
                  isClickable(b) &&
                  /^(next|continue|sign in|log in|submit)$/i.test((b.textContent ?? "").trim()),
              );
            })()) ?? null;
        try {
          if (pEl.form?.action && new URL(pEl.form.action, document.baseURI).origin !== origin) {
            return "failed";
          }
          if (
            btn &&
            (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) &&
            btn.hasAttribute("formaction") &&
            new URL(btn.formAction, document.baseURI).origin !== origin
          ) {
            return "failed";
          }
        } catch {
          return "failed";
        }
        for (const stale of Array.from(
          document.querySelectorAll('[data-hansonhub-auth-pass],[data-hansonhub-auth-btn]'),
        )) {
          stale.removeAttribute("data-hansonhub-auth-pass");
          stale.removeAttribute("data-hansonhub-auth-btn");
        }
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        pEl.setAttribute("data-hansonhub-auth-pass", "1");
        if (btn) btn.setAttribute("data-hansonhub-auth-btn", "1");
        if (useTrustedFill) {
          return btn ? "ready_trusted" : "ready_trusted_no_btn";
        }
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(pEl, pVal);
        else pEl.value = pVal;
        pEl.dispatchEvent(new Event("input", { bubbles: true }));
        pEl.dispatchEvent(new Event("change", { bubbles: true }));
        if (btn) btn.click();
        return btn ? "submitted" : "submitted_no_btn";
      },
      {
        origin: targetOrigin,
        pSel: passSelector,
        pVal: typeof activeTarget.locator === "function" ? "" : password,
        submitSel: binding.submitSelector,
        useTrustedFill: typeof activeTarget.locator === "function",
      },
    );
    if (step2Result === "ready_trusted" || step2Result === "ready_trusted_no_btn") {
      // Deliver genuine `isTrusted: true` input & click events on Step 2 after re-verifying origin/form.
      const passFilled = await fillPasswordTrusted();
      if (!passFilled) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: expectedOrigin,
          summary: "Failed to fill password on step 2 (origin changed or field unavailable).",
          next_action: "Complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
      const clickedSubmit = await clickTaggedOrFallbackButton(TRUSTED_SUBMIT_BTN_SELECTORS);
      if (!clickedSubmit && (await verifyTrustedSecretAndFormOrigin("submit"))) {
        await activeTarget.locator('[data-hansonhub-auth-pass="1"]').first().press("Enter", { timeout: 2000 }).catch(() => undefined);
      }
    } else if (step2Result === "submitted_no_btn") {
      // Ensure modern SPA frameworks (Ember/Apple, React, Vue) register the password value and enable submit.
      const passLoc = activeTarget.locator(passSelector).first();
      const currentPassLen = await passLoc.inputValue({ timeout: 1000 }).then((v) => v.length).catch(() => 0);
      if (currentPassLen === 0 && password) {
        await passLoc.fill(password, { timeout: 2000 }).catch(() => undefined);
      }
      const submitBtnSelector =
        binding.submitSelector ??
        '#sign-in:not(:disabled), button[type="submit"]:not(#swp):not(:disabled):not(:has-text("Passkey")), input[type="submit"]:not(:disabled), button:has-text("Sign In"):not(#swp):not(:disabled):not(:has-text("Passkey")), button:has-text("Log In"):not(:disabled)';
      const clickedAfterFill = await activeTarget
        .locator(submitBtnSelector)
        .first()
        .click({ timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (!clickedAfterFill) {
        await passLoc.press("Enter", { timeout: 2000 }).catch(() => undefined);
      }
    } else if (step2Result !== "submitted") {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Failed to fill password on step 2 (origin changed or field unavailable).",
        next_action: "Complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
      };
    } else {
      // Some SPAs clear or ignore synthetic `input` events on step 2; verify briefly that either
      // submit initiated or retry once with Playwright `.fill()` + submit if password field stayed blank.
      await new Promise((resolve) => setTimeout(resolve, 250));
      const passLoc = activeTarget.locator(passSelector).first();
      const stillEmpty = await passLoc.inputValue({ timeout: 600 }).then((v) => v.length === 0).catch(() => false);
      if (stillEmpty && password) {
        await passLoc.fill(password, { timeout: 2000 }).catch(() => undefined);
        const submitBtnSelector =
          binding.submitSelector ??
          '#sign-in:not(:disabled), button[type="submit"]:not(#swp):not(:disabled):not(:has-text("Passkey")), input[type="submit"]:not(:disabled), button:has-text("Sign In"):not(#swp):not(:disabled):not(:has-text("Passkey")), button:has-text("Log In"):not(:disabled)';
        const clickedRetry = await activeTarget
          .locator(submitBtnSelector)
          .first()
          .click({ timeout: 1500 })
          .then(() => true)
          .catch(() => false);
        if (!clickedRetry) {
          await passLoc.press("Enter", { timeout: 1500 }).catch(() => undefined);
        }
      }
    }
  } else if (
    step1Status !== "submitted_combined" &&
    step1Status !== "submitted_password_only"
  ) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary:
        step1Status === "origin_mismatch"
          ? "Sign-in form action target does not match the bound origin."
          : "No compatible sign-in form fields detected on this page.",
      next_action: "Sign in manually via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  // Allow navigation, 2FA challenge render, or login-form dismissal before inspecting postWall.
  credentialsSubmitted = true;
  const postSubmitDeadline = Date.now() + 5000;
  const preSubmitUrl = page.url();
  const postChallengeSelector = `${OTP_INPUT_SELECTOR},${SPLIT_OTP_INPUT_SELECTOR},[data-push-approval],[data-challenge-number],iframe[src*="captcha" i]`;
  const hasPostLocator = typeof activeTarget.locator === "function";
  await Promise.race([
    page.waitForURL((u) => u.href !== preSubmitUrl, { timeout: 5000 }).catch(() => undefined),
    ...(hasPostLocator
      ? [
          activeTarget
            .locator(postChallengeSelector)
            .first()
            .waitFor({ state: "visible", timeout: 5000 })
            .catch(() => undefined),
          activeTarget
            .locator(passSelector)
            .first()
            .waitFor({ state: "hidden", timeout: 5000 })
            .catch(() => undefined),
        ]
      : [new Promise((resolve) => setTimeout(resolve, 150))]),
  ]);

  // Post-submit verification: route QR/push/CAPTCHA/passkey/OTP blockers and only reset breaker on verified auth.
  // If an SPA updated its URL before unmounting the outgoing password form (e.g. Google /challenge/pwd -> /challenge/selection),
  // wait briefly within the remaining post-submit budget before concluding the form is still visible.
  let postWall = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions).catch(() => null);
  if (
    postWall &&
    postWall.originMatches &&
    !postWall.authErrorCode &&
    !postWall.hasHeadlessRejection &&
    !postWall.blocker &&
    (postWall.hasPassword || postWall.hasUsername) &&
    hasPostLocator
  ) {
    const remaining = Math.max(0, postSubmitDeadline - Date.now());
    const settleWait = Math.min(remaining, page.url() !== preSubmitUrl ? 2000 : 2500);
    if (settleWait > 100) {
      await Promise.race([
        activeTarget
          .locator(passSelector)
          .first()
          .waitFor({ state: "hidden", timeout: settleWait })
          .catch(() => undefined),
        activeTarget
          .locator(postChallengeSelector)
          .first()
          .waitFor({ state: "visible", timeout: settleWait })
          .catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, Math.min(settleWait, 750))),
      ]);
      postWall = await detectAuthWallHeuristics(page, hostOrigin, wallDetectOptions).catch(() => postWall);
    }
  }
  if (!postWall) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Could not verify post-submit sign-in state.",
      next_action: "Verify sign-in manually via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  if (postWall.originMatches) {
    if (postWall.authErrorCode === "invalid_credentials" || postWall.authErrorCode === "rate_limited") {
      circuitBreaker.recordFailure(profileId, expectedOrigin, postWall.authErrorCode);
      if (postWall.authErrorCode === "rate_limited") {
        authCooldown.recordCooldown(profileId, expectedOrigin, "rate_limited");
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary:
          postWall.authErrorCode === "invalid_credentials"
            ? "Identity provider reported invalid email or password."
            : "Identity provider rate-limited or temporarily locked sign-in attempts.",
        next_action:
          "Do not resubmit credentials. Confirm the account with the operator or complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
        ...(postWall.ssoOptions?.length ? { sso_options: postWall.ssoOptions } : {}),
      };
    }
    if (observeVerification(postWall)) return verificationStep();
    const postBlocker = buildBlockerOutcome(postWall);
    if (postBlocker) return postBlocker;
    if (postWall.blocker === "otp_required") {
      // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) when configured before escalating.
      if (postWall.otpMethod !== "sms" && postWall.otpMethod !== "email" && binding.totpKey && vaultReader.readTotp) {
        if (!credentialTargetIsLive()) return originChanged();
        const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
        if (!credentialTargetIsLive()) return originChanged();
        if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
          const otpOutcome = await executeHeuristicSubmitOtp({
            page,
            expectedOrigin: hostOrigin,
            credentialOrigin: expectedOrigin,
            code: vaultCode.trim(),
            takeoverUrl,
            challenges,
            clientId,
            profileId,
          });
          if (otpOutcome.status === "signed_in") {
            resetSignInBreakers();
            return otpOutcome;
          }
          return otpOutcome;
        }
      }
      const otpChallenge = challenges.create({
        clientId,
        profileId,
        origin: hostOrigin,
        ...(hostOrigin !== expectedOrigin ? { requestedOrigin: expectedOrigin } : {}),
        pageId,
        pageUrl: page.url(),
        kind: "otp",
        portalKind: "otp",
        accountHandle: binding.descriptor.account_handle,
        guidance: verificationGuidance(postWall, hostOrigin, binding, returnOrigin),
      });
      return {
        status: "otp_required",
        challenge_id: otpChallenge.challengeId,
        origin: hostOrigin,
        summary: "Credentials submitted; one-time code required to finish sign-in.",
        next_action: "Have the operator respond in the Portal challenge card; never request codes in chat.",
        ...(postWall.availableAuthOptions?.length ? { available_auth_options: postWall.availableAuthOptions } : {}),
        takeover_url: takeoverUrl,
      };
    }
    if (postWall.hasHeadlessRejection) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary:
          postWall.authErrorCode === "identity_verification_failed"
            ? "Identity provider rejected automated sign-in (identity verification check failed)."
            : "Identity provider rejected automated sign-in (headless/browser security check).",
        next_action: "Relaunch this profile in headed mode or complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
        headless_rejected: true,
        credentials_submitted: true,
      };
    }
    if (combined && await combined.verificationStillVisible()) return fieldFailure(true);
    if (postWall.hasPassword || postWall.hasUsername) {
      const errorSummary = postWall.ssoOptions?.length
        ? `The sign-in form still offers federated SSO (${postWall.ssoOptions.join(", ")}).`
        : "Credentials were submitted, and the sign-in form is still visible.";
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: errorSummary,
        next_action: postWall.ssoOptions?.length
          ? "If this account uses federated SSO (e.g. Continue with Google/GitHub/Apple), click that SSO button and complete sign-in on the IdP; otherwise inspect the page with read_page."
          : postWall.authErrorCode
            ? "Do not resubmit credentials. Confirm the account with the operator or complete sign-in via Take Over."
            : "Inspect this tab with read_page to see whether sign-in completed, moved to verification, or showed an error. Pause and confirm with the operator before retrying.",
        takeover_url: takeoverUrl,
        ...(postWall.ssoOptions?.length ? { sso_options: postWall.ssoOptions } : {}),
      };
    }
    if (postWall.hasChallengeRoute || postWall.isChallengeSelectionPage) {
      watchVerification();
      return { ...verificationStep(), summary: "The browser is still on a verification page." };
    }
  } else {
    // Origin changed after submit (e.g. SSO/MFA redirect): verify settled destination has no login/OTP/blocker wall.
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
    if (
      !settledWall ||
      !settledWall.originMatches ||
      settledWall.authErrorCode === "invalid_credentials" ||
      settledWall.authErrorCode === "rate_limited" ||
      settledWall.isChallengeSelectionPage ||
      settledWall.hasChallengeRoute ||
      settledWall.hasPassword ||
      settledWall.hasUsername ||
      settledWall.hasOtp ||
      settledWall.blocker !== null
    ) {
      if (
        settledWall &&
        (settledWall.authErrorCode === "invalid_credentials" || settledWall.authErrorCode === "rate_limited")
      ) {
        circuitBreaker.recordFailure(profileId, expectedOrigin, settledWall.authErrorCode);
        if (settledWall.authErrorCode === "rate_limited") {
          authCooldown.recordCooldown(profileId, expectedOrigin, "rate_limited");
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin: expectedOrigin,
          summary:
            settledWall.authErrorCode === "invalid_credentials"
              ? "Identity provider reported invalid email or password."
              : "Identity provider rate-limited or temporarily locked sign-in attempts.",
          next_action:
            "Do not resubmit credentials. Confirm the account with the operator or complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
          ...(settledWall.ssoOptions?.length ? { sso_options: settledWall.ssoOptions } : {}),
        };
      }
      if (
        settledWall &&
        settledOrigin &&
        settledWall.originMatches &&
        settledOrigin.startsWith("https://") &&
        (!canSurfaceOrigin || canSurfaceOrigin(settledOrigin))
      ) {
        if (observeVerification(settledWall)) return { ...verificationStep(), origin: settledOrigin };
        if (settledWall.blocker === "qr_required") {
          if (settledWall.qrSuppressed) {
            const isUnclassified = settledWall.qrSuppressionReason === "unclassified";
            return {
              status: "qr_required",
              challenge_id: null,
              origin: settledOrigin,
              summary: isUnclassified
                ? "Unclassified QR image could not be verified as a sign-in challenge and was withheld from remote relay."
                : "Sensitive authenticator provisioning QR detected and withheld from remote relay.",
              next_action: isUnclassified
                ? "Complete sign-in directly on the host via Take Over."
                : "Complete authenticator setup directly on the host via Take Over.",
              takeover_url: takeoverUrl,
              qr_kind: "opaque",
              qr_payload_url: null,
              qr_trust: "unvetted",
              destination_host: null,
            };
          }
          const qrMeta = classifyQrPayload(settledWall.qrRawPayload, settledOrigin);
          const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
          const qrChallenge = challenges.create({
            clientId,
            profileId,
            origin: settledOrigin,
            requestedOrigin: expectedOrigin,
            pageId,
            pageUrl: page.url(),
            kind: isUrlQr ? "qr_link" : "qr_opaque",
            portalKind: isUrlQr ? "qr_link" : "qr_opaque",
            qrUrl: qrMeta.qr_payload_url,
            qrHost: qrMeta.destination_host ?? new URL(settledOrigin).host,
            qrVetted: qrMeta.qr_trust === "vetted",
            qrDataUrl: settledWall.qrDataUrl ?? null,
          });
          return {
            status: "qr_required",
            challenge_id: qrChallenge.challengeId,
            origin: settledOrigin,
            summary:
              qrMeta.qr_kind === "url" && qrMeta.destination_host
                ? `QR sign-in detected (${qrMeta.qr_trust} host: ${qrMeta.destination_host}).`
                : "Opaque QR sign-in challenge detected.",
            next_action: "Ask the operator to review the QR challenge in the Portal.",
            takeover_url: takeoverUrl,
            ...qrMeta,
          };
        }
        if (settledWall.blocker === "push_approval_required") {
          const pushChallenge = challenges.create({
            clientId,
            profileId,
            origin: settledOrigin,
            requestedOrigin: expectedOrigin,
            pageId,
            pageUrl: page.url(),
            kind: "phone_push",
            portalKind: "phone_push",
            promptText: "Approve sign-in on your trusted device",
            challengeNumber: settledWall.pushNumber ?? null,
            accountHandle: binding.descriptor.account_handle,
            guidance: verificationGuidance(settledWall, settledOrigin, binding, expectedOrigin),
          });
          return {
            status: "push_approval_required",
            challenge_id: pushChallenge.challengeId,
            origin: settledOrigin,
            summary: "Push approval required on your trusted device.",
            next_action: "Ask the operator to approve on their device via the Portal challenge card.",
            takeover_url: takeoverUrl,
          };
        }
        if (settledWall.blocker === "otp_required" || settledWall.hasOtp) {
          const otpChallenge = challenges.create({
            clientId,
            profileId,
            origin: settledOrigin,
            requestedOrigin: expectedOrigin,
            pageId,
            pageUrl: page.url(),
            kind: "otp",
            portalKind: "otp",
            accountHandle: binding.descriptor.account_handle,
            guidance: verificationGuidance(settledWall, settledOrigin, binding, expectedOrigin),
          });
          return {
            status: "otp_required",
            challenge_id: otpChallenge.challengeId,
            origin: settledOrigin,
            summary: "Credentials submitted; one-time code required to finish sign-in.",
            next_action: "Have the operator respond in the Portal challenge card; never request codes in chat.",
            ...(settledWall.availableAuthOptions?.length ? { available_auth_options: settledWall.availableAuthOptions } : {}),
            takeover_url: takeoverUrl,
          };
        }
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Sign-in redirected to an unverified or still-gated page.",
        next_action: "Complete sign-in manually via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
  }

  // Only learn after a direct credential submit and positive same-site identity evidence.
  let identity: NonNullable<AgentAuthBlockerPayload["identity_observation"]> = "unknown";
  if (postWall.originMatches && binding.username) {
    const verified = await page.evaluate(({ origin, username }) => {
      if (location.origin !== origin) return false;
      const normalize = (value: string) => value.trim().toLowerCase();
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === "visible";
      };
      const target = normalize(username);
      let hasIdentity = false;
      let otherIdentity = false;
      let hasSignOut = false;
      for (const element of Array.from(document.querySelectorAll("a,button,[role=button],[aria-label],span,[data-account-email],[data-email]")).slice(0, 2000)) {
        if (!visible(element)) continue;
        const label = normalize(element.getAttribute("aria-label") ?? element.textContent ?? "");
        if (label === target) hasIdentity = true;
        const explicit = element.getAttribute("data-account-email") ?? element.getAttribute("data-email");
        if (explicit && normalize(explicit) === target) hasIdentity = true;
        if (target.includes("@") && explicit && /^[^\s@]+@[^\s@]+$/.test(explicit) &&
            normalize(explicit) !== target) otherIdentity = true;
        if (
          element.matches("a,button,[role=button]") && /^(sign out|log out|logout)$/.test(label) &&
          (!(element instanceof HTMLAnchorElement) || new URL(element.href).origin === origin)
        ) hasSignOut = true;
      }
      if (!hasSignOut) return false;
      return hasIdentity && !otherIdentity ? "match" : otherIdentity && !hasIdentity ? "mismatch" : false;
    }, { origin: expectedOrigin, username: binding.username }).catch(() => false);
    if (verified === "match" || verified === "mismatch") identity = verified;
    if (identity === "match") params.onVerifiedCredentialSubmit?.();
  }

  resetSignInBreakers();
  return {
    status: "signed_in",
    challenge_id: null,
    origin: hostOrigin,
    identity_observation: identity,
    ...(combined ? { field_detection: discovery?.reason } : {}),
    summary: identity === "mismatch" ? "The visible signed-in account differs from the selected vault account."
      : "Sign-in form cleared on " + hostOrigin + ".",
    next_action: identity === "mismatch" ? "Verify the active account with the operator before continuing."
      : "Continue browsing on this profile.",
    takeover_url: takeoverUrl,
  };
  } finally {
    await combined?.dispose();
    circuitBreaker.releaseInFlight(profileId, expectedOrigin, { refundAttempt: !credentialsSubmitted });
  }
}

