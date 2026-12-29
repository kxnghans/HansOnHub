import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Frame, type Page } from "playwright-core";
import {
  bindScopedInfisicalKey,
  buildVaultPresetProvider,
  configureInfisicalCliScope,
  extractUnboundVaultKeyName,
  inferVaultFolderLoginSuggestion,
  listResolvedVaultBindings,
  listVaultAccounts,
  parseLoginSecretValue,
  resolveIdpOriginsForOrigin,
} from "../../../src/browser/credential-provider";
import { discoverBrowser } from "../../../src/browser/discovery";
import {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
  detectAuthWallHeuristics,
  executeHeuristicSignIn,
  executeHeuristicSubmitOtp,
  hasTrustedAuthFrameRule,
  isTrustedAuthFrameOrigin,
  resolveTrustedAuthFrame,
  resolveTrustedAuthFrameWithOrigin,
} from "../../../src/browser/local-login";
import { readPage } from "../../../src/browser/page-ops";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import type { IPolicyEvaluator } from "../../../src/contracts";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

async function launchFixtureBrowser() {
  const executablePath = discoverBrowser()?.executablePath;
  return chromium.launch({ executablePath, timeout: 25_000 });
}

function makeFakeFrame(url: string, detached = false, parent: Frame | null = null): Frame {
  return {
    url: () => url,
    isDetached: () => detached,
    parentFrame: () => parent,
  } as unknown as Frame;
}

function makeFakePage(mainUrl: string, childUrls: Array<{ url: string; detached?: boolean }>): Page {
  const main = makeFakeFrame(mainUrl, false, null);
  const children = childUrls.map((c) => makeFakeFrame(c.url, c.detached ?? false, main));
  return {
    url: () => mainUrl,
    mainFrame: () => main,
    frames: () => [main, ...children],
    isClosed: () => false,
  } as unknown as Page;
}

describe("trusted first-party auth iframe allowlist", () => {
  test("allows Apple auth child origins on Apple/iCloud parent origins", () => {
    for (const parent of [
      "https://appstoreconnect.apple.com",
      "https://developer.apple.com",
      "https://account.apple.com",
      "https://icloud.com",
      "https://www.icloud.com",
    ]) {
      expect(hasTrustedAuthFrameRule(parent)).toBe(true);
      expect(isTrustedAuthFrameOrigin(parent, "https://idmsa.apple.com")).toBe(true);
      expect(isTrustedAuthFrameOrigin(parent, "https://appleid.apple.com")).toBe(true);
    }
  });

  test("strictly rejects untrusted cross-origin iframes, non-HTTPS, custom ports, and spoofed hosts", () => {
    expect(isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "https://evil.example")).toBe(false);
    expect(
      isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "https://idmsa.apple.com.evil.example"),
    ).toBe(false);
    expect(isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "http://idmsa.apple.com")).toBe(false);
    expect(isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "https://idmsa.apple.com:8443")).toBe(false);
    expect(isTrustedAuthFrameOrigin("https://appstoreconnect.apple.com", "https://user:pass@idmsa.apple.com")).toBe(
      false,
    );
    expect(isTrustedAuthFrameOrigin("https://evil.example", "https://idmsa.apple.com")).toBe(false);
    expect(isTrustedAuthFrameOrigin("https://evil-apple.com", "https://idmsa.apple.com")).toBe(false);
    expect(isTrustedAuthFrameOrigin("https://apple.com.evil.example", "https://idmsa.apple.com")).toBe(false);
    expect(hasTrustedAuthFrameRule("https://evil.example")).toBe(false);
    expect(hasTrustedAuthFrameRule("http://appstoreconnect.apple.com")).toBe(false);
  });

  test("resolveTrustedAuthFrame ignores main frame, detached frames, and untrusted iframes", () => {
    const evilOnly = makeFakePage("https://appstoreconnect.apple.com/login", [
      { url: "https://evil.example/phish" },
      { url: "https://idmsa.apple.com/appleauth/auth/signin", detached: true },
    ]);
    expect(resolveTrustedAuthFrame(evilOnly, "https://appstoreconnect.apple.com")).toBeNull();

    const mixed = makeFakePage("https://appstoreconnect.apple.com/login", [
      { url: "https://evil.example/phish" },
      { url: "https://idmsa.apple.com/appleauth/auth/signin?widgetKey=abc" },
    ]);
    const resolved = resolveTrustedAuthFrameWithOrigin(mixed, "https://appstoreconnect.apple.com");
    expect(resolved?.origin).toBe("https://idmsa.apple.com");
    expect(resolved?.frame.url()).toContain("https://idmsa.apple.com/");
  });
});

describe("vault /browser login binding and suggestion helpers", () => {
  test("infers provider-agnostic login binding suggestions without exposing secrets", () => {
    const suggestion = inferVaultFolderLoginSuggestion(
      "BROWSER_APPLE_HANSONCREATION",
      "https://appstoreconnect.apple.com",
      "mac",
      "infisical",
    );
    expect(suggestion).toEqual({
      service: "apple",
      origin: "https://appstoreconnect.apple.com",
      kind: "login",
      key: "BROWSER_APPLE_HANSONCREATION",
      vault: "infisical",
      cliHint:
        "hansonhub vault bind --profile mac --origin https://appstoreconnect.apple.com --key BROWSER_APPLE_HANSONCREATION --kind login --username <email> --vault infisical",
    });

    const bitwardenKey = extractUnboundVaultKeyName({
      account_handle: "secret:bitwarden:abc",
      vault: "bitwarden",
      label: "BROWSER_APPLE_HANSONCREATION (Work Folder)",
      username: null,
      origin: "https://appstoreconnect.apple.com",
      kind: "secret",
      scope: "vault_folder",
      requires_confirmation: true,
    });
    expect(bitwardenKey).toBe("BROWSER_APPLE_HANSONCREATION");
    expect(
      inferVaultFolderLoginSuggestion(bitwardenKey!, "https://appstoreconnect.apple.com", "mac", "bitwarden"),
    ).toEqual({
      service: "apple",
      origin: "https://appstoreconnect.apple.com",
      kind: "login",
      key: "BROWSER_APPLE_HANSONCREATION",
      vault: "bitwarden",
      cliHint:
        "hansonhub vault bind --profile mac --origin https://appstoreconnect.apple.com --key BROWSER_APPLE_HANSONCREATION --kind login --username <email> --vault bitwarden",
    });

    expect(inferVaultFolderLoginSuggestion("BROWSER_APPLE_HANSONCREATION", "https://github.com", "mac")).toBeNull();
    expect(
      inferVaultFolderLoginSuggestion("BROWSER_APPLE_HANSONCREATION", "http://appstoreconnect.apple.com", "mac"),
    ).toBeNull();
  });

  test("parseLoginSecretValue supports plain strings and JSON { username, password } payloads", () => {
    expect(parseLoginSecretValue("plain-pass-123", "hansoncreation@gmail.com")).toEqual({
      username: "hansoncreation@gmail.com",
      password: "plain-pass-123",
    });

    expect(
      parseLoginSecretValue(
        JSON.stringify({ username: "apple@example.com", password: "json-secret-value" }),
        null,
      ),
    ).toEqual({
      username: "apple@example.com",
      password: "json-secret-value",
    });

    // Explicit binding username wins when provided.
    expect(
      parseLoginSecretValue(
        JSON.stringify({ username: "other@example.com", password: "json-secret-value" }),
        "hansoncreation@gmail.com",
      ),
    ).toEqual({
      username: "hansoncreation@gmail.com",
      password: "json-secret-value",
    });

    // Non-JSON or JSON without string password stays untouched as a plain password.
    expect(parseLoginSecretValue("{not-json-pass", "user@example.com")).toEqual({
      username: "user@example.com",
      password: "{not-json-pass",
    });
  });

  test("resolveIdpOriginsForOrigin includes both idmsa.apple.com and appleid.apple.com for Apple hosts", () => {
    expect(resolveIdpOriginsForOrigin("https://appstoreconnect.apple.com")).toEqual([
      "https://idmsa.apple.com",
      "https://appleid.apple.com",
    ]);
    expect(resolveIdpOriginsForOrigin("https://idmsa.apple.com")).toEqual(["https://appleid.apple.com"]);
  });

  test("binds BROWSER_APPLE_HANSONCREATION to appstoreconnect.apple.com on mac profile", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "apple-vault-bind-"));
    try {
      const fakeInfisical = path.join(root, process.platform === "win32" ? "infisical.exe" : "infisical");
      writeFileSync(fakeInfisical, "", { mode: 0o700 });
      configureInfisicalCliScope(
        root,
        { projectId: PROJECT_ID, environment: "prod", folder: "/browser" },
        () => [
          {
            id: "infisical",
            label: "Infisical",
            executablePath: fakeInfisical,
            provider: buildVaultPresetProvider("infisical", fakeInfisical),
          },
        ],
      );

      const bindRes = await bindScopedInfisicalKey(
        root,
        {
          profileId: "mac",
          origin: "https://appstoreconnect.apple.com",
          vault: "infisical",
          key: "BROWSER_APPLE_HANSONCREATION",
          kind: "login",
          username: "hansoncreation@gmail.com",
        },
        async () => ["BROWSER_APPLE_HANSONCREATION"],
      );
      expect(bindRes).toEqual({ bound: true, created: true });

      const accounts = listVaultAccounts(root, "mac", "https://appstoreconnect.apple.com");
      expect(accounts).toHaveLength(1);
      expect(accounts[0]?.kind).toBe("login");
      expect(accounts[0]?.username).toBe("hansoncreation@gmail.com");
      expect(accounts[0]?.origin).toBe("https://appstoreconnect.apple.com");

      const resolved = listResolvedVaultBindings(root, "mac", "https://appstoreconnect.apple.com", "login");
      expect(resolved).toHaveLength(1);
      expect(resolved[0]?.secretKey).toBe("BROWSER_APPLE_HANSONCREATION");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Apple idmsa.apple.com iframe 2-step sign-in and 2FA detection", () => {
  test("executes email -> Continue with Password -> password -> 2FA handoff and ignores evil iframe", async () => {
    const browser = await launchFixtureBrowser();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();

      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (url === "https://appstoreconnect.apple.com/login") {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html>
                <head><title>App Store Connect</title></head>
                <body>
                  <h1>App Store Connect</h1>
                  <iframe src="https://evil.example/ad-phish" width="200" height="100"></iframe>
                  <iframe id="aid-auth-widget-iFrame" src="https://idmsa.apple.com/appleauth/auth/signin" width="400" height="400"></iframe>
                </body>
              </html>`,
          });
          return;
        }
        if (url.startsWith("https://evil.example/")) {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html><body>
                <p>UNTRUSTED_IFRAME_MARKER</p>
                <form><input type="email" id="evil-email"><input type="password" id="evil-pass"></form>
              </body></html>`,
          });
          return;
        }
        if (url.startsWith("https://idmsa.apple.com/")) {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html><body>
                <h2>Sign in with your Apple Account</h2>
                <form id="apple-form" action="https://idmsa.apple.com/appleauth/auth/signin" onsubmit="return false;">
                  <div id="step-email">
                    <input id="account_name_text_field" name="accountName" type="text" aria-label="Email or Phone Number" />
                    <button id="sign-in" type="submit">Continue</button>
                  </div>
                  <div id="step-passkey" style="display:none;">
                    <p>Sign in with a passkey on another device.</p>
                    <button id="continue-password" type="button">Continue with Password</button>
                  </div>
                  <div id="step-password" style="display:none;">
                    <input id="password_text_field" type="password" aria-label="Password" />
                    <button id="sign-in-pass" type="submit">Sign In</button>
                  </div>
                  <div id="step-2fa" style="display:none;">
                    <h3>Two-Factor Authentication</h3>
                    <p>Enter the verification code sent to your trusted devices.</p>
                    <input class="form-security-code-input" aria-label="Digit 1" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 2" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 3" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 4" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 5" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 6" maxlength="1" />
                    <button id="verify-2fa" type="submit">Verify</button>
                  </div>
                </form>
                <script>
                  window.__state = { email: "", password: "", clickedPasskeyFallback: false, otp: "" };
                  document.getElementById("sign-in").addEventListener("click", () => {
                    const email = document.getElementById("account_name_text_field").value;
                    window.__state.email = email;
                    document.getElementById("step-email").style.display = "none";
                    document.getElementById("step-passkey").style.display = "block";
                  });
                  document.getElementById("continue-password").addEventListener("click", () => {
                    window.__state.clickedPasskeyFallback = true;
                    document.getElementById("step-passkey").style.display = "none";
                    document.getElementById("step-password").style.display = "block";
                  });
                  document.getElementById("sign-in-pass").addEventListener("click", () => {
                    window.__state.password = document.getElementById("password_text_field").value;
                    document.getElementById("step-password").style.display = "none";
                    document.getElementById("step-2fa").style.display = "block";
                  });
                  document.getElementById("verify-2fa").addEventListener("click", () => {
                    const digits = Array.from(document.querySelectorAll(".form-security-code-input")).map((el) => el.value).join("");
                    window.__state.otp = digits;
                    document.getElementById("step-2fa").style.display = "none";
                    const done = document.createElement("p");
                    done.textContent = "Trust This Browser";
                    document.body.appendChild(done);
                  });
                </script>
              </body></html>`,
          });
          return;
        }
        await route.abort();
      });

      await page.goto("https://appstoreconnect.apple.com/login", { waitUntil: "load" });

      // 1. Heuristic detector inspects idmsa.apple.com and ignores evil.example.
      const wall = await detectAuthWallHeuristics(page, "https://appstoreconnect.apple.com");
      expect(wall.originMatches).toBe(true);
      expect(wall.hasUsername).toBe(true);
      expect(wall.hasPassword).toBe(false);

      // 2. readPage surfaces idmsa.apple.com content & auth status while excluding evil.example.
      const policy = {
        evaluateNavigation: (_clientId: string, _profileId: string, url: string) => ({
          allowed: url.startsWith("https://appstoreconnect.apple.com"),
          requiresApproval: false,
          policyId: null,
          origin: "https://appstoreconnect.apple.com",
          reasonCode: url.startsWith("https://appstoreconnect.apple.com") ? "OK" : "ORIGIN_NOT_ALLOWED",
        }),
        normalizeOrigin: (url: string) => new URL(url).origin,
      } as unknown as IPolicyEvaluator;
      const fakeTab = {
        clientId: "cli_1",
        profileId: "mac",
        page,
        lastHttpStatus: 200,
        interceptor: {
          getRecentBlocked: () => [],
          getAllowedPopups: () => [],
        },
      } as unknown as OwnedClientTab;
      const read = await readPage({ tab: fakeTab, policy });
      expect(read.authStatus).toBe("needs_reauth");
      expect(read.classification).toBe("sign_in_wall");
      expect(read.text).toContain("Sign in with your Apple Account");
      expect(read.text).not.toContain("UNTRUSTED_IFRAME_MARKER");
      expect((read.refs ?? []).some((r) => r.name.includes("Email or Phone Number"))).toBe(true);

      // 3. executeHeuristicSignIn runs full 2-step + passkey interstitial flow -> 2FA handoff.
      const challenges = new SignInChallengeRegistry();
      const breaker = new SignInCircuitBreaker();
      const result = await executeHeuristicSignIn({
        page,
        expectedOrigin: "https://idmsa.apple.com",
        requestedOrigin: "https://appstoreconnect.apple.com",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        clientId: "cli_1",
        profileId: "mac",
        challenges,
        circuitBreaker: breaker,
        binding: {
          kind: "login",
          origin: "https://idmsa.apple.com",
          username: "hansoncreation@gmail.com",
          secretKey: "BROWSER_APPLE_HANSONCREATION",
          sources: [],
          descriptor: {
            account_handle: "login:infisical:apple1",
            vault: "infisical",
            label: "Apple (hansoncreation@gmail.com)",
            username: "hansoncreation@gmail.com",
            origin: "https://idmsa.apple.com",
            kind: "login",
          },
        },
        vaultReader: {
          readSecret: async () => ({
            value: JSON.stringify({ password: "fixture-apple-password" }),
            locked: false,
          }),
        },
      });

      expect(result.status).toBe("otp_required");
      expect(result.challenge_id).toMatch(/^chg_/);

      // Verify evil iframe never received credentials.
      const evilFrame = page.frames().find((f) => f.url().startsWith("https://evil.example/"));
      expect(evilFrame).toBeDefined();
      const evilVals = await evilFrame!.evaluate(() => ({
        email: (document.getElementById("evil-email") as HTMLInputElement).value,
        pass: (document.getElementById("evil-pass") as HTMLInputElement).value,
      }));
      expect(evilVals).toEqual({ email: "", pass: "" });

      // Verify Apple iframe progressed through all steps cleanly.
      const appleFrame = resolveTrustedAuthFrame(page, "https://appstoreconnect.apple.com");
      expect(appleFrame).not.toBeNull();
      const state = await appleFrame!.evaluate(
        () => (window as unknown as { __state: { email: string; password: string; clickedPasskeyFallback: boolean; otp: string } }).__state,
      );
      expect(state.email).toBe("hansoncreation@gmail.com");
      expect(state.clickedPasskeyFallback).toBe(true);
      expect(state.password).toBe("fixture-apple-password");

      // 4. Verify readPage now reports challengeDetected on the 2FA screen without leaking the password.
      const read2fa = await readPage({ tab: fakeTab, policy });
      expect(read2fa.challengeDetected).toBe(true);
      expect(read2fa.text).toContain("Two-Factor Authentication");
      expect(read2fa.text).not.toContain("fixture-apple-password");

      // 5. Verify split 6-digit OTP submission targets idmsa.apple.com and detects "Trust This Browser" handoff.
      const otpResult = await executeHeuristicSubmitOtp({
        page,
        expectedOrigin: "https://appstoreconnect.apple.com",
        code: "123456",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        challenges,
        clientId: "cli_1",
        profileId: "mac",
      });
      const stateAfterOtp = await appleFrame!.evaluate(
        () => (window as unknown as { __state: { otp: string } }).__state,
      );
      expect(stateAfterOtp.otp).toBe("123456");
      expect(otpResult.status).toBe("blocked");
    } finally {
      await browser.close();
    }
  }, 60_000);
});
