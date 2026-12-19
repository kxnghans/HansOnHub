import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { downloadStatus } from "../browser/download-jobs";
import { summarizeNodeHealth } from "./node-health";
import { elicitPolicyDecision } from "./policy-elicitation";
import { resolveControls } from "../contracts/controls";
import { redactSensitiveValue } from "../core/redaction";
import { listVaultAccountsAsync } from "../browser/credential-provider";
import { resolveViewportSpec } from "../browser/page-ops";
import packageJson from "../../package.json";
import {
  listProfileStagedFiles,
  MAX_STAGED_CHUNK_BYTES,
  readProfileStagedFileChunk,
} from "../browser/staging.ts";
import {
  HANSON_DEFAULT_PORT,
  HansonError,
  InteractToolInputShape,
  NavigateInputSchema,
  ReadPageInputSchema,
  RequestPolicyChangeInputSchema,
  SafeIdentifierSchema,
  ScreenshotInputSchema,
  SessionStatusInputSchema,
  SetViewportInputSchema,
  evaluatePolicyCascade,
  isHansonError,
  parseCanonicalOrigin,
  type AuditDecision,
  type ClientRecord,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type InteractAction,
  type InteractActionType,
  type RelayStatusSummary,
  type WriteApprovalRecord,
} from "../contracts/index.ts";

const DEFAULT_MAX_TEXT_CHARS = 16_384;
const DEFAULT_MAX_SNAPSHOT_CHARS = 16_384;
const MCP_SERVER_VERSION: string = packageJson.version;
const TOOL_LIST_REVISION_META_KEY = "hansonhub.dev/tool-list-revision";

export interface McpDiagnosticsContext {
  nodeId: string | null;
  startedAt: string | null;
  relayStatus: RelayStatusSummary;
  cloudSync: {
    enabled: boolean;
    running: boolean;
    nodeId: string | null;
    lastSyncedAt: string | null;
    lastError: string | null;
    syncGap: boolean;
    syncGapHint: string | null;
  } | null;
}

export interface McpToolsOptions {
  clientId: string;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  homeDir?: string;
  dashboardBaseUrl?: string;
  pairedNodeId?: string;
  viaRelay?: boolean;
  allowPolicyElicitation?: boolean;
  getDiagnosticsContext?: () => McpDiagnosticsContext;
  onApprovalCreated?: (approval: WriteApprovalRecord) => void;
  onPendingRequestCreated?: () => void;
  onCatalogChanged?: () => void;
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
    | "scroll"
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

function parseToolInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path.length ? `${firstIssue.path.join(".")}: ` : "";
    throw new HansonError(
      "VALIDATION_ERROR",
      `${field}${firstIssue?.message ?? "Invalid tool arguments"}`
    );
  }
  return parsed.data;
}

/**
 * Safely map any thrown error into a structured MCP tool error response and minimal audit entry.
 * Never leaks stack traces, tokens, cookies, raw SQLite errors, or page payloads.
 */
function handleToolError(params: {
  err: unknown;
  portalUrl?: string;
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
            portalUrl: params.portalUrl,
            approvalId:
              typeof err.details?.approvalId === "string" ? err.details.approvalId : null,
            dashboardUrl:
              typeof err.details?.dashboardUrl === "string" ? err.details.dashboardUrl : null,
          }
        : {};

    return jsonTextResult(
      {
        code: err.code,
        ...(err.code === "UNKNOWN_OUTCOME" ? {retry:false,resumeUrl:params.portalUrl} : {}),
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
  const {
    clientId,
    store,
    policy,
    browser,
    homeDir,
    dashboardBaseUrl,
    getDiagnosticsContext,
    onApprovalCreated,
    onPendingRequestCreated,
  } = options;

  const cloudEnabled = () => Boolean(options.pairedNodeId || getDiagnosticsContext?.().cloudSync?.enabled);
  // Expose only fixed status signals. Local console and network counters stay on the device.
  const diagnostics = async (profileId: string, auth?: string, blocked: readonly string[] = [], challenge = false) => {
    const profile = store.getProfile(profileId);
    const state = await browser.getProfileRuntimeStatus(profileId);
    const authPromptDetected = auth === "needs_reauth";
    const runtimeStateReason = !state.running ? "stopped" : !state.attached ? "detached" :
      challenge ? "challenge" : blocked.length ? "blocked_companion" : authPromptDetected ? "sign_in" :
      auth === "unknown" ? "unknown" : "running";
    return {
      profileKind: profile?.unmanaged ? "attached" : "managed",
      browserKind: state.runtime?.browserKind ?? profile?.browserKind ?? "unknown",
      headless: state.runtime?.headless ?? null, runtimeStateReason,
      authPromptDetected, challengeDetected:challenge, blockedCompanions: [...new Set(blocked)],
      canRequestAccess: !!blocked.length && !profile?.isProtected && !store.getPaused(),
    };
  };
  const reviewNodeId = () => cloudEnabled()
    ? options.pairedNodeId ?? getDiagnosticsContext?.().nodeId : "local-node";
  const portalUrl = (kind: "proposal" | "approval" | "site" | "takeover" | "controls" | "add-site" | "background", id?: string | null) => {
    const base = cloudEnabled() ? "https://hansonhub.dev/portal"
      : (dashboardBaseUrl ?? "http://127.0.0.1:" + HANSON_DEFAULT_PORT).replace(/\/+$/, "");
    return base + (id ? "/?focus=" + kind + ":" + encodeURIComponent(id) : "/");
  };

  const resolveProposalUrl = (kind: "policy" | "setting", proposalId: string): string => {
    if (cloudEnabled()) {
      return "https://hansonhub.dev/portal/";
    }
    if (dashboardBaseUrl) {
      const param = kind === "policy" ? "proposal" : "settingProposal";
      return `${dashboardBaseUrl}/?${param}=${encodeURIComponent(proposalId)}`;
    }
    return "https://hansonhub.dev/portal/";
  };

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
    if (store.controls?.read().controls.clients?.[clientId]?.disabled === true) {
      throw new HansonError(
        "FORBIDDEN",
        "This MCP client is disabled by the operator",
        { reasonCode: "CLIENT_DISABLED" }
      );
    }
    return client;
  };

  // Opt-out default: unprotected profiles are visible with Read on unless Strict Mode needs a site grant.
  // The legacy `all_non_protected` client scope no longer widens access, so Strict Mode always wins.
  const hasOptOutAccess = (profile: { id: string; isProtected?: boolean }): boolean => {
    const snapshot = store.controls?.read().controls;
    if (!snapshot || profile.isProtected === true) return false;
    if (store.getDefaultActionRules?.().read === "block") return false;
    const resolved = resolveControls(snapshot, { profileId: profile.id, clientId });
    return !resolved.strictMode && resolved.read;
  };

  const visiblePolicies = (profileId?: string) => {
    const controls = store.controls?.read().controls;
    return store.listPolicies({ clientId, profileId, activeOnly: true }).filter(grant =>
      grant.actionRules?.read !== "block" && (!controls || resolveControls(controls, {
        profileId: grant.profileId, origin: grant.origin, clientId,
      }).read)
    );
  };

  const assertProfileVisible = (profileId: string, requireRead = false) => {
    assertActiveClient();
    const profile = store.getProfile(profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" does not exist`);
    }

    const activePolicies = visiblePolicies(profileId);

    const hasExplicitAccess = requireRead
      ? activePolicies.some((item) => item.readAllowed)
      : activePolicies.some((item) => item.readAllowed || item.interactMode !== "deny");

    if (!hasExplicitAccess && !hasOptOutAccess(profile)) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Client has no active origin policy for this profile"
      );
    }

    return { profile, activePolicies };
  };

  const catalog = new Map<string,RegisteredTool>();
  const advanced = () => store.getClient(clientId)?.revokedAt===null && store.controls?.read().controls.advanced.includes(clientId) === true;
  const disabled = (feature:string) => new HansonError("FEATURE_DISABLED",feature+" is disabled.",
    {portalUrl:portalUrl("controls",clientId)});
  const hasFiles = () => store.listProfiles().some(p=>{
    if (!p.stagingEnabled) return false;
    try { assertProfileVisible(p.id,true); return true; } catch { return false; }
  });

  // 1. list_profiles — returns only profiles visible to this client, zero secrets/paths
  catalog.set("list_profiles", server.registerTool(
    "list_profiles",
    {
      title: "List Profiles",
      description:
        "List dedicated browser profiles visible to this MCP client with granted origins and running state.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertActiveClient();
        const policies = visiblePolicies();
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
        for (const candidate of store.listProfiles()) {
          if (hasOptOutAccess(candidate)) visibleProfileIds.add(candidate.id);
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
          const optOutActive = hasOptOutAccess(profile);
          const hasWildcardRead = optOutActive ||
            (!store.controls && !profile.isProtected && profile.browseMode === "open_browsing" &&
              store.getDefaultActionRules?.().read !== "block" && explicitOrigins.some((item) => item.readAllowed));

          // Report honest interactMode for opt-out wildcard access so agents see Write/Submit policy accurately.
          const wildcardInteractMode = (() => {
            if (!optOutActive || !store.controls) return "deny";
            const resolved = resolveControls(store.controls.read().controls, {
              profileId: profile.id,
              clientId,
            });
            if (!resolved.write) return "deny";
            return resolved.submitAndDelete ? "allow" : "approve";
          })();

          const allowedOrigins = hasWildcardRead
            ? [
                ...explicitOrigins,
                { origin: "*", readAllowed: true, interactMode: wildcardInteractMode },
              ]
            : explicitOrigins;

          profiles.push({
            profileId: profile.id,
            name: profile.name,
            ...await diagnostics(profile.id),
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
            hint: `No browser profiles or origins are granted to this client yet. Grant access in the local console (${localConsoleUrl}), run \`hansonhub allow ${clientId} <profile> <origin>\`, or manage remote grants at https://hansonhub.dev/portal/.`,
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
  ));

  // 2. session_status — checks authenticated | needs_reauth | browser_stopped | unknown
  catalog.set("session_status", server.registerTool(
    "session_status",
    {
      title: "Session Status",
      description:
        "Check a session using profileId and optional origin, with minimal node recovery status. Supply the exact origin to avoid reporting the sign-in state of an unrelated tab.",
      inputSchema: SessionStatusInputSchema.shape,
      annotations: { readOnlyHint: true },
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

        const nodeHealth = summarizeNodeHealth(getDiagnosticsContext?.(), store.listAudit(25));
        const recovery = store.recovery?.state(args.profileId);
        const unknownOutcomeAdvisory = store.recovery?.advisory?.(args.profileId) ?? null;
        const takeoverUrl = portalUrl("takeover",args.profileId);
        if (recovery?.paused) return jsonTextResult({
          runtimeStateReason: "paused", canRequestAccess:false,
          status:"waiting_for_login", takeoverUrl,
          resumeUrl:takeoverUrl, retry:false, nodeHealth,
          ...(unknownOutcomeAdvisory ? { unknownOutcomeAdvisory } : {}),
        });
        const status = await browser.sessionStatus(clientId, args.profileId, args.origin);
        const blockingTabs = await browser.listBlockingTabs?.(clientId, args.profileId).catch(() => []) ?? [];
        const auditedOrigin = status.activeOrigin ?? originHint;

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.session_status",
          origin: auditedOrigin,
          decision: "allow",
          reasonCode: status.status.toUpperCase(),
        });

        return jsonTextResult({
          ...status,
          ...await diagnostics(args.profileId,status.status),
          takeoverUrl,
          nodeHealth,
          ...(unknownOutcomeAdvisory ? { unknownOutcomeAdvisory } : {}),
          ...(blockingTabs.length > 0 ? { blockingTabs } : {}),
        });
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
  ));

  // 3. navigate — policy-enforced navigation on client's isolated tab
  catalog.set("navigate", server.registerTool(
    "navigate",
    {
      title: "Navigate",
      description:
        "Navigate using profileId and url. Check list_profiles for site access first. If blocked, pass the review link to the operator.",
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
          // Offer a review link for a missing grant only. A pause, explicit block or
          // protected profile must never be presented as a request to expand access.
          const nodeId = reviewNodeId();
          const review = decision.reasonCode === "ORIGIN_NOT_ALLOWED" && !profile.isProtected &&
            nodeId && targetOrigin?.startsWith("https://")
            ? portalUrl("add-site", JSON.stringify([nodeId, args.profileId, clientId, targetOrigin]))
            : undefined;
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Navigation target origin is not allowed by policy",
            {
              reasonCode: decision.reasonCode,
              origin: decision.origin ?? targetOrigin,
              canRequestAccess: !!review,
              ...(review ? {
                portalUrl: review, retry: false,
                hint: "Ask the operator to review this site in Policies. Retry only after list_profiles confirms read access.",
              } : {}),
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

        return jsonTextResult({...result,...await diagnostics(args.profileId,result.authStatus),takeoverUrl:portalUrl("takeover",args.profileId)});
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
  ));

  // 4. read_page — bounded text + accessibility snapshot on approved page
  catalog.set("read_page", server.registerTool(
    "read_page",
    {
      title: "Read Page",
      description:
        "Read the current approved tab using profileId. Auth cues are advisory; confirm the task is blocked before starting recovery. Optional includeSnapshot, maxTextChars and popupIndex limit the result or select a popup.",
      inputSchema: ReadPageInputSchema.shape,
      annotations: { readOnlyHint: true },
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
          // Policy permission and the result of reading the page are distinct.
          reasonCode: result.classification && result.classification !== "ready"
            ? "PAGE_" + result.classification.toUpperCase() : "OK",
        });

        return jsonTextResult({
          ...result,
          ...await diagnostics(args.profileId,result.authStatus,result.blockedResourceTypes,result.challengeDetected),
          takeoverUrl: portalUrl("takeover",args.profileId),
          ...(result.classification === "blocked_companion" ? {
            retry: false,
            hint: "Page content did not load. Ask the operator to review blocked background resources in Policies before signing in or retrying.",
            portalUrl: portalUrl("background", [reviewNodeId(), args.profileId, clientId].join("::")),
          } : {}),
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
  ));

  // 5. screenshot — bounded base64 image + metadata of approved page
  catalog.set("screenshot", server.registerTool(
    "screenshot",
    {
      title: "Screenshot",
      description:
        "Capture a bounded screenshot of this client's current approved browser tab.",
      inputSchema: ScreenshotInputSchema.shape,
      annotations: { readOnlyHint: true },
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
  ));

  // 6. interact — policy-gated interaction with single-use operator approval workflow
  catalog.set("interact", server.registerTool(
    "interact",
    {
      title: "Interact",
      description:
        "Interact using profileId, type and a ref from read_page or a selector. Use async=true for capture_download to get a downloadId. Returns APPROVAL_REQUIRED with an approvalId when operator approval is needed.",
      inputSchema: InteractToolInputShape,
    },
    async (args) => {
      const normalizedType = normalizeInteractType(args.type);
      try {
        assertProfileVisible(args.profileId, false);

        if (normalizedType === "upload_file" || normalizedType === "capture_download") {
          const {profile}=assertProfileVisible(args.profileId,true);
          if (!profile.stagingEnabled) throw disabled("File staging");
        }
        if (args.ref && (args.selector || ["wait","scroll","dialog"].includes(normalizedType))) {
          throw new HansonError("VALIDATION_ERROR","Use a ref instead of a selector for a targeted action.");
        }
        const selector = args.ref ?? args.selector?.trim() ?? "";
        if (
          normalizedType !== "wait" &&
          normalizedType !== "scroll" &&
          normalizedType !== "dialog" &&
          selector.length === 0
        ) {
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
          stagingPaths: args.stagingPaths,
          maxBytes: args.maxBytes,
          destination:args.destination,
          async: args.async,
          popupIndex: args.popupIndex,
          direction: args.direction,
          deltaY: args.deltaY,
          deltaX: args.deltaX,
          redact: args.redact,
        };

        // Operator takeover pause blocks writes; interrupted-write UNKNOWN_OUTCOME is advisory only
        // so agents can inspect live page state and proceed under normal Submit & delete governance.
        if (store.recovery?.state(args.profileId).paused) {
          throw new HansonError("PROFILE_PAUSED", "Profile is paused for operator takeover.", {
            resumeUrl: portalUrl("takeover", args.profileId),
          });
        }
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
          onPendingRequestCreated?.();

          return jsonTextResult(
            {
              code: "APPROVAL_REQUIRED",
              executed: false,
              status: "approval_required",
              approvalId: result.approvalId ?? null,
              portalUrl: portalUrl("approval", result.approvalId),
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
        let approvalLink: string | undefined;
        if (isHansonError(err) && err.code === "APPROVAL_REQUIRED") {
          const approvalId =
            typeof err.details?.approvalId === "string" ? err.details.approvalId : null;
          approvalLink = portalUrl("approval", approvalId);
          notifyApprovalCreated(approvalId);
          onPendingRequestCreated?.();
        }
        return handleToolError({
          err,
          portalUrl: approvalLink ?? portalUrl("takeover",args.profileId),
          store,
          clientId,
          profileId: args.profileId,
          action: `mcp.interact.${normalizedType}`,
          origin: null,
        });
      }
    }
  ));

  // Automatic grants and inline operator decisions have separate authorization paths.
  catalog.set("request_policy_change", server.registerTool(
    "request_policy_change",
    {
      title: "Request Policy Change",
      description:
        "Request a site policy change. Operators may opt into temporary Ask grants for new HTTPS sites. Other changes require human review.",
      inputSchema: RequestPolicyChangeInputSchema.shape,
    },
    async (args, extra) => {
      try {
        if (!advanced()) throw disabled("Advanced tools");
        const parsed = parseToolInput(RequestPolicyChangeInputSchema, args);
        const { profile } = assertProfileVisible(parsed.profileId);
        if (profile.isProtected) throw new HansonError("FORBIDDEN", "Protected profile");
        if (!parsed.actionCategory && parsed.requestedTier !== "block") {
          const grant = store.tryGrantAgentSite?.(clientId, profile.id, parsed.origin);
          if (grant) {
            onPendingRequestCreated?.();
            return jsonTextResult({
              status: "approved", grantedBy: "agent", grantedTier: "ask", profileId: profile.id,
              origin: grant.origin, expiresAt: grant.expiresAt, policyId: grant.id,
              portalUrl: portalUrl("site", grant.id),
            });
          }
        }
        // Ask before publishing. Pre-check pause/guardrails so we never prompt when inline approval is blocked.
        const elicitationTargetAction = parsed.actionCategory ?? "read";
        const elicitationDefaults = store.getDefaultActionRules?.();
        const elicitationRules = store.listPolicyCascadeRules?.({ activeOnly: true }) ?? [];
        const elicitationPreBlocked = store.getPaused?.() === true ||
          elicitationDefaults?.[elicitationTargetAction] === "block" ||
          evaluatePolicyCascade(elicitationRules, {
            profileId: parsed.profileId,
            origin: parsed.origin,
            actionCategory: elicitationTargetAction,
          }).tier === "block";
        const choice = options.allowPolicyElicitation && store.decidePolicyChangeRequest && !elicitationPreBlocked
          ? await elicitPolicyDecision(server.server, parsed, clientId, extra.signal)
          : null;
        const diag = getDiagnosticsContext?.();
        const proposal = store.createPolicyChangeRequest?.({
          clientId,
          profileId: parsed.profileId,
          origin: parsed.origin,
          actionCategory: parsed.actionCategory ?? null,
          requestedTier: parsed.requestedTier,
          reason: parsed.reason,
          ttlSeconds: parsed.ttlSeconds,
          nodeId: diag?.nodeId ?? options.pairedNodeId ?? null,
        });

        if (!proposal) {
          throw new HansonError("INTERNAL_ERROR", "Policy proposal store is unavailable");
        }

        let status = proposal.status;
        if (choice && !extra.signal.aborted && store.decidePolicyChangeRequest) {
          try {
            const decision = choice === "deny" ? "denied" : "approved";
            status = store.decidePolicyChangeRequest(
              proposal.id, decision, choice === "deny" ? undefined : choice, "elicitation"
            ).status;
          } catch {
            // Scope, protection or guardrails may have changed while the form was open.
            // A failed transaction leaves the proposal for portal review.
          }
        }
        store.appendAudit({
          clientId,
          profileId: proposal.profileId,
          origin: proposal.origin,
          action: "mcp.request_policy_change",
          decision: status === "pending" ? "pending_approval" : status === "approved" ? "allow" : "deny",
          reasonCode: status === "pending" ? "POLICY_PROPOSAL_CREATED" : "POLICY_ELICITATION_DECIDED",
        });
        onPendingRequestCreated?.();

        return jsonTextResult({
          proposalId: proposal.id,
          status,
          ...(status === "approved" ? { grantedTier: choice, grantedBy: "operator" } : {}),
          portalUrl: status === "approved"
            ? portalUrl("site", [proposal.nodeId ?? "local-node", proposal.profileId, proposal.origin].join("::"))
            : portalUrl("proposal", proposal.id),
          profileId: proposal.profileId,
          origin: proposal.origin,
          actionCategory: proposal.actionCategory,
          requestedTier: proposal.requestedTier,
          expiresAt: proposal.expiresAt,
          approvalUrl: resolveProposalUrl("policy", proposal.id),
          message: status === "pending" ? "Review this policy request in the portal."
            : status === "approved" ? "Policy approved in chat." : "Policy request denied in chat.",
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
  ));

  // Read-only Control Portal diagnostics advisor: sanitized runtime, profile, cascade, blocked-origin,
  // and pending proposal view scoped strictly to this client with zero tokens, cookies, or local paths.
  catalog.set("node_diagnostics", server.registerTool(
    "node_diagnostics",
    {
      title: "Node Diagnostics",
      description:
        "Inspect sanitized node health, relay/cloud sync status, client-visible profiles, blocked companion origins, active policy cascade rules, pending proposals, and recent client-scoped audit entries.",
      inputSchema: {
        auditLimit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const client = assertActiveClient();
        if (!advanced()) throw disabled("Advanced tools");
        const auditLimit =
          typeof args.auditLimit === "number" && Number.isFinite(args.auditLimit)
            ? Math.max(1, Math.min(50, Math.floor(args.auditLimit)))
            : 20;

        const diag = getDiagnosticsContext?.() ?? null;
        const settings = store.getSettings();
        const policies = visiblePolicies();
        const activeIds = new Set(await browser.listActiveProfileIds());

        const policyOriginsByProfile = new Map<string, string[]>();
        for (const grant of policies) {
          if (!grant.readAllowed && grant.interactMode === "deny") {
            continue;
          }
          const list = policyOriginsByProfile.get(grant.profileId) ?? [];
          list.push(grant.origin);
          policyOriginsByProfile.set(grant.profileId, list);
        }

        const visibleProfileIds = new Set<string>(policyOriginsByProfile.keys());
        for (const candidate of store.listProfiles()) {
          if (hasOptOutAccess(candidate)) visibleProfileIds.add(candidate.id);
        }

        const profiles = [...visibleProfileIds]
          .map((profileId) => store.getProfile(profileId))
          .filter((profile): profile is NonNullable<typeof profile> => profile !== null)
          .map((profile) => ({
            profileId: profile.id,
            name: profile.name,
            browserRunning: activeIds.has(profile.id),
            autoLaunch: profile.autoLaunch === true,
            isProtected: profile.isProtected === true,
            browseMode: profile.browseMode ?? "locked",
            stagingEnabled: profile.stagingEnabled === true,
            grantedOriginsCount: policyOriginsByProfile.get(profile.id)?.length ?? 0,
          }));

        const cascadeRules = (store.listPolicyCascadeRules?.({ activeOnly: true }) ?? [])
          .filter(
            (rule) =>
              (rule.nodeId === null || rule.nodeId === (diag?.nodeId ?? null)) &&
              (rule.profileId === null || visibleProfileIds.has(rule.profileId))
          )
          .map((rule) => ({
            id: rule.id,
            scopeLevel: rule.scopeLevel,
            nodeId: rule.nodeId,
            profileId: rule.profileId,
            origin: rule.origin,
            actionCategory: rule.actionCategory,
            tier: rule.tier,
            locked: rule.locked,
            note: rule.note,
          }));

        // The operator can review canonical hosts locally. Send only resource categories to clients.
        const blocked = browser.listBlockedOrigins?.({clientId}) ?? [];
        const summaries = await Promise.all(profiles.map(async profile => {
          const types = blocked.filter(entry => entry.profileId === profile.profileId).flatMap(entry => entry.resourceTypes);
          return {...profile, ...await diagnostics(profile.profileId, undefined, types)};
        }));

        const pendingPolicyProposals = (
          store.listPolicyChangeRequests?.({ status: "pending" }) ?? []
        ).filter((item) => item.clientId === clientId);
        const pendingSettingProposals = (
          store.listSettingChangeRequests?.({ status: "pending" }) ?? []
        ).filter((item) => item.clientId === clientId);

        // Expose strictly this client's audit events plus unscoped system/daemon state transitions
        // (never admin profile/origin/cascade entries for hidden or protected profiles).
        const recentAudit = store
          .listAudit(50)
          .filter(
            (entry) =>
              entry.clientId === clientId ||
              (entry.clientId === null && entry.profileId === null && entry.origin === null)
          )
          .slice(0, auditLimit)
          .map((entry) => ({
            id: entry.id,
            ts: entry.ts,
            profileId: entry.profileId,
            action: entry.action,
            origin: entry.origin,
            decision: entry.decision,
            reasonCode: entry.reasonCode,
          }));

        store.appendAudit({
          clientId,
          profileId: null,
          action: "mcp.node_diagnostics",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult({
          client: {
            id: client.id,
            name: client.name,
            scopeMode: client.scopeMode ?? "none",
          },
          node: {
            nodeId: diag?.nodeId ?? null,
            version: MCP_SERVER_VERSION,
            startedAt: diag?.startedAt ?? null,
            telemetryEnabled: settings.telemetryEnabled,
            keepAwake: store.getKeepAwake?.() ?? settings.keepAwake ?? false,
            paused: settings.paused,
            defaultActionRules: settings.defaultActionRules,
          },
          relay:diag ? {enabled:diag.relayStatus.enabled,state:diag.relayStatus.state,
            reasonCode:diag.relayStatus.lastError?"RELAY_UNAVAILABLE":null} : null,
          cloudSync:diag?.cloudSync ? {enabled:diag.cloudSync.enabled,running:diag.cloudSync.running,
            reasonCode:diag.cloudSync.lastError?"SYNC_FAILED":diag.cloudSync.syncGap?"PENDING_SYNC":null} : {enabled:false},
          profiles: summaries,
          cascadeRules,
          blockedCompanions: [...new Set(summaries.flatMap(summary => summary.blockedCompanions))],
          pendingProposals: {
            policyChanges: pendingPolicyProposals,
            settingChanges: pendingSettingProposals,
          },
          recentAudit,
          portalUrl: cloudEnabled()
            ? "https://hansonhub.dev/portal/"
            : (dashboardBaseUrl ?? "http://127.0.0.1:4321"),
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: null,
          action: "mcp.node_diagnostics",
          origin: null,
        });
      }
    }
  ));

  // Bounded read-only staged-file bridge: lets authorized clients list or chunk-read files inside
  // `HANSONHUB_HOME/staging/<profileId>/` when `stagingEnabled` is active (zero arbitrary filesystem access).
  catalog.set("read_staged_file", server.registerTool(
    "read_staged_file",
    {
      title: "Read Staged File",
      description:
        "Poll downloadId, list files in a profile's sandboxed staging directory or read a bounded base64 byte chunk (up to 160 KiB raw per call, relay-safe) when stagingEnabled is true.",
      inputSchema: {
        profileId: SafeIdentifierSchema,
        downloadId: z.uuid().optional(),
        stagingPath: z.string().trim().min(1).max(512).optional(),
        offsetBytes: z.number().int().min(0).optional(),
        maxBytes: z.number().int().min(1).max(MAX_STAGED_CHUNK_BYTES).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const { profile } = assertProfileVisible(args.profileId, true);
        if (store.recovery?.state(profile.id).paused) throw new HansonError("PROFILE_PAUSED","Waiting for login.");
        if (!profile.stagingEnabled) throw disabled("File staging");
        if (!homeDir) {
          throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
        }

        const canReadOrigin = (origin: string): boolean =>
          policy.evaluateNavigation(clientId, profile.id, origin).allowed;

        if (args.downloadId) {
          return jsonTextResult({
            downloadId: args.downloadId,
            ...downloadStatus(args.downloadId, { homeDir, profileId: profile.id, clientId }, canReadOrigin),
          });
        }
        if (!args.stagingPath) {
          const files = listProfileStagedFiles(homeDir, profile.id, clientId, canReadOrigin);
          store.appendAudit({
            clientId,
            profileId: profile.id,
            action: "mcp.read_staged_file.list",
            origin: null,
            decision: "allow",
            reasonCode: "OK",
          });
          return jsonTextResult({ profileId: profile.id, files });
        }

        const chunk = readProfileStagedFileChunk({
          homeDir,
          profileId: profile.id,
          stagingPath: args.stagingPath,
          clientId,
          canReadOrigin,
          offsetBytes: args.offsetBytes,
          maxBytes: args.maxBytes,
        });

        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.read_staged_file",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult({ profileId: profile.id, ...chunk });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: typeof args.profileId === "string" ? args.profileId : null,
          action: "mcp.read_staged_file",
          origin: null,
        });
      }
    }
  ));

  // Built-in set_viewport — always allowed, no permission toggle
  catalog.set("set_viewport", server.registerTool(
    "set_viewport",
    {
      title: "Set Viewport",
      description:
        "Resize this client's active browser tab viewport using a preset (mobile, tablet, desktop, reset) or custom width (240..3840) and height (240..2160). Always allowed.",
      inputSchema: SetViewportInputSchema.shape,
    },
    async (args) => {
      const targetProfile = (args.profile ?? args.profileId ?? "").trim();
      try {
        const parsed = parseToolInput(SetViewportInputSchema, args);
        const profileId = (parsed.profile ?? parsed.profileId ?? "").trim();
        if (!profileId) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        assertProfileVisible(profileId, true);
        const spec = resolveViewportSpec({
          width: parsed.width,
          height: parsed.height,
          preset: parsed.preset,
          is_mobile: parsed.is_mobile,
          device_scale_factor: parsed.device_scale_factor,
        });
        if (!browser.setViewport) {
          throw new HansonError("INTERNAL_ERROR", "Viewport resize is unavailable on this runtime");
        }
        const result = await browser.setViewport(clientId, profileId, {
          width: spec.reset ? undefined : spec.width,
          height: spec.reset ? undefined : spec.height,
          preset: spec.preset ?? undefined,
          is_mobile: spec.is_mobile,
          device_scale_factor: spec.device_scale_factor,
        });

        store.appendAudit({
          clientId,
          profileId,
          action: "mcp.set_viewport",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: targetProfile || null,
          action: "mcp.set_viewport",
          origin: null,
        });
      }
    }
  ));

  // Policy-guarded profile browser restart/visibility switch (sole-holder only)
  catalog.set("restart_profile", server.registerTool(
    "restart_profile",
    {
      title: "Restart Profile Browser",
      description:
        "Restart, stop, or switch a managed profile browser between headed (visible) and headless (background) mode when this client is the sole active holder (no other clients, queued ops, or operator tabs) and Hub Controls permit it.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        mode: z.enum(["headed", "headless", "restart", "stop"]).optional(),
      },
    },
    async (args) => {
      const targetProfile = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!targetProfile) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(targetProfile, false);
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId }) : null;
        if (effControls?.systemManagement === "block") {
          throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
        }
        if (!browser.restartProfileForClient) {
          throw new HansonError("INTERNAL_ERROR", "Profile restart is unavailable on this runtime");
        }
        const mode = args.mode ?? "restart";
        const result = await browser.restartProfileForClient(clientId, profile.id, { mode });
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.restart_profile",
          origin: null,
          decision: "allow",
          reasonCode: result.mode.toUpperCase(),
        });
        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: targetProfile || null,
          action: "mcp.restart_profile",
          origin: null,
        });
      }
    }
  ));

  // Origin-bound Agent Secrets & Sign-in tools (beta.13/beta.14)
  catalog.set("list_vault_accounts", server.registerTool(
    "list_vault_accounts",
    {
      title: "List Vault Accounts",
      description:
        "List non-secret vault account and scoped secret descriptors for a profile and origin (including first-party IdP mappings and configured HansOnHub vault folder key names). Never returns passwords, TOTP seeds, or secret values. Pick directly when one descriptor clearly matches the user's request; if multiple or ambiguous descriptors appear, clarify with the user or call sign_in without account_handle to open HansOnHub's native picker.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const profileId = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!profileId) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(profileId, true);
        const origin = parseCanonicalOrigin(args.origin);
        const navDecision = policy.evaluateNavigation(clientId, profile.id, origin);
        if (!navDecision.allowed) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Origin is not authorized for vault account lookup", {
            origin,
            reasonCode: navDecision.reasonCode,
          });
        }
        const secretDecision = policy.evaluateAgentSecretsSignIn?.(clientId, profile.id, origin);
        if (secretDecision?.mode === "block") {
          store.appendAudit({
            clientId,
            profileId: profile.id,
            action: "mcp.list_vault_accounts",
            origin,
            decision: "deny",
            reasonCode: secretDecision.reasonCode,
          });
          return jsonTextResult({ profile: profile.id, origin, accounts: [], blocked: true });
        }
        const vaultControls = store.controls?.read().controls.vaults;
        const accounts = homeDir
          ? await listVaultAccountsAsync(homeDir, profile.id, origin, vaultControls)
          : [];

        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.list_vault_accounts",
          origin,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult({
          profile: profile.id,
          origin,
          accounts,
          guidance:
            accounts.length > 1
              ? "Multiple non-secret vault descriptors match. Clarify with the user which account/key to use, or call sign_in without account_handle to open HansOnHub's native picker."
              : "Non-secret descriptors only (zero access to values). Confirm with the user before using any vault_folder key.",
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: profileId || null,
          action: "mcp.list_vault_accounts",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  ));

  catalog.set("sign_in", server.registerTool(
    "sign_in",
    {
      title: "Sign In",
      description:
        "Origin-bound sign-in using a local vault account handle. Enforces agentSecretsSignIn policy (block/ask/allow), smart form detection, 1-try circuit breaker, and structured blocker payloads.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        account_handle: z.string().trim().min(1).max(128).optional(),
        challenge_id: z.string().trim().min(1).max(128).optional(),
      },
    },
    async (args) => {
      const profileId = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!profileId) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(profileId, false);
        const origin = parseCanonicalOrigin(args.origin);
        if (!browser.signInWithVault) {
          throw new HansonError("INTERNAL_ERROR", "Origin-bound sign-in is unavailable on this runtime");
        }
        const effectivePortalBase = cloudEnabled() ? "https://hansonhub.dev/portal" : dashboardBaseUrl;
        const result = await browser.signInWithVault(clientId, profile.id, origin, {
          accountHandle: args.account_handle,
          challengeId: args.challenge_id,
          dashboardBaseUrl: effectivePortalBase,
        });

        const decision: AuditDecision =
          result.status === "signed_in"
            ? "allow"
            : result.status === "blocked"
              ? "deny"
              : "pending_approval";
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.sign_in",
          origin,
          decision,
          reasonCode: result.status.toUpperCase(),
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          portalUrl: portalUrl("takeover", profileId || undefined),
          store,
          clientId,
          profileId: profileId || null,
          action: "mcp.sign_in",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  ));

  catalog.set("insert_secret", server.registerTool(
    "insert_secret",
    {
      title: "Insert Secret",
      description:
        "Origin-bound secret insertion using a local vault secret_handle. Enforces agentSecretsSignIn policy and never returns raw secret values.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        secret_handle: z.string().trim().min(1).max(128),
        challenge_id: z.string().trim().min(1).max(128).optional(),
      },
    },
    async (args) => {
      const profileId = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!profileId) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(profileId, false);
        const origin = parseCanonicalOrigin(args.origin);
        if (!browser.insertVaultSecret) {
          throw new HansonError("INTERNAL_ERROR", "Origin-bound secret insertion is unavailable on this runtime");
        }
        const effectivePortalBase = cloudEnabled() ? "https://hansonhub.dev/portal" : dashboardBaseUrl;
        const result = await browser.insertVaultSecret(clientId, profile.id, origin, args.secret_handle, {
          challengeId: args.challenge_id,
          dashboardBaseUrl: effectivePortalBase,
        });

        const decision: AuditDecision =
          result.status === "secret_inserted"
            ? "allow"
            : result.status === "blocked"
              ? "deny"
              : "pending_approval";
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.insert_secret",
          origin,
          decision,
          reasonCode: result.status.toUpperCase(),
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          portalUrl: portalUrl("takeover", profileId || undefined),
          store,
          clientId,
          profileId: profileId || null,
          action: "mcp.insert_secret",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  ));

  catalog.set("submit_otp", server.registerTool(
    "submit_otp",
    {
      title: "Submit OTP",
      description:
        "Submit a one-time verification code for an active, origin-bound sign-in challenge_id. Over hosted Relay, plaintext codes are rejected—use encrypted_code or submit via the end-to-end encrypted Control Portal banner.",
      inputSchema: {
        challenge_id: z.string().trim().min(1).max(128),
        code: z.string().trim().min(4).max(12).optional(),
        encrypted_code: z.string().trim().min(16).max(1024).optional(),
      },
    },
    async (args) => {
      try {
        assertActiveClient();
        if (!browser.submitAuthOtp) {
          throw new HansonError("INTERNAL_ERROR", "OTP submission is unavailable on this runtime");
        }
        const rawCode = args.code?.trim() ?? "";
        const rawEncrypted = args.encrypted_code?.trim() ?? "";
        if (!rawCode && !rawEncrypted) {
          throw new HansonError("VALIDATION_ERROR", "code or encrypted_code is required");
        }
        if (rawCode && rawEncrypted) {
          throw new HansonError("VALIDATION_ERROR", "Provide either code or encrypted_code, not both");
        }
        const effectivePortalBase = cloudEnabled() ? "https://hansonhub.dev/portal" : dashboardBaseUrl;
        if (options.viaRelay && !rawEncrypted) {
          store.appendAudit({
            clientId,
            profileId: null,
            action: "mcp.submit_otp",
            origin: null,
            decision: "deny",
            reasonCode: "E2EE_REQUIRED",
          });
          return jsonTextResult({
            status: "blocked",
            challenge_id: args.challenge_id,
            origin: null,
            summary:
              "Plaintext OTP submission is disabled over hosted Relay. Submit the code via the end-to-end encrypted Control Portal challenge banner or provide encrypted_code.",
            next_action: "Ask the operator to enter the code in the Control Portal banner or complete sign-in via Take Over.",
            takeover_url: portalUrl("takeover"),
          });
        }
        if (rawEncrypted) {
          if (!browser.respondAuthChallenge) {
            throw new HansonError("INTERNAL_ERROR", "Encrypted OTP submission is unavailable on this runtime");
          }
          const responded = await browser.respondAuthChallenge(args.challenge_id, {
            action: "submit",
            encryptedCode: rawEncrypted,
            viaRelay: options.viaRelay === true,
            expectedClientId: clientId,
          });
          store.appendAudit({
            clientId,
            profileId: null,
            action: "mcp.submit_otp",
            origin: null,
            decision: responded.ok ? "allow" : "deny",
            reasonCode: responded.status.toUpperCase(),
          });
          return jsonTextResult({
            status: responded.ok ? "signed_in" : "blocked",
            challenge_id: args.challenge_id,
            summary: responded.ok
              ? "Submitted encrypted one-time verification code."
              : `Encrypted OTP submission rejected (${responded.status}).`,
            next_action: responded.ok
              ? "Continue browsing on this profile."
              : "Retry via the Control Portal banner or Take Over.",
            takeover_url: portalUrl("takeover"),
          });
        }
        const result = await browser.submitAuthOtp(clientId, args.challenge_id, rawCode, {
          dashboardBaseUrl: effectivePortalBase,
        });

        store.appendAudit({
          clientId,
          profileId: null,
          action: "mcp.submit_otp",
          origin: safeOriginFromUrl(result.origin),
          decision: result.status === "signed_in" ? "allow" : "deny",
          reasonCode: result.status.toUpperCase(),
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: null,
          action: "mcp.submit_otp",
          origin: null,
        });
      }
    }
  ));

  // Always-on read-only daemon logs & node health diagnostics (strictly HansOnHub internals:
  // zero page DOM, zero cookies, zero secrets; redacted before leaving the local daemon).
  catalog.set("read_daemon_logs", server.registerTool(
    "read_daemon_logs",
    {
      title: "Read Daemon Logs",
      description:
        "Read sanitized HansOnHub daemon/service log lines and node health diagnostics (always on, read-only; never includes page DOM, cookies, or secrets).",
      inputSchema: {
        lines: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        assertActiveClient();
        const maxLines =
          typeof args.lines === "number" && Number.isFinite(args.lines)
            ? Math.max(1, Math.min(200, Math.floor(args.lines)))
            : 50;
        const diag = getDiagnosticsContext?.() ?? null;
        const nodeHealth = summarizeNodeHealth(diag ?? undefined, store.listAudit(25));
        let logLines: string[] = [];
        if (options.homeDir) {
          const logPath = path.join(options.homeDir, "logs", "daemon.log");
          try {
            if (fs.existsSync(logPath)) {
              const stat = fs.statSync(logPath);
              const readBytes = Math.min(stat.size, 65_536);
              const fd = fs.openSync(logPath, "r");
              try {
                const buf = Buffer.alloc(readBytes);
                fs.readSync(fd, buf, 0, readBytes, Math.max(0, stat.size - readBytes));
                const rawLines = buf.toString("utf8").split(/\r?\n/).filter((line) => line.trim().length > 0);
                const userHome = os.homedir();
                logLines = rawLines.slice(-maxLines).map((line) => {
                  const redacted = redactSensitiveValue(line);
                  let text = typeof redacted === "string" ? redacted : String(redacted);
                  if (options.homeDir) text = text.replaceAll(options.homeDir, "<HANSONHUB_HOME>");
                  if (userHome) text = text.replaceAll(userHome, "<USER_HOME>");
                  return text.slice(0, 400);
                });
              } finally {
                fs.closeSync(fd);
              }
            }
          } catch {
            // Unavailable log file still returns structured node health.
          }
        }
        const mem = process.memoryUsage();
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
          startedAt: diag?.startedAt ?? null,
          nodeHealth,
          memoryMb: {
            rss: Math.round((mem.rss / 1_048_576) * 10) / 10,
            heapUsed: Math.round((mem.heapUsed / 1_048_576) * 10) / 10,
            heapTotal: Math.round((mem.heapTotal / 1_048_576) * 10) / 10,
          },
          lineCount: logLines.length,
          lines: logLines,
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: null,
          action: "mcp.read_daemon_logs",
          origin: null,
        });
      }
    }
  ));

  // Discovery is recomputed for long-lived clients. Keep handlers registered for structured cached-call denials.
  const currentCatalog = () => {
    // HTTP verifies this before dispatch. Also deny discovery for a revoked
    // client on an already-established stdio transport.
    if (store.getClient(clientId)?.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", "MCP client has been revoked or removed");
    }
    const files = hasFiles();
    const extra = advanced();
    const tools = [...catalog].flatMap(([name, tool]) => {
      if ((!extra && ["node_diagnostics","request_policy_change"].includes(name)) ||
          (!files && name==="read_staged_file")) return [];
      const schema = tool.inputSchema;
      const inputSchema: z.core.JSONSchema.JSONSchema = schema instanceof z.ZodType ? z.toJSONSchema(schema,{io:"input",unrepresentable:"any"}) : {};
      if (!files && name==="interact" && inputSchema.properties) {
        inputSchema.properties.type={type:"string",enum:InteractToolInputShape.type.options.filter(t=>t!=="upload_file" && t!=="capture_download")};
        for (const key of ["async","destination","stagingPath","stagingPaths","maxBytes"]) delete inputSchema.properties[key];
      }
      return [{name,title:tool.title,description:!files && name==="interact" ? "Interact using profileId, type and a ref from read_page or a selector within policy." : tool.description,
        annotations:tool.annotations,inputSchema:{...inputSchema,type:"object" as const}}];
    });
    // Only the public descriptors visible to this caller and the daemon's
    // release version participate. No owner/client identifier or private
    // policy digest is exposed. A revision is a hint, never a grant or token.
    const revision = createHash("sha256")
      .update(JSON.stringify([MCP_SERVER_VERSION, tools]))
      .digest("hex");
    return { tools, _meta: { [TOOL_LIST_REVISION_META_KEY]: revision } };
  };
  server.server.setRequestHandler(ListToolsRequestSchema, currentCatalog);
  let previousRevision = currentCatalog()._meta[TOOL_LIST_REVISION_META_KEY];
  const unsubscribe = store.controls?.subscribe(() => {
    if (store.getClient(clientId)?.revokedAt !== null) return;
    const nextRevision = currentCatalog()._meta[TOOL_LIST_REVISION_META_KEY];
    if (nextRevision === previousRevision) return;
    previousRevision = nextRevision;
    options.onCatalogChanged?.();
    server.sendToolListChanged();
  });
  const close=server.server.onclose;
  server.server.onclose=()=>{unsubscribe?.();close?.();};
  return server;
}
