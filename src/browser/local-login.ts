import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { z } from "zod";
import { parseCanonicalOrigin } from "../contracts";
import { mappedAccount, readCredential } from "./credential-provider";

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
    submitSelector: z.string().min(1).optional(),
    unattended: z.boolean().default(false),
  })
  .strict();
type FormBinding = Extract<NonNullable<ReturnType<typeof mappedAccount>>, { flow: "form" }>;
type Site = z.infer<typeof pilot> | (FormBinding & {
  unattended: false; submitSelector?: never; usernameKey: string;
});
export interface LocalVault {
  read(site: Site, key: string): Promise<string>;
}

export function loginSite(home: string, profile: string, origin?: string) {
  if (!origin?.startsWith("https://")) return;
  const mapped = mappedAccount(home, profile, origin);
  if (mapped?.flow === "form") {
    return { ...mapped, unattended: false as const, usernameKey: "" };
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
      if (key === site.usernameKey) return site.username;
      const password = await readCredential(site.source, site.passwordKey);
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
};

export async function verifiedAccount(page: Page, site: Site, vault: LocalVault = localVault) {
  try {
    const username = await vault.read(site, site.usernameKey);
    const current = await page.locator(site.accountSelector).innerText({ timeout: 3000 });
    return (
      parseCanonicalOrigin(page.url()) === parseCanonicalOrigin(site.loginUrl) && current.trim() === username
    );
  } catch {
    return false;
  }
}

// Operator-owned tab only. No credentials, selector values or subprocess errors leave this module.
export async function localLogin(page: Page, site: Site, auto: boolean, vault: LocalVault = localVault) {
  try {
    if (auto && (!site.unattended || !site.submitSelector)) return false;
    const origin = parseCanonicalOrigin(site.loginUrl);
    await page.goto(site.loginUrl, { waitUntil: "domcontentloaded", timeout: 12000 });
    if (
      parseCanonicalOrigin(page.url()) !== origin ||
      (await page
        .locator(
          'input[autocomplete="one-time-code"],iframe[src*="captcha"],[data-sitekey],input[autocomplete*="webauthn"]',
        )
        .count())
    )
      return false;
    const username = await vault.read(site, site.usernameKey);
    const password = await vault.read(site, site.passwordKey);
    // Check the form and both controls in the same document turn as filling them.
    const filled = await page.evaluate(
      ({ origin, user, pass, username, password }) => {
        if (
          location.origin !== origin ||
          document.querySelectorAll(user).length !== 1 ||
          document.querySelectorAll(pass).length !== 1
        )
          return false;
        const u = document.querySelector(user),
          p = document.querySelector(pass);
        if (
          !(u instanceof HTMLInputElement) ||
          !(p instanceof HTMLInputElement) ||
          p.type !== "password" ||
          !p.form ||
          u.form !== p.form ||
          new URL(p.form.action).origin !== origin ||
          !p.getClientRects().length
        )
          return false;
        const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setVal) {
          setVal.call(u, username);
          setVal.call(p, password);
        } else {
          u.value = username;
          p.value = password;
        }
        for (const field of [u, p]) {
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return true;
      },
      { origin, user: site.usernameSelector, pass: site.passwordSelector, username, password },
    );
    if (!filled || !auto) return filled;
    if (parseCanonicalOrigin(page.url()) !== origin) return false;
    await page.locator(site.submitSelector!).click({ timeout: 3000 });
    return verifiedAccount(page, site, vault);
  } catch {
    return false;
  }
}
