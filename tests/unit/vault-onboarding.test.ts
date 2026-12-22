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
import { runCliCommand } from "../../src/cli/commands";
import { runInit } from "../../src/cli/init";
import type { HansonAdminClient } from "../../src/cli/client";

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
    expect(parseCliArgs(["login", "--no-onboard", "--port", "4325"])).toEqual({
      command: "login",
      openBrowser: true,
      noOnboard: true,
      port: 4325,
      json: false,
    });
  });

  test("runInit interactive infisical selection writes non-secret scope when provided and skips cleanly when blank", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "init-vault-scope-"));
    const userHome = mkdtempSync(path.join(os.tmpdir(), "init-vault-user-"));
    try {
      const fakeClient = {
        listProfiles: async () => [{ id: "default", name: "Default Guest Profile" }],
        discoverProfiles: async () => ({ profiles: [] }),
        listClients: async () => [{ id: "client-1", name: "local-guest-client", revokedAt: null }],
      } as unknown as HansonAdminClient;

      let chosenInfisical = false;
      const result = await runInit({
        homeDir: root,
        userHome,
        port: 4321,
        auto: false,
        openDashboard: false,
        env: { CI: "false" },
        client: fakeClient,
        ensureDaemon: async () => false,
        chooseVault: async (choices) => {
          const idx = choices.findIndex((c) => c.id === "infisical");
          if (idx >= 0) {
            chosenInfisical = true;
            return idx + 1;
          }
          return 0;
        },
        configureInfisicalScope: async () => ({
          projectId: PROJECT_ID,
          environment: "dev",
          folder: "/browser",
        }),
      });

      if (chosenInfisical) {
        expect(result.vaultSetup?.selected).toBe("infisical");
        const saved = JSON.parse(readFileSync(path.join(root, "credential-providers.json"), "utf8"));
        expect(saved.infisicalScope).toEqual({
          projectId: PROJECT_ID,
          environment: "dev",
          folder: "/browser",
        });
      } else {
        expect(result.vaultSetup?.selected).toBeNull();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(userHome, { recursive: true, force: true });
    }
  });

  test("hansonhub login runs interactive guided onboarding and respects --no-onboard", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "login-onboard-"));
    const userHome = mkdtempSync(path.join(os.tmpdir(), "login-user-"));
    const pairingToken = "hsn_node_fedcba9876543210fedcba9876543210fedcba9876543210";
    try {
      const lines: string[] = [];
      const asked: string[] = [];
      const answers = ["n", ""]; // skip daemon start, skip vault
      const mockDeviceAuthFetch = (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "https://hansonhub.dev/api/device-auth/start") {
          return new Response(
            JSON.stringify({
              device_code: `hsn_dc_${"c".repeat(64)}`,
              user_code: "ABCD-EFGH",
              verification_uri: "https://hansonhub.dev/portal/pair",
              verification_uri_complete: "https://hansonhub.dev/portal/pair?code=ABCD-EFGH",
              expires_in: 600,
              interval: 5,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url === "https://hansonhub.dev/api/device-auth/poll") {
          return new Response(
            JSON.stringify({
              node_id: "studio-mac",
              pairing_token: pairingToken,
              relay_url: "https://relay.hansonhub.dev",
              supabase_url: "https://demo.supabase.co",
              supabase_publishable_key: "sb_publishable_TEST_KEY_1234567890",
              env: "production",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch;

      const code = await runCliCommand(
        parseCliArgs(["login", "--node-id", "studio-mac", "--no-open", "--console-url", "https://hansonhub.dev"]),
        {
          homeDir: root,
          userHome,
          env: { HANSONHUB_KEYCHAIN_MODE: "file" },
          fetchImpl: mockDeviceAuthFetch,
          sleepImpl: async () => {},
          stdout: (line) => lines.push(line),
          stderr: () => {},
          promptQuestion: async (q) => {
            asked.push(q);
            return answers.shift() ?? "";
          },
        }
      );

      expect(code).toBe(0);
      expect(asked.length).toBeGreaterThanOrEqual(2);
      const output = lines.join("\n");
      expect(output).toContain("Guided Device Setup");
      expect(output).toContain("Local Password Vault");
      expect(output).not.toContain(pairingToken);

      // Verify --no-onboard skips all interactive questions cleanly.
      const askedNoOnboard: string[] = [];
      const codeNoOnboard = await runCliCommand(
        parseCliArgs(["login", "--node-id", "studio-mac", "--no-open", "--no-onboard", "--console-url", "https://hansonhub.dev"]),
        {
          homeDir: root,
          userHome,
          env: { HANSONHUB_KEYCHAIN_MODE: "file" },
          fetchImpl: mockDeviceAuthFetch,
          sleepImpl: async () => {},
          stdout: () => {},
          stderr: () => {},
          promptQuestion: async (q) => {
            askedNoOnboard.push(q);
            return "";
          },
        }
      );
      expect(codeNoOnboard).toBe(0);
      expect(askedNoOnboard).toHaveLength(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(userHome, { recursive: true, force: true });
    }
  });
});
