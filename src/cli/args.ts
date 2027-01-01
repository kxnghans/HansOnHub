import {
  SupabaseAnonKeySchema,
  parseSupabaseOrigin,
} from "../contracts/cloud";
import {
  HansonError,
  InteractModeSchema,
  parseCanonicalOrigin,
} from "../contracts/schemas";
import {
  parsePublicTunnelUrl,
  parseTunnelProvider,
} from "./tunnel";
import {
  parseCloudCommand,
  parseConfigCommand,
  parsePeerCommand,
  parseRelayCommand,
  parseServiceCommand,
  parseVaultCommand,
} from "./args/admin-service-parsers";
import {
  getBooleanFlag,
  getStringFlag,
  parseAgainstSpec,
  parseDisplayName,
  parseNonEmptyId,
  parseOptionalConsoleUrl,
  parseOptionalPort,
  parseOptionalRelayNodeId,
  parseOptionalRelayUrl,
  parseOptionalTimeoutMs,
  parseOptionalTtlHours,
  parseProfileId,
} from "./args/helpers";
import {
  parseApprovalsCommand,
  parseProfileCommand,
  parseTokenCommand,
} from "./args/profile-token-parsers";
import type { ParsedCliCommand } from "./args/types";

export {
  CLI_HELP_SECTIONS,
  CLI_VERSION,
  type CliCommandSpec,
  type CliHelpSection,
  type ParsedCliCommand,
} from "./args/types";
export {
  CLI_COMMAND_SPECS,
  formatHelp,
  getCommandSpec,
  type CliCommandSpecId,
} from "./args/specs";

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
      const { flags } = parseAgainstSpec(rest, "up");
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
      const { flags } = parseAgainstSpec(rest, "start");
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
      const { flags } = parseAgainstSpec(rest, "status");
      return {
        command: "status",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "stop": {
      const { flags } = parseAgainstSpec(rest, "stop");
      return {
        command: "stop",
        port: parseOptionalPort(flags),
        ...(getBooleanFlag(flags, "--with-browsers") ? { withBrowsers: true } : {}),
      };
    }

    case "pause": {
      const { flags } = parseAgainstSpec(rest, "pause");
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
      const { positionals, flags } = parseAgainstSpec(rest, "allow");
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
      const { positionals, flags } = parseAgainstSpec(rest, "deny");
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
      const { flags } = parseAgainstSpec(rest, "policies");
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
      const { flags } = parseAgainstSpec(rest, "blocked");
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
      const { flags } = parseAgainstSpec(rest, "mcp");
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
      const { flags } = parseAgainstSpec(rest, "doctor");
      return {
        command: "doctor",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
        fix: getBooleanFlag(flags, "--fix"),
      };
    }

    case "config":
      return parseConfigCommand(rest);

    case "peer":
      return parsePeerCommand(rest);

    case "vault":
      return parseVaultCommand(rest);

    case "init": {
      const { flags } = parseAgainstSpec(rest, "init");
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
      const { flags } = parseAgainstSpec(rest, "update");
      return {
        command: "update",
        checkOnly: getBooleanFlag(flags, "--check"),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "login": {
      const { flags } = parseAgainstSpec(rest, "login");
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
      const { flags } = parseAgainstSpec(rest, "pair");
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
