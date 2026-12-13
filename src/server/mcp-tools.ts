import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import packageJson from "../../package.json";
import {
  HansonError,
  InteractToolInputShape,
  NavigateInputSchema,
  ReadPageInputSchema,
  RequestPolicyChangeInputSchema,
  ScreenshotInputSchema,
  SessionStatusInputSchema,
  isHansonError,
  parseCanonicalOrigin,
  type AuditDecision,
  type ClientRecord,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type InteractAction,
  type InteractActionType,
  type WriteApprovalRecord,
} from "../contracts/index.ts";

const DEFAULT_MAX_TEXT_CHARS = 16_384;
const DEFAULT_MAX_SNAPSHOT_CHARS = 16_384;
const MCP_SERVER_VERSION: string = packageJson.version;

export interface McpToolsOptions {
  clientId: string;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  dashboardBaseUrl?: string;
  onApprovalCreated?: (approval: WriteApprovalRecord) => void;
}

function safeOriginFromUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    return parseCanonicalOrigin(url);
  } catch {
    return null;
  }
}

function jsonTextResult(payload: unknown, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

function normalizeInteractType(
  rawType:
    | "click"
    | "fill"
    | "type"
    | "select"
    | "press"
    | "submit"
    | "wait"
    | "dialog"
    | "upload_file"
    | "capture_download"
): InteractActionType {
  // Support "type" as an ergonomic alias for contract action "fill".
  return rawType === "type" ? "fill" : rawType;
}

function truncateText(value: string, maxChars: number): { text: string; truncated: boolean } {
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  return { text: value.slice(0, maxChars), truncated: true };
}

/**
 * Safely map any thrown error into a structured MCP tool error response and minimal audit entry.
 * Never leaks stack traces, tokens, cookies, raw SQLite errors, or page payloads.
 */
function handleToolError(params: {
  err: unknown;
  store: IStateStore;
  clientId: string;
  profileId: string | null;
  action: string;
  origin: string | null;
}): CallToolResult {
  const { err, store, clientId, profileId, action, origin } = params;

  if (isHansonError(err)) {
    const decision: AuditDecision =
      err.code === "APPROVAL_REQUIRED"
        ? "pending_approval"
        : err.code === "ORIGIN_NOT_ALLOWED" ||
            err.code === "FORBIDDEN" ||
            err.code === "UNAUTHORIZED" ||
            err.code === "APPROVAL_INVALID" ||
            err.code === "TAB_OWNERSHIP_VIOLATION"
          ? "deny"
          : "error";

    const resolvedOrigin =
      origin ??
      safeOriginFromUrl(typeof err.details?.origin === "string" ? err.details.origin : null);
    const detailReasonCode =
      typeof err.details?.reasonCode === "string" ? err.details.reasonCode : null;

    store.appendAudit({
      clientId,
      profileId,
      action,
      origin: resolvedOrigin,
      decision,
      reasonCode: detailReasonCode ?? err.code,
    });

    const isError = err.code !== "APPROVAL_REQUIRED";
    const approvalExtras =
      err.code === "APPROVAL_REQUIRED"
        ? {
            executed: false,
            status: "approval_required" as const,
            approvalId:
              typeof err.details?.approvalId === "string" ? err.details.approvalId : null,
            dashboardUrl:
              typeof err.details?.dashboardUrl === "string" ? err.details.dashboardUrl : null,
          }
        : {};

    return jsonTextResult(
      {
        code: err.code,
        ...(detailReasonCode ? { reasonCode: detailReasonCode } : {}),
        message: err.message,
        ...approvalExtras,
        ...(err.details ? { details: err.details } : {}),
      },
      isError
    );
  }

  store.appendAudit({
    clientId,
    profileId,
    action,
    origin,
    decision: "error",
    reasonCode: "INTERNAL_ERROR",
  });

  return jsonTextResult(
    {
      code: "INTERNAL_ERROR",
      message: "Tool execution failed",
    },
    true
  );
}

/**
 * Build a client-scoped MCP server exposing only the 6 lean, policy-enforced browser tools.
 */
export function createMcpServerForClient(options: McpToolsOptions): McpServer {
  const { clientId, store, policy, browser, dashboardBaseUrl, onApprovalCreated } = options;

  /** Emit a non-blocking notification when a pending write approval is created. */
  const notifyApprovalCreated = (approvalId: string | null | undefined): void => {
    if (!onApprovalCreated || !approvalId) {
      return;
    }
    try {
      const record = store.getApproval(approvalId);
      if (record) {
        onApprovalCreated(record);
      }
    } catch {
      // Never allow webhook notification hooks to interfere with MCP tool execution.
    }
  };

  const server = new McpServer({
    name: "hansonhub",
    version: MCP_SERVER_VERSION,
  });

  /**
   * Verify on every tool invocation that the client still exists, has not been revoked,
   * and that the node is not globally paused (critical for long-lived stdio and HTTP sessions).
   */
  const assertActiveClient = (): ClientRecord => {
    const client = store.getClient(clientId);
    if (!client || client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", "MCP client has been revoked or removed");
    }
    if (store.getPaused()) {
      throw new HansonError(
        "FORBIDDEN",
        "All HansOnHub nodes are currently paused by the operator",
        { reasonCode: "NODES_PAUSED" }
      );
    }
    return client;
  };

  const assertProfileVisible = (profileId: string, requireRead = false) => {
    const client = assertActiveClient();
    const profile = store.getProfile(profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" does not exist`);
    }

    const activePolicies = store.listPolicies({
      clientId,
      profileId,
      activeOnly: true,
    });

    const hasExplicitAccess = requireRead
      ? activePolicies.some((item) => item.readAllowed)
      : activePolicies.some((item) => item.readAllowed || item.interactMode !== "deny");

    const hasScopeAccess =
      client.scopeMode === "all_non_protected" && profile.isProtected !== true;

    if (!hasExplicitAccess && !hasScopeAccess) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Client has no active origin policy for this profile"
      );
    }

    return { profile, activePolicies };
  };

  // 1. list_profiles — returns only profiles visible to this client, zero secrets/paths
  server.registerTool(
    "list_profiles",
    {
      title: "List Profiles",
      description:
        "List dedicated browser profiles visible to this MCP client with granted origins and running state.",
      inputSchema: {},
    },
    async () => {
      try {
        const client = assertActiveClient();
        const policies = store.listPolicies({ clientId, activeOnly: true });
        const activeIds = new Set(await browser.listActiveProfileIds());

        const grouped = new Map<
          string,
          Array<{ origin: string; readAllowed: boolean; interactMode: string }>
        >();

        for (const grant of policies) {
          if (!grant.readAllowed && grant.interactMode === "deny") {
            continue;
          }
          const existing = grouped.get(grant.profileId) ?? [];
          existing.push({
            origin: grant.origin,
            readAllowed: grant.readAllowed,
            interactMode: grant.interactMode,
          });
          grouped.set(grant.profileId, existing);
        }

        const visibleProfileIds = new Set<string>(grouped.keys());
        if (client.scopeMode === "all_non_protected") {
          for (const candidate of store.listProfiles()) {
            if (candidate.isProtected !== true) {
              visibleProfileIds.add(candidate.id);
            }
          }
        }

        const profiles: Array<{
          profileId: string;
          name: string;
          browserRunning: boolean;
          autoLaunch: boolean;
          isProtected: boolean;
          browseMode: string;
          stagingEnabled: boolean;
          allowedOrigins: Array<{ origin: string; readAllowed: boolean; interactMode: string }>;
        }> = [];

        for (const profileId of visibleProfileIds) {
          const profile = store.getProfile(profileId);
          if (!profile) {
            continue;
          }
          const explicitOrigins = grouped.get(profileId) ?? [];
          const hasWildcardRead =
            profile.isProtected !== true &&
            (client.scopeMode === "all_non_protected" ||
              (profile.browseMode === "open_browsing" &&
                explicitOrigins.some((item) => item.readAllowed)));

          const allowedOrigins = hasWildcardRead
            ? [
                ...explicitOrigins,
                { origin: "*", readAllowed: true, interactMode: "deny" },
              ]
            : explicitOrigins;

          profiles.push({
            profileId: profile.id,
            name: profile.name,
            browserRunning: activeIds.has(profile.id),
            autoLaunch: profile.autoLaunch === true,
            isProtected: profile.isProtected === true,
            browseMode: profile.browseMode ?? "locked",
            stagingEnabled: profile.stagingEnabled === true,
            allowedOrigins,
          });
        }

        store.appendAudit({
          clientId,
          profileId: null,
          action: "mcp.list_profiles",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        if (profiles.length === 0) {
          const localConsoleUrl = dashboardBaseUrl ?? "http://127.0.0.1:4321";
          return jsonTextResult({
            profiles,
            hint: `No browser profiles or origins are granted to this client yet. Grant access in the local console (${localConsoleUrl}), run \`hansonhub allow ${clientId} <profile> <origin>\`, or manage remote grants at https://hansonhub.dev/#console.`,
          });
        }

        return jsonTextResult({ profiles });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: null,
          action: "mcp.list_profiles",
          origin: null,
        });
      }
    }
  );

  // 2. session_status — checks authenticated | needs_reauth | browser_stopped | unknown
  server.registerTool(
    "session_status",
    {
      title: "Session Status",
      description:
        "Check whether a dedicated browser profile session is authenticated, needs re-authentication, or is stopped.",
      inputSchema: SessionStatusInputSchema.shape,
    },
    async (args) => {
      const originHint = args.origin ?? null;
      try {
        assertProfileVisible(args.profileId, false);

        if (args.origin) {
          const decision = policy.evaluateNavigation(clientId, args.profileId, args.origin);
          if (!decision.allowed) {
            throw new HansonError(
              "ORIGIN_NOT_ALLOWED",
              "Requested origin is not granted for this client and profile",
              { reasonCode: decision.reasonCode }
            );
          }
        }

        const status = await browser.sessionStatus(clientId, args.profileId, args.origin);
        const auditedOrigin = status.activeOrigin ?? originHint;

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.session_status",
          origin: auditedOrigin,
          decision: "allow",
          reasonCode: status.status.toUpperCase(),
        });

        return jsonTextResult(status);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: args.profileId,
          action: "mcp.session_status",
          origin: originHint,
        });
      }
    }
  );

  // 3. navigate — policy-enforced navigation on client's isolated tab
  server.registerTool(
    "navigate",
    {
      title: "Navigate",
      description:
        "Navigate this client's isolated browser tab to an explicitly authorized http/https URL.",
      inputSchema: NavigateInputSchema.shape,
    },
    async (args) => {
      const targetOrigin = safeOriginFromUrl(args.url);
      try {
        assertActiveClient();
        const profile = store.getProfile(args.profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${args.profileId}" does not exist`);
        }

        const decision = policy.evaluateNavigation(clientId, args.profileId, args.url);
        if (!decision.allowed) {
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Navigation target origin is not allowed by policy",
            {
              reasonCode: decision.reasonCode,
              origin: decision.origin ?? targetOrigin,
            }
          );
        }

        const result = await browser.navigate(clientId, args.profileId, args.url);

        // Defense-in-depth check in case navigation landed on a redirected disallowed origin.
        const postDecision = policy.evaluateNavigation(clientId, args.profileId, result.url);
        if (!postDecision.allowed) {
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Navigation redirected to an unauthorized origin",
            {
              reasonCode: postDecision.reasonCode,
              origin: postDecision.origin ?? result.origin,
            }
          );
        }

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.navigate",
          origin: result.origin,
          decision: "allow",
          reasonCode: decision.reasonCode,
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: args.profileId,
          action: "mcp.navigate",
          origin: targetOrigin,
        });
      }
    }
  );

  // 4. read_page — bounded text + accessibility snapshot on approved page
  server.registerTool(
    "read_page",
    {
      title: "Read Page",
      description:
        "Return bounded text and optional accessibility snapshot from this client's current approved page.",
      inputSchema: ReadPageInputSchema.shape,
    },
    async (args) => {
      try {
        assertProfileVisible(args.profileId, true);

        const maxTextChars = args.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;
        const maxSnapshotChars = args.maxSnapshotChars ?? DEFAULT_MAX_SNAPSHOT_CHARS;

        const result = await browser.readPage(clientId, args.profileId, {
          maxTextChars,
          maxSnapshotChars,
          includeSnapshot: args.includeSnapshot,
          popupIndex: args.popupIndex,
        });

        const decision = policy.evaluateNavigation(clientId, args.profileId, result.url);
        if (!decision.allowed) {
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Current page origin is not authorized for reading",
            { reasonCode: decision.reasonCode, origin: decision.origin ?? result.origin }
          );
        }

        const boundedText = truncateText(result.text, maxTextChars);
        let boundedSnapshot = result.accessibilitySnapshot;
        let snapshotTruncated = false;
        if (boundedSnapshot !== null) {
          const snap = truncateText(boundedSnapshot, maxSnapshotChars);
          boundedSnapshot = snap.text;
          snapshotTruncated = snap.truncated;
        }

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.read_page",
          origin: result.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult({
          ...result,
          text: boundedText.text,
          accessibilitySnapshot: boundedSnapshot,
          truncated: result.truncated || boundedText.truncated || snapshotTruncated,
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: args.profileId,
          action: "mcp.read_page",
          origin: null,
        });
      }
    }
  );

  // 5. screenshot — bounded base64 image + metadata of approved page
  server.registerTool(
    "screenshot",
    {
      title: "Screenshot",
      description:
        "Capture a bounded screenshot of this client's current approved browser tab.",
      inputSchema: ScreenshotInputSchema.shape,
    },
    async (args) => {
      try {
        assertProfileVisible(args.profileId, true);

        const result = await browser.screenshot(clientId, args.profileId, {
          format: args.format,
          quality: args.quality,
          maxBytes: args.maxBytes,
        });

        const decision = policy.evaluateNavigation(clientId, args.profileId, result.url);
        if (!decision.allowed) {
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Current page origin is not authorized for screenshots",
            { reasonCode: decision.reasonCode, origin: decision.origin ?? result.origin }
          );
        }

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.screenshot",
          origin: result.origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return {
          content: [
            {
              type: "image",
              data: result.base64,
              mimeType: result.mimeType,
            },
            {
              type: "text",
              text: JSON.stringify({
                url: result.url,
                origin: result.origin,
                mimeType: result.mimeType,
                byteLength: result.byteLength,
                width: result.width,
                height: result.height,
              }),
            },
          ],
        };
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: args.profileId,
          action: "mcp.screenshot",
          origin: null,
        });
      }
    }
  );

  // 6. interact — policy-gated interaction with single-use operator approval workflow
  server.registerTool(
    "interact",
    {
      title: "Interact",
      description:
        "Perform a policy-gated interaction on this client's current approved page. Returns APPROVAL_REQUIRED with an approvalId when operator approval is needed.",
      inputSchema: InteractToolInputShape,
    },
    async (args) => {
      const normalizedType = normalizeInteractType(args.type);
      try {
        assertProfileVisible(args.profileId, false);

        const selector = args.selector?.trim() ?? "";
        if (normalizedType !== "wait" && normalizedType !== "dialog" && selector.length === 0) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Action "${normalizedType}" requires a non-empty CSS selector`
          );
        }

        const action: InteractAction = {
          type: normalizedType,
          selector,
          value: args.value,
          key: args.key,
          approvalId: args.approvalId,
          timeoutMs: args.timeoutMs,
          waitUntil: args.waitUntil,
          dialogAction: args.dialogAction,
          stagingPath: args.stagingPath,
          maxBytes: args.maxBytes,
          popupIndex: args.popupIndex,
        };

        const result = await browser.interact(
          clientId,
          args.profileId,
          action,
          dashboardBaseUrl
        );

        if (result.status === "executed") {
          store.appendAudit({
            clientId,
            profileId: args.profileId,
            action: `mcp.interact.${action.type}`,
            origin: result.origin,
            decision: "allow",
            reasonCode: result.reasonCode,
          });

          return jsonTextResult(result, false);
        }

        if (result.status === "approval_required") {
          store.appendAudit({
            clientId,
            profileId: args.profileId,
            action: `mcp.interact.${action.type}`,
            origin: result.origin,
            decision: "pending_approval",
            reasonCode: "APPROVAL_REQUIRED",
          });
          notifyApprovalCreated(result.approvalId);

          return jsonTextResult(
            {
              code: "APPROVAL_REQUIRED",
              executed: false,
              status: "approval_required",
              approvalId: result.approvalId ?? null,
              dashboardUrl: result.dashboardUrl ?? dashboardBaseUrl ?? null,
              url: result.url,
              origin: result.origin,
              reasonCode: result.reasonCode,
              message: result.message,
            },
            false
          );
        }

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: `mcp.interact.${action.type}`,
          origin: result.origin,
          decision: "deny",
          reasonCode: result.reasonCode,
        });

        const errorCode =
          result.reasonCode === "APPROVAL_INVALID"
            ? "APPROVAL_INVALID"
            : result.reasonCode === "ORIGIN_NOT_ALLOWED"
              ? "ORIGIN_NOT_ALLOWED"
              : "FORBIDDEN";

        return jsonTextResult(
          {
            code: errorCode,
            executed: false,
            status: "denied",
            url: result.url,
            origin: result.origin,
            reasonCode: result.reasonCode,
            message: result.message,
          },
          true
        );
      } catch (err) {
        if (isHansonError(err) && err.code === "APPROVAL_REQUIRED") {
          const approvalId =
            typeof err.details?.approvalId === "string" ? err.details.approvalId : null;
          notifyApprovalCreated(approvalId);
        }
        return handleToolError({
          err,
          store,
          clientId,
          profileId: args.profileId,
          action: `mcp.interact.${normalizedType}`,
          origin: null,
        });
      }
    }
  );

  // Prompt-injection-safe policy proposal tool: agents can ONLY submit a pending request;
  // allowlists and Ask->Auto upgrades still require out-of-band 1-tap human confirmation.
  server.registerTool(
    "request_policy_change",
    {
      title: "Request Policy Change",
      description:
        "Submit a pending policy change proposal for out-of-band human confirmation in HansOnHub. Never modifies allowlists or escalates permissions directly.",
      inputSchema: RequestPolicyChangeInputSchema.shape,
    },
    async (args) => {
      try {
        assertActiveClient();
        const parsed = RequestPolicyChangeInputSchema.parse(args);
        const proposal = store.createPolicyChangeRequest?.({
          clientId,
          profileId: parsed.profileId,
          origin: parsed.origin,
          actionCategory: parsed.actionCategory ?? null,
          requestedTier: parsed.requestedTier,
          reason: parsed.reason,
          ttlSeconds: parsed.ttlSeconds,
        });

        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Policy proposal store is unavailable");
        }

        store.appendAudit({
          clientId,
          profileId: proposal.profileId,
          origin: proposal.origin,
          action: "mcp.request_policy_change",
          decision: "pending_approval",
          reasonCode: "POLICY_PROPOSAL_CREATED",
        });

        return jsonTextResult({
          proposalId: proposal.id,
          status: proposal.status,
          profileId: proposal.profileId,
          origin: proposal.origin,
          actionCategory: proposal.actionCategory,
          requestedTier: proposal.requestedTier,
          expiresAt: proposal.expiresAt,
          approvalUrl: options.dashboardBaseUrl
            ? `${options.dashboardBaseUrl}/?proposal=${encodeURIComponent(proposal.id)}`
            : "https://hansonhub.dev/portal",
          message:
            "Policy change proposal created. A human operator must approve or deny it out-of-band before any permission changes.",
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: typeof args.profileId === "string" ? args.profileId : null,
          action: "mcp.request_policy_change",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  );

  return server;
}
