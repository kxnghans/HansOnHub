import { describe, expect, test } from "bun:test";
import {
  buildPaginatedCloudSnapshots,
  buildSanitizedApprovals,
  buildSanitizedNodeClients,
  buildSanitizedPolicyChangeRequests,
  buildSanitizedSettingChangeRequests,
  sanitizeControlPlaneSnapshot,
  type RawControlPlaneSnapshotInput,
} from "../../../src/cloud/sanitizer";
import { CLOUD_APPROVAL_ACTION_SUMMARIES, CLOUD_TARGET_SUMMARY_MAX_CHARS } from "../../../src/contracts/cloud";
import { HansonError } from "../../../src/contracts/schemas";

describe("sanitizeControlPlaneSnapshot", () => {
  test("strips URL paths/queries, replaces raw approval selectors/hashes with fixed labels, preserves expiry and audit IDs", () => {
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
      lastHealthCheckAt: "2026-06-01T12:00:00+00:00",
    };

    const dirtyPolicy = {
      id: "pol_1",
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com:8443/billing/invoices?token=abc123#section",
      readAllowed: true,
      interactMode: "approve" as const,
      expiresAt: "2026-06-02T12:00:00+00:00",
      tokenHash: "deadbeefdeadbeefdeadbeefdeadbeef",
    };

    const sensitiveSummary =
      `click a[href="/accounts/alice@example.com/transfer"] ` +
      `with ${bearerSecret} and ${hsnToken} ` +
      "x".repeat(260);

    const dirtyApproval = {
      id: "apr_1",
      clientId: "cli_1",
      profileId: "default",
      origin: "https://portal.example.com/forms/order?id=42",
      actionType: "submit" as const,
      targetHash: "unkeyed_sha256_of_pin_1234",
      targetSummary: sensitiveSummary,
      status: "pending" as const,
      expiresAt: "2026-06-01T12:15:00+00:00",
      pageHtml: "<html><body>PRIVATE PAGE CONTENT</body></html>",
      screenshot: "data:image/png;base64,AAAA",
    };

    const dirtyAudit = {
      id: "aud_local_001",
      ts: "2026-06-01T12:05:00+00:00",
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
    expect(clean.profiles[0]?.lastHealthCheckAt).toBe("2026-06-01T12:00:00.000Z");
    expect(clean.policies[0]?.origin).toBe("https://portal.example.com:8443");
    expect(clean.policies[0]?.expiresAt).toBe("2026-06-02T12:00:00.000Z");
    expect(clean.approvals[0]?.origin).toBe("https://portal.example.com");
    expect(clean.approvals[0]?.actionType).toBe("submit");
    expect(clean.approvals[0]?.targetSummary).toBe(CLOUD_APPROVAL_ACTION_SUMMARIES.submit);
    expect(clean.approvals[0]?.targetSummary.length).toBeLessThanOrEqual(
      CLOUD_TARGET_SUMMARY_MAX_CHARS
    );
    expect(clean.auditEvents[0]?.localEventId).toBe("aud_local_001");
    expect(clean.auditEvents[0]?.origin).toBe("https://portal.example.com");
    expect(clean.auditEvents[0]?.decision).toBe("pending_approval");

    // Verify zero forbidden keys, action hashes, raw selectors, or secret payloads survive sanitization.
    for (const forbidden of [
      "pairingTokenHash",
      "tokenHash",
      "targetHash",
      "unkeyed_sha256_of_pin_1234",
      "alice@example.com",
      "/accounts/",
      "userDataDir",
      "pageHtml",
      "PRIVATE PAGE CONTENT",
      "RAW_PAGE_PAYLOAD",
      "screenshot",
      "SUPER_SECRET_COOKIE_VALUE",
      "eyJhbGciOiJIUzI1NiJ9",
      hsnToken,
      "/billing/invoices",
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

  test("excludes terminal approvals, policy proposals, and setting proposals older than 14 days at fixed boundary (HH-38 / HC-16)", () => {
    const fixedNowMs = Date.parse("2026-12-15T00:00:00.000Z");
    const dayMs = 86_400_000;
    const justInsideIso = new Date(fixedNowMs - 14 * dayMs + 1_000).toISOString();
    const exactBoundaryIso = new Date(fixedNowMs - 14 * dayMs).toISOString();
    const justOutsideIso = new Date(fixedNowMs - 14 * dayMs - 1_000).toISOString();

    const approvals = buildSanitizedApprovals(
      [
        {
          id: "apr_pending_old",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "pending",
          expiresAt: justOutsideIso,
        },
        {
          id: "apr_exact_boundary",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "expired",
          expiresAt: exactBoundaryIso,
        },
        {
          id: "apr_recent_denied",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "denied",
          expiresAt: justOutsideIso,
          decidedAt: justInsideIso,
        },
        {
          id: "apr_stale_expired",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "expired",
          expiresAt: justOutsideIso,
        },
        {
          id: "apr_stale_approved",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "approved",
          expiresAt: justInsideIso,
          decidedAt: justOutsideIso,
        },
      ],
      { nowMs: fixedNowMs }
    );

    expect(approvals.map((a) => a.id)).toEqual([
      "apr_pending_old",
      "apr_exact_boundary",
      "apr_recent_denied",
    ]);

    const pages = buildPaginatedCloudSnapshots({
      nodeId: "node-1",
      nodeName: "Node 1",
      platform: "linux",
      daemonVersion: "0.1.0",
      syncedAt: new Date(fixedNowMs).toISOString(),
      approvals: [
        {
          id: "apr_old_terminal",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "expired",
          expiresAt: justOutsideIso,
        },
        {
          id: "apr_keep",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "click",
          status: "expired",
          expiresAt: justInsideIso,
        },
      ],
    });
    expect(pages).toHaveLength(1);
    expect(pages[0]?.approvals.map((a) => a.id)).toEqual(["apr_keep"]);

    const policyRows = buildSanitizedPolicyChangeRequests(
      [
        {
          id: "pcr_pending",
          nodeId: "node-1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionCategory: null,
          requestedTier: "ask",
          reason: "Pending request",
          status: "pending",
          createdAt: justOutsideIso,
          expiresAt: justOutsideIso,
          decidedAt: null,
        },
        {
          id: "pcr_recent_expired",
          nodeId: "node-1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionCategory: "click",
          requestedTier: "auto",
          reason: "Within 14d",
          status: "expired",
          createdAt: justOutsideIso,
          expiresAt: justInsideIso,
          decidedAt: null,
        },
        {
          id: "pcr_stale_expired",
          nodeId: "node-1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionCategory: "click",
          requestedTier: "auto",
          reason: "Past 14d",
          status: "expired",
          createdAt: justOutsideIso,
          expiresAt: justOutsideIso,
          decidedAt: null,
        },
      ],
      "node-1",
      { nowMs: fixedNowMs }
    );
    expect(policyRows.map((row) => row.id)).toEqual(["pcr_pending", "pcr_recent_expired"]);

    const settingRows = buildSanitizedSettingChangeRequests(
      [
        {
          id: "scr_pending",
          clientId: "cli_1",
          setting: "keepAwake",
          profileId: null,
          requestedValue: true,
          reason: "Pending setting",
          status: "pending",
          createdAt: justOutsideIso,
          expiresAt: justOutsideIso,
          decidedAt: null,
        },
        {
          id: "scr_recent_expired",
          clientId: "cli_1",
          setting: "keepAwake",
          profileId: null,
          requestedValue: true,
          reason: "Within 14d",
          status: "expired",
          createdAt: justOutsideIso,
          expiresAt: exactBoundaryIso,
          decidedAt: null,
        },
        {
          id: "scr_stale_expired",
          clientId: "cli_1",
          setting: "keepAwake",
          profileId: null,
          requestedValue: true,
          reason: "Past 14d",
          status: "expired",
          createdAt: justOutsideIso,
          expiresAt: justOutsideIso,
          decidedAt: null,
        },
      ],
      "node-1",
      { nowMs: fixedNowMs }
    );
    expect(settingRows.map((row) => row.id)).toEqual(["scr_pending", "scr_recent_expired"]);
  });

  test("buildSanitizedNodeClients emits strictly safe metadata and drops token hashes/secrets (HC-15)", () => {
    const dirtyClient = {
      id: "cli_abc123",
      name: "Claude Desktop hsn_secret_token_99887766",
      scopeMode: "all_non_protected" as const,
      revokedAt: null,
      tokenHash: "deadbeef1234567890abcdef",
      token_hash: "deadbeef1234567890abcdef",
      tokenPrefix: "hsn_abc123",
      token: "hsn_plaintext_bearer_must_not_leak",
    };

    const sanitized = buildSanitizedNodeClients([dirtyClient], "Node-Main");
    expect(sanitized).toHaveLength(1);
    expect(Object.keys(sanitized[0] ?? {}).sort()).toEqual([
      "client_id",
      "name",
      "node_id",
      "revoked_at",
      "scope_mode",
    ]);
    expect(sanitized[0]?.node_id).toBe("node-main");
    expect(sanitized[0]?.client_id).toBe("cli_abc123");
    expect(sanitized[0]?.scope_mode).toBe("all_non_protected");
    expect(sanitized[0]?.revoked_at).toBeNull();

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("tokenHash");
    expect(serialized).not.toContain("token_hash");
    expect(serialized).not.toContain("deadbeef1234567890abcdef");
    expect(serialized).not.toContain("hsn_plaintext_bearer_must_not_leak");
    expect(serialized).not.toContain("hsn_secret_token_99887766");
  });

  test("preserves real CloudActionType values and sanitizes vault/payment health strictly", () => {
    const clean = sanitizeControlPlaneSnapshot({
      nodeId: "node-1",
      nodeName: "Node 1",
      platform: "darwin",
      daemonVersion: "0.2.0",
      approvals: [
        {
          id: "apr_upload",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "upload_file",
          status: "pending",
          expiresAt: "2026-12-30T00:00:00.000Z",
        },
        {
          id: "apr_dl",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "capture_download",
          status: "pending",
          expiresAt: "2026-12-30T00:00:00.000Z",
        },
        {
          id: "apr_legacy",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://example.com",
          actionType: "unknown_legacy_action" as unknown as "click",
          status: "pending",
          expiresAt: "2026-12-30T00:00:00.000Z",
        },
      ],
      detectedVaults: [
        {
          id: "bitwarden",
          label: "Bitwarden",
          installed: true,
          state: "ready",
          configured: true,
          mappedCount: 4,
          setupHint: "/Users/me/.secret/path",
        } as unknown as { id: string; label: string; installed: boolean; state: "ready"; configured: boolean; mappedCount: number },
      ],
      detectedPayments: [
        {
          id: "bitwarden",
          label: "Bitwarden Cards",
          installed: true,
          state: "ready",
          configured: true,
          cardCount: 2,
          setupHint: "secret-uuid-1234",
        } as unknown as { id: string; label: string; installed: boolean; state: "ready"; configured: boolean; cardCount: number },
      ],
    });

    expect(clean.approvals.map((a) => a.actionType)).toEqual([
      "upload_file",
      "capture_download",
      "click",
    ]);
    expect(clean.detectedVaults).toEqual([
      { id: "bitwarden", state: "ready", configured: true, mappedCount: 4 },
    ]);
    expect(clean.detectedPayments).toEqual([
      { id: "bitwarden", state: "ready", configured: true, cardCount: 2 },
    ]);
    const raw = JSON.stringify(clean);
    expect(raw).not.toContain("/Users/me/.secret/path");
    expect(raw).not.toContain("secret-uuid-1234");
  });
});
