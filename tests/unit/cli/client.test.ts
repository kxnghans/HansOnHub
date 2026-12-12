import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HansonAdminClient, assertLoopbackBaseUrl } from "../../../src/cli/client";
import { getAdminTokenPath } from "../../../src/contracts/paths";
import { HansonError } from "../../../src/contracts/schemas";

const MOCK_ADMIN_TOKEN = "adm_mock_token_for_unit_tests";

interface RecordedRequest {
  method: string;
  path: string;
  query: string;
  adminToken: string | null;
  body: unknown;
}

describe("HansonAdminClient", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;
  let tempHome: string;
  const recorded: RecordedRequest[] = [];

  beforeAll(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-client-test-"));
    fs.writeFileSync(getAdminTokenPath(tempHome), `${MOCK_ADMIN_TOKEN}\n`, "utf8");

    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const token = request.headers.get("x-hansonhub-admin-token");
        let parsedBody: unknown = null;
        if (request.method !== "GET") {
          const text = await request.text();
          parsedBody = text ? (JSON.parse(text) as unknown) : null;
        }

        recorded.push({
          method: request.method,
          path: url.pathname,
          query: url.search,
          adminToken: token,
          body: parsedBody,
        });

        if (url.pathname === "/api/health") {
          return Response.json({ ok: true, service: "hansonhub", version: "0.1.0" });
        }

        if (token !== MOCK_ADMIN_TOKEN) {
          return Response.json(
            { error: { code: "UNAUTHORIZED", message: "Invalid admin token" } },
            { status: 401 }
          );
        }

        if (request.method === "GET" && url.pathname === "/api/status") {
          return Response.json({
            ok: true,
            version: "0.1.0",
            pid: 1234,
            host: "127.0.0.1",
            port: server.port,
            startedAt: "2026-01-01T00:00:00.000Z",
            uptimeSeconds: 42,
            browserDiscovery: null,
            profilesCount: 1,
            activeBrowsersCount: 0,
            clientsCount: 1,
            activePoliciesCount: 1,
            pendingApprovalsCount: 0,
          });
        }

        if (request.method === "POST" && url.pathname === "/api/daemon/stop") {
          return Response.json({ ok: true, stopped: true });
        }

        if (request.method === "GET" && url.pathname === "/api/profiles") {
          return Response.json({
            profiles: [
              {
                id: "default",
                name: "Default",
                userDataDir: "/tmp/default",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            ],
          });
        }

        if (request.method === "POST" && url.pathname === "/api/profiles") {
          const body = parsedBody as { id?: string; name: string };
          return Response.json({
            profile: {
              id: body.id ?? "work",
              name: body.name,
              userDataDir: "/tmp/work",
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          });
        }

        if (request.method === "POST" && url.pathname === "/api/profiles/work/launch") {
          return Response.json({
            runtime: {
              profileId: "work",
              pid: 5678,
              cdpPort: 9222,
              wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/abc",
              executablePath: "/usr/bin/chromium",
              headless: true,
              startedAt: "2026-01-01T00:00:00.000Z",
            },
          });
        }

        if (request.method === "POST" && url.pathname === "/api/profiles/work/stop") {
          return Response.json({ stopped: true });
        }

        if (request.method === "GET" && url.pathname === "/api/profiles/work/status") {
          return Response.json({ running: false, attached: false, runtime: null });
        }

        if (request.method === "GET" && url.pathname === "/api/clients") {
          return Response.json({
            clients: [
              {
                id: "cli_1",
                name: "Guest",
                tokenPrefix: "hsn_abcd",
                createdAt: "2026-01-01T00:00:00.000Z",
                revokedAt: null,
              },
            ],
          });
        }

        if (request.method === "POST" && url.pathname === "/api/clients") {
          return Response.json({
            client: {
              id: "cli_2",
              name: "Codex",
              tokenPrefix: "hsn_efgh",
              createdAt: "2026-01-01T00:00:00.000Z",
              revokedAt: null,
            },
            token: "hsn_efgh_one_time_secret",
          });
        }

        if (request.method === "DELETE" && url.pathname === "/api/clients/cli_2") {
          return Response.json({ revoked: true });
        }

        if (request.method === "GET" && url.pathname === "/api/policies") {
          return Response.json({
            policies: [
              {
                id: "pol_1",
                clientId: "cli_1",
                profileId: "default",
                origin: "https://portal.example.com",
                readAllowed: true,
                interactMode: "approve",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
                expiresAt: null,
                revokedAt: null,
              },
            ],
          });
        }

        if (request.method === "POST" && url.pathname === "/api/policies") {
          return Response.json({
            policy: {
              id: "pol_2",
              clientId: "cli_1",
              profileId: "default",
              origin: "https://portal.example.com",
              readAllowed: true,
              interactMode: "approve",
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              expiresAt: null,
              revokedAt: null,
            },
          });
        }

        if (request.method === "DELETE" && url.pathname === "/api/policies") {
          return Response.json({ revoked: true });
        }

        if (request.method === "GET" && url.pathname === "/api/approvals") {
          return Response.json({
            approvals: [
              {
                id: "apr_1",
                clientId: "cli_1",
                profileId: "default",
                origin: "https://portal.example.com",
                actionType: "click",
                targetSummary: "#approve-export-btn",
                targetHash: "hash_1",
                status: "pending",
                createdAt: "2026-01-01T00:00:00.000Z",
                expiresAt: "2026-01-01T00:05:00.000Z",
                decidedAt: null,
                consumedAt: null,
              },
            ],
          });
        }

        if (request.method === "POST" && url.pathname === "/api/approvals/apr_1/approve") {
          return Response.json({
            approval: {
              id: "apr_1",
              clientId: "cli_1",
              profileId: "default",
              origin: "https://portal.example.com",
              actionType: "click",
              targetSummary: "#approve-export-btn",
              targetHash: "hash_1",
              status: "approved",
              createdAt: "2026-01-01T00:00:00.000Z",
              expiresAt: "2026-01-01T00:05:00.000Z",
              decidedAt: "2026-01-01T00:01:00.000Z",
              consumedAt: null,
            },
          });
        }

        if (request.method === "POST" && url.pathname === "/api/approvals/apr_1/deny") {
          return Response.json({
            approval: {
              id: "apr_1",
              clientId: "cli_1",
              profileId: "default",
              origin: "https://portal.example.com",
              actionType: "click",
              targetSummary: "#approve-export-btn",
              targetHash: "hash_1",
              status: "denied",
              createdAt: "2026-01-01T00:00:00.000Z",
              expiresAt: "2026-01-01T00:05:00.000Z",
              decidedAt: "2026-01-01T00:01:00.000Z",
              consumedAt: null,
            },
          });
        }

        if (request.method === "GET" && url.pathname === "/api/privacy/export") {
          return Response.json({
            exportedAt: "2026-01-01T00:00:00.000Z",
            homeDir: tempHome,
            settings: { telemetryEnabled: false, updatedAt: "2026-01-01T00:00:00.000Z" },
            profiles: [],
            clients: [],
            policies: [],
            approvals: [],
            auditLogs: [],
            dataBoundaryNote: "No cookies or page payloads stored.",
          });
        }

        if (request.method === "PATCH" && url.pathname === "/api/privacy/settings") {
          const body = parsedBody as { telemetryEnabled: boolean };
          return Response.json({
            settings: {
              telemetryEnabled: body.telemetryEnabled,
              updatedAt: "2026-01-01T00:02:00.000Z",
            },
          });
        }

        if (url.pathname === "/api/profiles/missing/status") {
          return Response.json(
            { error: { code: "PROFILE_NOT_FOUND", message: "Profile does not exist" } },
            { status: 404 }
          );
        }

        return Response.json({ error: { code: "INTERNAL_ERROR", message: "Unhandled route" } }, { status: 404 });
      },
    });

    baseUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server.stop(true);
    fs.rmSync(tempHome, { recursive: true, force: true });
  });

  test("enforces loopback-only base URLs", () => {
    expect(assertLoopbackBaseUrl("http://127.0.0.1:4321").origin).toBe("http://127.0.0.1:4321");
    expect(assertLoopbackBaseUrl("http://localhost:4321").origin).toBe("http://localhost:4321");
    expect(assertLoopbackBaseUrl("http://[::1]:4321").origin).toBe("http://[::1]:4321");

    const rejected = [
      "http://example.com:4321",
      "http://0.0.0.0:4321",
      "http://192.168.1.50:4321",
      "https://127.0.0.1:4321",
      "http://user:pass@127.0.0.1:4321",
      "not-a-url",
    ];
    for (const candidate of rejected) {
      expect(() => new HansonAdminClient({ baseUrl: candidate })).toThrow(HansonError);
    }
  });

  test("executes all daemon admin endpoints using admin token from homeDir", async () => {
    const client = new HansonAdminClient({ baseUrl, homeDir: tempHome });

    const health = await client.health();
    expect(health.ok).toBe(true);
    expect(health.service).toBe("hansonhub");

    const status = await client.status();
    expect(status.ok).toBe(true);
    expect(status.profilesCount).toBe(1);

    const profiles = await client.listProfiles();
    expect(profiles).toHaveLength(1);

    const createdProfile = await client.createProfile({ id: "work", name: "Work" });
    expect(createdProfile.id).toBe("work");

    const launched = await client.launchProfile("work", { headless: true });
    expect(launched.cdpPort).toBe(9222);

    const stopped = await client.stopProfile("work");
    expect(stopped.stopped).toBe(true);

    const profileStatus = await client.profileStatus("work");
    expect(profileStatus.running).toBe(false);

    const clients = await client.listClients();
    expect(clients).toHaveLength(1);

    const createdClient = await client.createClient("Codex");
    expect(createdClient.token).toBe("hsn_efgh_one_time_secret");

    const deletedClient = await client.deleteClient("cli_2");
    expect(deletedClient.revoked).toBe(true);

    const policies = await client.listPolicies({ clientId: "cli_1", profileId: "default" });
    expect(policies).toHaveLength(1);

    const granted = await client.grantPolicy({
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com",
      readAllowed: true,
      interactMode: "approve",
    });
    expect(granted.id).toBe("pol_2");

    const revokedPolicy = await client.revokePolicy({
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com",
    });
    expect(revokedPolicy.revoked).toBe(true);

    const approvals = await client.listApprovals({ status: "pending" });
    expect(approvals).toHaveLength(1);

    const approved = await client.approveAction("apr_1");
    expect(approved.status).toBe("approved");

    const denied = await client.denyAction("apr_1");
    expect(denied.status).toBe("denied");

    const privacy = await client.privacyExport();
    expect(privacy.settings.telemetryEnabled).toBe(false);

    const updatedSettings = await client.setTelemetry(true);
    expect(updatedSettings.telemetryEnabled).toBe(true);

    const stopResult = await client.stopDaemon();
    expect(stopResult.ok).toBe(true);

    const policyGet = recorded.find(
      (entry) => entry.method === "GET" && entry.path === "/api/policies"
    );
    expect(policyGet?.query).toBe("?clientId=cli_1&profileId=default");
    expect(policyGet?.adminToken).toBe(MOCK_ADMIN_TOKEN);
  });

  test("maps API error envelopes and auth failures to HansonError", async () => {
    const badTokenClient = new HansonAdminClient({
      baseUrl,
      adminToken: "wrong-token",
    });

    await expect(badTokenClient.status()).rejects.toMatchObject({
      name: "HansonError",
      code: "UNAUTHORIZED",
    });

    const validClient = new HansonAdminClient({ baseUrl, homeDir: tempHome });
    await expect(validClient.profileStatus("missing")).rejects.toMatchObject({
      name: "HansonError",
      code: "PROFILE_NOT_FOUND",
    });

    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-no-token-"));
    try {
      const noTokenClient = new HansonAdminClient({ baseUrl, homeDir: emptyHome });
      await expect(noTokenClient.status()).rejects.toMatchObject({
        name: "HansonError",
        code: "UNAUTHORIZED",
      });
    } finally {
      fs.rmSync(emptyHome, { recursive: true, force: true });
    }
  });
});

describe("HansonAdminClient redirect handling", () => {
  test("refuses to follow redirects so the admin header never reaches another host", async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-client-redirect-"));
    fs.writeFileSync(getAdminTokenPath(tempHome), `${MOCK_ADMIN_TOKEN}\n`, "utf8");
    const leakedTokens: Array<string | null> = [];
    const sink = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        leakedTokens.push(request.headers.get("x-hansonhub-admin-token"));
        return Response.json({ ok: true });
      },
    });
    const squatter = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response(null, {
          status: 307,
          headers: { Location: `http://127.0.0.1:${sink.port}/api/status` },
        });
      },
    });

    try {
      const client = new HansonAdminClient({
        baseUrl: `http://127.0.0.1:${squatter.port}`,
        homeDir: tempHome,
      });
      await expect(client.status()).rejects.toThrow();
      expect(leakedTokens).toHaveLength(0);
    } finally {
      squatter.stop(true);
      sink.stop(true);
      fs.rmSync(tempHome, { recursive: true, force: true });
    }
  });
});
