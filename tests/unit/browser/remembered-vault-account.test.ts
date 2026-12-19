import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { SignInChallengeRegistry } from "../../../src/browser/local-login";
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
