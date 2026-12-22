import { describe, expect, it } from "bun:test";
import { executeHeuristicSignIn, SignInChallengeRegistry, SignInCircuitBreaker } from "../../../src/browser/local-login";
import { readCredentialWithStatus } from "../../../src/browser/vault/readers";
import { observePageAuth } from "../../../src/browser/page/auth-observation";
import type { ResolvedVaultBinding } from "../../../src/browser/vault/bindings";
import type { Page } from "playwright-core";

function createMockPage(params: {
  url: string;
  title?: string;
  bodyText?: string;
  hasPassword?: boolean;
  hasEmail?: boolean;
  hasFederated?: boolean;
  hasSignInSubmit?: boolean;
  hasHcaptchaIframe?: boolean;
}): Page {
  const {
    url,
    title = "",
    bodyText = "",
    hasPassword = false,
    hasEmail = false,
    hasFederated = false,
    hasSignInSubmit = false,
    hasHcaptchaIframe = false,
  } = params;

  const page = {
    isClosed: () => false,
    url: () => url,
    frames: () => [],
    mainFrame: () => ({}),
    evaluate: async (fn: (...args: unknown[]) => unknown, arg?: unknown) => {
      const fakeEl = (opts: {
        tagName: string;
        type?: string;
        text?: string;
        attrs?: Record<string, string>;
      }) => {
        const el = Object.create(
          opts.tagName === "INPUT" ? FakeHtmlInputElement.prototype : FakeHtmlElement.prototype,
        );
        el.tagName = opts.tagName;
        el.type = opts.type ?? "";
        el.value = opts.text ?? "";
        el.textContent = opts.text ?? "";
        el.disabled = false;
        el.readOnly = false;
        el.offsetWidth = 100;
        el.offsetHeight = 32;
        el.getClientRects = () => [{ width: 100, height: 32 }];
        el.getAttribute = (name: string) => opts.attrs?.[name] ?? null;
        el.hasAttribute = (name: string) => Boolean(opts.attrs && name in opts.attrs);
        el.matches = () => false;
        el.contains = () => false;
        return el;
      };

      class FakeHtmlElement {}
      class FakeHtmlInputElement extends FakeHtmlElement {}

      const prevWindow = (globalThis as Record<string, unknown>).window;
      const prevDocument = (globalThis as Record<string, unknown>).document;
      const prevLocation = (globalThis as Record<string, unknown>).location;
      const prevHtmlElement = (globalThis as Record<string, unknown>).HTMLElement;
      const prevHtmlInput = (globalThis as Record<string, unknown>).HTMLInputElement;

      const parsed = new URL(url);
      const inputs: Array<{ type?: string }> = [];
      const buttons: unknown[] = [];
      const iframes: unknown[] = [];

      if (hasPassword) {
        inputs.push(fakeEl({ tagName: "INPUT", type: "password", attrs: { type: "password" } }));
      }
      if (hasEmail) {
        inputs.push(fakeEl({ tagName: "INPUT", type: "email", attrs: { type: "email" } }));
      }
      if (hasFederated) {
        buttons.push(fakeEl({ tagName: "BUTTON", text: "Continue with Google" }));
      }
      if (hasSignInSubmit) {
        buttons.push(fakeEl({ tagName: "BUTTON", text: "Sign in" }));
      }
      if (hasHcaptchaIframe) {
        iframes.push(
          fakeEl({
            tagName: "IFRAME",
            attrs: { src: "https://newassets.hcaptcha.com/captcha/v1/widget", title: "Widget containing checkbox for hCaptcha security challenge" },
          }),
        );
      }

      const fakeDoc = {
        title,
        location: parsed,
        body: { innerText: bodyText },
        querySelectorAll: (sel: string) => {
          if (sel === 'input[type="password"]') return hasPassword ? [inputs[0]] : [];
          if (sel.includes('input[type="email"]')) return hasEmail ? inputs.filter((i) => i.type === "email") : [];
          if (sel.includes("hcaptcha") || sel.includes("turnstile") || sel.includes("captcha")) {
            return hasHcaptchaIframe ? iframes : [];
          }
          if (sel.includes("button")) return buttons;
          return [];
        },
        querySelector: () => null,
      };

      (globalThis as Record<string, unknown>).HTMLElement = FakeHtmlElement;
      (globalThis as Record<string, unknown>).HTMLInputElement = FakeHtmlInputElement;
      (globalThis as Record<string, unknown>).document = fakeDoc;
      (globalThis as Record<string, unknown>).location = parsed;
      (globalThis as Record<string, unknown>).window = {
        getComputedStyle: () => ({ display: "block", visibility: "visible" }),
      };
      try {
        return fn(arg);
      } finally {
        (globalThis as Record<string, unknown>).window = prevWindow;
        (globalThis as Record<string, unknown>).document = prevDocument;
        (globalThis as Record<string, unknown>).location = prevLocation;
        (globalThis as Record<string, unknown>).HTMLElement = prevHtmlElement;
        (globalThis as Record<string, unknown>).HTMLInputElement = prevHtmlInput;
      }
    },
  };

  return page as unknown as Page;
}

describe("Remote-agent auth classification & vault diagnostic fixes", () => {
  it("classifies Cloudflare Turnstile / Browser-not-supported verification walls as auth_challenge_detected (never authenticated)", async () => {
    const page = createMockPage({
      url: "https://dash.cloudflare.com/?__cf_chl_rt_tk=abc123",
      title: "Just a moment...",
      bodyText:
        "dash.cloudflare.com Performing security verification Browser not supported Your browser does not support the security verification required by dash.cloudflare.com.",
    });

    const obs200 = await observePageAuth(page, 200);
    expect(obs200.status).toBe("needs_reauth");
    expect(obs200.advisory?.signal_reason).toBe("auth_challenge_detected");

    const obs403 = await observePageAuth(page, 403);
    expect(obs403.status).toBe("needs_reauth");
    expect(obs403.advisory?.signal_reason).toBe("auth_challenge_detected");
  });

  it("classifies hCaptcha walls (including cross-origin child frame URLs) as auth_challenge_detected", async () => {
    const page = createMockPage({
      url: "https://supabase.com/dashboard/sign-in?returnTo=%2Forg",
      title: "Sign in | Supabase",
      bodyText: "Welcome back Sign in to your account",
      hasPassword: true,
      hasEmail: true,
      hasHcaptchaIframe: false,
    });
    // Simulate Supabase's cross-origin hCaptcha child frame where outer DOM has no visible iframe[src] match.
    (page as unknown as { frames: () => Array<{ url: () => string }> }).frames = () => [
      { url: () => "https://supabase.com/dashboard/sign-in?returnTo=%2Forg" },
      { url: () => "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html" },
    ];

    const obs = await observePageAuth(page, 200);
    expect(obs.status).toBe("needs_reauth");
    expect(obs.advisory?.signal_reason).toBe("auth_challenge_detected");
  });

  it("classifies Google /v3/signin/rejected headless rejection as auth_challenge_detected", async () => {
    const page = createMockPage({
      url: "https://accounts.google.com/v3/signin/rejected?idnf=test@gmail.com",
      title: "Sign in - Google Accounts",
      bodyText: "Couldn’t sign you in This browser or app may not be secure.",
    });

    const obs = await observePageAuth(page, 200);
    expect(obs.status).toBe("needs_reauth");
    expect(obs.advisory?.signal_reason).toBe("auth_challenge_detected");
  });

  it("classifies modern SPA full-page login walls (e.g. Control Portal /portal/) as visible_login_form + needs_reauth", async () => {
    const page = createMockPage({
      url: "https://hansonhub.dev/portal/",
      title: "HansOnHub Control Portal",
      bodyText: "Sign in to HansOnHub Continue with Google Continue with GitHub Email Password Sign in",
      hasPassword: true,
      hasEmail: true,
      hasFederated: true,
      hasSignInSubmit: true,
    });

    const obs = await observePageAuth(page, 200);
    expect(obs.status).toBe("needs_reauth");
    expect(obs.advisory?.signal_reason).toBe("visible_login_form");
  });

  it("classifies missing vault secrets as VAULT_SECRET_NOT_FOUND without leaking stderr or tripping the breaker", async () => {
    const missingOutcome = await readCredentialWithStatus(
      {
        kind: "cli",
        executable: process.execPath,
        args: ["-e", 'console.error("Error: secret not found for key"); process.exit(1);'],
        checks: [],
        valuePath: [],
      },
      "BROWSER_APPLE_HANSONCREATION",
    );
    expect(missingOutcome).toEqual({ locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" });

    const binding: ResolvedVaultBinding = {
      descriptor: {
        account_handle: "login:infisical:39f9eb06b71e",
        vault: "infisical",
        label: "hansoncreationz@gmail.com (infisical)",
        username: "hansoncreationz@gmail.com",
        origin: "https://appstoreconnect.apple.com",
        kind: "login",
        scope: "origin_bound",
      },
      kind: "login",
      origin: "https://appstoreconnect.apple.com",
      username: "hansoncreationz@gmail.com",
      secretKey: "BROWSER_APPLE_HANSONCREATION",
      sources: [],
      requiresConfirmation: false,
    };

    const breaker = new SignInCircuitBreaker();
    const challenges = new SignInChallengeRegistry();
    const fakeLoginPage = {
      url: () => "https://appstoreconnect.apple.com/login",
      frames: () => [],
      mainFrame: () => ({}),
      evaluate: async () => ({
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        hasUsername: true,
        hasPassword: true,
        hasOtp: false,
        hasNextOrSubmit: true,
      }),
    } as unknown as Page;

    const result = await executeHeuristicSignIn({
      page: fakeLoginPage,
      clientId: "cli_test",
      profileId: "mac",
      expectedOrigin: "https://appstoreconnect.apple.com",
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:mac",
      challenges,
      circuitBreaker: breaker,
      vaultReader: {
        readSecret: async () => ({ locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" }),
      },
    });

    expect(result.status).toBe("blocked");
    expect(result.error_code).toBe("VAULT_SECRET_NOT_FOUND");
    expect(result.summary).toContain("BROWSER_APPLE_HANSONCREATION");
    expect(result.next_action).toContain("hansonhub vault bind");
    // 1-try circuit breaker still trips to prevent hammering a misconfigured vault binding.
    expect(breaker.isTripped("mac", "https://appstoreconnect.apple.com")).toBe(true);
  });
});
