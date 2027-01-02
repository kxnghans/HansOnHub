import { describe, expect, it } from "bun:test";
import { SignInChallengeRegistry } from "../../../src/browser/local-login";
import { runtimeRespondAuthChallenge } from "../../../src/browser/runtime/vault-challenges";
import { awaitDualSurfaceAnswer } from "../../../src/server/mcp-tools/vault-payment/verification-dual-surface";

const scope = { clientId: "client-a", profileId: "profile-a", origin: "https://shop.example.test" };

function setup(kind: "phone_push" | "otp" = "phone_push") {
  const registry = new SignInChallengeRegistry();
  const challenge = registry.create({
    ...scope, kind, portalKind: kind, deliverySurface: kind === "otp" ? "portal_only" : "dual",
  });
  const host = { authChallenges: registry } as never;
  const browser = {
    respondAuthChallenge: (id: string, payload: Record<string, unknown>) => runtimeRespondAuthChallenge(host, id, payload),
    getAuthChallengeResolution: (id: string) => registry.getResolution(id),
  };
  let prompts = 0;
  let aborted = false;
  let answer: (value: unknown) => void = () => {};
  const session = {
    getClientCapabilities: () => ({ elicitation: {} }),
    elicitInput: (_params: unknown, options: { signal: AbortSignal }) => {
      prompts += 1;
      return new Promise((resolve, reject) => {
        answer = resolve;
        options.signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true });
      });
    },
  } as never;
  const run = () => awaitDualSurfaceAnswer({
    session, browser: browser as never, clientId: scope.clientId, profileId: scope.profileId,
    challengeId: challenge.challengeId, kind: "phone_push", origin: scope.origin,
    signal: new AbortController().signal, waitMs: 2_000, pollMs: 10,
  });
  return {
    registry, challenge, browser, run,
    answerChat: (decision: string) => answer({ action: "accept", content: { decision } }),
    state: () => ({ prompts, aborted }),
  };
}

describe("request_verification dual surface: first answer wins", () => {
  it("a chat confirmation settles the challenge and a later Portal answer is not re-applied", async () => {
    const t = setup();
    const pending = t.run();
    await Bun.sleep(20);
    t.answerChat("Confirm");
    expect(await pending).toEqual({ resolution: "approved", resolvedBySurface: "chat" });
    expect(t.registry.get(t.challenge.challengeId)).toBeNull();
    expect(await t.browser.respondAuthChallenge(t.challenge.challengeId, { action: "deny", expectedClientId: scope.clientId }))
      .toMatchObject({ ok: true, alreadyResolved: true, resolvedBySurface: "chat" });
    expect(t.registry.getResolution(t.challenge.challengeId)?.state).toBe("consumed");
  });

  it("a Portal answer wins, withdraws the chat prompt, and is reported as portal", async () => {
    const t = setup();
    const pending = t.run();
    await Bun.sleep(20);
    expect(t.state().prompts).toBe(1);
    await t.browser.respondAuthChallenge(t.challenge.challengeId, { action: "approve", expectedClientId: scope.clientId });
    expect(await pending).toEqual({ resolution: "approved", resolvedBySurface: "portal" });
    expect(t.state().aborted).toBe(true);
  });

  it("chat Cancel dismisses on both surfaces; a failed chat channel leaves the Portal card live", async () => {
    const dismissed = setup();
    const pending = dismissed.run();
    await Bun.sleep(20);
    dismissed.answerChat("Cancel");
    expect(await pending).toEqual({ resolution: "dismissed", resolvedBySurface: "chat" });

    const broken = setup();
    const result = await awaitDualSurfaceAnswer({
      session: { getClientCapabilities: () => ({ elicitation: {} }), elicitInput: async () => { throw new Error("no channel"); } } as never,
      browser: broken.browser as never, clientId: scope.clientId, profileId: scope.profileId,
      challengeId: broken.challenge.challengeId, kind: "phone_push", origin: scope.origin,
      signal: new AbortController().signal, waitMs: 2_000, pollMs: 10,
    });
    expect(result).toEqual({ resolution: "pending" });
    expect(broken.registry.get(broken.challenge.challengeId)?.status).toBe("pending");
  });

  it("binds answers to the owning client and never accepts sensitive kinds from chat", async () => {
    const t = setup();
    expect(await t.browser.respondAuthChallenge(t.challenge.challengeId, {
      action: "approve", resolvedBySurface: "chat", expectedClientId: "other-client",
    })).toMatchObject({ ok: false, status: "client_mismatch" });
    expect(t.registry.get(t.challenge.challengeId)?.status).toBe("pending");

    const otp = setup("otp");
    expect(await otp.browser.respondAuthChallenge(otp.challenge.challengeId, {
      action: "approve", resolvedBySurface: "chat", expectedClientId: scope.clientId,
    })).toMatchObject({ ok: false, status: "portal_only_required" });
  });

  it("rejects answers to expired or revoked dual-surface challenges instead of reporting already_resolved", async () => {
    const registry = new SignInChallengeRegistry();
    const expired = registry.create({
      ...scope, kind: "phone_push", portalKind: "phone_push", deliverySurface: "dual", ttlMs: 15,
    });
    await Bun.sleep(25);
    const host = { authChallenges: registry } as never;
    expect(registry.resolveDualSurface(expired.challengeId, "chat", "approve")).toEqual({
      ok: false, alreadyResolved: false, status: "expired",
    });
    expect(await runtimeRespondAuthChallenge(host, expired.challengeId, {
      action: "approve", resolvedBySurface: "portal", expectedClientId: scope.clientId,
    })).toMatchObject({ ok: false, status: "expired" });

    const revoked = registry.create({
      ...scope, kind: "phone_push", portalKind: "phone_push", deliverySurface: "dual",
    });
    registry.revokeByClient(scope.clientId);
    expect(registry.resolveDualSurface(revoked.challengeId, "portal", "approve")).toEqual({
      ok: false, alreadyResolved: false, status: "not_found",
    });
    expect(await runtimeRespondAuthChallenge(host, revoked.challengeId, {
      action: "approve", resolvedBySurface: "chat", expectedClientId: scope.clientId,
    })).toMatchObject({ ok: false, status: "not_found" });
  });

  it("hides already_resolved metadata on client mismatch and keeps Portal live if chat submission throws", async () => {
    const t = setup();
    await t.browser.respondAuthChallenge(t.challenge.challengeId, {
      action: "approve", resolvedBySurface: "portal", expectedClientId: scope.clientId,
    });
    expect(await t.browser.respondAuthChallenge(t.challenge.challengeId, {
      action: "approve", resolvedBySurface: "chat", expectedClientId: "other-client",
    })).toEqual({ ok: false, status: "not_found", challengeId: t.challenge.challengeId });

    const failing = setup();
    const pending = awaitDualSurfaceAnswer({
      session: {
        getClientCapabilities: () => ({ elicitation: {} }),
        elicitInput: async () => ({ action: "accept", content: { decision: "Confirm" } }),
      } as never,
      browser: {
        respondAuthChallenge: async () => { throw new Error("transient failure"); },
        getAuthChallengeResolution: (id: string) => failing.registry.getResolution(id),
      } as never,
      clientId: scope.clientId,
      profileId: scope.profileId,
      challengeId: failing.challenge.challengeId,
      kind: "phone_push",
      origin: scope.origin,
      signal: new AbortController().signal,
      waitMs: 500,
      pollMs: 10,
    });
    expect(await pending).toEqual({ resolution: "pending" });
    expect(failing.registry.get(failing.challenge.challengeId)?.status).toBe("pending");
  });
});
