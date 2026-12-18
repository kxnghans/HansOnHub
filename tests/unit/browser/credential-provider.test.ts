import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { discoverBrowser } from "../../../src/browser/discovery";
import { signInGoogle } from "../../../src/browser/google-login";
import { decodeCredential, mappedAccount, readCredential, type CredentialProvider } from "../../../src/browser/credential-provider";
import { loginSite, localLogin } from "../../../src/browser/local-login";

async function launchFixtureBrowser() {
  const executablePath = discoverBrowser()?.executablePath;
  const launch = () => chromium.launch({ executablePath, timeout: 25000 });
  try {
    return await launch();
  } catch (error) {
    // Windows runners can close Chrome or stall on cold startup before the debugging pipe opens.
    // Retry only startup, before any fixture page or provider request exists.
    const message = error instanceof Error ? error.message : "";
    const isTransientStartup =
      message.includes("Target page, context or browser has been closed") ||
      (error instanceof Error && error.name === "TimeoutError") ||
      /Timeout \d+ms exceeded/i.test(message);
    if (process.platform !== "win32" || !isTransientStartup) throw error;
    return launch();
  }
}

const cli: CredentialProvider = {
  kind: "cli", executable: process.execPath, args: ["-e", "console.log(process.argv.at(-1))", "$key"],
  checks: [], valuePath: [],
};

test("CLI arguments stay literal and failures never return provider output", async () => {
  expect(await readCredential(cli, "fixture; echo second")).toBe("fixture; echo second");
  expect(await readCredential({ ...cli, args: ["-e", 'console.log("example"); process.exit(1)'] }, "key")).toBeUndefined();
  expect(decodeCredential(cli, "two\nlines", "key")).toBeUndefined();
});

test("MCP requires the configured result path, success and matching reference", () => {
  const source: CredentialProvider = {
    kind: "mcp", executable: process.execPath, args: [], tool: "lookup", input: { id: "$key" },
    valuePath: ["content", 0, "text", "$json", "value"],
    checks: [{ path: ["content", 0, "text", "$json", "id"], equals: "$key" }],
  };
  const data = { content: [{ text: JSON.stringify({ id: "one", value: "example" }) }] };
  expect(decodeCredential(source, data, "one")).toBe("example");
  expect(decodeCredential(source, data, "two")).toBeUndefined();
  expect(decodeCredential(source, { content: [{ text: "approve" }] }, "one")).toBeUndefined();
});

test("stdio MCP sends a single reference and selects only a successful matching response", async () => {
  const provider: CredentialProvider = {
    kind:"mcp", executable:process.execPath, tool:"read", input:{id:"$key"},
    args:["-e", `const rl=require("node:readline").createInterface({input:process.stdin});
      rl.on("line", line => {
        const msg = JSON.parse(line);
        if (msg.id === undefined) return;
        const result = msg.method === "initialize"
          ? {protocolVersion:msg.params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:"fixture",version:"1"}}
          : {content:[], structuredContent:{id:msg.params.arguments.id,value:"fixture"}, isError:msg.params.arguments.id!=="allowed"};
        console.log(JSON.stringify({jsonrpc:"2.0",id:msg.id,result}));
      });`],
    valuePath:["structuredContent","value"], checks:[{path:["structuredContent","id"],equals:"$key"}],
  };
  expect(await readCredential(provider,"allowed")).toBe("fixture");
  expect(await readCredential(provider,"denied")).toBeUndefined();
}, 10000);

test("operator form uses only an exact profile and origin with no unattended submit", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "hh-login-"));
  try {
    const entry = { profile: "work", provider: "test", flow: "form", username: "tester", passwordKey: "example",
      loginUrl: "https://example.test/login", usernameSelector: "#email", passwordSelector: "#password", accountSelector: "span" };
    const set = (logins: typeof entry[]) => writeFileSync(path.join(home, "credential-providers.json"),
      JSON.stringify({ providers: { test: cli }, logins }));
    set([entry]);
    expect(loginSite(home, "other", "https://example.test")).toBeUndefined();
    expect(loginSite(home, "work", "https://sub.example.test")).toBeUndefined();
    const site = loginSite(home, "work", "https://example.test");
    expect(site?.unattended).toBe(false);
    set([entry, entry]);
    expect(mappedAccount(home, "work", "https://example.test")).toBeUndefined();
    const browser = await launchFixtureBrowser();
    try {
      const page = await browser.newPage();
      await page.route("**/*", route => route.fulfill({ contentType: "text/html",
        body: '<form><input id="email"><input id="password" type="password"></form>' }));
      expect(await localLogin(page, site!, true)).toBe(false);
      expect(await localLogin(page, site!, false)).toBe(true);
      expect(await page.locator("#email").inputValue()).toBe("tester");
      expect(await page.locator("#password").inputValue()).toBe("example");
    } finally { await browser.close(); }
  } finally { rmSync(home, { recursive: true, force: true }); }
}, 60000);

test("Google checks account and challenge before reading, then rechecks the same document", async () => {
  const browser = await launchFixtureBrowser();
  try {
    const page = await browser.newPage();
    let mode = "ok";
    let reads = 0;
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      let body = '<form><input id="identifierId"><div id="identifierNext"><button type="button" onclick="location.href=\'/challenge/pwd\'">Next</button></div></form>';
      if (mode === "ok") body = body.replace(/<\/?form>/g, "");
      if (url.pathname === "/challenge/pwd") {
        body = '<form><span id="profileIdentifier">' + (mode === "wrong" ? "other" : "test") +
          '@example.test</span><input type="password" name="Passwd"><div id="passwordNext"><button type="button" onclick="location.href=\'https://myaccount.google.com/\'">Next</button></div></form>';
        if (mode === "ok") body = body.replace(/<\/?form>/g, "").replace('id="profileIdentifier"', 'role="link"');
        if (mode === "challenge") body += '<input autocomplete="one-time-code">';
      }
      if (url.hostname === "myaccount.google.com") body = '<a aria-label="Google Account (test@example.test)">Account</a>';
      return route.fulfill({ contentType: "text/html", body });
    });
    const signIn = () => signInGoogle(page, "test@example.test", false, async () => {
      reads++;
      if (mode === "changed") await page.locator("form").evaluate(form => form.setAttribute("action", "https://other.test/"));
      return "fixture";
    });
    mode = "wrong"; expect(await signIn()).toBe("different-account");
    mode = "challenge"; expect(await signIn()).toBe("challenge");
    expect(reads).toBe(0);
    mode = "changed"; expect(await signIn()).toBe("manual");
    expect(await page.locator("input[type=password]").inputValue()).toBe("");
    mode = "ok"; expect(await signIn()).toBe("verified");
    expect(reads).toBe(2);
  } finally { await browser.close(); }
}, 60000);

test("localLogin completes 2-step login walls and fills configured local TOTP codes without leaking on CAPTCHA", async () => {
  const browser = await launchFixtureBrowser();
  try {
    const page = await browser.newPage();
    let step: "user" | "pass" | "otp" | "done" | "captcha" = "user";
    let capturedUser = "";
    let capturedPass = "";
    let capturedOtp = "";
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/next") step = "pass";
      else if (url.pathname === "/auth") step = "otp";
      else if (url.pathname === "/verify") step = "done";
      let body = '<form action="/next"><input id="email"><button id="nextBtn" type="submit">Next</button></form>';
      if (step === "pass") {
        body = '<form action="/auth"><input id="password" type="password"><button id="submitBtn" type="submit">Sign in</button></form>';
      } else if (step === "otp") {
        body = '<form action="/verify"><input id="otp" autocomplete="one-time-code"><button id="submitBtn" type="submit">Verify</button></form>';
      } else if (step === "done") {
        body = '<div id="account">operator@example.test</div>';
      } else if (step === "captcha") {
        body = '<form action="/next"><input id="email"><div data-sitekey="abc"></div><button id="nextBtn" type="submit">Next</button></form>';
      }
      return route.fulfill({ contentType: "text/html", body });
    });

    const site = {
      profile: "work",
      loginUrl: "https://login.example.test/start",
      projectId: "00000000-0000-4000-8000-000000000001",
      environment: "prod",
      folder: "/",
      usernameKey: "USER",
      passwordKey: "PASS",
      totpKey: "OTP",
      usernameSelector: "#email",
      passwordSelector: "#password",
      nextSelector: "#nextBtn",
      submitSelector: "#submitBtn",
      totpSelector: "#otp",
      accountSelector: "#account",
      unattended: true,
    };
    const vault = {
      async read(_s: typeof site, k: string) {
        if (k === "USER") { capturedUser = "operator@example.test"; return capturedUser; }
        if (k === "PASS") { capturedPass = "s3cr3t-pass"; return capturedPass; }
        throw new Error("unexpected key");
      },
      async readTotp(_s: typeof site, k: string) {
        if (k === "OTP") { capturedOtp = "654321"; return capturedOtp; }
        return undefined;
      },
    };

    expect(await localLogin(page, site, true, vault)).toBe(true);
    expect(capturedUser).toBe("operator@example.test");
    expect(capturedPass).toBe("s3cr3t-pass");
    expect(capturedOtp).toBe("654321");

    // CAPTCHA wall still fails closed before reading credentials.
    step = "captcha";
    capturedPass = "";
    expect(await localLogin(page, site, true, vault)).toBe(false);
    expect(capturedPass).toBe("");
  } finally {
    await browser.close();
  }
}, 60000);
