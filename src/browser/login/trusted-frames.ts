import crypto from "node:crypto";
import type { Frame, Page } from "playwright-core";
import { parseCanonicalOrigin } from "../../contracts";

export const SPLIT_OTP_INPUT_SELECTOR =
  'input.form-security-code-input,input[aria-label*="Digit" i],input[id^="char" i][maxlength="1"]';

export const GENERIC_2FA_TEXT_SOURCE =
  "two[\\s-]?factor\\s+authentication|enter\\s+(?:the\\s+)?verification\\s+code|trust\\s+this\\s+browser";

export const PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE =
  "continue\\s+with\\s+password|sign\\s+in\\s+with\\s+password|use\\s+(?:your\\s+)?password(?:\\s+instead)?|enter\\s+(?:your\\s+)?password|password\\s+instead";

export const TRY_ANOTHER_WAY_BUTTON_TEXT_SOURCE =
  "try\\s+signing\\s+in\\s+another\\s+way|try\\s+another\\s+way|other\\s+ways\\s+to\\s+sign\\s+in";

export const OTP_INPUT_SELECTOR =
  'input[autocomplete~="one-time-code" i],input[name*="otp" i],input[name*="totp" i],input[inputmode="numeric"][maxlength="6"],input[inputmode="numeric"][maxlength="8"],input[name*="code" i][maxlength="6"],input[aria-label*="verification code" i],input[aria-label*="security code" i],input.form-security-code-input,input[aria-label*="Digit" i]';

/** Centralized declarative username/identifier input selector shared across auth inspection and blind sign-in. */
const NON_TEXT_INPUT_EXCLUSIONS =
  ':not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="file"]):not([type="image"]):not([type="password"])';
export const AUTH_USERNAME_INPUT_SELECTOR =
  `#account_name_text_field,input[name="accountName" i]${NON_TEXT_INPUT_EXCLUSIONS},input[autocomplete~="username" i]${NON_TEXT_INPUT_EXCLUSIONS},input[type="email"],input[name*="email" i]${NON_TEXT_INPUT_EXCLUSIONS},input[name*="user" i]${NON_TEXT_INPUT_EXCLUSIONS}`;

/** Centralized declarative password input selector shared across auth inspection and blind sign-in. */
export const AUTH_PASSWORD_INPUT_SELECTOR =
  '#password_text_field,input[type="password"],input[autocomplete="current-password" i]';

/** Centralized selector for numeric push-challenge prompt elements (used for redaction and detection). */
export const PUSH_NUMBER_ELEMENT_SELECTOR = "samp,[data-challengetype] span,strong";

/** Centralized pathname pattern matching IdP device-prompt push challenge pages. */
export const PUSH_CHALLENGE_PATH_SOURCE = "\\/challenge\\/dp\\b";
export const AUTH_METHOD_PATH_SOURCE = "\\/challenge\\/(?:selection|challenge-selector)(?:\\/|$)";
export const AUTH_METHOD_TEXT_SOURCE =
  "\\b(?:choose (?:how (?:you want )?to (?:sign in|verify)|a way to (?:sign in|verify))|select (?:a|your) verification method)\\b";

/** General subdomain pattern for dedicated sign-in/auth portals across providers (Principle #8). */
export const AUTH_SUBDOMAIN_PATTERN = /^(?:login|signin|sign-in|auth|sso|accounts|idmsa)\./i;

export interface TrustedAuthFrameRule {
  /** Stable identifier for the first-party authentication suite (e.g. "apple"). */
  id: string;
  /** Parent registrable domain suffixes permitted to embed the child auth origins. */
  parentHosts: readonly string[];
  /** Exact canonical HTTPS default-port child frame origins trusted for auth forms. */
  trustedChildOrigins: readonly string[];
  /** Optional provider-scoped 2FA prompt text pattern evaluated only inside matched child frames. */
  authContext2faTextSource?: string;
}

/**
 * Declarative registry of verified first-party parent -> child authentication iframe relationships.
 * Add future IdP-embedded suites (e.g. Microsoft, Okta, Auth0) here without changing control flow.
 * Any (parentOrigin, frameOrigin) pair absent from this table is strictly rejected.
 */
export const TRUSTED_AUTH_FRAME_RULES: readonly TrustedAuthFrameRule[] = [
  {
    id: "apple",
    parentHosts: ["apple.com", "icloud.com"],
    trustedChildOrigins: ["https://idmsa.apple.com", "https://appleid.apple.com"],
    authContext2faTextSource:
      "two[\\s-]?factor\\s+authentication|enter\\s+(?:the\\s+)?verification\\s+code|trust\\s+this\\s+browser|verify\\s+with",
  },
  {
    id: "microsoft",
    parentHosts: ["microsoft.com", "office.com", "live.com", "azure.com"],
    trustedChildOrigins: ["https://login.microsoftonline.com", "https://login.live.com"],
  },
];

function canonicalHttpsDefaultPortOrigin(urlOrOrigin: string | null | undefined): string | null {
  if (!urlOrOrigin || typeof urlOrOrigin !== "string") return null;
  try {
    const parsed = new URL(urlOrOrigin);
    if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
      return null;
    }
    return parseCanonicalOrigin(parsed.origin);
  } catch {
    return null;
  }
}

function hostMatchesRuleSuffix(hostname: string, suffix: string): boolean {
  const host = hostname.toLowerCase();
  const norm = suffix.toLowerCase();
  return host === norm || host.endsWith(`.${norm}`);
}

/** Look up the declarative auth-frame rule owning a child auth origin, if any. */
export function getTrustedAuthFrameRuleForChildOrigin(
  frameOrigin: string | null | undefined,
): TrustedAuthFrameRule | null {
  const canonical = canonicalHttpsDefaultPortOrigin(frameOrigin);
  if (!canonical) return null;
  return TRUSTED_AUTH_FRAME_RULES.find((rule) => rule.trustedChildOrigins.includes(canonical)) ?? null;
}

/**
 * Return true only if `(parentOrigin, frameOrigin)` is an explicitly allowlisted
 * first-party authentication iframe relationship in `TRUSTED_AUTH_FRAME_RULES`.
 * Strictly rejects HTTP, custom ports, userinfo, and all unrelated third-party origins.
 */
export function isTrustedAuthFrameOrigin(
  parentOrigin: string | null | undefined,
  frameOrigin: string | null | undefined,
): boolean {
  const canonicalParent = canonicalHttpsDefaultPortOrigin(parentOrigin);
  const canonicalFrame = canonicalHttpsDefaultPortOrigin(frameOrigin);
  if (!canonicalParent || !canonicalFrame) return false;
  const parentHost = new URL(canonicalParent).hostname.toLowerCase();
  for (const rule of TRUSTED_AUTH_FRAME_RULES) {
    if (
      rule.parentHosts.some((suffix) => hostMatchesRuleSuffix(parentHost, suffix)) &&
      rule.trustedChildOrigins.includes(canonicalFrame)
    ) {
      return true;
    }
  }
  return false;
}

/** Return true when `parentOrigin` has an allowlisted first-party auth iframe rule. */
export function hasTrustedAuthFrameRule(parentOrigin: string | null | undefined): boolean {
  const canonicalParent = canonicalHttpsDefaultPortOrigin(parentOrigin);
  if (!canonicalParent) return false;
  const parentHost = new URL(canonicalParent).hostname.toLowerCase();
  return TRUSTED_AUTH_FRAME_RULES.some((rule) =>
    rule.parentHosts.some((suffix) => hostMatchesRuleSuffix(parentHost, suffix)),
  );
}

export interface ResolvedTrustedAuthFrame {
  frame: Frame;
  origin: string;
}

export function isLiveTrustedAuthFrame(page: Page, parentOrigin: string, frame: Frame, childOrigin: string): boolean {
  if ((parentOrigin !== childOrigin && !isTrustedAuthFrameOrigin(parentOrigin, childOrigin)) ||
    canonicalHttpsDefaultPortOrigin(page.url()) !== parentOrigin ||
    frame.isDetached() || canonicalHttpsDefaultPortOrigin(frame.url()) !== childOrigin) return false;

  const mainFrame = page.mainFrame();
  if (frame === mainFrame) return false;
  for (let ancestor = frame.parentFrame(); ancestor; ancestor = ancestor.parentFrame()) {
    if (ancestor.isDetached() || canonicalHttpsDefaultPortOrigin(ancestor.url()) !== parentOrigin) return false;
    if (ancestor === mainFrame) return true;
  }
  return false;
}

/**
 * Resolve a live, attached child frame matching an explicitly allowlisted first-party auth
 * relationship for `parentOrigin`. When `requiredChildOrigin` is provided, only a child frame
 * matching that exact canonical HTTPS origin is returned. Never returns untrusted/ad/arbitrary frames.
 */
export function resolveTrustedAuthFrameWithOrigin(
  page: Page,
  parentOrigin: string,
  requiredChildOrigin?: string,
): ResolvedTrustedAuthFrame | null {
  if (!hasTrustedAuthFrameRule(parentOrigin) || canonicalHttpsDefaultPortOrigin(page.url()) !== parentOrigin) return null;
  const canonicalRequired = requiredChildOrigin
    ? canonicalHttpsDefaultPortOrigin(requiredChildOrigin)
    : null;
  if (requiredChildOrigin && !canonicalRequired) return null;
  if (typeof page.frames !== "function") return null;
  const frames = page.frames();
  const mainFrame = typeof page.mainFrame === "function" ? page.mainFrame() : frames[0];
  for (const frame of frames) {
    if (!frame || frame === mainFrame) continue;
    if (typeof frame.isDetached === "function" && frame.isDetached()) continue;
    const frameUrl = typeof frame.url === "function" ? frame.url() : "";
    const frameOrigin = canonicalHttpsDefaultPortOrigin(frameUrl);
    if (!frameOrigin || frameOrigin === parentOrigin) continue;
    if (canonicalRequired && frameOrigin !== canonicalRequired) continue;
    if (isLiveTrustedAuthFrame(page, parentOrigin, frame, frameOrigin)) {
      return { frame, origin: frameOrigin };
    }
  }
  return null;
}

/** Return the trusted first-party auth child `Frame` for `parentOrigin`, or `null`. */
export function resolveTrustedAuthFrame(page: Page, parentOrigin: string): Frame | null {
  return resolveTrustedAuthFrameWithOrigin(page, parentOrigin)?.frame ?? null;
}

export async function waitForTrustedAuthFrame(
  page: Page,
  parentOrigin: string,
  timeoutMs = 4000,
  requiredChildOrigin?: string,
): Promise<ResolvedTrustedAuthFrame | null> {
  const immediate = resolveTrustedAuthFrameWithOrigin(page, parentOrigin, requiredChildOrigin);
  if (immediate || !hasTrustedAuthFrameRule(parentOrigin)) return immediate;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (page.isClosed() || canonicalHttpsDefaultPortOrigin(page.url()) !== parentOrigin) return null;
    const found = resolveTrustedAuthFrameWithOrigin(page, parentOrigin, requiredChildOrigin);
    if (found) return found;
  }
  return resolveTrustedAuthFrameWithOrigin(page, parentOrigin, requiredChildOrigin);
}

export type AuthEvalTarget = Page | Frame;

export const QR_CHALLENGE_SELECTOR =
  '[data-qr-url],[data-qr-payload],[data-qr],[data-qr-code],img[alt*="qr" i],canvas[aria-label*="qr" i],svg[aria-label*="qr" i]';

export const PUSH_CHALLENGE_SELECTOR =
  "[data-push-approval],[data-push-number],[data-challenge-number]";

export const PUSH_CHALLENGE_TEXT_SOURCE =
  "approve\\s+(?:this\\s+)?sign[\\s-]?in|check\\s+your\\s+(?:phone|device|authenticator\\s+app)|push\\s+notification\\s+sent|sent\\s+a\\s+notification\\s+to\\s+your|open\\s+the\\s+(?:yahoo|google|microsoft)\\s+(?:mail\\s+)?app|tap\\s+yes\\s+on\\s+your";

const pageIds = new WeakMap<Page, string>();

/** Stable process-local identifier bound to a Playwright Page instance (zero memory retention). */
export function safePageUrl(page: Page, fallbackOrigin: string): string {
  try {
    return typeof page.url === "function" ? page.url() : fallbackOrigin;
  } catch {
    return fallbackOrigin;
  }
}

export function getPageId(page: Page): string {
  let id = pageIds.get(page);
  if (!id) {
    id = `pg_${crypto.randomBytes(8).toString("hex")}`;
    pageIds.set(page, id);
  }
  return id;
}

