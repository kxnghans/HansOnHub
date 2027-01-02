import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { IPolicyEvaluator } from "../../../src/contracts";
import { SignInChallengeRegistry, SignInCircuitBreaker } from "../../../src/browser/local-login";
import { listResolvedVaultBindingsAsync } from "../../../src/browser/credential-provider";
import { runtimeSignInWithVault } from "../../../src/browser/runtime/vault-sign-in";
import {
  findRememberedVaultAccount, rememberVaultAccount, selectRememberedVaultAccount,
} from "../../../src/browser/remembered-vault-account";

const scope = { clientId: "client-a", profileId: "profile-a", origin: "https://login.example.test" };
const candidate = {
  account_handle: "account-a", vault: "vault-test", label: "Test", username: "person@example.test",
  origin: scope.origin, kind: "login" as const,
};

describe("remembered local vault account choice", () => {
  it("persists a local preference only for the exact client, profile and site, and rejects binding drift", () => {
    const home = mkdtempSync(join(tmpdir(), "hanson-remembered-account-"));
    try {
      const preference = { ...scope, handle: candidate.account_handle, fingerprint: "revision-a" };
      rememberVaultAccount(home, preference);
      const saved = findRememberedVaultAccount(home, scope);
      expect(saved).toEqual(preference);
      for (const changed of [{ clientId: "client-b" }, { profileId: "other" }, { origin: "https://app.example.test" }]) {
        expect(findRememberedVaultAccount(home, { ...scope, ...changed })).toBeUndefined();
      }
      expect(selectRememberedVaultAccount([{ descriptor: candidate, fingerprint: "revision-b" }], saved)).toBeUndefined();
      const current = { descriptor: candidate, fingerprint: "revision-a" };
      expect(selectRememberedVaultAccount([current], saved)).toEqual(current);
      const file = join(home, "remembered-vault-accounts.json");
      expect(readFileSync(file, "utf8")).not.toContain(candidate.username);
      writeFileSync(file, "{bad");
      expect(findRememberedVaultAccount(home, scope)).toBeUndefined();
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it("accepts opt-in only for an explicitly selected, single, fingerprinted login; approval is single-use", () => {
    const registry = new SignInChallengeRegistry();
    const other = { ...candidate, account_handle: "account-b" };
    const input = {
      ...scope, kind: "sign_in" as const, portalKind: "account_select" as const,
      accounts: [candidate, other], bindingFingerprints: { "account-a": "revision-a", "account-b": "revision-b" },
    };
    const create = () => registry.create(input);
    const challenge = create();
    expect(registry.approve(challenge.challengeId, { selectedHandle: "account-a", rememberAccount: true })?.rememberAccount).toBe(true);
    const consumed = registry.consume(challenge.challengeId, {
      ...scope, kind: "sign_in", expectedHandle: "account-a", expectedFingerprint: "revision-a",
    });
    expect(consumed.ok && consumed.record.rememberAccount).toBe(true);
    expect(registry.consume(challenge.challengeId, { ...scope, kind: "sign_in" }).ok).toBe(false);
    expect(registry.approve(create().challengeId, { selectedHandles: ["account-a", "account-b"], rememberAccount: true })?.rememberAccount).toBeUndefined();
    expect(registry.approve(create().challengeId, { selectedHandle: "account-a" })?.rememberAccount).toBeUndefined();
    expect(registry.approve(create().challengeId, { selectedHandle: "other", rememberAccount: true })).toBeNull();
    const secret = registry.create({ ...input, kind: "insert_secret", accounts: [{ ...candidate, kind: "secret" }] });
    expect(registry.approve(secret.challengeId, { selectedHandle: "account-a", rememberAccount: true })?.rememberAccount).toBeUndefined();
  });
});

describe("same-site remembered account shortcut (Allow)", () => {
  const appOrigin = "https://app.acme.test";
  const sourceOrigin = "https://login.acme.test";
  const logins = ["one", "two"].map((name) => ({
    flow: "heuristic", profile: "mac", origin: sourceOrigin, provider: "bitwarden",
    username: `${name}@example.test`, passwordKey: `key-${name}`,
  }));
  const policy = (sourceMode: "allow" | "ask" | "block" = "allow", allowSourceNav = true) => ({
    evaluateNavigation: (_c: string, _p: string, origin: string) => ({
      allowed: origin === sourceOrigin ? allowSourceNav : true,
      requiresApproval: false, policyId: null, origin, reasonCode: origin === sourceOrigin && !allowSourceNav ? "NAV_DENIED" : "OK",
    }),
    evaluateAgentSecretsSignIn: (_c: string, _p: string, origin: string) => {
      const mode = origin === sourceOrigin ? sourceMode : "allow";
      return { mode, allowed: mode !== "block", requiresApproval: mode === "ask", reasonCode: "OK", origin };
    },
    normalizeOrigin: (url: string) => new URL(url).origin,
  }) as unknown as IPolicyEvaluator;

  async function run(sourceMode: "allow" | "ask" | "block", remember: boolean, allowSourceNav = true) {
    const home = mkdtempSync(join(tmpdir(), "hh-remembered-same-site-"));
    try {
      const bw = join(home, "bw");
      writeFileSync(bw, "#!/usr/bin/env node\nprocess.exit(0);\n", { mode: 0o700 });
      writeFileSync(join(home, "credential-providers.json"), JSON.stringify({
        providers: { bitwarden: { kind: "cli", executable: bw, args: ["get", "password", "$key"], checks: [], valuePath: [] } },
        providerOrder: ["bitwarden"], logins,
      }), { mode: 0o600 });
      const found = await listResolvedVaultBindingsAsync(home, "mac", appOrigin, "login", undefined, false, { includeSameSite: true });
      expect(found.map((item) => item.sourceOrigin)).toEqual([sourceOrigin, sourceOrigin]);
      if (remember) {
        rememberVaultAccount(home, {
          clientId: "cli_1", profileId: "mac", origin: appOrigin,
          handle: found[1]!.descriptor.account_handle, fingerprint: found[1]!.fingerprint!,
        });
      }
      const reachedTab = new Error("reached tab acquisition");
      const host = {
        homeDir: home, policy: policy(sourceMode, allowSourceNav), authChallenges: new SignInChallengeRegistry(),
        signInBreaker: new SignInCircuitBreaker(), keepAlive: { markSignedIn() {} },
        tabs: { getExistingTab: () => null, ownedTabs: () => [] },
        buildTakeoverUrl: () => "https://hansonhub.dev/portal", clearPassiveAndResetBreakers: () => {},
        enqueueClientOp: (_p: string, _c: string, fn: () => Promise<unknown>) => fn(),
        rememberTakeoverTarget: () => undefined, requireExistingClientTab: async () => { throw reachedTab; },
        surfacePageAuthChallenge: async () => null, tryAutoHeadedFallback: async () => null, watchPageChallenges: () => {},
      } as never;
      try {
        const result = await runtimeSignInWithVault(host, "cli_1", "mac", appOrigin);
        return { status: (result as { status: string }).status, handle: found[1]!.descriptor.account_handle };
      } catch (error) {
        return { status: error === reachedTab ? "auto_selected" : String(error), handle: found[1]!.descriptor.account_handle };
      }
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  }

  it("auto-selects the remembered account among several same-site accounts when both origins are Allow", async () => {
    expect((await run("allow", true)).status).toBe("auto_selected");
  });
  it("still prompts without a remembered choice, or when the source origin is not Allow", async () => {
    expect((await run("allow", false)).status).toBe("multi_account");
    expect((await run("ask", true)).status).not.toBe("auto_selected");
    expect((await run("block", true)).status).not.toBe("auto_selected");
    expect((await run("allow", true, false)).status).not.toBe("auto_selected");
  });
});
