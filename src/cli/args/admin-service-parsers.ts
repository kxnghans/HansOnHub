import {
  HansonError,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
} from "../../contracts/schemas";
import { parsePeerNodeUrl } from "../../core/config-store";
import {
  getBooleanFlag,
  getStringFlag,
  parseAgainstSpec,
  parseConfigKey,
  parseDisplayName,
  parseOptionalPort,
  parseProfileId,
} from "./helpers";
import type { ParsedCliCommand } from "./types";

/** Parse `hansonhub config list | get | set | unset` subcommands. */
export function parseConfigCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "list": {
      const { flags } = parseAgainstSpec(subRest, "config.list");
      return {
        command: "config",
        subcommand: "list",
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "get": {
      const { positionals, flags } = parseAgainstSpec(subRest, "config.get");
      return {
        command: "config",
        subcommand: "get",
        key: parseConfigKey(positionals[0] ?? ""),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "set": {
      const { positionals, flags } = parseAgainstSpec(subRest, "config.set");
      return {
        command: "config",
        subcommand: "set",
        key: parseConfigKey(positionals[0] ?? ""),
        value: positionals[1] ?? "",
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "unset": {
      const { positionals, flags } = parseAgainstSpec(subRest, "config.unset");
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

/** Parse `hansonhub vault status | connect | bind` subcommands. */
export function parseVaultCommand(rest: readonly string[]): ParsedCliCommand {
  const [sub, ...tail] = rest;
  if (!sub || sub === "help" || sub === "--help" || sub === "-h") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Usage: hansonhub vault status|connect infisical|bind ...",
    );
  }
  switch (sub) {
    case "status": {
      const { flags } = parseAgainstSpec(tail, "vault.status");
      return { command: "vault", subcommand: "status", json: getBooleanFlag(flags, "--json") };
    }
    case "connect": {
      const { positionals, flags } = parseAgainstSpec(tail, "vault.connect");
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
      const rawAuth = getStringFlag(flags, "--auth")?.trim().toLowerCase();
      if (rawAuth && rawAuth !== "cli" && rawAuth !== "token" && rawAuth !== "universal_auth") {
        throw new HansonError(
          "VALIDATION_ERROR",
          '--auth must be "cli", "universal_auth", or "token"',
        );
      }
      const apiUrl = getStringFlag(flags, "--api-url")?.trim();
      const token = getStringFlag(flags, "--token")?.trim();
      const clientId = getStringFlag(flags, "--client-id")?.trim();
      const clientSecret = getStringFlag(flags, "--client-secret")?.trim();
      return {
        command: "vault",
        subcommand: "connect",
        provider: "infisical",
        ...(rawAuth ? { authMode: rawAuth as "cli" | "token" | "universal_auth" } : {}),
        ...(apiUrl ? { apiUrl } : {}),
        ...(token ? { token } : {}),
        ...(clientId ? { clientId } : {}),
        ...(clientSecret ? { clientSecret } : {}),
        projectId,
        environment,
        folder,
        json: getBooleanFlag(flags, "--json"),
      };
    }
    case "bind": {
      const { flags } = parseAgainstSpec(tail, "vault.bind");
      const rawProfile = getStringFlag(flags, "--profile")?.trim() || "*";
      const rawOrigin = getStringFlag(flags, "--origin");
      const rawKey = getStringFlag(flags, "--key")?.trim();
      if (!rawOrigin || !rawKey) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "--origin and --key are required for hansonhub vault bind (omit --profile or pass '*' for all profiles)",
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

/** Parse `hansonhub service install | uninstall | status` subcommands. */
export function parseServiceCommand(rest: readonly string[]): ParsedCliCommand {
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

  const { flags } = parseAgainstSpec(rest.slice(1), `service.${subcommand}`);
  return {
    command: "service",
    subcommand,
    ...(getBooleanFlag(flags, "--with-browsers") ? { withBrowsers: true } : {}),
    dryRun: getBooleanFlag(flags, "--dry-run"),
    port: parseOptionalPort(flags),
    json: getBooleanFlag(flags, "--json"),
  };
}

/** Parse `hansonhub peer ...` subcommands for off-the-grid multi-node management. */
export function parsePeerCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "list": {
      const { flags } = parseAgainstSpec(subRest, "peer.list");
      return {
        command: "peer",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "add": {
      const { positionals, flags } = parseAgainstSpec(subRest, "peer.add");
      const rawUrl = getStringFlag(flags, "--url");
      if (!rawUrl) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --url <https://...>");
      }
      const url = parsePeerNodeUrl(rawUrl);
      const rawId = getStringFlag(flags, "--id");
      const id = rawId !== undefined ? SafeIdentifierSchema.parse(rawId) : undefined;
      const rawTransport = getStringFlag(flags, "--transport");
      let transport: "tailscale" | "tunnel" | "lan" | undefined;
      if (rawTransport !== undefined) {
        const normalized = rawTransport.trim().toLowerCase();
        if (normalized !== "tailscale" && normalized !== "tunnel" && normalized !== "lan") {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Invalid --transport "${rawTransport}". Use tailscale, tunnel, or lan.`
          );
        }
        transport = normalized;
      }
      const rawToken = getStringFlag(flags, "--token");
      const tokenStdin = getBooleanFlag(flags, "--token-stdin");
      if (rawToken !== undefined && tokenStdin) {
        throw new HansonError("VALIDATION_ERROR", "Use either --token-stdin or --token, not both");
      }
      if (rawToken !== undefined && (rawToken.trim().length < 8 || rawToken.trim().length > 512)) {
        throw new HansonError("VALIDATION_ERROR", "Peer --token must be 8-512 characters");
      }
      return {
        command: "peer",
        subcommand: "add",
        name: parseDisplayName(positionals[0] ?? "", "peer name"),
        url,
        ...(id !== undefined ? { id } : {}),
        ...(transport !== undefined ? { transport } : {}),
        ...(rawToken !== undefined ? { token: rawToken.trim() } : {}),
        ...(tokenStdin ? { tokenStdin: true } : {}),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "remove": {
      const { positionals, flags } = parseAgainstSpec(subRest, "peer.remove");
      return {
        command: "peer",
        subcommand: "remove",
        peerId: SafeIdentifierSchema.parse(positionals[0] ?? ""),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    default:
      throw new HansonError(
        "VALIDATION_ERROR",
        `Unknown peer subcommand "${subcommand}". Use list, add, or remove.`
      );
  }
}

/** Parse `hansonhub cloud ...` subcommands for optional Phase 2 control-plane diagnostics. */
export function parseCloudCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "status": {
      const { flags } = parseAgainstSpec(subRest, "cloud.status");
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
export function parseRelayCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "status": {
      const { flags } = parseAgainstSpec(subRest, "relay.status");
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
