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

    const report = await runDoctor({ homeDir, port: freePort });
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
      const healthyReport = await runDoctor({ homeDir, port: healthyServer.port });
      const healthyPortCheck = healthyReport.checks.find((c) => c.name === "port");
      expect(healthyPortCheck?.status).toBe("ok");
      expect(healthyPortCheck?.details?.state).toBe("hanson_running");

      const conflictHttpReport = await runDoctor({ homeDir, port: foreignHttpServer.port });
      const conflictHttpCheck = conflictHttpReport.checks.find((c) => c.name === "port");
      expect(conflictHttpReport.ok).toBe(false);
      expect(conflictHttpCheck?.status).toBe("fail");
      expect(conflictHttpCheck?.details?.state).toBe("port_conflict");

      const conflictTcpReport = await runDoctor({ homeDir, port: rawTcpPort });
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

  test("detects stale daemon.json and browser profile locks and repairs them with fixStale", async () => {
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

    const beforeFix = await runDoctor({ homeDir, port: freePort, fixStale: false });
    const daemonBefore = beforeFix.checks.find((c) => c.name === "daemon_state");
    const profilesBefore = beforeFix.checks.find((c) => c.name === "browser_profiles");
    expect(daemonBefore?.status).toBe("warn");
    expect(daemonBefore?.details?.state).toBe("stale");
    expect(profilesBefore?.status).toBe("warn");
    expect(profilesBefore?.details?.staleRuntimeFiles).toBe(1);
    expect(profilesBefore?.details?.staleLockFiles).toBe(1);

    const afterFix = await runDoctor({ homeDir, port: freePort, fixStale: true });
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

    const report = await runDoctor({ homeDir, port: freePort });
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

  test("validates optional relay configuration in doctor without leaking HANSONHUB_RELAY_SECRET", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    const localReport = await runDoctor({ homeDir, port: freePort, env: {} });
    const localRelay = localReport.checks.find((c) => c.name === "relay");
    expect(localRelay?.status).toBe("ok");
    expect(localRelay?.details?.state).toBe("local_only");

    const relaySecret = "relay_SUPER_SECRET_SENTINEL_1234567890";
    const configuredReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSONHUB_RELAY_URL: "https://hansonhub-relay.example.workers.dev",
        HANSONHUB_RELAY_NODE_ID: "workstation-01",
        HANSONHUB_RELAY_SECRET: relaySecret,
      },
    });
    const configuredRelay = configuredReport.checks.find((c) => c.name === "relay");
    expect(configuredRelay?.status).toBe("ok");
    expect(configuredRelay?.details?.state).toBe("configured");
    expect(configuredRelay?.details?.remoteMcpUrl).toBe(
      "https://hansonhub-relay.example.workers.dev/nodes/workstation-01/mcp"
    );
    expect(JSON.stringify(configuredReport)).not.toContain(relaySecret);
    expect(formatDoctorHuman(configuredReport)).not.toContain(relaySecret);

    const invalidReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSONHUB_RELAY_URL: "http://insecure.example.com",
        HANSONHUB_RELAY_NODE_ID: "workstation-01",
        HANSONHUB_RELAY_SECRET: relaySecret,
      },
    });
    const invalidRelay = invalidReport.checks.find((c) => c.name === "relay");
    expect(invalidRelay?.status).toBe("fail");
    expect(invalidRelay?.details?.state).toBe("invalid_config");
    expect(JSON.stringify(invalidReport)).not.toContain(relaySecret);
    expect(formatDoctorHuman(invalidReport)).not.toContain(relaySecret);
  });
});
