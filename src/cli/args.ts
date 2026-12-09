import {
  DisplayNameSchema,
  HansonError,
  HttpUrlInputSchema,
  InteractModeSchema,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
} from "../contracts/schemas";
import type { InteractMode } from "../contracts/types";

/** CLI version aligned with package.json for --version output. */
export const CLI_VERSION = "0.1.0";

export type ParsedCliCommand =
  | { command: "up"; port?: number; openDashboard: boolean }
  | { command: "start"; port?: number; foreground: boolean }
  | { command: "status"; port?: number; json: boolean }
  | { command: "stop"; port?: number; withBrowsers?: boolean }
  | { command: "profile"; subcommand: "list"; port?: number; json: boolean }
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
      port?: number;
      json: boolean;
    }
  | { command: "profile"; subcommand: "stop"; profileId: string; port?: number; json: boolean }
  | { command: "profile"; subcommand: "status"; profileId: string; port?: number; json: boolean }
  | { command: "profile"; subcommand: "delete"; profileId: string; port?: number; json: boolean }
  | { command: "token"; subcommand: "create"; name: string; port?: number; json: boolean }
  | { command: "token"; subcommand: "list"; port?: number; json: boolean }
  | { command: "token"; subcommand: "revoke"; clientId: string; port?: number; json: boolean }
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
  | { command: "doctor"; port?: number; json: boolean; fixStale: boolean }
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
    throw new HansonError("VALIDATION_ERROR", `Invalid arguments. Usage: ${usage}`);
  }
}

function parseProfileId(raw: string): string {
  const parsed = SafeIdentifierSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Invalid profileId "${raw}": must be 1-64 alphanumeric, hyphen, or underscore characters`
    );
  }
  return parsed.data;
}

function parseDisplayName(raw: string, label: string): string {
  const parsed = DisplayNameSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError("VALIDATION_ERROR", `Invalid ${label}: must be 1-80 non-empty characters`);
  }
  return parsed.data;
}

function parseNonEmptyId(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new HansonError("VALIDATION_ERROR", `${label} must not be empty`);
  }
  return trimmed;
}

/** Parse `hanson profile ...` subcommands with strict argument validation. */
function parseProfileCommand(rest: readonly string[]): ParsedCliCommand {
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
      requireExactPositionals(positionals, 0, "hanson profile list [--json]");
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
      requireExactPositionals(positionals, 1, "hanson profile create <id> [--name <name>]");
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
        valueFlags: new Set(["--port", "--url"]),
        booleanFlags: new Set(["--headless", "--json"]),
      });
      requireExactPositionals(positionals, 1, "hanson profile launch <id> [--headless]");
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
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "stop": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hanson profile stop <id>");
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
      requireExactPositionals(positionals, 1, "hanson profile status <id> [--json]");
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
      requireExactPositionals(positionals, 1, "hanson profile delete <id> [--json]");
      return {
        command: "profile",
        subcommand: "delete",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown profile subcommand "${subcommand}". Expected: list, create, launch, stop, status, delete`
      );
  }
}

/** Parse `hanson token ...` subcommands for MCP client bearer tokens. */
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
      requireExactPositionals(positionals, 1, "hanson token create <name>");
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
      requireExactPositionals(positionals, 0, "hanson token list [--json]");
      return {
        command: "token",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "revoke": {
      const { positionals, flags } = extractArgs(subRest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 1, "hanson token revoke <clientId>");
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
        `Unknown token subcommand "${subcommand}". Expected: create, list, revoke`
      );
  }
}

/** Parse `hanson approvals ...` subcommands for single-use write approvals. */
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
      requireExactPositionals(positionals, 0, "hanson approvals list [--json]");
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
      requireExactPositionals(positionals, 1, "hanson approvals approve <id>");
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
      requireExactPositionals(positionals, 1, "hanson approvals deny <id>");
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
        `Unknown approvals subcommand "${subcommand}". Expected: list, approve, deny`
      );
  }
}

/** Parse `hanson cloud ...` subcommands for optional Phase 2 control-plane diagnostics. */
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
      requireExactPositionals(positionals, 0, "hanson cloud status [--json] [--check]");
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
        `Unknown cloud subcommand "${subcommand}". Expected: status`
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
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--no-open"]),
      });
      requireExactPositionals(positionals, 0, "hanson up [--port <n>] [--no-open]");
      return {
        command: "up",
        port: parseOptionalPort(flags),
        openDashboard: !getBooleanFlag(flags, "--no-open"),
      };
    }

    case "start": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--foreground"]),
      });
      requireExactPositionals(positionals, 0, "hanson start [--port <n>] [--foreground]");
      return {
        command: "start",
        port: parseOptionalPort(flags),
        foreground: true,
      };
    }

    case "status": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json"]),
      });
      requireExactPositionals(positionals, 0, "hanson status [--json]");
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
      requireExactPositionals(positionals, 0, "hanson stop [--port <n>] [--with-browsers]");
      return {
        command: "stop",
        port: parseOptionalPort(flags),
        ...(getBooleanFlag(flags, "--with-browsers") ? { withBrowsers: true } : {}),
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
        "hanson allow <clientId> <profileId> <origin> [--interact deny|approve|allow]"
      );
      const rawInteract = getStringFlag(flags, "--interact") ?? "deny";
      const parsedInteract = InteractModeSchema.safeParse(rawInteract);
      if (!parsedInteract.success) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Invalid --interact mode "${rawInteract}". Expected: deny, approve, or allow`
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
      requireExactPositionals(positionals, 3, "hanson deny <clientId> <profileId> <origin>");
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
        "hanson policies [--client <id>] [--profile <id>] [--json]"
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

    case "approvals":
      return parseApprovalsCommand(rest);

    case "mcp": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--client", "--port"]),
        booleanFlags: new Set(["--stdio"]),
      });
      requireExactPositionals(positionals, 0, "hanson mcp --client <id> [--port <n>]");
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

    case "doctor": {
      const { positionals, flags } = extractArgs(rest, {
        valueFlags: new Set(["--port"]),
        booleanFlags: new Set(["--json", "--fix-stale"]),
      });
      requireExactPositionals(positionals, 0, "hanson doctor [--json] [--fix-stale]");
      return {
        command: "doctor",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
        fixStale: getBooleanFlag(flags, "--fix-stale"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown command "${first}". Run "hanson help" to see available commands.`
      );
  }
}

/** Return concise, operator-facing usage instructions for the HansOn CLI. */
export function formatHelp(): string {
  return [
    `HansOnHub CLI v${CLI_VERSION} — Local browser MCP gateway`,
    "",
    "Usage:",
    "  hanson <command> [options]",
    "",
    "Daemon & Onboarding:",
    "  hanson up [--port <n>] [--no-open]            Start daemon, ensure guest profile & client, print MCP config",
    "  hanson start [--port <n>]                     Start daemon in the foreground",
    "  hanson status [--json]                        Show local daemon and profile status",
    "  hanson stop [--with-browsers]                 Stop the local daemon (keeps detached browsers by default)",
    "  hanson doctor [--json] [--fix-stale]          Run secret-free local environment diagnostics",
    "",
    "Profiles:",
    "  hanson profile list [--json]                  List browser profiles",
    "  hanson profile create <id> [--name <name>]    Create a dedicated browser profile",
    "  hanson profile launch <id> [--headless] [--url <url>]  Launch or reattach a profile's browser",
    "  hanson profile stop <id>                      Stop a profile's Chromium process",
    "  hanson profile status <id> [--json]           Inspect runtime status for a profile",
    "  hanson profile delete <id> [--json]           Stop browser and remove a profile and its disk data",
    "",
    "Clients & Policies:",
    "  hanson token create <name>                    Create an MCP client and display its one-time bearer token",
    "  hanson token list [--json]                    List configured MCP clients",
    "  hanson token revoke <id>                      Revoke an MCP client token",
    "  hanson allow <client> <profile> <origin> [--interact deny|approve|allow]",
    "  hanson deny <client> <profile> <origin>       Revoke an origin policy grant",
    "  hanson policies [--client <id>] [--profile <id>] [--json]",
    "",
    "Approvals & Stdio Bridge:",
    "  hanson approvals list [--json]                List pending/recent write approvals",
    "  hanson approvals approve <id>                 Approve a pending single-use write action",
    "  hanson approvals deny <id>                    Deny a pending write action",
    "  hanson mcp --client <id>                      Start the stdio MCP bridge for a client",
    "",
    "Cloud Control Plane (Optional):",
    "  hanson cloud status [--json] [--check]        Show Guest vs Connected cloud sync status (zero network calls by default)",
    "",
    "General:",
    "  hanson help | --help | -h                     Show this help message",
    "  hanson --version | -v                         Print CLI version",
  ].join("\n");
}
