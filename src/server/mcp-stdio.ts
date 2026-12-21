import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  HANSON_DEFAULT_HOST,
  createDisabledRelayStatus,
  resolveHansonHome,
  HansonError,
  type DetectedVaultSummary,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
} from "../contracts/index.ts";
import { inspectVaultHealth, verifyVaultHealth } from "../browser/credential-provider.ts";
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

export interface StdioBridgeHandle {
  close(): Promise<void>;
}

/**
 * Bridge local stdio MCP directly to the running loopback HansOnHub HTTP daemon so stdio clients
 * (Claude Code, Cursor, Codex) share the daemon's BrowserRuntime, TakeoverTargets, and vault health.
 */
export async function startStdioBridgeToDaemon(options: {
  clientId: string;
  port: number;
  adminToken: string;
  onClose?: () => void;
  onError?: (err: Error) => void;
}): Promise<StdioBridgeHandle> {
  const stdioTransport = new StdioServerTransport();
  const httpTransport = new StreamableHTTPClientTransport(
    new URL(`http://${HANSON_DEFAULT_HOST}:${options.port}/mcp`),
    {
      requestInit: {
        headers: {
          "X-HansonHub-Admin-Token": options.adminToken,
          "X-HansonHub-Stdio-Client-Id": options.clientId,
        },
      },
    }
  );

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    await httpTransport.terminateSession().catch(() => undefined);
    await httpTransport.close().catch(() => undefined);
    await stdioTransport.close().catch(() => undefined);
  };

  stdioTransport.onmessage = (message) => {
    void httpTransport.send(message).catch((err) => {
      options.onError?.(err instanceof Error ? err : new Error(String(err)));
    });
  };
  httpTransport.onmessage = (message) => {
    void stdioTransport.send(message).catch((err) => {
      options.onError?.(err instanceof Error ? err : new Error(String(err)));
    });
  };
  stdioTransport.onclose = () => {
    void close().finally(() => options.onClose?.());
  };
  httpTransport.onclose = () => {
    void close().finally(() => options.onClose?.());
  };
  stdioTransport.onerror = (err) => options.onError?.(err);
  httpTransport.onerror = (err) => options.onError?.(err);

  await httpTransport.start();
  await stdioTransport.start();
  return { close };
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

  const effectiveHome = options.homeDir ?? resolveHansonHome();
  const startedAt = new Date().toISOString();
  let cachedVaultHealth: DetectedVaultSummary[] = inspectVaultHealth(effectiveHome);
  try {
    cachedVaultHealth = await verifyVaultHealth(effectiveHome, cachedVaultHealth);
  } catch {
    // Keep non-verified local inspection snapshot if verification subprocesses fail.
  }

  const server = createMcpServerForClient({
    ...options,
    allowPolicyElicitation: true,
    homeDir: effectiveHome,
    getVaultHealth: () => cachedVaultHealth,
    getDiagnosticsContext: () => ({
      nodeId: options.pairedNodeId ?? null,
      startedAt,
      relayStatus: createDisabledRelayStatus(),
      cloudSync: null,
    }),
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
