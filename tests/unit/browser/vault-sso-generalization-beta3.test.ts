import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Window } from "happy-dom";
import type { Page } from "playwright-core";
import {
  NO_VAULT_SELECTION,
  providerIssues,
} from "@hansonhub/contracts/provider-issues";
import type { IPolicyEvaluator } from "../../../src/contracts";
import {
  VAULT_PRESETS,
  VAULT_PRESET_ORDER,
  config,
  isNoVaultConfigured,
} from "../../../src/browser/vault/schemas-and-presets";
import {
  ensureVaultProviderConfig,
  inspectVaultHealth,
  verifyVaultHealth,
} from "../../../src/browser/vault/health";
import {
  diagnoseMappedAccount,
  isGoogleIdpOrigin,
  isRecognizedIdpOrigin,
  listResolvedVaultBindings,
  resolveIdpOriginsForOrigin,
} from "../../../src/browser/vault/bindings";
import { listResolvedVaultBindingsAsync } from "../../../src/browser/vault/folder-discovery";
import { SignInChallengeRegistry, SignInCircuitBreaker } from "../../../src/browser/local-login";
import { runtimeSignInWithVault } from "../../../src/browser/runtime/vault-sign-in";
import { runTakeoverVault } from "../../../src/browser/takeover-vault";

function makeTempHome() {
  return mkdtempSync(path.join(tmpdir(), "hh-beta3-vault-"));
}

function writeFakeCli(dir: string, name: string, scriptBody = "exit 0") {
  const filePath = path.join(dir, process.platform === "win32" ? `${name}.exe` : name);
  writeFileSync(
    filePath,
    process.platform === "win32" ? "" : `#!/bin/sh\n${scriptBody}\n`,
    { mode: 0o700 },
  );
  return filePath;
}

describe("Beta.3 Item 1: Vault preset ordering & first-class 'none' selection", () => {
  test("VAULT_PRESETS and VAULT_PRESET_ORDER lead with 1password and bitwarden before infisical", () => {
    expect(VAULT_PRESET_ORDER).toEqual(["1password", "bitwarden", "infisical", "keepassxc"]);
    expect(Object.keys(VAULT_PRESETS)).toEqual(["1password", "bitwarden", "infisical", "keepassxc"]);
  });

  test("selectedVault: 'none' is accepted as first-class non-error selection with zero providerIssues", async () => {
    const home = makeTempHome();
    try {
      const parsed = config.parse({
        providers: {},
        selectedVault: NO_VAULT_SELECTION,
        logins: [],
      });
      expect(isNoVaultConfigured(parsed)).toBe(true);
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify(parsed),
        { mode: 0o600 },
      );

      const inspected = inspectVaultHealth(home);
      expect(inspected[0]).toMatchObject({
        id: NO_VAULT_SELECTION,
        label: "No vault (browser session only)",
        installed: true,
        state: "ready",
        configured: true,
        verification: "verified",
      });
      expect(inspected.slice(1).every((row) => !row.setupHint)).toBe(true);

      const verified = await verifyVaultHealth(home, inspected, async () => {
        throw new Error("must not probe CLIs when no vault is selected");
      });
      expect(verified[0]).toMatchObject({
        id: NO_VAULT_SELECTION,
        state: "ready",
        verification: "verified",
      });
      expect(providerIssues(verified)).toEqual([]);

      // Explicit "none" must prevent ensureVaultProviderConfig from silently registering detected CLIs.
      const ensured = ensureVaultProviderConfig(home);
      expect(ensured.changed).toBe(false);
      expect(ensured.addedProviders).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Beta.3 Item 2: Quiet inactive vault presets when another vault is ready", () => {
  test("quiets unconfigured expired Infisical CLI when Bitwarden is ready & verified", async () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(home, "bw");
      const infBin = writeFakeCli(home, "infisical");
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
            infisical: { kind: "cli", executable: infBin, args: ["secrets", "get", "$key"], checks: [], valuePath: [] },
          },
          providerOrder: ["bitwarden"],
          logins: [],
        }),
        { mode: 0o600 },
      );

      const inspected = inspectVaultHealth(home);
      const verified = await verifyVaultHealth(home, inspected, async (src, args) => {
        if (src.executable === bwBin && args[0] === "status") {
          return JSON.stringify({ status: "unlocked" });
        }
        if (src.executable === infBin && args[0] === "profile") {
          return "CURRENT  SESSION  DOMAIN\n* prod   expired  https://app.infisical.com\n";
        }
        return "{}";
      });

      expect(verified[0]?.id).toBe("bitwarden");
      expect(verified[0]?.state).toBe("ready");
      expect(verified[0]?.verification).toBe("verified");

      const infRow = verified.find((row) => row.id === "infisical");
      expect(infRow?.configured).toBe(false);
      expect(infRow?.state).not.toBe("locked");
      expect(infRow?.verification).toBe("unverified");
      expect(infRow?.setupHint).toBeUndefined();
      expect(infRow?.diagnostic).toBeUndefined();
      expect(providerIssues(verified)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("keeps honest locked diagnostic for explicitly configured Infisical even when Bitwarden is ready", async () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(home, "bw");
      const infBin = writeFakeCli(home, "infisical");
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
            infisical: { kind: "cli", executable: infBin, args: ["secrets", "get", "$key"], checks: [], valuePath: [] },
          },
          infisicalScope: {
            projectId: "11111111-1111-4111-8111-111111111111",
            environment: "prod",
            folder: "/browser",
          },
          providerOrder: ["bitwarden", "infisical"],
          logins: [],
        }),
        { mode: 0o600 },
      );

      const inspected = inspectVaultHealth(home);
      const verified = await verifyVaultHealth(home, inspected, async (src, args) => {
        if (src.executable === bwBin && args[0] === "status") {
          return JSON.stringify({ status: "unlocked" });
        }
        if (src.executable === infBin && args[0] === "profile") {
          return "* prod   expired  https://app.infisical.com\n";
        }
        return "{}";
      });

      const infRow = verified.find((row) => row.id === "infisical");
      expect(infRow?.configured).toBe(true);
      expect(infRow?.state).toBe("locked");
      expect(infRow?.verification).toBe("locked");
      expect(providerIssues(verified)).toEqual([{ id: "infisical", reason: "locked" }]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Beta.3 Item 3: diagnoseMappedAccount() for flow: 'google'", () => {
  test("matches undefined and recognized HTTPS Google IdP origins while rejecting non-Google/HTTP/custom-port origins", () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(home, "bw");
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
          },
          providerOrder: ["bitwarden"],
          logins: [
            {
              flow: "google",
              profile: "work",
              provider: "bitwarden",
              username: "alex@example.com",
              passwordKey: "google-pass-key",
            },
          ],
        }),
        { mode: 0o600 },
      );

      expect(isGoogleIdpOrigin("https://accounts.google.com")).toBe(true);
      expect(isGoogleIdpOrigin("https://myaccount.google.com")).toBe(true);
      expect(isGoogleIdpOrigin("https://accounts.youtube.com")).toBe(true);
      expect(isGoogleIdpOrigin("http://accounts.google.com")).toBe(false);
      expect(isGoogleIdpOrigin("https://accounts.google.com:8443")).toBe(false);
      expect(isGoogleIdpOrigin("https://accounts.google.com.evil.example")).toBe(false);

      expect(diagnoseMappedAccount(home, "work")).toMatchObject({ ok: true, binding: { flow: "google" } });
      expect(diagnoseMappedAccount(home, "work", "https://accounts.google.com")).toMatchObject({
        ok: true,
        binding: { flow: "google", username: "alex@example.com" },
      });
      expect(diagnoseMappedAccount(home, "work", "https://accounts.google.com/")).toMatchObject({ ok: true });
      expect(diagnoseMappedAccount(home, "work", "https://myaccount.google.com")).toMatchObject({ ok: true });

      expect(diagnoseMappedAccount(home, "work", "https://evil.example")).toMatchObject({
        ok: false,
        reason: "missing-binding",
      });
      expect(diagnoseMappedAccount(home, "work", "http://accounts.google.com")).toMatchObject({
        ok: false,
        reason: "missing-binding",
      });
      expect(diagnoseMappedAccount(home, "work", "https://accounts.google.com:8443")).toMatchObject({
        ok: false,
        reason: "missing-binding",
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Beta.3 Item 4: Symmetric eTLD+1 & generalized SSO/IdP matching", () => {
  test("fixes reverse-direction Yahoo/Microsoft lookup and generalizes observed Okta/Auth0/OIDC origins", () => {
    expect(resolveIdpOriginsForOrigin("https://mail.yahoo.com")).toEqual(["https://login.yahoo.com"]);
    expect(resolveIdpOriginsForOrigin("https://login.yahoo.com")).toEqual([
      "https://mail.yahoo.com",
      "https://yahoo.com",
    ]);
    expect(resolveIdpOriginsForOrigin("https://login.live.com")).toEqual(["https://login.microsoftonline.com"]);
    expect(resolveIdpOriginsForOrigin("https://login.microsoftonline.com")).toEqual(["https://login.live.com"]);
    expect(resolveIdpOriginsForOrigin("https://appstoreconnect.apple.com")).toEqual([
      "https://idmsa.apple.com",
      "https://appleid.apple.com",
    ]);

    expect(isRecognizedIdpOrigin("https://acme.okta.com")).toBe(true);
    expect(isRecognizedIdpOrigin("https://tenant.us.auth0.com")).toBe(true);
    expect(isRecognizedIdpOrigin("https://sso.internal-corp.example")).toBe(true);
    expect(isRecognizedIdpOrigin("http://acme.okta.com")).toBe(false);
    expect(isRecognizedIdpOrigin("https://acme.okta.com:8443")).toBe(false);
    expect(isRecognizedIdpOrigin("https://ads.evil.example")).toBe(false);
    expect(isRecognizedIdpOrigin("https://127.0.0.1")).toBe(false);

    const observed = resolveIdpOriginsForOrigin("https://app.customer.example", [
      "https://acme.okta.com",
      "https://tenant.us.auth0.com",
      "https://sso.customer.example",
      "http://insecure.okta.com",
      "https://ads.evil.example",
      "https://app.customer.example",
    ]);
    expect(observed).toEqual([
      "https://acme.okta.com",
      "https://tenant.us.auth0.com",
      "https://sso.customer.example",
    ]);
  });

  test("configured same-site matching stays opt-in, ranks exact first, and preserves sourceOrigin for policy checks", () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(home, "bw");
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
          },
          providerOrder: ["bitwarden"],
          logins: [
            {
              flow: "heuristic",
              profile: "work",
              provider: "bitwarden",
              origin: "https://cloudflare.com",
              username: "apex@example.com",
              passwordKey: "cf-apex",
            },
            {
              flow: "heuristic",
              profile: "work",
              provider: "bitwarden",
              origin: "https://dash.cloudflare.com",
              username: "exact@example.com",
              passwordKey: "cf-exact",
            },
          ],
        }),
        { mode: 0o600 },
      );

      // Default stays exact + IdP only (preserving strict takeover-vault tests).
      expect(listResolvedVaultBindings(home, "work", "https://dash.cloudflare.com", "login").map((b) => b.username)).toEqual([
        "exact@example.com",
      ]);

      // Opt-in includeSameSite ranks exact before same_site and retains sourceOrigin.
      const expanded = listResolvedVaultBindings(
        home,
        "work",
        "https://dash.cloudflare.com",
        "login",
        undefined,
        { includeSameSite: true },
      );
      expect(expanded.map((b) => b.username)).toEqual(["exact@example.com", "apex@example.com"]);
      expect(expanded[1]?.origin).toBe("https://dash.cloudflare.com");
      expect(expanded[1]?.sourceOrigin).toBe("https://cloudflare.com");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("same-site sign-in honors source Block and Ask without adding a prompt under Allow", async () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(home, "bw");
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
          },
          providerOrder: ["bitwarden"],
          logins: [
            {
              flow: "heuristic",
              profile: "work",
              provider: "bitwarden",
              origin: "https://cloudflare.com",
              username: "apex@example.com",
              passwordKey: "cf-apex",
            },
          ],
        }),
        { mode: 0o600 },
      );

      const page = {
        url: () => "https://dash.cloudflare.com/login",
        isClosed: () => false,
      } as unknown as Page;
      const tab = {
        tabId: "tab_1",
        profileId: "work",
        clientId: "cli_1",
        page,
        interceptor: { getAllowedPopups: () => [] },
      };

      const policy = {
        evaluateNavigation: () => ({
          allowed: true,
          requiresApproval: false,
          policyId: null,
          origin: "https://dash.cloudflare.com",
          reasonCode: "OK",
        }),
        evaluateAgentSecretsSignIn: (_c: string, _p: string, targetOrigin: string) =>
          targetOrigin === "https://cloudflare.com"
            ? { mode: "block" as const, allowed: false, requiresApproval: false, reasonCode: "SOURCE_BLOCKED", origin: targetOrigin }
            : { mode: "allow" as const, allowed: true, requiresApproval: false, reasonCode: "OK", origin: targetOrigin },
        normalizeOrigin: (u: string) => new URL(u).origin,
      } as unknown as IPolicyEvaluator;

      const run = () => runtimeSignInWithVault(
        {
          homeDir: home,
          policy,
          authChallenges: new SignInChallengeRegistry(),
          signInBreaker: new SignInCircuitBreaker(),
          keepAlive: { markSignedIn() {} } as never,
          tabs: { getExistingTab: () => tab, ownedTabs: () => [tab] } as never,
          buildTakeoverUrl: () => "https://hansonhub.dev/portal",
          clearPassiveAndResetBreakers: () => {},
          enqueueClientOp: (_p, _c, fn) => fn(),
          rememberTakeoverTarget: () => undefined,
          requireExistingClientTab: async () => tab as never,
          surfacePageAuthChallenge: async () => null,
          tryAutoHeadedFallback: async () => null,
          watchPageChallenges: () => {},
          yieldForHumanActivity: async () => { throw new Error("reached local fill"); },
        },
        "cli_1",
        "work",
        "https://dash.cloudflare.com",
      );

      const blocked = await run();
      expect(blocked.status).toBe("blocked");
      expect(blocked.summary).toContain("SOURCE_BLOCKED");
      for (const mode of ["ask", "allow"] as const) {
        policy.evaluateAgentSecretsSignIn = (_c, _p, origin) => ({
          mode: origin === "https://cloudflare.com" ? mode : "allow",
          allowed: true, requiresApproval: mode === "ask", reasonCode: "OK", origin,
        });
        if (mode === "ask") expect((await run()).status).toBe("consent_required");
        else await expect(run()).rejects.toThrow("reached local fill");
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Beta.3 Item 5: Surface unbound Bitwarden/1Password items in agent sign-in (KeePassXC excluded)", () => {
  test("listResolvedVaultBindingsAsync surfaces unbound BW/1P logins only with includeUnbound and keeps KeePassXC out", async () => {
    const home = makeTempHome();
    try {
      const bwBin = writeFakeCli(
        home,
        "bw",
        `case "$*" in
          "list items --url "*) echo '[]' ;;
          "list items --nointeraction") echo '[{"id":"11111111-1111-4111-8111-111111111111","type":1,"name":"Legacy Portal","login":{"username":"ops@example.com","password":"NEVER_LEAK_BW_PASS"}},{"id":"22222222-2222-4222-8222-222222222222","type":2,"name":"Secret Note","notes":"NEVER_LEAK_NOTE"}]' ;;
          *) echo '[]' ;;
        esac`,
      );
      const opBin = writeFakeCli(
        home,
        "op",
        `if [ "$1" = "item" ] && [ "$2" = "list" ]; then
          echo '[{"id":"op_unbound_1","title":"Shared Admin","category":"LOGIN","additional_information":"admin@example.com","urls":[]},{"id":"op_note_1","title":"Private Note","category":"SECURE_NOTE"}]'
        else
          echo '[]'
        fi`,
      );
      const kpBin = writeFakeCli(home, "keepassxc-cli", `echo "KP_SECRET_ENTRY"`);
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: {
            bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
            "1password": { kind: "cli", executable: opBin, args: ["read", "$key", "--no-newline"], checks: [], valuePath: [] },
            keepassxc: { kind: "cli", executable: kpBin, args: ["show", "-a", "Password", "/tmp/test.kdbx", "$key"], checks: [], valuePath: [] },
          },
          providerOrder: ["1password", "bitwarden"],
          logins: [],
        }),
        { mode: 0o600 },
      );

      // Without includeUnbound: returns empty.
      const defaultBindings = await listResolvedVaultBindingsAsync(
        home,
        "work",
        "https://newapp.example",
        "login",
      );
      expect(defaultBindings).toEqual([]);

      // With includeUnbound: surfaces BW & 1P unbound logins only (no Secure Notes, no KeePassXC, zero raw secrets).
      if (process.platform === "win32") return;
      const expanded = await listResolvedVaultBindingsAsync(
        home,
        "work",
        "https://newapp.example",
        "login",
        undefined,
        false,
        { includeUnbound: true },
      );
      expect(expanded.map((b) => b.descriptor.vault).sort()).toEqual(["1password", "bitwarden"]);
      expect(expanded.every((b) => b.kind === "login" && b.descriptor.scope === "vault_folder")).toBe(true);
      expect(JSON.stringify(expanded)).not.toContain("NEVER_LEAK");
      expect(JSON.stringify(expanded)).not.toContain("KP_SECRET_ENTRY");

      // runtimeSignInWithVault must NOT silently auto-select unbound items; asks for selection via multi_account.
      const page = { url: () => "https://newapp.example/login", isClosed: () => false } as unknown as Page;
      const tab = {
        tabId: "tab_1",
        profileId: "work",
        clientId: "cli_1",
        page,
        interceptor: { getAllowedPopups: () => [] },
      };
      const policy = {
        evaluateNavigation: () => ({
          allowed: true,
          requiresApproval: false,
          policyId: null,
          origin: "https://newapp.example",
          reasonCode: "OK",
        }),
        evaluateAgentSecretsSignIn: () => ({
          mode: "ask" as const,
          allowed: false,
          requiresApproval: true,
          reasonCode: "ASK",
          origin: "https://newapp.example",
        }),
        normalizeOrigin: (u: string) => new URL(u).origin,
      } as unknown as IPolicyEvaluator;

      const signInRes = await runtimeSignInWithVault(
        {
          homeDir: home,
          policy,
          authChallenges: new SignInChallengeRegistry(),
          signInBreaker: new SignInCircuitBreaker(),
          keepAlive: { markSignedIn() {} } as never,
          tabs: { getExistingTab: () => tab, ownedTabs: () => [tab] } as never,
          buildTakeoverUrl: () => "https://hansonhub.dev/portal",
          clearPassiveAndResetBreakers: () => {},
          enqueueClientOp: (_p, _c, fn) => fn(),
          rememberTakeoverTarget: () => undefined,
          requireExistingClientTab: async () => tab as never,
          surfacePageAuthChallenge: async () => null,
          tryAutoHeadedFallback: async () => null,
          watchPageChallenges: () => {},
        },
        "cli_1",
        "work",
        "https://newapp.example",
      );
      expect(signInRes.status).toBe("multi_account");
      expect(signInRes.accounts?.length).toBe(2);

      // Selecting one unbound handle explicitly under Ask returns 1-tap consent_required.
      const explicitHandle = signInRes.accounts![0]!.account_handle;
      const consentRes = await runtimeSignInWithVault(
        {
          homeDir: home,
          policy,
          authChallenges: new SignInChallengeRegistry(),
          signInBreaker: new SignInCircuitBreaker(),
          keepAlive: { markSignedIn() {} } as never,
          tabs: { getExistingTab: () => tab, ownedTabs: () => [tab] } as never,
          buildTakeoverUrl: () => "https://hansonhub.dev/portal",
          clearPassiveAndResetBreakers: () => {},
          enqueueClientOp: (_p, _c, fn) => fn(),
          rememberTakeoverTarget: () => undefined,
          requireExistingClientTab: async () => tab as never,
          surfacePageAuthChallenge: async () => null,
          tryAutoHeadedFallback: async () => null,
          watchPageChallenges: () => {},
        },
        "cli_1",
        "work",
        "https://newapp.example",
        { accountHandle: explicitHandle },
      );
      expect(consentRes.status).toBe("consent_required");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Beta.3 Item 6: Relax exactOnly in Take Over Vault Tray", () => {
  test.skipIf(process.platform === "win32")(
    "shows exact match first followed by valid same-site and IdP logins and allows autofilling an idp_bound match",
    async () => {
      const home = makeTempHome();
      const win = new Window({ url: "https://mail.yahoo.com/login" });
      try {
        win.document.body.innerHTML = '<input type="email"><input type="password">';
        const inputs = Array.from(win.document.querySelectorAll("input"));
        for (const el of inputs) {
          el.style.visibility = "visible";
          Object.defineProperty(el, "getClientRects", { value: () => [{}] });
        }
        const bwBin = writeFakeCli(
          home,
          "bw",
          `case "$*" in
            "list items --url https://mail.yahoo.com --nointeraction")
              echo '[{"id":"11111111-1111-4111-8111-111111111111","type":1,"name":"Yahoo Mail Exact","login":{"username":"exact@yahoo.com","password":"EXACT_PASS","uris":[{"uri":"https://mail.yahoo.com/login","match":0}]}},{"id":"22222222-2222-4222-8222-222222222222","type":1,"name":"Yahoo Apex","login":{"username":"apex@yahoo.com","password":"APEX_PASS","uris":[{"uri":"https://yahoo.com","match":0}]}}]' ;;
            "list items --url https://login.yahoo.com --nointeraction")
              echo '[{"id":"33333333-3333-4333-8333-333333333333","type":1,"name":"Yahoo IdP","login":{"username":"idp@yahoo.com","password":"IDP_PASS","uris":[{"uri":"https://login.yahoo.com","match":0}]}}]' ;;
            "get password 33333333-3333-4333-8333-333333333333"*)
              echo "IDP_PASS" ;;
            *) exit 1 ;;
          esac`,
        );
        writeFileSync(
          path.join(home, "credential-providers.json"),
          JSON.stringify({
            providers: {
              bitwarden: { kind: "cli", executable: bwBin, args: ["get", "password", "$key"], checks: [], valuePath: [] },
            },
            providerOrder: ["bitwarden"],
            logins: [],
          }),
          { mode: 0o600 },
        );

        const page = {
          url: () => win.location.href,
          isClosed: () => false,
          evaluate: async (fn: () => unknown, args: unknown) =>
            win.eval(`(${fn.toString()})(${JSON.stringify(args)})`),
        };
        const listed = await runTakeoverVault(
          home,
          "work",
          { action: "list_vault_accounts", lockId: "lock_1", sessionId: "sess_1" },
          () => page as never,
        );
        expect("accounts" in listed).toBe(true);
        if (!("accounts" in listed)) return;
        expect(listed.accounts.map((a) => a.username)).toEqual([
          "exact@yahoo.com",
          "apex@yahoo.com",
          "idp@yahoo.com",
        ]);
        expect(JSON.stringify(listed)).not.toContain("PASS");

        const idpAccount = listed.accounts.find((a) => a.username === "idp@yahoo.com")!;
        const filled = await runTakeoverVault(
          home,
          "work",
          {
            action: "autofill",
            accountId: idpAccount.id,
            fillMode: "login",
            lockId: "lock_1",
            sessionId: "sess_1",
          },
          () => page as never,
        );
        expect(filled).toEqual({ ok: true });
        expect(inputs.map((el) => el.value)).toEqual(["idp@yahoo.com", "IDP_PASS"]);
      } finally {
        await win.happyDOM.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});
