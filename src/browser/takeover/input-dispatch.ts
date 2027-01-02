import { constants as cryptoConstants, privateDecrypt } from "node:crypto";
import { HansonError } from "../../contracts";
import type { ChallengeE2eeBox } from "../../crypto/challenge-e2ee";
import { captureSnapshot, pushDialogStateToSession, resetStreamQuietBackoff } from "./capture";
import { detectTakeoverBarrier, inspectActiveInput, readRemoteClipboardSafe } from "./dom-probes";
import { dispatchSequentialKey, dispatchSmartPaste } from "./keyboard-and-otp";
import { assertSessionOwnership } from "./ownership";
import {
  clearPendingPaint,
  clearScreencastIdleTimer,
  ensureScreencastActive,
  scheduleScreencastIdlePause,
  startCdpScreencast,
} from "./screencast";
import { expireIfIdle, switchSessionPage } from "./session-lifecycle";
import {
  DEFAULT_FAST_INPUT_SETTLE_MS,
  DEFAULT_INPUT_SETTLE_MS,
  MAX_SEALED_JSON_PLAINTEXT_CHARS,
  METADATA_PROBE_DEBOUNCE_MS,
  TakeoverInputEventSchema,
  listContextPages,
  safeOrigin,
  type TakeoverBandwidthPreset,
  type TakeoverBandwidthProfile,
  type TakeoverFrameSnapshot,
  type TakeoverInputEvent,
  type TakeoverOwnershipOptions,
  type TakeoverRuntimeContext,
} from "./types";

/**
 * Decrypt a session-scoped RSA-OAEP (SHA-256) base64 ciphertext locally inside the node
 * and dispatch keyboard/paste input to Playwright without logging or persisting plaintext.
 */
export async function dispatchSealedInput(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  sealedPayload: string,
  options: ({ settleMs?: number; e2eeBox?: ChallengeE2eeBox; requireBound?: boolean } & TakeoverOwnershipOptions) | undefined,
  setBandwidthProfile: (
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: TakeoverOwnershipOptions,
  ) => Promise<TakeoverBandwidthPreset>,
): Promise<TakeoverFrameSnapshot | null> {
  if (expireIfIdle(ctx, profileId)) {
    throw new HansonError(
      "SESSION_EXPIRED",
      "Remote takeover session expired due to inactivity. Start takeover again.",
      { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
    );
  }
  const session = ctx.sessions.get(profileId);
  if (!session || session.page.isClosed()) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No active remote takeover session for this profile. Start takeover first.",
    );
  }
  if (session.mode === "watch") {
    throw new HansonError(
      "FORBIDDEN",
      "Stream is in Watch mode. Switch to Control mode to send input.",
      { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
    );
  }
  assertSessionOwnership(session, { ...options, force: false }, "send sealed input", true);

  session.lastClientAccessAt = Date.now();
  scheduleScreencastIdlePause(ctx, session);
  const trimmed = sealedPayload.trim();
  const isCompactJwe = trimmed.split(".").length === 5;

  let plaintext: string;
  if (isCompactJwe) {
    let pemPlaintext: string | null = null;
    try {
      const { compactDecrypt } = await import("jose");
      const { plaintext: rawBytes, protectedHeader } = await compactDecrypt(
        trimmed,
        session.privateKey,
        {
          keyManagementAlgorithms: ["RSA-OAEP-256"],
          contentEncryptionAlgorithms: ["A256GCM"],
        },
      );
      if (protectedHeader.typ !== "hansonhub-takeover-input-v1") {
        throw new Error("Invalid JWE typ");
      }
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
      const envelope = JSON.parse(decoded) as {
        payload?: unknown;
        profileId?: unknown;
        sessionId?: unknown;
        exp?: unknown;
      };
      if (
        typeof envelope.payload !== "string" ||
        envelope.profileId !== profileId ||
        (envelope.sessionId !== undefined && envelope.sessionId !== session.lockId) ||
        typeof envelope.exp !== "number" ||
        !Number.isFinite(envelope.exp) ||
        envelope.exp < Date.now()
      ) {
        throw new Error("Invalid envelope");
      }
      pemPlaintext = envelope.payload;
    } catch {
      pemPlaintext = null;
    }

    if (pemPlaintext === null) {
      if (options?.e2eeBox) {
        return dispatchEncryptedInput(
          ctx,
          profileId,
          trimmed,
          options.e2eeBox,
          { ...options, settleMs: options.settleMs, requireBound: options.requireBound },
          setBandwidthProfile,
        );
      }
      throw new HansonError(
        "VALIDATION_ERROR",
        "Sealed takeover input failed JWE decryption.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
    }
    plaintext = pemPlaintext;
  } else {
    try {
      // Support both standard base64 and unpadded base64url from browser WebCrypto.
      const normalizedB64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
      const ciphertextBuf = Buffer.from(normalizedB64, "base64");
      const decrypted = privateDecrypt(
        {
          key: session.privateKey,
          padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        ciphertextBuf,
      );
      plaintext = decrypted.toString("utf8");
    } catch {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Sealed takeover input failed RSA-OAEP decryption.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
    }
  }

  if (plaintext.length === 0 || plaintext.length > MAX_SEALED_JSON_PLAINTEXT_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Sealed takeover input payload size is out of bounds.",
      { reasonCode: "E2EE_INPUT_INVALID", profileId },
    );
  }

  // Allow either raw UTF-8 text (<= 1024 chars) or a structured JSON event ({ type: "type"|"key"|"paste", ... }).
  if (plaintext.startsWith("{")) {
    try {
      const parsed = JSON.parse(plaintext) as unknown;
      const checked = TakeoverInputEventSchema.safeParse(parsed);
      if (
        checked.success &&
        (checked.data.type === "type" ||
          checked.data.type === "key" ||
          checked.data.type === "paste" ||
          checked.data.type === "resolve_dialog")
      ) {
        return dispatchTakeoverInput(ctx, profileId, checked.data, options, setBandwidthProfile);
      }
    } catch {
      // Fall through to inserting literal text.
    }
  }

  if (plaintext.length > 1_024) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Sealed takeover input payload size is out of bounds.",
      { reasonCode: "E2EE_INPUT_INVALID", profileId },
    );
  }

  return dispatchTakeoverInput(ctx, profileId, { type: "type", text: plaintext }, options, setBandwidthProfile);
}

/**
 * Decrypt and verify an E2EE-sealed text input locally inside the daemon and inject it
 * via `Input.insertText` without ever logging or persisting plaintext.
 * Supports both bound compact JWE (`hansonhub-takeover-input-v1`) and legacy RSA-OAEP envelopes.
 */
export async function dispatchEncryptedInput(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  sealedPayload: string,
  e2eeBox: ChallengeE2eeBox,
  options: ({ settleMs?: number; requireBound?: boolean } & TakeoverOwnershipOptions) | undefined,
  setBandwidthProfile: (
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: TakeoverOwnershipOptions,
  ) => Promise<TakeoverBandwidthPreset>,
): Promise<TakeoverFrameSnapshot | null> {
  if (expireIfIdle(ctx, profileId)) {
    throw new HansonError(
      "SESSION_EXPIRED",
      "Remote takeover session expired due to inactivity. Start takeover again.",
      { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
    );
  }
  const session = ctx.sessions.get(profileId);
  if (!session || session.page.isClosed()) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No active remote takeover session for this profile. Start takeover first.",
    );
  }
  if (session.mode === "watch") {
    throw new HansonError(
      "FORBIDDEN",
      "Stream is in Watch mode. Switch to Control mode to send input.",
      { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
    );
  }
  assertSessionOwnership(session, { ...options, force: false }, "send encrypted input", true);

  const isCompactJwe = sealedPayload.trim().split(".").length === 5;
  let plaintext: string | null = null;
  if (isCompactJwe) {
    plaintext = await e2eeBox.decryptBoundChallengePayload(sealedPayload, {
      profileId,
      sessionId: session.lockId,
    });
  } else if (!options?.requireBound) {
    plaintext = await e2eeBox.decrypt(sealedPayload);
  }

  if (!plaintext) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Encrypted takeover input failed integrity or binding verification.",
      { reasonCode: "E2EE_INPUT_INVALID", profileId },
    );
  }

  return dispatchTakeoverInput(ctx, profileId, { type: "type", text: plaintext }, options, setBandwidthProfile);
}

export async function dispatchTakeoverInput(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  rawEvent: TakeoverInputEvent,
  options: ({ settleMs?: number } & TakeoverOwnershipOptions) | undefined,
  setBandwidthProfile: (
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: TakeoverOwnershipOptions,
  ) => Promise<TakeoverBandwidthPreset>,
): Promise<TakeoverFrameSnapshot | null> {
  if (expireIfIdle(ctx, profileId)) {
    throw new HansonError(
      "SESSION_EXPIRED",
      "Remote takeover session expired due to inactivity. Start takeover again.",
      { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
    );
  }
  const session = ctx.sessions.get(profileId);
  if (!session || session.page.isClosed()) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No active remote takeover session for this profile. Start takeover first.",
    );
  }

  const event = TakeoverInputEventSchema.parse(rawEvent);

  // Watch mode is strictly read-only: reject mutating input & tab switches, and ignore resize
  // without touching Emulation.setDeviceMetricsOverride so live agent viewports stay untouched.
  if (session.mode === "watch") {
    if (event.type === "resize" || event.type === "reset_viewport") {
      session.lastClientAccessAt = Date.now();
      return session.latestFrame;
    }
    if (event.type !== "set_bandwidth") {
      throw new HansonError(
        "FORBIDDEN",
        "Stream is in Watch mode. Switch to Control mode to send input.",
        { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
      );
    }
  } else {
    assertSessionOwnership(session, { ...options, force: false }, "send remote input", true);
  }

  if (event.type === "set_bandwidth") {
    await setBandwidthProfile(profileId, event.bandwidthProfile, options);
    return captureSnapshot(ctx, session, session.maxWidth, session.maxHeight, false).catch(
      () => session.latestFrame,
    );
  }

  // Motion can arrive on a different transport from presses, clicks and
  // handback. Stop outstanding interpolation at the next ordering boundary.
  const motion = event.type === "move" || event.type === "scroll";
  if (!motion) session.motionEpoch++;
  const epoch = session.motionEpoch;
  const { cdp, controlGeneration } = session;
  const motionIsStale = () =>
    session.motionEpoch !== epoch ||
    ctx.sessions.get(profileId) !== session ||
    session.cdp !== cdp ||
    session.pageSwitchInFlight ||
    session.page.isClosed();
  // Avoid starting screencast right before `resize`/`reset_viewport` stops & restarts it.
  if (event.type !== "resize" && event.type !== "reset_viewport") {
    await ensureScreencastActive(ctx, session);
  } else {
    session.lastClientAccessAt = Date.now();
  }
  if (ctx.sessions.get(profileId) !== session || session.controlGeneration !== controlGeneration) {
    throw new HansonError("PROFILE_PAUSED", "Control changed before input was delivered.", {
      reasonCode: "TAKEOVER_ACTIVE",
    });
  }
  if (motion && motionIsStale()) return null;
  const preInputFrame = session.latestFrame;
  const preInputUrl = session.page.url();

  switch (event.type) {
    case "move": {
      const heldButtons = event.buttons ?? 0;
      const activeButton: "left" | "right" | "middle" | undefined =
        heldButtons & 1
          ? "left"
          : heldButtons & 2
            ? "right"
            : heldButtons & 4
              ? "middle"
              : session.pressedMouseButton?.button;
      if (session.pressedMouseButton && heldButtons) {
        session.pressedMouseButton = {
          ...session.pressedMouseButton,
          x: event.x,
          y: event.y,
        };
      }
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: event.x,
        y: event.y,
        ...(heldButtons ? { buttons: heldButtons, ...(activeButton ? { button: activeButton } : {}) } : {}),
      });
      break;
    }

    case "mouse_down":
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: event.x,
        y: event.y,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: event.x,
        y: event.y,
        button: event.button,
        buttons: event.button === "right" ? 2 : event.button === "middle" ? 4 : 1,
        clickCount: event.clickCount ?? 1,
      });
      session.pressedMouseButton = { button: event.button, x: event.x, y: event.y };
      break;

    case "mouse_up":
      session.pressedMouseButton = null;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: event.x,
        y: event.y,
        button: event.button,
        buttons: 0,
        clickCount: event.clickCount ?? 1,
      });
      break;

    case "click": {
      session.pressedMouseButton = null;
      const buttonsMask = event.button === "right" ? 2 : event.button === "middle" ? 4 : 1;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: event.x,
        y: event.y,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: event.x,
        y: event.y,
        button: event.button,
        buttons: buttonsMask,
        clickCount: event.clickCount,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: event.x,
        y: event.y,
        button: event.button,
        buttons: 0,
        clickCount: event.clickCount,
      });
      break;
    }

    case "scroll": {
      // Continuous trackpad ticks (<= 80px) dispatch immediately with zero artificial sleep
      // so 60 Hz client-coalesced wheel streams stay locked in phase without overlapping timers.
      // Discrete mouse-wheel notches (> 80px) subdivide into 3–4 crisp 10–12ms eased micro-steps.
      const dist = Math.hypot(event.deltaX, event.deltaY);
      if (dist > 80) {
        const weights = dist > 180 ? ([0.2, 0.3, 0.3, 0.2] as const) : ([0.28, 0.44, 0.28] as const);
        const stepDelayMs = dist > 180 ? 10 : 12;
        let sentX = 0;
        let sentY = 0;
        for (let i = 0; i < weights.length; i += 1) {
          if (motionIsStale()) return null;
          const isLast = i === weights.length - 1;
          const stepX = isLast ? Math.round(event.deltaX - sentX) : Math.round(event.deltaX * weights[i]!);
          const stepY = isLast ? Math.round(event.deltaY - sentY) : Math.round(event.deltaY * weights[i]!);
          sentX += stepX;
          sentY += stepY;
          if (stepX !== 0 || stepY !== 0) {
            await cdp.send("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              x: event.x,
              y: event.y,
              deltaX: stepX,
              deltaY: stepY,
            });
          }
          if (!isLast && ctx.sessions.get(profileId) === session && !session.page.isClosed()) {
            await new Promise((resolve) => setTimeout(resolve, stepDelayMs));
          }
        }
      } else {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: event.x,
          y: event.y,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
        });
      }
      break;
    }

    case "type":
      // Uses CDP Input.insertText directly; never logs or persists typed input.
      await cdp.send("Input.insertText", { text: event.text });
      break;

    case "paste":
      // Atomic synthetic ClipboardEvent("paste") for multi-box OTP inputs (falling back to
      // sequential per-char keyDown -> insertText -> keyUp), or direct Input.insertText otherwise.
      await dispatchSmartPaste(session.page, cdp, event.text);
      break;

    case "clipboard_read": {
      const clip = await readRemoteClipboardSafe(session.page);
      session.lastActivityAt = Date.now();
      // Never cache copiedText/redacted on session.latestFrame or persist/log them.
      const baseSnap =
        session.latestFrame ??
        (await captureSnapshot(ctx, session, session.maxWidth, session.maxHeight).catch(() => null));
      if (baseSnap) {
        return {
          ...baseSnap,
          copiedText: clip.redacted ? "" : clip.text,
          ...(clip.redacted ? { redacted: true } : {}),
        };
      }
      return {
        profileId: session.profileId,
        mimeType: "image/jpeg",
        base64: "",
        width: session.overrideWidth ?? session.maxWidth,
        height: session.overrideHeight ?? session.maxHeight,
        url: session.page.url(),
        origin: safeOrigin(session.page.url()),
        title: "",
        timestamp: new Date().toISOString(),
        hasVaultEntry: session.hasVaultEntry,
        copiedText: clip.redacted ? "" : clip.text,
        ...(clip.redacted ? { redacted: true } : {}),
      };
    }

    case "key":
      // Sequential keyDown -> await -> keyUp with full virtual key codes and modifier bitmasks.
      await dispatchSequentialKey(cdp, event);
      break;

    case "resize": {
      const vw = Math.min(1920, Math.max(320, Math.round(event.width)));
      const vh = Math.min(1600, Math.max(400, Math.round(event.height)));
      const dpr = Math.min(3, Math.max(1, event.deviceScaleFactor ?? 2));
      const mobile = Boolean(event.isMobile);
      const version = ++session.viewportVersion;
      clearPendingPaint(session);
      session.captureInFlight = null;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vw,
        height: vh,
        deviceScaleFactor: dpr,
        mobile,
        screenWidth: vw,
        screenHeight: vh,
      });
      if (session.viewportVersion !== version || ctx.sessions.get(profileId) !== session) {
        return session.latestFrame;
      }
      session.viewportOverridden = true;
      session.overrideWidth = vw;
      session.overrideHeight = vh;
      session.overrideDpr = dpr;
      session.overrideMobile = mobile;
      session.screencastPaused = true;
      clearScreencastIdleTimer(session);
      await cdp.send("Page.stopScreencast").catch(() => {});
      if (session.viewportVersion !== version || ctx.sessions.get(profileId) !== session) {
        return session.latestFrame;
      }
      try {
        await startCdpScreencast(cdp, session);
        if (
          session.viewportVersion === version &&
          ctx.sessions.get(session.profileId) === session &&
          !session.page.isClosed()
        ) {
          session.screencastPaused = false;
          scheduleScreencastIdlePause(ctx, session);
        }
      } catch {
        session.screencastPaused = true;
      }
      break;
    }

    case "reset_viewport": {
      if (!session.viewportOverridden && session.overrideWidth === null && session.overrideHeight === null) {
        await ensureScreencastActive(ctx, session);
        break;
      }
      const version = ++session.viewportVersion;
      clearPendingPaint(session);
      session.captureInFlight = null;
      await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
      const configuredVp = session.page.viewportSize?.();
      if (configuredVp && typeof session.page.setViewportSize === "function") {
        await session.page.setViewportSize(configuredVp).catch(() => {});
      }
      if (session.viewportVersion !== version || ctx.sessions.get(profileId) !== session) {
        return session.latestFrame;
      }
      session.viewportOverridden = false;
      session.overrideWidth = null;
      session.overrideHeight = null;
      session.overrideMobile = false;
      session.screencastPaused = true;
      clearScreencastIdleTimer(session);
      await cdp.send("Page.stopScreencast").catch(() => {});
      if (session.viewportVersion !== version || ctx.sessions.get(profileId) !== session) {
        return session.latestFrame;
      }
      try {
        await startCdpScreencast(cdp, session);
        if (
          session.viewportVersion === version &&
          ctx.sessions.get(session.profileId) === session &&
          !session.page.isClosed()
        ) {
          session.screencastPaused = false;
          scheduleScreencastIdlePause(ctx, session);
        }
      } catch {
        session.screencastPaused = true;
      }
      break;
    }

    case "sealed_input":
      return dispatchSealedInput(ctx, profileId, event.ciphertext, options, setBandwidthProfile);

    case "switch_page": {
      const openPages = listContextPages(session.page);
      const target = openPages[event.pageIndex];
      if (!target || target.isClosed()) {
        throw new HansonError("VALIDATION_ERROR", "Selected browser tab or popup is no longer open.");
      }
      if (target !== session.page) {
        await switchSessionPage(ctx, session, target);
      }
      break;
    }

    case "resolve_dialog":
      await ctx.resolveDialog?.(session.page, event.dialogId, event.action, event.promptText);
      break;

    case "resolve_permission": {
      const prompt = session.permissionPrompt;
      if (!prompt || prompt.promptId !== event.promptId || prompt.origin !== event.origin ||
          prompt.permission !== event.permission || prompt.decisionMode === "block" ||
          !event.origin.startsWith("https://") || safeOrigin(session.page.url()) !== event.origin) {
        throw new HansonError("FORBIDDEN", "No matching live permission request.");
      }
      if (!await ctx.resolvePermission?.(session.page, event)) throw new HansonError("FORBIDDEN", "Permission expired.");
      break;
    }
  }

  if (motion && motionIsStale()) return null;
  const cachedFrame = session.latestFrame;
  // Leave the live cache intact for motion or active JS dialogs.
  if (!session.streamSubscribers && !(ctx.getDialogPrompt?.(session.page))) {
    session.latestFrame = null;
  }
  session.lastActivityAt = Date.now();
  resetStreamQuietBackoff(ctx, session);

  if (event.type === "move" || event.type === "mouse_down") {
    return null;
  }
  const isRapidInput =
    event.type === "type" ||
    event.type === "key" ||
    event.type === "scroll" ||
    event.type === "mouse_up";
  const streaming = session.streamSubscribers > 0 && !session.screencastPaused;
  const needsSettle = !streaming || (!isRapidInput && event.type !== "click");
  const fallbackDelay = isRapidInput ? DEFAULT_FAST_INPUT_SETTLE_MS : DEFAULT_INPUT_SETTLE_MS;
  const settleMs = options?.settleMs ?? (needsSettle ? fallbackDelay : 0);
  if (settleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }
  if (ctx.sessions.get(profileId) !== session || session.page.isClosed()) {
    return null;
  }
  // If this input (e.g. clicking a confirm/alert trigger) opened a modal JS dialog,
  // avoid hanging on detectTakeoverBarrier / inspectActiveInput / Page.captureScreenshot.
  const activeDialog = ctx.getDialogPrompt ? ctx.getDialogPrompt(session.page) : null;
  if (activeDialog) {
    if (!session.latestFrame && cachedFrame) session.latestFrame = cachedFrame;
    if (session.latestFrame) return pushDialogStateToSession(session, activeDialog);
  }
  const urlChanged = session.page.url() !== preInputUrl;
  const isInteractiveLiveEvent = isRapidInput || event.type === "click";
  const shouldProbeBarrier =
    urlChanged ||
    (!streaming && !isRapidInput) ||
    Date.now() - session.lastBarrierCheckedAt >= METADATA_PROBE_DEBOUNCE_MS;
  if (shouldProbeBarrier) {
    session.lastBarrier = await detectTakeoverBarrier(session.page);
    session.lastBarrierCheckedAt = Date.now();
  }
  // A live viewer already receives the compositor repaint over binary WS. Avoid serializing
  // every key/scroll/resize behind another screenshot and a duplicate 200+ KB HTTP JPEG.
  if (
    streaming &&
    (isRapidInput || event.type === "resize" || event.type === "reset_viewport") &&
    event.type !== "mouse_up" &&
    !urlChanged &&
    session.streamSubscribers &&
    session.latestFrame
  ) {
    return null;
  }
  // On a live WS stream, never block click/mouse_up behind a slow full-page base64 HTTP
  // screenshot—return only the lightweight focus/selection probe (~200 bytes) while the
  // 60 FPS WS stream + 200ms Retina settle delivers the pixels directly.
  if (streaming && (event.type === "click" || event.type === "mouse_up") && session.latestFrame && !urlChanged) {
    const activeInput = await inspectActiveInput(session.page);
    if (session.cdp !== cdp || ctx.sessions.get(profileId) !== session || !session.latestFrame) return null;
    session.latestFrame = { ...session.latestFrame, activeInput };
    return { ...session.latestFrame, base64: "", barrier: session.lastBarrier };
  }
  // If CDP screencast already delivered a fresh post-input frame during settle, return it directly
  // instead of blocking on a redundant full-frame Page.captureScreenshot call.
  const arrivedFrame = session.latestFrame;
  if (arrivedFrame && isInteractiveLiveEvent && !urlChanged && arrivedFrame !== preInputFrame) {
    return {
      ...arrivedFrame,
      mode: session.mode,
      suspendedAgents: session.mode === "control",
      barrier: session.lastBarrier,
    };
  }
  try {
    return await captureSnapshot(ctx, session, session.maxWidth, session.maxHeight, !isRapidInput || urlChanged);
  } catch {
    return null;
  }
}
