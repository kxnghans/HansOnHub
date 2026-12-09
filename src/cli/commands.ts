import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createLocalRuntime, startLocalDaemon } from "../bootstrap.ts";
import {
  HANSON_DEFAULT_HOST,
  HansonError,
  getAdminTokenPath,
  resolveHansonHome,
  resolveHansonPort,
  type ClientRecord,
} from "../contracts/index.ts";
import { startStdioMcpServer } from "../server/index.ts";
import { CLI_VERSION, formatHelp, type ParsedCliCommand } from "./args.ts";
import { HansonAdminClient } from "./client.ts";
import { formatDoctorHuman, runDoctor } from "./doctor.ts";
import {
  formatApproval,
  formatApprovals,
  formatClients,
  formatCreatedClient,
  formatJson,
  formatPolicies,
  formatProfileStatus,
  formatProfiles,
  formatStatus,
  formatUpSummary,
} from "./format.ts";

const DEFAULT_GUEST_PROFILE_ID = "default";
const DEFAULT_GUEST_PROFILE_NAME = "Default Guest Profile";
const DEFAULT_GUEST_CLIENT_NAME = "local-guest-client";
const DAEMON_BOOT_POLL_MS = 150;
const DAEMON_BOOT_TIMEOUT_MS = 10_000;

export interface CliExecutionContext {
  homeDir?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

/**
 * Determine how to spawn a detached child copy of the current CLI entrypoint,
 * working both under `bun run src/cli/index.ts` and as a compiled Bun standalone binary.
 */
function resolveSelfSpawnCommand(port: number): { command: string; args: string[] } {
  const execBase = path.basename(process.execPath).toLowerCase();
  const isBunRuntime = execBase === "bun" || execBase === "bun.exe";
  const scriptArg = process.argv[1];

  if (isBunRuntime && scriptArg && fs.existsSync(scriptArg)) {
    return {
      command: process.execPath,
      args: [scriptArg, "start", "--foreground", "--port", String(port)],
    };
  }

  return {
    command: process.execPath,
    args: ["start", "--foreground", "--port", String(port)],
  };
}

/**
 * Best-effort local browser opener for `hanson up` when interactive desktop opening is requested.
 */
function openDashboardInBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      const child = spawn("cmd", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(opener, [url], { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    // Non-fatal: the bootstrap URL is always printed to stdout for manual opening.
  }
}

async function isDaemonHealthy(client: HansonAdminClient): Promise<boolean> {
  try {
    const health = await client.health();
    return health.ok === true;
  } catch {
    return false;
  }
}

/**
 * Spawn the daemon in the background and wait until its loopback `/api/health` responds.
 */
async function ensureDaemonRunning(params: {
  client: HansonAdminClient;
  port: number;
  homeDir: string;
  env: NodeJS.ProcessEnv;
}): Promise<boolean> {
  if (await isDaemonHealthy(params.client)) {
    return false;
  }

  const { command, args } = resolveSelfSpawnCommand(params.port);
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    env: {
      ...params.env,
      HANSON_HOME: params.homeDir,
      HANSON_PORT: String(params.port),
    },
  });
  child.unref();

  const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isDaemonHealthy(params.client)) {
      return true;
    }
    await Bun.sleep(DAEMON_BOOT_POLL_MS);
  }

  throw new HansonError(
    "INTERNAL_ERROR",
    `Timed out waiting for local HansOn daemon on http://${HANSON_DEFAULT_HOST}:${params.port}`
  );
}

function readAdminTokenSafe(homeDir: string): string | null {
  const tokenPath = getAdminTokenPath(homeDir);
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  return token.length > 0 ? token : null;
}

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
    });

  switch (parsed.command) {
    case "help":
      writeOut(formatHelp());
      return 0;

    case "version":
      writeOut(CLI_VERSION);
      return 0;

    case "start": {
      const port = resolvePort(parsed.port);
      const handle = await startLocalDaemon({
        homeDir,
        host: HANSON_DEFAULT_HOST,
        port,
        installSignalHandlers: true,
      });

      writeOut(
        `HansOn daemon v${CLI_VERSION} listening on http://${handle.daemon.host}:${handle.daemon.port} (PID ${process.pid})`
      );
      writeOut(`MCP endpoint: http://${handle.daemon.host}:${handle.daemon.port}/mcp`);
      writeOut(`Home dir:     ${handle.runtime.homeDir}`);

      // Keep foreground daemon process alive until interrupted or stopped via API.
      await new Promise<void>(() => {});
      return 0;
    }

    case "up": {
      const port = resolvePort(parsed.port);
      const client = createClient(port);
      await ensureDaemonRunning({ client, port, homeDir, env });

      // Ensure at least one guest browser profile exists.
      const profiles = await client.listProfiles();
      const activeProfile =
        profiles[0] ??
        (await client.createProfile({
          id: DEFAULT_GUEST_PROFILE_ID,
          name: DEFAULT_GUEST_PROFILE_NAME,
        }));

      // Ensure at least one active MCP client exists; print its bearer token once when newly minted.
      const existingClients = (await client.listClients()).filter((c) => c.revokedAt === null);
      let activeClient: ClientRecord;
      let oneTimeToken: string | undefined;

      if (existingClients[0]) {
        activeClient = existingClients[0];
      } else {
        const created = await client.createClient(DEFAULT_GUEST_CLIENT_NAME);
        activeClient = created.client;
        oneTimeToken = created.token;
      }

      const adminToken = readAdminTokenSafe(homeDir);
      const bootstrapUrl = adminToken
        ? `http://${HANSON_DEFAULT_HOST}:${port}/?token=${encodeURIComponent(adminToken)}`
        : `http://${HANSON_DEFAULT_HOST}:${port}/`;

      writeOut(
        formatUpSummary({
          port,
          profileId: activeProfile.id,
          client: activeClient,
          oneTimeToken,
        })
      );
      writeOut("");
      writeOut(`Dashboard bootstrap URL (sets local HttpOnly cookie): ${bootstrapUrl}`);

      if (parsed.openDashboard && env.CI !== "true") {
        openDashboardInBrowser(bootstrapUrl);
      }

      return 0;
    }

    case "status": {
      const status = await createClient(parsed.port).status();
      writeOut(formatStatus(status, parsed.json));
      return 0;
    }

    case "stop": {
      const stopBrowsers = parsed.withBrowsers === true;
      await createClient(parsed.port).stopDaemon({ stopBrowsers });
      writeOut(
        stopBrowsers
          ? "HansOn daemon stopping (managed Chromium browsers will also be stopped)."
          : "HansOn daemon stopping (detached Chromium sessions preserved for restart reattachment)."
      );
      return 0;
    }

    case "profile": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "list": {
          const profiles = await client.listProfiles();
          writeOut(formatProfiles(profiles, parsed.json));
          return 0;
        }
        case "create": {
          const profile = await client.createProfile({
            id: parsed.profileId,
            name: parsed.name,
          });
          writeOut(
            parsed.json
              ? formatJson(profile)
              : `Created profile "${profile.id}" (${profile.name}) at ${profile.userDataDir}`
          );
          return 0;
        }
        case "launch": {
          const runtime = await client.launchProfile(parsed.profileId, {
            headless: parsed.headless,
            initialUrl: parsed.initialUrl,
          });
          writeOut(
            parsed.json
              ? formatJson(runtime)
              : `Profile "${runtime.profileId}" browser running (PID ${runtime.pid}, CDP port ${runtime.cdpPort})`
          );
          return 0;
        }
        case "stop": {
          const result = await client.stopProfile(parsed.profileId);
          writeOut(
            parsed.json
              ? formatJson({ profileId: parsed.profileId, ...result })
              : result.stopped
                ? `Stopped Chromium browser for profile "${parsed.profileId}".`
                : `Profile "${parsed.profileId}" browser was already stopped.`
          );
          return 0;
        }
        case "status": {
          const status = await client.profileStatus(parsed.profileId);
          writeOut(formatProfileStatus(parsed.profileId, status, parsed.json));
          return 0;
        }
      }
      break;
    }

    case "token": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "create": {
          const created = await client.createClient(parsed.name);
          writeOut(formatCreatedClient(created, parsed.json));
          return 0;
        }
        case "list": {
          const clients = await client.listClients();
          writeOut(formatClients(clients, parsed.json));
          return 0;
        }
        case "revoke": {
          const result = await client.deleteClient(parsed.clientId);
          writeOut(
            parsed.json
              ? formatJson({ clientId: parsed.clientId, ...result })
              : `Revoked MCP client "${parsed.clientId}".`
          );
          return 0;
        }
      }
      break;
    }

    case "allow": {
      const policy = await createClient(parsed.port).grantPolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
        readAllowed: true,
        interactMode: parsed.interactMode,
      });
      writeOut(
        parsed.json
          ? formatJson(policy)
          : `Allowed ${policy.clientId} -> ${policy.profileId} @ ${policy.origin} (read=allow, interact=${policy.interactMode})`
      );
      return 0;
    }

    case "deny": {
      const result = await createClient(parsed.port).revokePolicy({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
      });
      writeOut(
        parsed.json
          ? formatJson({
              clientId: parsed.clientId,
              profileId: parsed.profileId,
              origin: parsed.origin,
              ...result,
            })
          : `Revoked access for ${parsed.clientId} -> ${parsed.profileId} @ ${parsed.origin}`
      );
      return 0;
    }

    case "policies": {
      const policies = await createClient(parsed.port).listPolicies({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        activeOnly: true,
      });
      writeOut(formatPolicies(policies, parsed.json));
      return 0;
    }

    case "approvals": {
      const client = createClient(parsed.port);
      switch (parsed.subcommand) {
        case "list": {
          const approvals = await client.listApprovals();
          writeOut(formatApprovals(approvals, parsed.json));
          return 0;
        }
        case "approve": {
          const updated = await client.approveAction(parsed.approvalId);
          writeOut(formatApproval(updated, parsed.json));
          return 0;
        }
        case "deny": {
          const updated = await client.denyAction(parsed.approvalId);
          writeOut(formatApproval(updated, parsed.json));
          return 0;
        }
      }
      break;
    }

    case "mcp": {
      const runtime = createLocalRuntime({ homeDir });
      const port = resolvePort();
      const dashboardBaseUrl = `http://${HANSON_DEFAULT_HOST}:${port}`;

      const shutdown = () => {
        void runtime.dispose({ stopBrowsers: false }).finally(() => {
          process.exit(0);
        });
      };

      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
      process.stdin.once("end", shutdown);

      await startStdioMcpServer({
        clientId: parsed.clientId,
        store: runtime.store,
        policy: runtime.policy,
        browser: runtime.browser,
        dashboardBaseUrl,
      });

      // Keep stdio MCP server running until stdin closes or signal arrives.
      await new Promise<void>(() => {});
      return 0;
    }

    case "doctor": {
      const report = await runDoctor({
        homeDir,
        port: resolvePort(parsed.port),
        fixStale: parsed.fixStale,
      });
      writeOut(parsed.json ? formatJson(report) : formatDoctorHuman(report));
      return report.ok ? 0 : 1;
    }
  }

  return 0;
}
