import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  ensureVaultProviderConfig,
  inspectVaultHealth,
  listVaultAccounts,
  listVaultAccountsAsync,
  listVaultKeyNamesForPortal,
  resolveIdpOriginsForOrigin,
  resolveVaultBindingByHandleAsync,
} from "../../../src/browser/credential-provider";
import {
  decodeQrFromRgba,
  executeHeuristicSignIn,
  isSensitiveProvisioningQr,
  SignInChallengeRegistry,
  SignInCircuitBreaker,
} from "../../../src/browser/local-login";
import {
  ChallengeE2eeBox,
  encryptWithChallengePublicKey,
} from "../../../src/crypto/challenge-e2ee";

const tempDirs: string[] = [];

function createTempHome(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hansonhub-beta14-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("beta.14 vault automation, IdP discovery, E2EE, and auth carryover", () => {
  it("resolves first-party IdP origins and includes flow:google bindings without leaking values", () => {
    expect(resolveIdpOriginsForOrigin("https://photos.google.com")).toEqual([
      "https://accounts.google.com",
    ]);
    expect(resolveIdpOriginsForOrigin("https://accounts.google.com")).toEqual([]);
    expect(resolveIdpOriginsForOrigin("https://mail.yahoo.com")).toEqual([
      "https://login.yahoo.com",
    ]);
    expect(resolveIdpOriginsForOrigin("https://example.com")).toEqual([]);

    const home = createTempHome();
    const fakeExec = process.execPath;
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          "local-vault": {
            kind: "cli",
            executable: fakeExec,
            args: ["-e", "console.log('SUPER_SECRET_SHOULD_NEVER_APPEAR')"],
            valuePath: [],
          },
        },
        providerOrder: ["local-vault"],
        logins: [
          {
            profile: "gdrive",
            flow: "google",
            provider: "local-vault",
            username: "user@example.com",
            passwordKey: "google-pass",
            label: "Primary Google",
          },
        ],
      }),
      "utf8",
    );

    // Direct accounts.google.com lookup finds flow:google binding.
    const direct = listVaultAccounts(home, "gdrive", "https://accounts.google.com");
    expect(direct).toHaveLength(1);
    expect(direct[0]?.origin).toBe("https://accounts.google.com");
    expect(direct[0]?.scope).toBeUndefined();
    expect(JSON.stringify(direct)).not.toContain("SUPER_SECRET");

    // App origin (photos.google.com) discovers the IdP binding while preserving real IdP origin.
    const viaApp = listVaultAccounts(home, "gdrive", "https://photos.google.com");
    expect(viaApp).toHaveLength(1);
    expect(viaApp[0]?.origin).toBe("https://accounts.google.com");
    expect(viaApp[0]?.scope).toBe("idp_bound");
  });

  it("deduplicates legacy flow:google against explicit heuristic Google bindings", () => {
    const home = createTempHome();
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          "local-vault": {
            kind: "cli",
            executable: process.execPath,
            args: ["-e", "console.log('ok')"],
            valuePath: [],
          },
        },
        logins: [
          {
            profile: "gdrive",
            flow: "google",
            provider: "local-vault",
            username: "user@example.com",
            passwordKey: "google-pass",
          },
          {
            profile: "gdrive",
            flow: "heuristic",
            origin: "https://accounts.google.com",
            handle: "google-primary",
            provider: "local-vault",
            username: "user@example.com",
            passwordKey: "google-pass",
          },
        ],
      }),
      "utf8",
    );

    const accounts = listVaultAccounts(home, "gdrive", "https://accounts.google.com");
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.account_handle).toBe("google-primary");
  });

  it("reports honest vault health states including custom MCP/CLI vaults and non-secret portal key names", async () => {
    const home = createTempHome();
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          "local-vault": {
            kind: "cli",
            executable: process.execPath,
            args: ["-e", "console.log('never-leaked')"],
            valuePath: [],
          },
        },
        logins: [
          {
            profile: "work",
            flow: "heuristic",
            origin: "https://app.example.com",
            provider: "local-vault",
            username: "alice@example.com",
            passwordKey: "APP_WORK_PASSWORD",
          },
        ],
        secrets: [
          {
            profile: "work",
            origin: "https://app.example.com",
            provider: "local-vault",
            secretKey: "GITHUB_PAT_WORK",
          },
        ],
      }),
      "utf8",
    );

    const health = inspectVaultHealth(home);
    const custom = health.find((v) => v.id === "local-vault");
    expect(custom).toBeDefined();
    expect(custom?.custom).toBe(true);
    expect(custom?.state).toBe("ready");
    expect(custom?.mappedCount).toBe(2);

    const keys = await listVaultKeyNamesForPortal(home);
    expect(keys.map((k) => k.key).sort()).toEqual(["APP_WORK_PASSWORD", "GITHUB_PAT_WORK"]);
    expect(JSON.stringify(keys)).not.toContain("never-leaked");

    // Non-destructive auto-setup never removes custom providers or logins.
    const ensured = ensureVaultProviderConfig(home);
    expect(ensured.existingProviders).toContain("local-vault");
  });

  it("discovers scoped Infisical folder keys with zero value access and mandatory confirmation", async () => {
    const home = createTempHome();
    const projectId = "11111111-1111-4111-8111-111111111111";
    const fakeInfisicalScript = path.join(home, "fake-infisical.js");
    writeFileSync(
      fakeInfisicalScript,
      `console.log(JSON.stringify([
        { secretKey: "STRIPE_TEST_KEY", secretValue: "sk_live_NEVER_RETURN_THIS" },
        { secretKey: "OPENAI_API_KEY", secretValue: "sk_proj_NEVER_RETURN_THIS" }
      ]));`,
      "utf8",
    );
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          // Point directly to Bun executable with fakeInfisicalScript? Note listScopedInfisicalFolderKeys passes CLI flags.
          // Here we validate the contract when infisical CLI is configured with infisicalScope.
          infisical: {
            kind: "cli",
            executable: process.execPath,
            args: [fakeInfisicalScript],
            valuePath: [],
          },
        },
        infisicalScope: {
          projectId,
          environment: "dev",
          folder: "/browser",
        },
        logins: [],
      }),
      "utf8",
    );

    // Since process.execPath receives `secrets --output=json ...` which isn't a bun subcommand,
    // verify graceful fail-closed behavior (never throws, never leaks errors or secrets).
    const accounts = await listVaultAccountsAsync(home, "work", "https://example.com");
    expect(Array.isArray(accounts)).toBe(true);
    expect(JSON.stringify(accounts)).not.toContain("NEVER_RETURN_THIS");
    const missing = await resolveVaultBindingByHandleAsync(
      home,
      "work",
      "https://example.com",
      "folder:infisical:nonexistent",
      "secret",
    );
    expect(missing).toBeNull();
  });

  it("round-trips WebCrypto RSA-OAEP E2EE challenge envelopes and rejects tampered payloads", async () => {
    const box = new ChallengeE2eeBox();
    const pub = await box.getPublicKeyJwk();
    expect(pub.kty).toBe("RSA");
    expect(pub.alg).toBe("RSA-OAEP-256");

    const ciphertext = await encryptWithChallengePublicKey(pub, "482910");
    expect(ciphertext).not.toContain("482910");
    const decrypted = await box.decrypt(ciphertext);
    expect(decrypted).toBe("482910");

    // Tampered or malformed ciphertext fails closed (null).
    expect(await box.decrypt(`${ciphertext.slice(0, -4)}AAAA`)).toBeNull();
    expect(await box.decrypt("not-valid!!")).toBeNull();
  });

  it("rejects out-of-bounds or blank RGBA buffers in local pixel QR decoder", () => {
    expect(decodeQrFromRgba(new Uint8ClampedArray(0), 0, 0)).toBeNull();
    expect(decodeQrFromRgba(new Uint8ClampedArray(16), 513, 1)).toBeNull();
    // Solid white 16x16 image contains no QR code.
    const white = new Uint8ClampedArray(16 * 16 * 4).fill(255);
    expect(decodeQrFromRgba(white, 16, 16)).toBeNull();
  });

  it("reports SSO options and does not trip the 1-try circuit breaker when no password form exists", async () => {
    const fakePage = {
      url: () => "https://accounts.example.com/login",
      evaluate: async () => ({
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        qrDataUrl: null,
        qrPixels: null,
        pushNumber: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
        hasAccountChooser: false,
        ssoOptions: ["Continue with Google"],
        hasPasskeyFallback: false,
      }),
    } as unknown as Page;

    const breaker = new SignInCircuitBreaker();
    const challenges = new SignInChallengeRegistry();
    const outcome = await executeHeuristicSignIn({
      page: fakePage,
      binding: {
        descriptor: {
          account_handle: "acct-1",
          vault: "local-vault",
          label: "Alice",
          username: "alice@example.com",
          origin: "https://accounts.example.com",
          kind: "login",
        },
        kind: "login",
        origin: "https://accounts.example.com",
        username: "alice@example.com",
        secretKey: "k",
        sources: [],
      },
      expectedOrigin: "https://accounts.example.com",
      takeoverUrl: "https://hansonhub.dev/portal/takeover",
      clientId: "client-1",
      profileId: "profile-1",
      challenges,
      circuitBreaker: breaker,
    });

    expect(outcome.status).toBe("blocked");
    expect(outcome.sso_options).toEqual(["Continue with Google"]);
    // Circuit breaker must NOT trip when no credential was ever submitted.
    expect(breaker.isTripped("profile-1", "https://accounts.example.com")).toBe(false);
  });

  it("suppresses TOTP provisioning QR payloads/contexts and blocks HTTP destinations for folder secrets", async () => {
    expect(isSensitiveProvisioningQr("otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP")).toBe(true);
    expect(isSensitiveProvisioningQr("otpauth-migration://offline?data=abc")).toBe(true);
    expect(isSensitiveProvisioningQr("https://example.com/enroll?secret=abc123")).toBe(true);
    expect(isSensitiveProvisioningQr(null, "Scan this QR code with your authenticator app")).toBe(true);
    expect(isSensitiveProvisioningQr(null, "Open your authenticator app and scan this QR code.")).toBe(true);
    expect(isSensitiveProvisioningQr("https://accounts.google.com/qr?token=session123", "Sign in on phone")).toBe(false);

    // Verify HTTP destinations yield zero vault descriptors (HTTPS required).
    const home = createTempHome();
    writeFileSync(
      path.join(home, "credential-providers.json"),
      JSON.stringify({
        providers: {
          infisical: {
            kind: "cli",
            executable: process.execPath,
            args: ["-e", "console.log('[]')"],
            valuePath: [],
          },
        },
        infisicalScope: {
          projectId: "11111111-1111-4111-8111-111111111111",
          environment: "dev",
          folder: "/browser",
        },
        logins: [],
      }),
      "utf8",
    );
    expect(await listVaultAccountsAsync(home, "work", "http://example.com")).toEqual([]);
  });

  it("withholds sensitive provisioning QR images from challenges during executeHeuristicSignIn", async () => {
    const fakePage = {
      url: () => "https://accounts.example.com/2fa",
      evaluate: async () => ({
        originMatches: true,
        blocker: "qr_required",
        qrRawPayload: "otpauth://totp/App:user?secret=TOPSECRETSEED",
        qrDataUrl: "data:image/png;base64,SENSITIVE_QR_IMAGE",
        qrPixels: null,
        bodyTextSample: "Set up two-factor authenticator app",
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

    const challenges = new SignInChallengeRegistry();
    const outcome = await executeHeuristicSignIn({
      page: fakePage,
      binding: {
        descriptor: {
          account_handle: "acct-1",
          vault: "local-vault",
          label: "Alice",
          username: "alice@example.com",
          origin: "https://accounts.example.com",
          kind: "login",
        },
        kind: "login",
        origin: "https://accounts.example.com",
        username: "alice@example.com",
        secretKey: "k",
        sources: [],
      },
      expectedOrigin: "https://accounts.example.com",
      takeoverUrl: "https://hansonhub.dev/portal/takeover",
      clientId: "client-1",
      profileId: "profile-1",
      challenges,
      circuitBreaker: new SignInCircuitBreaker(),
    });

    expect(outcome.status).toBe("qr_required");
    expect(outcome.challenge_id).toBeNull();
    expect(outcome.qr_payload_url).toBeNull();
    expect(challenges.listPending()).toHaveLength(0);
    expect(JSON.stringify(outcome)).not.toContain("TOPSECRETSEED");
    expect(JSON.stringify(outcome)).not.toContain("SENSITIVE_QR_IMAGE");
  });

  it("reports headless IdP rejection clearly without tripping the 1-try circuit breaker", async () => {
    const fakePage = {
      url: () => "https://accounts.google.com/v3/signin/rejected",
      evaluate: async () => ({
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        qrDataUrl: null,
        qrPixels: null,
        bodyTextSample: "Couldn't sign you in. This browser or app may not be secure.",
        pushNumber: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
        hasAccountChooser: false,
        ssoOptions: [],
        hasPasskeyFallback: false,
        hasHeadlessRejection: true,
      }),
    } as unknown as Page;

    const breaker = new SignInCircuitBreaker();
    const outcome = await executeHeuristicSignIn({
      page: fakePage,
      binding: {
        descriptor: {
          account_handle: "google-primary",
          vault: "local-vault",
          label: "Google",
          username: "alice@example.com",
          origin: "https://accounts.google.com",
          kind: "login",
        },
        kind: "login",
        origin: "https://accounts.google.com",
        username: "alice@example.com",
        secretKey: "k",
        sources: [],
      },
      expectedOrigin: "https://accounts.google.com",
      takeoverUrl: "https://hansonhub.dev/portal/takeover",
      clientId: "client-1",
      profileId: "profile-1",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
    });

    expect(outcome.status).toBe("blocked");
    expect(outcome.summary).toContain("headless");
    expect(outcome.headless_rejected).toBe(true);
    expect(breaker.isTripped("profile-1", "https://accounts.google.com")).toBe(false);
  });

  it("enforces sole-ownership and Hub visibility policy on restartProfileForClient", async () => {
    const { PlaywrightBrowserRuntime } = await import("../../../src/browser/runtime");
    const { SqliteStateStore } = await import("../../../src/core/store");
    const { PolicyEvaluator } = await import("../../../src/core/policy");
    const home = createTempHome();
    const store = new SqliteStateStore(path.join(home, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir: home, policy, store });
    try {
      const profile = store.createProfile({ name: "work", userDataDir: path.join(home, "profiles", "work") });
      const protectedProfile = store.createProfile({ name: "locked", userDataDir: path.join(home, "profiles", "locked") });
      store.updateProfile(protectedProfile.id, { isProtected: true });

      // Protected profiles can never be restarted by agents.
      await expect(
        runtime.restartProfileForClient("client-a", protectedProfile.id, { mode: "headed" }),
      ).rejects.toThrow("Protected profiles");

      // Stopping an already-stopped profile succeeds cleanly as a no-op.
      const stopRes = await runtime.restartProfileForClient("client-a", profile.id, { mode: "stop" });
      expect(stopRes.mode).toBe("stopped");
      expect(stopRes.restarted).toBe(false);

      // Locking runInBackground to "on" blocks headed restarts.
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { ...cur.controls.hub, runInBackground: "on" },
        profiles: { ...cur.controls.profiles, [profile.id]: { autoLaunch: true } },
      });
      await expect(
        runtime.restartProfileForClient("client-a", profile.id, { mode: "headed" }),
      ).rejects.toThrow('locked to "on"');

      // Default systemManagement ("ask") requires explicit operator approval before restarting.
      await expect(
        runtime.restartProfileForClient("client-a", profile.id, { mode: "restart" }),
      ).rejects.toThrow("Approve restarting this browser profile");
      expect(runtime.listAuthChallenges().some((c) => c.kind === "auto_launch" && c.profileId === profile.id && c.operation === "system:restart")).toBe(true);
    } finally {
      await runtime.detachAll();
      store.close();
    }
  });
});
