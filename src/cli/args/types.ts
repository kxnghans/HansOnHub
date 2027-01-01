import { version } from "../../../package.json";
import type { InteractMode } from "../../contracts/types";
import type { AllConfigKey } from "../../core/config-store";
import type { TunnelProvider } from "../tunnel";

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
  | { command: "profile"; subcommand: "rename"; profileId: string; name: string; port?: number; json: boolean }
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
