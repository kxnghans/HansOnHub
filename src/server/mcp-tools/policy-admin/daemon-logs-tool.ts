import { createHash } from "node:crypto";
import { resolveControls } from "../../../contracts/controls";
import { ReadDaemonLogsInputSchema } from "@hansonhub/contracts/schemas";
import {
  HansonError,
  isHansonError,
} from "../../../contracts/index.ts";
import { memoryDiagnostics } from "../../runtime-health";
import { summarizeNodeHealth } from "../../node-health";
import { getRecentStructuredDiagnostics } from "../../daemon-log";
import {
  MCP_SERVER_VERSION,
  jsonTextResult,
  parseToolInput,
  scopedRuntimeState,
  type McpToolRegistrationContext,
} from "../shared";

/**
 * Registered last (tool #22) to preserve the exact original `catalog` insertion order
 * and SHA-256 `tool-list-revision`.
 */
export function registerReadDaemonLogsTool(ctx: McpToolRegistrationContext): void {
  const {
    server,
    catalog,
    clientId,
    store,
    getDiagnosticsContext,
    connection,
    handleToolError,
    assertActiveClient,
  } = ctx;

  // Read-only, fixed-category daemon diagnostics. Raw logs remain on the device.
  catalog.set("read_daemon_logs", server.registerTool(
    "read_daemon_logs",
    {
      title: "Read Daemon Logs",
      description:
        "Check connection.lane, daemonVersion, service health and RSS. Select live, audit, recovery or watchdog for bounded caller-scoped diagnostics. System Management governs detail. No raw logs. Never replay a write on timeout.",
      inputSchema: ReadDaemonLogsInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        assertActiveClient();
        const parsed = parseToolInput(ReadDaemonLogsInputSchema, {
          ...(args.scope !== undefined ? { scope: args.scope } : {}),
          ...(args.profileId !== undefined ? { profileId: args.profileId } : {}),
          ...(args.reasonCode !== undefined ? { reasonCode: args.reasonCode } : {}),
          ...(args.sinceMinutes !== undefined ? { sinceMinutes: args.sinceMinutes } : {}),
          ...(args.limit !== undefined || args.lines !== undefined ? { limit: args.limit ?? args.lines } : {}),
        });
        const scope = parsed.scope ?? "live";
        const limit = parsed.limit ?? 25;
        const since = new Date(Date.now() - (parsed.sinceMinutes ?? 60) * 60000).toISOString();
        const controls = store.controls?.read().controls;
        const ids: string[] = [];
        const candidates = parsed.profileId ? [ctx.assertProfileVisible(parsed.profileId, true).profile] : store.listProfiles();
        for (const p of candidates) {
          try { ctx.assertProfileVisible(p.id, true); } catch { continue; }
          const tier = controls ? resolveControls(controls, { profileId: p.id, clientId }).systemManagement : "block";
          if (p.isProtected || tier === "block") {
            if (parsed.profileId) throw new HansonError("FORBIDDEN", "Diagnostics unavailable for this profile.");
            continue;
          }
          if (tier === "ask") {
            if (!parsed.profileId || !ctx.browser.authorizeDiagnostics) continue;
            const binding = createHash("sha256").update(JSON.stringify([scope, parsed.reasonCode, parsed.sinceMinutes, limit])).digest("hex");
            ctx.browser.authorizeDiagnostics(clientId, p.id, binding);
          }
          ids.push(p.id);
        }
        const diagnostics = scope === "live"
          ? getRecentStructuredDiagnostics(50, clientId).filter(row => row.profileId && ids.includes(row.profileId)
            && row.timestamp >= since && (!parsed.reasonCode || row.reasonSubcode === parsed.reasonCode)).slice(-limit)
          : store.recovery?.diagnostics(clientId, ids, scope, since, limit, parsed.reasonCode) ?? [];
        const diag = getDiagnosticsContext?.() ?? null;
        // Raw daemon output can contain provider-controlled text, even after pattern redaction.
        // Keep response keys stable for clients, but return no unstructured log lines.
        const nodeHealth = summarizeNodeHealth(diag ?? undefined, ids.length ? store.listAudit(25) : []);
        const health = ids.length ? diag?.runtimeHealth?.() : undefined;
        store.appendAudit({
          clientId,
          profileId: null,
          action: "mcp.read_daemon_logs",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonTextResult({
          version: MCP_SERVER_VERSION,
          connection: connection(),
          startedAt: diag?.startedAt ?? null,
          nodeHealth,
          ...memoryDiagnostics(),
          ...(health ? { rssLast15m: health.rssLast15m, hostMemoryPressure: health.hostMemoryPressure,
            orphanDaemonPidsCount: health.orphanDaemonPidsCount } : {}),
          scope, diagnostics,
          ...(scope === "watchdog" && ids.length ? { watchdog: {
            restartsLastHour: store.runtimeCounts?.().watchdogRestartsLastHour ?? 0,
            matchingTimeouts: diagnostics.length,
          } } : {}),
          ...(scope !== "live" && !ids.length ? { guidance: "Select a permitted profileId to request scoped diagnostics." } : {}),
          ...(parsed.profileId && ids.length ? { runtimeState: scopedRuntimeState(ctx.browser, ids[0]!, clientId) } : {}),
          lineCount: 0,
          lines: [],
        });
      } catch (err) {
        if (isHansonError(err) && err.code === "APPROVAL_REQUIRED") ctx.onPendingRequestCreated?.();
        return handleToolError({
          err,
          store,
          clientId,
          ...(isHansonError(err) && typeof err.details?.challengeId === "string"
            ? { portalUrl: ctx.portalUrl("challenge", err.details.challengeId) } : {}),
          profileId: args.profileId ?? null,
          action: "mcp.read_daemon_logs",
          origin: null,
        });
      }
    }
  ));
}
