import {
  parseRelayConfig as parseRelayConfigPure,
  type RelayConfig,
} from "@hansonhub/contracts/relay";

export * from "@hansonhub/contracts/relay";

/**
 * Daemon-side wrapper defaulting `env` to `process.env` so existing callers keep working
 * while `@hansonhub/contracts/relay` stays strictly runtime-free.
 */
export function parseRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig | null {
  return parseRelayConfigPure(env);
}
