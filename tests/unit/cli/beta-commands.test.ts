import { afterEach, describe, expect, test } from "bun:test";
import type { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI_VERSION, parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import { HansonAdminClient } from "../../../src/cli/client";
import { runInit } from "../../../src/cli/init";
import { buildServicePlan, encodeServiceDefinition, installOsService } from "../../../src/cli/service";
import { checkForUpdates, compareSemver, formatUpdateResult } from "../../../src/cli/update";
import {
  mergeConfigIntoEnv,
  readLocalConfig,
  resolveKeychainBackend,
  type KeychainBackend,
} from "../../../src/core/config-store";
import { DaemonServer } from "../../../src/server/daemon";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "../server/fakes";

const tempDirs: string[] = [];
const activeDaemons: DaemonServer[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (activeDaemons.length > 0) {
    const daemon = activeDaemons.pop();
    if (daemon) {
      await daemon.stop();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("hansonhub config and OS Keychain store", () => {
  test("lists, sets, gets, and unsets local config and file-keychain secrets without ever leaking secret values", async () => {
    const homeDir = createTempDir("hanson-config-test-");
    const env: NodeJS.ProcessEnv = { HANSONHUB_KEYCHAIN_MODE: "file" };
    const relaySecretSentinel = "hsn_node_SUPER_SECRET_KEYCHAIN_SENTINEL_123456";
    const accessTokenSentinel = "eyJhbGciOiJIUzI1NiJ9.SUPER_SECRET_ACCESS_TOKEN.sig999";

    const run = async (argv: string[]) => {
      const lines: string[] = [];
      const code = await runCliCommand(parseCliArgs(argv), {
        homeDir,
        env,
        stdout: (line) => lines.push(line),
      });
      return { code, output: lines.join("\n") };
    };

    // Set non-secret config and secrets.
    const setRelayUrl = await run(["config", "set", "relayUrl", "https://relay.example.com"]);
    expect(setRelayUrl.code).toBe(0);
    expect(setRelayUrl.output).toContain("https://relay.example.com");

    const setNode = await run(["config", "set", "relayNodeId", "workstation-1"]);
    expect(setNode.code).toBe(0);

    const setSecret = await run(["config", "set", "relaySecret", relaySecretSentinel, "--json"]);
    expect(setSecret.code).toBe(0);
    expect(setSecret.output).not.toContain(relaySecretSentinel);
    expect(JSON.parse(setSecret.output)).toMatchObject({
      key: "relaySecret",
      secret: true,
      configured: true,
      keychainBackend: "file_0600_fallback",
    });

    const setAccess = await run(["config", "set", "cloudAccessToken", accessTokenSentinel]);
    expect(setAccess.code).toBe(0);
    expect(setAccess.output).not.toContain(accessTokenSentinel);

    // Get secret returns boolean status only, never raw value.
    const getSecretJson = await run(["config", "get", "relaySecret", "--json"]);
    expect(getSecretJson.code).toBe(0);
    expect(getSecretJson.output).not.toContain(relaySecretSentinel);
    expect(JSON.parse(getSecretJson.output)).toMatchObject({
      key: "relaySecret",
      secret: true,
      configured: true,
    });

    const getSecretHuman = await run(["config", "get", "relaySecret"]);
    expect(getSecretHuman.output).toContain("configured");
    expect(getSecretHuman.output).not.toContain(relaySecretSentinel);

    // List config shows non-secrets and boolean secret states only.
    const listJson = await run(["config", "list", "--json"]);
    expect(listJson.code).toBe(0);
    expect(listJson.output).not.toContain(relaySecretSentinel);
    expect(listJson.output).not.toContain(accessTokenSentinel);
    const parsedList = JSON.parse(listJson.output) as {
      values: Record<string, unknown>;
      secrets: { relaySecret: boolean; cloudAccessToken: boolean };
    };
    expect(parsedList.values.relayUrl).toBe("https://relay.example.com");
    expect(parsedList.values.relayNodeId).toBe("workstation-1");
    expect(parsedList.secrets).toEqual({ relaySecret: true, cloudAccessToken: true });

    // mergeConfigIntoEnv applies config.json + keychain when env is unset, and env overrides win.
    const merged = mergeConfigIntoEnv(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    expect(merged.HANSONHUB_RELAY_URL).toBe("https://relay.example.com");
    expect(merged.HANSONHUB_RELAY_NODE_ID).toBe("workstation-1");
    expect(merged.HANSONHUB_RELAY_SECRET).toBe(relaySecretSentinel);
    // cloudAccessToken is NOT fetched unless supabaseUrl is configured (Guest Mode boundary).
    expect(merged.HANSONHUB_ACCESS_TOKEN).toBeUndefined();

    const overridden = mergeConfigIntoEnv(homeDir, {
      HANSONHUB_KEYCHAIN_MODE: "file",
      HANSONHUB_RELAY_NODE_ID: "env-override-node",
    });
    expect(overridden.HANSONHUB_RELAY_NODE_ID).toBe("env-override-node");

    // Relay status command picks up config.json + keychain cleanly when daemon is stopped.
    const relayStatus = await run(["relay", "status", "--json"]);
    expect(relayStatus.code).toBe(0);
    expect(relayStatus.output).not.toContain(relaySecretSentinel);
    expect(JSON.parse(relayStatus.output)).toMatchObject({
      enabled: true,
      relayOrigin: "https://relay.example.com",
      nodeId: "workstation-1",
      remoteMcpUrl: "https://relay.example.com/nodes/workstation-1/mcp",
    });

    // Unset removes secret and config entry cleanly.
    const unsetSecret = await run(["config", "unset", "relaySecret", "--json"]);
    expect(JSON.parse(unsetSecret.output)).toMatchObject({ key: "relaySecret", removed: true });
    const unsetUrl = await run(["config", "unset", "relayUrl", "--json"]);
    expect(JSON.parse(unsetUrl.output)).toMatchObject({ key: "relayUrl", removed: true });
    expect(readLocalConfig(homeDir).relayUrl).toBeUndefined();
  });

  test("makes zero OS Keychain calls in Guest Mode when cloud and relay are unconfigured", () => {
    const homeDir = createTempDir("hanson-guest-keychain-");
    let keychainReads = 0;
    const spyKeychain: KeychainBackend = {
      kind: "file_0600_fallback",
      getSecret() {
        keychainReads += 1;
        return null;
      },
      setSecret() {},
      deleteSecret() {
        return false;
      },
    };

    const merged = mergeConfigIntoEnv(homeDir, {}, spyKeychain);
    expect(keychainReads).toBe(0);
    expect(merged.HANSONHUB_RELAY_SECRET).toBeUndefined();
    expect(merged.HANSONHUB_ACCESS_TOKEN).toBeUndefined();
  });

  test("writes macOS Keychain secrets via `security -i` stdin with proper quoting instead of argv", () => {
    const homeDir = createTempDir("hanson-macos-keychain-");
    const calls: Array<{ command: string; args: readonly string[]; input: unknown }> = [];
    const mockSpawn = ((
      command: string,
      args?: readonly string[],
      options?: { input?: unknown }
    ) => {
      calls.push({ command, args: args ?? [], input: options?.input });
      return {
        pid: 1,
        output: [null, "", ""],
        stdout: "",
        stderr: "",
        status: 0,
        signal: null,
      };
    }) as unknown as typeof spawnSync;

    const defaultDarwinHome = path.join(os.homedir(), "Library", "Application Support", "HansOnHub");
    const backend = resolveKeychainBackend(defaultDarwinHome, {}, "darwin", mockSpawn);
    expect(backend.kind).toBe("macos_keychain");

    const secretWithSpecials = 'hsn_secret_with_"quotes"_and_\\slash';
    backend.setSecret("relaySecret", secretWithSpecials);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe("security");
    expect(calls[0]?.args).toEqual(["-i"]);
    expect(calls[0]?.args.join(" ")).not.toContain(secretWithSpecials);
    expect(calls[0]?.input).toBe(
      'add-generic-password -U -s "hansonhub" -a "relaySecret" -w "hsn_secret_with_\\"quotes\\"_and_\\\\slash"\n'
    );

    // Reject newline injection attempts before invoking `security -i`.
    expect(() => backend.setSecret("relaySecret", "line1\nadd-generic-password -s evil")).toThrow(
      /newline/i
    );
    expect(calls).toHaveLength(1);

    // Any non-default homeDir (whether set via HANSONHUB_HOME or passed programmatically)
    // namespaces the macOS Keychain service so Beta / isolated homes never clobber Stable.
    const betaBackend = resolveKeychainBackend(
      homeDir,
      {},
      "darwin",
      mockSpawn
    );
    betaBackend.setSecret("relaySecret", "beta_tok_123");
    expect(calls).toHaveLength(2);
    expect(String(calls[1]?.input)).toMatch(
      /^add-generic-password -U -s "hansonhub:[a-f0-9]{12}" -a "relaySecret" -w "beta_tok_123"\n$/
    );
  });
});

describe("hansonhub init --auto", () => {
  test("provisions default profile, client, optional origin grant, writes AI client configs safely, and prints checklist", async () => {
    const homeDir = createTempDir("hanson-init-home-");
    const userHome = createTempDir("hanson-init-user-");

    // Pre-populate existing AI client configs with other MCP servers that MUST be preserved.
    const claudePath = path.join(userHome, ".claude.json");
    fs.writeFileSync(
      claudePath,
      JSON.stringify(
        {
          mcpServers: {
            github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );
    const cursorDir = path.join(userHome, ".cursor");
    fs.mkdirSync(cursorDir, { recursive: true });
    const cursorPath = path.join(cursorDir, "mcp.json");
    fs.writeFileSync(
      cursorPath,
      JSON.stringify({ mcpServers: { docs: { command: "docs-mcp", args: [] } } }, null, 2),
      "utf8"
    );
    const codexDir = path.join(userHome, ".codex");
    fs.mkdirSync(codexDir, { recursive: true });
    const codexPath = path.join(codexDir, "config.toml");
    fs.writeFileSync(codexPath, 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other"\n', "utf8");

    // Boot a fast in-process DaemonServer with fakes so init talks to a real loopback admin API.
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
    });
    await daemon.start();
    activeDaemons.push(daemon);

    const lines: string[] = [];
    const code = await runCliCommand(
      parseCliArgs([
        "init",
        "--auto",
        "--origin",
        "https://portal.example.com/dashboard?x=1",
        "--port",
        String(daemon.port),
        "--no-open",
      ]),
      {
        homeDir,
        userHome,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        cliInvocation: {
          mode: "source_checkout",
          command: "bun",
          baseArgs: ["run", "/repo/src/cli/index.ts"],
          displayCommand: "bun run /repo/src/cli/index.ts",
        },
        stdout: (line) => lines.push(line),
      }
    );

    expect(code).toBe(0);
    const output = lines.join("\n");
    expect(output).toContain("HansOnHub Init");
    expect(output).toContain("https://portal.example.com");
    expect(output).toContain("30-Second First-Read Checklist:");
    expect(output).toContain("list_profiles, navigate, and read_page");
    expect(output).toContain("bun run /repo/src/cli/index.ts service install");

    // Verify default profile, active client, and read-only policy were created in daemon store.
    expect(store.listProfiles()).toHaveLength(1);
    expect(store.listProfiles()[0]?.id).toBe("default");
    const clients = store.listClients();
    expect(clients).toHaveLength(1);
    const clientId = clients[0]?.id ?? "";
    const policies = store.listPolicies({ activeOnly: true });
    expect(policies).toHaveLength(1);
    expect(policies[0]?.origin).toBe("https://portal.example.com");
    expect(policies[0]?.readAllowed).toBe(true);
    expect(policies[0]?.interactMode).toBe("deny");

    // Verify all 3 AI client configs were safely updated without touching other servers.
    const claudeCfg = JSON.parse(fs.readFileSync(claudePath, "utf8")) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(claudeCfg.mcpServers.github?.command).toBe("npx");
    expect(claudeCfg.mcpServers.hansonhub).toEqual({
      command: "bun",
      args: ["run", "/repo/src/cli/index.ts", "mcp", "--client", clientId],
    });

    const cursorCfg = JSON.parse(fs.readFileSync(cursorPath, "utf8")) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(cursorCfg.mcpServers.docs?.command).toBe("docs-mcp");
    expect(cursorCfg.mcpServers.hansonhub?.command).toBe("bun");

    const codexText = fs.readFileSync(codexPath, "utf8");
    expect(codexText).toContain("[mcp_servers.other]");
    expect(codexText).toContain("[mcp_servers.hansonhub]");
    expect(codexText).toContain(`"--client", "${clientId}"`);
  });
});

describe("first-run local vault setup", () => {
  test.skipIf(process.platform === "win32")("detects without execution, skips unattended, and scaffolds only the selected provider", async () => {
    const homeDir = createTempDir("hanson-init-vault-");
    const bin = createTempDir("hanson-init-vault-bin-");
    const marker = path.join(bin, "executed");
    for (const name of ["infisical", "op", "bw", "keepassxc-cli"]) {
      fs.writeFileSync(path.join(bin, name), `#!/bin/sh
touch "${marker}"
`, { mode: 0o700 });
    }
    const oldPath = process.env.PATH;
    process.env.PATH = bin + path.delimiter + (oldPath ?? "");
    try {
      const store = new FakeStateStore();
      const policy = new FakePolicyEvaluator(store);
      const daemon = new DaemonServer({ homeDir, host: "127.0.0.1", port: 0, store,
        policy, browser: new FakeBrowserRuntime(store, policy), env: { HANSONHUB_KEYCHAIN_MODE: "file" } });
      await daemon.start();
      activeDaemons.push(daemon);
      const opened: string[] = [];
      const configPath = path.join(homeDir, "credential-providers.json");
      const options = { homeDir, userHome: homeDir, port: daemon.port, env: {}, openDashboard: true,
        ensureDaemon: async () => false,
        openBrowser: (url: string) => opened.push(url),
        client: new HansonAdminClient({ homeDir, baseUrl: `http://127.0.0.1:${daemon.port}` }) };
      const unattended = await runInit({ ...options, auto: true, chooseVault: async () => {
        throw new Error("must not prompt in auto mode");
      } });
      expect(unattended.vaults?.filter(({ installed }) => installed)).toHaveLength(4);
      expect(fs.existsSync(configPath)).toBe(false);

      const chosen = await runInit({ ...options, auto: false, chooseVault: async (choices) => {
        expect(choices.map(({ id }) => id)).toEqual(["1password", "bitwarden", "infisical", "keepassxc", "infisical-direct"]);
        return 2;
      } });
      const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
      expect(Object.keys(config.providers)).toEqual(["bitwarden"]);
      expect(config.logins).toEqual([]);
      expect(chosen.vaults?.find(({ id }) => id === "bitwarden")?.verification).toBe("unverified");
      expect(chosen.vaultSetup?.url).toContain("?vaultSetup=bitwarden#account");
      expect(chosen.vaultSetup?.url).not.toContain("token");
      expect(opened.at(-1)).toContain("vaultSetup=bitwarden");

      const direct = await runInit({ ...options, auto: false, chooseVault: async (choices) => choices.length });
      expect(direct.vaultSetup?.selected).toBe("infisical-direct");
      expect(direct.vaultSetup?.scaffolded).toBe(false);
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual(config);
      expect(fs.existsSync(marker)).toBe(false);
    } finally {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
    }
  });
});

describe("hansonhub service --dry-run across win32, darwin, and linux", () => {
  test("generates OS-native service definitions without touching OS service managers on --dry-run", async () => {
    const homeDir = createTempDir("hanson-service-home-");
    const userHome = createTempDir("hanson-service-user-");

    const checkPlatform = async (platform: NodeJS.Platform) => {
      const lines: string[] = [];
      const code = await runCliCommand(
        parseCliArgs(["service", "install", "--dry-run", "--port", "4321", "--json"]),
        {
          homeDir,
          userHome,
          platform,
          stdout: (line) => lines.push(line),
        }
      );
      expect(code).toBe(0);
      return JSON.parse(lines.join("\n")) as {
        dryRun: boolean;
        installed: boolean;
        plan: { manager: string; serviceName: string; content: string; definitionPath: string };
      };
    };

    const win = await checkPlatform("win32");
    expect(win.dryRun).toBe(true);
    expect(win.plan.manager).toBe("windows_task_scheduler");
    expect(win.plan.serviceName).toMatch(/^HansOnHubDaemon-[0-9a-f]{16}$/);
    expect(win.plan.content).toContain("<LogonTrigger>");

    const mac = await checkPlatform("darwin");
    expect(mac.dryRun).toBe(true);
    expect(mac.plan.manager).toBe("launchd");
    expect(mac.plan.serviceName).toMatch(/^com\.hansonhub\.daemon-[0-9a-f]{16}$/);
    expect(mac.plan.content).toContain("<string>Aqua</string>");

    const linux = await checkPlatform("linux");
    expect(linux.dryRun).toBe(true);
    expect(linux.plan.manager).toBe("systemd_user");
    expect(linux.plan.serviceName).toMatch(/^hansonhub-[0-9a-f]{16}\.service$/);
    expect(linux.plan.content).toContain("MemoryHigh=250M");

    // Verify dry-run never created definition files.
    expect(fs.existsSync(win.plan.definitionPath)).toBe(false);
    expect(fs.existsSync(mac.plan.definitionPath)).toBe(false);
    expect(fs.existsSync(linux.plan.definitionPath)).toBe(false);

    // Status subcommand reports definitionExists: false cleanly.
    const statusLines: string[] = [];
    const statusCode = await runCliCommand(parseCliArgs(["service", "status", "--json"]), {
      homeDir,
      userHome,
      platform: "linux",
      stdout: (line) => statusLines.push(line),
    });
    expect(statusCode).toBe(0);
    expect(JSON.parse(statusLines.join("\n"))).toMatchObject({ definitionExists: false });
  });

  test("writes UTF-16LE with BOM for win32 Task Scheduler XML and double-quotes Linux systemd HANSONHUB_HOME", () => {
    // 1. Windows Task Scheduler XML must be written as UTF-16LE with 0xFF 0xFE BOM.
    const winHome = createTempDir("hanson-service-win16-");
    const spawnCalls: Array<{ cmd: string; args: readonly string[] }> = [];
    const mockSpawn = ((cmd: string, args?: readonly string[]) => {
      spawnCalls.push({ cmd, args: args ?? [] });
      return {
        pid: 1,
        output: [null, "SUCCESS", ""],
        stdout: "SUCCESS",
        stderr: "",
        status: 0,
        signal: null,
      };
    }) as unknown as typeof spawnSync;

    const winResult = installOsService({
      homeDir: winHome,
      port: 4321,
      platform: "win32",
      spawnImpl: mockSpawn,
    });
    expect(winResult.installed).toBe(true);
    expect(spawnCalls.map(({ cmd, args }) => [cmd, args[0]])).toEqual([["schtasks.exe", "/Query"], ["schtasks", "/Create"], ["schtasks", "/Run"]]);

    const writtenBytes = fs.readFileSync(winResult.plan.definitionPath);
    expect(writtenBytes[0]).toBe(0xff);
    expect(writtenBytes[1]).toBe(0xfe);
    expect(writtenBytes.equals(encodeServiceDefinition(winResult.plan))).toBe(true);
    const decodedXml = writtenBytes.subarray(2).toString("utf16le");
    expect(decodedXml).toBe(winResult.plan.content);
    expect(decodedXml).toContain('<?xml version="1.0" encoding="UTF-16"?>');

    // 2. Linux systemd unit must double-quote HANSONHUB_HOME and escape quotes and backslashes.
    const trickyLinuxHome = '/home/alice/my "hanson"\\hub dir';
    const linuxPlan = buildServicePlan({
      homeDir: trickyLinuxHome,
      userHome: "/home/alice",
      port: 4321,
      platform: "linux",
      execPath: "/usr/local/bin/hansonhub",
      scriptPath: null,
    });
    expect(linuxPlan.content).toContain(
      'Environment="HANSONHUB_HOME=/home/alice/my \\"hanson\\"\\\\hub dir"'
    );
  });
});

describe("hansonhub update --check", () => {
  test("detects npm updates, falls back to GitHub releases, and handles offline mode gracefully", async () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "1.0.0")).toBe(-1);

    // 1. npm reports newer version
    const npmUpdate = await checkForUpdates({
      currentVersion: "0.1.0",
      fetchImpl: (async () => Response.json({ version: "0.2.0" })) as unknown as typeof fetch,
    });
    expect(npmUpdate.status).toBe("update_available");
    expect(npmUpdate.latestVersion).toBe("0.2.0");
    expect(npmUpdate.source).toBe("npm");
    const humanUpdate = formatUpdateResult(npmUpdate, false);
    expect(humanUpdate).toContain("npm i -g @hansonhub/cli@latest");
    expect(humanUpdate).toContain("npx @hansonhub/cli@latest up");

    // 2. npm 404 falls back to GitHub Releases
    const ghFallback = await checkForUpdates({
      currentVersion: "0.1.0",
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("registry.npmjs.org")) {
          return new Response("Not Found", { status: 404 });
        }
        return Response.json({
          tag_name: "v0.1.0",
          html_url: "https://github.com/kxnghans/HansOnHub/releases/tag/v0.1.0",
        });
      }) as unknown as typeof fetch,
    });
    expect(ghFallback.status).toBe("up_to_date");
    expect(ghFallback.source).toBe("github");
    expect(ghFallback.updateAvailable).toBe(false);

    // 3. Offline network failure degrades gracefully with exit 0 via CLI
    const offlineLines: string[] = [];
    const offlineExit = await runCliCommand(parseCliArgs(["update", "--check", "--json"]), {
      fetchImpl: (async () => {
        throw new Error("ENOTFOUND offline");
      }) as unknown as typeof fetch,
      stdout: (line) => offlineLines.push(line),
    });
    expect(offlineExit).toBe(0);
    const offlinePayload = JSON.parse(offlineLines.join("\n")) as {
      status: string;
      upgradeCommands: string[];
    };
    expect(offlinePayload.status).toBe("offline");
    const tag = CLI_VERSION.includes("-beta") ? "beta" : "latest";
    expect(offlinePayload.upgradeCommands).toEqual([
      `npm i -g @hansonhub/cli@${tag}`, `npx @hansonhub/cli@${tag} up`,
    ]);
  });
});

describe("hansonhub pair", () => {
  test("calls issue_node_pairing_token RPC, saves config.json + keychain secret, and never prints raw secrets", async () => {
    const homeDir = createTempDir("hanson-pair-home-");
    const anonKeySentinel = "sb_publishable_PAIR_TEST_KEY_987654";
    const accessTokenSentinel = "eyJhbGciOiJIUzI1NiJ9.PAIR_OPERATOR_JWT.sig12345";
    const returnedPairingToken = "hsn_node_0123456789abcdef0123456789abcdef0123456789abcdef";

    let capturedUrl = "";
    let capturedBody: Record<string, unknown> | null = null;
    let capturedAuth = "";

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return Response.json({
        node_id: "office-win-01",
        pairing_token: returnedPairingToken,
        expires_at: "2027-01-01T00:00:00.000Z",
        relay_tier: "free",
      });
    }) as unknown as typeof fetch;

    const lines: string[] = [];
    const code = await runCliCommand(
      parseCliArgs([
        "pair",
        "--node-id",
        "office-win-01",
        "--name",
        "Office Workstation",
        "--relay-url",
        "https://hansonhub-relay.example.workers.dev",
        "--supabase-url",
        "https://demo.supabase.co",
        "--anon-key",
        anonKeySentinel,
        "--ttl-hours",
        "168",
        "--json",
      ]),
      {
        homeDir,
        env: {
          HANSONHUB_KEYCHAIN_MODE: "file",
          HANSONHUB_ACCESS_TOKEN: accessTokenSentinel,
        },
        fetchImpl: mockFetch,
        stdout: (line) => lines.push(line),
      }
    );

    expect(code).toBe(0);
    expect(capturedUrl).toBe("https://demo.supabase.co/rest/v1/rpc/issue_node_pairing_token");
    expect(capturedAuth).toBe(`Bearer ${accessTokenSentinel}`);
    expect(capturedBody).toMatchObject({
      p_node_id: "office-win-01",
      p_name: "Office Workstation",
      p_ttl_hours: 168,
    });

    const rawOutput = lines.join("\n");
    expect(rawOutput).not.toContain(returnedPairingToken);
    expect(rawOutput).not.toContain(anonKeySentinel);
    expect(rawOutput).not.toContain(accessTokenSentinel);

    const parsed = JSON.parse(rawOutput) as {
      paired: boolean;
      nodeId: string;
      tokenPrefix: string;
      remoteMcpUrl: string;
      keychainBackend: string;
    };
    expect(parsed.paired).toBe(true);
    expect(parsed.nodeId).toBe("office-win-01");
    expect(parsed.tokenPrefix).toBe("hsn_node_012...");
    expect(parsed.remoteMcpUrl).toBe(
      "https://hansonhub-relay.example.workers.dev/nodes/office-win-01/mcp"
    );
    expect(parsed.keychainBackend).toBe("file_0600_fallback");

    // Verify non-secret metadata persisted in config.json and pairing token stored in OS Keychain.
    const savedConfig = readLocalConfig(homeDir);
    expect(savedConfig).toMatchObject({
      cloudNodeId: "office-win-01",
      relayNodeId: "office-win-01",
      relayUrl: "https://hansonhub-relay.example.workers.dev",
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: anonKeySentinel,
    });

    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    expect(backend.getSecret("relaySecret")).toBe(returnedPairingToken);
  });
});
