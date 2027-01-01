import { HansonError } from "../../contracts/schemas";
import { CLI_HELP_SECTIONS, CLI_VERSION, type CliCommandSpec } from "./types";

/**
 * Single declarative source of truth for CLI command flags, positional arity, usage strings,
 * and `hansonhub help` output so parser validation and help text cannot drift.
 */
export const CLI_COMMAND_SPECS = [
  // Setup & Daemon
  {
    id: "init",
    command: "init",
    section: "Setup & Daemon",
    usage: "hansonhub init [--auto] [--origin <url>] [--port <n>] [--no-open] [--no-service] [--json]",
    valueFlags: ["--origin", "--port"],
    booleanFlags: ["--auto", "--no-open", "--no-service", "--json"],
    exactPositionals: 0,
  },
  {
    id: "up",
    command: "up",
    section: "Setup & Daemon",
    usage:
      "hansonhub up [--port <n>] [--no-open] [--no-service] [--relay-url <url>] [--node-id <id>] [--tunnel tailscale|cloudflared|ngrok] [--public-url <https-url>]",
    valueFlags: ["--port", "--relay-url", "--node-id", "--tunnel", "--public-url"],
    booleanFlags: ["--no-open", "--no-service"],
    exactPositionals: 0,
  },
  {
    id: "start",
    command: "start",
    section: "Setup & Daemon",
    usage: "hansonhub start [--port <n>] [--foreground] [--relay-url <url>] [--node-id <id>]",
    valueFlags: ["--port", "--relay-url", "--node-id"],
    booleanFlags: ["--foreground"],
    exactPositionals: 0,
  },
  {
    id: "status",
    command: "status",
    section: "Setup & Daemon",
    usage: "hansonhub status [--json]",
    summary: "Show daemon status, RSS memory, and counts",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "pause",
    command: "pause",
    section: "Setup & Daemon",
    usage: "hansonhub pause [--resume] [--port <n>] [--json]",
    helpUsage: "hansonhub pause [--resume] [--json]",
    summary: "Pause or resume all agent access on this node",
    valueFlags: ["--port"],
    booleanFlags: ["--resume", "--json"],
    exactPositionals: 0,
  },
  {
    id: "stop",
    command: "stop",
    section: "Setup & Daemon",
    usage: "hansonhub stop [--port <n>] [--with-browsers]",
    helpUsage: "hansonhub stop [--with-browsers]",
    summary: "Stop daemon (browsers stay open by default)",
    valueFlags: ["--port"],
    booleanFlags: ["--with-browsers"],
    exactPositionals: 0,
  },
  {
    id: "doctor",
    command: "doctor",
    section: "Setup & Daemon",
    usage: "hansonhub doctor [--port <n>] [--json] [--fix]",
    summary: "Check local setup and safely repair issues",
    valueFlags: ["--port"],
    booleanFlags: ["--json", "--fix"],
    exactPositionals: 0,
  },
  {
    id: "service.install",
    command: "service",
    subcommand: "install",
    section: "Setup & Daemon",
    usage: "hansonhub service install [--dry-run] [--port <n>] [--json]",
    helpUsage: "hansonhub service install|uninstall|status [--dry-run] [--port <n>] [--json]",
    valueFlags: ["--port"],
    booleanFlags: ["--dry-run", "--json"],
    exactPositionals: 0,
  },
  {
    id: "service.uninstall",
    command: "service",
    subcommand: "uninstall",
    section: "Setup & Daemon",
    usage: "hansonhub service uninstall [--dry-run] [--port <n>] [--json]",
    valueFlags: ["--port"],
    booleanFlags: ["--dry-run", "--json", "--with-browsers"],
    exactPositionals: 0,
    includeInHelp: false,
  },
  {
    id: "service.status",
    command: "service",
    subcommand: "status",
    section: "Setup & Daemon",
    usage: "hansonhub service status [--dry-run] [--port <n>] [--json]",
    valueFlags: ["--port"],
    booleanFlags: ["--dry-run", "--json"],
    exactPositionals: 0,
    includeInHelp: false,
  },
  {
    id: "update",
    command: "update",
    section: "Setup & Daemon",
    usage: "hansonhub update [--check] [--json]",
    summary: "Check for latest release and print upgrade steps",
    valueFlags: [],
    booleanFlags: ["--check", "--json"],
    exactPositionals: 0,
  },

  // Configuration & Keychain
  {
    id: "config.list",
    command: "config",
    subcommand: "list",
    section: "Configuration & Keychain",
    usage: "hansonhub config list [--json]",
    summary: "List config.json values and keychain secret states",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "config.get",
    command: "config",
    subcommand: "get",
    section: "Configuration & Keychain",
    usage: "hansonhub config get <key> [--json]",
    summary: "Show a config value (secrets print status only)",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "config.set",
    command: "config",
    subcommand: "set",
    section: "Configuration & Keychain",
    usage: "hansonhub config set <key> <value> [--json]",
    summary: "Save a config value or OS Keychain secret",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 2,
  },
  {
    id: "config.unset",
    command: "config",
    subcommand: "unset",
    section: "Configuration & Keychain",
    usage: "hansonhub config unset <key> [--json]",
    summary: "Remove a config value or OS Keychain secret",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "peer.list",
    command: "peer",
    subcommand: "list",
    section: "Configuration & Keychain",
    usage: "hansonhub peer list [--json]",
    summary: "List off-the-grid peer devices and live status",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "peer.add",
    command: "peer",
    subcommand: "add",
    section: "Configuration & Keychain",
    usage:
      "hansonhub peer add <name> --url <url> [--id <id>] [--transport tailscale|tunnel|lan] [--token-stdin | --token <token>] [--json]",
    helpUsage: "hansonhub peer add <name> --url <url> [--transport tailscale|tunnel|lan] [--token-stdin]",
    summary: "Save a Tailscale, tunnel, or LAN peer device",
    valueFlags: ["--url", "--id", "--transport", "--token"],
    booleanFlags: ["--token-stdin", "--json"],
    exactPositionals: 1,
  },
  {
    id: "peer.remove",
    command: "peer",
    subcommand: "remove",
    section: "Configuration & Keychain",
    usage: "hansonhub peer remove <id> [--json]",
    summary: "Remove a saved peer device",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },

  // Password Vaults
  {
    id: "vault.status",
    command: "vault",
    subcommand: "status",
    section: "Password Vaults",
    usage: "hansonhub vault status [--json]",
    summary: "Check detected and verified local vault providers",
    valueFlags: [],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "vault.connect",
    command: "vault",
    subcommand: "connect",
    section: "Password Vaults",
    usage:
      "hansonhub vault connect infisical --project-id <uuid> [--env <slug>] [--folder </path>] [--auth cli|universal_auth|token] [--api-url <https://...>] [--client-id <id>] [--client-secret <secret>] [--token <token>] [--json]",
    helpUsage:
      "hansonhub vault connect infisical --project-id <uuid> [--env dev] [--folder /browser] [--auth cli|universal_auth|token] [--api-url https://app.infisical.com]",
    valueFlags: ["--project-id", "--env", "--folder", "--auth", "--api-url", "--token", "--client-id", "--client-secret"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "vault.bind",
    command: "vault",
    subcommand: "bind",
    section: "Password Vaults",
    usage:
      "hansonhub vault bind --profile <id> --origin <https://...> --key <KEY> [--kind login|secret] [--username <user>] [--label <label>] [--vault <name>] [--json]",
    helpUsage:
      "hansonhub vault bind --profile <id> --origin <https://...> --key <KEY> [--kind login|secret] [--username <user>] [--label <label>] [--vault <name>]",
    valueFlags: ["--profile", "--origin", "--key", "--kind", "--username", "--label", "--vault"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },

  // Profiles
  {
    id: "profile.list",
    command: "profile",
    subcommand: "list",
    section: "Profiles",
    usage: "hansonhub profile list [--json]",
    summary: "List profiles",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "profile.rename",
    command: "profile",
    subcommand: "rename",
    section: "Profiles",
    usage: "hansonhub profile rename <id> <name>",
    summary: "Change the display name",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 2,
  },
  {
    id: "profile.sign-in",
    command: "profile",
    subcommand: "sign-in",
    section: "Profiles",
    usage: "hansonhub profile sign-in <id> [--account <email>] [--finish]",
    summary: "Sign in to the mapped Google account on this device",
    valueFlags: ["--port", "--account"],
    booleanFlags: ["--finish"],
    exactPositionals: 1,
  },
  {
    id: "profile.create",
    command: "profile",
    subcommand: "create",
    section: "Profiles",
    usage: "hansonhub profile create <id> [--name <name>]",
    summary: "Create a browser profile",
    valueFlags: ["--name", "--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.attach",
    command: "profile",
    subcommand: "attach",
    section: "Profiles",
    usage:
      "hansonhub profile attach <id> --name <name> [--default-browser <auto|chrome|brave|edge|chromium> | --cdp <url> | --user-data-dir <path> [--profile-directory <name>]]",
    valueFlags: ["--name", "--default-browser", "--cdp", "--user-data-dir", "--profile-directory", "--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.launch",
    command: "profile",
    subcommand: "launch",
    section: "Profiles",
    usage: "hansonhub profile launch <id> [--browser-path <absolute-path>] [--headless]",
    helpUsage:
      "hansonhub profile launch <id> [--browser-path <absolute-path>] [--headless] [--url <url>]",
    summary: "Launch or reattach a browser",
    valueFlags: ["--port", "--url", "--browser-path"],
    booleanFlags: ["--headless", "--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.stop",
    command: "profile",
    subcommand: "stop",
    section: "Profiles",
    usage: "hansonhub profile stop <id>",
    summary: "Stop the profile's browser",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.status",
    command: "profile",
    subcommand: "status",
    section: "Profiles",
    usage: "hansonhub profile status <id> [--json]",
    summary: "Show profile status",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.resume",
    command: "profile",
    subcommand: "resume",
    section: "Profiles",
    usage: "hansonhub profile resume <id> [--force] [--ack-pending <opId>] [--origin <origin>] [--json]",
    summary: "Resume a paused profile",
    valueFlags: ["--origin", "--ack-pending", "--port"],
    booleanFlags: ["--force", "--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.clear-cookies",
    command: "profile",
    subcommand: "clear-cookies",
    section: "Profiles",
    usage: "hansonhub profile clear-cookies <id> --origin <origin>",
    helpUsage: "hansonhub profile clear-cookies <id> --origin <origin> [--json]",
    valueFlags: ["--origin", "--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "profile.delete",
    command: "profile",
    subcommand: "delete",
    section: "Profiles",
    usage: "hansonhub profile delete <id> [--json]",
    summary: "Delete profile and browser data",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },

  // Clients and grants
  {
    id: "token.create",
    command: "token",
    subcommand: "create",
    section: "Clients and grants",
    usage: "hansonhub token create <name>",
    summary: "Create a client and print its token once",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "token.list",
    command: "token",
    subcommand: "list",
    section: "Clients and grants",
    usage: "hansonhub token list [--json]",
    summary: "List clients",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "token.rotate",
    command: "token",
    subcommand: "rotate",
    section: "Clients and grants",
    usage: "hansonhub token rotate <clientId> [--json]",
    helpUsage: "hansonhub token rotate <id> [--json]",
    summary: "Rotate a client's bearer token in place",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "token.revoke",
    command: "token",
    subcommand: "revoke",
    section: "Clients and grants",
    usage: "hansonhub token revoke <clientId>",
    helpUsage: "hansonhub token revoke <id>",
    summary: "Revoke a client",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "allow",
    command: "allow",
    section: "Clients and grants",
    usage: "hansonhub allow <clientId> <profileId> <origin> [--interact deny|approve|allow]",
    helpUsage: "hansonhub allow <client> <profile> <origin> [--interact deny|approve|allow]",
    valueFlags: ["--interact", "--port"],
    booleanFlags: ["--json"],
    exactPositionals: 3,
  },
  {
    id: "deny",
    command: "deny",
    section: "Clients and grants",
    usage: "hansonhub deny <clientId> <profileId> <origin>",
    helpUsage: "hansonhub deny <client> <profile> <origin>",
    summary: "Revoke site access",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 3,
  },
  {
    id: "policies",
    command: "policies",
    section: "Clients and grants",
    usage: "hansonhub policies [--client <id>] [--profile <id>] [--json]",
    valueFlags: ["--client", "--profile", "--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "blocked",
    command: "blocked",
    section: "Clients and grants",
    usage: "hansonhub blocked [--profile <id>] [--client <id>] [--clear] [--json]",
    valueFlags: ["--client", "--profile", "--port"],
    booleanFlags: ["--clear", "--json"],
    exactPositionals: 0,
  },

  // Approvals and MCP
  {
    id: "approvals.list",
    command: "approvals",
    subcommand: "list",
    section: "Approvals and MCP",
    usage: "hansonhub approvals list [--json]",
    summary: "List approval records",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "approvals.approve",
    command: "approvals",
    subcommand: "approve",
    section: "Approvals and MCP",
    usage: "hansonhub approvals approve <id>",
    summary: "Approve one matching write",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "approvals.deny",
    command: "approvals",
    subcommand: "deny",
    section: "Approvals and MCP",
    usage: "hansonhub approvals deny <id>",
    summary: "Deny a pending write",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 1,
  },
  {
    id: "mcp",
    command: "mcp",
    section: "Approvals and MCP",
    usage: "hansonhub mcp --client <id> [--port <n>]",
    helpUsage: "hansonhub mcp --client <id>",
    summary: "Start MCP over stdio",
    valueFlags: ["--client", "--port"],
    booleanFlags: ["--stdio"],
    exactPositionals: 0,
  },

  // Cloud and relay
  {
    id: "login",
    command: "login",
    section: "Cloud and relay",
    usage:
      "hansonhub login [--node-id <id>] [--console-url <url>] [--port <n>] [--no-open] [--no-onboard] [--timeout-ms <n>] [--json]",
    valueFlags: ["--node-id", "--console-url", "--timeout-ms", "--port"],
    booleanFlags: ["--no-open", "--no-onboard", "--json"],
    exactPositionals: 0,
  },
  {
    id: "pair",
    command: "pair",
    section: "Cloud and relay",
    usage:
      "hansonhub pair [--node-id <id>] [--name <name>] [--relay-url <url>] [--supabase-url <url>] [--anon-key <key>] [--ttl-hours <n>] [--json]",
    valueFlags: ["--node-id", "--name", "--relay-url", "--supabase-url", "--anon-key", "--ttl-hours"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },
  {
    id: "cloud.status",
    command: "cloud",
    subcommand: "status",
    section: "Cloud and relay",
    usage: "hansonhub cloud status [--json] [--check]",
    summary: "Show Supabase setup (add --check to probe endpoint)",
    valueFlags: [],
    booleanFlags: ["--json", "--check"],
    exactPositionals: 0,
  },
  {
    id: "relay.status",
    command: "relay",
    subcommand: "status",
    section: "Cloud and relay",
    usage: "hansonhub relay status [--json]",
    summary: "Show local relay tunnel status and remote MCP URL",
    valueFlags: ["--port"],
    booleanFlags: ["--json"],
    exactPositionals: 0,
  },

  // General
  {
    id: "help",
    command: "help",
    section: "General",
    usage: "hansonhub help | --help | -h",
    summary: "Show help",
    valueFlags: [],
    booleanFlags: [],
    exactPositionals: 0,
  },
  {
    id: "version",
    command: "version",
    section: "General",
    usage: "hansonhub --version | -v",
    summary: "Print version",
    valueFlags: [],
    booleanFlags: [],
    exactPositionals: 0,
  },
] as const satisfies readonly CliCommandSpec[];

export type CliCommandSpecId = (typeof CLI_COMMAND_SPECS)[number]["id"];

const COMMAND_SPEC_MAP = new Map<CliCommandSpecId, CliCommandSpec>(
  CLI_COMMAND_SPECS.map((spec) => [spec.id, spec])
);

/** Look up a strongly-typed CLI command specification by its registry ID. */
export function getCommandSpec(id: CliCommandSpecId): CliCommandSpec {
  const spec = COMMAND_SPEC_MAP.get(id);
  if (!spec) {
    throw new HansonError("INTERNAL_ERROR", `Missing CLI command spec: ${id}`);
  }
  return spec;
}

const HELP_COLUMN_WIDTH = 50;

/** Render CLI help directly from `CLI_COMMAND_SPECS` so displayed usage never drifts from parsing. */
export function formatHelp(): string {
  const lines: string[] = [
    `HansOnHub v${CLI_VERSION}`,
    "",
    "Usage:",
    "  hansonhub <command> [options]",
  ];

  for (const section of CLI_HELP_SECTIONS) {
    const entries = CLI_COMMAND_SPECS.filter(
      (spec) => spec.section === section && (spec as CliCommandSpec).includeInHelp !== false
    );
    if (entries.length === 0) {
      continue;
    }
    lines.push("", `${section}:`);
    for (const spec of entries as readonly CliCommandSpec[]) {
      const usageText = spec.helpUsage ?? spec.usage;
      if (spec.summary) {
        const padding =
          usageText.length < HELP_COLUMN_WIDTH - 1
            ? " ".repeat(HELP_COLUMN_WIDTH - usageText.length - 1)
            : "  ";
        lines.push(`  ${usageText}${padding}${spec.summary}`);
      } else {
        lines.push(`  ${usageText}`);
      }
    }
  }

  return lines.join("\n");
}
