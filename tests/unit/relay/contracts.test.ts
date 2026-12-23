import { describe, expect, test } from "bun:test";
import {
  RELAY_MAX_BODY_BYTES,
  RelayFrameSchema,
  RelayNodeIdSchema,
  RelayStatusSummarySchema,
  buildRelayWebSocketUrl,
  buildRemoteMcpUrl,
  createDisabledRelayStatus,
  parseRelayConfig,
  parseRelayOrigin,
} from "../../../src/contracts/relay";
import { HansonError } from "../../../src/contracts/schemas";

describe("relay contracts and config parsing", () => {
  test("returns null in Guest Mode when HANSONHUB_RELAY_URL is unset or blank", () => {
    expect(parseRelayConfig({})).toBeNull();
    expect(parseRelayConfig({ HANSONHUB_RELAY_URL: "   " })).toBeNull();
    expect(
      parseRelayConfig({
        HANSONHUB_RELAY_NODE_ID: "workstation-1",
        HANSONHUB_RELAY_SECRET: "super-secret-relay-key-123456",
      })
    ).toBeNull();
  });

  test("parses valid HTTPS and loopback HTTP relay configurations and builds tunnel URLs", () => {
    const httpsConfig = parseRelayConfig({
      HANSONHUB_RELAY_URL: "https://relay.hansonhub.dev/",
      HANSONHUB_RELAY_NODE_ID: "workstation_01",
      HANSONHUB_RELAY_SECRET: "relay_secret_token_1234567890",
    });

    expect(httpsConfig).toEqual({
      relayUrl: "https://relay.hansonhub.dev",
      nodeId: "workstation_01",
      relaySecret: "relay_secret_token_1234567890",
    });

    expect(buildRelayWebSocketUrl("https://relay.hansonhub.dev", "workstation_01")).toBe(
      "wss://relay.hansonhub.dev/nodes/workstation_01/connect"
    );
    expect(buildRemoteMcpUrl("https://relay.hansonhub.dev", "workstation_01")).toBe(
      "https://relay.hansonhub.dev/nodes/workstation_01/mcp"
    );

    const loopbackConfig = parseRelayConfig({
      HANSONHUB_RELAY_URL: "http://127.0.0.1:8787",
      HANSONHUB_CLOUD_NODE_ID: "local-node-1",
      HANSONHUB_RELAY_SECRET: "local_test_secret_1234567890",
    });
    expect(loopbackConfig).toEqual({
      relayUrl: "http://127.0.0.1:8787",
      nodeId: "local-node-1",
      relaySecret: "local_test_secret_1234567890",
    });
    expect(buildRelayWebSocketUrl("http://localhost:8787", "local-node-1")).toBe(
      "ws://localhost:8787/nodes/local-node-1/connect"
    );
  });

  test("rejects invalid relay URLs, node IDs, and short or whitespace secrets without leaking secrets", () => {
    const invalidCases: Array<{ env: NodeJS.ProcessEnv; secretSentinel?: string }> = [
      {
        env: {
          HANSONHUB_RELAY_URL: "http://remote.example.com",
          HANSONHUB_RELAY_NODE_ID: "node-1",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://user:pass@relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "node-1",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com/extra/path",
          HANSONHUB_RELAY_NODE_ID: "node-1",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "node-1",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "UpperCaseNode",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "../traversal",
          HANSONHUB_RELAY_SECRET: "valid_secret_value_123456",
        },
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "node-1",
          HANSONHUB_RELAY_SECRET: "short_secret",
        },
        secretSentinel: "short_secret",
      },
      {
        env: {
          HANSONHUB_RELAY_URL: "https://relay.example.com",
          HANSONHUB_RELAY_NODE_ID: "node-1",
          HANSONHUB_RELAY_SECRET: "secret with spaces 1234567890",
        },
        secretSentinel: "secret with spaces 1234567890",
      },
    ];

    for (const item of invalidCases) {
      let caught: unknown = null;
      try {
        parseRelayConfig(item.env);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
      if (item.secretSentinel) {
        expect((caught as Error).message).not.toContain(item.secretSentinel);
      }
    }

    expect(() => parseRelayOrigin("ftp://relay.example.com")).toThrow(HansonError);
    expect(RelayNodeIdSchema.safeParse("a".repeat(65)).success).toBe(false);
    expect(RelayNodeIdSchema.safeParse("-leading-dash").success).toBe(false);
    expect(RelayNodeIdSchema.safeParse("a").success).toBe(true);
  });

  test("validates discriminated relay frames and keeps RelayStatusSummary strictly secret-free", () => {
    expect(RELAY_MAX_BODY_BYTES).toBe(1024 * 1024);

    const requestFrame = RelayFrameSchema.parse({
      type: "mcp_request",
      id: "req-1",
      method: "POST",
      headers: { authorization: "Bearer hsn_test", "content-type": "application/json" },
      bodyBase64: Buffer.from('{"jsonrpc":"2.0"}').toString("base64"),
    });
    expect(requestFrame.type).toBe("mcp_request");

    const responseFrame = RelayFrameSchema.parse({
      type: "mcp_response",
      id: "req-1",
      status: 200,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from('{"ok":true}').toString("base64"),
    });
    expect(responseFrame.type).toBe("mcp_response");

    expect(RelayFrameSchema.parse({ type: "ping", ts: 123456 })).toEqual({
      type: "ping",
      ts: 123456,
    });
    expect(RelayFrameSchema.parse({ type: "pong", ts: 123456 })).toEqual({
      type: "pong",
      ts: 123456,
    });
    expect(
      RelayFrameSchema.safeParse({
        type: "mcp_request",
        id: "req-2",
        method: "PUT",
        headers: {},
        bodyBase64: null,
      }).success
    ).toBe(false);
    expect(
      RelayFrameSchema.safeParse({
        type: "mcp_request",
        id: "req-3",
        method: "HEAD",
        headers: {},
        bodyBase64: null,
      }).success
    ).toBe(false);

    const disabledStatus = createDisabledRelayStatus();
    expect(RelayStatusSummarySchema.parse(disabledStatus)).toEqual({
      enabled: false,
      state: "disconnected",
      relayOrigin: null,
      nodeId: null,
      remoteMcpUrl: null,
      lastConnectedAt: null,
      lastError: null,
    });
    expect("relaySecret" in disabledStatus).toBe(false);
    expect(Object.keys(RelayStatusSummarySchema.shape)).not.toContain("relaySecret");
  });

  test("preserves deadlineMs, ttlMs, connGen, connectionGeneration, and requestId on takeover_request frames (HH-55)", () => {
    const parsed = RelayFrameSchema.parse({
      type: "takeover_request",
      id: "to-1",
      requestId: "to-1",
      deadlineMs: 1_800_000_000_000,
      ttlMs: 30_000,
      connGen: 3,
      connectionGeneration: 3,
      profileId: "work",
      action: "input",
      payload: { sealed_input: "abc123" },
    });
    expect(parsed).toEqual({
      type: "takeover_request",
      id: "to-1",
      requestId: "to-1",
      deadlineMs: 1_800_000_000_000,
      ttlMs: 30_000,
      connGen: 3,
      connectionGeneration: 3,
      profileId: "work",
      action: "input",
      payload: { sealed_input: "abc123" },
    });
  });
});
