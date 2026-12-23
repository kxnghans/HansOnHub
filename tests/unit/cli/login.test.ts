import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatHelp, parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import {
  DEFAULT_CONSOLE_ORIGIN,
  buildConsoleLoginUrl,
  formatDeviceCodePrompt,
  parseConsoleOrigin,
  runLogin,
  type LoginDeviceAuthInfo,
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

function makeDeviceCodeFetch(params: {
  consoleOrigin: string;
  deviceCode?: string;
  userCode?: string;
  expiresIn?: number;
  interval?: number;
  polls: Array<{ status: number; body: Record<string, unknown> }>;
  onStartBody?: (body: Record<string, unknown>) => void;
  onPollBody?: (body: Record<string, unknown>) => void;
}): typeof fetch {
  const deviceCode = params.deviceCode ?? `hsn_dc_${"a".repeat(64)}`;
  const userCode = params.userCode ?? "ABCD-2345";
  const expiresIn = params.expiresIn ?? 600;
  const interval = params.interval ?? 5;
  let pollIdx = 0;

  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === "string" ? JSON.parse(init.body) : {};

    if (url === `${params.consoleOrigin}/api/device-auth/start`) {
      params.onStartBody?.(rawBody as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          device_code: deviceCode,
          user_code: userCode,
          verification_uri: `${params.consoleOrigin}/portal/pair`,
          verification_uri_complete: `${params.consoleOrigin}/portal/pair?code=${encodeURIComponent(userCode)}`,
          expires_in: expiresIn,
          interval,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url === `${params.consoleOrigin}/api/device-auth/poll`) {
      params.onPollBody?.(rawBody as Record<string, unknown>);
      const next = params.polls[Math.min(pollIdx, params.polls.length - 1)];
      pollIdx += 1;
      return new Response(JSON.stringify(next?.body ?? { error: "invalid_grant" }), {
        status: next?.status ?? 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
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

describe("hansonhub login RFC 8628 device-code flow", () => {
  test("completes happy path pairing, prints code/URL/expiry to stdout, opens browser, and stores only the node pairing token", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "https://hansonhub.dev";
    const pairingTokenSentinel = "hsn_node_LOGIN_PAIRING_SECRET_0123456789abcdef";
    const staleAccessToken = "eyJhbGciOiJIUzI1NiJ9.STALE_SUPABASE_TOKEN.sig12345";
    const anonKey = "sb_publishable_login_test_key_123456";
    const deviceCode = `hsn_dc_${"b".repeat(64)}`;

    // Seed a stale cloudAccessToken to verify login actively clears it.
    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    backend.setSecret("cloudAccessToken", staleAccessToken);

    const openedUrls: string[] = [];
    const stdoutLines: string[] = [];
    const startBodies: Array<Record<string, unknown>> = [];
    const pollBodies: Array<Record<string, unknown>> = [];
    const sleptMs: number[] = [];
    let capturedInfo: LoginDeviceAuthInfo | null = null;
    let fakeNow = 1_000_000;

    const fetchImpl = makeDeviceCodeFetch({
      consoleOrigin,
      deviceCode,
      userCode: "WXYZ-6789",
      expiresIn: 600,
      interval: 5,
      onStartBody: (body) => startBodies.push(body),
      onPollBody: (body) => pollBodies.push(body),
      polls: [
        {
          status: 200,
          body: {
            node_id: "workstation-01",
            pairing_token: pairingTokenSentinel,
            expires_at: "2027-01-20T00:00:00.000Z",
            relay_tier: "pro",
            relay_url: "https://relay.hansonhub.dev",
            supabase_url: "https://demo.supabase.co",
            supabase_publishable_key: anonKey,
            env: "qa",
          },
        },
      ],
    });

    const exitCode = await runCliCommand(
      parseCliArgs([
        "login",
        "--node-id",
        "workstation-01",
        "--console-url",
        consoleOrigin,
        "--no-onboard",
      ]),
      {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        platform: "darwin",
        fetchImpl,
        sleepImpl: async (ms) => {
          sleptMs.push(ms);
          fakeNow += ms;
        },
        nowImpl: () => fakeNow,
        stdout: (line) => stdoutLines.push(line),
        openBrowser: (url) => openedUrls.push(url),
        onLoginDeviceCode: (info) => {
          capturedInfo = info;
        },
      }
    );

    expect(exitCode).toBe(0);
    expect(capturedInfo).not.toBeNull();
    expect(startBodies).toHaveLength(1);
    expect(startBodies[0]?.node_id).toBe("workstation-01");
    expect(typeof startBodies[0]?.node_name).toBe("string");
    expect(startBodies[0]?.platform).toBe("darwin");
    expect(typeof startBodies[0]?.daemon_version).toBe("string");

    expect(pollBodies).toEqual([{ device_code: deviceCode }]);
    expect(sleptMs).toEqual([5000]);

    const expectedVerifyUrl = `${consoleOrigin}/portal/pair?code=WXYZ-6789`;
    expect(openedUrls).toEqual([expectedVerifyUrl]);

    const output = stdoutLines.join("\n");
    expect(output).toContain("WXYZ-6789");
    expect(output).toContain(expectedVerifyUrl);
    expect(output).toContain("10 min");
    expect(output).not.toContain(pairingTokenSentinel);
    expect(output).not.toContain(deviceCode);
    expect(output).not.toContain(staleAccessToken);

    const savedConfig = readLocalConfig(homeDir);
    expect(savedConfig).toEqual({
      relayUrl: "https://relay.hansonhub.dev",
      relayNodeId: "workstation-01",
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: anonKey,
      cloudNodeId: "workstation-01",
      cloudEnv: "qa",
    });
    const configRaw = fs.readFileSync(path.join(homeDir, "config.json"), "utf8");
    expect(configRaw).not.toContain(pairingTokenSentinel);
    expect(configRaw).not.toContain(staleAccessToken);

    // Strictly node pairing token stored; Supabase access token MUST be absent/cleared.
    expect(backend.getSecret("relaySecret")).toBe(pairingTokenSentinel);
    expect(backend.getSecret("cloudAccessToken")).toBeNull();
  });

  test("handles authorization_pending -> slow_down (default +5s and retry_after) -> approved and emits clean --json stdout", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "https://hansonhub.dev";
    const pairingToken = "hsn_node_SLOW_DOWN_OK_0123456789abcdef";
    const anonKey = "sb_publishable_slow_down_key_123456";
    const sleptMs: number[] = [];
    const stdoutLines: string[] = [];
    let fakeNow = 0;

    const fetchImpl = makeDeviceCodeFetch({
      consoleOrigin,
      userCode: "KLMN-4567",
      expiresIn: 600,
      interval: 5,
      polls: [
        { status: 400, body: { error: "authorization_pending" } },
        { status: 400, body: { error: "slow_down" } },
        { status: 400, body: { error: "slow_down", retry_after: 18 } },
        { status: 400, body: { error: "authorization_pending" } },
        {
          status: 200,
          body: {
            node_id: "vps-runner-1",
            pairing_token: pairingToken,
            expires_at: null,
            relay_tier: "free",
            relay_url: "https://relay.hansonhub.dev",
            supabase_url: "https://demo.supabase.co",
            supabase_publishable_key: anonKey,
            env: "prod",
          },
        },
      ],
    });

    const exitCode = await runCliCommand(
      parseCliArgs(["login", "--node-id", "vps-runner-1", "--no-open", "--json"]),
      {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl,
        sleepImpl: async (ms) => {
          sleptMs.push(ms);
          fakeNow += ms;
        },
        nowImpl: () => fakeNow,
        stdout: (line) => stdoutLines.push(line),
        openBrowser: () => {
          throw new Error("openBrowser must not be called with --no-open");
        },
      }
    );

    expect(exitCode).toBe(0);
    // 5s initial -> pending (5s) -> slow_down (+5s = 10s) -> slow_down (retry_after 18s) -> pending (18s)
    expect(sleptMs).toEqual([5_000, 5_000, 10_000, 18_000, 18_000]);

    const rawJson = stdoutLines.join("\n");
    expect(rawJson).not.toContain(pairingToken);
    const parsed = JSON.parse(rawJson) as {
      paired: boolean;
      nodeId: string;
      cloudEnv: string;
      cloudAccessTokenStored: boolean;
      tokenPrefix: string;
      remoteMcpUrl: string;
    };
    expect(parsed.paired).toBe(true);
    expect(parsed.nodeId).toBe("vps-runner-1");
    expect(parsed.cloudEnv).toBe("production");
    expect(parsed.cloudAccessTokenStored).toBe(false);
    expect(parsed.tokenPrefix).toBe("hsn_node_SLO...");
    expect(parsed.remoteMcpUrl).toBe("https://relay.hansonhub.dev/nodes/vps-runner-1/mcp");
  });

  test("works cleanly in headless SSH mode (openBrowser: false) without launching a browser or local callback server", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "https://hansonhub.dev";
    const pairingToken = "hsn_node_HEADLESS_SSH_0123456789abcdef";
    const anonKey = "sb_publishable_headless_key_123456";
    let opened = false;
    let promptShown: LoginDeviceAuthInfo | null = null;
    let fakeNow = 0;

    const fetchImpl = makeDeviceCodeFetch({
      consoleOrigin,
      userCode: "QRST-8923",
      expiresIn: 600,
      interval: 5,
      polls: [
        {
          status: 200,
          body: {
            node_id: "ssh-box",
            pairing_token: pairingToken,
            relay_url: "https://relay.hansonhub.dev",
            supabase_url: "https://demo.supabase.co",
            supabase_publishable_key: anonKey,
            env: "production",
          },
        },
      ],
    });

    const result = await runLogin({
      homeDir,
      nodeId: "ssh-box",
      openBrowser: false,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      fetchImpl,
      sleepImpl: async (ms) => {
        fakeNow += ms;
      },
      nowImpl: () => fakeNow,
      openUrl: () => {
        opened = true;
      },
      onDeviceCode: (info) => {
        promptShown = info;
      },
    });

    expect(opened).toBe(false);
    expect(promptShown).not.toBeNull();
    const promptText = formatDeviceCodePrompt(promptShown!);
    expect(promptText).toContain("QRST-8923");
    expect(promptText).toContain(`${consoleOrigin}/portal/pair?code=QRST-8923`);
    expect(promptText).toContain("10 min");

    expect(result.paired).toBe(true);
    expect(result.cloudAccessTokenStored).toBe(false);
    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    expect(backend.getSecret("relaySecret")).toBe(pairingToken);
    expect(backend.getSecret("cloudAccessToken")).toBeNull();
  });

  test("fails clearly on access_denied, expired_token, invalid_grant, and timeout", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "https://hansonhub.dev";

    const runErrorCase = async (
      polls: Array<{ status: number; body: Record<string, unknown> }>,
      timeoutMs = 60_000
    ) => {
      let fakeNow = 0;
      const fetchImpl = makeDeviceCodeFetch({ consoleOrigin, polls, expiresIn: 600, interval: 5 });
      return runLogin({
        homeDir,
        nodeId: "err-node",
        openBrowser: false,
        timeoutMs,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl,
        sleepImpl: async (ms) => {
          fakeNow += ms;
        },
        nowImpl: () => fakeNow,
      });
    };

    await expect(runErrorCase([{ status: 400, body: { error: "access_denied" } }])).rejects.toThrow(
      /denied/i
    );
    await expect(runErrorCase([{ status: 400, body: { error: "expired_token" } }])).rejects.toThrow(
      /expired/i
    );
    await expect(runErrorCase([{ status: 400, body: { error: "invalid_grant" } }])).rejects.toThrow(
      /invalid|consumed/i
    );
    await expect(
      runErrorCase([{ status: 400, body: { error: "authorization_pending" } }], 8_000)
    ).rejects.toThrow(/timed out/i);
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

  test("retries transient poll transport/HTTP errors with bounded exponential backoff and preserves credentials on failure (HC-41)", async () => {
    const homeDir = createTempHome();
    const consoleOrigin = "https://hansonhub.dev";
    const existingSecret = "hsn_node_EXISTING_CREDENTIAL_KEEP_ME_0123456789";
    const newSecret = "hsn_node_NEW_CREDENTIAL_AFTER_RETRY_0123456789";
    const backend = resolveKeychainBackend(homeDir, { HANSONHUB_KEYCHAIN_MODE: "file" });
    backend.setSecret("relaySecret", existingSecret);

    const sleptMs: number[] = [];
    let pollAttempt = 0;
    let fakeNow = 0;

    const transientFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${consoleOrigin}/api/device-auth/start`) {
        return Response.json({
          device_code: `hsn_dc_${"z".repeat(64)}`,
          user_code: "RTRY-1234",
          verification_uri: `${consoleOrigin}/portal/pair`,
          verification_uri_complete: `${consoleOrigin}/portal/pair?code=RTRY-1234`,
          expires_in: 600,
          interval: 2,
        });
      }
      pollAttempt += 1;
      if (pollAttempt === 1) {
        throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
      }
      if (pollAttempt === 2) {
        return new Response("Bad Gateway", { status: 502 });
      }
      if (pollAttempt === 3) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return Response.json({
        node_id: "retry-node",
        pairing_token: newSecret,
        relay_url: "https://relay.hansonhub.dev",
        supabase_url: "https://demo.supabase.co",
        supabase_publishable_key: "sb_publishable_retry_key_123456",
        env: "production",
      });
    }) as typeof fetch;

    const okResult = await runLogin({
      homeDir,
      nodeId: "retry-node",
      openBrowser: false,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      fetchImpl: transientFetch,
      sleepImpl: async (ms) => {
        sleptMs.push(ms);
        fakeNow += ms;
      },
      nowImpl: () => fakeNow,
    });
    expect(okResult.paired).toBe(true);
    expect(backend.getSecret("relaySecret")).toBe(newSecret);
    // Initial poll wait (2s) + 3 exponential backoff retries (2s, 4s, 8s)
    expect(sleptMs).toEqual([2_000, 2_000, 4_000, 8_000]);

    // Exhausting retries preserves the existing local credential untouched.
    backend.setSecret("relaySecret", existingSecret);
    const always504Fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${consoleOrigin}/api/device-auth/start`) {
        return Response.json({
          device_code: `hsn_dc_${"y".repeat(64)}`,
          user_code: "FAIL-5678",
          verification_uri: `${consoleOrigin}/portal/pair`,
          verification_uri_complete: `${consoleOrigin}/portal/pair?code=FAIL-5678`,
          expires_in: 600,
          interval: 2,
        });
      }
      return new Response("Gateway Timeout", { status: 504 });
    }) as typeof fetch;

    await expect(
      runLogin({
        homeDir,
        nodeId: "retry-node",
        openBrowser: false,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl: always504Fetch,
        sleepImpl: async (ms) => {
          fakeNow += ms;
        },
        nowImpl: () => fakeNow,
      })
    ).rejects.toThrow(/504/);
    expect(backend.getSecret("relaySecret")).toBe(existingSecret);
  });
});
