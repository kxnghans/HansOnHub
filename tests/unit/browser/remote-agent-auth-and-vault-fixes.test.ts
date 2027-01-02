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
    // Pre-submit missing vault reads refund the attempt and do not lock out subsequent agent-driven retries (Principle #9).
    expect(breaker.isTripped("mac", "https://appstoreconnect.apple.com")).toBe(false);
    expect(breaker.getAttemptCount("mac", "https://appstoreconnect.apple.com")).toBe(0);
  });

  it("preserves explicit profile scopes, derives scoped IDs, exports >200 rows, and isolates synced bindings (HH-52/HH-59)", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const {
      readLocalVaultBindingsForCloudSync,
      writeSyncedAccountVaultBindings,
    } = await import("../../../src/browser/vault/setup");
    const { listVaultAccounts } = await import("../../../src/browser/vault/bindings");

    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-vault-scope-"));
    try {
      const secrets = Array.from({ length: 205 }, (_, i) => ({
        profile: i === 0 ? "work" : i === 1 ? "personal" : "*",
        origin: i <= 1 ? "https://shared.example.com" : `https://svc${i}.example.com`,
        provider: i === 1 ? "bitwarden" : "infisical",
        secretKey: i <= 1 ? "SHARED_KEY" : `KEY_${i}`,
      }));
      fs.writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            infisical: { kind: "cli", executable: process.execPath, args: ["-e", "console.log('ok')"], checks: [], valuePath: [] },
            bitwarden: { kind: "cli", executable: process.execPath, args: ["-e", "console.log('ok')"], checks: [], valuePath: [] },
          },
          providerOrder: ["infisical"],
          logins: [
            {
              profile: "work",
              flow: "heuristic",
              origin: "https://work-only.example.com",
              provider: "infisical",
              username: "alice@example.com",
              passwordKey: "WORK_PASS",
            },
            {
              profile: "personal",
              flow: "heuristic",
              origin: "https://work-only.example.com",
              provider: "bitwarden",
              username: "alice@example.com",
              passwordKey: "WORK_PASS",
            },
          ],
          secrets,
        })
      );

      const exported = readLocalVaultBindingsForCloudSync(home);
      // No silent 200-row truncation.
      expect(exported.length).toBe(207);

      const workLogin = exported.find((r) => r.kind === "login" && r.profile_scope === "work");
      const personalLogin = exported.find((r) => r.kind === "login" && r.profile_scope === "personal");
      expect(workLogin).toBeDefined();
      expect(personalLogin).toBeDefined();
      expect(workLogin?.id).not.toBe(personalLogin?.id);

      // Synced profile-specific binding must NOT match other profiles, and revoked IDs stay hidden.
      writeSyncedAccountVaultBindings(
        home,
        [
          {
            id: "avb_work_only",
            profile_scope: "work",
            origin: "https://only-work.example.com",
            kind: "login",
            flow: "heuristic",
            provider_hint: "infisical",
            username: "bob@example.com",
            secret_key: "BOB_PASS",
          },
          {
            id: "avb_revoked",
            profile_scope: "*",
            origin: "https://revoked.example.com",
            kind: "login",
            flow: "heuristic",
            provider_hint: "infisical",
            username: "old@example.com",
            secret_key: "OLD_PASS",
          },
        ],
        { pairingIdentityHash: "pair_hash_1", revokedIds: ["avb_revoked"], authoritative: true }
      );
      expect(listVaultAccounts(home, "work", "https://only-work.example.com")).toHaveLength(1);
      expect(listVaultAccounts(home, "personal", "https://only-work.example.com")).toHaveLength(0);
      expect(listVaultAccounts(home, "work", "https://revoked.example.com")).toHaveLength(0);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("withholds unclassified or undecoded QR images (even with generic Sign in text) and passes verified sign-in URL QRs through (HH-57)", async () => {
    const { detectAuthWallHeuristics, isVerifiedSignInQr } = await import(
      "../../../src/browser/login/auth-wall-detection"
    );
    expect(isVerifiedSignInQr(null, "Scan this code")).toBe(false);
    expect(isVerifiedSignInQr(null, "Sign in")).toBe(false);
    expect(isVerifiedSignInQr(null, "Scan this QR code to sign in")).toBe(false);
    expect(isVerifiedSignInQr("", "Scan this QR code to sign in")).toBe(false);
    expect(isVerifiedSignInQr(null, "")).toBe(false);
    expect(isVerifiedSignInQr("otpauth://totp/App?secret=ABC", "Sign in")).toBe(false);
    expect(isVerifiedSignInQr("otpauth-migration://offline?data=abc", "Sign in")).toBe(false);
    expect(isVerifiedSignInQr("FIDO:/1234567890", "Sign in")).toBe(false);
    expect(isVerifiedSignInQr("opaque-unrecognized-blob", "Sign in")).toBe(false);
    expect(isVerifiedSignInQr(null, "Log in to set up your authenticator app")).toBe(false);
    expect(isVerifiedSignInQr("https://accounts.google.com/qr?token=xyz", "")).toBe(true);
    expect(isVerifiedSignInQr("signin://challenge/abc", "Sign in")).toBe(true);

    const unclassifiedPage = {
      url: () => "https://accounts.example.com/qr",
      frames: () => [],
      evaluate: async () => ({
        originMatches: true,
        blocker: "qr_required",
        qrRawPayload: null,
        qrDataUrl: "data:image/png;base64,UNVERIFIED_IMAGE",
        qrPixels: null,
        bodyTextSample: "Sign in",
        pushNumber: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
        hasAccountChooser: false,
        ssoOptions: [],
        hasPasskeyFallback: false,
      }),
    } as unknown as Page;

    const suppressed = await detectAuthWallHeuristics(unclassifiedPage, "https://accounts.example.com");
    expect(suppressed.blocker).toBe("qr_required");
    expect(suppressed.qrSuppressed).toBe(true);
    expect(suppressed.qrSuppressionReason).toBe("unclassified");
    expect(suppressed.qrRawPayload).toBeNull();
    expect(suppressed.qrDataUrl).toBeNull();

    const verifiedPage = {
      url: () => "https://accounts.example.com/qr",
      frames: () => [],
      evaluate: async () => ({
        originMatches: true,
        blocker: "qr_required",
        qrRawPayload: "https://accounts.example.com/qr?t=123",
        qrDataUrl: "data:image/png;base64,SAFE_SIGN_IN_QR",
        qrPixels: null,
        bodyTextSample: "Sign in with QR code",
        pushNumber: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
        hasAccountChooser: false,
        ssoOptions: [],
        hasPasskeyFallback: false,
      }),
    } as unknown as Page;

    const verified = await detectAuthWallHeuristics(verifiedPage, "https://accounts.example.com");
    expect(verified.qrSuppressed).toBe(false);
    expect(verified.qrDataUrl).toBe("data:image/png;base64,SAFE_SIGN_IN_QR");
  });

  it("clicks passkey password fallback at most once per document and bounds follow-up waits to the remaining deadline (HH-67)", async () => {
    let fallbackClicks = 0;
    let passwordVisible = false;
    let evalCount = 0;

    const makeFakeElement = (opts: {
      tag: "BUTTON" | "INPUT";
      id?: string;
      text?: string;
      type?: string;
      disabled?: boolean;
      hidden?: boolean;
    }) => {
      const attrs = new Map<string, string>();
      if (opts.type) attrs.set("type", opts.type);
      return {
        tagName: opts.tag,
        id: opts.id ?? "",
        type: opts.type ?? "",
        textContent: opts.text ?? "",
        disabled: opts.disabled ?? false,
        readOnly: false,
        hidden: opts.hidden ?? false,
        value: opts.tag === "INPUT" && opts.type === "email" ? "alice@example.com" : "",
        form: null,
        getAttribute: (k: string) => attrs.get(k) ?? null,
        hasAttribute: (k: string) => attrs.has(k),
        setAttribute: (k: string, v: string) => {
          attrs.set(k, v);
        },
        matches: () => Boolean(opts.disabled),
        getClientRects: () => (opts.hidden ? [] : [{ width: 120, height: 32 }]),
        getBoundingClientRect: () => (opts.hidden ? { width: 0, height: 0 } : { width: 120, height: 32 }),
        parentElement: null,
        dispatchEvent: () => true,
        click: () => {
          if (opts.id === "continue-password") {
            fallbackClicks += 1;
            // Reveal only the SECOND password input after a short delay while leaving #continue-password visible.
            setTimeout(() => {
              passwordVisible = true;
            }, 60);
          }
        },
      };
    };

    const page = {
      url: () => "https://accounts.example.com/login",
      frames: () => [],
      mainFrame: () => ({}),
      waitForURL: async () => undefined,
      locator: () => ({
        first: () => ({
          waitFor: async () => {
            throw new Error("should not call unbounded .first().waitFor");
          },
          inputValue: async () => "secret",
          fill: async () => undefined,
          click: async () => undefined,
          press: async () => undefined,
        }),
      }),
      evaluate: async (fn: (...args: unknown[]) => unknown, arg?: unknown) => {
        evalCount += 1;
        const fnSrc = fn.toString();
        // Initial auth wall detection: username-first step 1.
        if (evalCount === 1) {
          return {
            originMatches: true,
            blocker: null,
            qrRawPayload: null,
            hasUsername: true,
            hasPassword: false,
            hasOtp: false,
            hasNextOrSubmit: true,
          };
        }
        // Step 1 evaluate: return clicked_next.
        if (fnSrc.includes("clicked_next") || fnSrc.includes("step1_user_ready")) {
          return "clicked_next";
        }
        // Run actual waitForPasswordOrPasskeyFallback / step2 logic against synthetic DOM.
        const prevDoc = (globalThis as Record<string, unknown>).document;
        const prevStyle = (globalThis as Record<string, unknown>).getComputedStyle;
        const prevEl = (globalThis as Record<string, unknown>).HTMLElement;
        const prevInput = (globalThis as Record<string, unknown>).HTMLInputElement;
        const fallbackBtn = makeFakeElement({
          tag: "BUTTON",
          id: "continue-password",
          text: "Continue with Password",
        });
        const hiddenPass = makeFakeElement({ tag: "INPUT", type: "password", hidden: true });
        const realPass = makeFakeElement({ tag: "INPUT", type: "password", hidden: !passwordVisible });
        const baseObj = {};
        Object.setPrototypeOf(fallbackBtn, baseObj);
        Object.setPrototypeOf(hiddenPass, baseObj);
        Object.setPrototypeOf(realPass, baseObj);
        const FakeBase = function () {} as unknown as { prototype: object };
        FakeBase.prototype = baseObj;

        (globalThis as Record<string, unknown>).HTMLElement = FakeBase;
        (globalThis as Record<string, unknown>).HTMLInputElement = FakeBase;
        (globalThis as Record<string, unknown>).getComputedStyle = () => ({
          display: "block",
          visibility: "visible",
          opacity: "1",
          overflow: "visible",
          overflowY: "visible",
        });
        (globalThis as Record<string, unknown>).document = {
          location: { origin: "https://accounts.example.com" },
          baseURI: "https://accounts.example.com/login",
          querySelector: (sel: string) => (sel === "#continue-password" ? fallbackBtn : null),
          querySelectorAll: (sel: string) => {
            if (sel.includes('type="password"')) return [hiddenPass, realPass];
            if (sel.includes("button")) return [fallbackBtn];
            return [];
          },
        };
        try {
          if (fnSrc.includes("postChallengeSelector") || fnSrc.includes("twoFactorTextSource")) {
            return {
              originMatches: true,
              blocker: null,
              qrRawPayload: null,
              hasUsername: false,
              hasPassword: false,
              hasOtp: false,
              hasNextOrSubmit: false,
            };
          }
          if (fnSrc.includes("data-hansonhub-fallback-clicked") || fnSrc.includes("isEditableVisibleInput")) {
            return fn(arg);
          }
          if (fnSrc.includes("submitted_no_btn")) {
            return "submitted";
          }
          return false;
        } finally {
          (globalThis as Record<string, unknown>).document = prevDoc;
          (globalThis as Record<string, unknown>).getComputedStyle = prevStyle;
          (globalThis as Record<string, unknown>).HTMLElement = prevEl;
          (globalThis as Record<string, unknown>).HTMLInputElement = prevInput;
        }
      },
    } as unknown as Page;

    const breaker = new SignInCircuitBreaker();
    const startMs = Date.now();
    await executeHeuristicSignIn({
      page,
      clientId: "cli_test",
      profileId: "work",
      expectedOrigin: "https://accounts.example.com",
      binding: {
        descriptor: {
          account_handle: "acct-pk",
          vault: "infisical",
          label: "Alice",
          username: "alice@example.com",
          origin: "https://accounts.example.com",
          kind: "login",
        },
        kind: "login",
        origin: "https://accounts.example.com",
        username: "alice@example.com",
        secretKey: "PASS_KEY",
        sources: [],
      },
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:work",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ value: "s3cr3t", locked: false }) },
    });

    expect(fallbackClicks).toBe(1);
    expect(passwordVisible).toBe(true);
    expect(Date.now() - startMs).toBeLessThan(6500);
  });

  it("does not misclassify authenticated Stripe-like dashboards with passive reCAPTCHA frames as sign_in_wall", async () => {
    const { isSignInRoute, observePageAuth } = await import("../../../src/browser/page/auth-observation");
    expect(isSignInRoute("https://dashboard.stripe.com/login_success?redirect=%2Facct_123")).toBe(false);
    expect(isSignInRoute("https://dashboard.stripe.com/login")).toBe(true);
    expect(isSignInRoute("https://accounts.pixieset.com/dashboard/")).toBe(false);
    expect(isSignInRoute("https://accounts.pixieset.com/login")).toBe(true);
    expect(isSignInRoute("https://accounts.google.com/")).toBe(true);

    const mockDashboardPage = {
      isClosed: () => false,
      url: () => "https://dashboard.stripe.com/acct_1UhNV84n4KQzWWFg/dashboard",
      frames: () => [
        { url: () => "https://dashboard.stripe.com/acct_1UhNV84n4KQzWWFg/dashboard" },
        { url: () => "https://www.recaptcha.net/recaptcha/api2/anchor?k=abc" },
      ],
      evaluate: async () => ({
        hasErrorPanel: false,
        hasExplicitAuthSignal: false,
        hasVisibleAntiBotWidget: false,
        hasAntiBotInterstitialText: false,
        hasVisiblePassword: false,
        hasVisibleIdentifierInput: false,
        hasVisibleLoginForm: false,
        hasLoginPassword: false,
        hasDedicatedSignInForm: false,
        hasTwoStepSignInForm: false,
        hasVisibleChallenge: false,
        hasFederatedLogin: false,
        hasHeaderLoginCta: false,
        trimmedText: "Home – HansOnCreations – Stripe Balances $0.00 Gross volume API keys",
        bodyTextLength: 1400,
        hasInteractiveContent: true,
      }),
    } as unknown as Page;

    const observed = await observePageAuth(mockDashboardPage, 200);
    expect(observed.status).toBe("authenticated");
    expect(observed.advisory).toBeUndefined();
  });

  it("prioritizes visible login forms over HTTP 403 on Cloudflare-style SPA login walls", async () => {
    const { observePageAuth } = await import("../../../src/browser/page/auth-observation");
    const mockCloudflareLogin = {
      isClosed: () => false,
      url: () => "https://dash.cloudflare.com/login",
      frames: () => [{ url: () => "https://dash.cloudflare.com/login" }],
      evaluate: async () => ({
        hasErrorPanel: false,
        hasExplicitAuthSignal: false,
        hasVisibleAntiBotWidget: false,
        hasAntiBotInterstitialText: false,
        hasVisiblePassword: true,
        hasVisibleIdentifierInput: true,
        hasVisibleLoginForm: false,
        hasLoginPassword: false,
        hasDedicatedSignInForm: true,
        hasTwoStepSignInForm: false,
        hasVisibleChallenge: false,
        hasFederatedLogin: true,
        hasHeaderLoginCta: false,
        trimmedText: "Sign in to Cloudflare Email Password Sign in",
        bodyTextLength: 260,
        hasInteractiveContent: true,
      }),
    } as unknown as Page;

    const observed = await observePageAuth(mockCloudflareLogin, 403);
    expect(observed.status).toBe("needs_reauth");
    expect(observed.advisory?.signal_reason).toBe("visible_login_form");
  });

  it("ignores stale synced vault bindings when pairingIdentityHash mismatches or config is unpaired", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const {
      computeVaultPairingIdentityHash,
      writeSyncedAccountVaultBindings,
    } = await import("../../../src/browser/vault/setup");
    const { listVaultAccounts } = await import("../../../src/browser/vault/bindings");
    const { resolveKeychainBackend, writeLocalConfig } = await import("../../../src/core/config-store");

    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-vault-pair-check-"));
    const prevKeychainMode = process.env.HANSONHUB_KEYCHAIN_MODE;
    process.env.HANSONHUB_KEYCHAIN_MODE = "file";
    try {
      fs.writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            testvault: {
              kind: "cli",
              executable: process.execPath,
              args: ["-e", "console.log('ok')"],
              checks: [],
              valuePath: [],
            },
          },
          providerOrder: ["testvault"],
          logins: [],
          secrets: [],
        })
      );

      const token = `hsn_node_${"7".repeat(64)}`;
      const matchingHash = computeVaultPairingIdentityHash({
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        nodeId: "node-paired-1",
        accessToken: token,
      });

      writeSyncedAccountVaultBindings(
        home,
        [
          {
            id: "avb_pair_bound",
            profile_scope: "work",
            origin: "https://pair-check.example.com",
            kind: "login",
            flow: "heuristic",
            provider_hint: "testvault",
            username: "carol@example.com",
            secret_key: "CAROL_PASS",
          },
        ],
        { pairingIdentityHash: matchingHash, authoritative: true }
      );

      // Unpaired config.json must ignore stale cached bindings.
      writeLocalConfig(home, { supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co" });
      expect(listVaultAccounts(home, "work", "https://pair-check.example.com")).toHaveLength(0);

      // Paired config.json with matching pairingIdentityHash allows cached bindings.
      writeLocalConfig(home, {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        cloudNodeId: "node-paired-1",
      });
      resolveKeychainBackend(home, { HANSONHUB_KEYCHAIN_MODE: "file" }).setSecret(
        "cloudAccessToken",
        token
      );
      expect(listVaultAccounts(home, "work", "https://pair-check.example.com")).toHaveLength(1);

      // Mismatched nodeId / token invalidates cached bindings immediately.
      writeLocalConfig(home, {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        cloudNodeId: "node-other-2",
      });
      expect(listVaultAccounts(home, "work", "https://pair-check.example.com")).toHaveLength(0);
    } finally {
      if (prevKeychainMode === undefined) {
        delete process.env.HANSONHUB_KEYCHAIN_MODE;
      } else {
        process.env.HANSONHUB_KEYCHAIN_MODE = prevKeychainMode;
      }
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("respects Hub Controls (Ask vs Allow) for arbitrary-named Infisical vault_folder keys in sign_in & insert_secret without exposing secret values", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { listVaultAccountsAsync, resolveVaultBindingByHandleAsync } = await import(
      "../../../src/browser/credential-provider"
    );
    const { runtimeSignInWithVault } = await import("../../../src/browser/runtime/vault-sign-in");
    const { runtimeInsertVaultSecret, runtimeListAuthChallenges } = await import(
      "../../../src/browser/runtime/vault-challenges"
    );
    const { SessionKeepAlive } = await import("../../../src/browser/session-keepalive");

    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-folder-arbitrary-"));
    try {
      // Fake Infisical CLI script returning an arbitrarily-named key (not domain- or name-bound).
      const fakeInfisical = path.join(home, "infisical");
      fs.writeFileSync(
        fakeInfisical,
        `#!/bin/sh
if [ "$1" = "profile" ]; then
  printf 'CURRENT NAME SESSION DOMAIN\\n* default active https://app.infisical.com\\n'
  exit 0
fi
if [ "$1" = "secrets" ] && [ "$2" = "get" ]; then
  if [ "$3" = "MY_RANDOM_CUSTOM_VAR" ]; then
    printf 'super-secret-value-123'
    exit 0
  fi
  exit 1
fi
printf '[{"secretKey":"MY_RANDOM_CUSTOM_VAR","secretValue":"super-secret-value-123"}]'
`,
        { mode: 0o755 },
      );

      fs.writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            infisical: {
              kind: "cli",
              executable: fakeInfisical,
              args: ["secrets", "get", "$key", "--plain", "--expand=false", "--silent"],
              checks: [],
              valuePath: [],
            },
          },
          providerOrder: ["infisical"],
          infisicalScope: {
            projectId: "11111111-1111-4111-8111-111111111111",
            environment: "dev",
            folder: "/browser",
          },
          logins: [],
          secrets: [],
        }),
      );

      const origin = "https://arbitrary-site.example.com";
      const listed = await listVaultAccountsAsync(home, "mac", origin);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.scope).toBe("vault_folder");
      const folderHandle = listed[0]!.account_handle;

      const resolvedForLogin = await resolveVaultBindingByHandleAsync(home, "mac", origin, folderHandle, "login");
      expect(resolvedForLogin?.secretKey).toBe("MY_RANDOM_CUSTOM_VAR");

      const authChallenges = new SignInChallengeRegistry();
      const signInBreaker = new SignInCircuitBreaker();
      const keepAlive = new SessionKeepAlive({
        isProfileIdle: () => true,
        getAttachedContext: () => null,
      });

      let filledSecretCount = 0;
      const mockPage = {
        isClosed: () => false,
        url: () => `${origin}/settings`,
        frames: () => [{ url: () => `${origin}/settings`, isDetached: () => false }],
        evaluate: async (_fn: unknown, arg?: unknown) => {
          const payload = arg as { sel?: string; val?: string } | undefined;
          if (payload?.val === "super-secret-value-123") {
            filledSecretCount += 1;
            return true;
          }
          return true;
        },
      } as unknown as Page;

      const fakeTab = { tabId: "tab_1", page: mockPage } as unknown as Parameters<
        Parameters<typeof runtimeSignInWithVault>[0]["rememberTakeoverTarget"]
      >[0];

      const makePolicy = (mode: "ask" | "allow") =>
        ({
          evaluateNavigation: () => ({ allowed: true, reasonCode: "ALLOWED" }),
          evaluateAgentSecretsSignIn: () => ({
            mode,
            allowed: mode === "allow",
            requiresApproval: mode === "ask",
            reasonCode: mode === "allow" ? "ALLOWED" : "AGENT_SECRETS_CONSENT_REQUIRED",
            origin,
          }),
          normalizeOrigin: (u: string) => new URL(u).origin,
        }) as unknown as Parameters<typeof runtimeSignInWithVault>[0]["policy"];

      const makeHost = (mode: "ask" | "allow") => ({
        homeDir: home,
        policy: makePolicy(mode),
        authChallenges,
        signInBreaker,
        keepAlive,
        tabs: {
          getExistingTab: () => fakeTab,
          ownedTabs: () => [fakeTab],
        } as unknown as Parameters<typeof runtimeSignInWithVault>[0]["tabs"],
        buildTakeoverUrl: () => "https://hansonhub.dev/portal/?focus=takeover:mac",
        clearPassiveAndResetBreakers: () => {},
        enqueueClientOp: async <T,>(_p: string, _c: string, op: () => Promise<T>) => op(),
        rememberTakeoverTarget: () => undefined,
        requireExistingClientTab: async () => fakeTab,
        surfacePageAuthChallenge: async () => null,
        tryAutoHeadedFallback: async () => null,
        watchPageChallenges: () => {},
      });

      const askSignInHost = makeHost("ask");
      const allowSignInHost = makeHost("allow");

      // 1. Calling sign_in WITHOUT accountHandle still never auto-picks an unbound folder key (even under Allow).
      const noHandleRes = await runtimeSignInWithVault(allowSignInHost, "cli_1", "mac", origin);
      expect(noHandleRes.status).toBe("blocked");

      // 2. Under Ask, sign_in WITH the explicit arbitrary folder handle + username requires 1-tap Portal confirmation
      //    and rejects tampering with username after approval.
      const consentRes = await runtimeSignInWithVault(askSignInHost, "cli_1", "mac", origin, {
        accountHandle: folderHandle,
        username: "user@example.com",
      });
      expect(consentRes.status).toBe("consent_required");
      expect(consentRes.challenge_id).toBeTruthy();
      expect(consentRes.accounts?.[0]?.username).toBe("user@example.com");

      const portalChallenges = runtimeListAuthChallenges({
        ...askSignInHost,
        challengeE2ee: {} as never,
        challengeE2eePublicJwk: null,
        resolveBoundChallengePage: () => mockPage,
      });
      const acctChallenge = portalChallenges.find((c) => c.id === consentRes.challenge_id);
      expect(acctChallenge?.kind).toBe("account_select");
      expect(acctChallenge?.rememberOrigin).toBeUndefined();

      authChallenges.approve(consentRes.challenge_id!, { selectedHandle: folderHandle });
      const tamperedUsername = await runtimeSignInWithVault(askSignInHost, "cli_1", "mac", origin, {
        accountHandle: folderHandle,
        username: "attacker@evil.example",
        challengeId: consentRes.challenge_id!,
      });
      expect(tamperedUsername.status).toBe("blocked");
      expect(tamperedUsername.summary).toContain("does not match");

      // 3. Under Ask, insert_secret with custom selector requires Portal confirmation & blocks selector swap.
      const makeSecretHost = (mode: "ask" | "allow") => ({
        ...makeHost(mode),
        challengeE2ee: {} as never,
        challengeE2eePublicJwk: null,
        resolveBoundChallengePage: () => mockPage,
      });
      const askSecretHost = makeSecretHost("ask");
      const secretConsent = await runtimeInsertVaultSecret(askSecretHost, "cli_1", "mac", origin, folderHandle, {
        selector: "#api-key-input",
      });
      expect(secretConsent.status).toBe("consent_required");
      authChallenges.approve(secretConsent.challenge_id!, { selectedHandle: folderHandle });
      const tamperedSelector = await runtimeInsertVaultSecret(askSecretHost, "cli_1", "mac", origin, folderHandle, {
        selector: "#public-comment",
        challengeId: secretConsent.challenge_id!,
      });
      expect(tamperedSelector.status).toBe("blocked");
      expect(tamperedSelector.summary).toContain("CHALLENGE_BINDING_CHANGED");

      // 4. Under Allow, insert_secret executes DIRECTLY with zero Portal confirmation popup & zero secret leakage.
      const allowSecretHost = makeSecretHost("allow");
      const directInserted = await runtimeInsertVaultSecret(allowSecretHost, "cli_1", "mac", origin, folderHandle, {
        selector: "#api-key-input",
      });
      expect(directInserted.status).toBe("secret_inserted");
      expect(filledSecretCount).toBe(1);
      expect(JSON.stringify(directInserted)).not.toContain("super-secret-value-123");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("discovers non-domain-bound Bitwarden logins & Secure Notes plus 1Password logins/secrets/health without leaking values", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const {
      listBitwardenUnboundBindings,
      listOnePasswordBindings,
      verifyVaultHealth,
      inspectVaultHealth,
    } = await import("../../../src/browser/credential-provider");

    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-global-vaults-"));
    try {
      const fakeBw = path.join(home, "bw");
      const fakeOp = path.join(home, "op");
      fs.writeFileSync(fakeBw, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      fs.writeFileSync(fakeOp, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      fs.writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: fakeBw, args: ["get", "password", "$key"], checks: [], valuePath: [] },
            "1password": { kind: "cli", executable: fakeOp, args: ["read", "$key", "--no-newline"], checks: [], valuePath: [] },
          },
          providerOrder: ["bitwarden", "1password"],
          logins: [],
        }),
      );

      // Bitwarden non-domain-bound Type 1 Login (no URI) + Type 2 Secure Note
      const bwUnbound = await listBitwardenUnboundBindings(
        home,
        "https://app.example.com",
        undefined,
        async () =>
          JSON.stringify([
            {
              id: "11111111-1111-4111-8111-111111111111",
              type: 1,
              name: "Legacy Portal",
              login: { username: "ops@example.com", password: "RAW_BW_PASSWORD", totp: "JBSWY3DPEHPK3PXP" },
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              type: 2,
              name: "Stripe Webhook Key",
              notes: "whsec_RAW_NOTE_SECRET",
            },
          ]),
      );
      expect(bwUnbound).toHaveLength(2);
      expect(bwUnbound[0]?.descriptor).toMatchObject({ kind: "login", scope: "vault_folder", username: "ops@example.com" });
      expect(bwUnbound[0]?.totpKey).toBe("11111111-1111-4111-8111-111111111111");
      expect(bwUnbound[1]?.descriptor).toMatchObject({ kind: "secret", scope: "vault_folder" });
      expect(bwUnbound[1]?.sources[0]?.kind === "cli" && bwUnbound[1]?.sources[0]?.args).toEqual([
        "get",
        "notes",
        "$key",
        "--nointeraction",
      ]);
      expect(JSON.stringify(bwUnbound.map((b) => b.descriptor))).not.toContain("RAW_BW_PASSWORD");
      expect(JSON.stringify(bwUnbound.map((b) => b.descriptor))).not.toContain("whsec_RAW_NOTE_SECRET");

      // 1Password URL-bound Login + non-domain-bound API Credential & Secure Note
      const opResult = await listOnePasswordBindings(
        home,
        "https://app.example.com",
        undefined,
        async () =>
          JSON.stringify([
            {
              id: "op_login_1",
              title: "Example App",
              category: "LOGIN",
              additional_information: "alice@example.com",
              urls: [{ href: "https://app.example.com/login" }],
            },
            {
              id: "op_api_2",
              title: "OpenAI Prod Key",
              category: "API_CREDENTIAL",
              additional_information: "",
            },
          ]),
      );
      expect(opResult.boundLogins).toHaveLength(1);
      expect(opResult.boundLogins[0]?.descriptor).toMatchObject({
        vault: "1password",
        kind: "login",
        username: "alice@example.com",
        origin: "https://app.example.com",
      });
      expect(opResult.unboundItems).toHaveLength(1);
      expect(opResult.unboundItems[0]?.descriptor).toMatchObject({
        vault: "1password",
        kind: "secret",
        scope: "vault_folder",
      });

      // 1Password health probe (`op whoami --format=json`) reports verified & ready without leaking account info
      const verifiedHealth = await verifyVaultHealth(home, inspectVaultHealth(home), async (src, args) => {
        if (src.executable === fakeOp && args[0] === "whoami") {
          return JSON.stringify({ url: "https://my.1password.com", email: "alice@example.com", account_uuid: "ACCT123" });
        }
        return JSON.stringify({ status: "unlocked" });
      });
      const opHealth = verifiedHealth.find((v) => v.id === "1password");
      expect(opHealth?.state).toBe("ready");
      expect(opHealth?.verification).toBe("verified");
      expect(JSON.stringify(opHealth)).not.toContain("ACCT123");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("parses CLI Infisical Direct API universal_auth flags and supports EU region in remote setup schema", async () => {
    const { parseCliArgs } = await import("../../../src/cli/args");
    const { VaultSetupConnectSchema } = await import("../../../packages/contracts/src/vault-setup");

    const parsed = parseCliArgs([
      "vault",
      "connect",
      "infisical",
      "--project-id",
      "11111111-1111-4111-8111-111111111111",
      "--env",
      "prod",
      "--folder",
      "/browser",
      "--auth",
      "universal_auth",
      "--api-url",
      "https://eu.infisical.com",
    ]);
    expect(parsed).toEqual({
      command: "vault",
      subcommand: "connect",
      provider: "infisical",
      authMode: "universal_auth",
      apiUrl: "https://eu.infisical.com",
      projectId: "11111111-1111-4111-8111-111111111111",
      environment: "prod",
      folder: "/browser",
      json: false,
    });

    const euRemote = VaultSetupConnectSchema.parse({
      apiUrl: "https://eu.infisical.com",
      projectId: "11111111-1111-4111-8111-111111111111",
      environment: "prod",
      folder: "/browser",
      authMode: "universal_auth",
      clientId: "client-id-12345678",
      clientSecret: "client-secret-12345678",
    });
    expect(euRemote.apiUrl).toBe("https://eu.infisical.com");
  });

  it("classifies /two-factor OTP walls as auth_challenge_detected and allows filling login 2FA codes while still blocking disable-2fa", async () => {
    const { isSignInRoute, observePageAuth } = await import("../../../src/browser/page/auth-observation");
    const { detectSensitiveActionCategory } = await import("../../../src/browser/page/common");

    expect(isSignInRoute("https://dash.cloudflare.com/two-factor")).toBe(true);
    expect(detectSensitiveActionCategory("fill", 'input[name="two-factor-code"]')).toBeUndefined();
    expect(detectSensitiveActionCategory("click", 'button[id="disable-two-factor"]')).toBe("password_change");
    expect(detectSensitiveActionCategory("click", 'button[id="disable-2fa"]')).toBe("password_change");

    const mock2faPage = {
      isClosed: () => false,
      url: () => "https://dash.cloudflare.com/two-factor",
      frames: () => [{ url: () => "https://dash.cloudflare.com/two-factor" }],
      evaluate: async () => ({
        hasErrorPanel: false,
        hasExplicitAuthSignal: false,
        hasVisibleAntiBotWidget: false,
        hasAntiBotInterstitialText: false,
        hasVisiblePassword: false,
        hasVisibleIdentifierInput: false,
        hasVisibleLoginForm: false,
        hasLoginPassword: false,
        hasDedicatedSignInForm: false,
        hasTwoStepSignInForm: false,
        hasVisibleChallenge: true,
        hasFederatedLogin: false,
        hasHeaderLoginCta: false,
        trimmedText: "Verify with your email Enter the 7-digit code we just sent to your email.",
        bodyTextLength: 200,
        hasInteractiveContent: true,
      }),
    } as unknown as Page;

    const observed = await observePageAuth(mock2faPage, 403);
    expect(observed.status).toBe("needs_reauth");
    expect(observed.advisory?.signal_reason).toBe("auth_challenge_detected");
  });
});
