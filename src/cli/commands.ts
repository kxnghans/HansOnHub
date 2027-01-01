import path from "node:path";
import {
  HANSON_DEFAULT_HOST,
  resolveHansonHome,
  resolveHansonPort,
} from "../contracts/index.ts";
import { CLI_VERSION, formatHelp, type ParsedCliCommand } from "./args.ts";
import { HansonAdminClient } from "./client.ts";
import type { CliExecutionContext, CliRuntimeDeps } from "./commands/context.ts";
import {
  runCloudCommand,
  runConfigCommand,
  runDoctorCommand,
  runPeerCommand,
  runRelayCommand,
} from "./commands/config-peer-commands.ts";
import {
  runMcpCommand,
  runPauseCommand,
  runStartCommand,
  runStatusCommand,
  runStopCommand,
  runUpCommand,
} from "./commands/daemon-commands.ts";
import {
  runApprovalsCommand,
  runPolicyAccessCommand,
  runProfileCommand,
  runTokenCommand,
} from "./commands/resource-commands.ts";
import {
  runInitCommand,
  runLoginCommand,
  runPairCommand,
  runServiceCommand,
  runUpdateCommand,
  runVaultCommand,
} from "./commands/setup-vault-commands.ts";

export type { CliExecutionContext };

/**
 * Execute a parsed CLI command against either the local loopback daemon API
 * or the in-process daemon/stdio MCP runtime.
 */
export async function runCliCommand(
  parsed: ParsedCliCommand,
  context: CliExecutionContext = {}
): Promise<number> {
  const env = context.env ?? process.env;
  const homeDir = path.resolve(context.homeDir ?? resolveHansonHome(env));
  const writeOut = context.stdout ?? ((line: string) => console.log(line));
  const resolvePort = (explicit?: number): number => explicit ?? resolveHansonPort(env);

  const createClient = (port?: number): HansonAdminClient =>
    new HansonAdminClient({
      host: HANSON_DEFAULT_HOST,
      port: resolvePort(port),
      homeDir,
      fetchImpl: context.fetchImpl,
    });

  const deps: CliRuntimeDeps = {
    homeDir,
    env,
    writeOut,
    resolvePort,
    createClient,
    context,
  };

  if (parsed.command === "up" || (parsed.command === "start" && !parsed.foreground) ||
      (parsed.command === "doctor" && parsed.fix)) {
    const { inspectOrphans } = await import("../server/daemon-ownership");
    await inspectOrphans(homeDir, true);
  }

  switch (parsed.command) {
    case "help":
      writeOut(formatHelp());
      return 0;

    case "version":
      writeOut(CLI_VERSION);
      return 0;

    case "start":
      return runStartCommand(parsed, deps);

    case "up":
      return runUpCommand(parsed, deps);

    case "status":
      return runStatusCommand(parsed, deps);

    case "pause":
      return runPauseCommand(parsed, deps);

    case "stop":
      return runStopCommand(parsed, deps);

    case "profile":
      return runProfileCommand(parsed, deps);

    case "token":
      return runTokenCommand(parsed, deps);

    case "allow":
    case "deny":
    case "policies":
    case "blocked":
      return runPolicyAccessCommand(parsed, deps);

    case "approvals":
      return runApprovalsCommand(parsed, deps);

    case "mcp":
      return runMcpCommand(parsed, deps);

    case "cloud":
      return runCloudCommand(parsed, deps);

    case "relay":
      return runRelayCommand(parsed, deps);

    case "doctor":
      return runDoctorCommand(parsed, deps);

    case "config":
      return runConfigCommand(parsed, deps);

    case "peer":
      return runPeerCommand(parsed, deps);

    case "init":
      return runInitCommand(parsed, deps);

    case "vault":
      return runVaultCommand(parsed, deps);

    case "service":
      return runServiceCommand(parsed, deps);

    case "update":
      return runUpdateCommand(parsed, deps);

    case "login":
      return runLoginCommand(parsed, deps);

    case "pair":
      return runPairCommand(parsed, deps);
  }
}
