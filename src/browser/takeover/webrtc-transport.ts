import {
  RELAY_TAKEOVER_WEBRTC_CAPABILITY,
  RELAY_TAKEOVER_WEBCODECS_CAPABILITY,
  RELAY_WEBCODECS_FLAG_KEYFRAME,
  RELAY_WEBCODECS_VERSION,
  WEBRTC_MAX_ICE_CANDIDATE_CHARS,
  WEBRTC_MAX_SDP_BYTES,
  WebCodecsFrameHeaderSchema,
  WebRtcSignalMessageSchema,
  type WebCodecsFrameHeader,
  type WebRtcSignalMessage,
} from "@hansonhub/contracts/relay-protocol";

export const WEBCODECS_PACKET_MAGIC_0 = 0x48; // 'H'
export const WEBCODECS_PACKET_MAGIC_1 = 0x48; // 'H'
export const WEBCODECS_PACKET_VERSION = RELAY_WEBCODECS_VERSION; // 0x02
export const WEBCODECS_FLAG_KEYFRAME = RELAY_WEBCODECS_FLAG_KEYFRAME; // 0x01
export const WEBCODECS_MAX_HEADER_BYTES = 16 * 1024;
export const WEBCODECS_DEFAULT_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
export const WEBRTC_DEFAULT_MAX_ICE_CANDIDATES = 64;
export const WEBRTC_DEFAULT_SESSION_TTL_MS = 30_000;
export const WEBRTC_DEFAULT_MAX_SESSIONS_PER_PROFILE = 32;

const MAX_ID_LENGTH = 128;
const SDP_PREFIX_PATTERN = /^v=0\r?\n/;
const CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export type TakeoverStreamTransport = "webrtc_webcodecs" | "ws_webcodecs" | "ws_webp";
export type WebRtcDowngradeReason = "ice_failed" | "timeout" | "decoder_error";

export interface StreamTransportSelectionInput {
  supportsWebRtc: boolean;
  supportsWebCodecs: boolean;
  directPeerAvailable: boolean;
  heavyMotion: boolean;
  iceFailed?: boolean;
  timedOut?: boolean;
  decoderError?: boolean;
}

/**
 * Select the optimal takeover streaming transport.
 * Automatically downgrades to `"ws_webp"` on ICE failure, timeout, decoder error,
 * missing WebCodecs capability, or low-motion pages where WebP keyframes are sharper.
 */
export function selectStreamTransport(input: StreamTransportSelectionInput): TakeoverStreamTransport {
  if (input.iceFailed || input.timedOut || input.decoderError) return "ws_webp";
  if (!input.supportsWebCodecs || !input.heavyMotion) return "ws_webp";
  return input.supportsWebRtc && input.directPeerAvailable ? "webrtc_webcodecs" : "ws_webcodecs";
}

export function supportsWebRtcCapability(capabilities: readonly string[] | undefined): boolean {
  return Boolean(capabilities?.includes(RELAY_TAKEOVER_WEBRTC_CAPABILITY));
}

export function supportsWebCodecsCapability(capabilities: readonly string[] | undefined): boolean {
  return Boolean(capabilities?.includes(RELAY_TAKEOVER_WEBCODECS_CAPABILITY));
}

/** Return true when bytes begin with the `HH\x02` WebCodecs packet magic header. */
export function isWebCodecsPacket(raw: ArrayBuffer | Uint8Array): boolean {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === WEBCODECS_PACKET_MAGIC_0 &&
    bytes[1] === WEBCODECS_PACKET_MAGIC_1 &&
    bytes[2] === WEBCODECS_PACKET_VERSION
  );
}

/**
 * Encode a WebCodecs frame header and chunk bytes into `HH\x02<flags><u32BE headerLen><headerJson><payload>`.
 * Distinct from `HH\x01\x00` WebP/JPEG push frames so viewers demultiplex safely in one pass.
 */
export function encodeWebCodecsPacket(
  header: WebCodecsFrameHeader,
  payloadBytes: Uint8Array,
  maxPayloadBytes: number = WEBCODECS_DEFAULT_MAX_PAYLOAD_BYTES,
): Uint8Array<ArrayBuffer> {
  const parsed = WebCodecsFrameHeaderSchema.safeParse(header);
  if (!parsed.success) {
    throw new RangeError(`Invalid WebCodecs frame header: ${parsed.error.issues[0]?.message ?? "schema mismatch"}`);
  }
  if (payloadBytes.byteLength === 0) throw new RangeError("WebCodecs frame payload must not be empty");
  if (payloadBytes.byteLength > maxPayloadBytes) {
    throw new RangeError(`WebCodecs frame payload (${payloadBytes.byteLength} bytes) exceeds limit (${maxPayloadBytes} bytes)`);
  }
  const headerBytes = textEncoder.encode(JSON.stringify(parsed.data));
  if (headerBytes.byteLength === 0 || headerBytes.byteLength > WEBCODECS_MAX_HEADER_BYTES) {
    throw new RangeError("WebCodecs frame header exceeds maximum encoded size");
  }
  const packet = new Uint8Array(8 + headerBytes.byteLength + payloadBytes.byteLength);
  packet[0] = WEBCODECS_PACKET_MAGIC_0;
  packet[1] = WEBCODECS_PACKET_MAGIC_1;
  packet[2] = WEBCODECS_PACKET_VERSION;
  packet[3] = parsed.data.keyframe ? WEBCODECS_FLAG_KEYFRAME : 0x00;
  new DataView(packet.buffer, packet.byteOffset, 8).setUint32(4, headerBytes.byteLength, false);
  packet.set(headerBytes, 8);
  packet.set(payloadBytes, 8 + headerBytes.byteLength);
  return packet;
}

/**
 * Decode an `HH\x02` WebCodecs binary packet with strict magic, flag, header, and payload checks.
 * Returns `null` on any truncation, corruption, unknown flag bit, flag/header mismatch, or bound violation.
 */
export function decodeWebCodecsPacket(
  buffer: ArrayBuffer | Uint8Array,
  maxPayloadBytes: number = WEBCODECS_DEFAULT_MAX_PAYLOAD_BYTES,
): { header: WebCodecsFrameHeader; payload: Uint8Array<ArrayBuffer> } | null {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isWebCodecsPacket(bytes)) return null;
  const flags = bytes[3] ?? 0;
  if ((flags & ~WEBCODECS_FLAG_KEYFRAME) !== 0) return null;

  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, false);
  if (headerLen === 0 || headerLen > WEBCODECS_MAX_HEADER_BYTES || 8 + headerLen >= bytes.byteLength) return null;
  const payloadLen = bytes.byteLength - (8 + headerLen);
  if (payloadLen <= 0 || payloadLen > maxPayloadBytes) return null;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(textDecoder.decode(bytes.subarray(8, 8 + headerLen)));
  } catch {
    return null;
  }
  const parsedHeader = WebCodecsFrameHeaderSchema.safeParse(parsedJson);
  if (!parsedHeader.success) return null;
  if (((flags & WEBCODECS_FLAG_KEYFRAME) !== 0) !== parsedHeader.data.keyframe) return null;

  const payload =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer, 8 + headerLen)
      : new Uint8Array(bytes.subarray(8 + headerLen));
  return { header: parsedHeader.data, payload };
}

export type WebRtcSessionState = "offer_received" | "offer_sent" | "answer_received" | "connected" | "failed" | "closed";

export interface QueuedIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
  receivedAt: number;
}

export interface WebRtcSessionSnapshot {
  profileId: string;
  peerId: string;
  sessionId: string;
  generation: number;
  state: WebRtcSessionState;
  queuedIceCount: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  downgradeReason: WebRtcDowngradeReason | null;
}

interface InternalWebRtcSession {
  profileId: string;
  peerId: string;
  sessionId: string;
  generation: number;
  state: WebRtcSessionState;
  offerSdp: string | null;
  answerSdp: string | null;
  iceCandidates: QueuedIceCandidate[];
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  downgradeReason: WebRtcDowngradeReason | null;
}

export type WebRtcSignalErrorCode =
  | "INVALID_PROFILE_ID"
  | "INVALID_SIGNAL"
  | "CAPABILITY_MISSING"
  | "INVALID_SDP"
  | "INVALID_ICE_CANDIDATE"
  | "PEER_MISMATCH"
  | "SESSION_MISMATCH"
  | "SESSION_NOT_FOUND"
  | "SESSION_EXPIRED"
  | "SESSION_LIMIT_REACHED"
  | "STALE_GENERATION"
  | "INVALID_STATE"
  | "ICE_QUEUE_FULL";

export type WebRtcSignalResult =
  | { ok: true; action: WebRtcSignalMessage["type"]; session: WebRtcSessionSnapshot; fallbackTransport: TakeoverStreamTransport | null }
  | { ok: false; code: WebRtcSignalErrorCode; message: string; fallbackTransport: "ws_webp" };

export interface HandleWebRtcSignalInput {
  profileId: string;
  signal: unknown;
  expectedSessionId?: string;
  expectedPeerId?: string;
  negotiatedCapabilities?: readonly string[];
}

export interface TakeoverWebRtcTransportOptions {
  maxIceCandidates?: number;
  sessionTtlMs?: number;
  maxSessionsPerProfile?: number;
  now?: () => number;
}

const isValidProfileId = (id: string): boolean => typeof id === "string" && id.trim().length > 0 && id.length <= MAX_ID_LENGTH;
const isValidSdp = (sdp: string): boolean =>
  Boolean(sdp) && !sdp.includes("\0") && SDP_PREFIX_PATTERN.test(sdp) && textEncoder.encode(sdp).byteLength <= WEBRTC_MAX_SDP_BYTES;
const isValidIceCandidate = (c: string): boolean =>
  Boolean(c) && c.length <= WEBRTC_MAX_ICE_CANDIDATE_CHARS && !CONTROL_CHAR_PATTERN.test(c);
const fail = (code: WebRtcSignalErrorCode, message: string): WebRtcSignalResult => ({ ok: false, code, message, fallbackTransport: "ws_webp" });

function toSnapshot(s: InternalWebRtcSession): WebRtcSessionSnapshot {
  return {
    profileId: s.profileId, peerId: s.peerId, sessionId: s.sessionId, generation: s.generation,
    state: s.state, queuedIceCount: s.iceCandidates.length, createdAt: s.createdAt,
    updatedAt: s.updatedAt, expiresAt: s.expiresAt, downgradeReason: s.downgradeReason,
  };
}

/**
 * Manages per-profile, per-viewer WebRTC signaling state with monotonic generation fencing,
 * strict session/peer ownership validation, bounded ICE candidate queueing, and TTL expiry.
 */
export class TakeoverWebRtcTransportManager {
  private readonly profiles = new Map<string, Map<string, InternalWebRtcSession>>();
  private readonly maxIceCandidates: number;
  private readonly sessionTtlMs: number;
  private readonly maxSessionsPerProfile: number;
  private readonly now: () => number;

  constructor(options: TakeoverWebRtcTransportOptions = {}) {
    this.maxIceCandidates = options.maxIceCandidates ?? WEBRTC_DEFAULT_MAX_ICE_CANDIDATES;
    this.sessionTtlMs = options.sessionTtlMs ?? WEBRTC_DEFAULT_SESSION_TTL_MS;
    this.maxSessionsPerProfile = options.maxSessionsPerProfile ?? WEBRTC_DEFAULT_MAX_SESSIONS_PER_PROFILE;
    this.now = options.now ?? (() => Date.now());
  }

  /** Remove all sessions whose TTL has elapsed and return the number purged. */
  pruneExpired(nowMs: number = this.now()): number {
    let removed = 0;
    for (const [profileId, peers] of this.profiles) {
      for (const [peerId, session] of peers) {
        if (nowMs >= session.expiresAt) {
          session.iceCandidates.length = 0;
          peers.delete(peerId);
          removed += 1;
        }
      }
      if (peers.size === 0) this.profiles.delete(profileId);
    }
    return removed;
  }

  /** Validate and apply an inbound WebRTC signaling message for a profile/peer pair. */
  handleSignal(input: HandleWebRtcSignalInput): WebRtcSignalResult {
    const nowMs = this.now();
    this.pruneExpired(nowMs);
    if (!isValidProfileId(input.profileId)) return fail("INVALID_PROFILE_ID", "Invalid profile identifier for WebRTC signaling");
    if (input.negotiatedCapabilities !== undefined && !supportsWebRtcCapability(input.negotiatedCapabilities)) {
      return fail("CAPABILITY_MISSING", `Peer did not negotiate required capability "${RELAY_TAKEOVER_WEBRTC_CAPABILITY}"`);
    }
    const parsed = WebRtcSignalMessageSchema.safeParse(input.signal);
    if (!parsed.success) return fail("INVALID_SIGNAL", parsed.error.issues[0]?.message ?? "Malformed WebRTC signaling message");
    const signal = parsed.data;
    if (input.expectedPeerId !== undefined && input.expectedPeerId !== signal.peerId) {
      return fail("PEER_MISMATCH", "Signal peerId does not match authenticated peer");
    }
    if (input.expectedSessionId !== undefined && input.expectedSessionId !== signal.sessionId) {
      return fail("SESSION_MISMATCH", "Signal sessionId does not match active session");
    }
    const existing = this.profiles.get(input.profileId)?.get(signal.peerId);
    switch (signal.type) {
      case "offer": return this.applyOffer(input.profileId, signal, existing, nowMs, "offer_received");
      case "answer": return this.applyAnswer(signal, existing, nowMs);
      case "ice_candidate": return this.applyIceCandidate(signal, existing, nowMs);
      case "close": return this.applyClose(input.profileId, signal, existing, nowMs);
    }
  }

  /** Register a daemon-initiated SDP offer under the same fencing and bounds rules. */
  registerLocalOffer(profileId: string, peerId: string, sessionId: string, generation: number, sdp: string): WebRtcSignalResult {
    const nowMs = this.now();
    this.pruneExpired(nowMs);
    if (!isValidProfileId(profileId)) return fail("INVALID_PROFILE_ID", "Invalid profile identifier for WebRTC offer");
    const parsed = WebRtcSignalMessageSchema.safeParse({ type: "offer", peerId, sessionId, generation, sdp });
    if (!parsed.success || parsed.data.type !== "offer") return fail("INVALID_SIGNAL", "Invalid local WebRTC offer payload");
    return this.applyOffer(profileId, parsed.data, this.profiles.get(profileId)?.get(parsed.data.peerId), nowMs, "offer_sent");
  }

  /** Mark an active signaling session as connected after ICE/DTLS establishment. */
  markConnected(profileId: string, peerId: string, sessionId: string, generation: number): boolean {
    this.pruneExpired();
    const session = this.profiles.get(profileId)?.get(peerId);
    if (!session || session.sessionId !== sessionId || session.generation !== generation) return false;
    if (session.state === "closed" || session.state === "failed") return false;
    session.state = "connected";
    session.downgradeReason = null;
    session.updatedAt = this.now();
    session.expiresAt = session.updatedAt + this.sessionTtlMs;
    return true;
  }

  /** Record a transport or decoder failure so selection cleanly downgrades to `"ws_webp"`. */
  markFailure(profileId: string, peerId: string, reason: WebRtcDowngradeReason): TakeoverStreamTransport {
    const session = this.profiles.get(profileId)?.get(peerId);
    if (session) {
      session.state = "failed";
      session.downgradeReason = reason;
      session.iceCandidates.length = 0;
      session.updatedAt = this.now();
    }
    return "ws_webp";
  }

  /** Select the effective transport for a session, honoring recorded downgrade failures. */
  selectTransportForSession(profileId: string, peerId: string, input: StreamTransportSelectionInput): TakeoverStreamTransport {
    this.pruneExpired();
    const reason = this.profiles.get(profileId)?.get(peerId)?.downgradeReason;
    return selectStreamTransport({
      ...input,
      iceFailed: input.iceFailed || reason === "ice_failed",
      timedOut: input.timedOut || reason === "timeout",
      decoderError: input.decoderError || reason === "decoder_error",
    });
  }

  /** Drain queued ICE candidates only when caller matches owning sessionId and generation. */
  drainIceCandidates(profileId: string, peerId: string, sessionId: string, generation: number): QueuedIceCandidate[] {
    this.pruneExpired();
    const session = this.profiles.get(profileId)?.get(peerId);
    if (!session || session.sessionId !== sessionId || session.generation !== generation) return [];
    const drained = session.iceCandidates.slice();
    session.iceCandidates.length = 0;
    return drained;
  }

  /** Return a snapshot of the active non-expired session, or `null` if absent. */
  getSession(profileId: string, peerId: string): WebRtcSessionSnapshot | null {
    this.pruneExpired();
    const session = this.profiles.get(profileId)?.get(peerId);
    return session ? toSnapshot(session) : null;
  }

  closeSession(profileId: string, peerId: string): boolean {
    const peers = this.profiles.get(profileId);
    const session = peers?.get(peerId);
    if (!peers || !session) return false;
    session.state = "closed";
    session.iceCandidates.length = 0;
    peers.delete(peerId);
    if (peers.size === 0) this.profiles.delete(profileId);
    return true;
  }

  closeProfile(profileId: string): number {
    const peers = this.profiles.get(profileId);
    if (!peers) return 0;
    const count = peers.size;
    for (const session of peers.values()) {
      session.state = "closed";
      session.iceCandidates.length = 0;
    }
    this.profiles.delete(profileId);
    return count;
  }

  clear(): void {
    for (const peers of this.profiles.values()) {
      for (const session of peers.values()) session.iceCandidates.length = 0;
    }
    this.profiles.clear();
  }

  getActiveSessionCount(): number {
    this.pruneExpired();
    let total = 0;
    for (const peers of this.profiles.values()) total += peers.size;
    return total;
  }

  private applyOffer(
    profileId: string,
    signal: Extract<WebRtcSignalMessage, { type: "offer" }>,
    existing: InternalWebRtcSession | undefined,
    nowMs: number,
    initialState: "offer_received" | "offer_sent",
  ): WebRtcSignalResult {
    if (!isValidSdp(signal.sdp)) return fail("INVALID_SDP", "Offer SDP is malformed or exceeds 64 KiB limit");
    if (existing) {
      if (existing.sessionId !== signal.sessionId) {
        return fail("SESSION_MISMATCH", "Active WebRTC session is already owned by a different sessionId");
      }
      if (signal.generation <= existing.generation) {
        return fail("STALE_GENERATION", `Offer generation ${signal.generation} must exceed active generation ${existing.generation}`);
      }
      existing.generation = signal.generation;
      existing.state = initialState;
      existing.offerSdp = signal.sdp;
      existing.answerSdp = null;
      existing.iceCandidates.length = 0;
      existing.downgradeReason = null;
      existing.updatedAt = nowMs;
      existing.expiresAt = nowMs + this.sessionTtlMs;
      return { ok: true, action: "offer", session: toSnapshot(existing), fallbackTransport: null };
    }
    let peers = this.profiles.get(profileId);
    if (!peers) {
      peers = new Map();
      this.profiles.set(profileId, peers);
    }
    if (peers.size >= this.maxSessionsPerProfile) {
      return fail("SESSION_LIMIT_REACHED", `Profile reached maximum concurrent WebRTC sessions (${this.maxSessionsPerProfile})`);
    }
    const session: InternalWebRtcSession = {
      profileId, peerId: signal.peerId, sessionId: signal.sessionId, generation: signal.generation,
      state: initialState, offerSdp: signal.sdp, answerSdp: null, iceCandidates: [],
      createdAt: nowMs, updatedAt: nowMs, expiresAt: nowMs + this.sessionTtlMs, downgradeReason: null,
    };
    peers.set(signal.peerId, session);
    return { ok: true, action: "offer", session: toSnapshot(session), fallbackTransport: null };
  }

  private applyAnswer(
    signal: Extract<WebRtcSignalMessage, { type: "answer" }>,
    existing: InternalWebRtcSession | undefined,
    nowMs: number,
  ): WebRtcSignalResult {
    if (!isValidSdp(signal.sdp)) return fail("INVALID_SDP", "Answer SDP is malformed or exceeds 64 KiB limit");
    if (!existing) return fail("SESSION_NOT_FOUND", "No active WebRTC session found for answer");
    if (existing.sessionId !== signal.sessionId) return fail("SESSION_MISMATCH", "Answer sessionId does not match owning session");
    if (signal.generation !== existing.generation) {
      return fail("STALE_GENERATION", `Answer generation ${signal.generation} does not match active generation ${existing.generation}`);
    }
    if (existing.state !== "offer_received" && existing.state !== "offer_sent") {
      return fail("INVALID_STATE", `Cannot apply answer in state "${existing.state}"`);
    }
    existing.answerSdp = signal.sdp;
    existing.state = "answer_received";
    existing.updatedAt = nowMs;
    existing.expiresAt = nowMs + this.sessionTtlMs;
    return { ok: true, action: "answer", session: toSnapshot(existing), fallbackTransport: null };
  }

  private applyIceCandidate(
    signal: Extract<WebRtcSignalMessage, { type: "ice_candidate" }>,
    existing: InternalWebRtcSession | undefined,
    nowMs: number,
  ): WebRtcSignalResult {
    if (!isValidIceCandidate(signal.candidate)) return fail("INVALID_ICE_CANDIDATE", "ICE candidate is malformed or exceeds 2 KiB limit");
    if (!existing) return fail("SESSION_NOT_FOUND", "No active WebRTC session found for ICE candidate");
    if (existing.sessionId !== signal.sessionId) return fail("SESSION_MISMATCH", "ICE candidate sessionId does not match owning session");
    if (signal.generation !== existing.generation) {
      return fail("STALE_GENERATION", `ICE candidate generation ${signal.generation} does not match active generation ${existing.generation}`);
    }
    if (existing.state === "closed" || existing.state === "failed") {
      return fail("INVALID_STATE", `Cannot queue ICE candidate in state "${existing.state}"`);
    }
    if (existing.iceCandidates.length >= this.maxIceCandidates) {
      return fail("ICE_QUEUE_FULL", `ICE candidate queue reached limit (${this.maxIceCandidates})`);
    }
    existing.iceCandidates.push({
      candidate: signal.candidate, sdpMid: signal.sdpMid ?? null,
      sdpMLineIndex: signal.sdpMLineIndex ?? null, usernameFragment: signal.usernameFragment ?? null,
      receivedAt: nowMs,
    });
    existing.updatedAt = nowMs;
    existing.expiresAt = nowMs + this.sessionTtlMs;
    return { ok: true, action: "ice_candidate", session: toSnapshot(existing), fallbackTransport: null };
  }

  private applyClose(
    profileId: string,
    signal: Extract<WebRtcSignalMessage, { type: "close" }>,
    existing: InternalWebRtcSession | undefined,
    nowMs: number,
  ): WebRtcSignalResult {
    if (!existing) return fail("SESSION_NOT_FOUND", "No active WebRTC session found to close");
    if (existing.sessionId !== signal.sessionId) return fail("SESSION_MISMATCH", "Close sessionId does not match owning session");
    if (signal.generation < existing.generation) {
      return fail("STALE_GENERATION", `Close generation ${signal.generation} is older than active generation ${existing.generation}`);
    }
    existing.state = "closed";
    existing.updatedAt = nowMs;
    const snapshot = toSnapshot(existing);
    existing.iceCandidates.length = 0;
    const peers = this.profiles.get(profileId);
    if (peers) {
      peers.delete(signal.peerId);
      if (peers.size === 0) this.profiles.delete(profileId);
    }
    return { ok: true, action: "close", session: snapshot, fallbackTransport: "ws_webp" };
  }
}
