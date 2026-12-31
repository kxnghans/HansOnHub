import { version } from "../../package.json";
import { z } from "zod";
import {
  SupabaseAnonKeySchema,
  parseSupabaseOrigin,
} from "../contracts/cloud";
import {
  RelayNodeIdSchema,
  parseRelayOrigin,
} from "../contracts/relay";
import {
  DefaultBrowserSelectorSchema,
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
  parsePeerNodeUrl,
  type AllConfigKey,
} from "../core/config-store";
import {
  parsePublicTunnelUrl,
  parseTunnelProvider,
  type TunnelProvider,
} from "./tunnel";

/** CLI version aligned with package.json for --version output. */
export const CLI_VERSION: string = version;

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
  | { command: "profile"; subcommand: "sign-in"; profileId: string; port?: number; finish: boolean; account?: string }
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
      defaultBrowser?: string;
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
      ackPending?: string;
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
  | { command: "peer"; subcommand: "list"; port?: number; json: boolean }
  | {
      command: "peer";
      subcommand: "add";
      name: string;
      url: string;
      id?: string;
      transport?: "tailscale" | "tunnel" | "lan";
      token?: string;
      tokenStdin?: boolean;
      json: boolean;
    }
  | { command: "peer"; subcommand: "remove"; peerId: string; json: boolean }
  | { command: "vault"; subcommand: "status"; json: boolean }
  | {
      command: "vault";
      subcommand: "connect";
      provider: "infisical";
      authMode?: "cli" | "token" | "universal_auth";
      apiUrl?: string;
      token?: string;
      clientId?: string;
      clientSecret?: string;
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

export const CLI_HELP_SECTIONS = [
  "Setup & Daemon",
  "Configuration & Keychain",
  "Password Vaults",
  "Profiles",
  "Clients and grants",
  "Approvals and MCP",
  "Cloud and relay",
  "General",
] as const;

export type CliHelpSection = (typeof CLI_HELP_SECTIONS)[number];

export interface CliCommandSpec {
  readonly id: string;
  readonly command: string;
  readonly subcommand?: string;
  readonly section: CliHelpSection;
  readonly usage: string;
  readonly summary?: string;
  readonly valueFlags: readonly string[];
  readonly booleanFlags: readonly string[];
  readonly exactPositionals: number;
  /** Optional custom line for `formatHelp()` (used for grouped subcommand displays like `service install|uninstall|status`). */
  readonly helpUsage?: string;
  /** Set false when a grouped entry renders this spec's help line. */
  readonly includeInHelp?: boolean;
}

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

interface FlagSpec {
  readonly valueFlags: ReadonlySet<string>;
  readonly booleanFlags: ReadonlySet<string>;
}

interface ExtractedArgs {
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
}

/** Parse and validate argv against a single `CliCommandSpec` entry (flags + positional count). */
function parseAgainstSpec(rawArgs: readonly string[], id: CliCommandSpecId): ExtractedArgs {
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

/** Parse `hansonhub profile ...` subcommands with strict argument validation. */
function parseProfileCommand(rest: readonly string[]): ParsedCliCommand {
  const subcommand = rest[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    return { command: "help" };
  }
  const subRest = rest.slice(1);

  switch (subcommand) {
    case "rename": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.rename");
      return {command:"profile", subcommand:"rename", profileId:parseProfileId(positionals[0] ?? ""),
        name:parseDisplayName(positionals[1] ?? "", "profile name"), port:parseOptionalPort(flags), json:getBooleanFlag(flags,"--json")};
    }
    case "sign-in": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.sign-in");
      const account = getStringFlag(flags, "--account")?.trim();
      if (account !== undefined && !z.email().safeParse(account).success) {
        throw new HansonError("VALIDATION_ERROR", "--account must be a Google account email address");
      }
      return {
        command: "profile", subcommand: "sign-in", profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags), finish: getBooleanFlag(flags, "--finish"),
        ...(account !== undefined ? { account } : {}),
      };
    }
    case "list": {
      const { flags } = parseAgainstSpec(subRest, "profile.list");
      return {
        command: "profile",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "create": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.create");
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
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.launch");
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
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.stop");
      return {
        command: "profile",
        subcommand: "stop",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "status": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.status");
      return {
        command: "profile",
        subcommand: "status",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "delete": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.delete");
      return {
        command: "profile",
        subcommand: "delete",
        profileId: parseProfileId(positionals[0] ?? ""),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "attach": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.attach");
      const profileId = parseProfileId(positionals[0] ?? "");
      const rawName = getStringFlag(flags, "--name");
      if (rawName === undefined) {
        throw new HansonError("VALIDATION_ERROR", "Missing required flag --name <name>");
      }
      const name = parseDisplayName(rawName, "profile name");
      const rawCdp = getStringFlag(flags, "--cdp")?.trim();
      const rawUserDataDir = getStringFlag(flags, "--user-data-dir")?.trim();
      const rawDefaultBrowser = getStringFlag(flags, "--default-browser")?.trim().toLowerCase();
      const targetCount =
        Number(Boolean(rawCdp)) + Number(Boolean(rawUserDataDir)) + Number(Boolean(rawDefaultBrowser));
      if (targetCount === 0) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Specify --default-browser <auto|chrome|brave|edge|chromium>, --cdp <url>, or --user-data-dir <path> when attaching a profile"
        );
      }
      if (targetCount > 1) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Pass only one of --default-browser, --cdp, or --user-data-dir"
        );
      }
      let defaultBrowser: string | undefined;
      if (rawDefaultBrowser) {
        const parsedBrowser = DefaultBrowserSelectorSchema.safeParse(rawDefaultBrowser);
        if (!parsedBrowser.success) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Invalid --default-browser "${rawDefaultBrowser}". Use auto, chrome, chrome-beta, chrome-canary, chrome-dev, chromium, edge, brave, or vivaldi.`
          );
        }
        defaultBrowser = parsedBrowser.data;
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
        ...(defaultBrowser !== undefined ? { defaultBrowser } : {}),
        profileDirectory: getStringFlag(flags, "--profile-directory"),
        ...(rawUserDataDir ? { userDataDir: rawUserDataDir } : {}),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "clear-cookies": {
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.clear-cookies");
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
      const { positionals, flags } = parseAgainstSpec(subRest, "profile.resume");
      const rawOrigin = getStringFlag(flags, "--origin");
      const rawAckPending = getStringFlag(flags, "--ack-pending")?.trim();
      return {
        command: "profile",
        subcommand: "resume",
        profileId: parseProfileId(positionals[0] ?? ""),
        ...(rawOrigin !== undefined ? { origin: parseCanonicalOrigin(rawOrigin) } : {}),
        force: getBooleanFlag(flags, "--force"),
        ...(rawAckPending ? { ackPending: rawAckPending } : {}),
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
      const { positionals, flags } = parseAgainstSpec(subRest, "token.create");
      return {
        command: "token",
        subcommand: "create",
        name: parseDisplayName(positionals[0] ?? "", "client name"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "list": {
      const { flags } = parseAgainstSpec(subRest, "token.list");
      return {
        command: "token",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "rotate": {
      const { positionals, flags } = parseAgainstSpec(subRest, "token.rotate");
      return {
        command: "token",
        subcommand: "rotate",
        clientId: parseNonEmptyId(positionals[0] ?? "", "clientId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "revoke": {
      const { positionals, flags } = parseAgainstSpec(subRest, "token.revoke");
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
      const { flags } = parseAgainstSpec(subRest, "approvals.list");
      return {
        command: "approvals",
        subcommand: "list",
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "approve": {
      const { positionals, flags } = parseAgainstSpec(subRest, "approvals.approve");
      return {
        command: "approvals",
        subcommand: "approve",
        approvalId: parseNonEmptyId(positionals[0] ?? "", "approvalId"),
        port: parseOptionalPort(flags),
        json: getBooleanFlag(flags, "--json"),
      };
    }

    case "deny": {
      const { positionals, flags } = parseAgainstSpec(subRest, "approvals.deny");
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

/** Parse `hansonhub peer ...` subcommands for off-the-grid multi-node management. */
function parsePeerCommand(rest: readonly string[]): ParsedCliCommand {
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
function parseCloudCommand(rest: readonly string[]): ParsedCliCommand {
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
function parseRelayCommand(rest: readonly string[]): ParsedCliCommand {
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
