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

describe("hanson cloud CLI and doctor cloud_sync integration", () => {
  test("parses hanson cloud status flags and documents cloud status in help", () => {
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
    expect(formatHelp()).toContain("hanson cloud status");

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

  test("executes hanson cloud status in Guest Mode and Connected Mode without leaking keys", async () => {
    const homeDir = createTempHome();
    const guestLines: string[] = [];

    const guestExit = await runCliCommand(parseCliArgs(["cloud", "status", "--json"]), {
      homeDir,
      env: {},
      stdout: (line) => guestLines.push(line),
    });
    expect(guestExit).toBe(0);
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

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/rest/v1/") {
          return Response.json({ openapi: "3.0.0" });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    activeServers.push(server);

    const anonKeySentinel = "sb_publishable_CLI_SECRET_SENTINEL_112233";
    const connectedLines: string[] = [];
    const connectedExit = await runCliCommand(
      parseCliArgs(["cloud", "status", "--json", "--check"]),
      {
        homeDir,
        env: {
          HANSON_SUPABASE_URL: `http://127.0.0.1:${server.port}`,
          HANSON_SUPABASE_ANON_KEY: anonKeySentinel,
          HANSON_CLOUD_NODE_ID: "node-cli-test",
        },
        stdout: (line) => connectedLines.push(line),
      }
    );

    expect(connectedExit).toBe(0);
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
  });

  test("doctor cloud_sync check reports guest_mode, configured, and invalid_config without leaking keys", async () => {
    const homeDir = createTempHome();
    const freePort = await getFreeLoopbackPort();

    // 1. Guest mode default
    const guestReport = await runDoctor({ homeDir, port: freePort, env: {} });
    const guestCheck = guestReport.checks.find((c) => c.name === "cloud_sync");
    expect(guestCheck?.status).toBe("ok");
    expect(guestCheck?.details?.state).toBe("guest_mode");
    expect(guestCheck?.details?.mode).toBe("guest");

    // 2. Valid configured cloud env (no network calls, zero key leakage)
    const anonSecret = "sb_publishable_DOCTOR_SECRET_445566";
    const configuredReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSON_SUPABASE_URL: "https://hansonhub.supabase.co",
        HANSON_SUPABASE_ANON_KEY: anonSecret,
        HANSON_CLOUD_NODE_ID: "node-doctor",
      },
    });
    const configuredCheck = configuredReport.checks.find((c) => c.name === "cloud_sync");
    expect(configuredCheck?.status).toBe("ok");
    expect(configuredCheck?.details?.state).toBe("configured");
    expect(configuredCheck?.details?.supabaseOrigin).toBe("https://hansonhub.supabase.co");
    expect(configuredCheck?.details?.anonKeyConfigured).toBe(true);
    expect(JSON.stringify(configuredReport)).not.toContain(anonSecret);
    expect(formatDoctorHuman(configuredReport)).not.toContain(anonSecret);

    // 3. Invalid cloud env (fails check without leaking key)
    const badSecret = "sb_publishable_BAD_KEY_SECRET_778899";
    const invalidReport = await runDoctor({
      homeDir,
      port: freePort,
      env: {
        HANSON_SUPABASE_URL: "http://insecure-remote.example.com",
        HANSON_SUPABASE_ANON_KEY: badSecret,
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
