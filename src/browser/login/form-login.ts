import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { z } from "zod";
import { parseCanonicalOrigin } from "../../contracts";
import {
  buildVaultSubprocessEnv,
  mappedAccount,
  parseLoginSecretValue,
  readCredential,
  readCredentialFromProviders,
  readTotpCode,
  readTotpFromProviders,
} from "../credential-provider";
import {
  OTP_INPUT_SELECTOR,
  PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
  hasTrustedAuthFrameRule,
  waitForTrustedAuthFrame,
  type AuthEvalTarget,
  type ResolvedTrustedAuthFrame,
} from "./trusted-frames";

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
    if (parseCanonicalOrigin(page.url()) !== origin) return false;

    const topHasUnconfiguredOtp =
      !site.totpKey && (await page.locator(DEFAULT_TOTP_SELECTOR).count()) > 0;
    if (
      topHasUnconfiguredOtp ||
      (await page.locator(CHALLENGE_SELECTOR).count()) > 0
    ) {
      return false;
    }

    // Only wait for an allowlisted first-party auth iframe (e.g. idmsa.apple.com) when the parent
    // host has an explicit rule and top-level has no matching login input yet.
    let resolvedFrame: ResolvedTrustedAuthFrame | null = null;
    if (hasTrustedAuthFrameRule(origin)) {
      const topHasLoginField =
        (await page.locator(`${site.usernameSelector},${site.passwordSelector}`).count().catch(() => 0)) > 0;
      if (!topHasLoginField) {
        resolvedFrame = await waitForTrustedAuthFrame(page, origin);
      }
    }
    const authTarget: AuthEvalTarget = resolvedFrame?.frame ?? page;
    const targetOrigin = resolvedFrame?.origin ?? origin;

    if (
      (!site.totpKey && (await authTarget.locator(OTP_INPUT_SELECTOR).count().catch(() => 0)) > 0) ||
      (await authTarget.locator(CHALLENGE_SELECTOR).count().catch(() => 0)) > 0
    ) {
      return false;
    }

    const rawUsername = "username" in site ? site.username : await vault.read(site, site.usernameKey);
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
    const fields = { origin: targetOrigin, user: site.usernameSelector, pass: site.passwordSelector, username: rawUsername };
    const doc = await authTarget.evaluateHandle(() => document);
    try {
      if (await doc.evaluate(applyCombined, fields)) {
        const rawPassword = await vault.read(site, site.passwordKey);
        const parsedCred = parseLoginSecretValue(rawPassword, rawUsername);
        filled = !!parsedCred.password && (await doc.evaluate(applyCombined, {
          ...fields,
          username: parsedCred.username ?? rawUsername,
          password: parsedCred.password,
        }));
        activeFormDoc = doc;
      } else {
        // 2-step login wall (Yahoo, Microsoft, Okta, Apple idmsa): only proceed on a genuine username-only stage (no visible password input).
        const isUsernameOnlyStage = await doc.evaluate(
          (document: Document, passSel: string) =>
            Array.from(document.querySelectorAll(passSel + ',input[type="password"]')).every((el) => !el.getClientRects().length),
          site.passwordSelector,
        );
        if (!isUsernameOnlyStage) return false;
        const filledUser = await doc.evaluate(fillSingleInput, {
          origin: targetOrigin,
          selector: site.usernameSelector,
          value: rawUsername,
        });
        if (!filledUser) return false;
        const nextSel = site.nextSelector ?? site.submitSelector ?? DEFAULT_NEXT_SELECTOR;
        if (
          !(await validateAndClickSubmit(doc, {
            origin: targetOrigin,
            inputSelector: site.usernameSelector,
            submitSelector: nextSel,
            usernameOnly: true,
          }))
        ) {
          return false;
        }
        // Handle optional Apple passkey interstitial ("Continue with Password") before waiting for password input.
        const waitForPassOrFallback = async (): Promise<boolean> => {
          const direct = await authTarget
            .locator(site.passwordSelector)
            .first()
            .waitFor({ state: "visible", timeout: 4000 })
            .then(() => true)
            .catch(() => false);
          if (direct) return true;
          if (parseCanonicalOrigin(page.url()) !== origin) return false;
          const clickedFallback = await authTarget
            .evaluate(
              ({ expectedOrigin, fallbackSource }: { expectedOrigin: string; fallbackSource: string }) => {
                if (document.location.origin !== expectedOrigin) return false;
                const re = new RegExp(fallbackSource, "i");
                const directBtn = document.querySelector("#continue-password");
                const candidates = [
                  ...(directBtn ? [directBtn] : []),
                  ...Array.from(document.querySelectorAll('button,a,[role="button"]')),
                ];
                const btn = candidates.find((el): el is HTMLElement => {
                  if (!(el instanceof HTMLElement) || !el.getClientRects().length) return false;
                  if (el.matches(':disabled,[aria-disabled="true"]')) return false;
                  if (el.id === "continue-password") return true;
                  const txt = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
                  return re.test(txt);
                });
                if (!btn) return false;
                btn.click();
                return true;
              },
              { expectedOrigin: targetOrigin, fallbackSource: PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE },
            )
            .catch(() => false);
          if (!clickedFallback) return false;
          return authTarget
            .locator(site.passwordSelector)
            .first()
            .waitFor({ state: "visible", timeout: 5000 })
            .then(() => true)
            .catch(() => false);
        };
        if (!(await waitForPassOrFallback())) return false;
        if (parseCanonicalOrigin(page.url()) !== origin) return false;
        const passDoc = await authTarget.evaluateHandle(() => document);
        try {
          const canFillPass = await passDoc.evaluate(fillSingleInput, {
            origin: targetOrigin,
            selector: site.passwordSelector,
            requireType: "password",
          });
          if (!canFillPass) {
            await passDoc.dispose().catch(() => {});
            return false;
          }
          const rawPassword = await vault.read(site, site.passwordKey);
          const parsedCred = parseLoginSecretValue(rawPassword, rawUsername);
          filled = !!parsedCred.password && (await passDoc.evaluate(fillSingleInput, {
            origin: targetOrigin,
            selector: site.passwordSelector,
            value: parsedCred.password,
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
          origin: targetOrigin,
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
      const otpField = authTarget.locator(otpSelector).first();
      const otpVisible = await otpField
        .waitFor({ state: "visible", timeout: 2000 })
        .then(() => true)
        .catch(() => false);
      if (otpVisible && parseCanonicalOrigin(page.url()) === origin) {
        const otpDoc = await authTarget.evaluateHandle(() => document);
        try {
          const canFillOtp = await otpDoc.evaluate(fillSingleInput, {
            origin: targetOrigin,
            selector: otpSelector,
            allowOtp: true,
          });
          if (!canFillOtp) return false;
          const code = await vault.readTotp(site, site.totpKey);
          if (!code || !/^\d{6,8}$/.test(code)) return false;
          const otpFilled = await otpDoc.evaluate(fillSingleInput, {
            origin: targetOrigin,
            selector: otpSelector,
            value: code,
            allowOtp: true,
          });
          if (!otpFilled) return false;
          if (
            !(await validateAndClickSubmit(otpDoc, {
              origin: targetOrigin,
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
      await authTarget
        .evaluate((expectedOrigin: string) => {
          if (document.location.origin !== expectedOrigin) return;
          const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          for (const el of Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))) {
            if (el instanceof HTMLInputElement) {
              if (setVal) setVal.call(el, "");
              else el.value = "";
            }
          }
        }, targetOrigin)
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

