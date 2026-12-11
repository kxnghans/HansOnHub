import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatHelp, parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import {
  DEFAULT_CONSOLE_ORIGIN,
  buildConsoleLoginUrl,
  parseConsoleOrigin,
  runLogin,
  type LoginListeningInfo,
} from "../../../src/cli/login";
import {
  mergeConfigIntoEnv,
  readLocalConfig,
  resolveKeychainBackend,
} from "../../../src/core/config-store";
import { HansonError } from "../../../src/contracts/schemas";

const tempDirs: string[] = [];

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-login-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("hansonhub login CLI args and URL validation", () => {
  test("parses login flags and rejects insecure non-loopback --console-url", () => {
    const parsed = parseCliArgs([
      "login",
      "--node-id",
      "kobby-pc",
      "--console-url",
      "http://127.0.0.1:4173",
      "--no-open",
      "--timeout-ms",
      "5000",
      "--json",
    ]);
    expect(parsed).toEqual({
      command: "login",
      nodeId: "kobby-pc",
      consoleUrl: "http://127.0.0.1:4173",
      openBrowser: false,
      timeoutMs: 5000,
      json: true,
    });

    expect(formatHelp()).toContain("hansonhub login");
    expect(parseConsoleOrigin("https://hansonhub.dev/")).toBe(DEFAULT_CONSOLE_ORIGIN);
    expect(parseConsoleOrigin("https://hansonhub.pages.dev/")).toBe("https://hansonhub.pages.dev");
    expect(parseConsoleOrigin("http://localhost:8080")).toBe("http://localhost:8080");

    expect(() =>
      parseCliArgs(["login", "--console-url", "http://evil.example.com"])
    ).toThrow(HansonError);
    expect(() =>
      parseCliArgs(["login", "--console-url", "https://user:pass@hansonhub.dev"])
    ).toThrow(HansonError);
    expect(() =>
      parseCliArgs(["login", "--console-url", "https://hansonhub.dev/extra"])
    ).toThrow(HansonError);

    const loginUrl = buildConsoleLoginUrl({
      consoleOrigin: DEFAULT_CONSOLE_ORIGIN,
      port: 54321,
      state: "abc123",
      nodeId: "kobby-pc",
    });
    expect(loginUrl).toBe(
      "https://hansonhub.dev/#console?cli_port=54321&cli_state=abc123&node_id=kobby-pc"
    );
  });
});

describe("hansonhub login loopback callback flow", () => {
  test("rejects wrong Origin and invalid state with 403, then accepts valid callback and saves secrets to keychain without printing them", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "http://127.0.0.1:4173";
    const pairingTokenSentinel = "hsn_node_LOGIN_PAIRING_SECRET_0123456789abcdef";
    const accessTokenSentinel = "eyJhbGciOiJIUzI1NiJ9.LOGIN_ACCESS_TOKEN_SECRET.sig12345";
    const anonKey = "sb_publishable_login_test_key_123456";

    const openedUrls: string[] = [];
    let listeningInfo: LoginListeningInfo | null = null;
    let resolveListening: ((info: LoginListeningInfo) => void) | null = null;
    const listeningPromise = new Promise<LoginListeningInfo>((resolve) => {
      resolveListening = resolve;
    });

    const stdoutLines: string[] = [];
    const cliPromise = runCliCommand(
      parseCliArgs([
        "login",
        "--node-id",
        "workstation-01",
        "--console-url",
        consoleOrigin,
        "--timeout-ms",
        "5000",
        "--json",
      ]),
      {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        stdout: (line) => stdoutLines.push(line),
        openBrowser: (url) => {
          openedUrls.push(url);
        },
        onLoginListening: (info) => {
          listeningInfo = info;
          resolveListening?.(info);
        },
      }
    );

    const info = await listeningPromise;
    expect(listeningInfo).not.toBeNull();
    expect(info.state).toMatch(/^[0-9a-f]{64}$/);
    expect(info.loginUrl).toBe(
      `${consoleOrigin}/#console?cli_port=${info.port}&cli_state=${info.state}&node_id=workstation-01`
    );
    expect(openedUrls).toEqual([info.loginUrl]);

    const callbackUrl = `http://127.0.0.1:${info.port}/callback`;

    // 1. OPTIONS preflight with wrong Origin -> 403 without CORS allow header.
    const badPreflight = await fetch(callbackUrl, {
      method: "OPTIONS",
      headers: { Origin: "https://attacker.example.com" },
    });
    expect(badPreflight.status).toBe(403);
    expect(badPreflight.headers.get("access-control-allow-origin")).toBeNull();

    // 2. OPTIONS preflight with exact consoleOrigin -> 204 with strict CORS header.
    const okPreflight = await fetch(callbackUrl, {
      method: "OPTIONS",
      headers: { Origin: consoleOrigin },
    });
    expect(okPreflight.status).toBe(204);
    expect(okPreflight.headers.get("access-control-allow-origin")).toBe(consoleOrigin);

    // 3. POST with wrong Origin -> 403 (and server remains alive for the real user).
    const wrongOriginRes = await fetch(callbackUrl, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        state: info.state,
        nodeId: "workstation-01",
        pairingToken: pairingTokenSentinel,
        relayUrl: "https://hansonhub-relay.hansoncreation.workers.dev",
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: anonKey,
      }),
    });
    expect(wrongOriginRes.status).toBe(403);

    // 4. POST with wrong state nonce -> 403 (constant-time check; server stays alive).
    const wrongStateRes = await fetch(callbackUrl, {
      method: "POST",
      headers: {
        Origin: consoleOrigin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        state: "0".repeat(64),
        nodeId: "workstation-01",
        pairingToken: pairingTokenSentinel,
        relayUrl: "https://hansonhub-relay.hansoncreation.workers.dev",
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: anonKey,
      }),
    });
    expect(wrongStateRes.status).toBe(403);

    // 5. Valid POST -> 200 OK, persists config + keychain, and resolves CLI cleanly.
    const okRes = await fetch(callbackUrl, {
      method: "POST",
      headers: {
        Origin: consoleOrigin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        state: info.state,
        nodeId: "workstation-01",
        pairingToken: pairingTokenSentinel,
        relayUrl: "https://hansonhub-relay.hansoncreation.workers.dev",
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: anonKey,
        accessToken: accessTokenSentinel,
        cloudEnv: "qa",
      }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("access-control-allow-origin")).toBe(consoleOrigin);
    expect(await okRes.json()).toEqual({
      ok: true,
      nodeId: "workstation-01",
      remoteMcpUrl:
        "https://hansonhub-relay.hansoncreation.workers.dev/nodes/workstation-01/mcp",
    });

    const exitCode = await cliPromise;
    expect(exitCode).toBe(0);

    const rawOutput = stdoutLines.join("\n");
    expect(rawOutput).not.toContain(pairingTokenSentinel);
    expect(rawOutput).not.toContain(accessTokenSentinel);

    const parsedOut = JSON.parse(rawOutput) as {
      paired: boolean;
      nodeId: string;
      cloudEnv: string;
      cloudAccessTokenStored: boolean;
      tokenPrefix: string;
      remoteMcpUrl: string;
    };
    expect(parsedOut.paired).toBe(true);
    expect(parsedOut.nodeId).toBe("workstation-01");
    expect(parsedOut.cloudEnv).toBe("qa");
    expect(parsedOut.cloudAccessTokenStored).toBe(true);
    expect(parsedOut.tokenPrefix).toBe("hsn_node_LOG...");

    // Verify config.json has non-secret metadata only and Keychain holds both secrets.
    const savedConfig = readLocalConfig(homeDir);
    expect(savedConfig).toEqual({
      relayUrl: "https://hansonhub-relay.hansoncreation.workers.dev",
      relayNodeId: "workstation-01",
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: anonKey,
      cloudNodeId: "workstation-01",
      cloudEnv: "qa",
    });
    const configRaw = fs.readFileSync(path.join(homeDir, "config.json"), "utf8");
    expect(configRaw).not.toContain(pairingTokenSentinel);
    expect(configRaw).not.toContain(accessTokenSentinel);

    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    expect(backend.getSecret("relaySecret")).toBe(pairingTokenSentinel);
    expect(backend.getSecret("cloudAccessToken")).toBe(accessTokenSentinel);

    // Callback server must be closed after completion.
    await expect(fetch(callbackUrl, { method: "OPTIONS" })).rejects.toThrow();
  });

  test("times out cleanly and closes callback server if browser authorization never arrives", async () => {
    const homeDir = createTempHome();
    let boundPort = 0;

    await expect(
      runLogin({
        homeDir,
        openBrowser: false,
        timeoutMs: 120,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        onListening: (info) => {
          boundPort = info.port;
        },
      })
    ).rejects.toThrow(/timed out/i);

    expect(boundPort).toBeGreaterThan(0);
    await expect(fetch(`http://127.0.0.1:${boundPort}/callback`)).rejects.toThrow();
  });

  test("supports config set approvalWebhookUrl for https and loopback, and rejects insecure remote http", async () => {
    const homeDir = createTempHome();
    const env: NodeJS.ProcessEnv = { HANSONHUB_KEYCHAIN_MODE: "file" };

    const lines: string[] = [];
    const code = await runCliCommand(
      parseCliArgs([
        "config",
        "set",
        "approvalWebhookUrl",
        "https://hooks.example.com/services/abc/def",
      ]),
      { homeDir, env, stdout: (line) => lines.push(line) }
    );
    expect(code).toBe(0);
    expect(readLocalConfig(homeDir).approvalWebhookUrl).toBe(
      "https://hooks.example.com/services/abc/def"
    );
    expect(mergeConfigIntoEnv(homeDir, env).HANSONHUB_APPROVAL_WEBHOOK_URL).toBe(
      "https://hooks.example.com/services/abc/def"
    );

    await expect(
      runCliCommand(
        parseCliArgs(["config", "set", "approvalWebhookUrl", "http://insecure.example.com/hook"]),
        { homeDir, env }
      )
    ).rejects.toThrow(HansonError);
  });
});
