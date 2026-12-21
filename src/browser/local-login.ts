import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import jsQR from "jsqr";
import type { Page } from "playwright-core";
import { z } from "zod";
import crypto from "node:crypto";
import {
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
  type QrChallengeMetadata,
  type VaultAccountDescriptor,
} from "../contracts";
import {
  buildVaultSubprocessEnv,
  mappedAccount,
  readCredential,
  readCredentialFromProviders,
  readTotpCode,
  readCredentialFromProvidersWithStatus,
  readTotpFromProviders,
  type ResolvedVaultBinding,
} from "./credential-provider";

export const OTP_INPUT_SELECTOR =
  'input[autocomplete~="one-time-code" i],input[name*="otp" i],input[name*="totp" i],input[inputmode="numeric"][maxlength="6"],input[inputmode="numeric"][maxlength="8"],input[name*="code" i][maxlength="6"],input[aria-label*="verification code" i],input[aria-label*="security code" i]';

export const QR_CHALLENGE_SELECTOR =
  '[data-qr-url],[data-qr-payload],[data-qr],[data-qr-code],img[alt*="qr" i],canvas[aria-label*="qr" i],svg[aria-label*="qr" i]';

export const PUSH_CHALLENGE_SELECTOR =
  "[data-push-approval],[data-push-number],[data-challenge-number]";

export const PUSH_CHALLENGE_TEXT_SOURCE =
  "approve\\s+(?:this\\s+)?sign[\\s-]?in|check\\s+your\\s+(?:phone|device|authenticator\\s+app)|push\\s+notification\\s+sent|sent\\s+a\\s+notification\\s+to\\s+your|open\\s+the\\s+(?:yahoo|google|microsoft)\\s+(?:mail\\s+)?app|tap\\s+yes\\s+on\\s+your";

const pageIds = new WeakMap<Page, string>();

/** Stable process-local identifier bound to a Playwright Page instance (zero memory retention). */
function safePageUrl(page: Page, fallbackOrigin: string): string {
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

const key = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const pilot = z
  .object({
    profile: z.string(),
    loginUrl: z.string().url(),
    projectId: z.string().uuid(),
    environment: z.string().regex(/^[a-z0-9-]+$/),
    folder: z.string().startsWith("/"),
    usernameKey: key,
    passwordKey: key,
    usernameSelector: z.string().min(1),
    passwordSelector: z.string().min(1),
    accountSelector: z.string().min(1),
    nextSelector: z.string().min(1).optional(),
    submitSelector: z.string().min(1).optional(),
    totpKey: key.optional(),
    totpSelector: z.string().min(1).optional(),
    unattended: z.boolean().default(false),
  })
  .strict();
type FormBinding = Extract<NonNullable<ReturnType<typeof mappedAccount>>, { flow: "form" }>;
type Site = z.infer<typeof pilot> | FormBinding;
export interface LocalVault {
  read(site: Site, key: string): Promise<string>;
  readTotp?(site: Site, key: string): Promise<string | undefined>;
}

export function loginSite(
  home: string,
  profile: string,
  origin?: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
) {
  if (!origin?.startsWith("https://")) return;
  const mapped = mappedAccount(home, profile, origin, vaultControls);
  if (mapped?.flow === "form") {
    return mapped;
  }
  if (vaultControls?.some((v) => v.id.toLowerCase() === "infisical" && v.enabled === false)) {
    return;
  }
  try {
    const site = pilot.parse(JSON.parse(readFileSync(path.join(home, "local-login.json"), "utf8")));
    if (site.profile === profile && parseCanonicalOrigin(site.loginUrl) === origin) return site;
  } catch {
    /* Missing or invalid local configuration disables the pilot. */
  }
}

const localVault: LocalVault = {
  async read(site, key) {
    if ("source" in site) {
      if (key !== site.passwordKey) throw new Error("Unmapped credential");
      const password = site.sources && site.sources.length > 0
        ? await readCredentialFromProviders(site.sources, site.passwordKey)
        : await readCredential(site.source, site.passwordKey);
      if (!password) throw new Error("Local sign-in unavailable");
      return password;
    }
    const binary = path.join(
      process.env.APPDATA ?? "",
      "npm",
      "node_modules",
      "@infisical",
      "cli",
      "bin",
      "infisical.exe",
    );
    const exe =
      process.platform === "win32" && path.isAbsolute(binary) && existsSync(binary) ? binary : "infisical";
    const { stdout } = await promisify(execFile)(
      exe,
      [
        "secrets",
        "get",
        key,
        "--plain",
        "--expand=false",
        "--projectId",
        site.projectId,
        "--env",
        site.environment,
        "--path",
        site.folder,
      ],
      {
        env: buildVaultSubprocessEnv({
          kind: "cli",
          executable: path.isAbsolute(exe) ? exe : "/usr/bin/infisical",
          args: [],
          checks: [],
          valuePath: [],
        }),
        timeout: 8000,
        windowsHide: true,
        maxBuffer: 8192,
      },
    );
    const value = stdout.replace(/\r?\n$/, "");
    if (!value || /[\r\n]/.test(value)) throw new Error();
    return value;
  },
  async readTotp(site, totpKey) {
    if ("source" in site) {
      return site.sources && site.sources.length > 0
        ? readTotpFromProviders(site.sources, totpKey)
        : readTotpCode(site.source, totpKey);
    }
    return undefined;
  },
};

export async function verifiedAccount(page: Page, site: Site, vault: LocalVault = localVault) {
  try {
    const username = "username" in site ? site.username : await vault.read(site, site.usernameKey);
    const current = await page.locator(site.accountSelector).innerText({ timeout: 3000 });
    return (
      parseCanonicalOrigin(page.url()) === parseCanonicalOrigin(site.loginUrl) && current.trim() === username
    );
  } catch {
    return false;
  }
}

const CHALLENGE_SELECTOR = 'iframe[src*="captcha" i],[data-sitekey],input[autocomplete~="webauthn" i]';
const DEFAULT_TOTP_SELECTOR = 'input[autocomplete~="one-time-code" i]';
const DEFAULT_NEXT_SELECTOR = 'button[type="submit"],input[type="submit"]';

// Operator-owned tab only. No credentials, selector values or subprocess errors leave this module.
export async function localLogin(page: Page, site: Site, auto: boolean, vault: LocalVault = localVault) {
  try {
    if (auto && (!site.unattended || !site.submitSelector)) return false;
    const origin = parseCanonicalOrigin(site.loginUrl);
    await page.goto(site.loginUrl, { waitUntil: "domcontentloaded", timeout: 12000 });
    const hasUnconfiguredOtp =
      !site.totpKey && (await page.locator(DEFAULT_TOTP_SELECTOR).count()) > 0;
    if (
      parseCanonicalOrigin(page.url()) !== origin ||
      hasUnconfiguredOtp ||
      (await page.locator(CHALLENGE_SELECTOR).count()) > 0
    ) {
      return false;
    }

    const username = "username" in site ? site.username : await vault.read(site, site.usernameKey);
    const fillSingleInput = (
      document: Document,
      {
        origin: expectedOrigin,
        selector,
        value,
        requireType,
        allowOtp,
      }: { origin: string; selector: string; value?: string; requireType?: string; allowOtp?: boolean },
    ) => {
      if (
        document.location.origin !== expectedOrigin ||
        document.querySelector('iframe[src*="captcha" i],[data-sitekey],input[autocomplete~="webauthn" i]') ||
        (!allowOtp && document.querySelector('input[autocomplete~="one-time-code" i]')) ||
        document.querySelectorAll(selector).length !== 1
      ) {
        return false;
      }
      const el = document.querySelector(selector);
      if (
        !(el instanceof HTMLInputElement) ||
        (requireType && el.type !== requireType) ||
        (!requireType && !allowOtp && (!["email", "text", "tel"].includes(el.type) ||
          (el.value !== "" && el.value !== value))) ||
        !el.form ||
        new URL(el.form.action).origin !== expectedOrigin ||
        el.disabled ||
        el.readOnly ||
        !el.getClientRects().length
      ) {
        return false;
      }
      if (value === undefined) return true;
      if (allowOtp || requireType === "password") {
        el.setAttribute("data-hansonhub-secret-field", "1");
      }
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setVal) {
        setVal.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };

    const applyCombined = (
      document: Document,
      { origin: expectedOrigin, user, pass, username: uVal, password }: {
        origin: string; user: string; pass: string; username: string; password?: string;
      },
    ) => {
      if (
        document.location.origin !== expectedOrigin ||
        document.querySelector('input[autocomplete~="one-time-code" i],iframe[src*="captcha" i],[data-sitekey],input[autocomplete~="webauthn" i]') ||
        document.querySelectorAll(user).length !== 1 ||
        document.querySelectorAll(pass).length !== 1
      ) {
        return false;
      }
      const u = document.querySelector(user);
      const p = document.querySelector(pass);
      if (
        !(u instanceof HTMLInputElement) ||
        !(p instanceof HTMLInputElement) ||
        !["email", "text", "tel"].includes(u.type) || p.type !== "password" ||
        !p.form ||
        u.form !== p.form ||
        new URL(p.form.action).origin !== expectedOrigin ||
        u.disabled || p.disabled || u.readOnly || p.readOnly ||
        (u.value !== "" && u.value !== uVal) ||
        !u.getClientRects().length || !p.getClientRects().length
      ) {
        return false;
      }
      if (password === undefined) return true;
      const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setVal) {
        setVal.call(u, uVal);
        setVal.call(p, password);
      } else {
        u.value = uVal;
        p.value = password;
      }
      for (const field of [u, p]) {
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return true;
    };

    const validateAndClickSubmit = async (
      docHandle: Awaited<ReturnType<Page["evaluateHandle"]>>,
      params: { origin: string; inputSelector: string; submitSelector: string; allowOtp?: boolean; usernameOnly?: boolean },
    ): Promise<boolean> => {
      return docHandle.evaluate(
        (
          document: Document,
          { origin: expectedOrigin, inputSelector, submitSelector, allowOtp, usernameOnly }: {
            origin: string; inputSelector: string; submitSelector: string; allowOtp?: boolean; usernameOnly?: boolean;
          },
        ) => {
          if (
            document.location.origin !== expectedOrigin ||
            document.querySelector('iframe[src*="captcha" i],[data-sitekey],input[autocomplete~="webauthn" i]') ||
            (!allowOtp && document.querySelector('input[autocomplete~="one-time-code" i]'))
          ) {
            return false;
          }
          const inputs = document.querySelectorAll(inputSelector);
          const input = inputs[0];
          if (inputs.length !== 1 || !(input instanceof HTMLInputElement) || !input.form) return false;
          if (usernameOnly && Array.from(document.querySelectorAll('input[type="password"]'))
            .some((field) => field.getClientRects().length)) return false;

          // Resolve HTML form ownership and base URLs in the same document as the click.
          // A fresh page-wide locator could click a different form after validation.
          const buttons = Array.from(document.querySelectorAll(submitSelector)).filter(
            (el) => (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
              el.form === input.form && el.getClientRects().length && getComputedStyle(el).visibility === "visible",
          );
          const btn = buttons[0];
          if (buttons.length !== 1 || !(btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) ||
              btn.type !== "submit" || btn.matches(":disabled")) return false;
          const action = btn.hasAttribute("formaction") ? btn.formAction : input.form.action;
          if (new URL(action).origin !== expectedOrigin) return false;
          btn.click();
          return true;
        },
        params,
      );
    };

    // Hold the same document across vault I/O. Never transfer a secret after an unexpected redirect.
    let filled = false;
    let activeFormDoc: Awaited<ReturnType<Page["evaluateHandle"]>> | null = null;
    const fields = { origin, user: site.usernameSelector, pass: site.passwordSelector, username };
    const doc = await page.evaluateHandle(() => document);
    try {
      if (await doc.evaluate(applyCombined, fields)) {
        const password = await vault.read(site, site.passwordKey);
        filled = !!password && (await doc.evaluate(applyCombined, { ...fields, password }));
        activeFormDoc = doc;
      } else {
        // 2-step login wall (Yahoo, Microsoft, Okta): only proceed on a genuine username-only stage (no visible password input).
        const isUsernameOnlyStage = await doc.evaluate(
          (document: Document, passSel: string) =>
            Array.from(document.querySelectorAll(passSel + ',input[type="password"]')).every((el) => !el.getClientRects().length),
          site.passwordSelector,
        );
        if (!isUsernameOnlyStage) return false;
        const filledUser = await doc.evaluate(fillSingleInput, {
          origin,
          selector: site.usernameSelector,
          value: username,
        });
        if (!filledUser) return false;
        const nextSel = site.nextSelector ?? site.submitSelector ?? DEFAULT_NEXT_SELECTOR;
        if (
          !(await validateAndClickSubmit(doc, {
            origin,
            inputSelector: site.usernameSelector,
            submitSelector: nextSel,
            usernameOnly: true,
          }))
        ) {
          return false;
        }
        await page.locator(site.passwordSelector).first().waitFor({ state: "visible", timeout: 6000 });
        if (parseCanonicalOrigin(page.url()) !== origin) return false;
        const passDoc = await page.evaluateHandle(() => document);
        try {
          const canFillPass = await passDoc.evaluate(fillSingleInput, {
            origin,
            selector: site.passwordSelector,
            requireType: "password",
          });
          if (!canFillPass) {
            await passDoc.dispose().catch(() => {});
            return false;
          }
          const password = await vault.read(site, site.passwordKey);
          filled = !!password && (await passDoc.evaluate(fillSingleInput, {
            origin,
            selector: site.passwordSelector,
            value: password,
            requireType: "password",
          }));
          if (filled) {
            activeFormDoc = passDoc;
          } else {
            await passDoc.dispose().catch(() => {});
          }
        } catch {
          await passDoc.dispose().catch(() => {});
          return false;
        }
      }

      if (!filled || !auto) return filled;
      if (!activeFormDoc || parseCanonicalOrigin(page.url()) !== origin) return false;
      if (
        !(await validateAndClickSubmit(activeFormDoc, {
          origin,
          inputSelector: site.passwordSelector,
          submitSelector: site.submitSelector!,
        }))
      ) {
        return false;
      }
    } finally {
      if (activeFormDoc && activeFormDoc !== doc) {
        await activeFormDoc.dispose().catch(() => {});
      }
      await doc.dispose().catch(() => {});
    }

    // Optional local TOTP step when configured: fetch 6-8 digit code from local CLI vault and submit.
    if (site.totpKey && vault.readTotp) {
      const otpSelector = site.totpSelector ?? DEFAULT_TOTP_SELECTOR;
      const otpField = page.locator(otpSelector).first();
      const otpVisible = await otpField
        .waitFor({ state: "visible", timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (otpVisible && parseCanonicalOrigin(page.url()) === origin) {
        const otpDoc = await page.evaluateHandle(() => document);
        try {
          const canFillOtp = await otpDoc.evaluate(fillSingleInput, {
            origin,
            selector: otpSelector,
            allowOtp: true,
          });
          if (!canFillOtp) return false;
          const code = await vault.readTotp(site, site.totpKey);
          if (!code || !/^\d{6,8}$/.test(code)) return false;
          const otpFilled = await otpDoc.evaluate(fillSingleInput, {
            origin,
            selector: otpSelector,
            value: code,
            allowOtp: true,
          });
          if (!otpFilled) return false;
          if (
            !(await validateAndClickSubmit(otpDoc, {
              origin,
              inputSelector: otpSelector,
              submitSelector: site.submitSelector!,
              allowOtp: true,
            }))
          ) {
            return false;
          }
        } finally {
          await otpDoc.dispose().catch(() => {});
        }
      }
    }

    const verified = await verifiedAccount(page, site, vault);
    if (!verified) {
      await page
        .evaluate((expectedOrigin: string) => {
          if (document.location.origin !== expectedOrigin) return;
          const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          for (const el of Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))) {
            if (el instanceof HTMLInputElement) {
              if (setVal) setVal.call(el, "");
              else el.value = "";
            }
          }
        }, origin)
        .catch(() => undefined);
    }
    return verified;
  } catch {
    return false;
  }
}

// ============================================================================
// beta.13 Origin-Bound Agent Secrets, Smart Heuristic Form Detector,
// QR Trust Classification, 1-Try Circuit Breaker, & Challenge Registry
// ============================================================================

function isVettedQrUrl(parsedUrl: URL, pageOrigin: string): boolean {
  if (parsedUrl.protocol !== "https:" || parsedUrl.port !== "") return false;
  try {
    const parsedOrigin = new URL(pageOrigin);
    if (parsedOrigin.protocol !== "https:" || parsedOrigin.port !== "") return false;
    // Exact HTTPS origin match on default port.
    if (parsedUrl.origin === parsedOrigin.origin) return true;
    // Direct single-label subdomain on default HTTPS port only (e.g. auth.app.example for app.example).
    const targetHost = parsedUrl.hostname.toLowerCase();
    const pageHost = parsedOrigin.hostname.toLowerCase();
    const suffix = `.${pageHost}`;
    if (pageHost.includes(".") && targetHost.endsWith(suffix)) {
      const subLabel = targetHost.slice(0, targetHost.length - suffix.length);
      if (subLabel.length > 0 && !subLabel.includes(".")) return true;
    }
  } catch {
    // Ignore malformed pageOrigin.
  }
  return false;
}

/**
 * Classify a QR sign-in payload without ever blocking unvetted links.
 * Only exact HTTPS origins or single-label direct HTTPS subdomains on default port are Vetted;
 * HTTP, non-default ports, deeper subdomains, and third-party hosts stay visibly `unvetted`.
 */
export function classifyQrPayload(
  rawPayload: string | null | undefined,
  pageOrigin: string,
): QrChallengeMetadata {
  const trimmed = rawPayload?.trim() ?? "";
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        const destinationHost = parsed.hostname.toLowerCase();
        const vetted = isVettedQrUrl(parsed, pageOrigin);
        return {
          qr_kind: "url",
          qr_payload_url: trimmed,
          qr_trust: vetted ? "vetted" : "unvetted",
          destination_host: destinationHost,
        };
      }
    } catch {
      // Non-URL payloads are classified as opaque QR tokens.
    }
  }
  return {
    qr_kind: "opaque",
    qr_payload_url: null,
    qr_trust: "unvetted",
    destination_host: null,
  };
}

export interface DetectedAuthWall {
  originMatches: boolean;
  blocker:
    | "captcha_required"
    | "passkey_required"
    | "qr_required"
    | "push_approval_required"
    | "otp_required"
    | null;
  qrRawPayload: string | null;
  qrDataUrl?: string | null;
  pushNumber?: string | null;
  hasUsername: boolean;
  hasPassword: boolean;
  hasOtp: boolean;
  hasNextOrSubmit: boolean;
  /** True when the page is an IdP account chooser (e.g. Google /v3/signin/accountchooser). */
  hasAccountChooser?: boolean;
  /** Visible federated SSO triggers (e.g. "Continue with Google"). */
  ssoOptions?: string[];
  /** True when a Passkey prompt also offers a visible "Try another way" / password fallback. */
  hasPasskeyFallback?: boolean;
  availableAuthOptions?: AgentAuthBlockerPayload["available_auth_options"];
  /** True when a detected QR appears to be a sensitive TOTP/2FA provisioning seed and was suppressed. */
  qrSuppressed?: boolean;
  /** True when the IdP explicitly rejected automated/headless sign-in (e.g. Google /v3/signin/rejected). */
  hasHeadlessRejection?: boolean;
}

const SENSITIVE_QR_PAYLOAD_PATTERN =
  /^(?:otpauth(?:-migration)?:|webauthn:|fido:)|[?&](?:secret|seed|private[_-]?key|recovery[_-]?key)=/i;
const SENSITIVE_QR_CONTEXT_PATTERN =
  /\b(?:authenticator(?:\s+app)?|two[\s-]?factor|2fa|totp|mfa|recovery\s+key|backup\s+code|enroll(?:ment)?|setup\s+key|secret\s+key)\b/i;

/** Return true if a QR payload or page context indicates a sensitive TOTP/seed provisioning QR. */
export function isSensitiveProvisioningQr(
  payload: string | null | undefined,
  pageContextText?: string | null,
): boolean {
  if (payload && SENSITIVE_QR_PAYLOAD_PATTERN.test(payload.trim())) {
    return true;
  }
  if (pageContextText && SENSITIVE_QR_CONTEXT_PATTERN.test(pageContextText)) {
    return true;
  }
  return false;
}

/** Decode a QR payload strictly on the local host from bounded RGBA pixel data. */
export function decodeQrFromRgba(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || width > 512 || height > 512) return null;
  const expected = width * height * 4;
  if (rgba.length !== expected) return null;
  try {
    const buffer = rgba instanceof Uint8ClampedArray ? rgba : Uint8ClampedArray.from(rgba);
    const decoded = jsQR(buffer, width, height);
    const value = decoded?.data?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

/**
 * Smart heuristic detector for login walls, two-step Next -> Password flows,
 * account choosers, SSO triggers, Passkey fallbacks, OTP inputs, CAPTCHA,
 * Push approval, and QR sign-in challenges (with local pixel-level QR decoding).
 */
export async function detectAuthWallHeuristics(
  page: Page,
  expectedOrigin: string,
): Promise<DetectedAuthWall> {
  const raw = await page.evaluate(
    ({
      origin,
      otpSel,
      qrSel,
      pushSel,
      pushTextSource,
    }: {
      origin: string;
      otpSel: string;
      qrSel: string;
      pushSel: string;
      pushTextSource: string;
    }): DetectedAuthWall & {
      qrPixels?: { width: number; height: number; data: number[] } | null;
      bodyTextSample?: string;
    } => {
      const isVisible = (el: Element | null): el is HTMLElement => {
        if (!(el instanceof HTMLElement)) return false;
        if (!el.getClientRects().length) return false;
        const style = getComputedStyle(el);
        return style.visibility !== "hidden" && style.display !== "none";
      };

      if (document.location.origin !== origin) {
        return {
          originMatches: false,
          blocker: null,
          qrRawPayload: null,
          hasUsername: false,
          hasPassword: false,
          hasOtp: false,
          hasNextOrSubmit: false,
        };
      }

      const hasCaptcha = Array.from(
        document.querySelectorAll(
          'iframe[src*="captcha" i],iframe[src*="turnstile" i],[data-sitekey],#captchaimg',
        ),
      ).some(isVisible);

      const hasPasskey = Array.from(
        document.querySelectorAll('input[autocomplete~="webauthn" i],[data-webauthn]'),
      ).some((el) => {
        if (!isVisible(el)) return false;
        if (el.hasAttribute("data-webauthn")) return true;
        // Conditional WebAuthn mediation on an ordinary email/username/password input (e.g. Google's
        // `autocomplete="username webauthn"` or `current-password webauthn`) is optional autofill,
        // not a mandatory passkey wall.
        if (el instanceof HTMLInputElement) {
          const tokens = (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
          const isConditionalCredentialField =
            el.type === "email" ||
            el.type === "password" ||
            tokens.includes("username") ||
            tokens.includes("email") ||
            tokens.includes("current-password");
          if (isConditionalCredentialField && !el.disabled && !el.readOnly) {
            return false;
          }
        }
        return true;
      });

      const availableAuthOptions: NonNullable<AgentAuthBlockerPayload["available_auth_options"]> = [];
      if (!hasCaptcha) {
        const choices = new Set<NonNullable<AgentAuthBlockerPayload["available_auth_options"]>[number]>();
        for (const el of Array.from(document.querySelectorAll('button,a,[role="button"],[role="link"]')).slice(0, 500)) {
          if (!isVisible(el) || el.matches(':disabled,[aria-disabled="true"]')) continue;
          const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
          if (/^try signing in another way$/i.test(text)) choices.add("try_signing_in_another_way");
          else if (/^(try another way|other ways to sign in)$/i.test(text)) choices.add("try_another_way");
          else if (/^(use (?:your )?password(?: instead)?|sign in with password)$/i.test(text)) choices.add("use_password");
          else if (/^email (?:me )?a code$/i.test(text)) choices.add("email_code");
          else if (/^send (?:an? )?sms(?: code)?$/i.test(text)) choices.add("send_sms");
        }
        availableAuthOptions.push(...choices);
      }
      const hasPasskeyFallback = hasPasskey && availableAuthOptions.some(option =>
        option === "try_another_way" || option === "try_signing_in_another_way" || option === "use_password"
      );

      const qrEl = Array.from(document.querySelectorAll(qrSel)).find(isVisible);
      const qrRawPayload = qrEl
        ? qrEl.getAttribute("data-qr-url") ||
          qrEl.getAttribute("data-qr-payload") ||
          qrEl.closest("a")?.getAttribute("href") ||
          null
        : null;
      let qrDataUrl: string | null = null;
      let qrPixels: { width: number; height: number; data: number[] } | null = null;
      if (qrEl) {
        try {
          if (qrEl instanceof HTMLCanvasElement) {
            const url = qrEl.toDataURL("image/png");
            if (url.length <= 65536) qrDataUrl = url;
            if (!qrRawPayload && qrEl.width > 0 && qrEl.height > 0 && qrEl.width <= 512 && qrEl.height <= 512) {
              const ctx = qrEl.getContext("2d");
              if (ctx) {
                const imgData = ctx.getImageData(0, 0, qrEl.width, qrEl.height);
                qrPixels = { width: qrEl.width, height: qrEl.height, data: Array.from(imgData.data) };
              }
            }
          } else if (qrEl instanceof HTMLImageElement) {
            if (qrEl.src.startsWith("data:image/") && qrEl.src.length <= 65536) {
              qrDataUrl = qrEl.src;
            }
            if (!qrRawPayload && qrEl.complete && qrEl.naturalWidth > 0 && qrEl.naturalHeight > 0) {
              const w = Math.min(qrEl.naturalWidth, 512);
              const h = Math.min(qrEl.naturalHeight, 512);
              const offscreen = document.createElement("canvas");
              offscreen.width = w;
              offscreen.height = h;
              const ctx = offscreen.getContext("2d");
              if (ctx) {
                ctx.drawImage(qrEl, 0, 0, w, h);
                const imgData = ctx.getImageData(0, 0, w, h);
                qrPixels = { width: w, height: h, data: Array.from(imgData.data) };
              }
            }
          }
        } catch {
          // Ignore tainted canvas errors cleanly.
        }
      }

      const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
      const pushEl = Array.from(document.querySelectorAll(pushSel)).find(isVisible);
      const hasPush =
        Boolean(pushEl) ||
        /\/challenge\/dp\b/i.test(document.location.pathname) ||
        new RegExp(pushTextSource, "i").test(bodyText);
      let pushNumber: string | null = null;
      if (hasPush) {
        const attrNum =
          pushEl?.getAttribute("data-push-number") ?? pushEl?.getAttribute("data-challenge-number") ?? null;
        if (attrNum && /^\d{1,4}$/.test(attrNum.trim())) {
          pushNumber = attrNum.trim();
        } else {
          const sampEl = Array.from(document.querySelectorAll("samp,[data-challengetype] span,strong")).find(
            (el) => isVisible(el) && /^\d{1,3}$/.test((el.textContent ?? "").trim()),
          );
          if (sampEl) {
            pushNumber = (sampEl.textContent ?? "").trim();
          } else {
            const matchNum =
              /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?(\d{1,3})\b/i.exec(bodyText) ??
              /\n(\d{1,3})\n\s*check\s+your\s+(?:device|phone)/i.exec(bodyText);
            if (matchNum?.[1]) pushNumber = matchNum[1];
          }
        }
      }

      const hasOtp = Array.from(document.querySelectorAll(otpSel)).some(
        (el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly,
      );

      const hasUsername = Array.from(
        document.querySelectorAll(
          'input[autocomplete~="username" i],input[type="email"],input[name*="email" i],input[name*="user" i]',
        ),
      ).some((el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly);

      const hasPassword = Array.from(
        document.querySelectorAll('input[type="password"],input[autocomplete="current-password" i]'),
      ).some((el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly);

      const hasAccountChooser =
        /accountchooser/i.test(document.location.pathname) ||
        Array.from(document.querySelectorAll("[data-identifier],[data-email],[data-authuser]")).some(isVisible);

      const ssoOptions: string[] = [];
      const seenSso = new Set<string>();
      for (const el of Array.from(document.querySelectorAll('button,a,[role="button"],[role="link"]'))) {
        if (!isVisible(el)) continue;
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (
          text.length > 0 &&
          text.length <= 48 &&
          /^(continue|sign in|log in)\s+with\s+(google|microsoft|github|apple|sso|okta|entra)/i.test(text) &&
          !seenSso.has(text.toLowerCase())
        ) {
          seenSso.add(text.toLowerCase());
          ssoOptions.push(text);
          if (ssoOptions.length >= 6) break;
        }
      }

      const hasNextOrSubmit = Array.from(
        document.querySelectorAll('button[type="submit"],input[type="submit"],button'),
      ).some((el) => {
        if (!isVisible(el)) return false;
        if (el.matches(":disabled")) return false;
        if (el instanceof HTMLInputElement && el.type === "submit") return true;
        if (el instanceof HTMLButtonElement && el.type === "submit") return true;
        const text = (el.textContent ?? "").trim();
        return /^(next|continue|sign in|log in|verify|submit)$/i.test(text);
      });

      const hasHeadlessRejection =
        /\/signin\/rejected\b/i.test(document.location.pathname) ||
        /this browser or app may not be secure/i.test(bodyText);

      const blocker = hasCaptcha
        ? "captcha_required"
        : hasPasskey && !hasPassword
          ? "passkey_required"
          : qrEl
            ? "qr_required"
            : hasPush
              ? "push_approval_required"
              : hasOtp && !hasPassword
                ? "otp_required"
                : null;

      const qrContextSample = [
        document.title,
        qrEl?.getAttribute("aria-label") ?? "",
        qrEl?.getAttribute("alt") ?? "",
        bodyText,
      ]
        .filter(Boolean)
        .join(" ");

      return {
        originMatches: true,
        blocker,
        qrRawPayload,
        qrDataUrl,
        qrPixels,
        bodyTextSample: qrContextSample,
        pushNumber,
        hasUsername,
        hasPassword,
        hasOtp,
        hasNextOrSubmit,
        hasAccountChooser,
        ssoOptions,
        hasPasskeyFallback,
        availableAuthOptions,
        hasHeadlessRejection,
      };
    },
    {
      origin: expectedOrigin,
      otpSel: OTP_INPUT_SELECTOR,
      qrSel: QR_CHALLENGE_SELECTOR,
      pushSel: PUSH_CHALLENGE_SELECTOR,
      pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
    },
  );

  // Pixel-level local QR decode fallback when DOM attributes lacked a URL/payload.
  let decodedQrPayload = raw.qrRawPayload;
  if (!decodedQrPayload && raw.qrPixels) {
    decodedQrPayload = decodeQrFromRgba(raw.qrPixels.data, raw.qrPixels.width, raw.qrPixels.height);
  }

  // Suppress TOTP/2FA provisioning QR images and sensitive payloads so seeds never transit Relay.
  const qrSuppressed =
    raw.blocker === "qr_required" && isSensitiveProvisioningQr(decodedQrPayload, raw.bodyTextSample);

  return {
    originMatches: raw.originMatches,
    blocker: raw.blocker,
    qrRawPayload: qrSuppressed ? null : decodedQrPayload,
    qrDataUrl: qrSuppressed ? null : raw.qrDataUrl,
    qrSuppressed,
    pushNumber: raw.pushNumber,
    hasUsername: raw.hasUsername,
    hasPassword: raw.hasPassword,
    hasOtp: raw.hasOtp,
    hasNextOrSubmit: raw.hasNextOrSubmit,
    hasAccountChooser: raw.hasAccountChooser,
    ssoOptions: raw.ssoOptions,
    hasPasskeyFallback: raw.hasPasskeyFallback,
    availableAuthOptions: raw.availableAuthOptions,
    hasHeadlessRejection: raw.hasHeadlessRejection,
  };
}

/**
 * 1-try circuit breaker per sign-in wall (`profileId::origin`).
 * Prevents automated retry loops or account lockouts after a failed sign-in attempt.
 */
export class SignInCircuitBreaker {
  private readonly tripped = new Set<string>();

  private key(profileId: string, origin: string): string {
    return `${profileId}::${origin}`;
  }

  public isTripped(profileId: string, origin: string): boolean {
    return this.tripped.has(this.key(profileId, origin));
  }

  /** Atomically reserve the single automated attempt for `(profileId, origin)`. */
  public tryReserve(profileId: string, origin: string): boolean {
    const k = this.key(profileId, origin);
    if (this.tripped.has(k)) return false;
    this.tripped.add(k);
    return true;
  }

  public recordFailure(profileId: string, origin: string): void {
    this.tripped.add(this.key(profileId, origin));
  }

  public reset(profileId: string, origin?: string): void {
    if (origin) {
      this.tripped.delete(this.key(profileId, origin));
      return;
    }
    const prefix = `${profileId}::`;
    for (const k of [...this.tripped]) {
      if (k.startsWith(prefix)) {
        this.tripped.delete(k);
      }
    }
  }
}

export type AuthChallengeKind =
  | "sign_in"
  | "insert_secret"
  | "otp"
  | "qr_link"
  | "qr_opaque"
  | "phone_push"
  | "auto_launch";

export type PortalChallengeKind =
  | "otp"
  | "account_select"
  | "secret_insert"
  | "secret_select"
  | "qr_link"
  | "qr_opaque"
  | "phone_push"
  | "auto_launch";

export type AuthChallengeState =
  | "pending"
  | "approved"
  | "consumed"
  | "canceled"
  | "revoked"
  | "expired";

export interface AuthChallengeRecord {
  challengeId: string;
  clientId: string;
  profileId: string;
  origin: string;
  /** Original requesting app origin when challenge targets an IdP or multi-origin binding set. */
  requestedOrigin?: string;
  /** Process-local Page identifier binding live challenges strictly to their originating tab/popup. */
  pageId?: string;
  /** Exact URL where the challenge was observed so even same-origin navigation retires stale prompts. */
  pageUrl?: string;
  kind: AuthChallengeKind;
  portalKind: PortalChallengeKind;
  accountHandle: string | null;
  bindingFingerprint?: string | null;
  bindingFingerprints?: Record<string, string>;
  selectedHandle: string | null;
  selectedHandles?: string[];
  rememberAccount?: true;
  accounts?: VaultAccountDescriptor[];
  secretLabel?: string | null;
  vaultName?: string | null;
  qrUrl?: string | null;
  qrHost?: string | null;
  qrVetted?: boolean;
  qrDataUrl?: string | null;
  promptText?: string | null;
  challengeNumber?: string | null;
  hint?: string | null;
  status: AuthChallengeState;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_TOMBSTONE_IDS = 2048;

function defaultPortalKindFor(kind: AuthChallengeKind): PortalChallengeKind {
  switch (kind) {
    case "sign_in":
      return "account_select";
    case "insert_secret":
      return "secret_insert";
    default:
      return kind;
  }
}

/**
 * In-memory registry of live auth/secret challenges with hard-termination on cancel/revoke
 * and bounded tombstoning so terminal records never accumulate metadata in memory.
 */
export class SignInChallengeRegistry {
  private readonly challenges = new Map<string, AuthChallengeRecord>();
  private readonly tombstones = new Map<string, "canceled" | "revoked" | "consumed" | "expired">();

  private retire(challengeId: string, state: "canceled" | "revoked" | "consumed" | "expired"): void {
    this.challenges.delete(challengeId);
    this.tombstones.set(challengeId, state);
    if (this.tombstones.size > MAX_TOMBSTONE_IDS) {
      const oldest = this.tombstones.keys().next().value;
      if (oldest) this.tombstones.delete(oldest);
    }
  }

  private pruneExpired(now = Date.now()): void {
    for (const [id, rec] of this.challenges.entries()) {
      if (rec.expiresAt <= now) {
        this.retire(id, "expired");
      }
    }
  }

  public create(params: {
    clientId: string;
    profileId: string;
    origin: string;
    requestedOrigin?: string;
    pageId?: string;
    pageUrl?: string;
    kind: AuthChallengeKind;
    portalKind?: PortalChallengeKind;
    accountHandle?: string | null;
    bindingFingerprint?: string | null;
    bindingFingerprints?: Record<string, string>;
    accounts?: VaultAccountDescriptor[];
    secretLabel?: string | null;
    vaultName?: string | null;
    qrUrl?: string | null;
    qrHost?: string | null;
    qrVetted?: boolean;
    qrDataUrl?: string | null;
    promptText?: string | null;
    challengeNumber?: string | null;
    hint?: string | null;
    ttlMs?: number;
  }): AuthChallengeRecord {
    const now = Date.now();
    this.pruneExpired(now);
    const dedupable =
      params.kind === "otp" ||
      params.kind === "phone_push" ||
      params.kind === "qr_link" ||
      params.kind === "qr_opaque";
    if (dedupable) {
      for (const existing of this.challenges.values()) {
        if (
          existing.status === "pending" &&
          existing.expiresAt > now &&
          existing.clientId === params.clientId &&
          existing.profileId === params.profileId &&
          existing.origin === params.origin &&
          existing.kind === params.kind &&
          existing.pageId === params.pageId
        ) {
          existing.expiresAt = now + (params.ttlMs ?? DEFAULT_CHALLENGE_TTL_MS);
          if (params.requestedOrigin !== undefined) existing.requestedOrigin = params.requestedOrigin;
          if (params.pageUrl !== undefined) existing.pageUrl = params.pageUrl;
          if (params.qrUrl !== undefined) existing.qrUrl = params.qrUrl;
          if (params.qrHost !== undefined) existing.qrHost = params.qrHost;
          if (params.qrVetted !== undefined) existing.qrVetted = params.qrVetted;
          if (params.qrDataUrl !== undefined) existing.qrDataUrl = params.qrDataUrl;
          if (params.promptText !== undefined) existing.promptText = params.promptText;
          if (params.challengeNumber !== undefined) existing.challengeNumber = params.challengeNumber;
          if (params.hint !== undefined) existing.hint = params.hint;
          return { ...existing };
        }
      }
    }
    const record: AuthChallengeRecord = {
      challengeId: `chg_${crypto.randomBytes(12).toString("hex")}`,
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      ...(params.requestedOrigin ? { requestedOrigin: params.requestedOrigin } : {}),
      ...(params.pageId ? { pageId: params.pageId } : {}),
      ...(params.pageUrl ? { pageUrl: params.pageUrl } : {}),
      kind: params.kind,
      portalKind: params.portalKind ?? defaultPortalKindFor(params.kind),
      accountHandle: params.accountHandle ?? null,
      ...(params.bindingFingerprint !== undefined ? { bindingFingerprint: params.bindingFingerprint } : {}),
      ...(params.bindingFingerprints ? { bindingFingerprints: params.bindingFingerprints } : {}),
      selectedHandle: null,
      ...(params.accounts ? { accounts: params.accounts } : {}),
      ...(params.secretLabel !== undefined ? { secretLabel: params.secretLabel } : {}),
      ...(params.vaultName !== undefined ? { vaultName: params.vaultName } : {}),
      ...(params.qrUrl !== undefined ? { qrUrl: params.qrUrl } : {}),
      ...(params.qrHost !== undefined ? { qrHost: params.qrHost } : {}),
      ...(params.qrVetted !== undefined ? { qrVetted: params.qrVetted } : {}),
      ...(params.qrDataUrl !== undefined ? { qrDataUrl: params.qrDataUrl } : {}),
      ...(params.promptText !== undefined ? { promptText: params.promptText } : {}),
      ...(params.challengeNumber !== undefined ? { challengeNumber: params.challengeNumber } : {}),
      ...(params.hint !== undefined ? { hint: params.hint } : {}),
      status: "pending",
      createdAt: now,
      expiresAt: now + (params.ttlMs ?? DEFAULT_CHALLENGE_TTL_MS),
    };
    this.challenges.set(record.challengeId, record);
    return { ...record };
  }

  public get(challengeId: string): AuthChallengeRecord | null {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt) {
      this.retire(challengeId, "expired");
      return null;
    }
    return { ...rec };
  }

  public approve(
    challengeId: string,
    selection?: { selectedHandle?: string | null; selectedHandles?: string[]; rememberAccount?: boolean },
  ): AuthChallengeRecord | null {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt) {
      this.retire(challengeId, "expired");
      return null;
    }
    // Hard-terminated (canceled/revoked/consumed/expired) challenges cannot be approved.
    if (rec.status !== "pending") return null;

    const singular = selection?.selectedHandle?.trim() || "";
    const plural = Array.isArray(selection?.selectedHandles)
      ? selection.selectedHandles.map((h) => h.trim()).filter(Boolean)
      : null;

    // Reject conflicting singular and plural selections immediately (e.g. A + [B, A]).
    if (singular && plural && (plural.length !== 1 || plural[0] !== singular)) {
      return null;
    }
    const requestedHandles = plural ? [...new Set(plural)] : singular ? [singular] : [];

    // Bind approval strictly to original choices; reject any unknown or conflicting handle.
    if (rec.accounts && rec.accounts.length > 0) {
      const allowed = new Set(rec.accounts.map((a) => a.account_handle));
      if (requestedHandles.length > 0) {
        if (requestedHandles.some((h) => !allowed.has(h))) return null;
        if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
          return null;
        }
        rec.selectedHandles = requestedHandles;
        rec.selectedHandle = requestedHandles[0] ?? null;
      } else if (rec.accountHandle) {
        rec.selectedHandle = rec.accountHandle;
        rec.selectedHandles = [rec.accountHandle];
      } else if (rec.accounts.length > 1) {
        // Multi-choice picker requires an explicit operator selection.
        return null;
      } else {
        rec.selectedHandle = rec.accounts[0]!.account_handle;
        rec.selectedHandles = [rec.accounts[0]!.account_handle];
      }
    } else if (requestedHandles.length > 0) {
      if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
        return null;
      }
      if (!rec.accountHandle && requestedHandles.length !== 1) return null;
      rec.selectedHandles = requestedHandles;
      rec.selectedHandle = requestedHandles[0] ?? null;
    } else if (rec.accountHandle) {
      rec.selectedHandle = rec.accountHandle;
      rec.selectedHandles = [rec.accountHandle];
    }

    if (rec.selectedHandle && rec.bindingFingerprints?.[rec.selectedHandle]) {
      rec.bindingFingerprint = rec.bindingFingerprints[rec.selectedHandle];
    }

    if (
      selection?.rememberAccount === true && rec.kind === "sign_in" &&
      rec.portalKind === "account_select" && requestedHandles.length === 1 &&
      rec.selectedHandles?.length === 1 && rec.bindingFingerprint &&
      rec.accounts?.some((account) =>
        account.kind === "login" && account.account_handle === rec.selectedHandle && Boolean(account.username) &&
        account.origin === (rec.requestedOrigin ?? rec.origin))
    ) rec.rememberAccount = true;

    rec.status = "approved";
    return { ...rec };
  }

  /**
   * Hard-terminate a challenge permanently so it can never be approved, resumed, or submitted.
   */
  public listPending(): AuthChallengeRecord[] {
    const now = Date.now();
    this.pruneExpired(now);
    const active: AuthChallengeRecord[] = [];
    for (const rec of this.challenges.values()) {
      if (rec.status === "pending" && rec.expiresAt > now) {
        active.push({ ...rec });
      }
    }
    return active;
  }

  /**
   * Clear active QR / push challenges for a profile+origin once authentication succeeds.
   * When `pageId` is supplied, only retires challenges bound to that exact page (or legacy unbound ones)
   * so other tabs on the same origin keep their active prompts. Returns any distinct `requestedOrigin`
   * values retired so callers can also reset redirected sign-in circuit breakers.
   */
  public clearPassiveByOrigin(profileId: string, origin: string, pageId?: string): string[] {
    const requestedOrigins = new Set<string>();
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (
        rec.profileId === profileId &&
        rec.origin === origin &&
        (rec.kind === "qr_link" || rec.kind === "qr_opaque" || rec.kind === "phone_push") &&
        (!pageId || !rec.pageId || rec.pageId === pageId)
      ) {
        if (rec.requestedOrigin) requestedOrigins.add(rec.requestedOrigin);
        this.retire(id, "consumed");
      }
    }
    return [...requestedOrigins];
  }

  public findApproved(expected: {
    clientId: string;
    profileId: string;
    kind: AuthChallengeKind;
    origin?: string;
    expectedHandle?: string | null;
  }): AuthChallengeRecord | null {
    this.pruneExpired();
    for (const rec of this.challenges.values()) {
      const boundHandle = rec.selectedHandle ?? rec.accountHandle;
      if (
        rec.status === "approved" &&
        rec.clientId === expected.clientId &&
        rec.profileId === expected.profileId &&
        rec.kind === expected.kind &&
        (!expected.origin || rec.origin === expected.origin) &&
        (expected.expectedHandle === undefined || boundHandle === expected.expectedHandle)
      ) {
        return { ...rec };
      }
    }
    return null;
  }

  public cancel(challengeId: string): boolean {
    const tomb = this.tombstones.get(challengeId);
    if (tomb === "canceled" || tomb === "revoked") return true;
    const rec = this.challenges.get(challengeId);
    if (!rec) return false;
    this.retire(challengeId, "canceled");
    return true;
  }

  public revokeByClient(clientId: string): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.clientId === clientId) {
        this.retire(id, "revoked");
        count += 1;
      }
    }
    return count;
  }

  public revokeByProfile(profileId: string): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.profileId === profileId) {
        this.retire(id, "revoked");
        count += 1;
      }
    }
    return count;
  }

  /**
   * Invalidate live page-bound challenges when their owning tab closes or navigates
   * to a different URL (including same-origin post-auth redirects).
   */
  public invalidateByPage(
    pageId: string,
    currentUrl?: string | null,
    onRetired?: (rec: AuthChallengeRecord) => void,
  ): number {
    let count = 0;
    for (const [id, rec] of [...this.challenges.entries()]) {
      if (rec.pageId !== pageId) continue;
      if (
        rec.kind !== "otp" &&
        rec.kind !== "phone_push" &&
        rec.kind !== "qr_link" &&
        rec.kind !== "qr_opaque"
      ) {
        continue;
      }
      if (currentUrl && rec.pageUrl && rec.pageUrl === currentUrl) continue;
      onRetired?.({ ...rec });
      this.retire(id, "canceled");
      count += 1;
    }
    return count;
  }

  /**
   * Consume a live challenge atomically.
   * - `sign_in` / `insert_secret` / `auto_launch` require `status === "approved"`.
   * - `otp` accepts `status === "pending"` or `"approved"`.
   * Rejects any canceled, revoked, consumed, expired, or mismatched client/origin/handle challenge.
   */
  public consume(
    challengeId: string,
    expected: {
      clientId: string;
      profileId?: string;
      origin?: string;
      pageId?: string;
      kind: AuthChallengeKind;
      expectedHandle?: string | null;
      expectedFingerprint?: string | null;
    },
  ): { ok: true; record: AuthChallengeRecord } | { ok: false; reason: string } {
    const tomb = this.tombstones.get(challengeId);
    if (tomb === "canceled" || tomb === "revoked") {
      return { ok: false, reason: "CHALLENGE_TERMINATED" };
    }
    if (tomb === "consumed") {
      return { ok: false, reason: "CHALLENGE_ALREADY_USED" };
    }
    if (tomb === "expired") {
      return { ok: false, reason: "CHALLENGE_EXPIRED" };
    }
    const rec = this.challenges.get(challengeId);
    if (!rec) return { ok: false, reason: "CHALLENGE_NOT_FOUND" };
    if (Date.now() > rec.expiresAt) {
      this.retire(challengeId, "expired");
      return { ok: false, reason: "CHALLENGE_EXPIRED" };
    }
    if (rec.clientId !== expected.clientId) {
      return { ok: false, reason: "CHALLENGE_CLIENT_MISMATCH" };
    }
    if (expected.profileId && rec.profileId !== expected.profileId) {
      return { ok: false, reason: "CHALLENGE_PROFILE_MISMATCH" };
    }
    if (expected.origin && rec.origin !== expected.origin) {
      return { ok: false, reason: "CHALLENGE_ORIGIN_MISMATCH" };
    }
    if (expected.kind === "otp") {
      if (!rec.pageId || !expected.pageId || rec.pageId !== expected.pageId) {
        return { ok: false, reason: "CHALLENGE_TAB_MISMATCH" };
      }
    } else if (expected.pageId !== undefined && (!rec.pageId || rec.pageId !== expected.pageId)) {
      return { ok: false, reason: "CHALLENGE_TAB_MISMATCH" };
    }
    if (rec.kind !== expected.kind) {
      return { ok: false, reason: "CHALLENGE_KIND_MISMATCH" };
    }
    if (expected.kind !== "otp" && rec.status !== "approved") {
      return { ok: false, reason: "CHALLENGE_NOT_APPROVED" };
    }
    const boundHandle = rec.selectedHandle ?? rec.accountHandle;
    if (expected.expectedHandle) {
      if (expected.kind === "auto_launch") {
        if (!boundHandle || boundHandle !== expected.expectedHandle) {
          return { ok: false, reason: "CHALLENGE_HANDLE_MISMATCH" };
        }
      } else {
        const allowedHandles = rec.selectedHandles?.length
          ? rec.selectedHandles
          : boundHandle
            ? [boundHandle]
            : [];
        if (allowedHandles.length > 0 && !allowedHandles.includes(expected.expectedHandle)) {
          return { ok: false, reason: "CHALLENGE_HANDLE_MISMATCH" };
        }
      }
    }
    if (rec.bindingFingerprint && expected.expectedFingerprint !== rec.bindingFingerprint) {
      return { ok: false, reason: "CHALLENGE_BINDING_CHANGED" };
    }
    if (
      expected.expectedHandle &&
      rec.bindingFingerprints?.[expected.expectedHandle] &&
      expected.expectedFingerprint !== rec.bindingFingerprints[expected.expectedHandle]
    ) {
      return { ok: false, reason: "CHALLENGE_BINDING_CHANGED" };
    }
    const snapshot = { ...rec, status: "consumed" as const };
    this.retire(challengeId, "consumed");
    return { ok: true, record: snapshot };
  }
}

export interface HeuristicVaultReader {
  readSecret(binding: ResolvedVaultBinding): Promise<{ value?: string; locked: boolean }>;
  readTotp?(binding: ResolvedVaultBinding): Promise<string | undefined>;
}

const defaultHeuristicVaultReader: HeuristicVaultReader = {
  readSecret: (binding) => readCredentialFromProvidersWithStatus(binding.sources, binding.secretKey),
  readTotp: (binding) =>
    binding.totpKey ? readTotpFromProviders(binding.sources, binding.totpKey) : Promise.resolve(undefined),
};

/**
 * Execute an origin-bound smart heuristic sign-in on the active page.
 * Verifies exact canonical origin before reading or filling any credential,
 * supports combined and 2-step Next -> Password walls, detects blockers (CAPTCHA, Passkey,
 * QR with vetted/unvetted trust label, Push approval, OTP, vault_locked),
 * and enforces the 1-try circuit breaker per sign-in wall.
 */
export async function executeHeuristicSignIn(params: {
  page: Page;
  binding: ResolvedVaultBinding;
  expectedOrigin: string;
  takeoverUrl: string;
  clientId: string;
  profileId: string;
  challenges: SignInChallengeRegistry;
  circuitBreaker: SignInCircuitBreaker;
  vaultReader?: HeuristicVaultReader;
  onVerifiedCredentialSubmit?: () => void;
  canSurfaceOrigin?: (origin: string) => boolean;
}): Promise<AgentAuthBlockerPayload> {
  const {
    page,
    binding,
    expectedOrigin,
    takeoverUrl,
    clientId,
    profileId,
    challenges,
    circuitBreaker,
    vaultReader = defaultHeuristicVaultReader,
    canSurfaceOrigin,
  } = params;
  const pageId = getPageId(page);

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
      summary: "Active tab origin does not match the vault account origin.",
      next_action: "Navigate to the exact bound origin before calling sign_in.",
      takeover_url: takeoverUrl,
    };
  }

  if (circuitBreaker.isTripped(profileId, expectedOrigin)) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Sign-in circuit breaker tripped after 1 failed attempt on this sign-in wall.",
      next_action: "Complete sign-in manually via Take Over to reset the circuit breaker.",
      takeover_url: takeoverUrl,
    };
  }

  let wall = await detectAuthWallHeuristics(page, expectedOrigin);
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

  // Handle IdP account-chooser screens (e.g. Google /v3/signin/accountchooser) before touching the 1-try breaker.
  if (!wall.hasUsername && !wall.hasPassword && !wall.blocker && wall.hasAccountChooser) {
    const chooserClick = await page
      .evaluate(
        ({ origin, targetEmail }: { origin: string; targetEmail: string }) => {
          if (document.location.origin !== origin) return "origin_mismatch";
          const isVisible = (el: Element | null): el is HTMLElement => {
            if (!(el instanceof HTMLElement)) return false;
            if (!el.getClientRects().length) return false;
            const style = getComputedStyle(el);
            return style.visibility !== "hidden" && style.display !== "none";
          };
          const normalized = targetEmail.trim().toLowerCase();
          if (normalized) {
            const directCards = Array.from(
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
            if (directCards.length === 1) {
              directCards[0]!.click();
              return "clicked_account";
            }
            if (directCards.length > 1) {
              return "ambiguous";
            }
            // Fallback: require an exact whitespace-delimited email token match (never partial substrings like o'alice@example.com).
            const textCards = Array.from(
              document.querySelectorAll('li [role="link"],li button,[role="listitem"],[data-authuser]'),
            ).filter((el): el is HTMLElement => {
              if (!isVisible(el)) return false;
              const emailTokens = (el.textContent ?? "")
                .split(/\s+/)
                .map((tok) => tok.replace(/^[(<[]+|[\])>.,;:]+$/g, "").toLowerCase())
                .filter((tok) => tok.includes("@"));
              return emailTokens.length === 1 && emailTokens[0] === normalized;
            });
            if (textCards.length === 1) {
              textCards[0]!.click();
              return "clicked_account";
            }
            if (textCards.length > 1) {
              return "ambiguous";
            }
          }
          const useAnother = Array.from(
            document.querySelectorAll('li,[role="link"],button,a,[role="button"]'),
          ).find((el) => {
            if (!isVisible(el)) return false;
            const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
            return /^use another account$/i.test(text);
          });
          if (useAnother && useAnother instanceof HTMLElement) {
            useAnother.click();
            return "clicked_use_another";
          }
          return "none";
        },
        { origin: expectedOrigin, targetEmail: binding.username ?? "" },
      )
      .catch(() => "none");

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
          settled.originMatches &&
          !settled.hasPassword &&
          !settled.hasUsername &&
          !settled.hasOtp &&
          settled.blocker === null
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
      wall = await detectAuthWallHeuristics(page, expectedOrigin);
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
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: wall.ssoOptions?.length
        ? `No password form detected; SSO options available (${wall.ssoOptions.join(", ")}).`
        : "No compatible sign-in form fields detected on this page.",
      next_action: wall.ssoOptions?.length
        ? "Click an approved SSO option via interact or sign in via Take Over."
        : "Navigate to the sign-in form or sign in manually via Take Over.",
      takeover_url: takeoverUrl,
      ...(wall.ssoOptions?.length ? { sso_options: wall.ssoOptions } : {}),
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
        return {
          status: "qr_required",
          challenge_id: null,
          origin: expectedOrigin,
          summary: "Sensitive authenticator provisioning QR detected and withheld from remote relay.",
          next_action: "Complete authenticator setup directly on the host via Take Over.",
          takeover_url: takeoverUrl,
          qr_kind: "opaque",
          qr_payload_url: null,
          qr_trust: "unvetted",
          destination_host: null,
        };
      }
      const qrMeta = classifyQrPayload(activeWall.qrRawPayload, expectedOrigin);
      const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
      const qrChallenge = challenges.create({
        clientId,
        profileId,
        origin: expectedOrigin,
        pageId,
        pageUrl: page.url(),
        kind: isUrlQr ? "qr_link" : "qr_opaque",
        portalKind: isUrlQr ? "qr_link" : "qr_opaque",
        qrUrl: qrMeta.qr_payload_url,
        qrHost: qrMeta.destination_host ?? new URL(expectedOrigin).host,
        qrVetted: qrMeta.qr_trust === "vetted",
        qrDataUrl: activeWall.qrDataUrl ?? null,
      });
      return {
        status: "qr_required",
        challenge_id: qrChallenge.challengeId,
        origin: expectedOrigin,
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
        origin: expectedOrigin,
        pageId,
        pageUrl: page.url(),
        kind: "phone_push",
        portalKind: "phone_push",
        promptText: "Approve sign-in on your trusted device",
        challengeNumber: activeWall.pushNumber ?? null,
      });
      return {
        status: "push_approval_required",
        challenge_id: pushChallenge.challengeId,
        origin: expectedOrigin,
        summary: "Push approval required on your trusted device.",
        next_action: "Ask the operator to review the Portal challenge card and approve sign-in on their trusted device, then resume.",
        takeover_url: takeoverUrl,
        ...(activeWall.pushNumber ? { challenge_number: activeWall.pushNumber } : {}),
      };
    }
    return null;
  };

  const preBlocker = buildBlockerOutcome(wall);
  if (preBlocker) return preBlocker;

  if (wall.blocker === "otp_required") {
    // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) after reserving the 1-try breaker.
    if (binding.totpKey && vaultReader.readTotp) {
      if (!circuitBreaker.tryReserve(profileId, expectedOrigin)) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: expectedOrigin,
          summary: "Sign-in circuit breaker tripped after 1 failed attempt on this sign-in wall.",
          next_action: "Complete sign-in manually via Take Over to reset the circuit breaker.",
          takeover_url: takeoverUrl,
        };
      }
      const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
      if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
        const otpOutcome = await executeHeuristicSubmitOtp({
          page,
          expectedOrigin,
          code: vaultCode.trim(),
          takeoverUrl,
          challenges,
          clientId,
          profileId,
        });
        if (otpOutcome.status === "signed_in") {
          circuitBreaker.reset(profileId, expectedOrigin);
          return otpOutcome;
        }
        return otpOutcome;
      }
    }
    const otpChallenge = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      pageId,
      pageUrl: page.url(),
      kind: "otp",
      portalKind: "otp",
      accountHandle: binding.descriptor.account_handle,
      hint: binding.descriptor.label,
    });
    return {
      status: "otp_required",
      challenge_id: otpChallenge.challengeId,
      origin: expectedOrigin,
      summary: "One-time verification code required to complete sign-in.",
      next_action: "Have the operator respond in the Portal challenge card; never request codes in chat.",
      ...(wall.availableAuthOptions?.length ? { available_auth_options: wall.availableAuthOptions } : {}),
      takeover_url: takeoverUrl,
    };
  }

  // Atomically reserve the 1-try circuit breaker attempt BEFORE reading or filling so concurrent calls cannot double-fill.
  if (!circuitBreaker.tryReserve(profileId, expectedOrigin)) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Sign-in circuit breaker tripped after 1 failed attempt on this sign-in wall.",
      next_action: "Complete sign-in manually via Take Over to reset the circuit breaker.",
      takeover_url: takeoverUrl,
    };
  }

  // Read secret from local vault before typing; classify vault_locked without leaking stderr or burning attempt.
  const secretOutcome = await vaultReader.readSecret(binding);
  if (secretOutcome.locked) {
    circuitBreaker.reset(profileId, expectedOrigin);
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
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Could not retrieve credential from local vault.",
      next_action: "Verify vault configuration or sign in via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  const username = binding.username ?? "";
  const password = secretOutcome.value;
  const userSelector =
    binding.usernameSelector ??
    'input[autocomplete~="username" i],input[type="email"],input[name*="email" i],input[name*="user" i]';
  const passSelector =
    binding.passwordSelector ??
    'input[type="password"],input[autocomplete="current-password" i]';

  const fillAndSubmitCombined = await page.evaluate(
    ({
      origin,
      uSel,
      pSel,
      uVal,
      pVal,
      submitSel,
    }: {
      origin: string;
      uSel: string;
      pSel: string;
      uVal: string;
      pVal: string;
      submitSel?: string;
    }) => {
      if (document.location.origin !== origin) return "origin_mismatch";
      const isVisible = (el: Element): el is HTMLInputElement =>
        el instanceof HTMLInputElement &&
        !el.disabled &&
        !el.readOnly &&
        el.getClientRects().length > 0;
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
      const setNative = (el: HTMLInputElement, val: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const uEl = Array.from(document.querySelectorAll(uSel)).find(isVisible) ?? null;
      const pEl = Array.from(document.querySelectorAll(pSel)).find(isVisible) ?? null;

      const findSubmitButton = (inputEl: HTMLInputElement): HTMLElement | null => {
        if (submitSel) return document.querySelector(submitSel) as HTMLElement | null;
        return (
          inputEl.form?.querySelector('button[type="submit"],input[type="submit"]') ??
          Array.from(document.querySelectorAll("button")).find((b) => {
            if (b.disabled || !b.getClientRects().length) return false;
            return /^(next|continue|sign in|log in|submit)$/i.test((b.textContent ?? "").trim());
          }) ??
          null
        ) as HTMLElement | null;
      };

      if (uEl && pEl) {
        const btn = findSubmitButton(pEl);
        if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
        if (uVal) setNative(uEl, uVal);
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        setNative(pEl, pVal);
        if (btn) btn.click();
        return "submitted_combined";
      }
      if (uEl && !pEl) {
        const nextBtn = findSubmitButton(uEl);
        if (!sameOriginForm(uEl, nextBtn)) return "origin_mismatch";
        if (uVal) setNative(uEl, uVal);
        if (nextBtn) {
          nextBtn.click();
          return "clicked_next";
        }
        return "missing_next";
      }
      if (!uEl && pEl) {
        const btn = findSubmitButton(pEl);
        if (!sameOriginForm(pEl, btn)) return "origin_mismatch";
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        setNative(pEl, pVal);
        if (btn) btn.click();
        return "submitted_password_only";
      }
      return "no_fields";
    },
    {
      origin: expectedOrigin,
      uSel: userSelector,
      pSel: passSelector,
      uVal: username,
      pVal: password,
      submitSel: binding.nextSelector ?? binding.submitSelector,
    },
  );

  if (fillAndSubmitCombined === "clicked_next") {
    // Two-step Next -> Password wall: wait for password input and re-verify origin before typing password.
    const passVisible = await page
      .locator(passSelector)
      .first()
      .waitFor({ state: "visible", timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (!passVisible) {
      const step1Post = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
      if (step1Post?.originMatches) {
        const hasAlternatives = Boolean(step1Post.availableAuthOptions?.length);
        const step1Blocker = buildBlockerOutcome(step1Post);
        if (step1Blocker) {
          if (step1Blocker.status === "passkey_required" && hasAlternatives) {
            // No password was submitted yet; allow one follow-up sign_in after switching to a password fallback.
            circuitBreaker.reset(profileId, expectedOrigin);
          }
          return step1Blocker;
        }
        if (step1Post.hasHeadlessRejection) {
          // No password was submitted; clear the 1-try reservation so an automatic headed step-up can run once.
          circuitBreaker.reset(profileId, expectedOrigin);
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
          circuitBreaker.reset(profileId, expectedOrigin);
        }
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Two-step sign-in did not reveal a password input on the bound origin.",
        next_action: "Inspect available sign-in options or ask the operator to take over.",
        takeover_url: takeoverUrl,
        ...(step1Post?.originMatches && step1Post.availableAuthOptions?.length
          ? { available_auth_options: step1Post.availableAuthOptions } : {}),
      };
    }
    const step2Result = await page.evaluate(
      ({
        origin,
        pSel,
        pVal,
        submitSel,
      }: {
        origin: string;
        pSel: string;
        pVal: string;
        submitSel?: string;
      }) => {
        if (document.location.origin !== origin) return false;
        const pEl = Array.from(document.querySelectorAll(pSel)).find(
          (el): el is HTMLInputElement =>
            el instanceof HTMLInputElement &&
            !el.disabled &&
            !el.readOnly &&
            el.getClientRects().length > 0,
        );
        if (!pEl) return false;
        const btn = (submitSel
          ? document.querySelector(submitSel)
          : pEl.form?.querySelector('button[type="submit"],input[type="submit"]') ??
            Array.from(document.querySelectorAll("button")).find((b) => {
              if (b.disabled || !b.getClientRects().length) return false;
              return /^(next|continue|sign in|log in|submit)$/i.test((b.textContent ?? "").trim());
            })) as
          | HTMLElement
          | null;
        try {
          if (pEl.form?.action && new URL(pEl.form.action, document.baseURI).origin !== origin) {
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
        pEl.setAttribute("data-hansonhub-secret-field", "1");
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(pEl, pVal);
        else pEl.value = pVal;
        pEl.dispatchEvent(new Event("input", { bubbles: true }));
        pEl.dispatchEvent(new Event("change", { bubbles: true }));
        if (btn) btn.click();
        return true;
      },
      {
        origin: expectedOrigin,
        pSel: passSelector,
        pVal: password,
        submitSel: binding.submitSelector,
      },
    );
    if (!step2Result) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Failed to fill password on step 2 (origin changed or field unavailable).",
        next_action: "Complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
  } else if (
    fillAndSubmitCombined !== "submitted_combined" &&
    fillAndSubmitCombined !== "submitted_password_only"
  ) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary:
        fillAndSubmitCombined === "origin_mismatch"
          ? "Sign-in form action target does not match the bound origin."
          : "No compatible sign-in form fields detected on this page.",
      next_action: "Sign in manually via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  // Allow brief navigation/SPA transition after submitting credentials before inspecting postWall.
  const preSubmitUrl = page.url();
  await Promise.race([
    page.waitForURL((u) => u.href !== preSubmitUrl, { timeout: 3500 }).catch(() => undefined),
    page
      .locator(
        'input[autocomplete~="one-time-code" i],[data-push-approval],[data-challenge-number],iframe[src*="captcha" i]',
      )
      .first()
      .waitFor({ state: "visible", timeout: 3500 })
      .catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ]);

  // Post-submit verification: route QR/push/CAPTCHA/passkey/OTP blockers and only reset breaker on verified auth.
  const postWall = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
  if (!postWall) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Could not verify post-submit sign-in state; 1-try circuit breaker tripped.",
      next_action: "Verify sign-in manually via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  if (postWall.originMatches) {
    const postBlocker = buildBlockerOutcome(postWall);
    if (postBlocker) return postBlocker;
    if (postWall.blocker === "otp_required") {
      // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) when configured before escalating.
      if (binding.totpKey && vaultReader.readTotp) {
        const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
        if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
          const otpOutcome = await executeHeuristicSubmitOtp({
            page,
            expectedOrigin,
            code: vaultCode.trim(),
            takeoverUrl,
            challenges,
            clientId,
            profileId,
          });
          if (otpOutcome.status === "signed_in") {
            circuitBreaker.reset(profileId, expectedOrigin);
            return otpOutcome;
          }
          return otpOutcome;
        }
      }
      const otpChallenge = challenges.create({
        clientId,
        profileId,
        origin: expectedOrigin,
        pageId,
        pageUrl: page.url(),
        kind: "otp",
        portalKind: "otp",
        accountHandle: binding.descriptor.account_handle,
        hint: binding.descriptor.label,
      });
      return {
        status: "otp_required",
        challenge_id: otpChallenge.challengeId,
        origin: expectedOrigin,
        summary: "Credentials submitted; one-time code required to finish sign-in.",
        next_action: "Have the operator respond in the Portal challenge card; never request codes in chat.",
        ...(postWall.availableAuthOptions?.length ? { available_auth_options: postWall.availableAuthOptions } : {}),
        takeover_url: takeoverUrl,
      };
    }
    if (postWall.hasPassword || postWall.hasUsername) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Sign-in did not clear the login wall; 1-try circuit breaker tripped.",
        next_action: "Complete sign-in manually via Take Over.",
        takeover_url: takeoverUrl,
      };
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
      settledWall.hasPassword ||
      settledWall.hasUsername ||
      settledWall.hasOtp ||
      settledWall.blocker !== null
    ) {
      if (
        settledWall &&
        settledOrigin &&
        settledWall.originMatches &&
        settledOrigin.startsWith("https://") &&
        (!canSurfaceOrigin || canSurfaceOrigin(settledOrigin))
      ) {
        if (settledWall.blocker === "qr_required") {
          if (settledWall.qrSuppressed) {
            return {
              status: "qr_required",
              challenge_id: null,
              origin: settledOrigin,
              summary: "Sensitive authenticator provisioning QR detected and withheld from remote relay.",
              next_action: "Complete authenticator setup directly on the host via Take Over.",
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
          });
          return {
            status: "push_approval_required",
            challenge_id: pushChallenge.challengeId,
            origin: settledOrigin,
            summary: "Push approval required on your trusted device.",
            next_action: "Ask the operator to approve on their device via the Portal challenge card.",
            takeover_url: takeoverUrl,
            ...(settledWall.pushNumber ? { challenge_number: settledWall.pushNumber } : {}),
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
            hint: binding.descriptor.label,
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
        summary: "Sign-in redirected to an unverified or still-gated page; 1-try circuit breaker tripped.",
        next_action: "Complete sign-in manually via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
  }

  // Only learn after a direct credential submit and positive same-site identity evidence.
  if (params.onVerifiedCredentialSubmit && postWall.originMatches && binding.username) {
    const verified = await page.evaluate(({ origin, username }) => {
      if (location.origin !== origin) return false;
      const normalize = (value: string) => value.trim().toLowerCase();
      const visible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === "visible";
      };
      const target = normalize(username);
      let hasIdentity = false;
      let hasSignOut = false;
      for (const element of Array.from(document.querySelectorAll("a,button,[role=button],[aria-label],span")).slice(0, 2000)) {
        if (!visible(element)) continue;
        const label = normalize(element.getAttribute("aria-label") ?? element.textContent ?? "");
        if (label === target) hasIdentity = true;
        if (
          element.matches("a,button,[role=button]") && /^(sign out|log out|logout)$/.test(label) &&
          (!(element instanceof HTMLAnchorElement) || new URL(element.href).origin === origin)
        ) hasSignOut = true;
        if (hasIdentity && hasSignOut) return true;
      }
      return false;
    }, { origin: expectedOrigin, username: binding.username }).catch(() => false);
    if (verified) params.onVerifiedCredentialSubmit();
  }

  circuitBreaker.reset(profileId, expectedOrigin);
  return {
    status: "signed_in",
    challenge_id: null,
    origin: expectedOrigin,
    summary: `Signed in on ${expectedOrigin} using ${binding.descriptor.label}.`,
    next_action: "Continue browsing on this profile.",
    takeover_url: takeoverUrl,
  };
}

/**
 * Insert an origin-bound secret into a matching input without ever exposing the raw secret value.
 */
export async function executeHeuristicInsertSecret(params: {
  page: Page;
  binding: ResolvedVaultBinding;
  expectedOrigin: string;
  takeoverUrl: string;
  vaultReader?: HeuristicVaultReader;
  /** Recheck device-local plugin authorization around asynchronous provider work. */
  authorize?: () => boolean;
}): Promise<AgentAuthBlockerPayload> {
  const {
    page,
    binding,
    expectedOrigin,
    takeoverUrl,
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
  const secretOutcome = await vaultReader.readSecret(binding);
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

  const targetSelector =
    binding.selector ?? 'input[type="password"],input[autocomplete="current-password" i]';
  const inserted = await page.evaluate(
    ({ origin, sel, val }: { origin: string; sel: string; val: string }) => {
      if (document.location.origin !== origin) return false;
      const el = Array.from(document.querySelectorAll(sel)).find(
        (node): node is HTMLInputElement | HTMLTextAreaElement =>
          (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
          !node.disabled &&
          !node.readOnly &&
          node.getClientRects().length > 0,
      );
      if (!el) return false;
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, val);
      else el.value = val;
      // Mark field for redaction across read_page and screenshot until cleared.
      el.setAttribute("data-hansonhub-secret-field", "1");
      if (el instanceof HTMLInputElement && el.type !== "password") {
        (el.style as CSSStyleDeclaration & { webkitTextSecurity?: string }).webkitTextSecurity = "disc";
      }
      el.addEventListener("input", () => {
        if (!el.value) {
          el.removeAttribute("data-hansonhub-secret-field");
        }
      });
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    { origin: expectedOrigin, sel: targetSelector, val: secretOutcome.value },
  );

  if (!inserted) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "No matching visible secret input found on the bound origin.",
      next_action: "Focus or open the target form, or enter the secret via Take Over.",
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
  code: string;
  takeoverUrl: string;
  challenges?: SignInChallengeRegistry;
  clientId?: string;
  profileId?: string;
}): Promise<AgentAuthBlockerPayload> {
  const { page, expectedOrigin, code, takeoverUrl, challenges, clientId, profileId } = params;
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

  const filled = await page.evaluate(
    ({ origin, otp, otpSel }: { origin: string; otp: string; otpSel: string }) => {
      if (document.location.origin !== origin) return false;
      const otpInput = Array.from(document.querySelectorAll(otpSel)).find(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement &&
          !el.disabled &&
          !el.readOnly &&
          el.getClientRects().length > 0,
      );
      if (!otpInput) return false;
      const btn = (otpInput.form?.querySelector('button[type="submit"],input[type="submit"]') ??
        Array.from(document.querySelectorAll("button")).find((b) =>
          /^(verify|submit|continue|sign in)$/i.test((b.textContent ?? "").trim()),
        )) as HTMLElement | null;
      try {
        if (otpInput.form?.action && new URL(otpInput.form.action, document.baseURI).origin !== origin) {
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
      // Mark OTP input as sensitive before filling so read_page and screenshots redact/mask it.
      otpInput.setAttribute("data-hansonhub-secret-field", "1");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(otpInput, otp);
      else otpInput.value = otp;
      otpInput.dispatchEvent(new Event("input", { bubbles: true }));
      otpInput.dispatchEvent(new Event("change", { bubbles: true }));
      if (btn) btn.click();
      return true;
    },
    { origin: expectedOrigin, otp: cleaned, otpSel: OTP_INPUT_SELECTOR },
  );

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
    await page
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
      }, expectedOrigin)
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

/**
 * Detect and surface an active in-page OTP, QR, or phone-push challenge into the
 * operator's Portal challenge registry (deduplicated per client/profile/origin/kind).
 * Returns ONLY a non-secret summary suitable for agent responses — raw QR URLs and
 * push challenge numbers stay strictly on the Portal surface.
 */
export async function detectAndSurfaceActiveChallenge(params: {
  page: Page;
  expectedOrigin: string;
  clientId: string;
  profileId: string;
  challenges: SignInChallengeRegistry;
  requestedOrigin?: string;
}): Promise<{
  id: string;
  kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
  status: "otp_required" | "push_approval_required" | "qr_required";
} | null> {
  const { page, expectedOrigin, clientId, profileId, challenges, requestedOrigin } = params;
  if (!expectedOrigin.startsWith("https://")) return null;
  const wall = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
  if (!wall || !wall.originMatches) return null;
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
    return { id: rec.challengeId, kind, status: "qr_required" };
  }

  if (wall.blocker === "push_approval_required") {
    const rec = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      ...(requestedOrigin ? { requestedOrigin } : {}),
      pageId,
      pageUrl,
      kind: "phone_push",
      portalKind: "phone_push",
      promptText: "Approve sign-in on your trusted device",
      challengeNumber: wall.pushNumber ?? null,
    });
    return { id: rec.challengeId, kind: "phone_push", status: "push_approval_required" };
  }

  if (wall.blocker === "otp_required" || wall.hasOtp) {
    const rec = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      ...(requestedOrigin ? { requestedOrigin } : {}),
      pageId,
      pageUrl,
      kind: "otp",
      portalKind: "otp",
      hint: new URL(expectedOrigin).host,
    });
    return { id: rec.challengeId, kind: "otp", status: "otp_required" };
  }

  return null;
}
