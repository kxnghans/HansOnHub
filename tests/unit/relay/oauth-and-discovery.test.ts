import { describe, expect, test } from "bun:test";
import { createRelayWorker } from "../../../relay/src/index";
import { handleOAuthTokenExchange } from "../../../relay/src/oauth";
import {
  NodeRelayDO,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayWebSocketPair,
  type RelayWorkerEnv,
} from "../../../relay/src/node-relay-do";
import {
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_CATALOG_NOTIFY_SSE,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  RELAY_SECRET_HEADER,
  sha256Base64Url,
  sha256Hex,
} from "../../../relay/src/protocol";

class FakeDurableSocket implements RelayDurableSocket {
  public readyState = 1;
  public readonly sent: string[] = [];
  private attachment: unknown = null;

  public send(message: string | ArrayBuffer): void {
    if (this.readyState !== 1) {
      throw new Error("Socket is closed");
    }
    const text =
      typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    this.sent.push(text);
  }

  public close(): void {
    this.readyState = 3;
  }

  public serializeAttachment(value: unknown): void {
    this.attachment = value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);
  }

  public deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class FakeDurableObjectState implements RelayDurableObjectState {
  public readonly sockets: FakeDurableSocket[] = [];

  public acceptWebSocket(ws: RelayDurableSocket): void {
    this.sockets.push(ws as FakeDurableSocket);
  }

  public getWebSockets(): RelayDurableSocket[] {
    return this.sockets.filter((ws) => ws.readyState === 1);
  }
}

interface NodeHarnessEntry {
  readonly doInstance: NodeRelayDO;
  readonly serverSockets: FakeDurableSocket[];
  readonly observedMcpHeaders: Headers[];
}

/** Build an in-memory Cloudflare Worker + Durable Object harness for OAuth relay tests. */
function createOAuthHarness(options?: {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  relayAuthSecret?: string;
  now?: () => number;
}): {
  env: RelayWorkerEnv;
  getDO: (nodeId: string) => NodeHarnessEntry;
} {
  const nodes = new Map<string, NodeHarnessEntry>();

  const env: RelayWorkerEnv = {
    SUPABASE_URL: options?.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: options?.serviceRoleKey,
    RELAY_AUTH_SECRET: options?.relayAuthSecret,
    NODE_RELAY: {
      idFromName(name: string) {
        return name;
      },
      get(id: unknown) {
        const key = String(id);
        let entry = nodes.get(key);
        if (!entry) {
          const state = new FakeDurableObjectState();
          const serverSockets: FakeDurableSocket[] = [];
          const observedMcpHeaders: Headers[] = [];
          const doInstance = new NodeRelayDO(state, env, {
            requestTimeoutMs: 500,
            now: options?.now,
            createWebSocketPair(): RelayWebSocketPair {
              const client = new FakeDurableSocket();
              const server = new FakeDurableSocket();
              serverSockets.push(server);
              return { 0: client, 1: server };
            },
            createUpgradeResponse(): Response {
              return new Response(null, { status: 200, headers: { "x-test-upgraded": "true" } });
            },
          });
          entry = { doInstance, serverSockets, observedMcpHeaders };
          nodes.set(key, entry);
        }
        return {
          fetch(input: Request | string, init?: RequestInit): Promise<Response> {
            const req = typeof input === "string" ? new Request(input, init) : input;
            if (new URL(req.url).pathname === "/mcp") {
              entry!.observedMcpHeaders.push(new Headers(req.headers));
            }
            return entry!.doInstance.fetch(req);
          },
        };
      },
    } satisfies RelayDurableObjectNamespace,
  };

  return {
    env,
    getDO(nodeId: string) {
      const entry = nodes.get(nodeId);
      if (!entry) {
        throw new Error(`No DO created for ${nodeId}`);
      }
      return entry;
    },
  };
}

/** Auto-resolve the latest forwarded MCP request frame on a fake daemon socket. */
function respondToLatestFrame(
  doInstance: NodeRelayDO,
  socket: FakeDurableSocket,
  result: Record<string, unknown> = { ok: true }
): { id: string; method: string; headers: Record<string, string>; bodyBase64: string | null } {
  const raw = socket.sent[socket.sent.length - 1];
  if (!raw) {
    throw new Error("Expected an outbound MCP request frame");
  }
  const frame = JSON.parse(raw) as {
    id: string;
    method: string;
    headers: Record<string, string>;
    bodyBase64: string | null;
  };
  doInstance.webSocketMessage(
    socket,
    JSON.stringify({
      type: "mcp_response",
      id: frame.id,
      status: 200,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result })).toString("base64"),
    })
  );
  return frame;
}

describe("OAuth 2.1 RFC 9728 / RFC 8414 discovery & CORS preflight", () => {
  test("serves protected resource metadata, authorization server metadata, and OPTIONS preflight", async () => {
    const worker = createRelayWorker();
    const { env } = createOAuthHarness();

    // RFC 9728 protected resource metadata (root and `/mcp` suffix).
    for (const pathname of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const res = await worker.fetch(new Request(`https://relay.hansonhub.dev${pathname}`), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await res.json()).toEqual({
        resource: "https://relay.hansonhub.dev/mcp",
        authorization_servers: ["https://relay.hansonhub.dev"],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }

    // RFC 8414 authorization server metadata.
    const authServerRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/.well-known/oauth-authorization-server"),
      env
    );
    expect(authServerRes.status).toBe(200);
    expect(authServerRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(authServerRes.headers.get("cache-control")).toBe("no-store");
    expect(await authServerRes.json()).toEqual({
      issuer: "https://relay.hansonhub.dev",
      authorization_endpoint: "https://hansonhub.dev/oauth",
      token_endpoint: "https://relay.hansonhub.dev/oauth/token",
      registration_endpoint: "https://relay.hansonhub.dev/oauth/register",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });

    // CORS preflight OPTIONS across discovery and OAuth endpoints.
    for (const pathname of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-authorization-server",
      "/oauth/register",
      "/oauth/token",
    ]) {
      const preflight = await worker.fetch(
        new Request(`https://relay.hansonhub.dev${pathname}`, { method: "OPTIONS" }),
        env
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(preflight.headers.get("cache-control")).toBe("no-store");
    }

    // Unsupported HTTP methods on discovery endpoints return 405.
    const badMethod = await worker.fetch(
      new Request("https://relay.hansonhub.dev/.well-known/oauth-authorization-server", {
        method: "POST",
      }),
      env
    );
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get("allow")).toBe("GET, OPTIONS");
  });
});

describe("OAuth 2.1 dynamic client registration and PKCE token exchange", () => {
  test("validates and registers public PKCE clients via Supabase RPC", async () => {
    const rpcCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const worker = createRelayWorker({
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        rpcCalls.push({ url: String(input), body });
        return new Response(
          JSON.stringify({
            client_id: "hsn_oauth_cli_0123456789abcdef0123456789abcdef",
            client_name: body.p_client_name,
            redirect_uris: body.p_redirect_uris,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    const { env } = createOAuthHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });

    // Valid registration with HTTPS and loopback redirect URIs returns 201 RFC 7591 JSON.
    const registerRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Desktop",
          redirect_uris: ["http://127.0.0.1:43210/callback", "https://claude.ai/api/mcp/callback"],
        }),
      }),
      env
    );
    expect(registerRes.status).toBe(201);
    expect(registerRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(registerRes.headers.get("cache-control")).toBe("no-store");
    expect(await registerRes.json()).toEqual({
      client_id: "hsn_oauth_cli_0123456789abcdef0123456789abcdef",
      client_name: "Claude Desktop",
      redirect_uris: ["http://127.0.0.1:43210/callback", "https://claude.ai/api/mcp/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      url: "https://control.hansonhub.supabase.co/rest/v1/rpc/register_oauth_client",
      body: {
        p_client_name: "Claude Desktop",
        p_redirect_uris: ["http://127.0.0.1:43210/callback", "https://claude.ai/api/mcp/callback"],
      },
    });

    // Reject invalid redirect URIs (remote HTTP, javascript:, fragments, empty name) with 400.
    const invalidPayloads = [
      { client_name: "", redirect_uris: ["https://claude.ai/cb"] },
      { client_name: "x".repeat(81), redirect_uris: ["https://claude.ai/cb"] },
      { client_name: "Bad", redirect_uris: [] },
      { client_name: "Bad", redirect_uris: ["http://evil.example.com/cb"] },
      { client_name: "Bad", redirect_uris: ["https://claude.ai/cb#frag"] },
      { client_name: "Bad", redirect_uris: ["javascript:alert(1)"] },
    ];
    for (const payload of invalidPayloads) {
      const badRes = await worker.fetch(
        new Request("https://relay.hansonhub.dev/oauth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        env
      );
      expect(badRes.status).toBe(400);
      expect((await badRes.json()).error).toBe("invalid_client_metadata");
    }
    expect(rpcCalls).toHaveLength(1);
  });

  test("exchanges authorization code with PKCE S256 verification and rejects replay or verifier mismatch", async () => {
    const authCode = "hsn_code_abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
    const codeVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk12345";
    const expectedCodeHash = await sha256Hex(authCode);
    const expectedChallenge = await sha256Base64Url(codeVerifier);
    const expectedClientId = "hsn_oauth_cli_0123456789abcdef0123456789abcdef";
    const expectedRedirectUri = "http://localhost:5173/callback";
    let consumed = false;

    const worker = createRelayWorker({
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        expect(String(input)).toBe(
          "https://control.hansonhub.supabase.co/rest/v1/rpc/exchange_oauth_code"
        );
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          p_code_hash: string;
          p_oauth_client_id: string;
          p_redirect_uri: string;
          p_code_challenge: string;
        };

        const matches =
          !consumed &&
          body.p_code_hash === expectedCodeHash &&
          body.p_oauth_client_id === expectedClientId &&
          body.p_redirect_uri === expectedRedirectUri &&
          body.p_code_challenge === expectedChallenge;

        if (!matches) {
          return new Response(JSON.stringify({ authorized: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        consumed = true;
        return new Response(
          JSON.stringify({
            authorized: true,
            access_token: "hsn_oauth_minted_token_0123456789abcdef",
            token_type: "Bearer",
            expires_in: 2_592_000,
            scope: "mcp",
            node_id: "kobby-pc",
            mcp_client_id: "oauth_0123456789abcdef",
            client_name: "Claude Desktop",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    const { env } = createOAuthHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });

    // Wrong PKCE verifier fails with 400 invalid_grant without consuming the code.
    const wrongVerifierRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: authCode,
          client_id: expectedClientId,
          redirect_uri: expectedRedirectUri,
          code_verifier: "wrong_verifier_value_that_is_at_least_43_chars_long",
        }),
      }),
      env
    );
    expect(wrongVerifierRes.status).toBe(400);
    expect(wrongVerifierRes.headers.get("cache-control")).toBe("no-store");
    expect((await wrongVerifierRes.json()).error).toBe("invalid_grant");

    // Valid PKCE verifier succeeds via form-urlencoded and returns 200 Bearer token.
    const successRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: authCode,
          client_id: expectedClientId,
          redirect_uri: expectedRedirectUri,
          code_verifier: codeVerifier,
        }),
      }),
      env
    );
    expect(successRes.status).toBe(200);
    expect(successRes.headers.get("cache-control")).toBe("no-store");
    expect(successRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(await successRes.json()).toEqual({
      access_token: "hsn_oauth_minted_token_0123456789abcdef",
      token_type: "Bearer",
      expires_in: 2_592_000,
      scope: "mcp",
    });

    // Replaying the same authorization code via JSON body is rejected with 400 invalid_grant.
    const replayRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          code: authCode,
          client_id: expectedClientId,
          redirect_uri: expectedRedirectUri,
          code_verifier: codeVerifier,
        }),
      }),
      env
    );
    expect(replayRes.status).toBe(400);
    expect((await replayRes.json()).error).toBe("invalid_grant");
  });
});

describe("Universal /mcp OAuth routing and header spoofing prevention", () => {
  test("declines optional legacy SSE without resolving a node or authenticating a request", async () => {
    let verifierCalls = 0;
    const worker = createRelayWorker({
      fetchImpl: async () => {
        verifierCalls += 1;
        return new Response("unexpected upstream call", { status: 500 });
      },
    });
    const { env } = createOAuthHarness();
    env.RELAY_CATALOG_NOTIFICATIONS = "0";
    for (const authorization of [undefined, "Bearer hsn_oauth_stream_fixture"]) {
      const response = await worker.fetch(new Request("https://relay.hansonhub.dev/mcp", {
        headers: {
          Accept: "text/event-stream",
          "MCP-Protocol-Version": "2025-11-25",
          "Mcp-Session-Id": "fixture-session",
          ...(authorization ? { Authorization: authorization } : {}),
        },
      }), env);
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST, DELETE");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).not.toContain("text/event-stream");
    }
    expect(verifierCalls).toBe(0);
  });

  test("opt-in OAuth catalog listener sends only a fixed event after fresh revalidation", async () => {
    let revoked = false;
    let verifies = 0;
    let releases = 0;
    let revokeDuringRelease = false;
    const { env, getDO } = createOAuthHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });
    env.RELAY_CATALOG_NOTIFICATIONS = "1";
    const worker = createRelayWorker({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/rpc/verify_node_relay_token")) return Response.json({ authorized: true, relay_tier: "pro" });
        if (url.endsWith("/rpc/verify_oauth_access_token")) {
          verifies += 1;
          return Response.json(revoked ? { authorized: false } : {
            authorized: true, owner_id: "11111111-1111-1111-1111-111111111111", node_id: "fixture",
            mcp_client_id: "oauth_a1b2c3d4e5f60718", client_name: "Catalog Client", relay_tier: "pro",
          });
        }
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          return Response.json({ allowed: true, tier: "pro", used: 1, cap: null, nodes_paused: false });
        }
        if (url.endsWith("/rpc/release_rejected_relay_usage")) {
          releases += 1;
          if (revokeDuringRelease) revoked = true;
          return Response.json(true);
        }
        return new Response("Unexpected", { status: 500 });
      },
    });
    const connect = (capable: boolean) => worker.fetch(new Request(
      "https://relay.hansonhub.dev/nodes/fixture/connect",
      { headers: {
        Upgrade: "websocket",
        [RELAY_SECRET_HEADER]: "test_node_secret_long_enough_1234567",
        ...(capable ? { [RELAY_CATALOG_CAPABILITY_HEADER]: "1" } : {}),
      } }
    ), env);
    const listen = () => worker.fetch(new Request("https://relay.hansonhub.dev/mcp", { headers: {
      Accept: "text/event-stream", "MCP-Protocol-Version": "2025-11-25", "Mcp-Session-Id": "fixture-session",
      Authorization: "Bearer hsn_oauth_test_1234567890",
      [RELAY_OAUTH_CLIENT_ID_HEADER]: "spoofed_fixture_id",
    } }), env);
    expect((await connect(false)).status).toBe(200);
    expect((await listen()).status).toBe(405);
    const node = getDO("fixture");
    expect(node.serverSockets[0]?.sent).toHaveLength(0);
    expect((await connect(true)).status).toBe(200);
    const socket = node.serverSockets[1]!;
    async function finish(pending: Promise<Response>, payload: string) {
      const deadline = Date.now() + 500;
      const expectedLength = socket.sent.length + 1;
      while (socket.sent.length < expectedLength && Date.now() < deadline) await Bun.sleep(1);
      const frame = JSON.parse(socket.sent.at(-1)!);
      expect(frame.method).toBe("GET");
      expect(frame.headers[RELAY_OAUTH_CLIENT_ID_HEADER]).toBe("oauth_a1b2c3d4e5f60718");
      node.doInstance.webSocketMessage(socket, JSON.stringify({
        type: "mcp_response", id: frame.id, status: 200,
        headers: { "content-type": "text/event-stream" },
        bodyBase64: Buffer.from(payload).toString("base64"),
      }));
      return pending;
    }
    const event = await finish(listen(), RELAY_CATALOG_NOTIFY_SSE);
    expect(event.status).toBe(200);
    expect(event.headers.has(RELAY_CATALOG_CAPABILITY_HEADER)).toBe(false);
    expect(await event.text()).toBe(RELAY_CATALOG_NOTIFY_SSE);
    const invalid = await finish(listen(), "data: private-contents\n\n");
    expect(invalid.status).toBe(502);
    expect(await invalid.text()).not.toContain("private-contents");
    // A revocation during quota release must still bar the final event.
    revokeDuringRelease = true;
    const denied = await finish(listen(), RELAY_CATALOG_NOTIFY_SSE);
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain("notifications/tools/list_changed");
    expect(verifies).toBe(6);
    expect(releases).toBe(4);
  });

  test("returns 401 with RFC 9728 WWW-Authenticate challenge on missing or invalid OAuth Bearer token", async () => {
    let verifyCalls = 0;
    const worker = createRelayWorker({
      fetchImpl: async (): Promise<Response> => {
        verifyCalls += 1;
        return new Response(JSON.stringify({ authorized: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const { env } = createOAuthHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });

    const expectedChallenge =
      'Bearer resource_metadata="https://relay.hansonhub.dev/.well-known/oauth-protected-resource"';

    // Missing Authorization header returns 401 + WWW-Authenticate without hitting Supabase.
    const missingRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      }),
      env
    );
    expect(missingRes.status).toBe(401);
    expect(missingRes.headers.get("www-authenticate")).toBe(expectedChallenge);
    expect(missingRes.headers.get("cache-control")).toBe("no-store");
    expect(verifyCalls).toBe(0);

    // Invalid token returns 401 + WWW-Authenticate and is never cached.
    const invalid1 = await worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_oauth_invalid_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      }),
      env
    );
    expect(invalid1.status).toBe(401);
    expect(invalid1.headers.get("www-authenticate")).toBe(expectedChallenge);
    expect(verifyCalls).toBe(1);

    const invalid2 = await worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "DELETE",
        headers: { Authorization: "Bearer hsn_oauth_invalid_token" },
      }),
      env
    );
    expect(invalid2.status).toBe(401);
    expect(invalid2.headers.get("www-authenticate")).toBe(expectedChallenge);
    expect(verifyCalls).toBe(2);
  });

  test("routes verified OAuth /mcp traffic to bound NodeRelayDO with trusted client headers and prevents spoofing on all routes", async () => {
    let clockMs = 1_700_000_000_000;
    const nodeToken = "hsn_node_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const oauthToken = "hsn_oauth_fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    const expectedOAuthHash = await sha256Hex(oauthToken);
    let oauthVerifyCalls = 0;

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

        if (url.endsWith("/rpc/verify_node_relay_token")) {
          return new Response(JSON.stringify({ authorized: true, relay_tier: "free" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (url.endsWith("/rpc/verify_oauth_access_token")) {
          oauthVerifyCalls += 1;
          expect(body).toEqual({ p_token_hash: expectedOAuthHash });
          return new Response(
            JSON.stringify({
              authorized: true,
              owner_id: "11111111-1111-1111-1111-111111111111",
              node_id: "kobby-pc",
              mcp_client_id: "oauth_a1b2c3d4e5f60718",
              client_name: "Executor Cloud",
              relay_tier: "pro",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (url.endsWith("/rpc/reserve_relay_usage")) {
          expect(body).toEqual({ p_node_id: "kobby-pc", p_receipt: expect.any(String) });
          return new Response(
            JSON.stringify({
              allowed: true,
              tier: "pro",
              used: 1,
              cap: null,
              nodes_paused: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response("unexpected", { status: 500 });
      },
    });

    const { env, getDO } = createOAuthHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      now: () => clockMs,
    });

    // Connect daemon for `kobby-pc`.
    const connectRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/kobby-pc/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: nodeToken,
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_spoofed_connect",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Spoofed Connect",
        },
      }),
      env
    );
    expect(connectRes.status).toBe(200);
    const doEntry = getDO("kobby-pc");
    const socket = doEntry.serverSockets[0]!;

    // 1. Universal `/mcp` overwrites any caller-spoofed OAuth headers with Supabase-verified identity.
    const oauthMcpPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${oauthToken}`,
          "Content-Type": "application/json",
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_evil_spoof",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Evil Spoof",
          [RELAY_INTERNAL_TIER_HEADER]: "team",
          [RELAY_SECRET_HEADER]: "spoof-secret",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      }),
      env
    );
    await Bun.sleep(10);
    const daemonInitialize = {
      protocolVersion: "2025-11-25",
      instructions: "Read the live catalog. Use operator takeover last.",
      serverInfo: { name: "hansonhub", version: "0.1.0" },
      capabilities: { tools: { listChanged: true } },
    };
    const forwardedOAuthFrame = respondToLatestFrame(doEntry.doInstance, socket, daemonInitialize);
    const oauthMcpRes = await oauthMcpPromise;

    expect(oauthMcpRes.status).toBe(200);
    expect(await oauthMcpRes.json()).toEqual({ jsonrpc: "2.0", id: 1, result: daemonInitialize });
    expect(oauthVerifyCalls).toBe(1);
    // Worker -> DO received trusted OAuth identity + verified tier headers.
    expect(doEntry.observedMcpHeaders[0]?.get(RELAY_OAUTH_CLIENT_ID_HEADER)).toBe(
      "oauth_a1b2c3d4e5f60718"
    );
    expect(doEntry.observedMcpHeaders[0]?.get(RELAY_OAUTH_CLIENT_NAME_HEADER)).toBe(
      "Executor Cloud"
    );
    expect(doEntry.observedMcpHeaders[0]?.get(RELAY_INTERNAL_TIER_HEADER)).toBe("pro");
    // DO -> Daemon WebSocket frame preserves trusted OAuth client headers and strips internal tier/secret.
    expect(forwardedOAuthFrame.headers[RELAY_OAUTH_CLIENT_ID_HEADER]).toBe("oauth_a1b2c3d4e5f60718");
    expect(forwardedOAuthFrame.headers[RELAY_OAUTH_CLIENT_NAME_HEADER]).toBe("Executor Cloud");
    expect(forwardedOAuthFrame.headers[RELAY_INTERNAL_TIER_HEADER]).toBeUndefined();
    expect(forwardedOAuthFrame.headers[RELAY_SECRET_HEADER]).toBeUndefined();

    // 2. Subsequent `/mcp` DELETE within 60s hits the isolate token cache without re-querying Supabase.
    clockMs += 30_000;
    const cachedDeletePromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${oauthToken}` },
      }),
      env
    );
    await Bun.sleep(10);
    const forwardedDelete = respondToLatestFrame(doEntry.doInstance, socket);
    expect((await cachedDeletePromise).status).toBe(200);
    expect(oauthVerifyCalls).toBe(1);
    expect(forwardedDelete.method).toBe("DELETE");
    expect(forwardedDelete.headers[RELAY_OAUTH_CLIENT_ID_HEADER]).toBe("oauth_a1b2c3d4e5f60718");

    // 3. Direct `/nodes/:nodeId/mcp` strips external `X-HansonHub-OAuth-Client-*` headers completely.
    const directMcpPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/kobby-pc/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_client_token",
          "Content-Type": "application/json",
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_spoof_attempt",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Spoofed Client",
          [RELAY_INTERNAL_TIER_HEADER]: "pro",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      }),
      env
    );
    await Bun.sleep(10);
    const forwardedDirect = respondToLatestFrame(doEntry.doInstance, socket);
    expect((await directMcpPromise).status).toBe(200);
    expect(doEntry.observedMcpHeaders[2]?.get(RELAY_OAUTH_CLIENT_ID_HEADER)).toBeNull();
    expect(doEntry.observedMcpHeaders[2]?.get(RELAY_OAUTH_CLIENT_NAME_HEADER)).toBeNull();
    expect(forwardedDirect.headers[RELAY_OAUTH_CLIENT_ID_HEADER]).toBeUndefined();
    expect(forwardedDirect.headers[RELAY_OAUTH_CLIENT_NAME_HEADER]).toBeUndefined();
    expect(forwardedDirect.headers[RELAY_INTERNAL_TIER_HEADER]).toBeUndefined();
  });
});

describe("Relay OAuth 2.1 rotating refresh_token grant", () => {
  test("rotates refresh token via rotate_oauth_refresh_token RPC and returns short-lived access token", async () => {
    let calledRpc = "";
    const req = new Request("https://relay.hansonhub.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "oauth_client_1",
        refresh_token: `hsn_rt_${"1".repeat(64)}`,
      }).toString(),
    });

    const res = await handleOAuthTokenExchange(
      req,
      {
        NODE_RELAY: {} as never,
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service_role_test",
      },
      {
        now: () => Date.now(),
        authCacheTtlMs: 60_000,
        authCacheMaxEntries: 100,
        supabaseAuthTimeoutMs: 5_000,
        fetchImpl: async (url) => {
          calledRpc = String(url);
          return new Response(
            JSON.stringify({
              authorized: true,
              access_token: `hsn_oauth_${"a".repeat(64)}`,
              refresh_token: `hsn_rt_${"2".repeat(64)}`,
              expires_in: 3600,
              scope: "mcp",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );

    expect(calledRpc).toContain("/rest/v1/rpc/rotate_oauth_refresh_token");
    expect(res.status).toBe(200);
    const payload = (await res.json()) as Record<string, unknown>;
    expect(payload.access_token).toBe(`hsn_oauth_${"a".repeat(64)}`);
    expect(payload.refresh_token).toBe(`hsn_rt_${"2".repeat(64)}`);
    expect(payload.expires_in).toBe(3600);
  });

  test("rejects replayed refresh token with 400 invalid_grant and revocation notice", async () => {
    const req = new Request("https://relay.hansonhub.dev/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: "oauth_client_1",
        refresh_token: `hsn_rt_${"9".repeat(64)}`,
      }),
    });

    const res = await handleOAuthTokenExchange(
      req,
      {
        NODE_RELAY: {} as never,
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service_role_test",
      },
      {
        now: () => Date.now(),
        authCacheTtlMs: 60_000,
        authCacheMaxEntries: 100,
        supabaseAuthTimeoutMs: 5_000,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ authorized: false, reason: "refresh_token_reuse" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          ),
      }
    );

    expect(res.status).toBe(400);
    const payload = (await res.json()) as { error: string; error_description: string };
    expect(payload.error).toBe("invalid_grant");
    expect(payload.error_description).toContain("revoked");
  });
});
