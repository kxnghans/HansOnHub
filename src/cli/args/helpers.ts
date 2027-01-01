import { RelayNodeIdSchema, parseRelayOrigin } from "../../contracts/relay";
import {
  DisplayNameSchema,
  HansonError,
  SafeIdentifierSchema,
} from "../../contracts/schemas";
import {
  ALL_CONFIG_KEYS,
  isAllConfigKey,
  type AllConfigKey,
} from "../../core/config-store";
import { getCommandSpec, type CliCommandSpecId } from "./specs";

interface FlagSpec {
  readonly valueFlags: ReadonlySet<string>;
  readonly booleanFlags: ReadonlySet<string>;
}

export interface ExtractedArgs {
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
}

/** Parse and validate argv against a single `CliCommandSpec` entry (flags + positional count). */
export function parseAgainstSpec(rawArgs: readonly string[], id: CliCommandSpecId): ExtractedArgs {
  const spec = getCommandSpec(id);
  const extracted = extractArgs(rawArgs, {
    valueFlags: new Set(spec.valueFlags),
    booleanFlags: new Set(spec.booleanFlags),
  });
  requireExactPositionals(extracted.positionals, spec.exactPositionals, spec.usage);
  return extracted;
}

/**
 * Split raw argv into positional tokens and validated flags.
 * Supports both `--flag value` and `--flag=value` while rejecting unknown options early.
 */
function extractArgs(rawArgs: readonly string[], spec: FlagSpec): ExtractedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < rawArgs.length; i += 1) {
    const token = rawArgs[i];
    if (token === undefined) {
      continue;
    }

    if (token === "--") {
      for (let j = i + 1; j < rawArgs.length; j += 1) {
        const rest = rawArgs[j];
        if (rest !== undefined) {
          positionals.push(rest);
        }
      }
      break;
    }

    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    const eqIndex = token.indexOf("=");
    const flagName = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    if (spec.booleanFlags.has(flagName)) {
      if (inlineValue !== undefined) {
        throw new HansonError("VALIDATION_ERROR", `Flag ${flagName} does not accept a value`);
      }
      flags.set(flagName, true);
      continue;
    }

    if (spec.valueFlags.has(flagName)) {
      let value = inlineValue;
      if (value === undefined) {
        const next = rawArgs[i + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new HansonError("VALIDATION_ERROR", `Missing value for flag ${flagName}`);
        }
        value = next;
        i += 1;
      }
      flags.set(flagName, value);
      continue;
    }

    throw new HansonError("VALIDATION_ERROR", `Unknown flag: ${flagName}`);
  }

  return { positionals, flags };
}

export function getStringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === "string" ? value : undefined;
}

export function getBooleanFlag(flags: Map<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true;
}

/** Validate an optional `--port` flag against valid TCP port bounds. */
export function parseOptionalPort(flags: Map<string, string | boolean>): number | undefined {
  const raw = getStringFlag(flags, "--port");
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new HansonError("VALIDATION_ERROR", "Port must be an integer between 1 and 65535");
  }
  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HansonError("VALIDATION_ERROR", "Port must be an integer between 1 and 65535");
  }
  return port;
}

function requireExactPositionals(positionals: readonly string[], count: number, usage: string): void {
  if (positionals.length !== count) {
    throw new HansonError("VALIDATION_ERROR", `Usage: ${usage}`);
  }
}

export function parseProfileId(raw: string): string {
  const parsed = SafeIdentifierSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid profileId "${raw}": use 1 to 64 characters starting with a letter or digit (letters, digits, "-", or "_")`
    );
  }
  return parsed.data;
}

export function parseDisplayName(raw: string, label: string): string {
  const parsed = DisplayNameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError("VALIDATION_ERROR", `${label} must be 1 to 80 characters`);
  }
  return parsed.data;
}

export function parseNonEmptyId(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new HansonError("VALIDATION_ERROR", `${label} is required`);
  }
  return trimmed;
}

export function parseOptionalRelayUrl(flags: Map<string, string | boolean>): string | undefined {
  const raw = getStringFlag(flags, "--relay-url");
  if (raw === undefined) {
    return undefined;
  }
  return parseRelayOrigin(raw);
}

export function parseOptionalRelayNodeId(flags: Map<string, string | boolean>): string | undefined {
  const raw = getStringFlag(flags, "--node-id");
  if (raw === undefined) {
    return undefined;
  }
  const parsed = RelayNodeIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid --node-id"
    );
  }
  return parsed.data;
}

export function parseConfigKey(raw: string): AllConfigKey {
  const trimmed = raw.trim();
  if (!isAllConfigKey(trimmed)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unknown config key "${trimmed}". Valid keys: ${ALL_CONFIG_KEYS.join(", ")}`
    );
  }
  return trimmed;
}

export function parseOptionalTtlHours(flags: Map<string, string | boolean>): number | undefined {
  const raw = getStringFlag(flags, "--ttl-hours");
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new HansonError("VALIDATION_ERROR", "--ttl-hours must be an integer between 1 and 8760");
  }
  const hours = Number(trimmed);
  if (!Number.isInteger(hours) || hours < 1 || hours > 8760) {
    throw new HansonError("VALIDATION_ERROR", "--ttl-hours must be an integer between 1 and 8760");
  }
  return hours;
}

export function parseOptionalConsoleUrl(flags: Map<string, string | boolean>): string | undefined {
  const raw = getStringFlag(flags, "--console-url");
  if (raw === undefined) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid --console-url format");
  }
  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must not contain embedded credentials"
    );
  }
  const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && loopbackHosts.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }
  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--console-url must be an origin without path, query string, or fragment"
    );
  }
  return parsed.origin;
}

export function parseOptionalTimeoutMs(flags: Map<string, string | boolean>): number | undefined {
  const raw = getStringFlag(flags, "--timeout-ms");
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--timeout-ms must be an integer between 100 and 600000"
    );
  }
  const ms = Number(trimmed);
  if (!Number.isInteger(ms) || ms < 100 || ms > 600_000) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "--timeout-ms must be an integer between 100 and 600000"
    );
  }
  return ms;
}
