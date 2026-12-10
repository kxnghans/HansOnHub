import { HANSON_DEFAULT_HOST } from "./paths";
import type { OnboardingConfigResponse } from "./types";

/** Safe placeholder rendered in MCP config snippets whenever a new token is not being minted. */
export const REDACTED_TOKEN_PLACEHOLDER = "<YOUR_HANSONHUB_TOKEN>";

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
}

/**
 * Single source of truth for MCP Streamable HTTP and stdio client onboarding snippets.
 * Shared across the Admin REST API, Guest Dashboard, and CLI `hansonhub up` output.
 */
export function buildOnboardingConfig(
  options: BuildOnboardingConfigOptions
): OnboardingConfigResponse {
  const host = options.host ?? HANSON_DEFAULT_HOST;
  const baseUrl = formatLoopbackUrl(host, options.port);
  const dashboardUrl = `${baseUrl}/`;
  const mcpHttpUrl = `${baseUrl}/mcp`;
  const clientId = options.clientId ?? "<YOUR_CLIENT_ID>";
  const bearerValue = options.oneTimeToken ?? REDACTED_TOKEN_PLACEHOLDER;
  const stdioCommand = `hansonhub mcp --client ${clientId}`;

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
          command: "hansonhub",
          args: ["mcp", "--client", clientId],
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
    snippets: {
      streamableHttpJson,
      stdioJson,
    },
  };
}
