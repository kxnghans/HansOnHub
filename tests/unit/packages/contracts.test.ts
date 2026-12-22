import { describe, expect, it } from "bun:test";
import {
  CloudConfigSchema,
  LaunchProfileInputSchema,
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION,
  RELAY_FREE_MAX_BODY_BYTES,
  RELAY_MAX_BODY_BYTES,
  RELAY_PROTOCOL_VERSION_HEADER,
  RELAY_REQUEST_HEADER_ALLOWLIST,
  RELAY_RESPONSE_HEADER_ALLOWLIST,
  RELAY_SECRET_HEADER,
  RelayFrameSchema,
  constantTimeEqual,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  isAbsoluteFilesystemPath,
  isCatalogListen,
  negotiateProtocolVersion,
  normalizeRelayTier,
  parseCanonicalOrigin,
  parseRelayFrame,
} from "@hansonhub/contracts";
import * as relayProtocolFromWorker from "../../../relay/src/protocol";
import * as relayContractsFromSrc from "../../../src/contracts/relay";
import * as schemasFromSrc from "../../../src/contracts/schemas";

describe("@hansonhub/contracts", () => {
  it("exports protocol version constants and negotiates compatible/incompatible peers deterministically", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(MIN_COMPATIBLE_PROTOCOL_VERSION).toBe(1);
    expect(PROTOCOL_CAPABILITIES).toContain("relay_framing");
    expect(PROTOCOL_CAPABILITIES).toContain("policy_explanations");
    expect(RELAY_PROTOCOL_VERSION_HEADER).toBe("x-hansonhub-protocol-version");

    const compat = negotiateProtocolVersion({
      localVersion: 2,
      localMinCompatibleVersion: 1,
      localCapabilities: ["relay_framing", "policy_explanations", "takeover_stream"],
      peerVersion: 1,
      peerMinCompatibleVersion: 1,
      peerCapabilities: ["takeover_stream", "relay_framing"],
      requiredCapabilities: ["relay_framing"],
    });
    expect(compat).toEqual({
      compatible: true,
      negotiatedVersion: 1,
      reasonCode: "COMPATIBLE",
      explanation: "Negotiated compatible protocol version 1.",
      sharedCapabilities: ["relay_framing", "takeover_stream"],
      missingRequiredCapabilities: [],
    });

    const tooOld = negotiateProtocolVersion({
      localVersion: 3,
      localMinCompatibleVersion: 2,
      peerVersion: 1,
      peerMinCompatibleVersion: 1,
    });
    expect(tooOld.compatible).toBe(false);
    expect(tooOld.reasonCode).toBe("PEER_VERSION_TOO_OLD");
    expect(tooOld.negotiatedVersion).toBeNull();

    const localTooOld = negotiateProtocolVersion({
      localVersion: 1,
      localMinCompatibleVersion: 1,
      peerVersion: 3,
      peerMinCompatibleVersion: 2,
    });
    expect(localTooOld.compatible).toBe(false);
    expect(localTooOld.reasonCode).toBe("LOCAL_VERSION_TOO_OLD");

    const missingCap = negotiateProtocolVersion({
      localVersion: 1,
      localMinCompatibleVersion: 1,
      localCapabilities: ["relay_framing"],
      peerVersion: 1,
      peerCapabilities: ["relay_framing"],
      requiredCapabilities: ["e2ee_challenges"],
    });
    expect(missingCap.compatible).toBe(false);
    expect(missingCap.reasonCode).toBe("MISSING_REQUIRED_CAPABILITY");
    expect(missingCap.missingRequiredCapabilities).toEqual(["e2ee_challenges"]);

    const invalid = negotiateProtocolVersion({
      localVersion: 1,
      localMinCompatibleVersion: 2,
      peerVersion: 1,
    });
    expect(invalid.compatible).toBe(false);
    expect(invalid.reasonCode).toBe("INVALID_VERSION");
  });

  it("unifies the relay wire protocol across @hansonhub/contracts, src/contracts/relay, and relay/src/protocol", () => {
    // Single canonical lowercase secret header shared everywhere.
    expect(RELAY_SECRET_HEADER).toBe("x-hansonhub-relay-secret");
    expect(relayProtocolFromWorker.RELAY_SECRET_HEADER).toBe(RELAY_SECRET_HEADER);
    expect(relayContractsFromSrc.RELAY_SECRET_HEADER).toBe(RELAY_SECRET_HEADER);

    // Same reference for header allowlists & framing helpers.
    expect(relayProtocolFromWorker.RELAY_REQUEST_HEADER_ALLOWLIST).toBe(RELAY_REQUEST_HEADER_ALLOWLIST);
    expect(relayProtocolFromWorker.RELAY_RESPONSE_HEADER_ALLOWLIST).toBe(RELAY_RESPONSE_HEADER_ALLOWLIST);
    expect(relayContractsFromSrc.RELAY_REQUEST_HEADER_ALLOWLIST).toBe(RELAY_REQUEST_HEADER_ALLOWLIST);
    expect(relayContractsFromSrc.RELAY_RESPONSE_HEADER_ALLOWLIST).toBe(RELAY_RESPONSE_HEADER_ALLOWLIST);
    expect(relayProtocolFromWorker.parseRelayFrame).toBe(parseRelayFrame);
    expect(relayContractsFromSrc.parseRelayFrame).toBe(parseRelayFrame);
    expect(relayContractsFromSrc.RelayFrameSchema).toBe(RelayFrameSchema);

    expect(RELAY_FREE_MAX_BODY_BYTES).toBe(512 * 1024);
    expect(RELAY_MAX_BODY_BYTES).toBe(1024 * 1024);
    expect(normalizeRelayTier("PRO")).toBe("pro");
    expect(normalizeRelayTier("unknown-tier")).toBe("free");
    expect(constantTimeEqual("abc123", "abc123")).toBe(true);
    expect(constantTimeEqual("abc123", "abc124")).toBe(false);

    const frames = [
      { type: "ping" as const, ts: 42 },
      { type: "pong" as const, ts: 43 },
      {
        type: "mcp_request" as const,
        id: "r1",
        method: "POST" as const,
        headers: {
          authorization: "Bearer test",
          "x-hansonhub-relay-secret": "must-be-stripped",
        },
        bodyBase64: encodeBytesToBase64(new TextEncoder().encode('{"ok":true}')),
      },
      {
        type: "mcp_response" as const,
        id: "r1",
        status: 200,
        headers: { "content-type": "application/json", "set-cookie": "drop=1" },
        bodyBase64: "",
      },
      {
        type: "takeover_request" as const,
        id: "t1",
        profileId: "work",
        action: "start" as const,
        payload: { origin: "https://example.com" },
      },
      {
        type: "takeover_response" as const,
        id: "t1",
        status: 200,
        ok: true,
        data: { active: true },
      },
    ];

    for (const frame of frames) {
      expect(RelayFrameSchema.safeParse(frame).success).toBe(true);
      const parsed = parseRelayFrame(JSON.stringify(frame));
      expect(parsed?.type).toBe(frame.type);
    }

    const reqFiltered = filterRequestHeaders({
      Authorization: "Bearer x",
      Cookie: "drop",
      "X-HansonHub-Relay-Secret": "drop",
      "X-HansonHub-Relay-Tier": "pro",
    });
    expect(reqFiltered).toEqual({ authorization: "Bearer x" });

    const resFiltered = filterResponseHeaders({
      "Content-Type": "application/json",
      "Set-Cookie": "drop",
      "Retry-After": "5",
    });
    expect(resFiltered).toEqual({
      "content-type": "application/json",
      "retry-after": "5",
    });

    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    expect(Array.from(decodeBase64ToBytes(encodeBytesToBase64(bytes)))).toEqual([0, 1, 127, 128, 255]);

    const sseHeaders = new Headers({
      "mcp-session-id": "sess_1",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    });
    expect(isCatalogListen(sseHeaders)).toBe(true);
  });

  it("validates runtime-free paths, SSRF origins, and JWT roles without Node globals", () => {
    expect(isAbsoluteFilesystemPath("/usr/local/bin/chrome")).toBe(true);
    expect(isAbsoluteFilesystemPath("C:\\Program Files\\Google\\chrome.exe")).toBe(true);
    expect(isAbsoluteFilesystemPath("C:/Windows/chrome.exe")).toBe(true);
    expect(isAbsoluteFilesystemPath("\\\\server\\share\\chrome.exe")).toBe(true);
    expect(isAbsoluteFilesystemPath("relative/chrome")).toBe(false);
    expect(isAbsoluteFilesystemPath("/bad\0path")).toBe(false);
    expect(LaunchProfileInputSchema.safeParse({ browserPath: "/usr/bin/chromium" }).success).toBe(true);
    expect(LaunchProfileInputSchema.safeParse({ browserPath: "bin/chromium" }).success).toBe(false);

    // Pure parseCanonicalOrigin ignores ambient env and defaults allowLoopback=false.
    expect(() => parseCanonicalOrigin("http://127.0.0.1:3000")).toThrow();
    expect(parseCanonicalOrigin("http://127.0.0.1:3000", { allowLoopback: true })).toBe(
      "http://127.0.0.1:3000",
    );
    expect(schemasFromSrc.HansonError).toBeDefined();

    // JWT role verification works purely via Web APIs (atob + TextDecoder).
    const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })).replace(/=+$/, "");
    const anonPayload = btoa(JSON.stringify({ role: "anon" })).replace(/=+$/, "");
    const servicePayload = btoa(JSON.stringify({ role: "service_role" })).replace(/=+$/, "");

    expect(
      CloudConfigSchema.safeParse({
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: `${header}.${anonPayload}.sig`,
        nodeId: "node-1",
        environment: "development",
      }).success,
    ).toBe(true);
    expect(
      CloudConfigSchema.safeParse({
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: `${header}.${servicePayload}.sig`,
        nodeId: "node-1",
        environment: "development",
      }).success,
    ).toBe(false);
  });
});
