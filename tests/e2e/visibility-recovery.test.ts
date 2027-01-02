import { afterAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright-core";
import { discoverBrowser } from "../../src/browser/discovery";
import type { VisibilityEvidenceCategory } from "../../src/contracts";
import { classifyVisibilityEvidence } from "../../src/browser/runtime/headless-fallback/detection";
import { observeAccountIdentity } from "../../src/browser/page/auth-observation";

const openBrowsers = new Set<Browser>();
afterAll(async () => {
  for (const browser of openBrowsers) await Promise.race([browser.close().catch(() => {}), Bun.sleep(3_000)]);
  openBrowsers.clear();
});

const origin = "https://fixture.example.test";
const longArticle = `<article>${"Our documentation explains how to update your browser and browser requirements. ".repeat(40)}</article>`;
const fixtures: Array<[string, string, VisibilityEvidenceCategory | null]> = [
  ["/v3/signin/rejected", "<p>Couldn't sign you in</p><p>This browser or app may not be secure.</p>", "browser_rejected"],
  ["/chase", "<h1>Unsupported browser</h1><p>Update your browser to continue.</p>", "browser_rejected"],
  ["/v3/signin/challenge/pk", "<p>Complete sign-in using your passkey</p><button>Try another way</button>", "passkey_required"],
  ["/otp", '<input autocomplete="one-time-code" aria-label="code">', "otp_required"],
  ["/captcha", '<div class="cf-turnstile" style="width:300px;height:65px">Verify</div>', "human_verification"],
  ["/limited", "<h1>Too many requests</h1><p>Rate limit exceeded. Try again later.</p>", "rate_limited"],
  ["/docs", longArticle, null],
  ["/login", '<form><input name="email"><input type="password" name="p"><button>Sign in</button></form>', null],
];

test("classifies destination evidence site-independently without ordinary-page false positives", async () => {
  const candidate = await discoverBrowser();
  if (!candidate) throw new Error("Chromium is required for the visibility recovery fixture.");
  const browser = await chromium.launch({ executablePath: candidate.executablePath, headless: true, args: ["--no-sandbox"] });
  openBrowsers.add(browser);
  try {
    const page = await browser.newPage();
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      const hit = fixtures.find(([p]) => p === path);
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>t</title><body>${hit?.[1] ?? ""}</body>` });
    });
    for (const [path, , expected] of fixtures) {
      await page.goto(origin + path);
      expect({ path, category: await classifyVisibilityEvidence(page) }).toEqual({ path, category: expected });
    }
    // Transport-level 429 is rate_limited even when the body has no readable cue.
    await page.goto(origin + "/login");
    expect(await classifyVisibilityEvidence(page, { httpStatus: 429 })).toBe("rate_limited");
  } finally {
    await Promise.race([browser.close().catch(() => {}), Bun.sleep(3_000)]);
    openBrowsers.delete(browser);
  }
}, 30000);

test("observeAccountIdentity ignores team/contact tables and detects mismatches only in account chrome", async () => {
  const candidate = await discoverBrowser();
  if (!candidate) throw new Error("Chromium is required for the visibility recovery fixture.");
  const browser = await chromium.launch({ executablePath: candidate.executablePath, headless: true, args: ["--no-sandbox"] });
  openBrowsers.add(browser);
  try {
    const page = await browser.newPage();
    const pages: Record<string, string> = {
      "/team": `<!doctype html><body>
        <header><button>Sign out</button></header>
        <main>
          <div data-testid="user-list">
            <table><tbody>
              <tr><td data-email="teammate@example.com">Teammate</td><td data-account-email="billing@example.com">Billing</td></tr>
              <tr><td data-account-handle="other-handle">Other</td></tr>
            </tbody></table>
          </div>
          <span data-email="contact@example.com">Contact</span>
        </main>
      </body>`,
      "/header-mismatch": `<!doctype html><body>
        <header><span data-account-email="wrong@example.com">wrong@example.com</span><button>Sign out</button></header>
        <main><p>Dashboard</p></main>
      </body>`,
      "/nav-mismatch": `<!doctype html><body>
        <nav><span data-email="wrong@example.com">Account</span><button>Log out</button></nav>
        <main><p>Dashboard</p></main>
      </body>`,
      "/meta-mismatch": `<!doctype html><head><meta name="user-login" content="wrong-user"></head><body><main><p>Dashboard</p></main></body>`,
      "/header-match": `<!doctype html><body>
        <header><span data-account-email="alice@example.com">alice@example.com</span><button>Sign out</button></header>
        <main><table><tbody><tr><td data-email="teammate@example.com">Teammate</td></tr></tbody></table></main>
      </body>`,
    };
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ contentType: "text/html", body: pages[path] ?? "<body></body>" });
    });

    await page.goto(`${origin}/team`);
    expect(await observeAccountIdentity(page, origin, "alice@example.com")).toBe("unknown");
    expect(await observeAccountIdentity(page, origin, "alice-handle")).toBe("unknown");

    await page.goto(`${origin}/header-mismatch`);
    expect(await observeAccountIdentity(page, origin, "alice@example.com")).toBe("mismatch");

    await page.goto(`${origin}/nav-mismatch`);
    expect(await observeAccountIdentity(page, origin, "alice@example.com")).toBe("mismatch");

    await page.goto(`${origin}/meta-mismatch`);
    expect(await observeAccountIdentity(page, origin, "alice-user")).toBe("mismatch");

    await page.goto(`${origin}/header-match`);
    expect(await observeAccountIdentity(page, origin, "alice@example.com")).toBe("match");
  } finally {
    await Promise.race([browser.close().catch(() => {}), Bun.sleep(3_000)]);
    openBrowsers.delete(browser);
  }
}, 30000);
