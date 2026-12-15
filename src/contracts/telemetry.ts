/**
 * Canonical privacy-first telemetry contract and single CLI `trackCliEvent()` wrapper.
 * Mirrors hansonhub-cloud/functions/api/t.ts and site/js/telemetry.js.
 *
 * Guarantees:
 * - Zero outbound requests in Guest Mode (unpaired local nodes).
 * - Honors HANSONHUB_TELEMETRY=0, DO_NOT_TRACK=1, and local node_settings.telemetryEnabled=false.
 * - Hard-strips URLs, origins, domains, profile names, tokens, cookies, emails, and page payloads.
 * - Discards IPs (`$ip: null`) and disables person profiles (`$process_person_profile: false`).
 */

export const TELEMETRY_SURFACES = ["site", "portal", "cli"] as const;
export type TelemetrySurface = (typeof TELEMETRY_SURFACES)[number];

export const ALLOWED_WEB_TELEMETRY_EVENTS = [
  "site_cta_clicked",
  "site_copy_command",
  "site_waitlist_submitted",
  "site_route_viewed",
  "portal_signed_in",
  "portal_tab_viewed",
  "portal_policy_saved",
  "portal_approval_decided",
  "portal_proposal_decided",
  "portal_pause_toggled",
  "portal_privacy_exported",
  "portal_privacy_purged",
  "portal_billing_started",
] as const;

export const ALLOWED_CLI_TELEMETRY_EVENTS = [
  "cli_command_run",
  "cli_doctor_run",
  "cli_daily_heartbeat",
  "cli_watchdog_restart",
] as const;

export type AllowedCliTelemetryEvent = (typeof ALLOWED_CLI_TELEMETRY_EVENTS)[number];
export type AllowedWebTelemetryEvent = (typeof ALLOWED_WEB_TELEMETRY_EVENTS)[number];
export type AllowedTelemetryEvent = AllowedCliTelemetryEvent | AllowedWebTelemetryEvent;

const CLI_EVENT_SET = new Set<string>(ALLOWED_CLI_TELEMETRY_EVENTS);

export const ALLOWED_TELEMETRY_PROPERTY_KEYS = new Set<string>([
  "surface",
  "command",
  "os",
  "version",
  "transport",
  "ok",
  "checks_failed",
  "route",
  "cta",
  "client",
  "plan_tier",
  "scope_level",
  "tier",
  "decision",
  "provider",
  "paused",
]);

const FORBIDDEN_KEY_PATTERN =
  /(url|origin|domain|host|email|token|cookie|secret|password|html|dom|screenshot|profile_name|selector|ip)/i;

export interface CliTelemetryOptions {
  readonly isPaired: boolean;
  readonly telemetryEnabled: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly apiKey?: string;
  readonly host?: string;
  readonly anonymousNodeHash?: string;
  readonly fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/** Check whether CLI telemetry is permitted (strictly false in Guest Mode or on any opt-out signal). */
export function isCliTelemetryAllowed(options: CliTelemetryOptions): boolean {
  if (!options.isPaired || !options.telemetryEnabled) {
    return false;
  }
  const env = options.env ?? process.env;
  if (env.HANSONHUB_TELEMETRY === "0" || env.HANSONHUB_TELEMETRY === "false") {
    return false;
  }
  if (env.DO_NOT_TRACK === "1" || env.DO_NOT_TRACK === "true") {
    return false;
  }
  return true;
}

/** Strip every non-allowlisted or potentially sensitive property before serialization. */
export function sanitizeTelemetryProperties(
  raw: Record<string, unknown> | undefined
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return safe;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED_TELEMETRY_PROPERTY_KEYS.has(key) || FORBIDDEN_KEY_PATTERN.test(key)) {
      continue;
    }
    if (typeof value === "string") {
      safe[key] = value.slice(0, 64);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === "boolean") {
      safe[key] = value;
    }
  }
  return safe;
}

/**
 * Emit one allowlisted anonymous CLI telemetry event through PostHog capture API.
 * Returns false immediately with zero network traffic in Guest Mode or when opted out.
 */
export async function trackCliEvent(
  event: AllowedCliTelemetryEvent,
  properties: Record<string, unknown>,
  options: CliTelemetryOptions
): Promise<boolean> {
  if (!CLI_EVENT_SET.has(event) || !isCliTelemetryAllowed(options)) {
    return false;
  }

  const env = options.env ?? process.env;
  const apiKey = (options.apiKey ?? env.HANSONHUB_POSTHOG_KEY ?? "").trim();
  if (!apiKey) {
    return false;
  }

  const endpointHost = (options.host ?? env.HANSONHUB_POSTHOG_HOST ?? "https://us.i.posthog.com")
    .trim()
    .replace(/\/+$/, "");

  const safeProps = {
    ...sanitizeTelemetryProperties(properties),
    surface: "cli",
    os: process.platform,
    $ip: null,
    $process_person_profile: false,
  };

  const fetchFn = options.fetchImpl ?? ((input, init) => fetch(input, init));
  try {
    const res = await fetchFn(`${endpointHost}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        event,
        distinct_id: options.anonymousNodeHash || "anon_cli",
        properties: safeProps,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
