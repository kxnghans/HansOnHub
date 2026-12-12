import packageJson from "../../package.json";
import fs from "node:fs";
import path from "node:path";
import { HANSON_DEFAULT_HOST } from "./paths";
import type { CliInvocation, OnboardingConfigResponse } from "./types";

/** Safe placeholder rendered in MCP config snippets whenever a new token is not being minted. */
export const REDACTED_TOKEN_PLACEHOLDER = "<YOUR_HANSONHUB_TOKEN>";
export const CLIENT_ID_PLACEHOLDER = "<YOUR_CLIENT_ID>";

export interface ResolveCliInvocationOptions {
  execPath?: string;
  argv1?: string | null;
  fileExists?: (targetPath: string) => boolean;
}

/**
 * Quote a shell argument only when it contains whitespace or quotes for readable display commands.
 */
function formatShellToken(token: string): string {
  if (/[\s"]/.test(token)) {
    return `"${token.replaceAll('"', '\\"')}"`;
  }
  return token;
}

/**
 * Detect whether the current process is a local source checkout (`bun run src/cli/index.ts`),
 * a compiled standalone binary (`hansonhub.exe` / `hansonhub`), or an installed CLI on PATH.
 * Ensures generated MCP stdio snippets work out of the box in all three environments.
 */
export function resolveCliInvocation(options: ResolveCliInvocationOptions = {}): CliInvocation {
  const execPath = options.execPath ?? process.execPath;
  const argv1 = options.argv1 !== undefined ? options.argv1 : (process.argv[1] ?? null);
  const fileExists = options.fileExists ?? ((targetPath: string) => fs.existsSync(targetPath));

  const execBase = path.posix.basename(execPath.replaceAll("\\", "/")).toLowerCase();
  const isBunRuntime = execBase === "bun" || execBase === "bun.exe";
  const isNodeRuntime = execBase === "node" || execBase === "node.exe";

  if (isBunRuntime && argv1) {
    const normalizedArg = argv1.replaceAll("\\", "/");
    // An npm exec cache directory can disappear after init. Persist a reproducible launcher.
    if (/(?:^|\/)node_modules\/@hansonhub\/cli\/dist\/cli\.js$/i.test(normalizedArg)) {
      const baseArgs = ["--yes", `@hansonhub/cli@${packageJson.version}`];
      return { mode: "installed_cli", command: "npx", baseArgs, displayCommand: `npx ${baseArgs.join(" ")}` };
    }
    const isSourceCliEntry =
      /(?:^|\/)src\/cli\/index\.ts$/i.test(normalizedArg) ||
      (/\.ts$/i.test(normalizedArg) && !normalizedArg.includes("/node_modules/") && !/\.test\.ts$/i.test(normalizedArg));

    if (isSourceCliEntry && fileExists(argv1)) {
      const resolvedScript = path.resolve(argv1);
      return {
        mode: "source_checkout",
        command: "bun",
        baseArgs: ["run", resolvedScript],
        displayCommand: `bun run ${formatShellToken(resolvedScript)}`,
      };
    }
  }

  // Compiled standalone binary (e.g. dist/hansonhub.exe or /usr/local/bin/hansonhub).
  if (!isBunRuntime && !isNodeRuntime && execBase.startsWith("hansonhub")) {
    return {
      mode: "compiled_binary",
      command: execPath,
      baseArgs: [],
      displayCommand: formatShellToken(execPath),
    };
  }

  return {
    mode: "installed_cli",
    command: "hansonhub",
    baseArgs: [],
    displayCommand: "hansonhub",
  };
}

/**
 * Format a loopback URL safely, bracketing raw IPv6 addresses like `::1`.
 */
export function formatLoopbackUrl(host: string, port: number): string {
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${formattedHost}:${port}`;
}

export interface BuildOnboardingConfigOptions {
  port: number;
  host?: string;
  clientId?: string;
  oneTimeToken?: string;
  cliInvocation?: CliInvocation;
}

/**
 * Single source of truth for MCP Streamable HTTP and stdio client onboarding snippets.
 * Shared across the Admin REST API, Guest Dashboard, and CLI `hansonhub up` / `init` output.
 */
export function buildOnboardingConfig(
  options: BuildOnboardingConfigOptions
): OnboardingConfigResponse {
  const host = options.host ?? HANSON_DEFAULT_HOST;
  const baseUrl = formatLoopbackUrl(host, options.port);
  const dashboardUrl = `${baseUrl}/`;
  const mcpHttpUrl = `${baseUrl}/mcp`;
  const clientId = options.clientId ?? CLIENT_ID_PLACEHOLDER;
  const bearerValue = options.oneTimeToken ?? REDACTED_TOKEN_PLACEHOLDER;

  const invocation = options.cliInvocation ?? resolveCliInvocation();
  const stdioArgs = [...invocation.baseArgs, "mcp", "--client", clientId];
  const stdioCommand = `${invocation.displayCommand} mcp --client ${clientId}`;

  const streamableHttpJson = JSON.stringify(
    {
      mcpServers: {
        hansonhub: {
          type: "http",
          url: mcpHttpUrl,
          headers: {
            Authorization: `Bearer ${bearerValue}`,
          },
        },
      },
    },
    null,
    2
  );

  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        hansonhub: {
          command: invocation.command,
          args: stdioArgs,
        },
      },
    },
    null,
    2
  );

  return {
    mcpHttpUrl,
    dashboardUrl,
    stdioCommand,
    stdioConfig: {
      mode: invocation.mode,
      command: invocation.command,
      args: stdioArgs,
    },
    guidance: {
      token: `Replace ${REDACTED_TOKEN_PLACEHOLDER} with the one-time token printed on first "hansonhub up" / "hansonhub init", or mint a new one with "hansonhub token create <name>".`,
      clientId: `Replace ${CLIENT_ID_PLACEHOLDER} with an active client ID from "hansonhub token list" (for example, cli_...).`,
    },
    snippets: {
      streamableHttpJson,
      stdioJson,
    },
  };
}
