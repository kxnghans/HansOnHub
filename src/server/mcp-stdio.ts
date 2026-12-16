import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  resolveHansonHome,
  HansonError,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
} from "../contracts/index.ts";
import { createMcpServerForClient } from "./mcp-tools.ts";

export interface StdioMcpServerOptions {
  clientId: string;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  homeDir?: string;
  dashboardBaseUrl?: string;
  pairedNodeId?: string;
  onClose?: () => void;
  onError?: (err: Error) => void;
}

export interface StdioMcpServerHandle {
  readonly server: McpServer;
  readonly transport: StdioServerTransport;
  close(): Promise<void>;
}

/**
 * Connect a client-scoped HansOnHub MCP server to standard input/output streams
 * and return lifecycle hooks so CLI callers can tear down cleanly on close or error.
 */
export async function startStdioMcpServer(
  options: StdioMcpServerOptions
): Promise<StdioMcpServerHandle> {
  const client = options.store.getClient(options.clientId);
  if (!client || client.revokedAt !== null) {
    throw new HansonError(
      "UNAUTHORIZED",
      `MCP client "${options.clientId}" is missing or revoked`
    );
  }

  const server = createMcpServerForClient({
    ...options,
    allowPolicyElicitation: true,
    homeDir: options.homeDir ?? resolveHansonHome(),
  });
  const transport = new StdioServerTransport();

  if (options.onClose) {
    transport.onclose = options.onClose;
  }
  if (options.onError) {
    transport.onerror = options.onError;
  }

  await server.connect(transport);

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    await transport.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  };

  return { server, transport, close };
}
