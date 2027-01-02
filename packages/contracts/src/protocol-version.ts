import { z } from "zod";

/** Current canonical wire protocol version shared by daemon, relay, and Portal. */
export const PROTOCOL_VERSION = 1;

/** Lowest peer protocol version accepted without requiring an upgrade. */
export const MIN_COMPATIBLE_PROTOCOL_VERSION = 1;

/** Header used when advertising protocol version across HTTP/WebSocket upgrades. */
export const PROTOCOL_VERSION_HEADER = "x-hansonhub-protocol-version";

/** Supported protocol capability flags negotiated at connection time. */
export const PROTOCOL_CAPABILITIES = [
  "relay_framing",
  "takeover_stream",
  "catalog_listen",
  "policy_explanations",
  "e2ee_challenges",
  "binary_deflate_v1",
  "takeover_ws_v1",
  "takeover_ws_input_v1",
  "ws_hibernation_ping_v1",
] as const;

export type ProtocolCapability = (typeof PROTOCOL_CAPABILITIES)[number];

export const ProtocolCapabilitySchema = z.enum(PROTOCOL_CAPABILITIES);

export const ProtocolHandshakeSchema = z.object({
  protocolVersion: z.number().int().positive(),
  minCompatibleProtocolVersion: z.number().int().positive().optional(),
  capabilities: z.array(z.string().min(1).max(64)).max(64).default([]),
  requiredCapabilities: z.array(z.string().min(1).max(64)).max(64).default([]),
});

export type ProtocolHandshake = z.infer<typeof ProtocolHandshakeSchema>;

export interface ProtocolVersionNegotiationInput {
  readonly localVersion?: number;
  readonly localMinCompatibleVersion?: number;
  readonly localCapabilities?: readonly string[];
  readonly peerVersion: number;
  readonly peerMinCompatibleVersion?: number;
  readonly peerCapabilities?: readonly string[];
  readonly requiredCapabilities?: readonly string[];
}

export type ProtocolNegotiationReasonCode =
  | "COMPATIBLE"
  | "INVALID_VERSION"
  | "PEER_VERSION_TOO_OLD"
  | "LOCAL_VERSION_TOO_OLD"
  | "MISSING_REQUIRED_CAPABILITY";

export interface ProtocolVersionNegotiationResult {
  readonly compatible: boolean;
  readonly negotiatedVersion: number | null;
  readonly reasonCode: ProtocolNegotiationReasonCode;
  readonly explanation: string;
  readonly sharedCapabilities: readonly string[];
  readonly missingRequiredCapabilities: readonly string[];
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/**
 * Deterministically negotiate a mutually compatible protocol version and capability set.
 * Fails closed when either peer is older than the other's minimum compatible version
 * or when any required capability is absent.
 */
export function negotiateProtocolVersion(
  input: ProtocolVersionNegotiationInput,
): ProtocolVersionNegotiationResult {
  const localVersion = input.localVersion ?? PROTOCOL_VERSION;
  const localMin = input.localMinCompatibleVersion ?? MIN_COMPATIBLE_PROTOCOL_VERSION;
  const peerVersion = input.peerVersion;
  const peerMin = input.peerMinCompatibleVersion ?? peerVersion;
  const localCaps = input.localCapabilities ?? PROTOCOL_CAPABILITIES;
  const peerCaps = input.peerCapabilities ?? [];
  const requiredCaps = input.requiredCapabilities ?? [];

  if (
    !isPositiveInteger(localVersion) ||
    !isPositiveInteger(localMin) ||
    !isPositiveInteger(peerVersion) ||
    !isPositiveInteger(peerMin) ||
    localMin > localVersion ||
    peerMin > peerVersion
  ) {
    return {
      compatible: false,
      negotiatedVersion: null,
      reasonCode: "INVALID_VERSION",
      explanation: "Protocol version negotiation failed because a version number is invalid.",
      sharedCapabilities: [],
      missingRequiredCapabilities: [...requiredCaps],
    };
  }

  if (peerVersion < localMin) {
    return {
      compatible: false,
      negotiatedVersion: null,
      reasonCode: "PEER_VERSION_TOO_OLD",
      explanation: `Peer protocol version ${peerVersion} is older than the minimum supported version ${localMin}.`,
      sharedCapabilities: [],
      missingRequiredCapabilities: [],
    };
  }

  if (localVersion < peerMin) {
    return {
      compatible: false,
      negotiatedVersion: null,
      reasonCode: "LOCAL_VERSION_TOO_OLD",
      explanation: `Local protocol version ${localVersion} is older than the peer's minimum supported version ${peerMin}.`,
      sharedCapabilities: [],
      missingRequiredCapabilities: [],
    };
  }

  const localCapSet = new Set(localCaps);
  const peerCapSet = new Set(peerCaps);
  const sharedCapabilities = [...new Set(localCaps.filter((cap) => peerCapSet.has(cap)))].sort();
  const sharedSet = new Set(sharedCapabilities);
  const missingRequiredCapabilities = [
    ...new Set(requiredCaps.filter((cap) => !localCapSet.has(cap) || !sharedSet.has(cap))),
  ].sort();

  if (missingRequiredCapabilities.length > 0) {
    return {
      compatible: false,
      negotiatedVersion: null,
      reasonCode: "MISSING_REQUIRED_CAPABILITY",
      explanation: `Protocol negotiation failed because required capabilities are unavailable: ${missingRequiredCapabilities.join(", ")}.`,
      sharedCapabilities,
      missingRequiredCapabilities,
    };
  }

  const negotiatedVersion = Math.min(localVersion, peerVersion);
  return {
    compatible: true,
    negotiatedVersion,
    reasonCode: "COMPATIBLE",
    explanation: `Negotiated compatible protocol version ${negotiatedVersion}.`,
    sharedCapabilities,
    missingRequiredCapabilities: [],
  };
}
