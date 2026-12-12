import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { formatHelp, parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import { formatDoctorHuman, runDoctor } from "../../../src/cli/doctor";
import { HansonError } from "../../../src/contracts/schemas";

const tempDirs: string[] = [];
const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-cloud-cli-test-"));
  tempDirs.push(dir);
  return dir;
}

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

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("hansonhub cloud CLI and doctor cloud_sync integration", () => {
  test("parses hansonhub cloud status flags and documents cloud status in help", () => {
    expect(parseCliArgs(["cloud", "status"])).toEqual({
      command: "cloud",
      subcommand: "status",
      json: false,
      check: false,
    });
    expect(parseCliArgs(["cloud", "status", "--json", "--check"])).toEqual({
      command: "cloud",
      subcommand: "status",
      json: true,
      check: true,
    });
    expect(parseCliArgs(["cloud", "--help"])).toEqual({ command: "help" });
    expect(formatHelp()).toContain("hansonhub cloud status");

    for (const invalid of [
      ["cloud", "unknown"],
      ["cloud", "status", "extra"],
      ["cloud", "status", "--bad-flag"],
    ]) {
      let caught: unknown = null;
      try {
        parseCliArgs(invalid);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
    }
  });

  test("enforces zero-network boundaries for Guest Mode (--check) and non-check Connected Mode, and reports probe exit codes", async () => {
    const homeDir = createTempHome();

    let serverHits = 0;
    let respondHealthy = true;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        serverHits += 1;
        if (new URL(request.url).pathname === "/auth/v1/health") {
          if (respondHealthy) {
            return Response.json({ name: "GoTrue", version: "v2.199.0" });
          }
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    activeServers.push(server);

    // 1. Guest Mode even with --check must make zero outbound requests and exit 0.
    const guestLines: string[] = [];
    const guestExit = await runCliCommand(parseCliArgs(["cloud", "status", "--json", "--check"]), {
      homeDir,
      env: {},
      stdout: (line) => guestLines.push(line),
    });
    expect(guestExit).toBe(0);
    expect(serverHits).toBe(0);
    const guestPayload = JSON.parse(guestLines.join("\n")) as {
      mode: string;
      configured: boolean;
      anonKeyConfigured: boolean;
      reachable: boolean | null;
    };
    expect(guestPayload.mode).toBe("guest");
    expect(guestPayload.configured).toBe(false);
    expect(guestPayload.anonKeyConfigured).toBe(false);
    expect(guestPayload.reachable).toBeNull();

    const anonKeySentinel = "sb_publishable_CLI_SECRET_SENTINEL_112233";
    const connectedEnv: NodeJS.ProcessEnv = {
      HANSONHUB_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
      HANSONHUB_SUPABASE_ANON_KEY: anonKeySentinel,
      HANSONHUB_CLOUD_NODE_ID: "node-cli-test",
    };

    // 2. Connected Mode WITHOUT --check must make zero outbound requests and report reachable: null.
    const noCheckLines: string[] = [];
    const noCheckExit = await runCliCommand(parseCliArgs(["cloud", "status", "--json"]), {
      homeDir,
      env: connectedEnv,
      stdout: (line) => noCheckLines.push(line),
    });
    expect(noCheckExit).toBe(0);
    expect(serverHits).toBe(0);
    const noCheckPayload = JSON.parse(noCheckLines.join("\n")) as {
      mode: string;
      reachable: boolean | null;
    };
    expect(noCheckPayload.mode).toBe("connected");
    expect(noCheckPayload.reachable).toBeNull();

    // 3. Connected Mode WITH --check probes endpoint once, exits 0, and never leaks anon key.
    const connectedLines: string[] = [];
    const connectedExit = await runCliCommand(
      parseCliArgs(["cloud", "status", "--json", "--check"]),
      {
        homeDir,
        env: connectedEnv,
        stdout: (line) => connectedLines.push(line),
      }
    );

    expect(connectedExit).toBe(0);
    expect(serverHits).toBe(1);
    const connectedRaw = connectedLines.join("\n");
    expect(connectedRaw).not.toContain(anonKeySentinel);

    const connectedPayload = JSON.parse(connectedRaw) as {
      mode: string;
      supabaseOrigin: string;
      anonKeyConfigured: boolean;
      reachable: boolean;
      nodeId: string;
    };
    expect(connectedPayload.mode).toBe("connected");
    expect(connectedPayload.supabaseOrigin).toBe(`http://127.0.0.1:${server.port}`);
    expect(connectedPayload.anonKeyConfigured).toBe(true);
    expect(connectedPayload.reachable).toBe(true);
    expect(connectedPayload.nodeId).toBe("node-cli-test");

    // 4. Failed connected probe must exit 1 with reachable: false and zero key leakage.
    respondHealthy = false;
    const failedLines: string[] = [];
    const failedExit = await runCliCommand(
      parseCliArgs(["cloud", "status", "--json", "--check"]),
      {
        homeDir,
        env: connectedEnv,
        stdout: (line) => failedLines.push(line),
      }
    );

    expect(failedExit).toBe(1);
    expect(serverHits).toBe(2);
    const failedRaw = failedLines.join("\n");
    expect(failedRaw).not.toContain(anonKeySentinel);
    const failedPayload = JSON.parse(failedRaw) as {
      reachable: boolean;
      lastError: string | null;
    };
    expect(failedPayload.reachable).toBe(false);
    expect(failedPayload.lastError).toContain("HTTP 503");
  });

  test("doctor cloud_sync check makes zero network calls and rejects invalid or privileged keys without leaks", async () => {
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
    activeServers.push(server);

    // 1. Guest mode default
    const guestReport = await runDoctor({ homeDir, port: freePort, env: {} });
    const guestCheck = guestReport.checks.find((c) => c.name === "cloud_sync");
    expect(guestCheck?.status).toBe("ok");
    expect(guestCheck?.details?.state).toBe("guest_mode");
    expect(guestCheck?.details?.mode).toBe("guest");

    // 2. Valid configured cloud env pointing at local mock (strictly zero network calls, zero key leakage)
    const anonSecret = "sb_publishable_DOCTOR_SECRET_445566";
    const configuredReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSONHUB_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
        HANSONHUB_SUPABASE_ANON_KEY: anonSecret,
        HANSONHUB_CLOUD_NODE_ID: "node-doctor",
      },
    });
    expect(doctorHits).toBe(0);
    const configuredCheck = configuredReport.checks.find((c) => c.name === "cloud_sync");
    expect(configuredCheck?.status).toBe("ok");
    expect(configuredCheck?.details?.state).toBe("configured");
    expect(configuredCheck?.details?.supabaseOrigin).toBe(`http://127.0.0.1:${server.port}`);
    expect(configuredCheck?.details?.anonKeyConfigured).toBe(true);
    expect(JSON.stringify(configuredReport)).not.toContain(anonSecret);
    expect(formatDoctorHuman(configuredReport)).not.toContain(anonSecret);

    // 3. Privileged secret key fails doctor without leaking key or hitting network
    const privilegedSecret = "sb_secret_DOCTOR_PRIVILEGED_LEAK_GUARD_999";
    const privilegedReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSONHUB_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
        HANSONHUB_SUPABASE_ANON_KEY: privilegedSecret,
      },
    });
    expect(doctorHits).toBe(0);
    const privilegedCheck = privilegedReport.checks.find((c) => c.name === "cloud_sync");
    expect(privilegedCheck?.status).toBe("fail");
    expect(privilegedCheck?.details?.state).toBe("invalid_config");
    expect(privilegedReport.ok).toBe(false);
    expect(JSON.stringify(privilegedReport)).not.toContain(privilegedSecret);
    expect(formatDoctorHuman(privilegedReport)).not.toContain(privilegedSecret);

    // 4. Invalid cloud URL fails check without leaking key
    const badSecret = "sb_publishable_BAD_KEY_SECRET_778899";
    const invalidReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSONHUB_SUPABASE_URL: "http://insecure-remote.example.com",
        HANSONHUB_SUPABASE_ANON_KEY: badSecret,
      },
    });
    const invalidCheck = invalidReport.checks.find((c) => c.name === "cloud_sync");
    expect(invalidCheck?.status).toBe("fail");
    expect(invalidCheck?.details?.state).toBe("invalid_config");
    expect(invalidReport.ok).toBe(false);
    expect(JSON.stringify(invalidReport)).not.toContain(badSecret);
    expect(formatDoctorHuman(invalidReport)).not.toContain(badSecret);
  });
});
