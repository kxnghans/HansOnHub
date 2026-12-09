import { describe, expect, test } from "bun:test";
import {
  sanitizeControlPlaneSnapshot,
  type RawControlPlaneSnapshotInput,
} from "../../../src/cloud/sanitizer";
import { CLOUD_TARGET_SUMMARY_MAX_CHARS } from "../../../src/contracts/cloud";
import { HansonError } from "../../../src/contracts/schemas";

describe("sanitizeControlPlaneSnapshot", () => {
  test("strips URL paths/queries, redacts secrets, drops forbidden fields, and enforces bounds", () => {
    const bearerSecret = "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature1234567890";
    const cookieSecret = "session_id=SUPER_SECRET_COOKIE_VALUE";
    const hsnToken = "hsn_live_secret_token_99887766";

    // Simulate local objects carrying extra sensitive fields that must never leave the node.
    const dirtyProfile = {
      id: "Default",
      name: `Work Profile cookie: ${cookieSecret}`,
      userDataDir: "C:\\Users\\kobby\\.hanson\\profiles\\default",
      cookies: cookieSecret,
      healthStatus: "authenticated" as const,
      lastHealthCheckAt: "2026-06-01T12:00:00Z",
    };

    const dirtyPolicy = {
      id: "pol_1",
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com:8443/billing/invoices?token=abc123#section",
      readAllowed: true,
      interactMode: "approve" as const,
      tokenHash: "deadbeefdeadbeefdeadbeefdeadbeef",
    };

    const longSummary =
      `Click Submit on https://portal.example.com/secret/checkout?card=4242 ` +
      `with ${bearerSecret} and ${hsnToken} ` +
      "x".repeat(260);

    const dirtyApproval = {
      id: "apr_1",
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com/forms/order?id=42",
      actionType: "submit" as const,
      targetHash: "hash_target_01",
      targetSummary: longSummary,
      status: "pending" as const,
      expiresAt: "2026-06-01T12:15:00Z",
      pageHtml: "<html><body>PRIVATE PAGE CONTENT</body></html>",
      screenshot: "data:image/png;base64,AAAA",
    };

    const dirtyAudit = {
      ts: "2026-06-01T12:05:00Z",
      clientId: "cli_1",
      profileId: "default",
      action: "interact",
      origin: "https://portal.example.com/private/path?secret=1",
      decision: "pending_approval" as const,
      reasonCode: "APPROVAL_REQUIRED",
      body: "RAW_PAGE_PAYLOAD",
    };

    const dirtySnapshot = {
      nodeId: "Node-Workstation",
      nodeName: `Dev Box ${hsnToken}`,
      platform: "win32",
      daemonVersion: "0.1.0",
      pairingTokenHash: "sha256_pairing_hash_should_be_dropped",
      profiles: [dirtyProfile],
      policies: [dirtyPolicy],
      approvals: [dirtyApproval],
      auditEvents: [dirtyAudit],
    } as unknown as RawControlPlaneSnapshotInput;

    const clean = sanitizeControlPlaneSnapshot(dirtySnapshot);
    const serialized = JSON.stringify(clean);

    expect(clean.nodeId).toBe("node-workstation");
    expect(clean.policies[0]?.origin).toBe("https://portal.example.com:8443");
    expect(clean.approvals[0]?.origin).toBe("https://portal.example.com");
    expect(clean.approvals[0]?.actionType).toBe("click");
    expect(clean.approvals[0]?.targetSummary.length).toBeLessThanOrEqual(
      CLOUD_TARGET_SUMMARY_MAX_CHARS
    );
    expect(clean.auditEvents[0]?.origin).toBe("https://portal.example.com");
    expect(clean.auditEvents[0]?.decision).toBe("deny");

    // Verify zero forbidden keys or secret payloads survive sanitization.
    for (const forbidden of [
      "pairingTokenHash",
      "tokenHash",
      "userDataDir",
      "pageHtml",
      "PRIVATE PAGE CONTENT",
      "RAW_PAGE_PAYLOAD",
      "screenshot",
      "SUPER_SECRET_COOKIE_VALUE",
      "eyJhbGciOiJIUzI1NiJ9",
      hsnToken,
      "/billing/invoices",
      "/secret/checkout",
      "card=4242",
      "token=abc123",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  test("rejects embedded URL credentials and non-HTTP schemes in policy or approval origins", () => {
    const baseInput: RawControlPlaneSnapshotInput = {
      nodeId: "node-1",
      nodeName: "Node 1",
      platform: "win32",
      daemonVersion: "0.1.0",
    };

    for (const badOrigin of [
      "https://admin:secret@portal.example.com",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ]) {
      let caught: unknown = null;
      try {
        sanitizeControlPlaneSnapshot({
          ...baseInput,
          policies: [
            {
              id: "pol_bad",
              clientId: "cli_1",
              profileId: "default",
              origin: badOrigin,
              readAllowed: true,
              interactMode: "deny",
            },
          ],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(HansonError);
      expect((caught as HansonError).code).toBe("VALIDATION_ERROR");
    }
  });
});
