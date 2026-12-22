import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { formatDoctorHuman, runDoctor } from "../../../src/cli/doctor";
import {
  getAdminTokenPath,
  getBrowserRuntimePath,
  getDaemonStatePath,
  getDbPath,
  getProfileDir,
} from "../../../src/contracts/paths";

/** Allocate a currently free ephemeral loopback port and release it for testing. */
function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen({ host: "127.0.0.1", port: 0 }, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

const tempDirs: string[] = [];
const fastDoctorStubs = {
  discoverBrowserFn: () => ({
    executablePath: "/usr/bin/chromium",
    kind: "chromium" as const,
    version: "130.0.0.0",
  }),
  commandExistsFn: () => false,
};

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-doctor-test-"));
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

describe("runDoctor", () => {
  test("reports runtime, browser, available port, and clean human formatting", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const report = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      ...fastDoctorStubs,
    });
    expect(report.runtime.bunVersion).toBe(Bun.version);
    expect(report.runtime.homeDir).toBe(homeDir);

    const byName = new Map(report.checks.map((check) => [check.name, check]));
    expect(byName.get("runtime")?.status).toBe("ok");
    expect(byName.get("port")?.status).toBe("ok");
    expect(byName.get("port")?.details?.state).toBe("available");
    expect(byName.get("daemon_state")?.status).toBe("ok");
    expect(byName.get("browser_profiles")?.status).toBe("ok");
    expect(byName.get("mcp_config")?.status).toBe("warn");

    const human = formatDoctorHuman(report);
    expect(human).toContain("HansOnHub Doctor");
    expect(human).toContain("runtime:");
    expect(human).toContain("port:");
    expect(human).toContain("mcp_config:");
  });

  test("detects healthy HansOnHub daemon vs port_conflict on occupied loopback ports", async () => {
    const homeDir = createTempHome();

    const healthyServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/api/health") {
          return Response.json({ ok: true, service: "hansonhub" });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const foreignHttpServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("Other app", { status: 200 });
      },
    });

    const rawTcpServer = net.createServer((socket) => {
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      rawTcpServer.listen({ host: "127.0.0.1", port: 0 }, () => resolve());
    });
    const rawTcpAddr = rawTcpServer.address();
    const rawTcpPort = typeof rawTcpAddr === "object" && rawTcpAddr ? rawTcpAddr.port : 0;

    try {
      const healthyReport = await runDoctor({
        homeDir,
        port: healthyServer.port,
        userHome: homeDir,
        ...fastDoctorStubs,
      });
      const healthyPortCheck = healthyReport.checks.find((c) => c.name === "port");
      expect(healthyPortCheck?.status).toBe("ok");
      expect(healthyPortCheck?.details?.state).toBe("hanson_running");

      const conflictHttpReport = await runDoctor({
        homeDir,
        port: foreignHttpServer.port,
        userHome: homeDir,
        ...fastDoctorStubs,
      });
      const conflictHttpCheck = conflictHttpReport.checks.find((c) => c.name === "port");
      expect(conflictHttpReport.ok).toBe(false);
      expect(conflictHttpCheck?.status).toBe("fail");
      expect(conflictHttpCheck?.details?.state).toBe("port_conflict");

      const conflictTcpReport = await runDoctor({
        homeDir,
        port: rawTcpPort,
        userHome: homeDir,
        ...fastDoctorStubs,
      });
      const conflictTcpCheck = conflictTcpReport.checks.find((c) => c.name === "port");
      expect(conflictTcpReport.ok).toBe(false);
      expect(conflictTcpCheck?.status).toBe("fail");
      expect(conflictTcpCheck?.details?.state).toBe("port_conflict");
    } finally {
      healthyServer.stop(true);
      foreignHttpServer.stop(true);
      rawTcpServer.close();
    }
  });

  test("detects stale daemon.json and browser profile locks and repairs them with --fix", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();
    const deadPid = 999_999;

    fs.writeFileSync(
      getDaemonStatePath(homeDir),
      JSON.stringify({
        pid: deadPid,
        host: "127.0.0.1",
        port: freePort,
        startedAt: "2026-01-01T00:00:00.000Z",
        version: "0.1.0",
        homeDir,
      }),
      "utf8"
    );

    const profileDir = getProfileDir("default", homeDir);
    fs.mkdirSync(profileDir, { recursive: true });
    const runtimePath = getBrowserRuntimePath("default", homeDir);
    fs.writeFileSync(
      runtimePath,
      JSON.stringify({
        profileId: "default",
        pid: deadPid,
        cdpPort: 9222,
        wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/dead",
        executablePath: "/usr/bin/chromium",
        headless: true,
        startedAt: "2026-01-01T00:00:00.000Z",
      }),
      "utf8"
    );
    const lockPath = path.join(profileDir, "SingletonLock");
    fs.writeFileSync(lockPath, "stale-lock", "utf8");

    const beforeFix = await runDoctor({
      homeDir,
      port: freePort,
      fix: false,
      userHome: homeDir,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      ...fastDoctorStubs,
    });
    const daemonBefore = beforeFix.checks.find((c) => c.name === "daemon_state");
    const profilesBefore = beforeFix.checks.find((c) => c.name === "browser_profiles");
    expect(daemonBefore?.status).toBe("warn");
    expect(daemonBefore?.details?.state).toBe("stale");
    expect(profilesBefore?.status).toBe("warn");
    expect(profilesBefore?.details?.staleRuntimeFiles).toBe(1);
    expect(profilesBefore?.details?.staleLockFiles).toBe(1);

    const afterFix = await runDoctor({
      homeDir,
      port: freePort,
      fix: true,
      userHome: homeDir,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      ...fastDoctorStubs,
    });
    const daemonAfter = afterFix.checks.find((c) => c.name === "daemon_state");
    const profilesAfter = afterFix.checks.find((c) => c.name === "browser_profiles");
    expect(daemonAfter?.status).toBe("ok");
    expect(daemonAfter?.details?.cleaned).toBe(true);
    expect(profilesAfter?.status).toBe("ok");
    expect(profilesAfter?.details?.cleanedCount).toBe(2);
    expect(fs.existsSync(getDaemonStatePath(homeDir))).toBe(false);
    expect(fs.existsSync(runtimePath)).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  test("emits OS-specific browser install guidance when no browser is discovered", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const darwinReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      platform: "darwin",
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      discoverBrowserFn: () => null,
      commandExistsFn: () => false,
    });
    const darwinBrowser = darwinReport.checks.find((c) => c.name === "browser");
    expect(darwinBrowser?.status).toBe("fail");
    expect(darwinBrowser?.summary).toContain("brew install --cask google-chrome");
    expect(darwinBrowser?.summary).toContain("npx playwright install chromium");

    const linuxReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      platform: "linux",
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      discoverBrowserFn: () => null,
      commandExistsFn: () => false,
    });
    const linuxBrowser = linuxReport.checks.find((c) => c.name === "browser");
    expect(linuxBrowser?.summary).toContain("apt-get install -y chromium");
    expect(linuxBrowser?.summary).toContain("npx playwright install chromium");

    const winReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      platform: "win32",
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      discoverBrowserFn: () => null,
      commandExistsFn: () => false,
    });
    const winBrowser = winReport.checks.find((c) => c.name === "browser");
    expect(winBrowser?.summary).toContain("Google.Chrome");
    expect(winBrowser?.summary).toContain("Microsoft.Edge");
    expect(winBrowser?.summary).toContain("npx playwright install chromium");
  });

  test("inspects mcp_clients across Claude Code, Cursor, and Codex and repairs malformed JSON entries with --fix without touching other servers", async () => {
    const homeDir = createTempHome();
    const userHome = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const claudePath = path.join(userHome, ".claude.json");
    fs.writeFileSync(
      claudePath,
      JSON.stringify(
        {
          theme: "dark",
          mcpServers: {
            otherServer: { command: "npx", args: ["-y", "other-mcp"] },
            hansonhub: { command: "hanson", args: "bad-not-array" },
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
      JSON.stringify(
        {
          mcpServers: {
            filesystem: { command: "mcp-fs", args: ["."] },
            hanson: { command: "hanson", args: ["mcp"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const codexDir = path.join(userHome, ".codex");
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(
      path.join(codexDir, "config.toml"),
      '[mcp_servers.hansonhub]\ncommand = "hansonhub"\nargs = ["mcp", "--client", "cli_1"]\n',
      "utf8"
    );

    const before = await runDoctor({
      homeDir,
      port: freePort,
      userHome,
      fix: false,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      ...fastDoctorStubs,
    });
    const mcpBefore = before.checks.find((c) => c.name === "mcp_clients");
    expect(mcpBefore?.status).toBe("warn");
    expect(mcpBefore?.details?.claudeCode).toBe("malformed");
    expect(mcpBefore?.details?.cursor).toBe("malformed");
    expect(mcpBefore?.details?.codex).toBe("configured");

    const after = await runDoctor({
      homeDir,
      port: freePort,
      userHome,
      fix: true,
      env: { HANSONHUB_KEYCHAIN_MODE: "file" },
      ...fastDoctorStubs,
    });
    const mcpAfter = after.checks.find((c) => c.name === "mcp_clients");
    expect(mcpAfter?.status).toBe("ok");
    expect(mcpAfter?.details?.claudeCode).toBe("repaired");
    expect(mcpAfter?.details?.cursor).toBe("repaired");
    expect(mcpAfter?.details?.repairedCount).toBe(2);

    const repairedClaude = JSON.parse(fs.readFileSync(claudePath, "utf8")) as {
      theme: string;
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(repairedClaude.theme).toBe("dark");
    expect(repairedClaude.mcpServers.otherServer).toEqual({
      command: "npx",
      args: ["-y", "other-mcp"],
    });
    expect(repairedClaude.mcpServers.hansonhub?.command).toBeTruthy();
    expect(repairedClaude.mcpServers.hansonhub?.args).toContain("mcp");

    const repairedCursor = JSON.parse(fs.readFileSync(cursorPath, "utf8")) as {
      mcpServers: Record<string, unknown>;
    };
    expect(repairedCursor.mcpServers.filesystem).toEqual({ command: "mcp-fs", args: ["."] });
    expect("hanson" in repairedCursor.mcpServers).toBe(false);
    expect("hansonhub" in repairedCursor.mcpServers).toBe(true);
  });

  test("reports active keychain backend and optional op/bw CLI presence", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const report = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      platform: "win32",
      env: {},
      discoverBrowserFn: fastDoctorStubs.discoverBrowserFn,
      commandExistsFn: (cmd) => cmd === "op",
    });
    const keychainCheck = report.checks.find((c) => c.name === "keychain");
    expect(keychainCheck?.status).toBe("ok");
    expect(keychainCheck?.details?.backend).toBe("windows_dpapi");
    expect(keychainCheck?.details?.encryptedAtRest).toBe(true);
    expect(keychainCheck?.details?.degradedPlaintextFallback).toBe(false);
    expect(keychainCheck?.details?.opCliAvailable).toBe(true);
    expect(keychainCheck?.details?.bwCliAvailable).toBe(false);
  });

  test("warns honestly when file_0600_fallback is active without leaking stored secrets", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();
    const sentinel = "relay_PLAINTEXT_FALLBACK_SENTINEL_4422";

    fs.mkdirSync(path.join(homeDir, "secrets"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(homeDir, "secrets", "relaySecret.secret"), `${sentinel}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });

    const report = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      platform: "linux",
      env: {},
      discoverBrowserFn: fastDoctorStubs.discoverBrowserFn,
      commandExistsFn: () => false,
    });

    expect(report.ok).toBe(true);
    const keychainCheck = report.checks.find((c) => c.name === "keychain");
    expect(keychainCheck?.status).toBe("warn");
    expect(keychainCheck?.details?.backend).toBe("file_0600_fallback");
    expect(keychainCheck?.details?.degradedPlaintextFallback).toBe(true);
    expect(keychainCheck?.details?.encryptedAtRest).toBe(false);
    expect(keychainCheck?.summary).toContain("0600 plaintext file");
    expect(keychainCheck?.summary).toContain("secret-tool");

    const serialized = JSON.stringify(report);
    const human = formatDoctorHuman(report);
    expect(serialized).not.toContain(sentinel);
    expect(human).not.toContain(sentinel);
    expect(human).toContain("[WARN] keychain:");
  });

  test("never leaks admin tokens, bearer tokens, hashes, or cookies into report JSON or human output", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const adminSecret = "adm_SUPER_SECRET_SENTINEL_9911";
    const clientTokenHash = "sha256_SUPER_SECRET_CLIENT_HASH_8822";
    const bearerSecret = "hsn_SUPER_SECRET_BEARER_7733";
    const cookieSecret = "portal_session=SUPER_SECRET_COOKIE_6644";

    fs.writeFileSync(getAdminTokenPath(homeDir), adminSecret, "utf8");

    const db = new Database(getDbPath(homeDir));
    db.exec(`
      CREATE TABLE clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
    `);
    db.query(
      "INSERT INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)"
    ).run("cli_1", `Client ${bearerSecret}`, "hsn_test", clientTokenHash, "2026-01-01T00:00:00.000Z");
    db.close();

    const profileDir = getProfileDir("default", homeDir);
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "Cookies"), cookieSecret, "utf8");

    const report = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      ...fastDoctorStubs,
    });
    const mcpCheck = report.checks.find((c) => c.name === "mcp_config");
    expect(mcpCheck?.status).toBe("ok");
    expect(mcpCheck?.details?.activeClientsCount).toBe(1);

    const serialized = JSON.stringify(report);
    const human = formatDoctorHuman(report);

    for (const secret of [adminSecret, clientTokenHash, bearerSecret, cookieSecret]) {
      expect(serialized).not.toContain(secret);
      expect(human).not.toContain(secret);
    }
  });

  test("validates optional relay configuration, probes /health, auto-migrates legacy workers.dev, and warns on sync-gap without leaking secrets", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const localReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      env: {},
      ...fastDoctorStubs,
    });
    const localRelay = localReport.checks.find((c) => c.name === "relay");
    expect(localRelay?.status).toBe("ok");
    expect(localRelay?.details?.state).toBe("local_only");

    const relaySecret = "relay_SUPER_SECRET_SENTINEL_1234567890";
    const cloudToken = "cloud_SUPER_SECRET_TOKEN_9876543210";
    const healthyFetch = (async () =>
      Response.json({ ok: true, service: "hansonhub-relay" })) as unknown as typeof fetch;

    const configuredReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      env: {
        HANSONHUB_RELAY_URL: "https://relay.hansonhub.dev",
        HANSONHUB_RELAY_NODE_ID: "workstation-01",
        HANSONHUB_RELAY_SECRET: relaySecret,
        HANSONHUB_CLOUD_ACCESS_TOKEN: cloudToken,
      },
      fetchImpl: healthyFetch,
      ...fastDoctorStubs,
    });
    const configuredRelay = configuredReport.checks.find((c) => c.name === "relay");
    expect(configuredRelay?.status).toBe("ok");
    expect(configuredRelay?.details?.state).toBe("configured");
    expect(configuredRelay?.details?.relayReachable).toBe(true);
    expect(configuredRelay?.details?.syncGap).toBe(false);
    expect(configuredRelay?.details?.remoteMcpUrl).toBe(
      "https://relay.hansonhub.dev/nodes/workstation-01/mcp"
    );
    expect(JSON.stringify(configuredReport)).not.toContain(relaySecret);
    expect(JSON.stringify(configuredReport)).not.toContain(cloudToken);
    expect(formatDoctorHuman(configuredReport)).not.toContain(relaySecret);

    // Sync-gap warning when relaySecret is active without cloudAccessToken.
    const syncGapReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      env: {
        HANSONHUB_RELAY_URL: "https://relay.hansonhub.dev",
        HANSONHUB_RELAY_NODE_ID: "workstation-01",
        HANSONHUB_RELAY_SECRET: relaySecret,
      },
      fetchImpl: healthyFetch,
      ...fastDoctorStubs,
    });
    const syncGapRelay = syncGapReport.checks.find((c) => c.name === "relay");
    expect(syncGapRelay?.status).toBe("warn");
    expect(syncGapRelay?.details?.syncGap).toBe(true);
    expect(syncGapRelay?.summary).toContain("hansonhub login");

    // Legacy workers.dev URL warns without --fix and auto-migrates config.json with --fix.
    fs.writeFileSync(
      path.join(homeDir, "config.json"),
      JSON.stringify({
        relayUrl: "https://hansonhub-relay.hansoncreation.workers.dev",
        relayNodeId: "workstation-01",
      }),
      "utf8"
    );
    const legacyBefore = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      fix: false,
      env: {
        HANSONHUB_KEYCHAIN_MODE: "file",
        HANSONHUB_RELAY_SECRET: relaySecret,
        HANSONHUB_CLOUD_ACCESS_TOKEN: cloudToken,
      },
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input).includes("workers.dev")) {
          return new Response("Error 1042", { status: 502 });
        }
        return Response.json({ ok: true, service: "hansonhub-relay" });
      }) as unknown as typeof fetch,
      ...fastDoctorStubs,
    });
    const legacyRelayBefore = legacyBefore.checks.find((c) => c.name === "relay");
    expect(legacyRelayBefore?.status).toBe("warn");
    expect(legacyRelayBefore?.details?.legacyRelayUrl).toBe(true);
    expect(legacyRelayBefore?.summary).toContain("hansonhub doctor --fix");

    const legacyAfter = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      fix: true,
      env: {
        HANSONHUB_KEYCHAIN_MODE: "file",
        HANSONHUB_RELAY_SECRET: relaySecret,
        HANSONHUB_CLOUD_ACCESS_TOKEN: cloudToken,
      },
      fetchImpl: healthyFetch,
      ...fastDoctorStubs,
    });
    const legacyRelayAfter = legacyAfter.checks.find((c) => c.name === "relay");
    expect(legacyRelayAfter?.status).toBe("ok");
    expect(legacyRelayAfter?.details?.relayOrigin).toBe("https://relay.hansonhub.dev");
    expect(legacyRelayAfter?.details?.migratedFrom).toBe(
      "https://hansonhub-relay.hansoncreation.workers.dev"
    );
    const persistedConfig = JSON.parse(
      fs.readFileSync(path.join(homeDir, "config.json"), "utf8")
    ) as { relayUrl?: string };
    expect(persistedConfig.relayUrl).toBe("https://relay.hansonhub.dev");

    const invalidReport = await runDoctor({
      homeDir,
      port: freePort,
      userHome: homeDir,
      env: {
        HANSONHUB_RELAY_URL: "http://insecure.example.com",
        HANSONHUB_RELAY_NODE_ID: "workstation-01",
        HANSONHUB_RELAY_SECRET: relaySecret,
      },
      ...fastDoctorStubs,
    });
    const invalidRelay = invalidReport.checks.find((c) => c.name === "relay");
    expect(invalidRelay?.status).toBe("fail");
    expect(invalidRelay?.details?.state).toBe("invalid_config");
    expect(JSON.stringify(invalidReport)).not.toContain(relaySecret);
    expect(formatDoctorHuman(invalidReport)).not.toContain(relaySecret);
  });

  test("cloud_sync check makes zero network calls and rejects invalid or privileged keys without leaks", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    let doctorHits = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        doctorHits += 1;
        return Response.json({ openapi: "3.0.0" });
      },
    });

    try {
      const guestReport = await runDoctor({
        homeDir,
        port: freePort,
        userHome: homeDir,
        env: {},
        ...fastDoctorStubs,
      });
      const guestCheck = guestReport.checks.find((c) => c.name === "cloud_sync");
      expect(guestCheck?.status).toBe("ok");
      expect(guestCheck?.details?.state).toBe("guest_mode");
      expect(guestCheck?.details?.mode).toBe("guest");

      const anonSecret = "sb_publishable_DOCTOR_SECRET_445566";
      const configuredReport = await runDoctor({
        homeDir,
        port: freePort,
        userHome: homeDir,
        env: {
          HANSONHUB_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
          HANSONHUB_SUPABASE_ANON_KEY: anonSecret,
          HANSONHUB_CLOUD_NODE_ID: "node-doctor",
        },
        ...fastDoctorStubs,
      });
      expect(doctorHits).toBe(0);
      const configuredCheck = configuredReport.checks.find((c) => c.name === "cloud_sync");
      expect(configuredCheck?.status).toBe("ok");
      expect(configuredCheck?.details?.state).toBe("configured");
      expect(configuredCheck?.details?.supabaseOrigin).toBe(`http://127.0.0.1:${server.port}`);
      expect(configuredCheck?.details?.anonKeyConfigured).toBe(true);
      expect(JSON.stringify(configuredReport)).not.toContain(anonSecret);
      expect(formatDoctorHuman(configuredReport)).not.toContain(anonSecret);

      const privilegedSecret = "sb_secret_DOCTOR_PRIVILEGED_LEAK_GUARD_999";
      const privilegedReport = await runDoctor({
        homeDir,
        port: freePort,
        userHome: homeDir,
        env: {
          HANSONHUB_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
          HANSONHUB_SUPABASE_ANON_KEY: privilegedSecret,
        },
        ...fastDoctorStubs,
      });
      expect(doctorHits).toBe(0);
      const privilegedCheck = privilegedReport.checks.find((c) => c.name === "cloud_sync");
      expect(privilegedCheck?.status).toBe("fail");
      expect(privilegedCheck?.details?.state).toBe("invalid_config");
      expect(privilegedReport.ok).toBe(false);
      expect(JSON.stringify(privilegedReport)).not.toContain(privilegedSecret);
      expect(formatDoctorHuman(privilegedReport)).not.toContain(privilegedSecret);

      const badSecret = "sb_publishable_BAD_KEY_SECRET_778899";
      const invalidReport = await runDoctor({
        homeDir,
        port: freePort,
        userHome: homeDir,
        env: {
          HANSONHUB_SUPABASE_URL: "http://insecure-remote.example.com",
          HANSONHUB_SUPABASE_ANON_KEY: badSecret,
        },
        ...fastDoctorStubs,
      });
      const invalidCheck = invalidReport.checks.find((c) => c.name === "cloud_sync");
      expect(invalidCheck?.status).toBe("fail");
      expect(invalidCheck?.details?.state).toBe("invalid_config");
      expect(invalidReport.ok).toBe(false);
      expect(JSON.stringify(invalidReport)).not.toContain(badSecret);
      expect(formatDoctorHuman(invalidReport)).not.toContain(badSecret);
    } finally {
      server.stop(true);
    }
  });
});
