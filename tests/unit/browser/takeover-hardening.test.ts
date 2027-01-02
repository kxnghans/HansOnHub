import { constants as cryptoConstants, publicEncrypt } from "node:crypto";
import { CompactEncrypt, importSPKI } from "jose";
import { describe, expect, test } from "bun:test";
import {
  classifyTakeoverBarrier,
  classifyTakeoverBarrierError,
  detectTakeoverBarrier,
  sanitizeTakeoverStreamUrl,
  snapshotToStreamPacket,
  TAKEOVER_BANDWIDTH_PRESETS,
  TakeoverSessionManager,
} from "../../../src/browser/takeover-session";
import { decodeTakeoverStreamPacket } from "../../../packages/contracts/src/relay-protocol";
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
    expect((agentErr as HansonError).details?.lockId).toBeUndefined();

    // A second operator cannot hijack the active takeover lock without forceTakeover.
    let hijackErr: unknown = null;
    try {
      await manager.start("work", mock.page as never, { operatorId: "laptop-2" });
    } catch (err) {
      hijackErr = err;
    }
    expect(hijackErr).toBeInstanceOf(HansonError);
    expect((hijackErr as HansonError).details?.reasonCode).toBe("TAKEOVER_ACTIVE");
    expect((hijackErr as HansonError).details?.lockId).toBeUndefined();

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

  test("keeps the final paced repaint, dedupes idle frames and avoids rapid-input screenshots on live streams", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const received: string[] = [];
    try {
      const started = await manager.start("work", mock.page as never, {
        bandwidthProfile: "cellular", minFrameIntervalMs: 25,
        viewport: { width: 1440, height: 960, deviceScaleFactor: 2 },
      });
      const capture = mock.cdpCalls.find(c => c.method === "Page.startScreencast");
      expect(capture?.params).toMatchObject({
        maxWidth: TAKEOVER_BANDWIDTH_PRESETS.cellular.maxWidth,
        maxHeight: TAKEOVER_BANDWIDTH_PRESETS.cellular.maxHeight,
      });
      expect([started.width, started.height]).toEqual([1440, 960]);
      const unsub = manager.subscribe("work", frame => received.push(frame.base64), { emitLatest: true });
      mock.emitFrame("first", 1);
      mock.emitFrame("obsolete", 2);
      await manager.dispatchInput("work", { type: "move", x: 1, y: 2, buttons: 0 });
      mock.emitFrame("last", 3);
      expect(received).toEqual([started.base64, "first"]);
      await Bun.sleep(60);
      expect(received).toEqual([started.base64, "first", "last"]);
      await manager.dispatchInput("work", { type: "type", text: "x" });
      await manager.dispatchInput("work", { type: "scroll", x: 1, y: 2, deltaX: 0, deltaY: 45 });
      mock.emitFrame("last", 4);
      mock.emitFrame("last", 5);
      await Bun.sleep(60);
      expect(received).toHaveLength(3);
      expect(mock.cdpCalls.filter(c => c.method === "Page.captureScreenshot")).toHaveLength(1);
      unsub();
      const fallback = await manager.dispatchInput("work", { type: "type", text: "y" }, { settleMs: 0 });
      expect(fallback?.base64).toBe("frame-2");
    } finally {
      await manager.stopAll();
    }
  });

  test("interrupts interpolated motion at handback, even after immediate reacquisition", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    try {
      await manager.start("work", mock.page as never);
      const scroll = manager.dispatchInput("work", { type: "scroll", x: 30, y: 50, deltaX: 0, deltaY: 300 });
      await Bun.sleep(0);
      const steps = () => mock.cdpCalls.filter(c => c.params?.type === "mouseWheel").length;
      expect(steps()).toBe(1);
      manager.setMode("work", "watch");
      manager.setMode("work", "control");
      await scroll;
      expect(steps()).toBe(1);
    } finally {
      await manager.stopAll();
    }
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
    // Conditional WebAuthn mediation on an editable email/username input (e.g. Google Sign-In) is not a blocking barrier.
    expect(
      classifyTakeoverBarrier({ text: "Sign in", hasWebAuthnInput: true, hasEditableCredentialInput: true }),
    ).toBeNull();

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

  test("exposes session publicKeyPem, decrypts RSA-OAEP sealed_input, and skips unchanged frames (HH-54, Opt #1)", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();

    const started = await manager.start("work", mock.page as never, { operatorId: "portal-1" });
    expect(started.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(manager.getPublicKeyPem("work")).toBe(started.publicKeyPem ?? null);
    expect(started.frameHash).toBeTruthy();
    expect(started.frameRevision).toBe(1);

    // Unchanged frame request returns unchanged:true with zero base64 payload.
    const unchanged = await manager.getLatestFrame("work", { ifNoneMatch: started.frameHash });
    expect(unchanged).toMatchObject({
      unchanged: true,
      frameHash: started.frameHash,
      frameRevision: 1,
      viewportWidth: started.width,
      viewportHeight: started.height,
    });
    expect("base64" in (unchanged as object)).toBe(false);

    // Full frame request (no ifNoneMatch) still includes base64 and publicKeyPem.
    const full = await manager.getLatestFrame("work");
    expect(full?.base64).toBe(started.base64);
    expect(full?.publicKeyPem).toBe(started.publicKeyPem);

    // Seal keyboard text with session RSA-OAEP public key and dispatch via sealed_input.
    const ciphertext = publicEncrypt(
      {
        key: started.publicKeyPem!,
        padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from("sealed-passphrase-42", "utf8"),
    ).toString("base64");

    await manager.dispatchInput("work", { type: "sealed_input", ciphertext }, { settleMs: 0 });
    const insertCall = mock.cdpCalls.find((c) => c.method === "Input.insertText");
    expect(insertCall?.params?.text).toBe("sealed-passphrase-42");

    // Structured sealed key event also works.
    const sealedKey = publicEncrypt(
      {
        key: started.publicKeyPem!,
        padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(JSON.stringify({ type: "key", key: "Enter" }), "utf8"),
    ).toString("base64");
    await manager.dispatchInput("work", { type: "sealed_input", ciphertext: sealedKey }, { settleMs: 0 });
    const keyCall = mock.cdpCalls.find((c) => c.method === "Input.dispatchKeyEvent");
    expect(keyCall?.params?.key).toBe("Enter");

    await manager.stopAll();
    expect(manager.getPublicKeyPem("work")).toBeNull();
  });

  test("pauses CDP screencast and releases latestFrame when idle, then resumes on next frame or input call", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager({ screencastIdlePauseMs: 120 });
    const received: string[] = [];

    const started = await manager.start("work", mock.page as never, {
      operatorId: "mobile-1",
      screencastIdlePauseMs: 120,
    });
    expect(started.base64).toBeTruthy();
    manager.subscribe("work", (frame) => received.push(frame.base64));

    const countMethod = (method: string) => mock.cdpCalls.filter((c) => c.method === method).length;
    expect(countMethod("Page.startScreencast")).toBe(1);
    expect(countMethod("Page.stopScreencast")).toBe(0);

    // Wait past idle pause threshold; emitting a frame should pause screencast and drop frame fanout.
    await Bun.sleep(150);
    mock.emitFrame("stale-idle-frame", 10);
    expect(countMethod("Page.stopScreencast")).toBe(1);
    expect(received).toEqual([]);

    // Next getLatestFrame transparently restarts screencast and captures a fresh frame.
    const resumedFrame = await manager.getLatestFrame("work");
    expect(countMethod("Page.startScreencast")).toBe(2);
    expect(resumedFrame?.base64).toBeTruthy();

    // Pause again, then confirm dispatchInput also transparently resumes screencast.
    await Bun.sleep(150);
    mock.emitFrame("stale-idle-frame-2", 11);
    expect(countMethod("Page.stopScreencast")).toBe(2);
    expect(received).toEqual([]);

    await manager.dispatchInput("work", { type: "click", x: 10, y: 20, button: "left", clickCount: 1 }, { settleMs: 0 });
    expect(countMethod("Page.startScreencast")).toBe(3);

    await manager.stopAll();
  });

  test("round-trips 190B PEM RSA-OAEP, 250B PEM JWE, and bound JWK JWE through dispatchSealedInput with e2eeBox present", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const e2eeBox = new ChallengeE2eeBox();
    const pubJwk = await e2eeBox.getPublicKeyJwk();

    const started = await manager.start("work", mock.page as never, { operatorId: "portal-1" });
    const insertedTexts = () =>
      mock.cdpCalls.filter((c) => c.method === "Input.insertText").map((c) => c.params?.text);

    // 1. 190-byte PEM RSA-OAEP
    const payload190 = "A".repeat(190);
    const cipher190 = publicEncrypt(
      {
        key: started.publicKeyPem!,
        padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(payload190, "utf8"),
    ).toString("base64");
    await manager.dispatchSealedInput("work", cipher190, { settleMs: 0, e2eeBox });
    expect(insertedTexts()[0]).toBe(payload190);

    // 2. 250-byte PEM JWE (with e2eeBox ALSO present — must decrypt via session.privateKey!)
    const payload250 = "B".repeat(250);
    const spkiKey = await importSPKI(started.publicKeyPem!, "RSA-OAEP-256");
    const pemJwe = await new CompactEncrypt(
      new TextEncoder().encode(
        JSON.stringify({
          payload: payload250,
          profileId: "work",
          sessionId: started.lockId!,
          exp: Date.now() + 60_000,
        }),
      ),
    )
      .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM", typ: "hansonhub-takeover-input-v1" })
      .encrypt(spkiKey);
    await manager.dispatchSealedInput("work", pemJwe, { settleMs: 0, e2eeBox });
    expect(insertedTexts()[1]).toBe(payload250);

    // 3. Bound JWK JWE encrypted to e2eeBox (falls back cleanly when session.privateKey fails)
    const payloadJwk = "C".repeat(220);
    const jwkJwe = await encryptBoundChallengePayload(pubJwk, payloadJwk, {
      profileId: "work",
      sessionId: started.lockId!,
    });
    await manager.dispatchSealedInput("work", jwkJwe, { settleMs: 0, e2eeBox });
    expect(insertedTexts()[2]).toBe(payloadJwk);

    // 4. Invalid / wrong-profile PEM JWE fails cleanly with E2EE_INPUT_INVALID
    const badPemJwe = await new CompactEncrypt(
      new TextEncoder().encode(
        JSON.stringify({
          payload: "wrong-profile",
          profileId: "other-profile",
          sessionId: started.lockId!,
          exp: Date.now() + 60_000,
        }),
      ),
    )
      .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM", typ: "hansonhub-takeover-input-v1" })
      .encrypt(spkiKey);
    await expect(
      manager.dispatchSealedInput("work", badPemJwe, { settleMs: 0, e2eeBox }),
    ).rejects.toMatchObject({ details: { reasonCode: "E2EE_INPUT_INVALID" } });

    await manager.stopAll();
  });

  test("timer-driven idle pause stops screencast on a static page with zero frames, and failed resize restart retries on next poll", async () => {
    let failNextStartScreencast = false;
    const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const page = {
      isClosed: () => false,
      once: () => {},
      off: () => {},
      url: () => "https://example.com/static",
      title: async () => "Static Page",
      viewportSize: () => ({ width: 1280, height: 800 }),
      evaluate: async () => ({ text: "", url: "https://example.com/static", hasWebAuthnInput: false }),
      context: () => ({
        newCDPSession: async () => ({
          on: () => {},
          detach: async () => {},
          send: async (method: string, params?: Record<string, unknown>) => {
            cdpCalls.push({ method, params });
            if (method === "Page.startScreencast" && failNextStartScreencast) {
              failNextStartScreencast = false;
              throw new Error("transient CDP error");
            }
            if (method === "Page.captureScreenshot") {
              return { data: "static-jpeg" };
            }
            return {};
          },
        }),
      }),
    };

    const countMethod = (method: string) => cdpCalls.filter((c) => c.method === method).length;
    const manager = new TakeoverSessionManager({ screencastIdlePauseMs: 120 });

    await manager.start("work", page as never, {
      operatorId: "mobile-1",
      screencastIdlePauseMs: 120,
    });
    expect(countMethod("Page.startScreencast")).toBe(1);
    expect(countMethod("Page.stopScreencast")).toBe(0);

    // (a) Wait past idle timer with ZERO screencast frames emitted: timer fires Page.stopScreencast!
    await Bun.sleep(180);
    expect(countMethod("Page.stopScreencast")).toBe(1);

    // Poll wakes screencast back up.
    await manager.getLatestFrame("work");
    expect(countMethod("Page.startScreencast")).toBe(2);

    // (b) Fail Page.startScreencast during resize -> leaves screencastPaused=true and retries on next poll.
    failNextStartScreencast = true;
    await manager.dispatchInput(
      "work",
      { type: "resize", width: 800, height: 600, deviceScaleFactor: 2, isMobile: true },
      { settleMs: 0 },
    );
    expect(countMethod("Page.startScreencast")).toBe(3);

    // Next getLatestFrame must retry Page.startScreencast cleanly.
    await manager.getLatestFrame("work");
    expect(countMethod("Page.startScreencast")).toBe(4);

    await manager.stopAll();
  });

  test("dispatches trackpad mouse_down, drag move with buttons bitmask, mouse_up, and right-click via CDP", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, { operatorId: "mobile-trackpad" });

    await manager.dispatchInput("work", { type: "mouse_down", x: 120, y: 240, button: "left" }, { settleMs: 0 });
    await manager.dispatchInput("work", { type: "move", x: 260, y: 240, buttons: 1 }, { settleMs: 0 });
    await manager.dispatchInput("work", { type: "mouse_up", x: 260, y: 240, button: "left" }, { settleMs: 0 });
    await manager.dispatchInput("work", { type: "click", x: 260, y: 240, button: "right", clickCount: 1 }, { settleMs: 0 });

    const mouseCalls = mock.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent").map((c) => c.params);
    expect(mouseCalls).toEqual([
      { type: "mouseMoved", x: 120, y: 240 },
      { type: "mousePressed", x: 120, y: 240, button: "left", buttons: 1, clickCount: 1 },
      { type: "mouseMoved", x: 260, y: 240, buttons: 1, button: "left" },
      { type: "mouseReleased", x: 260, y: 240, button: "left", buttons: 0, clickCount: 1 },
      { type: "mouseMoved", x: 260, y: 240 },
      { type: "mousePressed", x: 260, y: 240, button: "right", buttons: 2, clickCount: 1 },
      { type: "mouseReleased", x: 260, y: 240, button: "right", buttons: 0, clickCount: 1 },
    ]);

    await manager.stopAll();
  });

  test("skips periodic quiet-repaint captureScreenshot polling on headed browsers to avoid host compositor flicker", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, {
      operatorId: "mobile-headed",
      headless: false,
      viewport: { width: 430, height: 873, deviceScaleFactor: 3, isMobile: true },
    });
    const shotsBefore = mock.cdpCalls.filter((c) => c.method === "Page.captureScreenshot").length;
    const unsub = manager.subscribe("work", () => {}, { emitLatest: true });
    await Bun.sleep(1050);
    const shotsAfter = mock.cdpCalls.filter((c) => c.method === "Page.captureScreenshot").length;
    expect(shotsAfter).toBe(shotsBefore);
    unsub();
    await manager.stopAll();
  });

  test("keeps CDP screencast active while a live WS stream subscriber is attached, then idles after unsubscribe", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager({ screencastIdlePauseMs: 90 });
    await manager.start("work", mock.page as never, {
      operatorId: "ws-viewer",
      headless: false,
      screencastIdlePauseMs: 90,
    });
    const received: number[] = [];
    const unsub = manager.subscribe("work", (f) => received.push(f.frameRevision ?? 0), { emitLatest: true });
    await Bun.sleep(160);
    // Screencast must stay active while the WS viewer is watching a static screen (e.g. awaiting passkey/redirect).
    expect(mock.cdpCalls.some((c) => c.method === "Page.stopScreencast")).toBe(false);
    // A sudden post-login repaint arrives immediately without needing a manual tap.
    mock.emitFrame("post-login-frame", 1);
    expect(received.length).toBeGreaterThanOrEqual(2);
    // Once the last WS subscriber disconnects, the idle timer stops screencast cleanly.
    unsub();
    await Bun.sleep(160);
    expect(mock.cdpCalls.some((c) => c.method === "Page.stopScreencast")).toBe(true);
    await manager.stopAll();
  });

  test("subdivides large remote scrolls into 3 eased micro-steps preserving exact delta while keeping short scrolls 1-shot", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, { operatorId: "scroll-bench", headless: false });

    await manager.dispatchInput("work", { type: "scroll", x: 200, y: 400, deltaX: 0, deltaY: 32 }, { settleMs: 0 });
    const shortWheels = mock.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseWheel");
    expect(shortWheels).toHaveLength(1);
    expect(shortWheels[0]?.params?.deltaY).toBe(32);

    mock.cdpCalls.length = 0;
    await manager.dispatchInput("work", { type: "scroll", x: 200, y: 400, deltaX: 0, deltaY: 120 }, { settleMs: 0 });
    const medWheels = mock.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseWheel");
    expect(medWheels).toHaveLength(3);
    expect(medWheels.reduce((sum, c) => sum + Number(c.params?.deltaY ?? 0), 0)).toBe(120);

    mock.cdpCalls.length = 0;
    await manager.dispatchInput("work", { type: "scroll", x: 200, y: 400, deltaX: 0, deltaY: 240 }, { settleMs: 0 });
    const flickWheels = mock.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseWheel");
    expect(flickWheels).toHaveLength(4);
    expect(flickWheels.reduce((sum, c) => sum + Number(c.params?.deltaY ?? 0), 0)).toBe(240);

    const humanBarrier = classifyTakeoverBarrier({ text: "Just a moment... Verify you are human" });
    expect(humanBarrier?.barrierKind).toBe("human_check");
    expect(humanBarrier?.remoteCompletable).toBe(true);

    await manager.stopAll();
  });

  test("automatically releases a held trackpad drag on hand-back (setMode watch) and stop", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, { operatorId: "mobile-trackpad" });

    // Start a drag and move to (300, 180), then hand back without an explicit mouse_up.
    await manager.dispatchInput("work", { type: "mouse_down", x: 100, y: 180, button: "left" }, { settleMs: 0 });
    await manager.dispatchInput("work", { type: "move", x: 300, y: 180, buttons: 1 }, { settleMs: 0 });
    manager.setMode("work", "watch", { operatorId: "mobile-trackpad" });
    await Bun.sleep(10);

    const afterHandBack = mock.cdpCalls
      .filter((c) => c.method === "Input.dispatchMouseEvent")
      .map((c) => c.params);
    expect(afterHandBack.at(-1)).toEqual({
      type: "mouseReleased",
      x: 300,
      y: 180,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });

    // Re-enter control, start another drag, and stop the session directly.
    manager.setMode("work", "control", { operatorId: "mobile-trackpad" });
    await manager.dispatchInput("work", { type: "mouse_down", x: 50, y: 90, button: "left" }, { settleMs: 0 });
    await manager.stop("work", { operatorId: "mobile-trackpad" });

    const afterStop = mock.cdpCalls
      .filter((c) => c.method === "Input.dispatchMouseEvent")
      .map((c) => c.params);
    expect(afterStop.at(-1)).toEqual({
      type: "mouseReleased",
      x: 50,
      y: 90,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
  });

  test("clears mobile device metrics override when handing back from Control to Watch", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, {
      operatorId: "mobile-operator",
      mode: "control",
      viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true },
    });

    expect(mock.cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride")).toBe(true);
    mock.cdpCalls.length = 0;

    const watchState = manager.setMode("work", "watch", { operatorId: "mobile-operator" });
    expect(watchState.mode).toBe("watch");
    await Bun.sleep(15);

    expect(mock.cdpCalls.some((c) => c.method === "Emulation.clearDeviceMetricsOverride")).toBe(true);
    await manager.stopAll();
  });

  test("auto-adapts streaming bandwidth preset on high/low viewer RTT and respects manual override", async () => {
    const mock = createMockTakeoverPage();
    let nowMs = Date.now() + 10_000;
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, {
      operatorId: "stream-viewer",
      mode: "watch",
    });
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("balanced");

    // Fast link (<95ms EWMA) auto-promotes balanced -> high for crisp local/Tailscale/broadband rendering.
    manager.reportViewerRtt("work", 18, nowMs);
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("high");

    // High RTT (>450ms EWMA) over hysteresis windows steps down high -> balanced -> low -> cellular.
    nowMs += 9_000;
    manager.reportViewerRtt("work", 1500, nowMs);
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("balanced");

    nowMs += 9_000;
    manager.reportViewerRtt("work", 1500, nowMs);
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("low");

    nowMs += 9_000;
    manager.reportViewerRtt("work", 1500, nowMs);
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("cellular");

    // Manual override locks preset against automatic downgrades.
    await manager.setBandwidthProfile("work", "high", { operatorId: "stream-viewer" });
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("high");
    nowMs += 10_000;
    manager.reportViewerRtt("work", 950, nowMs);
    expect(manager.getSessionInfo("work")?.bandwidthProfile).toBe("high");

    await manager.stopAll();
  });

  test("preserves HiDPI sharpness on opt-in resize and clears emulation on reset_viewport", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never, {
      operatorId: "mobile-operator",
      mode: "control",
    });
    // Starting without an explicit viewport must not resize the remote browser.
    expect(mock.cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride")).toBe(false);

    mock.cdpCalls.length = 0;
    await manager.dispatchInput(
      "work",
      { type: "resize", width: 390, height: 844, deviceScaleFactor: 3, isMobile: true },
      { operatorId: "mobile-operator", settleMs: 0 },
    );
    const startAfterResize = mock.cdpCalls.find((c) => c.method === "Page.startScreencast");
    // Orientation-aware Super Retina cap: portrait swaps long/short edges of `balanced` (1080x1600).
    expect(startAfterResize?.params?.maxWidth).toBe(1080);
    expect(startAfterResize?.params?.maxHeight).toBe(1600);

    mock.cdpCalls.length = 0;
    await manager.dispatchInput(
      "work",
      { type: "reset_viewport" },
      { operatorId: "mobile-operator", settleMs: 0 },
    );
    expect(mock.cdpCalls.some((c) => c.method === "Emulation.clearDeviceMetricsOverride")).toBe(true);
    const startAfterReset = mock.cdpCalls.find((c) => c.method === "Page.startScreencast");
    expect(startAfterReset?.params?.maxWidth).toBe(TAKEOVER_BANDWIDTH_PRESETS.balanced.maxWidth);
    expect(startAfterReset?.params?.maxHeight).toBe(TAKEOVER_BANDWIDTH_PRESETS.balanced.maxHeight);

    await manager.stopAll();
  });

  test("strips query/fragment credentials from stream packets, caps oversized images, and fires onClose on session replacement", async () => {
    const mock = createMockTakeoverPage({ url: "https://dashboard.stripe.com/oauth?code=secret_123#access_token=abc" });
    const manager = new TakeoverSessionManager();
    const started = await manager.start("work", mock.page as never, {
      operatorId: "viewer-1",
      mode: "watch",
    });
    const gen1 = manager.getSessionGeneration("work");
    expect(gen1).not.toBeNull();

    // Packet strips query/fragment credentials and omits publicKeyPem.
    expect(sanitizeTakeoverStreamUrl("https://user:pass@dashboard.stripe.com/pay?token=xyz#frag")).toBe(
      "https://dashboard.stripe.com/pay",
    );
    const pkt = snapshotToStreamPacket({
      ...started,
      url: "https://dashboard.stripe.com/oauth?code=secret_123#access_token=abc",
      openPages: [
        {
          index: 0,
          origin: "https://accounts.google.com",
          title: "Sign in",
          active: true,
          isPopup: false,
        },
      ],
    });
    const decoded = decodeTakeoverStreamPacket(pkt);
    expect(decoded).not.toBeNull();
    expect(decoded!.header.url).toBe("https://dashboard.stripe.com/oauth");
    expect(JSON.stringify(decoded!.header)).not.toContain("secret_123");
    expect(JSON.stringify(decoded!.header)).not.toContain("access_token");
    expect(JSON.stringify(decoded!.header)).not.toContain("publicKeyPem");

    const oversized = snapshotToStreamPacket({ ...started, base64: "a".repeat(1_500_000) });
    expect(decodeTakeoverStreamPacket(oversized)?.imageBytes.byteLength).toBe(0);

    // Replacing a watch session fires onClose on prior subscribers and advances sessionGeneration.
    let closedCount = 0;
    manager.subscribe("work", () => {}, {
      emitLatest: true,
      onClose: () => {
        closedCount += 1;
      },
    });
    await manager.start("work", mock.page as never, {
      operatorId: "viewer-2",
      mode: "watch",
    });
    expect(closedCount).toBe(1);
    expect(manager.getSessionGeneration("work")).not.toBe(gen1);

    await manager.stopAll();
  });

  test("sweepExpiredSessions fires onSessionExpired after idle timeout and Recovery.clearOrphanedPauses preserves pending writes", async () => {
    const { SqliteStateStore } = await import("../../../src/core/store");
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "mac", name: "Mac", userDataDir: "/tmp/mac" });
      store.createProfile({ id: "busy", name: "Busy", userDataDir: "/tmp/busy" });
      store.recovery.pause("mac", "https://dashboard.everlance.com");
      const pendingKey = store.recovery.begin("busy", "cli_1", "https://secure.chase.com", {
        action: "submit",
        targetSummary: "button",
      });
      store.recovery.pause("busy", "https://secure.chase.com");

      const cleared = store.recovery.clearOrphanedPauses();
      expect(cleared.sort()).toEqual(["busy", "mac"]);
      expect(store.recovery.state("mac").paused).toBe(false);
      // Losing the session releases its pause without confirming or replaying the write.
      expect(store.recovery.state("busy").paused).toBe(false);
      expect(store.recovery.state("busy").pending).toBe(pendingKey);

      const mock = createMockTakeoverPage();
      const expired: string[] = [];
      const manager = new TakeoverSessionManager({
        onSessionExpired: ({ profileId }) => {
          expired.push(profileId);
          if (store.recovery.state(profileId).paused && store.recovery.state(profileId).pending === null) {
            store.recovery.resume(profileId, null);
          }
        },
      });
      store.recovery.pause("mac", "https://dashboard.everlance.com");
      await manager.start("mac", mock.page as never, { operatorId: "op-1", idleTimeoutMs: 1_000 });
      // Age lastActivityAt past idleTimeoutMs and sweep actively without any caller polling.
      const internal = manager as unknown as { sessions: Map<string, { lastActivityAt: number }> };
      internal.sessions.get("mac")!.lastActivityAt = Date.now() - 2_000;
      expect(manager.sweepExpiredSessions()).toEqual(["mac"]);
      expect(expired).toEqual(["mac"]);
      expect(store.recovery.state("mac").paused).toBe(false);
      await manager.stopAll();
    } finally {
      store.close();
    }
  });

  test("expiring or closing Watch preserves an independent pause, Control releases its pause", async () => {
    const { SqliteStateStore } = await import("../../../src/core/store");
    const { PolicyEvaluator } = await import("../../../src/core/policy");
    const { PlaywrightBrowserRuntime } = await import("../../../src/browser/runtime");
    const os = await import("node:os");
    const path = await import("node:path");
    const fs = await import("node:fs");
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoh-viewer-test-"));
    const store = new SqliteStateStore(":memory:");
    const runtime = new PlaywrightBrowserRuntime({ homeDir, policy: new PolicyEvaluator(store), store });
    const manager = (runtime as unknown as { takeoverSessions: TakeoverSessionManager }).takeoverSessions;
    const sessions = (manager as unknown as {
      sessions: Map<string, { lastActivityAt: number; onClose(): void }>;
    }).sessions;
    try {
      store.createProfile({ id: "mac", name: "Mac", userDataDir: path.join(homeDir, "profiles/mac") });
      for (const mode of ["watch", "control"] as const) {
        for (const reason of ["timeout", "close"]) {
          store.recovery.pause("mac");
          const { page } = createMockTakeoverPage();
          const start = await manager.start("mac", page as never, { mode, idleTimeoutMs: 1000, sessionId: "owner" });
          const session = sessions.get("mac")!;
          const beforeRead = session.lastActivityAt;
          const streamOwner = { lockId: start.lockId!, sessionId: "owner" };
          await expect(runtime.getTakeoverFrame("mac", {
            streamOwner: { ...streamOwner, sessionId: "other" },
          })).rejects.toThrow(/owns this stream/);
          expect((await runtime.getTakeoverFrame("mac", { streamOwner }))?.lockId).toBe(start.lockId);
          expect(session.lastActivityAt).toBe(beforeRead);
          if (reason === "timeout") {
            session.lastActivityAt = Date.now() - 2000;
            expect(manager.sweepExpiredSessions()).toEqual(["mac"]);
          } else {
            page.isClosed = () => true;
            session.onClose();
            await Bun.sleep(0);
          }
          expect(manager.isActive("mac")).toBe(false);
          expect(store.recovery.state("mac").paused).toBe(mode === "watch");
          if (mode === "watch") store.recovery.resume("mac", null);
        }
      }
    } finally {
      await runtime.detachAll();
      store.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("restartProfileForClient(mode: 'recover') releases stale pauses while respecting live Control, in-flight writes, Protected and global pause", async () => {
    const { SqliteStateStore } = await import("../../../src/core/store");
    const { PolicyEvaluator } = await import("../../../src/core/policy");
    const { PlaywrightBrowserRuntime } = await import("../../../src/browser/runtime");
    const os = await import("node:os");
    const path = await import("node:path");
    const fs = await import("node:fs");
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hoh-recover-test-"));
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "mac", name: "Mac", userDataDir: path.join(homeDir, "profiles/mac") });
      store.createProfile({ id: "prot", name: "Protected", userDataDir: path.join(homeDir, "profiles/prot"), isProtected: true });
      const policy = new PolicyEvaluator(store);
      const runtime = new PlaywrightBrowserRuntime({ homeDir, policy, store });
      try {
        const controls = store.controls.read();
        store.controls.save(controls.revision, {
          ...controls.controls, hub: { ...controls.controls.hub, systemManagement: "allow" },
        });
        // 1. Orphaned pause (no active session, no pending write) self-heals cleanly.
        store.recovery.pause("mac", "https://dashboard.everlance.com");
        const healed = await runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" });
        expect(healed.mode).toBe("recovered");
        expect(healed.healed).toContain("orphaned_pause");
        expect(store.recovery.state("mac").paused).toBe(false);

        // A passive live view is not an exclusive operator lock.
        const { page } = createMockTakeoverPage();
        const manager = (runtime as unknown as { takeoverSessions: TakeoverSessionManager }).takeoverSessions;
        await manager.start("mac", page as never, { mode: "watch", sessionId: "viewer" });
        Object.assign(runtime, { getDedicatedTakeoverPage: () => manager.getActivePage("mac") });
        expect((await runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" })).mode).toBe("recovered");
        expect(manager.getMode("mac")).toBe("watch");
        manager.setMode("mac", "control", { sessionId: "viewer" });
        await expect(runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" }))
          .rejects.toMatchObject({ details: { reasonCode: "TAKEOVER_ACTIVE" } });
        await manager.stopAll();

        // 2. An in-flight write must finish first. After interruption keep it as an advisory.
        const token = store.recovery.begin("mac", "cli_1", "https://example.org", { action: "submit" });
        store.recovery.pause("mac");
        await expect(runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" }))
          .rejects.toThrow(/still in progress/);
        expect(store.recovery.state("mac").paused).toBe(true);
        store.recovery.interrupted("mac", token);
        const restored = await runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" });
        expect(restored.message).toContain("Do not repeat");
        expect(store.recovery.state("mac")).toMatchObject({ paused: false, pending: token, origin: "https://example.org" });
        expect(store.recovery.advisory("mac")?.operationId).toBe(token);
        // Expiry and explicit close must also release Control without losing the journal.
        for (const expired of [true, false]) {
          store.recovery.pause("mac");
          const session = await manager.start("mac", page as never, { mode: "control", sessionId: "viewer", idleTimeoutMs: 1000 });
          if (expired) {
            const internal = manager as unknown as { sessions: Map<string, { lastActivityAt: number }> };
            internal.sessions.get("mac")!.lastActivityAt -= 2000;
            manager.sweepExpiredSessions();
          } else {
            await runtime.stopTakeoverStream("mac", { lockId: session.lockId, sessionId: "viewer", releasePause: true });
          }
          expect(store.recovery.state("mac")).toMatchObject({ paused: false, pending: token });
        }

        // 3. Protected profile is refused.
        await expect(runtime.restartProfileForClient("cli_1", "prot", { mode: "recover" })).rejects.toThrow(
          /Protected/,
        );

        // 4. Global operator pause (NODES_PAUSED) is refused.
        store.setPaused(true);
        await expect(runtime.restartProfileForClient("cli_1", "mac", { mode: "recover" })).rejects.toThrow(
          /globally paused|currently paused/,
        );
        store.setPaused(false);
      } finally {
        await runtime.detachAll();
      }
    } finally {
      store.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("defaults screencast to WebP and falls back seamlessly to JPEG if CDP rejects webp format", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const webpSnap = await manager.start("webp-ok", mock.page as never, { operatorId: "op-1" });
    expect(webpSnap.mimeType).toBe("image/webp");
    const firstStart = mock.cdpCalls.find((c) => c.method === "Page.startScreencast");
    expect(firstStart?.params?.format).toBe("webp");

    // Simulate an older CDP peer rejecting `format: "webp"`.
    const fallbackCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const fallbackPage = {
      isClosed: () => false,
      once: () => {},
      off: () => {},
      url: () => "https://example.com/fallback",
      title: async () => "Fallback",
      viewportSize: () => ({ width: 1280, height: 800 }),
      evaluate: async () => ({ text: "", url: "https://example.com/fallback", hasWebAuthnInput: false }),
      context: () => ({
        newCDPSession: async () => ({
          on: () => {},
          detach: async () => {},
          send: async (method: string, params?: Record<string, unknown>) => {
            fallbackCalls.push({ method, params });
            if (method === "Page.startScreencast" && params?.format === "webp") {
              throw new Error("Invalid parameters: unsupported screencast format webp");
            }
            if (method === "Page.captureScreenshot") {
              return { data: "fallback-jpeg" };
            }
            return {};
          },
        }),
      }),
    };
    const jpegSnap = await manager.start("jpeg-fallback", fallbackPage as never, { operatorId: "op-1" });
    expect(jpegSnap.mimeType).toBe("image/jpeg");
    const startCalls = fallbackCalls.filter((c) => c.method === "Page.startScreencast");
    expect(startCalls.map((c) => c.params?.format)).toEqual(["webp", "jpeg"]);
    await manager.stopAll();
  });
});
