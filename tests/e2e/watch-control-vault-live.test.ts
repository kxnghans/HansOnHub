import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import { startLocalDaemon } from "../../src/bootstrap";
import {
  listPaymentMethods,
  listResolvedVaultBindings,
} from "../../src/browser/credential-provider";
import { discoverBrowser } from "../../src/browser/discovery";
import {
  listReviewedVaultAdapters,
  proposeVaultPlugin,
} from "../../src/browser/vault-plugin-proposals";
import { parseCliArgs } from "../../src/cli/args";
import { HansonAdminClient } from "../../src/cli/client";
import { runCliCommand } from "../../src/cli/commands";
import { removeDirWithRetry } from "../fixtures/cleanup";

const SHOP_ORIGIN = "https://shop.hansonhub.test";
const TEST_EMAIL = "kobby@hansonhub.test";
const TEST_PASS = "VaultFlow!2027#Secure";
const TEST_TOTP = "482913";
const TEST_API_SECRET = "sk_live_demo_vault_secret_98765";
const TEST_CARD_PAN = "4242424242424242";
const TEST_CARD_CVC = "847";

function buildShopPages() {
  const loginHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>HansOn Shop — Sign In</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0d1117; color: #f0f6fc; display: grid; place-items: center; min-height: 100vh; }
  .card { width: 420px; padding: 32px; border-radius: 16px; background: #161b22; border: 1px solid #30363d; }
  h1 { margin: 0 0 8px; font-size: 24px; }
  p.sub { margin: 0 0 22px; color: #8b949e; font-size: 14px; }
  label { display: block; font-size: 13px; color: #c9d1d9; margin-bottom: 14px; }
  input { width: 100%; margin-top: 6px; padding: 11px 12px; border-radius: 10px; border: 1px solid #30363d; background: #0d1117; color: #fff; font-size: 14px; }
  button { width: 100%; margin-top: 8px; padding: 12px; border-radius: 10px; border: 0; background: #10b981; color: #05130f; font-weight: 700; font-size: 15px; cursor: pointer; }
  .err { color: #f87171; font-size: 13px; min-height: 18px; margin-top: 8px; }
</style>
</head>
<body>
  <form class="card" id="login-form">
    <h1>Sign in to HansOn Shop</h1>
    <p class="sub">Real HTTPS origin login + 2FA verification fixture.</p>
    <label>Email
      <input id="email" name="email" type="email" autocomplete="username" placeholder="you@hansonhub.test" />
    </label>
    <label>Password
      <input id="password" name="password" type="password" autocomplete="current-password" placeholder="Password" />
    </label>
    <label>2FA Code (optional on step 1)
      <input id="otp" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" />
    </label>
    <button type="submit" id="signin-btn">Sign in</button>
    <div class="err" id="err"></div>
  </form>
  <script>
    document.getElementById("login-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = document.getElementById("email").value.trim();
      const pass = document.getElementById("password").value;
      const otp = document.getElementById("otp").value.trim();
      if (email === "${TEST_EMAIL}" && pass === "${TEST_PASS}" && (!otp || otp === "${TEST_TOTP}")) {
        window.location.href = "${SHOP_ORIGIN}/dashboard?user=" + encodeURIComponent(email) + (otp ? "&mfa=verified" : "");
      } else {
        document.getElementById("err").textContent = "Invalid email, password, or 2FA code.";
      }
    });
  </script>
</body>
</html>`;

  const dashboardHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>HansOn Shop — Dashboard</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0d1117; color: #f0f6fc; }
  header { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; padding: 14px 28px; background: rgba(13,17,23,0.92); border-bottom: 1px solid #30363d; }
  main { max-width: 980px; margin: 0 auto; padding: 28px 24px 120px; }
  .banner { padding: 18px 22px; border-radius: 14px; background: rgba(16,185,129,0.14); border: 1px solid rgba(16,185,129,0.4); margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 24px; }
  .card { padding: 18px; border-radius: 14px; background: #161b22; border: 2px solid #30363d; transition: border-color 120ms ease; }
  .card:hover { border-color: #10b981; background: #132520; }
  .btn { display: inline-flex; padding: 10px 16px; border-radius: 10px; border: 0; background: #10b981; color: #05130f; font-weight: 700; cursor: pointer; text-decoration: none; }
  .btn.active { background: #f59e0b; }
  .spacer { height: 760px; margin: 28px 0; border-radius: 16px; border: 1px dashed #30363d; display: grid; place-items: center; color: #8b949e; }
  .ctrl { display: flex; gap: 18px; align-items: center; margin: 16px 0; }
  .rclick { padding: 10px 16px; border-radius: 10px; border: 1px dashed #58a6ff; background: rgba(88,166,255,0.1); user-select: none; }
  .rclick.ok { border-color: #10b981; background: rgba(16,185,129,0.18); }
  input[type="text"] { padding: 10px 12px; border-radius: 10px; border: 1px solid #30363d; background: #0d1117; color: #fff; }
</style>
</head>
<body>
  <header>
    <strong>HansOn Shop</strong>
    <span id="signed-in-pill">Signed in as ${TEST_EMAIL}</span>
  </header>
  <main>
    <div class="banner" id="auth-banner">
      <strong>Welcome back, ${TEST_EMAIL}</strong> — Account session active.
      <a class="btn" id="goto-checkout" href="${SHOP_ORIGIN}/checkout" style="margin-left:16px">Proceed to Checkout →</a>
    </div>
    <div class="grid">
      <div class="card" id="card-1"><h3>Starter</h3><button type="button" class="btn" id="card-1-btn">Choose (0)</button></div>
      <div class="card" id="card-2"><h3>Studio</h3><button type="button" class="btn" id="card-2-btn">Choose (0)</button></div>
      <div class="card" id="card-3"><h3>Relay</h3><button type="button" class="btn" id="card-3-btn">Choose (0)</button></div>
    </div>
    <div class="ctrl">
      <input type="range" id="drag-slider" min="0" max="100" value="15" style="width:280px;accent-color:#10b981" />
      <div class="rclick" id="rclick-box">Right-click me (0)</div>
      <input type="text" id="note-input" placeholder="Order note" />
    </div>
    <div class="spacer">Smooth scroll zone</div>
    <section class="card" id="deep-section">
      <h2>Deep Action</h2>
      <button type="button" class="btn" id="deep-btn">Confirm Deep (0)</button>
    </section>
  </main>
  <script>
    window.__dash = { hoverIds: [], mouseMoves: 0, rightClicks: 0, sliderChanges: 0, clicks: {} };
    window.addEventListener("mousemove", () => { window.__dash.mouseMoves += 1; });
    document.querySelectorAll(".card[id^='card-']").forEach((c) => {
      c.addEventListener("mouseenter", () => window.__dash.hoverIds.push(c.id));
    });
    ["card-1-btn", "card-2-btn", "card-3-btn", "deep-btn"].forEach((id) => {
      const btn = document.getElementById(id);
      let n = 0;
      btn.addEventListener("click", () => {
        n += 1;
        window.__dash.clicks[id] = n;
        btn.classList.toggle("active");
        btn.textContent = btn.textContent.replace(/\\(\\d+\\)/, "(" + n + ")");
      });
    });
    document.getElementById("drag-slider").addEventListener("input", () => { window.__dash.sliderChanges += 1; });
    document.getElementById("rclick-box").addEventListener("contextmenu", (e) => {
      e.preventDefault();
      window.__dash.rightClicks += 1;
      e.target.classList.add("ok");
      e.target.textContent = "Right-click me (" + window.__dash.rightClicks + ")";
    });
  </script>
</body>
</html>`;

  const checkoutHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>HansOn Shop — Checkout</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0d1117; color: #f0f6fc; display: grid; place-items: center; min-height: 100vh; }
  .card { width: 460px; padding: 32px; border-radius: 16px; background: #161b22; border: 1px solid #30363d; }
  h1 { margin: 0 0 8px; font-size: 22px; }
  p.sub { margin: 0 0 20px; color: #8b949e; font-size: 14px; }
  label { display: block; font-size: 13px; color: #c9d1d9; margin-bottom: 12px; }
  input { width: 100%; margin-top: 6px; padding: 10px 12px; border-radius: 10px; border: 1px solid #30363d; background: #0d1117; color: #fff; font-size: 14px; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  button { width: 100%; margin-top: 10px; padding: 12px; border-radius: 10px; border: 0; background: #10b981; color: #05130f; font-weight: 700; font-size: 15px; cursor: pointer; }
</style>
</head>
<body>
  <form class="card" id="checkout-form">
    <h1>Checkout — Studio Pro ($49.00)</h1>
    <p class="sub">Blind local card fill must populate fields cleanly without clicking Pay.</p>
    <label>Cardholder Name
      <input id="cc-name" name="cc-name" autocomplete="cc-name" placeholder="Name on card" />
    </label>
    <label>Card Number
      <input id="cc-number" name="cc-number" autocomplete="cc-number" placeholder="0000 0000 0000 0000" />
    </label>
    <div class="row">
      <label>Expiration (MM/YY)
        <input id="cc-exp" name="cc-exp" autocomplete="cc-exp" placeholder="MM/YY" />
      </label>
      <label>Security Code (CVC)
        <input id="cc-csc" name="cc-csc" autocomplete="cc-csc" placeholder="CVC" />
      </label>
    </div>
    <button type="submit" id="pay-btn">Pay $49.00</button>
  </form>
  <script>
    window.__submitted = false;
    document.getElementById("checkout-form").addEventListener("submit", (e) => {
      e.preventDefault();
      window.__submitted = true;
    });
  </script>
</body>
</html>`;

  return { loginHtml, dashboardHtml, checkoutHtml };
}

test(
  "Real Chrome E2E: Portal Vault search/reveal/autofill login, Wallet/Payment approval blind fill, and Watch/Control desktop fluidity",
  async () => {
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-live-vault-fluid-"));
    const captureDir = process.env.HH_TEST_CAPTURES || "";

    // 1. Configure a real local CLI vault provider + custom local payment bridge in homeDir
    const vaultScript = path.join(homeDir, "vault-cli.mjs");
    writeFileSync(
      vaultScript,
      `#!/usr/bin/env bun
const key = process.argv[2] || "";
const secrets = {
  SHOP_LOGIN_PASS: ${JSON.stringify(TEST_PASS)},
  SHOP_LOGIN_TOTP: ${JSON.stringify(TEST_TOTP)},
  GITHUB_LOGIN_PASS: "GhPass!99",
  STRIPE_LOGIN_PASS: "StripePass!99",
  AWS_PROD_API_KEY: ${JSON.stringify(TEST_API_SECRET)},
};
if (key in secrets) {
  process.stdout.write(secrets[key]);
  process.exit(0);
}
process.exit(1);
`,
    );
    chmodSync(vaultScript, 0o700);

    const paymentScript = path.join(homeDir, "pay-bridge.sh");
    writeFileSync(
      paymentScript,
      `#!/bin/sh
printf '{"id":"card_corp_visa","cardholderName":"Kobby Hanson","number":"${TEST_CARD_PAN}","expMonth":"12","expYear":"2029","code":"${TEST_CARD_CVC}"}\\n'
`,
    );
    chmodSync(paymentScript, 0o700);

    writeFileSync(
      path.join(homeDir, "credential-providers.json"),
      JSON.stringify({
        providers: {
          localvault: {
            kind: "cli",
            executable: process.execPath,
            args: [vaultScript, "$key"],
            checks: [],
            valuePath: [],
          },
        },
        providerOrder: ["localvault"],
        logins: [
          {
            profile: "*",
            flow: "heuristic",
            origin: SHOP_ORIGIN,
            username: TEST_EMAIL,
            passwordKey: "SHOP_LOGIN_PASS",
            totpKey: "SHOP_LOGIN_TOTP",
            label: "HansOn Shop Primary",
          },
          {
            profile: "*",
            flow: "heuristic",
            origin: "https://github.com",
            username: "kxnghans",
            passwordKey: "GITHUB_LOGIN_PASS",
            label: "GitHub Personal",
          },
          {
            profile: "*",
            flow: "heuristic",
            origin: "https://dashboard.stripe.com",
            username: "billing@hansonhub.dev",
            passwordKey: "STRIPE_LOGIN_PASS",
            label: "Stripe Billing",
          },
        ],
        secrets: [
          {
            profile: "*",
            origin: SHOP_ORIGIN,
            secretKey: "AWS_PROD_API_KEY",
            label: "AWS Prod Deploy Key",
          },
        ],
      }),
    );

    const hub = await startLocalDaemon({
      homeDir,
      port: 0,
      relayConfig: null,
      installSignalHandlers: false,
    });
    const { port, adminToken } = hub.daemon;
    const admin = new HansonAdminClient({ homeDir, port, adminToken });
    const portalBase = `http://127.0.0.1:${port}/`;

    const evidence = async (page: Page, name: string) => {
      if (captureDir) {
        await page.screenshot({ path: path.join(captureDir, `${name}.png`) });
      }
    };

    try {
      const profile = await admin.createProfile({ id: "shop", name: "Shop" });
      const created = await admin.createClient("Shop Agent");
      const clientId = created.client.id;
      await admin.grantPolicy({
        clientId,
        profileId: profile.id,
        origin: SHOP_ORIGIN,
        readAllowed: true,
        interactMode: "allow",
      });

      // Configure custom local payment bridge scoped to this client/profile/origin & enable it in Hub Controls.
      writeFileSync(
        path.join(homeDir, "payment-bridges.json"),
        JSON.stringify([
          {
            controlId: "corp_visa",
            clientId,
            profileId: profile.id,
            origin: SHOP_ORIGIN,
            provider: {
              kind: "cli",
              executable: paymentScript,
              args: ["$key"],
              checks: [],
              valuePath: [],
            },
            cards: [{ id: "card_corp_visa", last4: "4242" }],
          },
        ]),
      );
      const currentControls = hub.runtime.store.controls!.read();
      hub.runtime.store.controls!.save(currentControls.revision, {
        ...currentControls.controls,
        hub: {
          ...currentControls.controls.hub,
          agentSecretsSignIn: "allow",
          agentPayments: "ask",
        },
        payments: [
          ...(currentControls.controls.payments ?? []),
          { id: "corp_visa", kind: "cli", enabled: true },
          { id: "stripe_link", kind: "stripe_link", enabled: true },
        ],
      });

      const launched = await admin.launchProfile(profile.id, { headless: true });
      const cdpConn = await chromium.connectOverCDP(`http://127.0.0.1:${launched.cdpPort}`);
      const viewerBrowser = await chromium.launch({
        executablePath: discoverBrowser()?.executablePath,
      });

      try {
        const { loginHtml, dashboardHtml, checkoutHtml } = buildShopPages();
        const remoteCtx = cdpConn.contexts()[0]!;
        await remoteCtx.route(`${SHOP_ORIGIN}/**`, async (route) => {
          const u = new URL(route.request().url());
          if (u.pathname.startsWith("/dashboard")) {
            await route.fulfill({ contentType: "text/html; charset=utf-8", body: dashboardHtml });
            return;
          }
          if (u.pathname.startsWith("/checkout")) {
            await route.fulfill({ contentType: "text/html; charset=utf-8", body: checkoutHtml });
            return;
          }
          await route.fulfill({ contentType: "text/html; charset=utf-8", body: loginHtml });
        });

        // Navigate agent to HTTPS login page
        await hub.runtime.browser.navigate(clientId, profile.id, `${SHOP_ORIGIN}/login`);
        const remotePage = remoteCtx.pages().find((pg) => pg.url().startsWith(SHOP_ORIGIN))!;
        expect(remotePage).toBeTruthy();

        const viewer = await viewerBrowser.newPage({
          viewport: { width: 1280, height: 800 },
          colorScheme: "dark",
        });
        viewer.setDefaultTimeout(12_000);
        const consoleErrors: string[] = [];
        const pageErrors: string[] = [];
        viewer.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 180));
        });
        viewer.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 180)));

        // Authenticate Portal viewer & open Watch -> Control
        await viewer.request.get(`${portalBase}?token=${encodeURIComponent(adminToken)}`);
        await viewer.goto(portalBase);
        await viewer.locator(".workspace-notifications .session-icon").first().click();
        const canvas = viewer.locator(".takeover-overlay canvas[aria-label^='Remote browser view']");
        await canvas.waitFor();
        await viewer.waitForFunction(() => {
          const c = document.querySelector<HTMLCanvasElement>(".takeover-overlay canvas");
          return Boolean(c && c.width > 0 && c.height > 0);
        });

        // ===== PART 1: PORTAL TAKE OVER VAULT SEARCH, E2EE REVEAL, AUTOFILL & WORKING LOGIN =====
        await viewer.getByRole("button", { name: "Take over browser control" }).click();
        await viewer.locator(".takeover-canvas-stage.is-interactive").waitFor();

        // Open Vault Sheet from bottom Control dock
        await viewer.getByRole("button", { name: "Open vaults" }).click();
        const vaultSheet = viewer.locator(".takeover-vault-sheet");
        await vaultSheet.waitFor();
        // Default open shows exact-origin login with TOTP icon
        await vaultSheet.getByText(TEST_EMAIL).waitFor();
        await evidence(viewer, "vault-01-origin-accounts");

        // Vault Search: typo-tolerant search across other origins & unbound secrets
        await vaultSheet.getByRole("button", { name: "Search vaults" }).click();
        const searchInput = vaultSheet.getByRole("searchbox", { name: "Search vaults" });
        await searchInput.waitFor();
        await searchInput.fill("strpe");
        await vaultSheet.getByText("billing@hansonhub.dev").waitFor();
        await evidence(viewer, "vault-02-fuzzy-search");

        await searchInput.fill("aws");
        await vaultSheet.getByText("AWS Prod Deploy Key").waitFor();

        // Exit search back to origin view and test E2EE ephemeral Password Reveal
        await vaultSheet.getByRole("button", { name: "Exit vault search" }).click();
        await vaultSheet.getByRole("button", { name: `Show password for ${TEST_EMAIL}` }).click();
        const revealedCode = vaultSheet.locator(".takeover-password-well code");
        await revealedCode.waitFor({ state: "visible" });
        expect(await revealedCode.textContent()).toBe(TEST_PASS);
        await evidence(viewer, "vault-03-e2ee-reveal");

        // One-tap Fill login (username + password) + one-tap Fill 2FA TOTP code
        await vaultSheet.locator(".takeover-password-well .takeover-vault-fill").click();
        await vaultSheet.waitFor({ state: "hidden" });
        await viewer.waitForTimeout(180);
        expect(await remotePage.locator("#email").inputValue()).toBe(TEST_EMAIL);
        expect(await remotePage.locator("#password").inputValue()).toBe(TEST_PASS);

        // Open Vault again to fill TOTP code cleanly
        await viewer.getByRole("button", { name: "Open vaults" }).click();
        await vaultSheet.waitFor();
        await vaultSheet.getByRole("button", { name: `Fill 2FA code for ${TEST_EMAIL}` }).click();
        await vaultSheet.waitFor({ state: "hidden" });
        await viewer.waitForTimeout(180);
        expect(await remotePage.locator("#otp").inputValue()).toBe(TEST_TOTP);

        // Helper to map remote coordinates to live canvas pixels
        const mapRemoteToViewer = async (rx: number, ry: number) => {
          const box = (await canvas.boundingBox())!;
          const vp = await remotePage.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
          const scale = Math.min(box.width / vp.w, box.height / vp.h);
          return {
            x: box.x + (box.width - vp.w * scale) / 2 + rx * scale,
            y: box.y + (box.height - vp.h * scale) / 2 + ry * scale,
          };
        };
        const remoteCenter = async (sel: string) =>
          remotePage.locator(sel).evaluate((el) => {
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, w: r.width };
          });

        // Click Sign In directly on the remote canvas -> authenticates and loads /dashboard!
        const signInRect = await remoteCenter("#signin-btn");
        const signInPos = await mapRemoteToViewer(signInRect.x, signInRect.y);
        await viewer.mouse.click(signInPos.x, signInPos.y);
        await remotePage.waitForURL((u) => u.pathname.startsWith("/dashboard"), { timeout: 6000 });
        expect(remotePage.url()).toContain("mfa=verified");
        await viewer.waitForTimeout(260);
        await evidence(viewer, "vault-04-logged-in-dashboard");

        // ===== PART 2: CONTROL DESKTOP FLUIDITY (HOVER, DRAG, RIGHT-CLICK, TYPING) + HAND BACK =====
        for (const sel of ["#card-1", "#card-2", "#card-3"]) {
          const c = await remoteCenter(sel);
          const v = await mapRemoteToViewer(c.x, c.y);
          await viewer.mouse.move(v.x, v.y, { steps: 5 });
          await viewer.waitForTimeout(80);
        }
        const sl = await remoteCenter("#drag-slider");
        const slStart = await mapRemoteToViewer(sl.left + sl.w * 0.2, sl.y);
        const slEnd = await mapRemoteToViewer(sl.left + sl.w * 0.85, sl.y);
        await viewer.mouse.move(slStart.x, slStart.y);
        await viewer.mouse.down();
        for (let step = 1; step <= 8; step++) {
          await viewer.mouse.move(slStart.x + ((slEnd.x - slStart.x) * step) / 8, slStart.y);
          await viewer.waitForTimeout(20);
        }
        await viewer.mouse.up();

        const rc = await remoteCenter("#rclick-box");
        const rcv = await mapRemoteToViewer(rc.x, rc.y);
        await viewer.mouse.click(rcv.x, rcv.y, { button: "right" });

        const noteRect = await remoteCenter("#note-input");
        const notePos = await mapRemoteToViewer(noteRect.x, noteRect.y);
        await viewer.mouse.click(notePos.x, notePos.y);
        await viewer.waitForTimeout(100);
        await viewer.keyboard.type("Express shipping!", { delay: 20 });
        await viewer.waitForTimeout(220);

        const dashStats = await remotePage.evaluate(() => ({
          ...(window as unknown as { __dash: { hoverIds: string[]; mouseMoves: number; rightClicks: number; sliderChanges: number } }).__dash,
          sliderVal: Number((document.getElementById("drag-slider") as HTMLInputElement).value),
          noteVal: (document.getElementById("note-input") as HTMLInputElement).value,
        }));
        expect(new Set(dashStats.hoverIds).size).toBe(3);
        expect(dashStats.rightClicks).toBe(1);
        expect(dashStats.sliderVal).toBeGreaterThanOrEqual(75);
        expect(dashStats.sliderChanges).toBeGreaterThanOrEqual(4);
        expect(dashStats.noteVal).toBe("Express shipping!");

        // Hand back to Watch -> Agent smoothly reveals off-screen #deep-btn and clicks checkout link!
        await viewer.getByRole("button", { name: "Hand back control to agent" }).click();
        await viewer.locator(".takeover-canvas-stage.is-watching").waitFor();
        await hub.runtime.browser.interact(clientId, profile.id, { type: "click", selector: "#deep-btn" });
        expect(await remotePage.locator("#deep-btn").textContent()).toContain("(1)");
        await hub.runtime.browser.interact(clientId, profile.id, { type: "scroll", selector: "", direction: "top" });
        await hub.runtime.browser.interact(clientId, profile.id, { type: "click", selector: "#goto-checkout" });
        await remotePage.waitForURL((u) => u.pathname.startsWith("/checkout"), { timeout: 6000 });

        // Close studio overlay so Workspace notifications / approval cards are front and center
        await viewer.getByRole("button", { name: "Close remote studio" }).click();
        await viewer.locator(".takeover-overlay").waitFor({ state: "hidden" });

        // ===== PART 3: WALLET / PAYMENT BRIDGE DISCOVERY, PORTAL 1-TAP APPROVAL & BLIND FILL =====
        const methods = await listPaymentMethods(
          homeDir,
          hub.runtime.store.controls!.read().controls.payments,
          undefined,
          { clientId, profileId: profile.id, origin: SHOP_ORIGIN },
        );
        const corpCard = methods.find((m) => m.last4 === "4242");
        const stripeLink = methods.find((m) => m.provider === "stripe_link");
        expect(corpCard).toBeTruthy();
        expect(stripeLink).toBeTruthy();
        // Zero PAN/CVV in descriptor metadata
        expect(JSON.stringify(methods)).not.toContain(TEST_CARD_PAN);
        expect(JSON.stringify(methods)).not.toContain(TEST_CARD_CVC);

        // Stripe Link returns clean Take Over handoff (never reads card numbers)
        const stripeRes = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          SHOP_ORIGIN,
          stripeLink!.handle,
          { amountHint: "$49.00", merchantHint: "HansOn Shop" },
        );
        expect(stripeRes.status).toBe("consent_required");
        expect(stripeRes.challenge_id).toBeTruthy();
        // Approve Stripe Link challenge via API to verify handoff_required
        await hub.runtime.browser.respondAuthChallenge(stripeRes.challenge_id!, {
          action: "approve",
          accountHandle: stripeLink!.handle,
        });
        const stripeAfterApprove = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          SHOP_ORIGIN,
          stripeLink!.handle,
          { challengeId: stripeRes.challenge_id! },
        );
        expect(stripeAfterApprove.status).toBe("handoff_required");

        // Corporate Visa card under `Ask` triggers live Portal "Fill payment card" approval card!
        const askRes = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          SHOP_ORIGIN,
          corpCard!.handle,
          { amountHint: "$49.00", merchantHint: "HansOn Shop" },
        );
        expect(askRes.status).toBe("consent_required");
        expect(askRes.challenge_id).toBeTruthy();

        // Reload/refresh Portal workspace -> inspect and click Approve on the real Fill payment card!
        await viewer.locator(".page-refresh-btn").click();
        const paymentCard = viewer.locator('section[aria-label="Fill payment card approval"]');
        await paymentCard.waitFor();
        await expect(paymentCard.getByText("Fill payment card")).toBeTruthy();
        await expect(paymentCard.getByText(/4242/)).toBeTruthy();
        await evidence(viewer, "vault-05-payment-approval-card");

        await paymentCard.getByRole("button", { name: /^Fill card$/i }).click();
        await paymentCard.waitFor({ state: "hidden", timeout: 6000 });

        // Agent retries with approved challenge_id -> blind-fills checkout form without clicking Pay!
        const filledRes = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          SHOP_ORIGIN,
          corpCard!.handle,
          { challengeId: askRes.challenge_id! },
        );
        expect(filledRes.status).toBe("payment_filled");
        const { tabId: _filledTabId, ...filledWithoutTabId } = filledRes;
        expect(JSON.stringify(filledWithoutTabId)).not.toContain(TEST_CARD_PAN);
        expect(JSON.stringify(filledWithoutTabId)).not.toContain(TEST_CARD_CVC);

        const checkoutState = await remotePage.evaluate(() => ({
          pan: (document.getElementById("cc-number") as HTMLInputElement).value,
          panRedacted: document.getElementById("cc-number")?.getAttribute("data-hansonhub-secret-field"),
          exp: (document.getElementById("cc-exp") as HTMLInputElement).value,
          csc: (document.getElementById("cc-csc") as HTMLInputElement).value,
          submitted: (window as unknown as { __submitted: boolean }).__submitted,
        }));
        expect(checkoutState.pan.replace(/\s+/g, "")).toBe(TEST_CARD_PAN);
        expect(checkoutState.panRedacted).toBe("1");
        expect(checkoutState.csc).toBe(TEST_CARD_CVC);
        expect(checkoutState.submitted).toBe(false);

        expect(consoleErrors).toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        await viewerBrowser.close().catch(() => {});
        await cdpConn.close().catch(() => {});
      }
    } finally {
      await hub.stop({ stopBrowsers: true });
      await removeDirWithRetry(homeDir);
    }
  },
  90_000,
);

const CUSTOM_ORIGIN = "https://custom-app.hansonhub.test";
const CUSTOM_EMAIL = "alex@custom-app.hansonhub.test";
const CUSTOM_PASS = "MyOwnLocalVault!9921";
const CUSTOM_SECRET = "hh_deploy_secret_77102944";
const CUSTOM_CARD_PAN = "4111111111119012";
const CUSTOM_CARD_CVC = "739";

function buildCustomAppPages() {
  const loginHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Custom App — Sign In</title>
<style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #0d1117; color: #f0f6fc; display: grid; place-items: center; min-height: 100vh; }
  form { width: 380px; padding: 28px; border-radius: 14px; background: #161b22; border: 1px solid #30363d; }
  label { display: block; margin-bottom: 12px; font-size: 13px; }
  input { width: 100%; margin-top: 6px; padding: 10px; border-radius: 8px; border: 1px solid #30363d; background: #0d1117; color: #fff; }
  button { width: 100%; padding: 11px; border-radius: 8px; border: 0; background: #10b981; color: #05130f; font-weight: 700; cursor: pointer; }
</style></head>
<body>
  <form id="custom-login">
    <h1>Custom App Login</h1>
    <label>Email <input id="email" name="email" type="email" autocomplete="username" /></label>
    <label>Password <input id="password" name="password" type="password" autocomplete="current-password" /></label>
    <button type="submit">Sign in</button>
    <div id="err"></div>
  </form>
  <script>
    document.getElementById("custom-login").addEventListener("submit", (e) => {
      e.preventDefault();
      if (document.getElementById("email").value.trim() === "${CUSTOM_EMAIL}" &&
          document.getElementById("password").value === "${CUSTOM_PASS}") {
        window.location.href = "${CUSTOM_ORIGIN}/console";
      } else {
        document.getElementById("err").textContent = "Bad credentials";
      }
    });
  </script>
</body></html>`;

  const consoleHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Custom App — Console</title>
<style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #0d1117; color: #f0f6fc; padding: 40px; }
  .panel { max-width: 520px; padding: 24px; border-radius: 14px; background: #161b22; border: 1px solid #30363d; margin-bottom: 20px; }
  a.btn { display: inline-block; margin-top: 12px; padding: 10px 14px; border-radius: 8px; background: #10b981; color: #05130f; font-weight: 700; text-decoration: none; }
</style></head>
<body>
  <div class="panel">
    <h1>Signed in as ${CUSTOM_EMAIL}</h1>
    <p>Session authenticated via local custom vault.</p>
    <a class="btn" id="open-settings" href="${CUSTOM_ORIGIN}/settings">API Keys & Billing →</a>
  </div>
</body></html>`;

  const settingsHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Custom App — Settings</title>
<style>
  body { margin: 0; font-family: -apple-system, sans-serif; background: #0d1117; color: #f0f6fc; padding: 40px; }
  .panel { max-width: 520px; padding: 24px; border-radius: 14px; background: #161b22; border: 1px solid #30363d; margin-bottom: 20px; }
  input { width: 100%; margin-top: 8px; padding: 10px; border-radius: 8px; border: 1px solid #30363d; background: #0d1117; color: #fff; }
</style></head>
<body>
  <div class="panel">
    <h1>API Keys & Billing</h1>
    <label>Deploy API Secret
      <input id="api-secret" name="api_token" type="password" placeholder="Paste API token" />
    </label>
    <label>Confirmation Code
      <input id="conf-code" name="confirmation_code" type="text" aria-label="Confirmation Code" placeholder="ABC123" />
    </label>
    <label>Last Name
      <input id="last-name" name="last_name" type="text" aria-label="Last Name" placeholder="Hanson" />
    </label>
    <label>Postal Code
      <input id="postal-code" name="postal_code" type="text" aria-label="Postal Code" placeholder="80202" />
    </label>
  </div>
  <form class="panel" id="custom-pay">
    <h2>Billing Card ($24.00)</h2>
    <label>Card number <input id="cc-number" name="cardnumber" autocomplete="cc-number" /></label>
    <label>Expiry <input id="cc-exp" name="cc-exp" autocomplete="cc-exp" /></label>
    <label>CVC <input id="cc-csc" name="cvc" autocomplete="cc-csc" /></label>
    <label>Name <input id="cc-name" name="ccname" autocomplete="cc-name" /></label>
    <button type="submit">Pay $24.00</button>
  </form>
  <script>
    window.__paid = false;
    document.getElementById("custom-pay").addEventListener("submit", (e) => {
      e.preventDefault();
      window.__paid = true;
    });
  </script>
</body></html>`;

  return { loginHtml, consoleHtml, settingsHtml };
}

test(
  "Real Chrome E2E: Custom local vault creation (CLI bind login & secret, vault status, sign_in, insert_secret, reviewed adapter) and Custom local wallet bridge creation (zero-leak)",
  async () => {
    const browserBin = discoverBrowser();
    expect(browserBin?.executablePath).toBeTruthy();

    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-custom-vault-e2e-"));
    // 1. User builds their own zero-cloud local vault CLI script (no Bitwarden/1Password/Infisical)
    const customVaultBin = path.join(homeDir, "my-custom-vault.sh");
    writeFileSync(
      customVaultBin,
      `#!/bin/sh
case "$1" in
  --health) printf '{"status":"verified"}' ;;
  APP_LOGIN_PW) printf '%s' '${CUSTOM_PASS}' ;;
  PROD_DEPLOY_SECRET) printf '%s' '${CUSTOM_SECRET}' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 },
    );
    chmodSync(customVaultBin, 0o700);

    // Register bare custom provider first (zero logins/secrets yet — we'll bind via real CLI!)
    writeFileSync(
      path.join(homeDir, "credential-providers.json"),
      JSON.stringify(
        {
          providerOrder: ["my_vault"],
          providers: {
            my_vault: {
              kind: "cli",
              executable: customVaultBin,
              args: ["$key"],
              healthArgs: ["--health"],
              checks: [],
              valuePath: [],
            },
          },
          logins: [],
          secrets: [],
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );

    // 2. Start isolated daemon so we have a real profile + client
    const hub = await startLocalDaemon({
      homeDir,
      port: 0,
      relayConfig: null,
      installSignalHandlers: false,
    });
    const { port, adminToken } = hub.daemon;
    const baseUrl = `http://127.0.0.1:${port}/`;
    const admin = new HansonAdminClient({ homeDir, port, adminToken });
    const captureDir = process.env.HH_TEST_CAPTURES;
    const evidence = async (page: Page, name: string) => {
      if (captureDir) {
        await page.screenshot({ path: path.join(captureDir, `${name}.png`) });
      }
    };

    try {
      const profile = await admin.createProfile({ id: "customops", name: "CustomOps" });
      const created = await admin.createClient("CustomVaultAgent");
      const clientId = created.client.id;

      // 3. Run real CLI `hansonhub vault bind` for BOTH a domain-bound login AND an origin-bound secret!
      const runCliCapture = async (argv: string[]): Promise<string> => {
        const lines: string[] = [];
        const code = await runCliCommand(parseCliArgs(argv), {
          homeDir,
          stdout: (line) => lines.push(line),
        });
        expect(code).toBe(0);
        return lines.join("\n");
      };

      const bindLoginOut = await runCliCapture([
        "vault",
        "bind",
        "--profile",
        profile.id,
        "--origin",
        CUSTOM_ORIGIN,
        "--vault",
        "my_vault",
        "--key",
        "APP_LOGIN_PW",
        "--kind",
        "login",
        "--username",
        CUSTOM_EMAIL,
        "--label",
        "Custom App Login",
        "--json",
      ]);
      const bindLogin = JSON.parse(bindLoginOut) as { bound: boolean; created: boolean; kind: string; vault: string };
      expect(bindLogin).toMatchObject({ bound: true, created: true, kind: "login", vault: "my_vault" });
      expect(bindLoginOut).not.toContain(CUSTOM_PASS);

      const bindSecretOut = await runCliCapture([
        "vault",
        "bind",
        "--profile",
        profile.id,
        "--origin",
        CUSTOM_ORIGIN,
        "--vault",
        "my_vault",
        "--key",
        "PROD_DEPLOY_SECRET",
        "--kind",
        "secret",
        "--label",
        "Deploy API Secret",
        "--json",
      ]);
      const bindSecret = JSON.parse(bindSecretOut) as { bound: boolean; created: boolean; kind: string; vault: string };
      expect(bindSecret).toMatchObject({ bound: true, created: true, kind: "secret", vault: "my_vault" });
      expect(bindSecretOut).not.toContain(CUSTOM_SECRET);

      // 4. Verify `hansonhub vault status --json` sees my_vault ready with 2 bound entries & ZERO secret values
      const statusOut = await runCliCapture(["vault", "status", "--json"]);
      expect(statusOut).not.toContain(CUSTOM_PASS);
      expect(statusOut).not.toContain(CUSTOM_SECRET);
      const statusJson = JSON.parse(statusOut) as {
        vaults: Array<{ id: string; state: string; mappedCount?: number }>;
      };
      const myVaultRow = statusJson.vaults.find((v) => v.id === "my_vault");
      expect(myVaultRow).toBeTruthy();
      expect(myVaultRow!.state).toBe("ready");
      expect(myVaultRow!.mappedCount).toBe(2);

      // 5. Build a custom local wallet/payment bridge (`my_wallet`) from scratch + enable in Hub Controls
      const customWalletBin = path.join(homeDir, "my-custom-wallet.sh");
      writeFileSync(
        customWalletBin,
        `#!/bin/sh
if [ "$1" = "wallet_card_1" ]; then
  printf '{"id":"wallet_card_1","number":"${CUSTOM_CARD_PAN}","expMonth":"11","expYear":"2029","code":"${CUSTOM_CARD_CVC}","cardholderName":"Alex Custom"}'
  exit 0
fi
exit 1
`,
        { mode: 0o700 },
      );
      chmodSync(customWalletBin, 0o700);

      writeFileSync(
        path.join(homeDir, "payment-bridges.json"),
        JSON.stringify(
          [
            {
              controlId: "my_wallet",
              clientId,
              profileId: profile.id,
              origin: CUSTOM_ORIGIN,
              provider: { kind: "cli", executable: customWalletBin, args: ["$key"], checks: [], valuePath: [] },
              cards: [{ id: "wallet_card_1", last4: "9012" }],
            },
          ],
          null,
          2,
        ),
        { mode: 0o600 },
      );

      // Also register a reviewed local adapter in reviewed-vault-adapters.json to test `propose_vault_plugin`
      const adapterId = randomUUID();
      writeFileSync(
        path.join(homeDir, "reviewed-vault-adapters.json"),
        JSON.stringify(
          [
            {
              id: adapterId,
              clientId,
              profileId: profile.id,
              origin: CUSTOM_ORIGIN,
              provider: { kind: "cli", executable: customVaultBin, args: ["$key"], checks: [], valuePath: [] },
              secretKey: "PROD_DEPLOY_SECRET",
              selector: "#api-secret",
            },
          ],
          null,
          2,
        ),
        { mode: 0o600 },
      );

      // Grant policy & enable custom vault + custom payment bridge + advanced client in Hub Controls
      await admin.grantPolicy({
        clientId,
        profileId: profile.id,
        origin: CUSTOM_ORIGIN,
        readAllowed: true,
        interactMode: "allow",
      });
      const currentControls = hub.runtime.store.controls!.read();
      hub.runtime.store.controls!.save(currentControls.revision, {
        ...currentControls.controls,
        advanced: [clientId],
        hub: {
          ...currentControls.controls.hub,
          agentSecretsSignIn: "allow",
          agentPayments: "ask",
        },
        vaults: [
          ...(currentControls.controls.vaults ?? []).filter((v) => v.id !== "my_vault" && v.id !== "custom"),
          { id: "custom", kind: "cli", enabled: true },
          { id: "my_vault", kind: "cli", enabled: true },
        ],
        payments: [
          ...(currentControls.controls.payments ?? []).filter((p) => p.id !== "my_wallet"),
          { id: "my_wallet", kind: "cli", enabled: true },
        ],
      });

      // Verify custom wallet lists ONLY masked metadata (never PAN/CVC)
      const methods = await listPaymentMethods(
        homeDir,
        hub.runtime.store.controls!.read().controls.payments,
        undefined,
        { clientId, profileId: profile.id, origin: CUSTOM_ORIGIN },
      );
      const customCard = methods.find((m) => m.last4 === "9012");
      expect(customCard).toBeTruthy();
      expect(customCard!.provider).toBe("custom");
      expect(customCard!.last4).toBe("9012");
      expect(JSON.stringify(methods)).not.toContain(CUSTOM_CARD_PAN);
      expect(JSON.stringify(methods)).not.toContain(CUSTOM_CARD_CVC);

      // Launch managed headless Chromium & wire real HTTPS custom-app fixture
      const launched = await admin.launchProfile(profile.id, { headless: true });
      const cdpConn = await chromium.connectOverCDP(`http://127.0.0.1:${launched.cdpPort}`);
      const viewerBrowser = await chromium.launch({
        executablePath: browserBin!.executablePath,
      });

      try {
        const remoteCtx = cdpConn.contexts()[0]!;
        const pages = buildCustomAppPages();
        await remoteCtx.route(`${CUSTOM_ORIGIN}/**`, async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === "/settings") {
            await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pages.settingsHtml });
          } else if (url.pathname === "/console") {
            await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pages.consoleHtml });
          } else {
            await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: pages.loginHtml });
          }
        });

        await hub.runtime.browser.navigate(clientId, profile.id, `${CUSTOM_ORIGIN}/login`);
        const remotePage = remoteCtx.pages().find((pg) => pg.url().startsWith(CUSTOM_ORIGIN))!;
        expect(remotePage).toBeTruthy();

        // 6. Verify real `sign_in` via custom local vault (zero password exposure!)
        const signInRes = await hub.runtime.browser.signInWithVault(clientId, profile.id, CUSTOM_ORIGIN);
        expect(signInRes.status).toBe("signed_in");
        expect(JSON.stringify(signInRes)).not.toContain(CUSTOM_PASS);
        await remotePage.waitForURL(`${CUSTOM_ORIGIN}/console`, { timeout: 6000 });
        await hub.runtime.browser.navigate(clientId, profile.id, `${CUSTOM_ORIGIN}/settings`);
        await remotePage.waitForURL(`${CUSTOM_ORIGIN}/settings`, { timeout: 6000 });

        // 7. Open real Portal in Chrome -> inspect Account & Devices -> Vaults for custom vault + custom wallet
        const viewer = await viewerBrowser.newPage({
          viewport: { width: 1280, height: 860 },
          colorScheme: "dark",
        });
        viewer.setDefaultTimeout(12_000);
        await viewer.request.get(`${baseUrl}?token=${encodeURIComponent(adminToken)}`);
        await viewer.goto(baseUrl, { waitUntil: "domcontentloaded" });
        await viewer.getByRole("tab", { name: /Account & Devices/i }).first().click();
        const vaultsSection = viewer.locator("#vaults");
        await vaultsSection.waitFor();
        await expect(vaultsSection.getByText("My Vault")).toBeTruthy();
        await expect(vaultsSection.getByText("Custom card fills")).toBeTruthy();
        await expect(vaultsSection.getByText("Not verified")).toBeTruthy();
        // Click Verify on My Vault so live --health check marks it Connected (green)
        const customVaultsList = vaultsSection.getByRole("list", { name: "Custom vaults" });
        await customVaultsList.getByRole("button", { name: /^Verify$/i }).click();
        await customVaultsList.locator('.status-dot.is-active, [aria-label="Connected"]').first().waitFor({ timeout: 6000 }).catch(() => {});
        await evidence(viewer, "vault-06-custom-vaults-account");

        // When >=1 vault is configured, unconfigured built-ins fold cleanly behind "Add vault"
        const addVaultsBtn = vaultsSection.getByRole("button", { name: /^Add vault$/i });
        await addVaultsBtn.waitFor();
        await addVaultsBtn.click();
        // Expand "Add custom vault" and confirm Agent setup prompt + Manual CLI guidance
        await vaultsSection.getByRole("button", { name: /Add custom vault/i }).click();
        await vaultsSection.getByRole("button", { name: /Copy agent setup prompt/i }).waitFor();
        await vaultsSection.locator(".vault-custom-section").scrollIntoViewIfNeeded();
        await evidence(viewer, "vault-07-custom-vault-agent-guide");

        // 8. Test `propose_vault_plugin` -> Portal Notifications 1-tap Approve
        const reviewed = listReviewedVaultAdapters(homeDir, { clientId, profileId: profile.id, origin: CUSTOM_ORIGIN });
        expect(reviewed.some((r) => r.adapterId === adapterId)).toBe(true);
        const pluginProp = proposeVaultPlugin(homeDir, { clientId, profileId: profile.id, origin: CUSTOM_ORIGIN }, adapterId);
        expect(pluginProp.adapterId).toBe(adapterId);

        await viewer.getByRole("tab", { name: /Workspace/i }).first().click();
        await viewer.locator(".page-refresh-btn").click();
        const adapterRow = viewer.locator(".pending-row", { hasText: adapterId.slice(0, 8) });
        await adapterRow.waitFor({ timeout: 6000 });
        await adapterRow.getByRole("button", { name: /^Approve$/i }).click();
        await adapterRow.waitFor({ state: "hidden", timeout: 6000 });

        // 9. Test `insert_secret` with custom local vault under Ask -> Portal 1-tap Insert -> zero secret exposure
        const askControls = hub.runtime.store.controls!.read();
        hub.runtime.store.controls!.save(askControls.revision, {
          ...askControls.controls,
          hub: { ...askControls.controls.hub, agentSecretsSignIn: "ask" },
        });
        const secretBindings = listResolvedVaultBindings(homeDir, profile.id, CUSTOM_ORIGIN, "secret");
        const deployBinding = secretBindings.find((b) => b.secretKey === "PROD_DEPLOY_SECRET");
        expect(deployBinding).toBeTruthy();
        const deployHandle = deployBinding!.descriptor.account_handle;
        expect(deployHandle).toBeTruthy();

        const secretAsk = await hub.runtime.browser.insertVaultSecret(
          clientId,
          profile.id,
          CUSTOM_ORIGIN,
          deployHandle,
          { selector: "#api-secret" },
        );
        expect(secretAsk.status).toBe("consent_required");
        expect(secretAsk.challenge_id).toBeTruthy();
        expect(JSON.stringify(secretAsk)).not.toContain(CUSTOM_SECRET);

        await viewer.locator(".page-refresh-btn").click();
        const secretCard = viewer.locator('section[aria-label="Insert secret challenge"]');
        await secretCard.waitFor({ timeout: 6000 });
        await secretCard.getByRole("button", { name: /^Insert$/i }).click();
        await secretCard.waitFor({ state: "hidden", timeout: 6000 });

        const secretFilled = await hub.runtime.browser.insertVaultSecret(
          clientId,
          profile.id,
          CUSTOM_ORIGIN,
          deployHandle,
          { selector: "#api-secret", challengeId: secretAsk.challenge_id! },
        );
        expect(secretFilled.status).toBe("secret_inserted");
        expect(JSON.stringify(secretFilled)).not.toContain(CUSTOM_SECRET);
        const injectedSecret = await remotePage.evaluate(() => ({
          val: (document.getElementById("api-secret") as HTMLInputElement).value,
          redacted: document.getElementById("api-secret")?.getAttribute("data-hansonhub-secret-field"),
        }));
        expect(injectedSecret.val).toBe(CUSTOM_SECRET);
        expect(injectedSecret.redacted).toBe("1");

        // 10. Test custom local wallet/payment bridge blind checkout fill -> Portal 1-tap Fill card -> zero leak, no Pay click
        const payAsk = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          CUSTOM_ORIGIN,
          customCard!.handle,
          { amountHint: "$24.00", merchantHint: "Custom App" },
        );
        expect(payAsk.status).toBe("consent_required");
        await viewer.locator(".page-refresh-btn").click();
        const payCard = viewer.locator('section[aria-label="Fill payment card approval"]');
        await payCard.waitFor({ timeout: 6000 });
        await payCard.getByRole("button", { name: /^Fill card$/i }).click();
        await payCard.waitFor({ state: "hidden", timeout: 6000 });

        const payFilled = await hub.runtime.browser.fillPaymentMethod(
          clientId,
          profile.id,
          CUSTOM_ORIGIN,
          customCard!.handle,
          { challengeId: payAsk.challenge_id! },
        );
        expect(payFilled.status).toBe("payment_filled");
        const { tabId: _payTabId, ...payWithoutTabId } = payFilled;
        expect(JSON.stringify(payWithoutTabId)).not.toContain(CUSTOM_CARD_PAN);
        expect(JSON.stringify(payWithoutTabId)).not.toContain(CUSTOM_CARD_CVC);
        const payState = await remotePage.evaluate(() => ({
          pan: (document.getElementById("cc-number") as HTMLInputElement).value,
          csc: (document.getElementById("cc-csc") as HTMLInputElement).value,
          paid: (window as unknown as { __paid: boolean }).__paid,
        }));
        expect(payState.pan.replace(/\s+/g, "")).toBe(CUSTOM_CARD_PAN);
        expect(payState.csc).toBe(CUSTOM_CARD_CVC);
        expect(payState.paid).toBe(false);

        // 11. Dynamic custom agent form input: 3-field prompt -> partial chat answer replaces with 1 remaining field -> full answer clears card
        const readSnap = await hub.runtime.browser.readPage(clientId, profile.id, { includeSnapshot: true });
        const refFor = (labelNeedle: string) => {
          const match = (readSnap.refs ?? []).find((el) =>
            `${el.name} ${el.context ?? ""}`.toLowerCase().includes(labelNeedle.toLowerCase()),
          );
          expect(match?.ref).toBeTruthy();
          return match!.ref;
        };
        const confRef = refFor("confirmation code");
        const lnameRef = refFor("last name");
        const zipRef = refFor("postal code");

        const form1 = await hub.runtime.browser.requestFormInput(clientId, profile.id, {
          title: "Flight check-in details",
          fields: [
            { ref: confRef, label: "Confirmation code", inputType: "text", required: true },
            { ref: lnameRef, label: "Last name", inputType: "text", required: true },
            { ref: zipRef, label: "Postal code", inputType: "text", required: true },
          ],
        });
        expect(form1.deliverySurface).toBe("dual");
        expect(form1.fieldCount).toBe(3);

        await viewer.locator(".page-refresh-btn").click();
        const formCard1 = viewer.locator('section[aria-label="Flight check-in details"]');
        await formCard1.waitFor({ timeout: 6000 });
        expect(await formCard1.locator("input").count()).toBe(3);

        // User answers Confirmation code + Last name in chat -> agent updates notification to ONLY Postal code!
        const form2 = await hub.runtime.browser.requestFormInput(clientId, profile.id, {
          title: "Flight check-in details",
          replaceChallengeId: form1.challengeId,
          fields: [{ ref: zipRef, label: "Postal code", inputType: "text", required: true }],
        });
        expect(form2.replacedChallengeIds).toContain(form1.challengeId);
        expect(form2.fieldCount).toBe(1);

        await viewer.locator(".page-refresh-btn").click();
        await viewer.waitForFunction(() => {
          const cards = document.querySelectorAll('section[aria-label="Flight check-in details"]');
          return cards.length === 1 && cards[0]!.querySelectorAll("input").length === 1;
        });

        // Unrelated client cannot clear another client's form notification
        const wrongClear = hub.runtime.browser.clearFormInput("other-client", form2.challengeId);
        expect(wrongClear.cleared).toBe(false);

        // User answers final field in chat -> agent clears notification completely!
        const cleared = hub.runtime.browser.clearFormInput(clientId, form2.challengeId);
        expect(cleared.cleared).toBe(true);
        await viewer.locator(".page-refresh-btn").click();
        await formCard1.waitFor({ state: "hidden", timeout: 6000 });
      } finally {
        await viewerBrowser.close().catch(() => {});
        await cdpConn.close().catch(() => {});
      }
    } finally {
      await hub.stop({ stopBrowsers: true });
      await removeDirWithRetry(homeDir);
    }
  },
  90_000,
);
