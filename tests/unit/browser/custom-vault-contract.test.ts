import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listVaultAccounts, resolveVaultBindingByHandle } from "../../../src/browser/credential-provider";

const descriptor = {
  account_handle: "fixture-account",
  kind: "login" as const,
  origin: "https://app.example",
  username: "fixture-user",
  vault: "broker",
  label: "Example account",
};
const login = {
  profile: "fixture",
  flow: "heuristic",
  origin: descriptor.origin,
  username: descriptor.username,
  label: descriptor.label,
  handle: descriptor.account_handle,
  provider: "broker",
  passwordKey: "INTERNAL_FIXTURE_REFERENCE",
  totpKey: "INTERNAL_FIXTURE_TOTP_REFERENCE",
};
const broker = {
  kind: "mcp",
  executable: process.execPath,
  args: ["-e", "process.exit(91)"],
  tool: "fixture_resolve",
  input: { reference: "$key" },
  valuePath: ["structuredContent", "value"],
  checks: [{ path: ["structuredContent", "reference"], equals: "$key" }],
};
function withFixture(run: (home: string, write: (config: unknown) => void) => void) {
  const home = mkdtempSync(path.join(tmpdir(), "hh-custom-vault-"));
  const write = (fixture: unknown) =>
    writeFileSync(path.join(home, "credential-providers.json"), JSON.stringify(fixture), { mode: 0o600 });
  try {
    write({ providers: { broker }, logins: [login] });
    run(home, write);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("custom vault listing projects only non-secret local account metadata", () => {
  withFixture(home => {
    expect(listVaultAccounts(home, login.profile, login.origin)).toEqual([descriptor]);
    expect(listVaultAccounts(home, login.profile, login.origin, [{ id: "broker", enabled: false }])).toEqual([]);
  });
});

test("a custom provider handle cannot move between profiles, origins, or internal browser pages", () => {
  withFixture(home => {
    for (const [profile, origin] of [
      ["other", login.origin],
      [login.profile, "https://sub.app.example"],
      [login.profile, "https://app.example:444"],
      [login.profile, "http://app.example"],
      [login.profile, "chrome://password-manager"],
      [login.profile, "chrome://settings/passwords"],
      [login.profile, "edge://wallet/passwords"],
    ]) {
      expect(listVaultAccounts(home, profile!, origin!)).toEqual([]);
      expect(resolveVaultBindingByHandle(home, profile!, origin!, descriptor.account_handle, "login")).toBeNull();
    }
  });
});

test("ambiguous handles and non-schema provider or login fields fail closed", () => {
  withFixture((home, write) => {
    for (const fixture of [
      { providers: { broker }, logins: [login, { ...login, username: "other" }] },
      { providers: { broker: { ...broker, transportUrl: "https://untrusted.example" } }, logins: [login] },
      { providers: { broker }, logins: [{ ...login, rawPassword: "fixture-only" }] },
    ]) {
      write(fixture);
      expect(listVaultAccounts(home, login.profile, login.origin)).toEqual([]);
      expect(resolveVaultBindingByHandle(home, login.profile, login.origin, descriptor.account_handle, "login")).toBeNull();
    }
  });
});
