import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { WebCodecsCodec, WebCodecsFrameHeader } from "@hansonhub/contracts/relay-protocol";

export type WebCodecsFallbackReason =
  | "disabled"
  | "webcodecs_unavailable"
  | "codec_unsupported"
  | "invalid_codec_config"
  | "configure_error"
  | "decode_error";

export interface DecodedFrameMeta {
  width: number;
  height: number;
  timestampUs: number;
  revision: number;
}

export interface WebCodecsDecoderState {
  supported: boolean;
  ready: boolean;
  waitingForKeyframe: boolean;
  activeCodec: WebCodecsCodec | null;
  fallbackReason: WebCodecsFallbackReason | null;
}

export interface WebCodecsDecoderControllerOptions {
  getCanvas: () => HTMLCanvasElement | null;
  enabled?: boolean;
  onFallback?: (reason: WebCodecsFallbackReason) => void;
  onFrameDecoded?: (meta: DecodedFrameMeta) => void;
  onStateChange?: (state: WebCodecsDecoderState) => void;
}

export interface WebCodecsDecoderController {
  getState: () => WebCodecsDecoderState;
  decodeChunk: (header: WebCodecsFrameHeader, payload: Uint8Array) => Promise<boolean>;
  reset: () => void;
  close: () => void;
}

const CODEC_STRINGS: Readonly<Record<WebCodecsCodec, string>> = {
  vp8: "vp8",
  vp9: "vp09.00.10.08",
  avc1: "avc1.42001f",
  av01: "av01.0.04M.08",
};

/** Feature-detect browser WebCodecs video decoding support. */
export function isWebCodecsAvailable(): boolean {
  return typeof VideoDecoder === "function" && typeof EncodedVideoChunk === "function";
}

/** Map a compact protocol codec tag to a canonical WebCodecs MIME codec string. */
export function toWebCodecsCodecString(codec: WebCodecsCodec): string {
  return CODEC_STRINGS[codec];
}

function decodeCodecDescription(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function buildConfigKey(header: WebCodecsFrameHeader): string {
  return `${toWebCodecsCodecString(header.codec)}:${header.width}x${header.height}:${header.codecConfigBase64 ?? ""}`;
}

function initialState(enabled: boolean): WebCodecsDecoderState {
  const available = isWebCodecsAvailable();
  return {
    supported: enabled && available,
    ready: false,
    waitingForKeyframe: true,
    activeCodec: null,
    fallbackReason: enabled ? (available ? null : "webcodecs_unavailable") : "disabled",
  };
}

/**
 * Pure lifecycle controller wrapping `VideoDecoder` with keyframe gating, codec/resolution
 * reconfiguration, guaranteed `VideoFrame.close()` cleanup in `finally`, and WebP fallback signaling.
 */
export function createWebCodecsDecoderController(
  options: WebCodecsDecoderControllerOptions,
): WebCodecsDecoderController {
  let enabled = options.enabled !== false;
  let decoder: VideoDecoder | null = null;
  let activeConfigKey: string | null = null;
  let latestRevision = 0;
  let epoch = 0;
  let closed = false;
  const supportCache = new Map<string, boolean>();
  let state = initialState(enabled);

  const emitState = (next: Partial<WebCodecsDecoderState>): void => {
    state = { ...state, ...next };
    options.onStateChange?.(state);
  };

  const disposeDecoder = (): void => {
    const current = decoder;
    decoder = null;
    activeConfigKey = null;
    if (current && current.state !== "closed") {
      try {
        current.close();
      } catch {
        // Ignore close errors during teardown or after codec failure.
      }
    }
  };

  const triggerFallback = (reason: WebCodecsFallbackReason): void => {
    disposeDecoder();
    emitState({ ready: false, waitingForKeyframe: true, activeCodec: null, fallbackReason: reason });
    options.onFallback?.(reason);
  };

  const handleDecodedFrame = (frame: VideoFrame, expectedEpoch: number): void => {
    try {
      if (closed || expectedEpoch !== epoch) return;
      const canvas = options.getCanvas();
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      const width = frame.displayWidth || frame.codedWidth || canvas.width;
      const height = frame.displayHeight || frame.codedHeight || canvas.height;
      if (width > 0 && height > 0 && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.drawImage(frame, 0, 0, width, height);
      options.onFrameDecoded?.({ width, height, timestampUs: frame.timestamp, revision: latestRevision });
    } finally {
      frame.close();
    }
  };

  const ensureConfigured = async (header: WebCodecsFrameHeader): Promise<boolean> => {
    const configKey = buildConfigKey(header);
    if (decoder && decoder.state === "configured" && activeConfigKey === configKey) return true;

    const description = header.codecConfigBase64 ? decodeCodecDescription(header.codecConfigBase64) : undefined;
    if (header.codecConfigBase64 && !description) {
      triggerFallback("invalid_codec_config");
      return false;
    }

    const config: VideoDecoderConfig = {
      codec: toWebCodecsCodecString(header.codec),
      codedWidth: header.width,
      codedHeight: header.height,
      optimizeForLatency: true,
      ...(description ? { description } : {}),
    };

    const myEpoch = epoch;
    let isSupported = supportCache.get(configKey);
    if (isSupported === undefined) {
      try {
        isSupported = (await VideoDecoder.isConfigSupported(config)).supported === true;
      } catch {
        isSupported = false;
      }
      supportCache.set(configKey, isSupported);
    }

    if (closed || myEpoch !== epoch) return false;
    if (!isSupported) {
      triggerFallback("codec_unsupported");
      return false;
    }

    disposeDecoder();
    try {
      const nextDecoder = new VideoDecoder({
        output: (frame) => handleDecodedFrame(frame, myEpoch),
        error: () => {
          if (!closed && myEpoch === epoch) triggerFallback("decode_error");
        },
      });
      nextDecoder.configure(config);
      decoder = nextDecoder;
      activeConfigKey = configKey;
      emitState({ supported: true, ready: true, waitingForKeyframe: true, activeCodec: header.codec, fallbackReason: null });
      return true;
    } catch {
      triggerFallback("configure_error");
      return false;
    }
  };

  const decodeChunk = async (header: WebCodecsFrameHeader, payload: Uint8Array): Promise<boolean> => {
    if (closed || payload.byteLength === 0) return false;
    enabled = options.enabled !== false;
    if (!enabled) {
      if (state.fallbackReason !== "disabled") triggerFallback("disabled");
      return false;
    }
    if (!isWebCodecsAvailable()) {
      if (state.fallbackReason !== "webcodecs_unavailable") triggerFallback("webcodecs_unavailable");
      return false;
    }
    if (state.waitingForKeyframe && !header.keyframe) return false;

    const myEpoch = epoch;
    const configKey = buildConfigKey(header);
    const needsReconfigure = !decoder || decoder.state !== "configured" || activeConfigKey !== configKey;
    if (needsReconfigure && !header.keyframe) return false;

    const ready = await ensureConfigured(header);
    if (!ready || closed || myEpoch !== epoch || !decoder || decoder.state !== "configured") return false;

    try {
      latestRevision = header.revision;
      const chunk = new EncodedVideoChunk({
        type: header.keyframe ? "key" : "delta",
        timestamp: header.timestampUs,
        ...(header.durationUs !== undefined ? { duration: header.durationUs } : {}),
        data: payload,
      });
      decoder.decode(chunk);
      if (state.waitingForKeyframe && header.keyframe) emitState({ waitingForKeyframe: false });
      return true;
    } catch {
      triggerFallback("decode_error");
      return false;
    }
  };

  const reset = (): void => {
    epoch += 1;
    if (decoder && decoder.state !== "closed") {
      try {
        decoder.reset();
      } catch {
        disposeDecoder();
      }
    }
    activeConfigKey = null;
    closed = false;
    emitState(initialState(enabled));
  };

  const close = (): void => {
    closed = true;
    epoch += 1;
    disposeDecoder();
    emitState({ ready: false, waitingForKeyframe: true, activeCodec: null });
  };

  return { getState: () => state, decodeChunk, reset, close };
}

export interface UseWebCodecsDecoderOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  enabled?: boolean;
  onFallback?: (reason: WebCodecsFallbackReason) => void;
  onFrameDecoded?: (meta: DecodedFrameMeta) => void;
}

export interface UseWebCodecsDecoderResult extends WebCodecsDecoderState {
  decodeChunk: (header: WebCodecsFrameHeader, payload: Uint8Array) => Promise<boolean>;
  reset: () => void;
  close: () => void;
}

/**
 * React hook managing hardware-accelerated WebCodecs `VideoDecoder` lifecycle for takeover streams.
 * Gates on the first keyframe, closes every `VideoFrame` in `finally`, tears down cleanly on unmount,
 * and exposes `fallbackReason` so the viewer falls back to WebP canvas blitting.
 */
export function useWebCodecsDecoder({
  canvasRef,
  enabled = true,
  onFallback,
  onFrameDecoded,
}: UseWebCodecsDecoderOptions): UseWebCodecsDecoderResult {
  const onFallbackRef = useRef(onFallback);
  const onFrameDecodedRef = useRef(onFrameDecoded);
  onFallbackRef.current = onFallback;
  onFrameDecodedRef.current = onFrameDecoded;

  const [state, setState] = useState<WebCodecsDecoderState>(() => initialState(enabled));
  const controller = useMemo(
    () =>
      createWebCodecsDecoderController({
        getCanvas: () => canvasRef.current,
        enabled,
        onFallback: (reason) => onFallbackRef.current?.(reason),
        onFrameDecoded: (meta) => onFrameDecodedRef.current?.(meta),
        onStateChange: setState,
      }),
    [canvasRef, enabled],
  );

  useEffect(() => {
    controller.reset();
    return () => controller.close();
  }, [controller]);

  const decodeChunk = useCallback(
    (header: WebCodecsFrameHeader, payload: Uint8Array) => controller.decodeChunk(header, payload),
    [controller],
  );
  const reset = useCallback(() => controller.reset(), [controller]);
  const close = useCallback(() => controller.close(), [controller]);

  return { ...state, decodeChunk, reset, close };
}
