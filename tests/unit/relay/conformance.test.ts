import { describe, expect, test } from "bun:test";
import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
} from "@hansonhub/contracts/protocol-version";
import { createRelayWorker } from "../../../relay/src/index";
import {
  NodeRelayDO,
  RELAY_PROTOCOL_CAPABILITIES_HEADER,
  RELAY_REQUEST_ID_HEADER,
  classifyMcpRequestMutability,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayEnv,
  type RelayWebSocketPair,
} from "../../../relay/src/node-relay-do";
import { resolveSupabaseConfig } from "../../../relay/src/oauth";
import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_SECRET_HEADER,
  sha256Base64Url,
  sha256Hex,
} from "../../../relay/src/protocol";

class HibernatingSocket implements RelayDurableSocket {
  public readyState = 1;
  public readonly sent: string[] = [];
  public closedCode: number | null = null;
  public closedReason: string | null = null;
  private attachment: unknown = null;

  public send(message: string | ArrayBuffer): void {
    if (this.readyState !== 1) {
      throw new Error("Socket is closed");
    }
    const text =
      typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    this.sent.push(text);
  }

  public close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedCode = code ?? 1000;
    this.closedReason = reason ?? "";
  }

  public serializeAttachment(value: unknown): void {
    this.attachment = value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);
  }

  public deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class HibernatingDOState implements RelayDurableObjectState {
  public readonly sockets: HibernatingSocket[] = [];

  public acceptWebSocket(ws: RelayDurableSocket): void {
    this.sockets.push(ws as HibernatingSocket);
  }

  public getWebSockets(): RelayDurableSocket[] {
    return this.sockets.filter((ws) => ws.readyState === 1);
  }
}

function createHarness(options?: {
  env?: Partial<RelayEnv>;
  timeoutMs?: number;
  now?: () => number;
}): {
  env: RelayEnv;
  getDO: (nodeId: string) => {
    state: HibernatingDOState;
    doInstance: NodeRelayDO;
    serverSockets: HibernatingSocket[];
  };
} {
  const nodes = new Map<
    string,
    { state: HibernatingDOState; doInstance: NodeRelayDO; serverSockets: HibernatingSocket[] }
  >();

  const env: RelayEnv = {
    RELAY_AUTH_SECRET: "conformance_shared_relay_secret_123456",
    ...options?.env,
    NODE_RELAY: {
      idFromName(name: string) {
        return name;
      },
      get(id: unknown) {
        const key = String(id);
        let entry = nodes.get(key);
        if (!entry) {
          const state = new HibernatingDOState();
          const serverSockets: HibernatingSocket[] = [];
          const doInstance = new NodeRelayDO(state, env, {
            requestTimeoutMs: options?.timeoutMs ?? 400,
            now: options?.now,
            createWebSocketPair(): RelayWebSocketPair {
              const client = new HibernatingSocket();
              const server = new HibernatingSocket();
              serverSockets.push(server);
              return { 0: client, 1: server };
            },
            createUpgradeResponse(_client, extraHeaders): Response {
              return new Response(null, {
                status: 200,
                headers: { "x-test-upgraded": "true", ...extraHeaders },
              });
            },
          });
          entry = { state, doInstance, serverSockets };
          nodes.set(key, entry);
        }
        return {
          fetch(input: Request | string, init?: RequestInit): Promise<Response> {
            const req = typeof input === "string" ? new Request(input, init) : input;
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

describe("PA-08 MCP OAuth 2.1 + RFC 9728 + RFC 8414 + RFC 7591 conformance", () => {
  test("passes full OAuth discovery, 401 challenge, DCR, PKCE S256, and refresh family revocation flow", async () => {
    const origin = "https://relay.hansonhub.dev";
    const supabaseOrigin = "https://control.hansonhub.supabase.co";
    const clientRedirect = "http://127.0.0.1:49152/callback";
    const code = "hsn_code_conformance_0123456789abcdef0123456789abcdef";
    const verifier = "conformance_pkce_verifier_0123456789abcdef0123456789";
    const expectedChallenge = await sha256Base64Url(verifier);
    const expectedCodeHash = await sha256Hex(code);

    const registeredClientId = "hsn_oauth_cli_conformance_001";
    let issuedAccess = "hsn_oauth_access_gen1";
    let issuedRefresh = "hsn_rt_family_gen1";
    const consumedRefreshHashes = new Set<string>();
    let familyRevoked = false;
    let codeConsumed = false;

    const worker = createRelayWorker({
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const headers = new Headers(init?.headers);
        expect(headers.get("apikey")).toBe("sb_secret_new_format_key");

        if (url === `${supabaseOrigin}/rest/v1/rpc/register_oauth_client`) {
          return Response.json({
            client_id: registeredClientId,
            client_name: body.p_client_name,
            redirect_uris: body.p_redirect_uris,
          });
        }

        if (url === `${supabaseOrigin}/rest/v1/rpc/exchange_oauth_code`) {
          const valid =
            !codeConsumed &&
            body.p_code_hash === expectedCodeHash &&
            body.p_oauth_client_id === registeredClientId &&
            body.p_redirect_uri === clientRedirect &&
            body.p_code_challenge === expectedChallenge;
          if (!valid) {
            return Response.json({ authorized: false });
          }
          codeConsumed = true;
          return Response.json({
            authorized: true,
            access_token: issuedAccess,
            refresh_token: issuedRefresh,
            token_type: "Bearer",
            expires_in: 3_600,
            scope: "mcp",
          });
        }

        if (url === `${supabaseOrigin}/rest/v1/rpc/rotate_oauth_refresh_token`) {
          const presentedHash = String(body.p_refresh_token_hash ?? "");
          if (familyRevoked || body.p_oauth_client_id !== registeredClientId) {
            return Response.json({ authorized: false, reason: "invalid_grant" });
          }
          if (consumedRefreshHashes.has(presentedHash)) {
            familyRevoked = true;
            return Response.json({ authorized: false, reason: "refresh_token_reuse" });
          }
          const currentHash = await sha256Hex(issuedRefresh);
          if (presentedHash !== currentHash) {
            return Response.json({ authorized: false, reason: "invalid_grant" });
          }
          consumedRefreshHashes.add(currentHash);
          issuedAccess = "hsn_oauth_access_gen2";
          issuedRefresh = "hsn_rt_family_gen2";
          return Response.json({
            authorized: true,
            access_token: issuedAccess,
            refresh_token: issuedRefresh,
            expires_in: 3_600,
            scope: "mcp",
          });
        }

        return new Response("unexpected", { status: 500 });
      },
    });

    const { env } = createHarness({
      env: {
        SUPABASE_URL: supabaseOrigin,
        // Verify new SUPABASE_SECRET_KEY takes precedence over legacy key.
        SUPABASE_SECRET_KEY: "sb_secret_new_format_key",
        SUPABASE_SERVICE_ROLE_KEY: "legacy_should_not_be_used",
        RELAY_AUTH_SECRET: undefined,
      },
    });

    // 1. Verify RFC 9728 metadata at both canonical and `/mcp` paths.
    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const res = await worker.fetch(new Request(`${origin}${path}`), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }

    // 2. Verify RFC 8414 metadata.
    const asMeta = await worker.fetch(
      new Request(`${origin}/.well-known/oauth-authorization-server`),
      env
    );
    expect(asMeta.status).toBe(200);
    expect(await asMeta.json()).toEqual({
      issuer: origin,
      authorization_endpoint: "https://hansonhub.dev/oauth",
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });

    // 3. Unauthenticated `/mcp` returns 401 with RFC 9728 WWW-Authenticate challenge.
    const challengeRes = await worker.fetch(
      new Request(`${origin}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env
    );
    expect(challengeRes.status).toBe(401);
    expect(challengeRes.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
    );

    // 4. RFC 7591 dynamic client registration.
    const regRes = await worker.fetch(
      new Request(`${origin}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Conformance Client",
          redirect_uris: [clientRedirect],
        }),
      }),
      env
    );
    expect(regRes.status).toBe(201);
    const registered = (await regRes.json()) as { client_id: string };
    expect(registered.client_id).toBe(registeredClientId);

    // 5. Wrong PKCE verifier is rejected without consuming the authorization code.
    const badPkceRes = await worker.fetch(
      new Request(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: registeredClientId,
          redirect_uri: clientRedirect,
          code_verifier: "wrong_pkce_verifier_0123456789abcdef0123456789abcdef",
        }),
      }),
      env
    );
    expect(badPkceRes.status).toBe(400);
    expect((await badPkceRes.json()).error).toBe("invalid_grant");

    // 6. Valid PKCE S256 exchange mints access + refresh tokens.
    const exchangeRes = await worker.fetch(
      new Request(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: registeredClientId,
          redirect_uri: clientRedirect,
          code_verifier: verifier,
        }),
      }),
      env
    );
    expect(exchangeRes.status).toBe(200);
    expect(await exchangeRes.json()).toEqual({
      access_token: "hsn_oauth_access_gen1",
      token_type: "Bearer",
      expires_in: 3_600,
      scope: "mcp",
      refresh_token: "hsn_rt_family_gen1",
    });

    // 7. Rotate refresh token gen1 -> gen2.
    const rotateRes = await worker.fetch(
      new Request(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: registeredClientId,
          refresh_token: "hsn_rt_family_gen1",
        }),
      }),
      env
    );
    expect(rotateRes.status).toBe(200);
    expect((await rotateRes.json()).refresh_token).toBe("hsn_rt_family_gen2");

    // 8. Replaying gen1 triggers family revocation; gen2 is now rejected too.
    const replayRes = await worker.fetch(
      new Request(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: registeredClientId,
          refresh_token: "hsn_rt_family_gen1",
        }),
      }),
      env
    );
    expect(replayRes.status).toBe(400);
    const replayJson = (await replayRes.json()) as { error: string; error_description: string };
    expect(replayJson.error).toBe("invalid_grant");
    expect(replayJson.error_description).toContain("revoked");

    const postRevokeRes = await worker.fetch(
      new Request(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: registeredClientId,
          refresh_token: "hsn_rt_family_gen2",
        }),
      }),
      env
    );
    expect(postRevokeRes.status).toBe(400);
    expect((await postRevokeRes.json()).error).toBe("invalid_grant");
  });

  test("resolves SUPABASE_SECRET_KEY first and remains backwards-compatible with SUPABASE_SERVICE_ROLE_KEY", () => {
    const preferred = resolveSupabaseConfig({
      NODE_RELAY: {} as RelayDurableObjectNamespace,
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_preferred",
      SUPABASE_SERVICE_ROLE_KEY: "legacy_key",
    });
    expect(preferred).toEqual({
      ok: true,
      origin: "https://example.supabase.co",
      serviceRoleKey: "sb_secret_preferred",
    });

    const legacy = resolveSupabaseConfig({
      NODE_RELAY: {} as RelayDurableObjectNamespace,
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "legacy_key",
    });
    expect(legacy).toEqual({
      ok: true,
      origin: "https://example.supabase.co",
      serviceRoleKey: "legacy_key",
    });
  });
});

describe("PA-08 protocol version negotiation on /nodes/:nodeId/connect", () => {
  test("negotiates current daemons, defaults missing header for legacy beta.16 daemons, and rejects incompatible versions", async () => {
    const secret = "conformance_shared_relay_secret_123456";
    const worker = createRelayWorker();
    const { env, getDO } = createHarness({ env: { RELAY_AUTH_SECRET: secret } });

    // Current daemon advertising full capabilities.
    const currentConnect = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-proto/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: secret,
          [PROTOCOL_VERSION_HEADER]: String(PROTOCOL_VERSION),
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: PROTOCOL_CAPABILITIES.join(","),
        },
      }),
      env
    );
    expect(currentConnect.status).toBe(200);
    expect(currentConnect.headers.get(PROTOCOL_VERSION_HEADER)).toBe(String(PROTOCOL_VERSION));
    expect(currentConnect.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER)).toBe(
      [...PROTOCOL_CAPABILITIES].sort().join(",")
    );

    const statusCurrent = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-proto/status", {
        headers: { [RELAY_SECRET_HEADER]: secret },
      }),
      env
    );
    expect(statusCurrent.status).toBe(200);
    expect(statusCurrent.headers.get(PROTOCOL_VERSION_HEADER)).toBe(String(PROTOCOL_VERSION));
    expect(await statusCurrent.json()).toEqual({ online: true, sockets: 1 });

    // Legacy beta.16 daemon without protocol version header defaults to MIN_COMPATIBLE_PROTOCOL_VERSION.
    const legacyConnect = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-legacy/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: secret,
        },
      }),
      env
    );
    expect(legacyConnect.status).toBe(200);
    expect(legacyConnect.headers.get(PROTOCOL_VERSION_HEADER)).toBe(
      String(MIN_COMPATIBLE_PROTOCOL_VERSION)
    );
    const legacySocket = getDO("node-legacy").serverSockets[0]!;
    expect(legacySocket.deserializeAttachment()).toMatchObject({
      tier: "free",
      connectionGeneration: 1,
    });

    // Invalid (non-numeric) version header fails with 400 INVALID_VERSION.
    const invalidRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-bad/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: secret,
          [PROTOCOL_VERSION_HEADER]: "not-a-number",
        },
      }),
      env
    );
    expect(invalidRes.status).toBe(400);
    expect((await invalidRes.json()).error.code).toBe("INVALID_VERSION");

    // Zero version fails with 400 INVALID_VERSION.
    const zeroRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-bad/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: secret,
          [PROTOCOL_VERSION_HEADER]: "0",
        },
      }),
      env
    );
    expect(zeroRes.status).toBe(400);
    expect((await zeroRes.json()).error.code).toBe("INVALID_VERSION");
  });
});

describe("PA-08 NodeRelayDO hibernation, generation fencing, delivery semantics, and token cache", () => {
  test("rehydrates connectionGeneration and tier across hibernation wakeup and rejects stale sockets", async () => {
    const state = new HibernatingDOState();
    const serverSockets: HibernatingSocket[] = [];
    const env = {} as RelayEnv;

    const makeDO = (targetState: HibernatingDOState) =>
      new NodeRelayDO(targetState, env, {
        requestTimeoutMs: 400,
        createWebSocketPair(): RelayWebSocketPair {
          const client = new HibernatingSocket();
          const server = new HibernatingSocket();
          serverSockets.push(server);
          return { 0: client, 1: server };
        },
        createUpgradeResponse(_client, extraHeaders): Response {
          return new Response(null, { status: 200, headers: extraHeaders });
        },
      });

    // 1. Initial connection gets generation 1 persisted in hibernation attachment.
    const initialDO = makeDO(state);
    expect(
      (
        await initialDO.fetch(
          new Request("https://do.internal/connect", {
            headers: {
              Upgrade: "websocket",
              [RELAY_INTERNAL_TIER_HEADER]: "pro",
              [PROTOCOL_VERSION_HEADER]: String(PROTOCOL_VERSION),
              [RELAY_PROTOCOL_CAPABILITIES_HEADER]: "relay_framing,takeover_stream",
            },
          })
        )
      ).status
    ).toBe(200);
    const socketGen1 = serverSockets[0]!;
    expect(socketGen1.deserializeAttachment()).toEqual({
      tier: "pro",
      connectionGeneration: 1,
      protocolVersion: PROTOCOL_VERSION,
      capabilities: ["relay_framing", "takeover_stream"],
    });

    // 2. Simulate hibernation wakeup: brand-new DO instance with empty in-memory maps.
    const wokenDO = makeDO(state);
    const statusRes = await wokenDO.fetch(new Request("https://do.internal/status"));
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get(PROTOCOL_VERSION_HEADER)).toBe(String(PROTOCOL_VERSION));
    expect(statusRes.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER)).toBe(
      "relay_framing,takeover_stream"
    );

    // 3. Reconnecting after wakeup must advance monotonically to generation 2 (not reset to 1!).
    expect(
      (
        await wokenDO.fetch(
          new Request("https://do.internal/connect", {
            headers: {
              Upgrade: "websocket",
              [RELAY_INTERNAL_TIER_HEADER]: "pro",
            },
          })
        )
      ).status
    ).toBe(200);
    const socketGen2 = serverSockets[1]!;
    expect(socketGen2.deserializeAttachment()).toEqual({
      tier: "pro",
      connectionGeneration: 2,
    });
    expect(socketGen1.closedCode).toBe(1000);

    // 4. Dispatch an MCP request on generation 2 and verify wire metadata tagging.
    const mcpPromise = wokenDO.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    await Bun.sleep(10);
    const outbound = JSON.parse(socketGen2.sent[0]!) as {
      id: string;
      requestId: string;
      deadlineMs: number;
      connectionGeneration: number;
    };
    expect(outbound.requestId).toBe(outbound.id);
    expect(outbound.connectionGeneration).toBe(2);
    expect(outbound.deadlineMs).toBeGreaterThan(Date.now() - 10);

    // 5. A stale socket (generation 1) attempting to resolve the request MUST be rejected and ignored.
    const staleSocket = new HibernatingSocket();
    staleSocket.serializeAttachment({ tier: "pro", connectionGeneration: 1 });
    wokenDO.webSocketMessage(
      staleSocket,
      JSON.stringify({
        type: "mcp_response",
        id: outbound.id,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from('{"stale":true}').toString("base64"),
      })
    );
    expect(staleSocket.sent).toHaveLength(1);
    expect(JSON.parse(staleSocket.sent[0]!)).toMatchObject({
      type: "error",
      code: "STALE_CONNECTION",
      connectionGeneration: 2,
    });

    // Also verify a stale socket ping does not receive a pong.
    wokenDO.webSocketMessage(staleSocket, JSON.stringify({ type: "ping", ts: 1234 }));
    expect(JSON.parse(staleSocket.sent[1]!)).toMatchObject({
      type: "error",
      code: "STALE_CONNECTION",
    });

    // 6. Active generation 2 socket resolves the request cleanly.
    wokenDO.webSocketMessage(
      socketGen2,
      JSON.stringify({
        type: "mcp_response",
        id: outbound.id,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from('{"fresh":true}').toString("base64"),
      })
    );
    const mcpRes = await mcpPromise;
    expect(mcpRes.status).toBe(200);
    expect(await mcpRes.json()).toEqual({ fresh: true });
  });

  test("returns non-replayable 502 UNKNOWN_OUTCOME for mutating disconnects and 503 NODE_OFFLINE for non-mutating disconnects", async () => {
    expect(
      classifyMcpRequestMutability(
        "POST",
        new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }))
      )
    ).toBe(false);
    expect(
      classifyMcpRequestMutability(
        "POST",
        new TextEncoder().encode(
          JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_status" } })
        )
      )
    ).toBe(false);
    expect(
      classifyMcpRequestMutability(
        "POST",
        new TextEncoder().encode(
          JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "interact_submit" } })
        )
      )
    ).toBe(true);
    expect(classifyMcpRequestMutability("POST", new TextEncoder().encode(JSON.stringify({
      method: "tools/call", params: { name: "session_status", arguments: { waitForChallenge: "chg_wait" } },
    })))).toBe(false);
    expect(classifyMcpRequestMutability("DELETE", null)).toBe(true);

    const state = new HibernatingDOState();
    const serverSockets: HibernatingSocket[] = [];
    const doInstance = new NodeRelayDO(state, {} as RelayEnv, {
      requestTimeoutMs: 400,
      createWebSocketPair(): RelayWebSocketPair {
        const client = new HibernatingSocket();
        const server = new HibernatingSocket();
        serverSockets.push(server);
        return { 0: client, 1: server };
      },
      createUpgradeResponse: () => new Response(null, { status: 200 }),
    });

    await doInstance.fetch(
      new Request("https://do.internal/connect", { headers: { Upgrade: "websocket" } })
    );
    const socket = serverSockets[0]!;

    // Start one mutating `tools/call` and one non-mutating `tools/list`, then drop socket mid-flight.
    const mutatingPromise = doInstance.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: { name: "browser_interact", arguments: { action: "submit" } },
        }),
      })
    );
    const readPromise = doInstance.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/list" }),
      })
    );
    await Bun.sleep(15);
    expect(serverSockets[0]!.sent).toHaveLength(2);
    const mutatingFrame = JSON.parse(socket.sent[0]!) as { requestId: string };
    const readFrame = JSON.parse(socket.sent[1]!) as { requestId: string };

    doInstance.webSocketClose(socket, 1006, "Abnormal closure");

    const mutatingRes = await mutatingPromise;
    expect(mutatingRes.status).toBe(502);
    expect(mutatingRes.headers.get(RELAY_REQUEST_ID_HEADER)).toBe(mutatingFrame.requestId);
    const mutatingBody = (await mutatingRes.json()) as {
      error: { code: string; retryable: boolean; requestId: string };
    };
    expect(mutatingBody.error.code).toBe("UNKNOWN_OUTCOME");
    expect(mutatingBody.error.retryable).toBe(false);
    expect(mutatingBody.error.requestId).toBe(mutatingFrame.requestId);

    const readRes = await readPromise;
    expect(readRes.status).toBe(503);
    expect(readRes.headers.get(RELAY_REQUEST_ID_HEADER)).toBe(readFrame.requestId);
    const readBody = (await readRes.json()) as {
      error: { code: string; retryable: boolean; requestId: string };
    };
    expect(readBody.error.code).toBe("NODE_OFFLINE");
    expect(readBody.error.retryable).toBe(true);
    expect(readBody.error.requestId).toBe(readFrame.requestId);
  });

  test("caches positive DO token verifications for 60s, evicts on revoke, bounds size, and fails closed", async () => {
    let clockMs = 1_700_000_000_000;
    let rpcCalls = 0;
    let mode: "ok" | "deny" | "error" | "malformed" = "ok";

    const doInstance = new NodeRelayDO(
      new HibernatingDOState(),
      {
        NODE_RELAY: {} as RelayDurableObjectNamespace,
        SUPABASE_URL: "https://control.hansonhub.supabase.co",
        SUPABASE_SECRET_KEY: "sb_secret_do_cache_test",
      },
      {
        now: () => clockMs,
        authCacheTtlMs: 60_000,
        authCacheMaxEntries: 2,
        fetchImpl: async () => {
          rpcCalls += 1;
          if (mode === "error") {
            return new Response("upstream down", { status: 500 });
          }
          if (mode === "malformed") {
            return Response.json({ unexpected: true });
          }
          if (mode === "deny") {
            return Response.json({ authorized: false });
          }
          return Response.json({ authorized: true, relay_tier: "pro" });
        },
      }
    );

    // 1. First verify misses cache and populates positive entry.
    expect(await doInstance.verifyNodeToken("node-a", "tok-1")).toEqual({
      ok: true,
      relayTier: "pro",
      cached: false,
    });
    expect(rpcCalls).toBe(1);

    // 2. Second verify within 60s hits cache without calling Supabase.
    clockMs += 30_000;
    expect(await doInstance.verifyNodeToken("node-a", "tok-1")).toEqual({
      ok: true,
      relayTier: "pro",
      cached: true,
    });
    expect(rpcCalls).toBe(1);

    // 3. Forced re-verify returning error MUST fail closed (never serve stale cache).
    mode = "error";
    const errRes = await doInstance.verifyNodeToken("node-a", "tok-1", { forceRefresh: true });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.status).toBe(503);
      expect(errRes.code).toBe("RELAY_AUTH_UNAVAILABLE");
    }

    // 4. Malformed payload also fails closed.
    mode = "malformed";
    const badRes = await doInstance.verifyNodeToken("node-a", "tok-1", { forceRefresh: true });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.status).toBe(503);
      expect(badRes.code).toBe("RELAY_AUTH_UNAVAILABLE");
    }

    // 5. Revocation immediately evicts the cached entry so subsequent calls fail with 401.
    mode = "deny";
    const revokedRes = await doInstance.verifyNodeToken("node-a", "tok-1", { forceRefresh: true });
    expect(revokedRes.ok).toBe(false);
    if (!revokedRes.ok) {
      expect(revokedRes.status).toBe(401);
    }
    const callsBeforeRepeat = rpcCalls;
    const repeatDenied = await doInstance.verifyNodeToken("node-a", "tok-1");
    expect(repeatDenied.ok).toBe(false);
    expect(rpcCalls).toBe(callsBeforeRepeat + 1);

    // 6. Bounded cache evicts oldest entry when maxEntries (2) is exceeded.
    mode = "ok";
    await doInstance.verifyNodeToken("node-a", "tok-a");
    await doInstance.verifyNodeToken("node-a", "tok-b");
    await doInstance.verifyNodeToken("node-a", "tok-c");
    const hitC = await doInstance.verifyNodeToken("node-a", "tok-c");
    expect(hitC).toEqual({ ok: true, relayTier: "pro", cached: true });
    const missA = await doInstance.verifyNodeToken("node-a", "tok-a");
    expect(missA).toEqual({ ok: true, relayTier: "pro", cached: false });
  });
});
