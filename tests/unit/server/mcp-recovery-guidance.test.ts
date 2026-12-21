import { describe, expect, it } from "bun:test";
import type { Page } from "playwright-core";
import {
  activeChallengeSteps,
  agentAuthResponse,
  authOutcomeGuidance,
  authReadSteps,
  frictionSteps,
  verifiedVaultProviders,
} from "../../../src/server/mcp-recovery-guidance";
import {
  detectAndSurfaceActiveChallenge,
  SignInChallengeRegistry,
} from "../../../src/browser/local-login";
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

  it("guides agents cleanly for surfaced active challenges on navigate/read_page/interact", () => {
    const otpSteps = activeChallengeSteps({ id: "chg_1", kind: "otp", status: "otp_required" }, true, true);
    expect(otpSteps[0]).toContain("Portal");
    expect(otpSteps[0]).toContain("never ask for codes in chat");

    const pushSteps = activeChallengeSteps({ id: "chg_2", kind: "phone_push", status: "push_approval_required" }, true, true);
    expect(pushSteps[0]).toContain("Phone approval");
    expect(pushSteps[0]).toContain("read_page");

    const qrSteps = activeChallengeSteps({ id: "chg_3", kind: "qr_link", status: "qr_required" }, false, true);
    expect(qrSteps[0]).toContain("QR sign-in");
    expect(qrSteps[0]).toContain("never open raw QR payloads");
  });

  it("deduplicates repeated active OTP, push, and QR challenges per client/profile/origin/kind", () => {
    const registry = new SignInChallengeRegistry();
    const first = registry.create({
      clientId: "cli_1",
      profileId: "mac",
      origin: "https://accounts.google.com",
      kind: "phone_push",
      promptText: "Approve sign-in on your trusted device",
      challengeNumber: null,
    });
    const second = registry.create({
      clientId: "cli_1",
      profileId: "mac",
      origin: "https://accounts.google.com",
      kind: "phone_push",
      promptText: "Approve sign-in on your trusted device",
      challengeNumber: "42",
    });
    expect(second.challengeId).toBe(first.challengeId);
    expect(registry.listPending()).toHaveLength(1);
    expect(registry.get(first.challengeId)?.challengeNumber).toBe("42");
  });

  it("detectAndSurfaceActiveChallenge surfaces push/QR/OTP to Portal while keeping secret values off the agent summary", async () => {
    const registry = new SignInChallengeRegistry();
    const fakePushPage = {
      evaluate: async () => ({
        originMatches: true,
        blocker: "push_approval_required",
        qrRawPayload: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
        pushNumber: "87",
      }),
    } as unknown as Page;

    const pushSummary = await detectAndSurfaceActiveChallenge({
      page: fakePushPage,
      expectedOrigin: "https://accounts.google.com",
      clientId: "cli_1",
      profileId: "mac",
      challenges: registry,
    });
    expect(pushSummary).not.toBeNull();
    expect(pushSummary?.kind).toBe("phone_push");
    expect(pushSummary?.status).toBe("push_approval_required");
    expect(JSON.stringify(pushSummary)).not.toContain("87");
    expect(registry.get(pushSummary!.id)?.challengeNumber).toBe("87");

    const fakeQrPage = {
      evaluate: async () => ({
        originMatches: true,
        blocker: "qr_required",
        qrRawPayload: "https://discord.com/ra/secret-token-xyz",
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
      }),
    } as unknown as Page;

    const qrSummary = await detectAndSurfaceActiveChallenge({
      page: fakeQrPage,
      expectedOrigin: "https://discord.com",
      clientId: "cli_1",
      profileId: "mac",
      challenges: registry,
    });
    expect(qrSummary).not.toBeNull();
    expect(qrSummary?.kind).toBe("qr_link");
    expect(qrSummary?.status).toBe("qr_required");
    expect(JSON.stringify(qrSummary)).not.toContain("secret-token-xyz");
    expect(registry.get(qrSummary!.id)?.qrUrl).toBe("https://discord.com/ra/secret-token-xyz");
  });
});
