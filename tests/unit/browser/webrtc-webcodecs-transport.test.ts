import { describe, expect, test } from "bun:test";
import {
  RELAY_NEGOTIATED_CAPABILITIES,
  RELAY_TAKEOVER_ACTIONS,
  RELAY_TAKEOVER_WEBCODECS_CAPABILITY,
  RELAY_TAKEOVER_WEBRTC_CAPABILITY,
  WEBRTC_MAX_ICE_CANDIDATE_CHARS,
  WEBRTC_MAX_SDP_BYTES,
  WebCodecsCodecSchema,
  WebCodecsFrameHeaderSchema,
  WebRtcSignalMessageSchema,
  encodeTakeoverStreamPacket,
  isAllowedTakeoverAction,
  isBinaryRelayFrame,
  type WebCodecsFrameHeader,
} from "@hansonhub/contracts/relay-protocol";
import {
  TakeoverWebRtcTransportManager,
  WEBCODECS_FLAG_KEYFRAME,
  WEBCODECS_PACKET_VERSION,
  decodeWebCodecsPacket,
  encodeWebCodecsPacket,
  isWebCodecsPacket,
  selectStreamTransport,
  supportsWebCodecsCapability,
  supportsWebRtcCapability,
} from "../../../src/browser/takeover/webrtc-transport";
import {
  createWebCodecsDecoderController,
  toWebCodecsCodecString,
} from "../../../portal/src/components/recovery/useWebCodecsDecoder";

const SAMPLE_OFFER_SDP = "v=0\r\no=- 1001 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
const SAMPLE_ANSWER_SDP = "v=0\r\no=- 2002 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";

interface MockVideoFrame {
  displayWidth: number;
  displayHeight: number;
  codedWidth: number;
  codedHeight: number;
  timestamp: number;
  closed: boolean;
  close: () => void;
}

interface MockEncodedChunk {
  type: "key" | "delta";
  timestamp: number;
  duration?: number;
  data: Uint8Array;
}

interface MockVideoDecoderInstance {
  state: "unconfigured" | "configured" | "closed";
  configuredWith: VideoDecoderConfig | null;
  decodedChunks: MockEncodedChunk[];
  resetCount: number;
  closeCount: number;
  emitOutput: (frame: MockVideoFrame) => void;
  emitError: (err: Error) => void;
}

function installWebCodecsMocks(options: {
  supported?: boolean | ((config: VideoDecoderConfig) => boolean);
  throwOnConfigure?: boolean;
  throwOnDecode?: boolean;
}) {
  const originalDecoder = (globalThis as Record<string, unknown>).VideoDecoder;
  const originalChunk = (globalThis as Record<string, unknown>).EncodedVideoChunk;
  const instances: MockVideoDecoderInstance[] = [];
  let isConfigSupportedCalls = 0;

  class MockEncodedVideoChunkImpl {
    readonly type: "key" | "delta";
    readonly timestamp: number;
    readonly duration?: number;
    readonly data: Uint8Array;

    constructor(init: EncodedVideoChunkInit) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this.data = ArrayBuffer.isView(init.data)
        ? new Uint8Array(init.data.buffer, init.data.byteOffset, init.data.byteLength).slice()
        : new Uint8Array(init.data).slice();
    }
  }

  class MockVideoDecoderImpl {
    state: "unconfigured" | "configured" | "closed" = "unconfigured";
    configuredWith: VideoDecoderConfig | null = null;
    decodedChunks: MockEncodedChunk[] = [];
    resetCount = 0;
    closeCount = 0;
    private readonly outputCb: (frame: MockVideoFrame) => void;
    private readonly errorCb: (err: Error) => void;

    constructor(init: { output: (frame: MockVideoFrame) => void; error: (err: Error) => void }) {
      this.outputCb = init.output;
      this.errorCb = init.error;
      instances.push(this);
    }

    static async isConfigSupported(config: VideoDecoderConfig) {
      isConfigSupportedCalls += 1;
      const supported =
        typeof options.supported === "function"
          ? options.supported(config)
          : (options.supported ?? true);
      return { supported, config };
    }

    configure(config: VideoDecoderConfig) {
      if (options.throwOnConfigure) {
        throw new Error("configure failed");
      }
      this.configuredWith = config;
      this.state = "configured";
    }

    decode(chunk: MockEncodedChunk) {
      if (options.throwOnDecode) {
        throw new Error("decode failed");
      }
      this.decodedChunks.push(chunk);
    }

    reset() {
      this.resetCount += 1;
      this.state = "unconfigured";
      this.configuredWith = null;
    }

    close() {
      this.closeCount += 1;
      this.state = "closed";
    }

    emitOutput(frame: MockVideoFrame) {
      this.outputCb(frame);
    }

    emitError(err: Error) {
      this.errorCb(err);
    }
  }

  (globalThis as Record<string, unknown>).VideoDecoder = MockVideoDecoderImpl;
  (globalThis as Record<string, unknown>).EncodedVideoChunk = MockEncodedVideoChunkImpl;

  return {
    instances,
    getIsConfigSupportedCalls: () => isConfigSupportedCalls,
    restore: () => {
      if (originalDecoder === undefined) {
        delete (globalThis as Record<string, unknown>).VideoDecoder;
      } else {
        (globalThis as Record<string, unknown>).VideoDecoder = originalDecoder;
      }
      if (originalChunk === undefined) {
        delete (globalThis as Record<string, unknown>).EncodedVideoChunk;
      } else {
        (globalThis as Record<string, unknown>).EncodedVideoChunk = originalChunk;
      }
    },
  };
}

describe("WebRTC & WebCodecs protocol contracts", () => {
  test("preserves existing relay capabilities and adds WebRTC + WebCodecs capabilities and webrtc_signal action", () => {
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain("catalog_listen");
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain("binary_deflate_v1");
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain("takeover_ws_v1");
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain("takeover_ws_input_v1");
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain(RELAY_TAKEOVER_WEBRTC_CAPABILITY);
    expect(RELAY_NEGOTIATED_CAPABILITIES).toContain(RELAY_TAKEOVER_WEBCODECS_CAPABILITY);

    expect(RELAY_TAKEOVER_ACTIONS).toContain("webrtc_signal");
    expect(isAllowedTakeoverAction("webrtc_signal")).toBe(true);

    expect(supportsWebRtcCapability([RELAY_TAKEOVER_WEBRTC_CAPABILITY])).toBe(true);
    expect(supportsWebRtcCapability(["takeover_ws_v1"])).toBe(false);
    expect(supportsWebCodecsCapability([RELAY_TAKEOVER_WEBCODECS_CAPABILITY])).toBe(true);
    expect(supportsWebCodecsCapability(undefined)).toBe(false);
  });

  test("validates bounded WebRtcSignalMessageSchema and rejects oversized SDP/ICE or extra fields", () => {
    expect(
      WebRtcSignalMessageSchema.parse({
        type: "offer",
        sessionId: "sess-1",
        peerId: "peer-1",
        generation: 1,
        sdp: SAMPLE_OFFER_SDP,
      }).type,
    ).toBe("offer");

    expect(
      WebRtcSignalMessageSchema.safeParse({
        type: "offer",
        sessionId: "sess-1",
        peerId: "peer-1",
        generation: 1,
        sdp: "a".repeat(WEBRTC_MAX_SDP_BYTES + 1),
      }).success,
    ).toBe(false);

    // Multi-byte UTF-8 string under char limit but over 64 KiB byte limit must fail.
    expect(
      WebRtcSignalMessageSchema.safeParse({
        type: "answer",
        sessionId: "sess-1",
        peerId: "peer-1",
        generation: 1,
        sdp: "é".repeat(Math.floor(WEBRTC_MAX_SDP_BYTES / 2) + 1),
      }).success,
    ).toBe(false);

    expect(
      WebRtcSignalMessageSchema.safeParse({
        type: "ice_candidate",
        sessionId: "sess-1",
        peerId: "peer-1",
        generation: 1,
        candidate: "c".repeat(WEBRTC_MAX_ICE_CANDIDATE_CHARS + 1),
      }).success,
    ).toBe(false);

    expect(
      WebRtcSignalMessageSchema.safeParse({
        type: "close",
        sessionId: "sess-1",
        peerId: "peer-1",
        generation: 1,
        extra: "forbidden",
      }).success,
    ).toBe(false);

    expect(WebRtcSignalMessageSchema.safeParse({ type: "close", sessionId: "s", peerId: "p", generation: 0 }).success).toBe(false);
  });

  test("validates WebCodecsCodecSchema and WebCodecsFrameHeaderSchema", () => {
    for (const codec of ["vp8", "vp9", "avc1", "av01"] as const) {
      expect(WebCodecsCodecSchema.parse(codec)).toBe(codec);
    }
    expect(WebCodecsCodecSchema.safeParse("hevc").success).toBe(false);

    const header = WebCodecsFrameHeaderSchema.parse({
      codec: "avc1",
      keyframe: true,
      timestampUs: 16_667,
      durationUs: 16_667,
      width: 1280,
      height: 720,
      revision: 4,
      codecConfigBase64: btoa("avcc"),
    });
    expect(header.codec).toBe("avc1");

    expect(
      WebCodecsFrameHeaderSchema.safeParse({
        ...header,
        codecConfigBase64: "not-valid-base64!!!",
      }).success,
    ).toBe(false);

    expect(
      WebCodecsFrameHeaderSchema.safeParse({
        ...header,
        width: 0,
      }).success,
    ).toBe(false);
  });
});

describe("HH\\x02 WebCodecs binary packet framing", () => {
  test("round-trips keyframe and delta packets and stays distinct from HH\\x01 WebP packets", () => {
    const keyHeader: WebCodecsFrameHeader = {
      codec: "vp9",
      keyframe: true,
      timestampUs: 33_333,
      durationUs: 16_667,
      width: 1440,
      height: 900,
      revision: 10,
      codecConfigBase64: btoa("vp9-config"),
    };
    const keyPayload = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
    const keyPacket = encodeWebCodecsPacket(keyHeader, keyPayload);

    expect(keyPacket[0]).toBe(0x48);
    expect(keyPacket[1]).toBe(0x48);
    expect(keyPacket[2]).toBe(WEBCODECS_PACKET_VERSION);
    expect(keyPacket[3]).toBe(WEBCODECS_FLAG_KEYFRAME);
    expect(isWebCodecsPacket(keyPacket)).toBe(true);
    expect(isBinaryRelayFrame(keyPacket)).toBe(false);

    const decodedKey = decodeWebCodecsPacket(keyPacket);
    expect(decodedKey).not.toBeNull();
    expect(decodedKey?.header).toEqual(keyHeader);
    expect(Array.from(decodedKey?.payload ?? [])).toEqual(Array.from(keyPayload));

    const deltaHeader: WebCodecsFrameHeader = {
      codec: "vp8",
      keyframe: false,
      timestampUs: 50_000,
      width: 1440,
      height: 900,
      revision: 11,
    };
    const deltaPacket = encodeWebCodecsPacket(deltaHeader, new Uint8Array([1, 2, 3]));
    expect(deltaPacket[3]).toBe(0x00);
    // Decode from a non-zero byteOffset ArrayBuffer view.
    const padded = new Uint8Array(deltaPacket.byteLength + 5);
    padded.set(deltaPacket, 5);
    const view = padded.subarray(5);
    const decodedDelta = decodeWebCodecsPacket(view);
    expect(decodedDelta?.header).toEqual(deltaHeader);
    expect(Array.from(decodedDelta?.payload ?? [])).toEqual([1, 2, 3]);

    // HH\x01 WebP push packet must NOT decode as WebCodecs.
    const webpPacket = encodeTakeoverStreamPacket(
      { type: "takeover_frame_push", mimeType: "image/webp" },
      new Uint8Array([9, 8, 7]),
    );
    expect(isWebCodecsPacket(webpPacket)).toBe(false);
    expect(decodeWebCodecsPacket(webpPacket)).toBeNull();
  });

  test("rejects corrupted, truncated, tampered-flag, empty, and oversized packets", () => {
    const valid = encodeWebCodecsPacket(
      { codec: "av01", keyframe: true, timestampUs: 0, width: 640, height: 480, revision: 0 },
      new Uint8Array([42, 43, 44]),
    );

    // Wrong flag bit (unknown bit set)
    const unknownFlag = new Uint8Array(valid);
    unknownFlag[3] = 0x02;
    expect(decodeWebCodecsPacket(unknownFlag)).toBeNull();

    // Flag bit disagrees with JSON header.keyframe
    const mismatchedFlag = new Uint8Array(valid);
    mismatchedFlag[3] = 0x00;
    expect(decodeWebCodecsPacket(mismatchedFlag)).toBeNull();

    // Truncated header / payload
    expect(decodeWebCodecsPacket(valid.subarray(0, 6))).toBeNull();
    expect(decodeWebCodecsPacket(valid.subarray(0, valid.byteLength - 3))).toBeNull();

    // Corrupted JSON byte
    const badJson = new Uint8Array(valid);
    badJson[9] = 0xff;
    expect(decodeWebCodecsPacket(badJson)).toBeNull();

    // Payload exceeding caller ceiling
    expect(decodeWebCodecsPacket(valid, 2)).toBeNull();

    // Empty payload rejected on encode
    expect(() =>
      encodeWebCodecsPacket(
        { codec: "vp8", keyframe: true, timestampUs: 0, width: 640, height: 480, revision: 0 },
        new Uint8Array(0),
      ),
    ).toThrow();
  });
});

describe("TakeoverWebRtcTransportManager signaling, fencing, and transport selection", () => {
  test("handles offer/answer/ICE lifecycle with monotonic generation fencing and ownership checks", () => {
    let clock = 1_000;
    const manager = new TakeoverWebRtcTransportManager({
      maxIceCandidates: 3,
      sessionTtlMs: 30_000,
      now: () => clock,
    });

    // Reject missing capability.
    const noCap = manager.handleSignal({
      profileId: "work",
      negotiatedCapabilities: ["takeover_ws_v1"],
      signal: { type: "offer", sessionId: "s1", peerId: "p1", generation: 1, sdp: SAMPLE_OFFER_SDP },
    });
    expect(noCap.ok).toBe(false);
    if (!noCap.ok) {
      expect(noCap.code).toBe("CAPABILITY_MISSING");
      expect(noCap.fallbackTransport).toBe("ws_webp");
    }

    // Reject malformed SDP without v=0 header.
    const badSdp = manager.handleSignal({
      profileId: "work",
      signal: { type: "offer", sessionId: "s1", peerId: "p1", generation: 1, sdp: "garbage-sdp" },
    });
    expect(badSdp.ok).toBe(false);
    if (!badSdp.ok) expect(badSdp.code).toBe("INVALID_SDP");

    // Accept valid offer.
    const offer = manager.handleSignal({
      profileId: "work",
      negotiatedCapabilities: [RELAY_TAKEOVER_WEBRTC_CAPABILITY],
      expectedPeerId: "p1",
      expectedSessionId: "s1",
      signal: { type: "offer", sessionId: "s1", peerId: "p1", generation: 1, sdp: SAMPLE_OFFER_SDP },
    });
    expect(offer.ok).toBe(true);
    if (offer.ok) expect(offer.session.state).toBe("offer_received");

    // Reject mismatched sessionId ownership.
    const hijack = manager.handleSignal({
      profileId: "work",
      signal: { type: "offer", sessionId: "attacker", peerId: "p1", generation: 2, sdp: SAMPLE_OFFER_SDP },
    });
    expect(hijack.ok).toBe(false);
    if (!hijack.ok) expect(hijack.code).toBe("SESSION_MISMATCH");

    // Reject duplicate/stale generation offer.
    const staleOffer = manager.handleSignal({
      profileId: "work",
      signal: { type: "offer", sessionId: "s1", peerId: "p1", generation: 1, sdp: SAMPLE_OFFER_SDP },
    });
    expect(staleOffer.ok).toBe(false);
    if (!staleOffer.ok) expect(staleOffer.code).toBe("STALE_GENERATION");

    // Bounded ICE queue (max 3 here).
    for (let i = 0; i < 3; i += 1) {
      const ice = manager.handleSignal({
        profileId: "work",
        signal: {
          type: "ice_candidate",
          sessionId: "s1",
          peerId: "p1",
          generation: 1,
          candidate: `candidate:${i} 1 udp 2122260223 192.0.2.${i + 1} 54400 typ host`,
          sdpMid: "0",
          sdpMLineIndex: 0,
        },
      });
      expect(ice.ok).toBe(true);
    }
    const overflow = manager.handleSignal({
      profileId: "work",
      signal: {
        type: "ice_candidate",
        sessionId: "s1",
        peerId: "p1",
        generation: 1,
        candidate: "candidate:overflow 1 udp 2122260223 192.0.2.9 54400 typ host",
      },
    });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe("ICE_QUEUE_FULL");

    // Reject ICE with CRLF injection.
    const crlfIce = manager.handleSignal({
      profileId: "work",
      signal: {
        type: "ice_candidate",
        sessionId: "s1",
        peerId: "p1",
        generation: 1,
        candidate: "candidate:bad\r\ninjected",
      },
    });
    expect(crlfIce.ok).toBe(false);
    if (!crlfIce.ok) expect(crlfIce.code).toBe("INVALID_ICE_CANDIDATE");

    // Answer & connect.
    const answer = manager.handleSignal({
      profileId: "work",
      signal: { type: "answer", sessionId: "s1", peerId: "p1", generation: 1, sdp: SAMPLE_ANSWER_SDP },
    });
    expect(answer.ok).toBe(true);
    expect(manager.markConnected("work", "p1", "s1", 1)).toBe(true);
    expect(manager.drainIceCandidates("work", "p1", "wrong-session", 1)).toEqual([]);
    expect(manager.drainIceCandidates("work", "p1", "s1", 1)).toHaveLength(3);

    // Renegotiation at generation 2 succeeds; stale close from generation 1 is rejected.
    const reneg = manager.handleSignal({
      profileId: "work",
      signal: { type: "offer", sessionId: "s1", peerId: "p1", generation: 2, sdp: SAMPLE_OFFER_SDP },
    });
    expect(reneg.ok).toBe(true);
    const staleClose = manager.handleSignal({
      profileId: "work",
      signal: { type: "close", sessionId: "s1", peerId: "p1", generation: 1 },
    });
    expect(staleClose.ok).toBe(false);
    if (!staleClose.ok) expect(staleClose.code).toBe("STALE_GENERATION");

    // TTL expiry removes idle session cleanly.
    clock += 30_000;
    expect(manager.getSession("work", "p1")).toBeNull();
    expect(manager.getActiveSessionCount()).toBe(0);
  });

  test("enforces default 64 ICE candidate cap and selects/downgrades transports cleanly", () => {
    const manager = new TakeoverWebRtcTransportManager();
    expect(
      manager.registerLocalOffer("p", "viewer-1", "sess-1", 1, SAMPLE_OFFER_SDP).ok,
    ).toBe(true);

    for (let i = 0; i < 64; i += 1) {
      const ok = manager.handleSignal({
        profileId: "p",
        signal: {
          type: "ice_candidate",
          sessionId: "sess-1",
          peerId: "viewer-1",
          generation: 1,
          candidate: `candidate:${i} 1 udp 100 10.0.0.1 1234 typ host`,
        },
      });
      expect(ok.ok).toBe(true);
    }
    const sixtyFifth = manager.handleSignal({
      profileId: "p",
      signal: {
        type: "ice_candidate",
        sessionId: "sess-1",
        peerId: "viewer-1",
        generation: 1,
        candidate: "candidate:64 1 udp 100 10.0.0.1 1234 typ host",
      },
    });
    expect(sixtyFifth.ok).toBe(false);
    if (!sixtyFifth.ok) expect(sixtyFifth.code).toBe("ICE_QUEUE_FULL");

    expect(
      selectStreamTransport({
        supportsWebRtc: true,
        supportsWebCodecs: true,
        directPeerAvailable: true,
        heavyMotion: true,
      }),
    ).toBe("webrtc_webcodecs");

    expect(
      selectStreamTransport({
        supportsWebRtc: false,
        supportsWebCodecs: true,
        directPeerAvailable: false,
        heavyMotion: true,
      }),
    ).toBe("ws_webcodecs");

    expect(
      selectStreamTransport({
        supportsWebRtc: true,
        supportsWebCodecs: true,
        directPeerAvailable: true,
        heavyMotion: false,
      }),
    ).toBe("ws_webp");

    expect(
      selectStreamTransport({
        supportsWebRtc: true,
        supportsWebCodecs: false,
        directPeerAvailable: true,
        heavyMotion: true,
      }),
    ).toBe("ws_webp");

    // Automatic downgrade on ICE failure, timeout, or decoder error.
    expect(
      manager.markFailure("p", "viewer-1", "ice_failed"),
    ).toBe("ws_webp");
    expect(
      manager.selectTransportForSession("p", "viewer-1", {
        supportsWebRtc: true,
        supportsWebCodecs: true,
        directPeerAvailable: true,
        heavyMotion: true,
      }),
    ).toBe("ws_webp");
  });
});

describe("WebCodecs decoder controller lifecycle", () => {
  test("gates delta chunks until first keyframe, closes VideoFrame in finally even on draw error, and handles reconfigure", async () => {
    const mocks = installWebCodecsMocks({ supported: true });
    let drawCalls = 0;
    let shouldThrowDraw = false;
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {
          drawCalls += 1;
          if (shouldThrowDraw) throw new Error("canvas boom");
        },
      }),
    } as unknown as HTMLCanvasElement;

    const fallbacks: string[] = [];
    const controller = createWebCodecsDecoderController({
      getCanvas: () => canvas,
      onFallback: (reason) => fallbacks.push(reason),
    });

    try {
      // Delta before keyframe is silently dropped (no fallback).
      const droppedDelta = await controller.decodeChunk(
        { codec: "vp9", keyframe: false, timestampUs: 1000, width: 1280, height: 720, revision: 1 },
        new Uint8Array([1, 2, 3]),
      );
      expect(droppedDelta).toBe(false);
      expect(mocks.instances).toHaveLength(0);
      expect(fallbacks).toHaveLength(0);

      // First keyframe configures decoder and unlocks deltas.
      const okKey = await controller.decodeChunk(
        { codec: "vp9", keyframe: true, timestampUs: 2000, width: 1280, height: 720, revision: 2 },
        new Uint8Array([10, 20, 30]),
      );
      expect(okKey).toBe(true);
      expect(mocks.instances).toHaveLength(1);
      expect(mocks.instances[0]?.configuredWith?.codec).toBe(toWebCodecsCodecString("vp9"));
      expect(controller.getState().waitingForKeyframe).toBe(false);

      // Emit VideoFrame and verify canvas resize, draw, and close().
      const frame1: MockVideoFrame = {
        displayWidth: 1280,
        displayHeight: 720,
        codedWidth: 1280,
        codedHeight: 720,
        timestamp: 2000,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      mocks.instances[0]?.emitOutput(frame1);
      expect(canvas.width).toBe(1280);
      expect(canvas.height).toBe(720);
      expect(drawCalls).toBe(1);
      expect(frame1.closed).toBe(true);

      // Delta now flows through without extra isConfigSupported call.
      const okDelta = await controller.decodeChunk(
        { codec: "vp9", keyframe: false, timestampUs: 3000, width: 1280, height: 720, revision: 3 },
        new Uint8Array([40, 50]),
      );
      expect(okDelta).toBe(true);
      expect(mocks.instances[0]?.decodedChunks).toHaveLength(2);
      expect(mocks.getIsConfigSupportedCalls()).toBe(1);

      // VideoFrame.close() MUST run in finally even if ctx.drawImage throws.
      shouldThrowDraw = true;
      const frame2: MockVideoFrame = {
        displayWidth: 1280,
        displayHeight: 720,
        codedWidth: 1280,
        codedHeight: 720,
        timestamp: 3000,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      expect(() => mocks.instances[0]?.emitOutput(frame2)).toThrow("canvas boom");
      expect(frame2.closed).toBe(true);

      // Resolution change requires a keyframe and disposes the old decoder cleanly.
      shouldThrowDraw = false;
      const deltaAfterResize = await controller.decodeChunk(
        { codec: "avc1", keyframe: false, timestampUs: 4000, width: 800, height: 600, revision: 4 },
        new Uint8Array([9]),
      );
      expect(deltaAfterResize).toBe(false);
      const reconfigKey = await controller.decodeChunk(
        { codec: "avc1", keyframe: true, timestampUs: 5000, width: 800, height: 600, revision: 5 },
        new Uint8Array([9, 8, 7]),
      );
      expect(reconfigKey).toBe(true);
      expect(mocks.instances).toHaveLength(2);
      expect(mocks.instances[0]?.closeCount).toBe(1);
      expect(mocks.instances[1]?.configuredWith?.codec).toBe("avc1.42001f");

      controller.close();
      expect(mocks.instances[1]?.closeCount).toBe(1);
    } finally {
      mocks.restore();
    }
  });

  test("falls back cleanly on unsupported codec, decode error, and missing WebCodecs globals", async () => {
    const unsupportedMocks = installWebCodecsMocks({ supported: false });
    const reasons: string[] = [];
    try {
      const controller = createWebCodecsDecoderController({
        getCanvas: () => null,
        onFallback: (reason) => reasons.push(reason),
      });
      const ok = await controller.decodeChunk(
        { codec: "av01", keyframe: true, timestampUs: 0, width: 640, height: 480, revision: 1 },
        new Uint8Array([1, 2]),
      );
      expect(ok).toBe(false);
      expect(controller.getState().fallbackReason).toBe("codec_unsupported");
      expect(reasons).toEqual(["codec_unsupported"]);
    } finally {
      unsupportedMocks.restore();
    }

    const errorMocks = installWebCodecsMocks({ supported: true });
    const errReasons: string[] = [];
    try {
      const controller = createWebCodecsDecoderController({
        getCanvas: () => null,
        onFallback: (reason) => errReasons.push(reason),
      });
      const ok = await controller.decodeChunk(
        { codec: "vp8", keyframe: true, timestampUs: 0, width: 640, height: 480, revision: 1 },
        new Uint8Array([1, 2]),
      );
      expect(ok).toBe(true);
      errorMocks.instances[0]?.emitError(new Error("corrupt bitstream"));
      expect(controller.getState().fallbackReason).toBe("decode_error");
      expect(errReasons).toEqual(["decode_error"]);
      expect(errorMocks.instances[0]?.closeCount).toBe(1);

      // Reset clears fallback and allows recovery.
      controller.reset();
      expect(controller.getState().fallbackReason).toBeNull();
      expect(controller.getState().waitingForKeyframe).toBe(true);
    } finally {
      errorMocks.restore();
    }

    // Missing WebCodecs globals report webcodecs_unavailable.
    const noGlobals = createWebCodecsDecoderController({ getCanvas: () => null });
    expect(noGlobals.getState().supported).toBe(false);
    expect(noGlobals.getState().fallbackReason).toBe("webcodecs_unavailable");
    expect(
      await noGlobals.decodeChunk(
        { codec: "vp8", keyframe: true, timestampUs: 0, width: 640, height: 480, revision: 1 },
        new Uint8Array([1]),
      ),
    ).toBe(false);
  });
});
