import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bindScopedInfisicalKey,
  bindVaultEntryForCli,
  buildVaultPresetProvider,
  configureInfisicalCliScope,
  listVaultAccounts,
} from "../../src/browser/credential-provider";
import { parseCliArgs } from "../../src/cli/args";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

describe("seamless local vault onboarding", () => {
  test("configureInfisicalCliScope sets scope and preserves sibling providers without writing secrets", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "vault-onboard-"));
    try {
      const fakeInfisical = path.join(root, process.platform === "win32" ? "infisical.exe" : "infisical");
      const fakeOther = path.join(root, "custom-vault");
      writeFileSync(fakeInfisical, "", { mode: 0o700 });
      writeFileSync(fakeOther, "", { mode: 0o700 });
      writeFileSync(
        path.join(root, "credential-providers.json"),
        JSON.stringify({
          providers: {
            "custom-vault": { kind: "cli", executable: fakeOther, args: ["get", "$key"], valuePath: [] },
          },
          logins: [],
        }),
      );

      const res = configureInfisicalCliScope(
        root,
        { projectId: PROJECT_ID, environment: "dev", folder: "/browser" },
        () => [
          {
            id: "infisical",
            label: "Infisical",
            executablePath: fakeInfisical,
            provider: buildVaultPresetProvider("infisical", fakeInfisical),
          },
        ],
      );
      expect(res).toEqual({ configured: true, folder: "/browser" });

      const saved = JSON.parse(readFileSync(path.join(root, "credential-providers.json"), "utf8"));
      expect(saved.infisicalScope).toEqual({ projectId: PROJECT_ID, environment: "dev", folder: "/browser" });
      expect(saved.providers.infisical?.kind).toBe("cli");
      expect(saved.providers["custom-vault"]?.kind).toBe("cli");
      expect(saved.providerOrder[0]).toBe("infisical");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bindScopedInfisicalKey binds site login entries and is idempotent on repeat", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "vault-login-bind-"));
    try {
      const fakeInfisical = path.join(root, process.platform === "win32" ? "infisical.exe" : "infisical");
      writeFileSync(fakeInfisical, "", { mode: 0o700 });
      configureInfisicalCliScope(
        root,
        { projectId: PROJECT_ID, environment: "dev", folder: "/browser" },
        () => [
          {
            id: "infisical",
            label: "Infisical",
            executablePath: fakeInfisical,
            provider: buildVaultPresetProvider("infisical", fakeInfisical),
          },
        ],
      );

      const listKeys = async () => ["BROWSER_YAHOO_TEST"];
      const first = await bindScopedInfisicalKey(
        root,
        {
          profileId: "work",
          origin: "https://login.yahoo.com",
          vault: "infisical",
          key: "BROWSER_YAHOO_TEST",
          kind: "login",
          username: "user@yahoo.com",
          label: "Yahoo (user@yahoo.com)",
        },
        listKeys,
      );
      expect(first).toEqual({ bound: true, created: true });

      const repeat = await bindScopedInfisicalKey(
        root,
        {
          profileId: "work",
          origin: "https://login.yahoo.com",
          vault: "infisical",
          key: "BROWSER_YAHOO_TEST",
          kind: "login",
          username: "user@yahoo.com",
        },
        listKeys,
      );
      expect(repeat).toEqual({ bound: true, created: false });

      const accounts = listVaultAccounts(root, "work", "https://login.yahoo.com");
      expect(accounts).toHaveLength(1);
      expect(accounts[0]?.kind).toBe("login");
      expect(accounts[0]?.vault).toBe("infisical");
      expect(accounts[0]?.username).toBe("user@yahoo.com");
      expect(accounts[0]?.label).toBe("Yahoo (user@yahoo.com)");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bindVaultEntryForCli supports non-Infisical custom CLI vaults", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "vault-custom-bind-"));
    try {
      const fakeCustom = path.join(root, "acme-vault");
      writeFileSync(fakeCustom, "", { mode: 0o700 });
      writeFileSync(
        path.join(root, "credential-providers.json"),
        JSON.stringify({
          providers: {
            "acme-vault": { kind: "cli", executable: fakeCustom, args: ["get", "$key"], valuePath: [] },
          },
          logins: [],
        }),
      );

      const bound = await bindVaultEntryForCli(root, {
        profileId: "default",
        origin: "https://www.dynadot.com",
        vault: "acme-vault",
        key: "DYNADOT_PASS",
        kind: "login",
        username: "owner@example.com",
      });
      expect(bound).toEqual({
        bound: true,
        created: true,
        vault: "acme-vault",
        kind: "login",
        origin: "https://www.dynadot.com",
      });

      const accounts = listVaultAccounts(root, "default", "https://www.dynadot.com");
      expect(accounts).toHaveLength(1);
      expect(accounts[0]?.vault).toBe("acme-vault");
      expect(accounts[0]?.kind).toBe("login");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("parseCliArgs parses vault status, connect infisical, and bind subcommands", () => {
    expect(parseCliArgs(["vault", "status", "--json"])).toEqual({
      command: "vault",
      subcommand: "status",
      json: true,
    });
    expect(
      parseCliArgs([
        "vault",
        "connect",
        "infisical",
        "--project-id",
        PROJECT_ID,
        "--env",
        "dev",
        "--folder",
        "/browser",
      ]),
    ).toEqual({
      command: "vault",
      subcommand: "connect",
      provider: "infisical",
      projectId: PROJECT_ID,
      environment: "dev",
      folder: "/browser",
      json: false,
    });
    expect(
      parseCliArgs([
        "vault",
        "bind",
        "--profile",
        "gdrive-kobbyhanson97",
        "--origin",
        "https://login.yahoo.com",
        "--key",
        "BROWSER_YAHOO_TEST",
        "--kind",
        "login",
        "--username",
        "user@yahoo.com",
      ]),
    ).toEqual({
      command: "vault",
      subcommand: "bind",
      profileId: "gdrive-kobbyhanson97",
      origin: "https://login.yahoo.com",
      key: "BROWSER_YAHOO_TEST",
      kind: "login",
      username: "user@yahoo.com",
      json: false,
    });
  });
});
