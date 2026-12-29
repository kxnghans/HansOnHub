import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import sqliteV6 from "../../../src/core/migrations/0006_expand_approval_action_types.sql" with { type: "text" };
import {
  ApprovalActionTypeSchema,
  ApprovalDecisionSchema,
  CloudActionTypeSchema,
  CloudApprovalDecisionSchema,
  CloudPolicyProposalDecisionSchema,
  CloudSettingProposalDecisionSchema,
  PermissionTierSchema,
  ProposalStatusSchema,
  RequestPolicyChangeInputSchema,
  VaultHealthStateSchema,
  CloudConfigSchema,
  DetectedPaymentHealthSummarySchema,
  DetectedVaultHealthSummarySchema,
  InteractActionTypeSchema,
  InteractInputSchema,
  LaunchProfileInputSchema,
  ListVaultAccountsInputSchema,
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
  ScreenshotInputSchema,
  SetViewportInputSchema,
  constantTimeEqual,
  controlsSchema,
  decodeBase64ToBytes,
  defaults,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  isAbsoluteFilesystemPath,
  isCatalogListen,
  negotiateProtocolVersion,
  normalizeRelayTier,
  normalizeSecurityConfig,
  parseCanonicalOrigin,
  parseRelayFrame,
  resolveControls,
} from "@hansonhub/contracts";
import * as relayProtocolFromWorker from "../../../relay/src/protocol";
import * as relayContractsFromSrc from "../../../src/contracts/relay";
import * as schemasFromSrc from "../../../src/contracts/schemas";

describe("@hansonhub/contracts", () => {
  it("matches the SQLite v6 and Postgres 0029 approval action checks", () => {
    const actionsInCheck = (sql: string) => {
      const values = /CHECK\s*\(\s*action_type\s+IN\s*\(([^)]+)\)/i.exec(sql)?.[1];
      if (!values) throw new Error("Missing action_type CHECK");
      return values.split(",").map((value) => value.trim().replaceAll("'", "")).sort();
    };
    const actions: string[] = [...ApprovalActionTypeSchema.options].sort();
    expect(actions).toHaveLength(20);
    expect(actions.filter((action) => action !== "type")).toEqual(actionsInCheck(sqliteV6));
    expect(CloudActionTypeSchema.options).toHaveLength(14);

    // Standalone checkouts use the pinned 0029 CHECK. In a multi-repo workspace
    // also compare the live migration so drift cannot hide behind the fixture.
    const pinned = [
      "click", "fill", "fill_form", "paste", "type", "press", "select", "check", "uncheck", "submit",
      "wait", "dialog", "evaluate", "upload_file", "capture_download", "cleanup_staged_file",
      "double_click", "right_click", "drag", "print_to_pdf",
    ].sort();
    expect(actions).toEqual(pinned);
    const postgres = new URL(
      "../../../../hansonhub-cloud/supabase/migrations/0029_free_relay_cap_3000_and_action_types.sql",
      import.meta.url,
    );
    if (existsSync(postgres)) expect(actions).toEqual(actionsInCheck(readFileSync(postgres, "utf8")));
  });

  it("keeps wire decisions and proposal tiers strict while accepting legacy action rule aliases", () => {
    expect(ApprovalDecisionSchema.options).toEqual(["approved", "denied"]);
    expect(ProposalStatusSchema.options).toEqual(["pending", "approved", "denied", "expired"]);
    for (const schema of [CloudApprovalDecisionSchema, CloudPolicyProposalDecisionSchema, CloudSettingProposalDecisionSchema]) {
      expect(schema.shape.status).toBe(ApprovalDecisionSchema);
    }
    expect(DetectedPaymentHealthSummarySchema.shape.state).toBe(VaultHealthStateSchema);
    expect(DetectedVaultHealthSummarySchema.shape.state).toBe(VaultHealthStateSchema);
    expect(PermissionTierSchema.parse("allow")).toBe("auto");
    expect(RequestPolicyChangeInputSchema.shape.requestedTier.safeParse("allow").success).toBe(false);
    expect(CloudPolicyProposalDecisionSchema.shape.decidedTier.safeParse("allow").success).toBe(false);
  });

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

  it("aligns internalPages default, securityConfig normalization, and deny-wins Site/Client resolution", () => {
    expect(defaults.internalPages).toBe("block");
    expect(normalizeSecurityConfig("allow")).toBe("ask");
    expect(normalizeSecurityConfig("ask")).toBe("ask");
    expect(normalizeSecurityConfig("block")).toBe("block");

    // Legacy stored securityConfig: "allow" parses cleanly as "ask" without crashing.
    const parsed = controlsSchema.parse({
      hub: { securityConfig: "allow" },
      node: {},
      profiles: {},
      sites: {
        "https://bank.example": {
          write: false,
          files: true,
          strictMode: true,
          agentSecretsSignIn: "block",
          autoLaunchBrowser: "ask",
          runInBackground: "off",
        },
      },
      clients: {
        "agent-1": {
          write: true,
          files: false,
          strictMode: false,
          agentSecretsSignIn: "allow",
          autoLaunchBrowser: "allow",
          runInBackground: "on",
        },
      },
      advanced: [],
      grants: [],
    });
    expect(parsed.hub.securityConfig).toBe("ask");

    const resolved = resolveControls(parsed, {
      profileId: "work",
      origin: "https://bank.example",
      clientId: "agent-1",
    });
    // Security & capability controls merge deny-wins across siblings.
    expect(resolved.write).toBe(false);
    expect(resolved.files).toBe(false);
    expect(resolved.strictMode).toBe(true);
    expect(resolved.agentSecretsSignIn).toBe("block");
    expect(resolved.autoLaunchBrowser).toBe("ask");
    expect(resolved.autoLaunch).toBe(false);
    // Non-security runtime preference tie-breaks deterministically to client.
    expect(resolved.runInBackground).toBe("on");
    expect(resolved.headlessMode).toBe(true);

    // Symmetry: swapping site and client yields identical security outcomes.
    const swapped = resolveControls(
      {
        ...parsed,
        sites: { "https://bank.example": parsed.clients!["agent-1"]! },
        clients: { "agent-1": parsed.sites!["https://bank.example"]! },
      },
      { profileId: "work", origin: "https://bank.example", clientId: "agent-1" },
    );
    expect(swapped.write).toBe(resolved.write);
    expect(swapped.files).toBe(resolved.files);
    expect(swapped.strictMode).toBe(resolved.strictMode);
    expect(swapped.agentSecretsSignIn).toBe(resolved.agentSecretsSignIn);
    expect(swapped.autoLaunchBrowser).toBe(resolved.autoLaunchBrowser);

    // Wildcard site override matches subdomain cleanly.
    const wildcardControls = controlsSchema.parse({
      hub: {},
      node: {},
      profiles: {},
      sites: { "https://*.corp.example": { write: false } },
      clients: { "agent-1": { write: true } },
      advanced: [],
      grants: [],
    });
    expect(
      resolveControls(wildcardControls, {
        origin: "https://app.corp.example",
        clientId: "agent-1",
      }).write,
    ).toBe(false);
  });

  it("validates generalized human-grade browser actions, popup/color_scheme options, vault pagination, and health summaries", () => {
    for (const actionType of [
      "double_click",
      "hover",
      "right_click",
      "drag",
      "wheel",
      "copy",
      "paste",
      "print_to_pdf",
    ] as const) {
      expect(InteractActionTypeSchema.safeParse(actionType).success).toBe(true);
      expect(InteractInputSchema.safeParse({ profileId: "work", type: actionType }).success).toBe(true);
    }

    expect(
      InteractInputSchema.safeParse({
        profileId: "work",
        type: "drag",
        x: 12.5,
        y: 24,
        toX: 300,
        toY: 450,
        button: "left",
        steps: 10,
        text: "Move card",
      }).success,
    ).toBe(true);
    expect(
      InteractInputSchema.safeParse({ profileId: "work", type: "click", x: -1, y: 10 }).success,
    ).toBe(false);
    expect(
      InteractInputSchema.safeParse({ profileId: "work", type: "click", x: 10_001, y: 10 }).success,
    ).toBe(false);
    expect(
      InteractInputSchema.safeParse({ profileId: "work", type: "drag", steps: 51 }).success,
    ).toBe(false);
    expect(
      InteractInputSchema.safeParse({
        profileId: "work",
        type: "hover",
        text: "a".repeat(241),
      }).success,
    ).toBe(false);

    expect(ScreenshotInputSchema.safeParse({ profileId: "work", popupIndex: 2 }).success).toBe(true);
    expect(ScreenshotInputSchema.safeParse({ profileId: "work", popupIndex: 17 }).success).toBe(false);

    expect(
      SetViewportInputSchema.safeParse({
        profileId: "work",
        popupIndex: 1,
        color_scheme: "dark",
      }).success,
    ).toBe(true);
    expect(
      SetViewportInputSchema.safeParse({
        profileId: "work",
        color_scheme: "sepia",
      }).success,
    ).toBe(false);

    expect(
      ListVaultAccountsInputSchema.safeParse({
        profileId: "work",
        origin: "https://example.com",
        includeFolderKeys: true,
        limit: 50,
        offset: 0,
      }).success,
    ).toBe(true);
    expect(
      ListVaultAccountsInputSchema.safeParse({
        profileId: "work",
        origin: "https://example.com",
        limit: 101,
      }).success,
    ).toBe(false);

    for (const action of [
      "submit",
      "upload_file",
      "capture_download",
      "cleanup_staged_file",
      "dialog",
      "double_click",
      "right_click",
      "drag",
      "print_to_pdf",
    ] as const) {
      expect(CloudActionTypeSchema.safeParse(action).success).toBe(true);
    }

    expect(
      DetectedVaultHealthSummarySchema.safeParse({
        id: "1password",
        state: "ready",
        configured: true,
        mappedCount: 3,
      }).success,
    ).toBe(true);
    expect(
      DetectedVaultHealthSummarySchema.safeParse({
        id: "1password",
        state: "ready",
        configured: true,
        secret: "never-allowed",
      }).success,
    ).toBe(false);
    expect(
      DetectedPaymentHealthSummarySchema.safeParse({
        id: "bitwarden",
        state: "locked",
        configured: true,
        cardCount: 2,
      }).success,
    ).toBe(true);
  });
});
