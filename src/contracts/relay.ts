import {
  parseRelayConfig as parseRelayConfigPure,
  type RelayConfig,
  type RelayStatusSummary,
  RELAY_BINARY_DEFLATE_CAPABILITY,
  relayLane,
} from "@hansonhub/contracts/relay";

export * from "@hansonhub/contracts/relay";

/**
 * Daemon-side wrapper defaulting `env` to `process.env` so existing callers keep working
 * while `@hansonhub/contracts/relay` stays strictly runtime-free.
 */
export function parseRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig | null {
  return parseRelayConfigPure(env);
}

/** Project just the public connection facts. Never serialize the relay config or socket errors. */
export function relayDiagnostics(status: RelayStatusSummary | undefined, daemonVersion: string) {
  const route = relayLane(status?.relayOrigin);
  const connected = status?.state === "connected";
  const caps = connected ? status.negotiatedRelayCapabilities : undefined;
  const capabilitySkew = caps && !caps.includes(RELAY_BINARY_DEFLATE_CAPABILITY)
    ? "Relay did not confirm binary_deflate_v1. Using JSON. Check lane and version alignment."
    : undefined;
  return {
    ...route, daemonVersion,
    negotiatedRelayCapabilities: caps ?? null,
    relayCompatibility: route.lane === "local" ? "local" : !connected ? "disconnected"
      : !caps ? "unconfirmed" : capabilitySkew ? "json_fallback" : "binary_enabled",
    ...(capabilitySkew ? { capabilitySkew } : {}),
  };
}
