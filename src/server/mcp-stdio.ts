import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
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
  dashboardBaseUrl?: string;
}

/**
 * Connect a client-scoped HansOnHub MCP server to standard input/output streams.
 */
export async function startStdioMcpServer(options: StdioMcpServerOptions): Promise<void> {
  const client = options.store.getClient(options.clientId);
  if (!client || client.revokedAt !== null) {
    throw new HansonError(
      "UNAUTHORIZED",
      `MCP client "${options.clientId}" is missing or revoked`
    );
  }

  const server = createMcpServerForClient(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
