import { describe, expect, it } from "bun:test";
import { agentAuthResponse, authOutcomeGuidance, authReadSteps, frictionSteps, verifiedVaultProviders } from "../../../src/server/mcp-recovery-guidance";
import type { AgentAuthBlockerPayload } from "../../../src/contracts";

describe("privacy-safe MCP recovery guidance", () => {
  const base = { challenge_id: "test", origin: "https://example.test", summary: "not copied",
    next_action: "not copied", takeover_url: "not copied" };
  function outcome(status: AgentAuthBlockerPayload["status"]): AgentAuthBlockerPayload {
    return { ...base, status };
  }

  it("limits provider output to verified, fixed categories", () => {
    expect(verifiedVaultProviders([
      { id: "infisical", label: "private label", installed: true, state: "ready", configured: true, verification: "verified" },
      { id: "private-custom-id", label: "sensitive label", installed: true, state: "ready", configured: true, verification: "verified", custom: true },
      { id: "bitwarden", label: "private label", installed: true, state: "ready", configured: true, verification: "unverified" },
    ])).toEqual(["infisical", "custom"]);
  });

  it("provides at most three ordered steps and excludes blocked vault lookup", () => {
    const hint = { connected: true, providers: ["infisical"], hasBoundLogin: true, folderKeyCount: 2 };
    const steps = authReadSteps(hint, true, true, true);
    expect(steps.length).toBe(3);
    expect(steps[0]).toContain("list_vault_accounts");
    expect(steps[1]).toContain("submit_otp");
    expect(steps[2]).toContain("takeoverUrl");
    expect(authReadSteps(hint, false, false, false).join()).not.toContain("list_vault_accounts");
  });

  it("distinguishes operator challenge types and never suggests CAPTCHA automation", () => {
    expect(authOutcomeGuidance(outcome("otp_required"), true).recommended_next_steps?.[0]).toContain("encrypted response");
    expect(authOutcomeGuidance(outcome("qr_required"), true).recommended_next_steps?.[0]).toContain("Portal");
    expect(authOutcomeGuidance(outcome("push_approval_required"), true).recommended_next_steps?.[0]).toContain("Portal");
    expect(authOutcomeGuidance(outcome("captcha_required"), true).recommended_next_steps).toEqual([
      "Hand the verification back to the operator via takeover_url.",
    ]);
    expect(authOutcomeGuidance(outcome("signed_in"), true)).toEqual({});
  });

  it("keeps QR links, push numbers and noncanonical options off the agent response", () => {
    const qr = agentAuthResponse({ ...outcome("qr_required"), qr_payload_url: "https://example.test/token/demo" }, true);
    expect(qr.qr_payload_url).toBeNull();
    const push = agentAuthResponse({
      ...outcome("push_approval_required"), challenge_number: "42", summary: "approve 42", next_action: "tap 42",
    }, true);
    expect(JSON.stringify(push)).not.toContain("42");
  });

  it("points to existing tools, without suggesting a retry after an unknown write", () => {
    expect(frictionSteps("BLOCKED_BY_OVERLAY")?.[0]).toContain("interact");
    expect(frictionSteps("TAB_OWNERSHIP_VIOLATION")?.[0]).toContain("manage_tabs");
    expect(frictionSteps("UNKNOWN_OUTCOME")?.[0]).toContain("read_daemon_logs");
    expect(frictionSteps("FORBIDDEN")).toBeUndefined();
  });

  it("guides headless_rejected sign_in blocks toward visible restart_profile or takeover", () => {
    const guidance = authOutcomeGuidance({ ...outcome("blocked"), headless_rejected: true }, true);
    expect(guidance.recommended_next_steps).toHaveLength(2);
    expect(guidance.recommended_next_steps?.[0]).toContain("restart_profile");
    expect(guidance.recommended_next_steps?.[1]).toContain("takeover_url");
  });
});
