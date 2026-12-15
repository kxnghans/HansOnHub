import { describe, expect, test } from "bun:test";
import {
  handleAuthorizationServerMetadata,
  handleOAuthTokenExchange,
} from "../../../relay/src/oauth";

describe("Relay OAuth 2.1 rotating refresh_token grant", () => {
  test("RFC 8414 metadata advertises both authorization_code and refresh_token", async () => {
    const res = handleAuthorizationServerMetadata("GET", "https://relay.hansonhub.dev");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { grant_types_supported: string[] };
    expect(body.grant_types_supported).toContain("authorization_code");
    expect(body.grant_types_supported).toContain("refresh_token");
  });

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
