import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright-core";
import { discoverBrowser } from "../../../src/browser/discovery";
import { executeHeuristicSignIn, SignInChallengeRegistry, SignInCircuitBreaker } from "../../../src/browser/local-login";
import { finishScreenshotEvidenceMasks, installScreenshotEvidenceMasks } from "../../../src/browser/page/redaction";
import { runtimeListAuthChallenges, type RuntimeVaultChallengesHost } from "../../../src/browser/runtime/vault-challenges";

const origin = "https://bank.example.test";
const account = "member@example.test";
const form = `<form onsubmit="event.preventDefault(); top.document.body.innerHTML = '<span data-email=&quot;other@example.test&quot;>Account</span><button>Sign out</button>'">
  <label>Customer ID<input id="ident"></label><input type="password"><button>Log in</button></form>`;

function signIn(page: Page, challenges = new SignInChallengeRegistry(), read = () => {}) {
  return executeHeuristicSignIn({
    page, expectedOrigin: origin, requestedOrigin: "https://app.example.test",
    takeoverUrl: "https://portal.example.test", clientId: "client", profileId: "work",
    challenges, circuitBreaker: new SignInCircuitBreaker(),
    binding: { kind: "login", origin, username: account, secretKey: "private-key", totpKey: "private-seed",
      sources: [], descriptor: { account_handle: "login", label: "Personal", vault: "Bitwarden", username: account, origin, kind: "login" } },
    vaultReader: { readSecret: async () => { read(); return { locked: false, value: "fixture-only" }; } },
  });
}

test("combined login searches open roots and same-origin frames, rescans after focus, and never guesses between forms", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: route.request().url().endsWith("/frame") ? form : "<body></body>" }));
    await page.goto(origin);
    await page.evaluate(html => { document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" }).innerHTML = html; }, form);
    const result = await signIn(page);
    expect(result.field_detection).toBe("shadow");
    expect(result.identity_observation).toBe("mismatch");
    expect(JSON.stringify(result)).not.toContain("other@example.test");

    await page.reload();
    await page.setContent('<iframe src="/frame"></iframe>');
    expect((await signIn(page)).field_detection).toBe("iframe");
    await page.setContent('<input aria-label="Online ID">');
    await page.evaluate(html => document.querySelector("input")!.addEventListener("focus", () => { document.body.innerHTML = html; }), form);
    expect((await signIn(page)).field_detection).toBe("late-render");

    await page.setContent(form);
    await page.evaluate(() => document.querySelector("input")!.addEventListener("input", () => {
      document.querySelector("form")!.action = "https://untrusted.example.test";
    }));
    expect((await signIn(page)).status).toBe("blocked");
    expect(await page.locator("input").evaluateAll(fields => fields.every(el => !(el as HTMLInputElement).value))).toBe(true);

    await page.setContent('<div id="host"></div>');
    await page.evaluate(html => {
      document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML =
        html.replace(/onsubmit="[^"]+"/, 'onsubmit="event.preventDefault()"');
    }, form);
    expect(await signIn(page)).toMatchObject({ status: "blocked", field_detection: "shadow" });

    let reads = 0;
    for (const html of [form + form, form.replace("<form ", '<form action="https://untrusted.example.test" '),
      '<iframe src="https://untrusted.example.test/frame"></iframe>']) {
      await page.setContent(html);
      const blocked = await signIn(page, undefined, () => { reads++; });
      expect(blocked.status).toBe("blocked");
      expect(blocked.next_action).toContain("Take Over");
      expect(blocked.summary).toContain(account);
      expect(blocked.summary).toContain("bank.example.test");
      expect(reads).toBe(0);
    }
  } finally {
    await browser.close();
  }
}, 30000);

test("OTP guidance carries only fixed channel information and selected account metadata, with absolute expiry", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
    await page.goto(origin);
    for (const [prompt, method] of [["Use your authenticator app", "authenticator"], ["Check your inbox", "email"],
      ["Sent by SMS", "sms"], ["Enter verification code", "unknown"]]) {
      await page.setContent(prompt + ' 654321 <input autocomplete="one-time-code">');
      const authChallenges = new SignInChallengeRegistry();
      expect((await signIn(page, authChallenges)).status).toBe("otp_required");
      const cards = runtimeListAuthChallenges({ authChallenges } as RuntimeVaultChallengesHost);
      expect(cards[0]).toMatchObject({ method, account, returnHost: "app.example.test" });
      if (method === "authenticator") expect(cards[0]?.source).toContain("Bitwarden");
      if (method === "unknown") expect(cards[0]).toMatchObject({
        source: "Code source unknown", hint: "Possible entry in Bitwarden · Personal",
      });
      if (method === "sms" || method === "email") expect(JSON.stringify(cards)).not.toContain("Bitwarden");
      expect(JSON.stringify(cards)).not.toMatch(/654321|private-key|private-seed/);
      expect(Date.parse(String(cards[0]?.expiresAt))).toBeGreaterThan(Date.now());
    }
  } finally {
    await browser.close();
  }
}, 10000);

test("multi-shadow web-component bank login and Step-2 password-only with search input work without false ambiguity", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
    await page.goto(origin);

    // Separate shadow hosts for username, password, and submit button (Chase MDS / JPUI pattern).
    await page.evaluate(() => {
      document.body.innerHTML = `<form id="f"><div id="u" label="Username"></div><div id="p" label="Password"></div><div id="b"></div></form>`;
      const u = document.querySelector("#u")!.attachShadow({ mode: "open" });
      u.innerHTML = `<input type="text">`;
      const p = document.querySelector("#p")!.attachShadow({ mode: "open" });
      p.innerHTML = `<input type="password">`;
      const b = document.querySelector("#b")!.attachShadow({ mode: "open" });
      b.innerHTML = `<button type="button">Sign in</button>`;
      b.querySelector("button")!.addEventListener("click", () => {
        document.body.innerHTML = `<span data-email="member@example.test">Account</span><button>Sign out</button>`;
      });
    });
    const multiShadow = await signIn(page);
    expect(multiShadow).toMatchObject({ status: "signed_in", field_detection: "shadow", identity_observation: "match" });

    // Step-2 password-only page alongside an unrelated search bar must not abort as ambiguous.
    await page.setContent(`
      <header><input type="text" placeholder="Search"></header>
      <form onsubmit="event.preventDefault(); document.body.innerHTML = '<span data-email=&quot;member@example.test&quot;>Account</span><button>Sign out</button>'">
        <input type="password" name="password"><button type="submit">Sign in</button>
      </form>
    `);
    const step2 = await signIn(page);
    expect(step2).toMatchObject({ status: "signed_in", identity_observation: "match" });

    // Phone push Portal card preserves challengeNumber alongside VerificationGuidance, while MCP omits it.
    await page.setContent(`<p>Check your phone. Tap Yes on the prompt and tap <samp>42</samp> to approve sign-in.</p>`);
    const authChallenges = new SignInChallengeRegistry();
    const pushRes = await signIn(page, authChallenges);
    expect(pushRes.status).toBe("push_approval_required");
    expect("challenge_number" in pushRes).toBe(false);
    const pushCards = runtimeListAuthChallenges({ authChallenges } as RuntimeVaultChallengesHost);
    expect(pushCards[0]).toMatchObject({ kind: "phone_push", method: "push", account, returnHost: "app.example.test", challengeNumber: "42" });
  } finally {
    await browser.close();
  }
}, 20000);

test("expired system and sign-in challenges are pruned before listing or responding", () => {
  const authChallenges = new SignInChallengeRegistry();
  const common = { clientId: "client", profileId: "work", origin, ttlMs: 0 };
  const launch = authChallenges.create({ ...common, kind: "auto_launch", accountHandle: "system:launch" });
  const otp = authChallenges.create({ ...common, kind: "otp" });
  expect(runtimeListAuthChallenges({ authChallenges } as RuntimeVaultChallengesHost)).toEqual([]);
  expect(authChallenges.approve(launch.challengeId)).toBeNull();
  expect(authChallenges.get(otp.challengeId)).toBeNull();
});

test("screenshot evidence masks redact SVG links, SVG tokens, and open shadow-DOM fields without masking SVG style", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
    await page.goto(origin);
    await page.setContent(`
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="300" height="120">
        <style id="svg-style">/* hsn_secret_token_999999 */</style>
        <a id="svg-href" href="https://bank.example.test/invite/secret123456"><text y="20">Invite</text></a>
        <a id="svg-xlink" xlink:href="https://bank.example.test/reset-password/secret654321"><text y="40">Reset</text></a>
        <text id="svg-token" y="60">hsn_abcdef1234567890</text>
        <text id="svg-safe" y="80">Welcome back</text>
      </svg>
      <div id="host"></div>
    `);
    await page.evaluate(() => {
      const sr = document.getElementById("host")!.attachShadow({ mode: "open" });
      sr.innerHTML = `<input id="shadow-pw" type="password" value="s3cr3t"><span id="shadow-tok">hsn_shadow12345678</span>`;
    });
    await installScreenshotEvidenceMasks(page);
    const masked = await page.evaluate(() => {
      const sr = document.getElementById("host")!.shadowRoot!;
      const has = (el: Element | null) => el?.getAttribute("data-hansonhub-evidence-redact") === "1";
      return {
        svgStyle: has(document.getElementById("svg-style")),
        svgHref: has(document.getElementById("svg-href")),
        svgXlink: has(document.getElementById("svg-xlink")),
        svgToken: has(document.getElementById("svg-token")),
        svgSafe: has(document.getElementById("svg-safe")),
        shadowPw: has(sr.getElementById("shadow-pw")),
        shadowTok: has(sr.getElementById("shadow-tok")),
      };
    });
    expect(masked).toEqual({
      svgStyle: false,
      svgHref: true,
      svgXlink: true,
      svgToken: true,
      svgSafe: false,
      shadowPw: true,
      shadowTok: true,
    });
    expect(await finishScreenshotEvidenceMasks(page)).toBe(true);
  } finally {
    await browser.close();
  }
}, 20_000);
