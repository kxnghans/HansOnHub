import packageJson from "../../package.json";
import {
  SupabaseAnonKeySchema,
  parseSupabaseOrigin,
} from "../contracts/cloud";
import {
  RelayNodeIdSchema,
  parseRelayOrigin,
} from "../contracts/relay";
import {
  DisplayNameSchema,
  HansonError,
  HttpUrlInputSchema,
  InteractModeSchema,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
} from "../contracts/schemas";
import type { InteractMode } from "../contracts/types";
import {
  ALL_CONFIG_KEYS,
  isAllConfigKey,
  type AllConfigKey,
} from "../core/config-store";
import {
  parsePublicTunnelUrl,
  parseTunnelProvider,
  type TunnelProvider,
} from "./tunnel";

/** CLI version aligned with package.json for --version output. */
export const CLI_VERSION: string = packageJson.version;

export type ParsedCliCommand =
  | {
      command: "up";
      port?: number;
      noService?: boolean;
      openDashboard: boolean;
      relayUrl?: string;
      nodeId?: string;
      tunnel?: TunnelProvider;
      publicUrl?: string;
    }
  | {
      command: "start";
      port?: number;
      foreground: boolean;
      relayUrl?: string;
      nodeId?: string;
    }
  | { command: "status"; port?: number; json: boolean }
  | { command: "stop"; port?: number; withBrowsers?: boolean }
  | { command: "profile"; subcommand: "list"; port?: number; json: boolean }
  | { command: "profile"; subcommand: "sign-in"; profileId: string; port?: number; finish: boolean }
  | {
      command: "profile";
      subcommand: "create";
      profileId: string;
      name: string;
      port?: number;
      json: boolean;
    }
  | {
      command: "profile";
      subcommand: "launch";
      profileId: string;
      headless: boolean;
      initialUrl?: string;
      browserPath?: string;
      port?: number;
      json: boolean;
    }
  | { command: "profile"; subcommand: "rename"; profileId: string; name: string; port?: number; json:boolean }
  | { command: "profile"; subcommand: "stop"; profileId: string; port?: number; json: boolean }
  | { command: "profile"; subcommand: "status"; profileId: string; port?: number; json: boolean }
  | { command: "profile"; subcommand: "delete"; profileId: string; port?: number; json: boolean }
  | {
      command: "profile";
      subcommand: "attach";
      profileId: string;
      name: string;
      cdpUrl?: string;
      userDataDir?: string;
      profileDirectory?: string;
      port?: number;
      json: boolean;
    }
  | {
      command: "profile";
      subcommand: "clear-cookies";
      profileId: string;
      origin: string;
      port?: number;
      json: boolean;
    }
  | {
      command: "profile";
      subcommand: "resume";
      profileId: string;
      origin?: string;
      force: boolean;
      port?: number;
      json: boolean;
    }
  | { command: "token"; subcommand: "create"; name: string; port?: number; json: boolean }
  | { command: "token"; subcommand: "list"; port?: number; json: boolean }
  | { command: "token"; subcommand: "rotate"; clientId: string; port?: number; json: boolean }
  | { command: "token"; subcommand: "revoke"; clientId: string; port?: number; json: boolean }
  | { command: "pause"; paused: boolean; port?: number; json: boolean }
  | {
      command: "allow";
      clientId: string;
      profileId: string;
      origin: string;
      interactMode: InteractMode;
      port?: number;
      json: boolean;
    }
  | {
      command: "deny";
      clientId: string;
      profileId: string;
      origin: string;
      port?: number;
      json: boolean;
    }
  | { command: "policies"; clientId?: string; profileId?: string; port?: number; json: boolean }
  | {
      command: "blocked";
      clientId?: string;
      profileId?: string;
      clear: boolean;
      port?: number;
      json: boolean;
    }
  | { command: "approvals"; subcommand: "list"; port?: number; json: boolean }
  | {
      command: "approvals";
      subcommand: "approve";
      approvalId: string;
      port?: number;
      json: boolean;
    }
  | { command: "approvals"; subcommand: "deny"; approvalId: string; port?: number; json: boolean }
  | { command: "mcp"; clientId: string; port?: number }
  | { command: "cloud"; subcommand: "status"; json: boolean; check: boolean }
  | { command: "relay"; subcommand: "status"; port?: number; json: boolean }
  | { command: "doctor"; port?: number; json: boolean; fix: boolean }
  | { command: "config"; subcommand: "list"; json: boolean }
  | { command: "config"; subcommand: "get"; key: AllConfigKey; json: boolean }
  | { command: "config"; subcommand: "set"; key: AllConfigKey; value: string; json: boolean }
  | { command: "config"; subcommand: "unset"; key: AllConfigKey; json: boolean }
  | { command: "vault"; subcommand: "status"; json: boolean }
  | {
      command: "vault";
      subcommand: "connect";
      provider: "infisical";
      projectId: string;
      environment: string;
      folder: string;
      json: boolean;
    }
  | {
      command: "vault";
      subcommand: "bind";
      profileId: string;
      origin: string;
      key: string;
      kind?: "secret" | "login";
      username?: string;
      label?: string;
      vault?: string;
      json: boolean;
    }
  | {
      command: "init";
      auto: boolean;
      noService?: boolean;
      origin?: string;
      port?: number;
      openDashboard: boolean;
      json: boolean;
    }
  | {
      command: "service";
      subcommand: "install" | "uninstall" | "status";
      withBrowsers?: boolean;
      dryRun: boolean;
      port?: number;
      json: boolean;
    }
  | { command: "update"; checkOnly: boolean; json: boolean }
  | {
      command: "login";
      nodeId?: string;
      consoleUrl?: string;
      openBrowser: boolean;
      noOnboard?: boolean;
      port?: number;
      timeoutMs?: number;
      json: boolean;
    }
  | {
      command: "pair";
      nodeId?: string;
      name?: string;
      relayUrl?: string;
      supabaseUrl?: string;
      anonKey?: string;
      ttlHours?: number;
      json: boolean;
    }
  | { command: "help" }
  | { command: "version" };

interface FlagSpec {
  readonly valueFlags: ReadonlySet<string>;
  readonly booleanFlags: ReadonlySet<string>;
}

interface ExtractedArgs {
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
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

function getStringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === "string" ? value : undefined;
}

function getBooleanFlag(flags: Map<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true;
}

/** Validate an optional `--port` flag against valid TCP port bounds. */
function parseOptionalPort(flags: Map<string, string | boolean>): number | undefined {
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

function parseProfileId(raw: string): string {
  const parsed = SafeIdentifierSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid profileId "${raw}": use 1 to 64 characters starting with a letter or digit (letters, digits, "-", or "_")`
    );
  }
  return parsed.data;
}

function parseDisplayName(raw: string, label: string): string {
  const parsed = DisplayNameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError("VALIDATION_ERROR", `${label} must be 1 to 80 characters`);
  }
  return parsed.data;
}

function parseNonEmptyId(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new HansonError("VALIDATION_ERROR", `${label} is required`);
  }
  return trimmed;
}

function parseOptionalRelayUrl(flags: Map<string, string | boolean>): string | undefined {
  const raw = getStringFlag(flags, "--relay-url");
  if (raw === undefined) {
    return undefined;
  }
  return parseRelayOrigin(raw);
}

function parseOptionalRelayNodeId(flags: Map<string, string | boolean>): string | undefined {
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

function parseConfigKey(raw: string): AllConfigKey {
  const trimmed = raw.trim();
  if (!isAllConfigKey(trimmed)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unknown config key "${trimmed}". Valid keys: ${ALL_CONFIG_KEYS.join(", ")}`
    );
  }
  return trimmed;
}

function parseOptionalTtlHours(flags: Map<string, string | boolean>): number | undefined {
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

function parseOptionalConsoleUrl(flags: Map<string, string | boolean>): string | undefined {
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

function parseOptionalTimeoutMs(flags: Map<string, string | boolean>): number | undefined {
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

/** Parse `hansonhub config list | get | set | unset` subcommands. */
function parseConfigCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "list": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub config list [--json]");
      return {
        command: "config",
        subcommand: "list",
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "get": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub config get <key> [--json]");
      return {
        command: "config",
        subcommand: "get",
        key: parseConfigKey(positionals[0] ?? ""),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "set": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 2, "hansonhub config set <key> <value> [--json]");
      return {
        command: "config",
        subcommand: "set",
        key: parseConfigKey(positionals[0] ?? ""),
        value: positionals[1] ?? "",
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "unset": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub config unset <key> [--json]");
      return {
        command: "config",
        subcommand: "unset",
        key: parseConfigKey(positionals[0] ?? ""),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown config subcommand "${subcommand}". Use list, get, set, or unset.`
      );
  }
}

/** Parse `hansonhub service install | uninstall | status` subcommands. */
function parseVaultCommand(rest: readonly string[]): ParsedCliCommand {
  const [sub, ...tail] = rest;
  if (!sub || sub === "help" || sub === "--help" || sub === "-h") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Usage: hansonhub vault status|connect infisical|bind ...",
    );
  }
  switch (sub) {
    case "status": {
      const { positionals, flags } = extractArgs(tail, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub vault status [--json]");
      return { command: "vault", subcommand: "status", json: getBooleanFlag(flags, "--json") };
    }
    case "connect": {
      const { positionals, flags } = extractArgs(tail, {
        valueFlags: new Set(["--project-id", "--env", "--folder"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        1,
        "hansonhub vault connect infisical --project-id <uuid> [--env <slug>] [--folder </path>] [--json]",
      );
      const providerName = (positionals[0] ?? "").trim().toLowerCase();
      if (providerName !== "infisical") {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Unsupported vault connect target "${positionals[0] ?? ""}". Use "infisical" or see docs/vault-bridge.md for custom bridges.`,
        );
      }
      const projectId = getStringFlag(flags, "--project-id")?.trim() ?? "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
        throw new HansonError("VALIDATION_ERROR", "--project-id must be a valid Infisical project UUID");
      }
      const environment = (getStringFlag(flags, "--env") ?? "dev").trim();
      if (!/^[a-z0-9-]+$/.test(environment)) {
        throw new HansonError("VALIDATION_ERROR", "--env must match ^[a-z0-9-]+$");
      }
      const folder = (getStringFlag(flags, "--folder") ?? "/browser").trim();
      if (!folder.startsWith("/")) {
        throw new HansonError("VALIDATION_ERROR", "--folder must start with '/'");
      }
      return {
        command: "vault",
        subcommand: "connect",
        provider: "infisical",
        projectId,
        environment,
        folder,
        json: getBooleanFlag(flags, "--json"),
      };
    }
    case "bind": {
      const { positionals, flags } = extractArgs(tail, {
        valueFlags: new Set(["--profile", "--origin", "--key", "--kind", "--username", "--label", "--vault"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub vault bind --profile <id> --origin <https://...> --key <KEY> [--kind login|secret] [--username <user>] [--label <label>] [--vault <name>] [--json]",
      );
      const rawProfile = getStringFlag(flags, "--profile");
      const rawOrigin = getStringFlag(flags, "--origin");
      const rawKey = getStringFlag(flags, "--key")?.trim();
      if (!rawProfile || !rawOrigin || !rawKey) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "--profile, --origin, and --key are required for hansonhub vault bind",
        );
      }
      const rawKind = getStringFlag(flags, "--kind")?.trim().toLowerCase();
      if (rawKind && rawKind !== "secret" && rawKind !== "login") {
        throw new HansonError("VALIDATION_ERROR", '--kind must be "login" or "secret"');
      }
      const username = getStringFlag(flags, "--username")?.trim();
      const label = getStringFlag(flags, "--label")?.trim();
      const vault = getStringFlag(flags, "--vault")?.trim();
      const trimmedOrigin = rawOrigin.trim();
      const canonicalOrigin = parseCanonicalOrigin(trimmedOrigin);
      if (
        !canonicalOrigin.startsWith("https://") ||
        trimmedOrigin.includes("*") ||
        (trimmedOrigin !== canonicalOrigin && trimmedOrigin !== `${canonicalOrigin}/`)
      ) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Use one exact HTTPS origin (no path, credentials, or wildcard).",
        );
      }
      return {
        command: "vault",
        subcommand: "bind",
        profileId: parseProfileId(rawProfile),
        origin: canonicalOrigin,
        key: rawKey,
        ...(rawKind ? { kind: rawKind as "secret" | "login" } : {}),
        ...(username ? { username } : {}),
        ...(label ? { label } : {}),
        ...(vault ? { vault } : {}),
        json: getBooleanFlag(flags, "--json"),
      };
    }
    default:
      throw new HansonError("VALIDATION_ERROR", `Unknown vault subcommand "${sub}". Use status, connect, or bind.`);
  }
}

function parseServiceCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  if (subcommand !== "install" && subcommand !== "uninstall" && subcommand !== "status") {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Unknown service subcommand "${subcommand}". Use install, uninstall, or status.`
    );
  }

  const { positionals, flags } = extractArgs(rest.slice(1), {
    valueFlags: new Set(["--port"]),
    booleanFlags: new Set(["--dry-run", "--json", ...(subcommand === "uninstall" ? ["--with-browsers"] : [])]),
  });
  requireExactPositionals(
    positionals,
    0,
    `hansonhub service ${subcommand} [--dry-run] [--port <n>] [--json]`
  );
  return {
    command: "service",
    subcommand,
    ...(getBooleanFlag(flags, "--with-browsers") ? { withBrowsers: true } : {}),
    dryRun: getBooleanFlag(flags, "--dry-run"),
    port: parseOptionalPort(flags),
    json: getBooleanFlag(flags, "--json"),
  };
}

/** Parse `hansonhub profile ...` subcommands with strict argument validation. */
function parseProfileCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "rename": {
      const {positionals, flags} = extractArgs(subRest, {
        valueFlags:new Set(["--port"]), booleanFlags:new Set(["--json"]),
      });
      requireExactPositionals(positionals, 2, "hansonhub profile rename <id> <name>");
      return {command:"profile", subcommand:"rename", profileId:parseProfileId(positionals[0] ?? ""),
        name:parseDisplayName(positionals[1] ?? "", "profile name"), port:parseOptionalPort(flags), json:getBooleanFlag(flags,"--json")};
    }
    case "sign-in": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--finish"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile sign-in <id> [--finish]");
      return {
        command: "profile", subcommand: "sign-in", profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags), finish: getBooleanFlag(flags, "--finish"),
      };
    }
    case "list": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub profile list [--json]");
      return {
        command: "profile",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "create": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--name", "--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile create <id> [--name <name>]");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawName = getStringFlag(flags, "--name") ?? profileId;
      return {
        command: "profile",
        subcommand: "create",
        profileId,
        name: parseDisplayName(rawName, "profile name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "launch": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port", "--url", "--browser-path"]),
        booleanFlags: new Set(["--headless", "--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile launch <id> [--browser-path <absolute-path>] [--headless]");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawUrl = getStringFlag(flags, "--url");
      let initialUrl: string | undefined;
      if (rawUrl !== undefined) {
        const parsedUrl = HttpUrlInputSchema.safeParse(rawUrl);
        if (!parsedUrl.success) {
          throw new HansonError("VALIDATION_ERROR", "Invalid --url: expected http:// or https:// URL");
        }
        initialUrl = parsedUrl.data;
      }
      return {
        command: "profile",
        subcommand: "launch",
        profileId,
        headless: getBooleanFlag(flags, "--headless"),
        initialUrl,
        browserPath: getStringFlag(flags, "--browser-path"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "stop": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile stop <id>");
      return {
        command: "profile",
        subcommand: "stop",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "status": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile status <id> [--json]");
      return {
        command: "profile",
        subcommand: "status",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "delete": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub profile delete <id> [--json]");
      return {
        command: "profile",
        subcommand: "delete",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "attach": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--name", "--cdp", "--user-data-dir", "--profile-directory", "--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        1,
        "hansonhub profile attach <id> --name <name> [--cdp <url> | --user-data-dir <path> [--profile-directory <name>]]"
      );
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawName = getStringFlag(flags, "--name");
      if (rawName === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --name <name>");
      }
      const name = parseDisplayName(rawName, "profile name");
      const rawCdp = getStringFlag(flags, "--cdp")?.trim();
      const rawUserDataDir = getStringFlag(flags, "--user-data-dir")?.trim();
      if (!rawCdp && !rawUserDataDir) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Specify either --cdp <url> or --user-data-dir <path> when attaching a profile"
        );
      }
      if (rawCdp && rawUserDataDir) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Pass either --cdp <url> or --user-data-dir <path>, not both"
        );
      }
      let cdpUrl: string | undefined;
      if (rawCdp) {
        let parsedCdp: URL;
        try {
          parsedCdp = new URL(rawCdp);
        } catch {
          throw new HansonError("VALIDATION_ERROR", "Invalid --cdp URL format");
        }
        const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
        const validScheme = parsedCdp.protocol === "http:" || parsedCdp.protocol === "ws:";
        if (!validScheme || !loopbackHosts.has(parsedCdp.hostname.toLowerCase())) {
          throw new HansonError(
            "VALIDATION_ERROR",
            "--cdp must point to a local loopback http:// or ws:// endpoint (127.0.0.1, localhost, or ::1)"
          );
        }
        cdpUrl = parsedCdp.toString();
      }
      return {
        command: "profile",
        subcommand: "attach",
        profileId,
        name,
        ...(cdpUrl !== undefined ? { cdpUrl } : {}),
        profileDirectory: getStringFlag(flags, "--profile-directory"),
        ...(rawUserDataDir ? { userDataDir: rawUserDataDir } : {}),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "clear-cookies": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--origin", "--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        1,
        "hansonhub profile clear-cookies <id> --origin <origin>"
      );
      const rawOrigin = getStringFlag(flags, "--origin");
      if (rawOrigin === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --origin <origin>");
      }
      return {
        command: "profile",
        subcommand: "clear-cookies",
        profileId: parseProfileId(positionals[0] ?? ""),
        origin: parseCanonicalOrigin(rawOrigin),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "resume": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--origin", "--port"]),
        booleanFlags: new Set(["--force", "--json"]),
      });
      requireExactPositionals(
        positionals,
        1,
        "hansonhub profile resume <id> [--force] [--origin <origin>] [--json]"
      );
      const rawOrigin = getStringFlag(flags, "--origin");
      return {
        command: "profile",
        subcommand: "resume",
        profileId: parseProfileId(positionals[0] ?? ""),
        ...(rawOrigin !== undefined ? { origin: parseCanonicalOrigin(rawOrigin) } : {}),
        force: getBooleanFlag(flags, "--force"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown profile subcommand "${subcommand}". Run hansonhub profile --help.`
      );
  }
}

/** Parse `hansonhub token ...` subcommands for MCP client bearer tokens. */
function parseTokenCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "create": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub token create <name>");
      return {
        command: "token",
        subcommand: "create",
        name: parseDisplayName(positionals[0] ?? "", "client name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "list": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub token list [--json]");
      return {
        command: "token",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "rotate": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub token rotate <clientId> [--json]");
      return {
        command: "token",
        subcommand: "rotate",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "revoke": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub token revoke <clientId>");
      return {
        command: "token",
        subcommand: "revoke",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown token subcommand "${subcommand}". Run hansonhub token --help.`
      );
  }
}

/** Parse `hansonhub approvals ...` subcommands for single-use write approvals. */
function parseApprovalsCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "list": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub approvals list [--json]");
      return {
        command: "approvals",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "approve": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub approvals approve <id>");
      return {
        command: "approvals",
        subcommand: "approve",
        approvalId: parseNonEmptyId(positionals[0] ?? "", "approvalId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "deny": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hansonhub approvals deny <id>");
      return {
        command: "approvals",
        subcommand: "deny",
        approvalId: parseNonEmptyId(positionals[0] ?? "", "approvalId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown approvals subcommand "${subcommand}". Run hansonhub approvals --help.`
      );
  }
}

/** Parse `hansonhub cloud ...` subcommands for optional Phase 2 control-plane diagnostics. */
function parseCloudCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "status": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--json", "--check"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub cloud status [--json] [--check]");
      return {
        command: "cloud",
        subcommand: "status",
        json: getBooleanFlag(flags, "--json"),
        check: getBooleanFlag(flags, "--check"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown cloud subcommand "${subcommand}". Run hansonhub cloud status.`
      );
  }
}

/** Parse `hansonhub relay ...` subcommands for optional remote MCP relay diagnostics. */
function parseRelayCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "status": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub relay status [--json]");
      return {
        command: "relay",
        subcommand: "status",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown relay subcommand "${subcommand}". Run hansonhub relay status.`
      );
  }
}

/**
 * Parse raw CLI arguments (excluding binary/script path) into a strictly-typed command union.
 * Throws `HansonError("VALIDATION_ERROR", ...)` on invalid subcommands, flags, or values.
 */
export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  const first = argv[0];
  if (!first || first === "help" || first === "--help" || first === "-h") {
    return { command: "help" };
  }

  if (first === "--version" || first === "-v" || first === "version") {
    return { command: "version" };
  }

  const rest = argv.slice(1);
  if (rest.includes("--help") || rest.includes("-h")) {
    return { command: "help" };
  }

  switch (first) {
    case "up": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port", "--relay-url", "--node-id", "--tunnel", "--public-url"]),
        booleanFlags: new Set(["--no-open", "--no-service"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub up [--port <n>] [--no-open] [--no-service] [--relay-url <url>] [--node-id <id>] [--tunnel tailscale|cloudflared|ngrok] [--public-url <https-url>]"
      );
      const relayUrl = parseOptionalRelayUrl(flags);
      const nodeId = parseOptionalRelayNodeId(flags);
      const rawTunnel = getStringFlag(flags, "--tunnel");
      const tunnel = rawTunnel !== undefined ? parseTunnelProvider(rawTunnel) : undefined;
      const rawPublicUrl = getStringFlag(flags, "--public-url");
      const publicUrl = rawPublicUrl !== undefined ? parsePublicTunnelUrl(rawPublicUrl).origin : undefined;
      return {
        command: "up",
        port: parseOptionalPort(flags),
        ...(getBooleanFlag(flags, "--no-service") ? { noService: true } : {}),
        openDashboard: !getBooleanFlag(flags, "--no-open"),
        ...(relayUrl !== undefined ? { relayUrl } : {}),
        ...(nodeId !== undefined ? { nodeId } : {}),
        ...(tunnel !== undefined ? { tunnel } : {}),
        ...(publicUrl !== undefined ? { publicUrl } : {}),
      };
    }

    case "start": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port", "--relay-url", "--node-id"]),
        booleanFlags: new Set(["--foreground"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub start [--port <n>] [--foreground] [--relay-url <url>] [--node-id <id>]"
      );
      const relayUrl = parseOptionalRelayUrl(flags);
      const nodeId = parseOptionalRelayNodeId(flags);
      return {
        command: "start",
        port: parseOptionalPort(flags),
        foreground: getBooleanFlag(flags, "--foreground"),
        ...(relayUrl !== undefined ? { relayUrl } : {}),
        ...(nodeId !== undefined ? { nodeId } : {}),
      };
    }

    case "status": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub status [--json]");
      return {
        command: "status",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "stop": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--with-browsers"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub stop [--port <n>] [--with-browsers]");
      return {
        command: "stop",
        port: parseOptionalPort(flags),
        ...(getBooleanFlag(flags, "--with-browsers") ? { withBrowsers: true } : {}),
      };
    }

    case "pause": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--resume", "--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub pause [--resume] [--port <n>] [--json]");
      return {
        command: "pause",
        paused: !getBooleanFlag(flags, "--resume"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "profile":
      return parseProfileCommand(rest);

    case "token":
      return parseTokenCommand(rest);

    case "allow": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--interact", "--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        3,
        "hansonhub allow <clientId> <profileId> <origin> [--interact deny|approve|allow]"
      );
      const rawInteract = getStringFlag(flags, "--interact") ?? "deny";
      const parsedInteract = InteractModeSchema.safeParse(rawInteract);
      if (!parsedInteract.success) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Invalid --interact "${rawInteract}". Use deny, approve, or allow.`
        );
      }
      return {
        command: "allow",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        profileId: parseProfileId(positionals[1] ?? ""),
        origin: parseCanonicalOrigin(positionals[2] ?? ""),
        interactMode: parsedInteract.data,
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "deny": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 3, "hansonhub deny <clientId> <profileId> <origin>");
      return {
        command: "deny",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        profileId: parseProfileId(positionals[1] ?? ""),
        origin: parseCanonicalOrigin(positionals[2] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "policies": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--client", "--profile", "--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub policies [--client <id>] [--profile <id>] [--json]"
      );
      const rawProfile = getStringFlag(flags, "--profile");
      const rawClient = getStringFlag(flags, "--client");
      return {
        command: "policies",
        clientId: rawClient !== undefined ? parseNonEmptyId(rawClient, "clientId") : undefined,
        profileId: rawProfile !== undefined ? parseProfileId(rawProfile) : undefined,
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "blocked": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--client", "--profile", "--port"]),
        booleanFlags: new Set(["--clear", "--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub blocked [--profile <id>] [--client <id>] [--clear] [--json]"
      );
      const rawProfile = getStringFlag(flags, "--profile");
      const rawClient = getStringFlag(flags, "--client");
      return {
        command: "blocked",
        clientId: rawClient !== undefined ? parseNonEmptyId(rawClient, "clientId") : undefined,
        profileId: rawProfile !== undefined ? parseProfileId(rawProfile) : undefined,
        clear: getBooleanFlag(flags, "--clear"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "approvals":
      return parseApprovalsCommand(rest);

    case "mcp": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--client", "--port"]),
        booleanFlags: new Set(["--stdio"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub mcp --client <id> [--port <n>]");
      const rawClient = getStringFlag(flags, "--client");
      if (rawClient === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --client <id>");
      }
      const port = parseOptionalPort(flags);
      return {
        command: "mcp",
        clientId: parseNonEmptyId(rawClient, "clientId"),
        ...(port !== undefined ? { port } : {}),
      };
    }

    case "cloud":
      return parseCloudCommand(rest);

    case "relay":
      return parseRelayCommand(rest);

    case "doctor": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json", "--fix"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub doctor [--port <n>] [--json] [--fix]");
      return {
        command: "doctor",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
        fix: getBooleanFlag(flags, "--fix"),
      };
    }

    case "config":
      return parseConfigCommand(rest);

    case "vault":
      return parseVaultCommand(rest);

    case "init": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--origin", "--port"]),
        booleanFlags: new Set(["--auto", "--no-open", "--no-service", "--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub init [--auto] [--origin <url>] [--port <n>] [--no-open] [--no-service] [--json]"
      );
      const rawOrigin = getStringFlag(flags, "--origin");
      const origin = rawOrigin !== undefined ? parseCanonicalOrigin(rawOrigin) : undefined;
      return {
        command: "init",
        auto: getBooleanFlag(flags, "--auto"),
        ...(getBooleanFlag(flags, "--no-service") ? { noService: true } : {}),
        ...(origin !== undefined ? { origin } : {}),
        port: parseOptionalPort(flags),
        openDashboard: !getBooleanFlag(flags, "--no-open"),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "service":
      return parseServiceCommand(rest);

    case "update": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(),
        booleanFlags: new Set(["--check", "--json"]),
      });
      requireExactPositionals(positionals, 0, "hansonhub update [--check] [--json]");
      return {
        command: "update",
        checkOnly: getBooleanFlag(flags, "--check"),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "login": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--node-id", "--console-url", "--timeout-ms", "--port"]),
        booleanFlags: new Set(["--no-open", "--no-onboard", "--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub login [--node-id <id>] [--console-url <url>] [--port <n>] [--no-open] [--no-onboard] [--timeout-ms <n>] [--json]"
      );
      const nodeId = parseOptionalRelayNodeId(flags);
      const consoleUrl = parseOptionalConsoleUrl(flags);
      const timeoutMs = parseOptionalTimeoutMs(flags);
      const port = parseOptionalPort(flags);
      return {
        command: "login",
        ...(nodeId !== undefined ? { nodeId } : {}),
        ...(consoleUrl !== undefined ? { consoleUrl } : {}),
        openBrowser: !getBooleanFlag(flags, "--no-open"),
        ...(getBooleanFlag(flags, "--no-onboard") ? { noOnboard: true } : {}),
        ...(port !== undefined ? { port } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "pair": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set([
          "--node-id",
          "--name",
          "--relay-url",
          "--supabase-url",
          "--anon-key",
          "--ttl-hours",
        ]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(
        positionals,
        0,
        "hansonhub pair [--node-id <id>] [--name <name>] [--relay-url <url>] [--supabase-url <url>] [--anon-key <key>] [--ttl-hours <n>] [--json]"
      );
      const nodeId = parseOptionalRelayNodeId(flags);
      const rawName = getStringFlag(flags, "--name");
      const name = rawName !== undefined ? parseDisplayName(rawName, "node name") : undefined;
      const relayUrl = parseOptionalRelayUrl(flags);
      const rawSupabaseUrl = getStringFlag(flags, "--supabase-url");
      const supabaseUrl = rawSupabaseUrl !== undefined ? parseSupabaseOrigin(rawSupabaseUrl) : undefined;
      const rawAnonKey = getStringFlag(flags, "--anon-key");
      let anonKey: string | undefined;
      if (rawAnonKey !== undefined) {
        const parsedKey = SupabaseAnonKeySchema.safeParse(rawAnonKey);
        if (!parsedKey.success) {
          throw new HansonError(
            "VALIDATION_ERROR",
            parsedKey.error.issues[0]?.message ?? "Invalid --anon-key"
          );
        }
        anonKey = parsedKey.data;
      }
      const ttlHours = parseOptionalTtlHours(flags);
      return {
        command: "pair",
        ...(nodeId !== undefined ? { nodeId } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(relayUrl !== undefined ? { relayUrl } : {}),
        ...(supabaseUrl !== undefined ? { supabaseUrl } : {}),
        ...(anonKey !== undefined ? { anonKey } : {}),
        ...(ttlHours !== undefined ? { ttlHours } : {}),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError("VALIDATION_ERROR", `Unknown command "${first}". Run hansonhub help.`);
  }
}

export function formatHelp(): string {
  return [
    `HansOnHub v${CLI_VERSION}`,
    "",
    "Usage:",
    "  hansonhub <command> [options]",
    "",
    "Setup & Daemon:",
    "  hansonhub init [--auto] [--origin <url>] [--port <n>] [--no-open] [--no-service] [--json]",
    "  hansonhub up [--port <n>] [--no-open] [--no-service] [--relay-url <url>] [--node-id <id>] [--tunnel tailscale|cloudflared|ngrok] [--public-url <https-url>]",
    "  hansonhub start [--port <n>] [--foreground] [--relay-url <url>] [--node-id <id>]",
    "  hansonhub status [--json]                        Show daemon status, RSS memory, and counts",
    "  hansonhub pause [--resume] [--json]              Pause or resume all agent access on this node",
    "  hansonhub stop [--with-browsers]                 Stop daemon (browsers stay open by default)",
    "  hansonhub doctor [--port <n>] [--json] [--fix]   Check local setup and safely repair issues",
    "  hansonhub service install|uninstall|status [--dry-run] [--port <n>] [--json]",
    "  hansonhub update [--check] [--json]              Check for latest release and print upgrade steps",
    "",
    "Configuration & Keychain:",
    "  hansonhub config list [--json]                   List config.json values and keychain secret states",
    "  hansonhub config get <key> [--json]              Show a config value (secrets print status only)",
    "  hansonhub config set <key> <value> [--json]      Save a config value or OS Keychain secret",
    "  hansonhub config unset <key> [--json]            Remove a config value or OS Keychain secret",
    "",
    "Password Vaults:",
    "  hansonhub vault status [--json]                  Check detected and verified local vault providers",
    "  hansonhub vault connect infisical --project-id <uuid> [--env dev] [--folder /browser] [--json]",
    "  hansonhub vault bind --profile <id> --origin <https://...> --key <KEY> [--kind login|secret] [--username <user>] [--label <label>] [--vault <name>]",
    "",
    "Profiles:",
    "  hansonhub profile list [--json]                  List profiles",
    "  hansonhub profile rename <id> <name>             Change the display name",
    "  hansonhub profile sign-in <id> [--finish]        Sign in to the mapped Google account on this device",
    "  hansonhub profile create <id> [--name <name>]    Create a browser profile",
    "  hansonhub profile attach <id> --name <name> [--cdp <url> | --user-data-dir <path> [--profile-directory <name>]]",
    "  hansonhub profile launch <id> [--browser-path <absolute-path>] [--headless] [--url <url>]  Launch or reattach a browser",
    "  hansonhub profile stop <id>                      Stop the profile's browser",
    "  hansonhub profile status <id> [--json]           Show profile status",
    "  hansonhub profile resume <id> [--force] [--origin <origin>] [--json]  Resume a paused profile",
    "  hansonhub profile clear-cookies <id> --origin <origin> [--json]",
    "  hansonhub profile delete <id> [--json]           Delete profile and browser data",
    "",
    "Clients and grants:",
    "  hansonhub token create <name>                    Create a client and print its token once",
    "  hansonhub token list [--json]                    List clients",
    "  hansonhub token rotate <id> [--json]             Rotate a client's bearer token in place",
    "  hansonhub token revoke <id>                      Revoke a client",
    "  hansonhub allow <client> <profile> <origin> [--interact deny|approve|allow]",
    "  hansonhub deny <client> <profile> <origin>       Revoke site access",
    "  hansonhub policies [--client <id>] [--profile <id>] [--json]",
    "  hansonhub blocked [--profile <id>] [--client <id>] [--clear] [--json]",
    "",
    "Approvals and MCP:",
    "  hansonhub approvals list [--json]                List approval records",
    "  hansonhub approvals approve <id>                 Approve one matching write",
    "  hansonhub approvals deny <id>                    Deny a pending write",
    "  hansonhub mcp --client <id>                      Start MCP over stdio",
    "",
    "Cloud and relay:",
    "  hansonhub login [--node-id <id>] [--console-url <url>] [--port <n>] [--no-open] [--no-onboard] [--timeout-ms <n>] [--json]",
    "  hansonhub pair [--node-id <id>] [--name <name>] [--relay-url <url>] [--supabase-url <url>] [--anon-key <key>] [--ttl-hours <n>] [--json]",
    "  hansonhub cloud status [--json] [--check]        Show Supabase setup (add --check to probe endpoint)",
    "  hansonhub relay status [--json]                  Show local relay tunnel status and remote MCP URL",
    "",
    "General:",
    "  hansonhub help | --help | -h                     Show help",
    "  hansonhub --version | -v                         Print version",
  ].join("\n");
}
