import { describe, expect, test } from "bun:test";
import {
  classifyTakeoverBarrier,
  classifyTakeoverBarrierError,
  detectTakeoverBarrier,
  TAKEOVER_BANDWIDTH_PRESETS,
  TakeoverSessionManager,
} from "../../../src/browser/takeover-session";
import {
  ChallengeE2eeBox,
  encryptBoundChallengePayload,
  encryptWithChallengePublicKey,
} from "../../../src/crypto/challenge-e2ee";
import { HansonError } from "../../../src/contracts";

function createMockTakeoverPage(options?: { url?: string; bodyText?: string; hasWebAuthnInput?: boolean }) {
  let screencastHandler: ((payload: { data: string; sessionId: number }) => void) | null = null;
  let screenshots = 0;
  const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const makeCdp = () => ({
    on: (event: string, cb: (payload: { data: string; sessionId: number }) => void) => {
      if (event === "Page.screencastFrame") screencastHandler = cb;
    },
    detach: async () => {},
    send: async (method: string, params?: Record<string, unknown>) => {
      cdpCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        screenshots += 1;
        return { data: `frame-${screenshots}` };
      }
      return {};
    },
  });

  const cdp = makeCdp();
  const page = {
    isClosed: () => false,
    once: () => {},
    off: () => {},
    url: () => options?.url ?? "https://example.com/login",
    title: async () => "Sign in",
    viewportSize: () => ({ width: 1280, height: 800 }),
    evaluate: async () => ({
      text: options?.bodyText ?? "",
      url: options?.url ?? "https://example.com/login",
      hasWebAuthnInput: Boolean(options?.hasWebAuthnInput),
    }),
    context: () => ({ newCDPSession: async () => makeCdp() }),
  };

  return {
    page,
    cdp,
    cdpCalls,
    emitFrame: (data: string, sessionId: number) => screencastHandler?.({ data, sessionId }),
  };
}

describe("PA-06 TakeoverSessionManager — exclusivity, suspension, reconnect & handback", () => {
  test("enforces exclusive expiring operator lock and suspends agent operations with TAKEOVER_ACTIVE", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();

    const started = await manager.start("work", mock.page as never, {
      operatorId: "phone-1",
      idleTimeoutMs: 60_000,
    });
    expect(started.lockId).toBeDefined();
    expect(started.resumeToken).toBeDefined();
    expect(manager.getActiveLock("work")?.operatorId).toBe("phone-1");

    // Agent operations are suspended while takeover lock is active.
    let agentErr: unknown = null;
    try {
      manager.assertNotUnderTakeover("work", "navigate");
    } catch (err) {
      agentErr = err;
    }
    expect(agentErr).toBeInstanceOf(HansonError);
    expect((agentErr as HansonError).code).toBe("PROFILE_PAUSED");
    expect((agentErr as HansonError).details?.reasonCode).toBe("TAKEOVER_ACTIVE");

    // A second operator cannot hijack the active takeover lock without forceTakeover.
    let hijackErr: unknown = null;
    try {
      await manager.start("work", mock.page as never, { operatorId: "laptop-2" });
    } catch (err) {
      hijackErr = err;
    }
    expect(hijackErr).toBeInstanceOf(HansonError);
    expect((hijackErr as HansonError).details?.reasonCode).toBe("TAKEOVER_ACTIVE");

    // Wrong operator/token cannot hand back control.
    await expect(
      manager.resumeAfterTakeover("work", { operatorId: "laptop-2" }),
    ).rejects.toThrow(/Only the active takeover operator/);
    await expect(
      manager.resumeAfterTakeover("work", { resumeToken: "bad-token" }),
    ).rejects.toThrow(/Invalid takeover resume token/);

    // Explicit handback with valid token releases lock cleanly.
    const resumed = await manager.resumeAfterTakeover("work", {
      operatorId: "phone-1",
      resumeToken: started.resumeToken,
    });
    expect(resumed.released).toBe(true);
    expect(resumed.hadActiveSession).toBe(true);
    expect(manager.getActiveLock("work")).toBeNull();
    expect(() => manager.assertNotUnderTakeover("work", "navigate")).not.toThrow();
  });

  test("supports resilient mobile network-switch reconnection without losing tab or lock", async () => {
    const mock = createMockTakeoverPage({ url: "https://app.example.com/2fa" });
    const manager = new TakeoverSessionManager();

    const started = await manager.start("work", mock.page as never, {
      operatorId: "phone-wifi",
      bandwidthProfile: "high",
    });
    const token = started.resumeToken!;

    // Bad resume token is rejected without dropping the lock.
    await expect(manager.reconnect("work", "forged-token")).rejects.toThrow(/Invalid takeover resume token/);
    expect(manager.getActiveLock("work")?.lockId).toBe(started.lockId);

    // Valid reconnect after switching Wi-Fi -> cellular keeps lockId and adapts quality.
    const reconnected = await manager.reconnect("work", token, { bandwidthProfile: "cellular" });
    expect(reconnected.reconnected).toBe(true);
    expect(reconnected.lockId).toBe(started.lockId!);
    expect(reconnected.reconnectCount).toBe(1);
    expect(reconnected.bandwidthProfile).toBe("cellular");
    expect(reconnected.frame?.url).toBe("https://app.example.com/2fa");

    await manager.stopAll();
  });

  test("throttles screencast listener fanout on mobile presets while immediately ACKing every CDP frame", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const received: string[] = [];

    await manager.start("work", mock.page as never, { bandwidthProfile: "cellular" });
    manager.subscribe("work", (frame) => received.push(frame.base64));

    const startCall = mock.cdpCalls.find((c) => c.method === "Page.startScreencast");
    expect(startCall?.params?.quality).toBe(TAKEOVER_BANDWIDTH_PRESETS.cellular.quality);
    expect(startCall?.params?.everyNthFrame).toBe(TAKEOVER_BANDWIDTH_PRESETS.cellular.everyNthFrame);

    // Emit 3 rapid frames; only the first fans out immediately, all 3 get ACKed.
    mock.emitFrame("a", 1);
    mock.emitFrame("b", 2);
    mock.emitFrame("c", 3);

    expect(received).toEqual(["a"]);
    const acks = mock.cdpCalls.filter((c) => c.method === "Page.screencastFrameAck");
    expect(acks.length).toBe(3);

    // Dynamic bandwidth update restarts screencast with new preset without dropping the lock.
    const lockIdBefore = manager.getActiveLock("work")?.lockId;
    const preset = await manager.setBandwidthProfile("work", "low");
    expect(preset.quality).toBe(TAKEOVER_BANDWIDTH_PRESETS.low.quality);
    expect(manager.getActiveLock("work")?.lockId).toBe(lockIdBefore);

    await manager.stopAll();
  });
});

describe("PA-06 hardware key & OS-native barrier classification", () => {
  test("classifies hardware keys, passkeys, biometrics, and OS native prompts with actionable guidance", async () => {
    const key = classifyTakeoverBarrier({ text: "Insert your YubiKey security key and tap it." });
    expect(key?.barrierKind).toBe("hardware_key");
    expect(key?.remoteCompletable).toBe(false);
    expect(key?.guidance.length).toBeGreaterThan(0);

    const err = classifyTakeoverBarrierError(key!);
    expect(err.code).toBe("FORBIDDEN");
    expect(err.details?.reasonCode).toBe("REMOTE_BARRIER_UNSUPPORTED");
    expect(err.details?.barrierKind).toBe("hardware_key");

    expect(classifyTakeoverBarrier({ text: "Verify with Touch ID to continue" })?.barrierKind).toBe("os_biometric");
    expect(classifyTakeoverBarrier({ text: "Sign in with a passkey" })?.barrierKind).toBe("passkey");
    expect(classifyTakeoverBarrier({ text: "Select a certificate to authenticate" })?.barrierKind).toBe("os_native_dialog");
    expect(classifyTakeoverBarrier({ text: "Enter your email and password" })).toBeNull();

    const mock = createMockTakeoverPage({ hasWebAuthnInput: true, bodyText: "Continue" });
    const detected = await detectTakeoverBarrier(mock.page as never);
    expect(detected?.barrierKind).toBe("passkey");
  });
});

describe("PA-06 E2EE bound envelope & takeover input verification", () => {
  test("binds compact JWE takeover input to key ID, profileId, sessionId, and expiry", async () => {
    const box = new ChallengeE2eeBox();
    const pub = await box.getPublicKeyJwk();
    const kid = await box.getKeyId();
    expect(pub.kid).toBe(kid);

    const sealed = await encryptBoundChallengePayload(pub, "948271", {
      profileId: "work",
      sessionId: "tkl_123",
      ttlMs: 30_000,
    });

    expect(
      await box.decryptBoundChallengePayload(sealed, { profileId: "work", sessionId: "tkl_123" }),
    ).toBe("948271");
    // Profile / session mismatch rejected.
    expect(
      await box.decryptBoundChallengePayload(sealed, { profileId: "personal", sessionId: "tkl_123" }),
    ).toBeNull();
    expect(
      await box.decryptBoundChallengePayload(sealed, { profileId: "work", sessionId: "tkl_other" }),
    ).toBeNull();
    // Expired envelope rejected.
    expect(
      await box.decryptBoundChallengePayload(sealed, {
        profileId: "work",
        sessionId: "tkl_123",
        nowMs: Date.now() + 60_000,
      }),
    ).toBeNull();

    // Key rotation invalidates previously sealed envelopes.
    await box.rotateKeyPair();
    expect(
      await box.decryptBoundChallengePayload(sealed, { profileId: "work", sessionId: "tkl_123" }),
    ).toBeNull();
  });

  test("dispatches verified E2EE input via Input.insertText and rejects tampered or cross-profile payloads", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const box = new ChallengeE2eeBox();
    const pub = await box.getPublicKeyJwk();

    const started = await manager.start("work", mock.page as never, { operatorId: "phone-1" });
    const sealed = await encryptBoundChallengePayload(pub, "s3cr3t-otp", {
      profileId: "work",
      sessionId: started.lockId!,
    });

    await manager.dispatchEncryptedInput("work", sealed, box, { settleMs: 0, requireBound: true });
    const insertCall = mock.cdpCalls.find((c) => c.method === "Input.insertText");
    expect(insertCall?.params?.text).toBe("s3cr3t-otp");

    // Legacy envelope rejected when requireBound is true, accepted otherwise.
    const legacy = await encryptWithChallengePublicKey(pub, "123456");
    await expect(
      manager.dispatchEncryptedInput("work", legacy, box, { settleMs: 0, requireBound: true }),
    ).rejects.toThrow(/integrity or binding verification/);

    const wrongProfile = await encryptBoundChallengePayload(pub, "999999", {
      profileId: "other-profile",
      sessionId: started.lockId!,
    });
    await expect(
      manager.dispatchEncryptedInput("work", wrongProfile, box, { settleMs: 0 }),
    ).rejects.toThrow(/integrity or binding verification/);

    await manager.stopAll();
  });
});
