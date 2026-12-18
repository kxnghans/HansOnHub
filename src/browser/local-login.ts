import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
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
  mappedAccount,
  readCredential,
  readCredentialFromProviders,
  readTotpCode,
  readCredentialFromProvidersWithStatus,
  readTotpFromProviders,
  type ResolvedVaultBinding,
} from "./credential-provider";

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
      { timeout: 8000, windowsHide: true, maxBuffer: 8192 },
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

    return verifiedAccount(page, site, vault);
  } catch {
    return false;
  }
}

// ============================================================================
// beta.13 Origin-Bound Agent Secrets, Smart Heuristic Form Detector,
// QR Trust Classification, 1-Try Circuit Breaker, & Challenge Registry
// ============================================================================

const VETTED_QR_IDP_HOSTS = new Set([
  "accounts.google.com",
  "login.microsoftonline.com",
  "login.live.com",
  "github.com",
  "appleid.apple.com",
  "idmsa.apple.com",
  "login.yahoo.com",
  "discord.com",
  "slack.com",
  "okta.com",
  "auth0.com",
  "duo.com",
  "duosecurity.com",
]);

const VETTED_QR_SUFFIXES = [".okta.com", ".auth0.com", ".duosecurity.com"];

function isVettedQrHost(destinationHost: string, pageOrigin: string): boolean {
  const host = destinationHost.trim().toLowerCase();
  if (!host) return false;
  try {
    const pageHost = new URL(pageOrigin).hostname.toLowerCase();
    if (host === pageHost) return true;
  } catch {
    // Ignore malformed pageOrigin.
  }
  if (VETTED_QR_IDP_HOSTS.has(host)) return true;
  return VETTED_QR_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Classify a QR sign-in payload without ever blocking unvetted links.
 * Unvetted QR URLs are explicitly labeled `qr_trust: "unvetted"` with `destination_host` visible.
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
        return {
          qr_kind: "url",
          qr_payload_url: trimmed,
          qr_trust: isVettedQrHost(destinationHost, pageOrigin) ? "vetted" : "unvetted",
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
  hasUsername: boolean;
  hasPassword: boolean;
  hasOtp: boolean;
  hasNextOrSubmit: boolean;
}

/**
 * Smart heuristic detector for login walls, two-step Next -> Password flows,
 * OTP inputs, CAPTCHA, Passkey/WebAuthn, Push approval, and QR sign-in challenges.
 */
export async function detectAuthWallHeuristics(
  page: Page,
  expectedOrigin: string,
): Promise<DetectedAuthWall> {
  return page.evaluate((origin: string): DetectedAuthWall => {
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
    ).some(isVisible);

    const qrEl = Array.from(
      document.querySelectorAll(
        '[data-qr-url],[data-qr-payload],img[alt*="qr" i],canvas[aria-label*="qr" i],svg[aria-label*="qr" i]',
      ),
    ).find(isVisible);
    const qrRawPayload = qrEl
      ? qrEl.getAttribute("data-qr-url") ||
        qrEl.getAttribute("data-qr-payload") ||
        qrEl.closest("a")?.getAttribute("href") ||
        null
      : null;

    const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
    const hasPush =
      Array.from(document.querySelectorAll("[data-push-approval]")).some(isVisible) ||
      /approve\s+(?:this\s+)?sign[\s-]?in\s+on\s+your|check\s+your\s+(?:phone|authenticator\s+app)\s+to\s+approve|push\s+notification\s+sent/i.test(
        bodyText,
      );

    const hasOtp = Array.from(
      document.querySelectorAll(
        'input[autocomplete~="one-time-code" i],input[name*="otp" i],input[name*="totp" i],input[inputmode="numeric"][maxlength="6"]',
      ),
    ).some(isVisible);

    const hasUsername = Array.from(
      document.querySelectorAll(
        'input[autocomplete~="username" i],input[type="email"],input[name*="email" i],input[name*="user" i]',
      ),
    ).some((el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly);

    const hasPassword = Array.from(
      document.querySelectorAll('input[type="password"],input[autocomplete="current-password" i]'),
    ).some((el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly);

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

    const blocker = hasCaptcha
      ? "captcha_required"
      : hasPasskey
        ? "passkey_required"
        : qrEl
          ? "qr_required"
          : hasPush
            ? "push_approval_required"
            : hasOtp && !hasPassword
              ? "otp_required"
              : null;

    return {
      originMatches: true,
      blocker,
      qrRawPayload,
      hasUsername,
      hasPassword,
      hasOtp,
      hasNextOrSubmit,
    };
  }, expectedOrigin);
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
  kind: AuthChallengeKind;
  portalKind: PortalChallengeKind;
  accountHandle: string | null;
  selectedHandle: string | null;
  accounts?: VaultAccountDescriptor[];
  secretLabel?: string | null;
  vaultName?: string | null;
  qrUrl?: string | null;
  qrHost?: string | null;
  qrVetted?: boolean;
  promptText?: string | null;
  challengeNumber?: string | null;
  hint?: string | null;
  status: AuthChallengeState;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_CHALLENGE_TTL_MS = 5 * 60 * 1000;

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
 * In-memory registry of live auth/secret challenges with hard-termination on cancel/revoke.
 * Once canceled, revoked, consumed, or expired, a challenge can NEVER be resumed or replayed.
 */
export class SignInChallengeRegistry {
  private readonly challenges = new Map<string, AuthChallengeRecord>();

  public create(params: {
    clientId: string;
    profileId: string;
    origin: string;
    kind: AuthChallengeKind;
    portalKind?: PortalChallengeKind;
    accountHandle?: string | null;
    accounts?: VaultAccountDescriptor[];
    secretLabel?: string | null;
    vaultName?: string | null;
    qrUrl?: string | null;
    qrHost?: string | null;
    qrVetted?: boolean;
    promptText?: string | null;
    challengeNumber?: string | null;
    hint?: string | null;
    ttlMs?: number;
  }): AuthChallengeRecord {
    const now = Date.now();
    const record: AuthChallengeRecord = {
      challengeId: `chg_${crypto.randomBytes(12).toString("hex")}`,
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      kind: params.kind,
      portalKind: params.portalKind ?? defaultPortalKindFor(params.kind),
      accountHandle: params.accountHandle ?? null,
      selectedHandle: null,
      ...(params.accounts ? { accounts: params.accounts } : {}),
      ...(params.secretLabel !== undefined ? { secretLabel: params.secretLabel } : {}),
      ...(params.vaultName !== undefined ? { vaultName: params.vaultName } : {}),
      ...(params.qrUrl !== undefined ? { qrUrl: params.qrUrl } : {}),
      ...(params.qrHost !== undefined ? { qrHost: params.qrHost } : {}),
      ...(params.qrVetted !== undefined ? { qrVetted: params.qrVetted } : {}),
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
    if ((rec.status === "pending" || rec.status === "approved") && Date.now() > rec.expiresAt) {
      rec.status = "expired";
    }
    return { ...rec };
  }

  public approve(
    challengeId: string,
    selection?: { selectedHandle?: string | null },
  ): AuthChallengeRecord | null {
    const rec = this.challenges.get(challengeId);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt && rec.status === "pending") {
      rec.status = "expired";
      return null;
    }
    // Hard-terminated (canceled/revoked/consumed/expired) challenges cannot be approved.
    if (rec.status !== "pending") return null;
    if (selection?.selectedHandle) {
      rec.selectedHandle = selection.selectedHandle;
    }
    rec.status = "approved";
    return { ...rec };
  }

  /**
   * Hard-terminate a challenge permanently so it can never be approved, resumed, or submitted.
   */
  public listPending(): AuthChallengeRecord[] {
    const now = Date.now();
    const active: AuthChallengeRecord[] = [];
    for (const rec of this.challenges.values()) {
      if (rec.status === "pending" && rec.expiresAt > now) {
        active.push({ ...rec });
      }
    }
    return active;
  }

  public cancel(challengeId: string): boolean {
    const rec = this.challenges.get(challengeId);
    if (!rec) return false;
    if (rec.status === "canceled" || rec.status === "revoked") return true;
    rec.status = "canceled";
    return true;
  }

  public revokeByClient(clientId: string): number {
    let count = 0;
    for (const rec of this.challenges.values()) {
      if (rec.clientId === clientId && (rec.status === "pending" || rec.status === "approved")) {
        rec.status = "revoked";
        count += 1;
      }
    }
    return count;
  }

  public revokeByProfile(profileId: string): number {
    let count = 0;
    for (const rec of this.challenges.values()) {
      if (rec.profileId === profileId && (rec.status === "pending" || rec.status === "approved")) {
        rec.status = "revoked";
        count += 1;
      }
    }
    return count;
  }

  /**
   * Consume a live challenge atomically.
   * - `sign_in` / `insert_secret` require `status === "approved"`.
   * - `otp` accepts `status === "pending"` or `"approved"`.
   * Rejects any canceled, revoked, consumed, expired, or mismatched client/origin challenge.
   */
  public consume(
    challengeId: string,
    expected: { clientId: string; profileId?: string; origin?: string; kind: AuthChallengeKind },
  ): { ok: true; record: AuthChallengeRecord } | { ok: false; reason: string } {
    const rec = this.challenges.get(challengeId);
    if (!rec) return { ok: false, reason: "CHALLENGE_NOT_FOUND" };
    if ((rec.status === "pending" || rec.status === "approved") && Date.now() > rec.expiresAt) {
      rec.status = "expired";
    }
    if (rec.status === "canceled" || rec.status === "revoked") {
      return { ok: false, reason: "CHALLENGE_TERMINATED" };
    }
    if (rec.status === "consumed") {
      return { ok: false, reason: "CHALLENGE_ALREADY_USED" };
    }
    if (rec.status === "expired") {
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
    if (rec.kind !== expected.kind) {
      return { ok: false, reason: "CHALLENGE_KIND_MISMATCH" };
    }
    if (expected.kind !== "otp" && rec.status !== "approved") {
      return { ok: false, reason: "CHALLENGE_NOT_APPROVED" };
    }
    rec.status = "consumed";
    return { ok: true, record: { ...rec } };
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

  const wall = await detectAuthWallHeuristics(page, expectedOrigin);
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

  if (wall.blocker === "captcha_required") {
    return {
      status: "captcha_required",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "CAPTCHA challenge detected on sign-in wall.",
      next_action: "Complete the CAPTCHA via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  if (wall.blocker === "passkey_required") {
    return {
      status: "passkey_required",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Passkey / WebAuthn prompt detected on sign-in wall.",
      next_action: "Complete the passkey verification on device via Take Over.",
      takeover_url: takeoverUrl,
    };
  }
  if (wall.blocker === "qr_required") {
    const qrMeta = classifyQrPayload(wall.qrRawPayload, expectedOrigin);
    const isUrlQr = qrMeta.qr_kind === "url" && Boolean(qrMeta.qr_payload_url);
    const qrChallenge = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      kind: isUrlQr ? "qr_link" : "qr_opaque",
      portalKind: isUrlQr ? "qr_link" : "qr_opaque",
      qrUrl: qrMeta.qr_payload_url,
      qrHost: qrMeta.destination_host ?? new URL(expectedOrigin).host,
      qrVetted: qrMeta.qr_trust === "vetted",
    });
    return {
      status: "qr_required",
      challenge_id: qrChallenge.challengeId,
      origin: expectedOrigin,
      summary:
        qrMeta.qr_kind === "url" && qrMeta.destination_host
          ? `QR sign-in detected (${qrMeta.qr_trust} host: ${qrMeta.destination_host}).`
          : "Opaque QR sign-in challenge detected.",
      next_action: "Scan the QR code via Take Over.",
      takeover_url: takeoverUrl,
      ...qrMeta,
    };
  }
  if (wall.blocker === "push_approval_required") {
    const pushChallenge = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
      kind: "phone_push",
      portalKind: "phone_push",
      promptText: "Approve sign-in on your trusted device",
    });
    return {
      status: "push_approval_required",
      challenge_id: pushChallenge.challengeId,
      origin: expectedOrigin,
      summary: "Push approval required on your trusted device.",
      next_action: "Approve the push notification on your device, then resume.",
      takeover_url: takeoverUrl,
    };
  }
  if (wall.blocker === "otp_required") {
    // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) when configured before escalating.
    if (binding.totpKey && vaultReader.readTotp) {
      const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
      if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
        const otpOutcome = await executeHeuristicSubmitOtp({
          page,
          expectedOrigin,
          code: vaultCode.trim(),
          takeoverUrl,
        });
        if (otpOutcome.status === "signed_in") {
          circuitBreaker.reset(profileId, expectedOrigin);
          return otpOutcome;
        }
      }
    }
    const otpChallenge = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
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
      next_action: "Call submit_otp with challenge_id and the verification code, or use Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  // Read secret from local vault before typing; classify vault_locked without leaking stderr.
  const secretOutcome = await vaultReader.readSecret(binding);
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
    circuitBreaker.recordFailure(profileId, expectedOrigin);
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
      const setNative = (el: HTMLInputElement, val: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const uEl = Array.from(document.querySelectorAll(uSel)).find(isVisible) ?? null;
      const pEl = Array.from(document.querySelectorAll(pSel)).find(isVisible) ?? null;

      if (uEl && pEl) {
        if (uVal) setNative(uEl, uVal);
        setNative(pEl, pVal);
        const btn = (submitSel
          ? document.querySelector(submitSel)
          : pEl.form?.querySelector('button[type="submit"],input[type="submit"]')) as
          | HTMLElement
          | null;
        if (btn) btn.click();
        return "submitted_combined";
      }
      if (uEl && !pEl) {
        if (uVal) setNative(uEl, uVal);
        const nextBtn = (submitSel
          ? document.querySelector(submitSel)
          : uEl.form?.querySelector('button[type="submit"],input[type="submit"]') ??
            Array.from(document.querySelectorAll("button")).find((b) =>
              /^(next|continue)$/i.test((b.textContent ?? "").trim()),
            )) as HTMLElement | null;
        if (nextBtn) {
          nextBtn.click();
          return "clicked_next";
        }
        return "missing_next";
      }
      if (!uEl && pEl) {
        setNative(pEl, pVal);
        const btn = (submitSel
          ? document.querySelector(submitSel)
          : pEl.form?.querySelector('button[type="submit"],input[type="submit"]')) as
          | HTMLElement
          | null;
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
      circuitBreaker.recordFailure(profileId, expectedOrigin);
      return {
        status: "blocked",
        challenge_id: null,
        origin: expectedOrigin,
        summary: "Two-step sign-in did not reveal a password input on the bound origin.",
        next_action: "Complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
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
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(pEl, pVal);
        else pEl.value = pVal;
        pEl.dispatchEvent(new Event("input", { bubbles: true }));
        pEl.dispatchEvent(new Event("change", { bubbles: true }));
        const btn = (submitSel
          ? document.querySelector(submitSel)
          : pEl.form?.querySelector('button[type="submit"],input[type="submit"]')) as
          | HTMLElement
          | null;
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
      circuitBreaker.recordFailure(profileId, expectedOrigin);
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
    circuitBreaker.recordFailure(profileId, expectedOrigin);
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "No compatible sign-in form fields detected on this page.",
      next_action: "Sign in manually via Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  // Post-submit check for OTP / MFA step on the same origin.
  const postWall = await detectAuthWallHeuristics(page, expectedOrigin).catch(() => null);
  if (postWall?.originMatches && postWall.blocker === "otp_required") {
    // Auto-fill local vault TOTP (`op --otp`, `bw get totp`, `keepassxc-cli -t`) when configured before escalating.
    if (binding.totpKey && vaultReader.readTotp) {
      const vaultCode = await vaultReader.readTotp(binding).catch(() => undefined);
      if (vaultCode && /^\d{6,8}$/.test(vaultCode.trim())) {
        const otpOutcome = await executeHeuristicSubmitOtp({
          page,
          expectedOrigin,
          code: vaultCode.trim(),
          takeoverUrl,
        });
        if (otpOutcome.status === "signed_in") {
          circuitBreaker.reset(profileId, expectedOrigin);
          return otpOutcome;
        }
      }
    }
    const otpChallenge = challenges.create({
      clientId,
      profileId,
      origin: expectedOrigin,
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
      next_action: "Call submit_otp with challenge_id and the 6-8 digit code.",
      takeover_url: takeoverUrl,
    };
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

  const secretOutcome = await vaultReader.readSecret(binding);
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
}): Promise<AgentAuthBlockerPayload> {
  const { page, expectedOrigin, code, takeoverUrl } = params;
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
  if (!pageOrigin || pageOrigin !== expectedOrigin) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "Active tab origin does not match the OTP challenge origin.",
      next_action: "Return to the sign-in origin or use Take Over.",
      takeover_url: takeoverUrl,
    };
  }

  const filled = await page.evaluate(
    ({ origin, otp }: { origin: string; otp: string }) => {
      if (document.location.origin !== origin) return false;
      const otpInput = Array.from(
        document.querySelectorAll(
          'input[autocomplete~="one-time-code" i],input[name*="otp" i],input[name*="totp" i],input[inputmode="numeric"][maxlength="6"]',
        ),
      ).find(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement &&
          !el.disabled &&
          !el.readOnly &&
          el.getClientRects().length > 0,
      );
      if (!otpInput) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(otpInput, otp);
      else otpInput.value = otp;
      otpInput.dispatchEvent(new Event("input", { bubbles: true }));
      otpInput.dispatchEvent(new Event("change", { bubbles: true }));
      const btn = (otpInput.form?.querySelector('button[type="submit"],input[type="submit"]') ??
        Array.from(document.querySelectorAll("button")).find((b) =>
          /^(verify|submit|continue|sign in)$/i.test((b.textContent ?? "").trim()),
        )) as HTMLElement | null;
      if (btn) btn.click();
      return true;
    },
    { origin: expectedOrigin, otp: cleaned },
  );

  if (!filled) {
    return {
      status: "blocked",
      challenge_id: null,
      origin: expectedOrigin,
      summary: "No visible OTP input field found on the challenge origin.",
      next_action: "Complete verification via Take Over.",
      takeover_url: takeoverUrl,
    };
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
