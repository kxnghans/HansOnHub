import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import {
  HansonError,
  isSafeSameSiteHttpsOrigin,
  matchSafeSameSiteVaultOrigin,
  type IPolicyEvaluator,
} from "../../../src/contracts";
import { listBitwardenLoginBindings } from "../../../src/browser/credential-provider";
import { discoverBrowser } from "../../../src/browser/discovery";
import {
  executeHeuristicSignIn,
  executeHeuristicSubmitOtp,
  getPageId,
  resolveTrustedAuthFrame,
  SignInChallengeRegistry,
  SignInCircuitBreaker,
} from "../../../src/browser/local-login";
import {
  runtimeSignInWithVault,
  selectOwnedTabForOrigin,
} from "../../../src/browser/runtime/vault-sign-in";
import { runtimeSubmitAuthOtp } from "../../../src/browser/runtime/vault-challenges";
import { authReadSteps } from "../../../src/server/mcp-recovery-guidance";
import type { ClientTabManager, OwnedClientTab } from "../../../src/browser/tab-manager";

async function launchFixtureBrowser() {
  const discovered = await discoverBrowser();
  if (!discovered) {
    throw new Error("No local Chromium browser available for sign-in fixture test");
  }
  return chromium.launch({
    headless: true,
    executablePath: discovered.executablePath,
    args: ["--no-sandbox"],
  });
}

function makeTempHomeWithBw(extraLogins: unknown[] = []) {
  const home = mkdtempSync(path.join(tmpdir(), "hh-vault-samesite-"));
  const bwBin = path.join(home, process.platform === "win32" ? "bw.exe" : "bw");
  writeFileSync(
    bwBin,
    process.platform === "win32" ? "" : "#!/usr/bin/env node\nprocess.exit(0);\n",
    { mode: 0o700 },
  );
  writeFileSync(
    path.join(home, "credential-providers.json"),
    JSON.stringify({
      providers: {
        bitwarden: {
          kind: "cli",
          executable: bwBin,
          args: ["get", "password", "$key"],
          checks: [],
          valuePath: [],
        },
      },
      providerOrder: ["bitwarden"],
      logins: extraLogins,
    }),
    { mode: 0o600 },
  );
  return { home, bwBin };
}

describe("Same-site registrable domain & Bitwarden URI matching (Principle #4 & #8)", () => {
  test("matchSafeSameSiteVaultOrigin allows safe apex/www/auth pairs and rejects multi-tenant & arbitrary subdomains", () => {
    expect(matchSafeSameSiteVaultOrigin("https://dash.cloudflare.com", "https://dash.cloudflare.com")).toBe("exact");
    expect(matchSafeSameSiteVaultOrigin("https://cloudflare.com", "https://dash.cloudflare.com")).toBe("same_site");
    expect(matchSafeSameSiteVaultOrigin("https://www.cloudflare.com", "https://dash.cloudflare.com")).toBe("same_site");
    expect(matchSafeSameSiteVaultOrigin("https://dash.cloudflare.com", "https://cloudflare.com")).toBe("same_site");
    expect(matchSafeSameSiteVaultOrigin("https://login.acme.com", "https://app.acme.com")).toBe("same_site");
    expect(matchSafeSameSiteVaultOrigin("https://app.acme.com", "https://auth.acme.com")).toBe("same_site");
    expect(matchSafeSameSiteVaultOrigin("https://apple.com", "https://appstoreconnect.apple.com")).toBe("same_site");

    // Arbitrary sibling or deeper subdomains must NOT cross-match.
    expect(matchSafeSameSiteVaultOrigin("https://sub.app.example.com", "https://app.example.com")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://blog.corp.com", "https://admin.corp.com")).toBeNull();

    // Multi-tenant public suffixes, HTTP, ports, localhost, and IPs MUST remain fail-closed.
    expect(isSafeSameSiteHttpsOrigin("https://app1.pages.dev", "https://app2.pages.dev")).toBe(false);
    expect(matchSafeSameSiteVaultOrigin("https://app1.pages.dev", "https://app2.pages.dev")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://alice.github.io", "https://bob.github.io")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://foo.vercel.app", "https://bar.vercel.app")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://node-a.ts.net", "https://node-b.ts.net")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("http://cloudflare.com", "https://dash.cloudflare.com")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://cloudflare.com:8443", "https://dash.cloudflare.com")).toBeNull();
    expect(matchSafeSameSiteVaultOrigin("https://evil-cloudflare.com", "https://dash.cloudflare.com")).toBeNull();
  });

  test("Bitwarden discovery matches apex & schemeless base-domain URIs, ranks exact first, and respects explicit match modes", async () => {
    const { home } = makeTempHomeWithBw();
    try {
      const sampleItems = [
        // Base-domain apex URI (default match=null) -> matches dash.cloudflare.com
        {
          id: "11111111-1111-4111-8111-111111111111",
          type: 1,
          name: "Cloudflare Apex",
          login: {
            username: "apex@example.com",
            password: "NEVER_LEAK_APEX",
            uris: [{ uri: "https://cloudflare.com", match: null }],
          },
        },
        // Exact origin URI -> must be ranked ahead of same-site matches
        {
          id: "22222222-2222-4222-8222-222222222222",
          type: 1,
          name: "Cloudflare Exact",
          login: {
            username: "exact@example.com",
            password: "NEVER_LEAK_EXACT",
            uris: [{ uri: "https://dash.cloudflare.com/login", match: 0 }],
          },
        },
        // Schemeless Bitwarden host entry ("cloudflare.com") -> matches dash.cloudflare.com
        {
          id: "33333333-3333-4333-8333-333333333333",
          type: 1,
          name: "Cloudflare Schemeless",
          login: {
            username: "schemeless@example.com",
            password: "NEVER_LEAK_SCHEMELESS",
            uris: [{ uri: "cloudflare.com" }],
          },
        },
        // Explicit Exact (match=3) on apex must NOT widen to dash.cloudflare.com
        {
          id: "44444444-4444-4444-8444-444444444444",
          type: 1,
          name: "Cloudflare Strict Exact",
          login: {
            username: "strict-exact@example.com",
            password: "NEVER_LEAK_STRICT",
            uris: [{ uri: "https://cloudflare.com", match: 3 }],
          },
        },
        // Explicit Host (match=1) on apex must NOT widen to dash.cloudflare.com
        {
          id: "55555555-5555-4555-8555-555555555555",
          type: 1,
          name: "Cloudflare Strict Host",
          login: {
            username: "strict-host@example.com",
            password: "NEVER_LEAK_HOST",
            uris: [{ uri: "https://cloudflare.com", match: 1 }],
          },
        },
        // Multi-tenant neighbor must NEVER match
        {
          id: "66666666-6666-4666-8666-666666666666",
          type: 1,
          name: "Multi-tenant Peer",
          login: {
            username: "peer@example.com",
            password: "NEVER_LEAK_PEER",
            uris: [{ uri: "https://other.pages.dev", match: 0 }],
          },
        },
      ];

      const cfBindings = await listBitwardenLoginBindings(
        home,
        "https://dash.cloudflare.com",
        undefined,
        async () => JSON.stringify(sampleItems),
      );

      expect(cfBindings.map((b) => b.username)).toEqual([
        "exact@example.com",
        "apex@example.com",
        "schemeless@example.com",
      ]);
      expect(cfBindings.every((b) => b.origin === "https://dash.cloudflare.com")).toBe(true);
      expect(JSON.stringify(cfBindings)).not.toContain("NEVER_LEAK");

      // Multi-tenant target must reject peer tenant even under Bitwarden match=0.
      const pagesBindings = await listBitwardenLoginBindings(
        home,
        "https://mine.pages.dev",
        undefined,
        async () => JSON.stringify(sampleItems),
      );
      expect(pagesBindings).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Multi-tab tabId targeting & background-tab OTP resolution", () => {
  test("selectOwnedTabForOrigin resolves unique matching tab when active tab is on another origin", () => {
    const makeTab = (tabId: string, url: string): OwnedClientTab =>
      ({
        tabId,
        profileId: "mac",
        clientId: "cli_1",
        page: { url: () => url, isClosed: () => false } as unknown as Page,
        interceptor: { getAllowedPopups: () => [] },
      }) as unknown as OwnedClientTab;

    const yahooTab = makeTab("tab_yahoo", "https://mail.yahoo.com/inbox");
    const appleTab = makeTab("tab_apple", "https://appstoreconnect.apple.com/login");
    const cfTab = makeTab("tab_cf", "https://dash.cloudflare.com/login");
    const tabs = {
      getExistingTab: () => yahooTab,
      ownedTabs: () => [yahooTab, appleTab, cfTab],
    } as unknown as ClientTabManager;

    expect(selectOwnedTabForOrigin(tabs, "mac", "cli_1", ["https://dash.cloudflare.com"])?.tabId).toBe("tab_cf");
    // Trusted embedded auth child origin matches its verified embedding parent tab.
    expect(selectOwnedTabForOrigin(tabs, "mac", "cli_1", ["https://idmsa.apple.com"])?.tabId).toBe("tab_apple");
    // Unrelated origin falls back cleanly to active tab.
    expect(selectOwnedTabForOrigin(tabs, "mac", "cli_1", ["https://github.com"])?.tabId).toBe("tab_yahoo");
  });

  test("runtimeSignInWithVault enforces explicit tabId ownership and fails closed on foreign tabId", async () => {
    const { home } = makeTempHomeWithBw([
      {
        flow: "heuristic",
        profile: "mac",
        origin: "https://dash.cloudflare.com",
        provider: "bitwarden",
        username: "user@example.com",
        passwordKey: "cf-key",
      },
    ]);
    try {
      const policy = {
        evaluateNavigation: () => ({ allowed: true, requiresApproval: false, policyId: null, origin: "https://dash.cloudflare.com", reasonCode: "OK" }),
        evaluateAgentSecretsSignIn: () => ({ mode: "allow" as const, allowed: true, requiresApproval: false, reasonCode: "OK", origin: "https://dash.cloudflare.com" }),
        normalizeOrigin: (u: string) => new URL(u).origin,
      } as unknown as IPolicyEvaluator;

      const requestedTabIds: Array<string | undefined> = [];
      await expect(
        runtimeSignInWithVault(
          {
            homeDir: home,
            policy,
            authChallenges: new SignInChallengeRegistry(),
            signInBreaker: new SignInCircuitBreaker(),
            keepAlive: { markSignedIn() {} } as never,
            tabs: { getExistingTab: () => null, ownedTabs: () => [] } as never,
            buildTakeoverUrl: () => "https://hansonhub.dev/portal",
            clearPassiveAndResetBreakers: () => {},
            enqueueClientOp: (_p, _c, fn) => fn(),
            rememberTakeoverTarget: () => undefined,
            requireExistingClientTab: async (_c, _p, tabId) => {
              requestedTabIds.push(tabId);
              throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is not available to this client.");
            },
            surfacePageAuthChallenge: async () => null,
            tryAutoHeadedFallback: async () => null,
            watchPageChallenges: () => {},
          },
          "cli_1",
          "mac",
          "https://dash.cloudflare.com",
          { tabId: "tab_foreign_999" },
        ),
      ).rejects.toThrow("Requested tab is not available to this client.");
      expect(requestedTabIds).toEqual(["tab_foreign_999"]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("runtimeSubmitAuthOtp resolves OTP challenge bound to a background tab even when another tab is active", async () => {
    const challenges = new SignInChallengeRegistry();
    const bgPage = {
      url: () => "https://dash.cloudflare.com/login",
      isClosed: () => false,
      frames: () => [],
      evaluate: async () => true,
      waitForURL: async () => undefined,
      locator: () => ({ first: () => ({ waitFor: async () => undefined }) }),
    } as unknown as Page;
    const activePage = {
      url: () => "https://mail.yahoo.com/inbox",
      isClosed: () => false,
    } as unknown as Page;
    const bgTab = {
      tabId: "tab_cf_bg",
      profileId: "mac",
      clientId: "cli_1",
      page: bgPage,
      interceptor: { getAllowedPopups: () => [] },
    } as unknown as OwnedClientTab;
    const activeTab = {
      tabId: "tab_yahoo_active",
      profileId: "mac",
      clientId: "cli_1",
      page: activePage,
      interceptor: { getAllowedPopups: () => [] },
    } as unknown as OwnedClientTab;

    const challenge = challenges.create({
      clientId: "cli_1",
      profileId: "mac",
      origin: "https://dash.cloudflare.com",
      pageId: getPageId(bgPage),
      pageUrl: "https://dash.cloudflare.com/login",
      kind: "otp",
      portalKind: "otp",
    });

    const requestedTabs: Array<string | undefined> = [];
    const policy = {
      evaluateNavigation: () => ({ allowed: true, requiresApproval: false, policyId: null, origin: "https://dash.cloudflare.com", reasonCode: "OK" }),
      evaluateAgentSecretsSignIn: () => ({ mode: "allow" as const, allowed: true, requiresApproval: false, reasonCode: "OK", origin: "https://dash.cloudflare.com" }),
      normalizeOrigin: (u: string) => new URL(u).origin,
    } as unknown as IPolicyEvaluator;

    const res = await runtimeSubmitAuthOtp(
      {
        homeDir: tmpdir(),
        policy,
        authChallenges: challenges,
        signInBreaker: new SignInCircuitBreaker(),
        challengeE2ee: {} as never,
        challengeE2eePublicJwk: null,
        keepAlive: { markSignedIn() {} } as never,
        buildTakeoverUrl: () => "https://hansonhub.dev/portal",
        enqueueClientOp: (_p, _c, fn) => fn(),
        requireExistingClientTab: async (_c, _p, tabId) => {
          requestedTabs.push(tabId);
          return tabId === "tab_cf_bg" ? bgTab : activeTab;
        },
        resolveBoundChallengePage: (tab, pid) => (getPageId(tab.page) === pid ? tab.page : null),
        resolveBoundChallengeTabAndPage: (_c, _p, pid) =>
          pid === getPageId(bgPage) ? { tab: bgTab, page: bgPage } : null,
        watchPageChallenges: () => {},
      },
      "cli_1",
      challenge.challengeId,
      "123456",
    );

    expect(requestedTabs).toEqual(["tab_cf_bg"]);
    expect(res.summary).not.toContain("changed or closed");
  });

  test("authReadSteps tells agents that Bitwarden discovers logins on demand when hasBoundLogin is false", () => {
    const steps = authReadSteps(
      { connected: true, providers: ["infisical", "bitwarden"], hasBoundLogin: false, folderKeyCount: 0 },
      true,
      true,
      true,
      { origin: "https://dash.cloudflare.com", headless: false },
    );
    expect(steps[0]).toContain("Bitwarden");
    expect(steps[0]).toContain("list_vault_accounts");
    expect(steps[0]).toContain("tabId");
  });
});

describe("Live Playwright embedded trusted auth iframe & disabled-submit SPA sign-in", () => {
  test("fills Bitwarden idmsa.apple.com binding inside appstoreconnect.apple.com iframe without touching parent decoy or evil iframe", async () => {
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
                <body>
                  <h1>App Store Connect</h1>
                  <form id="parent-decoy"><input id="decoy-email" type="email"><input id="decoy-pass" type="password"></form>
                  <iframe src="https://evil.example/ad" width="120" height="80"></iframe>
                  <iframe id="aid-auth-widget-iFrame" src="https://idmsa.apple.com/appleauth/auth/signin" width="400" height="400"></iframe>
                </body>
              </html>`,
          });
          return;
        }
        if (url.startsWith("https://evil.example/")) {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><html><body><form><input id="evil-email" type="email"><input id="evil-pass" type="password"></form></body></html>`,
          });
          return;
        }
        if (url.startsWith("https://idmsa.apple.com/")) {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html><body>
                <form action="https://idmsa.apple.com/appleauth/auth/signin" onsubmit="return false;">
                  <div id="step-1">
                    <input id="account_name_text_field" type="text" />
                    <input id="password_text_field" type="password" />
                    <button id="sign-in" type="submit">Sign In</button>
                  </div>
                  <div id="step-otp" style="display:none;">
                    <h3>Two-Factor Authentication</h3>
                    <input class="form-security-code-input" aria-label="Digit 1" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 2" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 3" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 4" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 5" maxlength="1" />
                    <input class="form-security-code-input" aria-label="Digit 6" maxlength="1" />
                    <button id="verify" type="submit">Verify</button>
                  </div>
                </form>
                <script>
                  window.__submitted = { email: "", password: "", otp: "" };
                  document.getElementById("sign-in").addEventListener("click", () => {
                    window.__submitted.email = document.getElementById("account_name_text_field").value;
                    window.__submitted.password = document.getElementById("password_text_field").value;
                    document.getElementById("step-1").style.display = "none";
                    document.getElementById("step-otp").style.display = "block";
                  });
                  document.getElementById("verify").addEventListener("click", () => {
                    window.__submitted.otp = Array.from(document.querySelectorAll(".form-security-code-input")).map((el) => el.value).join("");
                    document.getElementById("step-otp").style.display = "none";
                  });
                </script>
              </body></html>`,
          });
          return;
        }
        await route.abort();
      });

      await page.goto("https://appstoreconnect.apple.com/login", { waitUntil: "load" });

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
          username: "apple-user@example.com",
          secretKey: "11111111-1111-4111-8111-111111111111",
          sources: [],
          descriptor: {
            account_handle: "login:bitwarden:apple-idmsa",
            vault: "bitwarden",
            label: "apple.com (apple-user@example.com, bitwarden)",
            username: "apple-user@example.com",
            origin: "https://idmsa.apple.com",
            kind: "login",
            scope: "idp_bound",
          },
        },
        vaultReader: {
          readSecret: async () => ({ value: "bw-apple-secret-pass", locked: false }),
        },
      });

      expect(result.status).toBe("otp_required");
      expect(result.origin).toBe("https://appstoreconnect.apple.com");
      expect(result.challenge_id).toMatch(/^chg_/);

      // Parent decoy and evil iframe MUST remain completely untouched!
      const decoyVals = await page.evaluate(() => ({
        email: (document.getElementById("decoy-email") as HTMLInputElement).value,
        pass: (document.getElementById("decoy-pass") as HTMLInputElement).value,
      }));
      expect(decoyVals).toEqual({ email: "", pass: "" });
      const evilFrame = page.frames().find((f) => f.url().startsWith("https://evil.example/"));
      const evilVals = await evilFrame!.evaluate(() => ({
        email: (document.getElementById("evil-email") as HTMLInputElement).value,
        pass: (document.getElementById("evil-pass") as HTMLInputElement).value,
      }));
      expect(evilVals).toEqual({ email: "", pass: "" });

      // Verified idmsa.apple.com iframe received credentials cleanly.
      const idmsaFrame = resolveTrustedAuthFrame(page, "https://appstoreconnect.apple.com");
      const submitted = await idmsaFrame!.evaluate(
        () => (window as unknown as { __submitted: { email: string; password: string; otp: string } }).__submitted,
      );
      expect(submitted.email).toBe("apple-user@example.com");
      expect(submitted.password).toBe("bw-apple-secret-pass");

      // Remove the test-only parent decoy before verifying post-OTP signed-in detection
      // (a real parent page like App Store Connect has no top-level password input after sign-in).
      await page.evaluate(() => document.getElementById("parent-decoy")?.remove());

      // OTP challenge recorded host origin so executeHeuristicSubmitOtp completes inside idmsa.apple.com.
      const otpOutcome = await executeHeuristicSubmitOtp({
        page,
        expectedOrigin: result.origin,
        code: "654321",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        challenges,
        clientId: "cli_1",
        profileId: "mac",
      });
      expect(otpOutcome.status).toBe("signed_in");
      const afterOtp = await idmsaFrame!.evaluate(
        () => (window as unknown as { __submitted: { otp: string } }).__submitted,
      );
      expect(afterOtp.otp).toBe("654321");

      // Untrusted parent embedding idmsa.apple.com MUST still fail closed!
      const evilPage = await context.newPage();
      await evilPage.route("**/*", async (route) => {
        const url = route.request().url();
        if (url === "https://evil.example/phish") {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><html><body><iframe src="https://idmsa.apple.com/appleauth/auth/signin"></iframe></body></html>`,
          });
          return;
        }
        if (url.startsWith("https://idmsa.apple.com/")) {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><html><body><input id="account_name_text_field" type="text"><input id="password_text_field" type="password"></body></html>`,
          });
          return;
        }
        await route.abort();
      });
      await evilPage.goto("https://evil.example/phish", { waitUntil: "load" });
      const phishResult = await executeHeuristicSignIn({
        page: evilPage,
        expectedOrigin: "https://idmsa.apple.com",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        clientId: "cli_1",
        profileId: "mac",
        challenges,
        circuitBreaker: new SignInCircuitBreaker(),
        binding: {
          kind: "login",
          origin: "https://idmsa.apple.com",
          username: "apple-user@example.com",
          secretKey: "11111111-1111-4111-8111-111111111111",
          sources: [],
          descriptor: {
            account_handle: "login:bitwarden:apple-idmsa",
            vault: "bitwarden",
            label: "apple.com (apple-user@example.com, bitwarden)",
            username: "apple-user@example.com",
            origin: "https://idmsa.apple.com",
            kind: "login",
            scope: "idp_bound",
          },
        },
        vaultReader: {
          readSecret: async () => ({ value: "bw-apple-secret-pass", locked: false }),
        },
      });
      expect(phishResult.status).toBe("blocked");
      expect(phishResult.summary).toContain("does not match");
    } finally {
      await browser.close();
    }
  }, 60_000);

  test("submits Cloudflare-style SPA login form whose Sign in button stays disabled until trusted input events run", async () => {
    const browser = await launchFixtureBrowser();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();

      await page.route("**/*", async (route) => {
        const url = route.request().url();
        if (url === "https://dash.cloudflare.com/login") {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html><body>
                <h1>Sign in to Cloudflare</h1>
                <form id="cf-form" action="https://dash.cloudflare.com/login" onsubmit="return false;">
                  <input id="email" type="email" aria-label="Email" />
                  <input id="password" type="password" aria-label="Password" />
                  <button id="submit-btn" type="submit" disabled>Sign in</button>
                </form>
                <script>
                  window.__cfState = { email: "", password: "", submitted: false };
                  const emailEl = document.getElementById("email");
                  const passEl = document.getElementById("password");
                  const btn = document.getElementById("submit-btn");
                  // Simulate React/SPA validation that only unlocks submit on trusted (isTrusted) input events.
                  const check = (ev) => {
                    if (ev && !ev.isTrusted) return;
                    btn.disabled = !(emailEl.value.length > 0 && passEl.value.length > 0);
                  };
                  emailEl.addEventListener("input", check);
                  passEl.addEventListener("input", check);
                  btn.addEventListener("click", () => {
                    if (btn.disabled) return;
                    window.__cfState = { email: emailEl.value, password: passEl.value, submitted: true };
                    document.getElementById("cf-form").remove();
                    const ok = document.createElement("h1");
                    ok.textContent = "Account Home";
                    document.body.appendChild(ok);
                  });
                </script>
              </body></html>`,
          });
          return;
        }
        await route.abort();
      });

      await page.goto("https://dash.cloudflare.com/login", { waitUntil: "load" });
      const result = await executeHeuristicSignIn({
        page,
        expectedOrigin: "https://dash.cloudflare.com",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        clientId: "cli_1",
        profileId: "mac",
        challenges: new SignInChallengeRegistry(),
        circuitBreaker: new SignInCircuitBreaker(),
        binding: {
          kind: "login",
          origin: "https://dash.cloudflare.com",
          username: "cf-user@example.com",
          secretKey: "22222222-2222-4222-8222-222222222222",
          sources: [],
          descriptor: {
            account_handle: "login:bitwarden:cf1",
            vault: "bitwarden",
            label: "cloudflare.com (cf-user@example.com, bitwarden)",
            username: "cf-user@example.com",
            origin: "https://dash.cloudflare.com",
            kind: "login",
          },
        },
        vaultReader: {
          readSecret: async () => ({ value: "cf-secret-pass", locked: false }),
        },
      });

      expect(result.status).toBe("signed_in");
      const cfState = await page.evaluate(
        () => (window as unknown as { __cfState: { email: string; password: string; submitted: boolean } }).__cfState,
      );
      expect(cfState).toEqual({ email: "cf-user@example.com", password: "cf-secret-pass", submitted: true });

      // When a Turnstile/CAPTCHA verification banner appears post-submit, classify as captcha_required (not generic blocked).
      const turnstilePage = await context.newPage();
      await turnstilePage.route("**/*", async (route) => {
        if (route.request().url() === "https://dash.cloudflare.com/login") {
          await route.fulfill({
            contentType: "text/html",
            body: `<!doctype html>
              <html><body>
                <form onsubmit="return false;">
                  <input type="email" /><input type="password" />
                  <p>Complete the Turnstile verification and try again</p>
                  <button type="submit">Sign in</button>
                </form>
              </body></html>`,
          });
          return;
        }
        await route.abort();
      });
      await turnstilePage.goto("https://dash.cloudflare.com/login", { waitUntil: "load" });
      const turnstileRes = await executeHeuristicSignIn({
        page: turnstilePage,
        expectedOrigin: "https://dash.cloudflare.com",
        takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
        clientId: "cli_1",
        profileId: "mac",
        challenges: new SignInChallengeRegistry(),
        circuitBreaker: new SignInCircuitBreaker(),
        binding: {
          kind: "login",
          origin: "https://dash.cloudflare.com",
          username: "cf-user@example.com",
          secretKey: "22222222-2222-4222-8222-222222222222",
          sources: [],
          descriptor: {
            account_handle: "login:bitwarden:cf1",
            vault: "bitwarden",
            label: "cloudflare.com (cf-user@example.com, bitwarden)",
            username: "cf-user@example.com",
            origin: "https://dash.cloudflare.com",
            kind: "login",
          },
        },
        vaultReader: {
          readSecret: async () => ({ value: "cf-secret-pass", locked: false }),
        },
      });
      expect(turnstileRes.status).toBe("captcha_required");
    } finally {
      await browser.close();
    }
  }, 60_000);
});
