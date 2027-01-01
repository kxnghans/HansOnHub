import { relayDiagnostics } from "../contracts/relay";
import { providerIssues } from "@hansonhub/contracts/provider-issues";
import { createHash } from "node:crypto";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { hasConfiguredDestination } from "../browser/delivery";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../browser/file-policy";
import { resolveControls } from "../contracts/controls";
import { listVaultAccounts } from "../browser/credential-provider";
import { MCP_RECOVERY_INSTRUCTIONS } from "../contracts/mcp-guidance";
import {
  activeChallengeSteps,
  verificationFollowUp,
  authReadSteps,
  verifiedVaultProviders,
} from "./mcp-recovery-guidance";
import { isTrustedAuthFrameOrigin } from "../browser/local-login";
import { MAX_STAGED_CHUNK_BYTES } from "../browser/staging.ts";
import {
  HANSON_DEFAULT_PORT,
  HansonError,
  InteractToolInputShape,
  isHansonError,
  type ClientRecord,
  type DetectedVaultSummary,
  type ReadPageResult,
} from "../contracts/index.ts";
import {
  INTERACT_GUIDANCE,
  MCP_SERVER_VERSION,
  TOOL_LIST_REVISION_META_KEY,
  handleToolErrorImpl,
  safeOriginFromUrl,
  scopedRuntimeState,
  sharedVaultLookupCache,
  type AuthReadGuidanceResult,
  type McpDiagnosticsContext,
  type McpToolRegistrationContext,
  type McpToolsOptions,
  type PortalUrlKind,
} from "./mcp-tools/shared";
import { registerNavigationTools } from "./mcp-tools/navigation-tools";
import { registerInteractTool } from "./mcp-tools/interact-tool";
import { registerPolicyAdminTools, registerReadDaemonLogsTool } from "./mcp-tools/policy-admin-tools";
import { registerVaultPaymentTools } from "./mcp-tools/vault-payment-tools";
import { registerSkillsTool } from "./mcp-tools/skills-tool";

export type { McpDiagnosticsContext, McpToolsOptions };

const GENERIC_CLIENT_NAMES = new Set([
  "local-guest-client",
  "local-client",
  "mcp-client",
  "mcp-remote",
  "mcp",
  "default",
  "guest",
  "client",
  "unknown",
  "node",
  "nodejs",
  "bun",
  "deno",
  "python",
]);

/**
 * Build a client-scoped MCP server exposing the 21 policy-enforced browser tools
 * (17 core incl. inspect_page + 1 Files + 3 Advanced, filtered live by Hub Controls).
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

  const connection = () => {
    const diag = getDiagnosticsContext?.();
    return relayDiagnostics(diag?.relayStatus, diag?.daemonVersion ?? MCP_SERVER_VERSION);
  };
  const handleToolError = (
    params: Omit<Parameters<typeof handleToolErrorImpl>[0], "homeDir">,
  ): CallToolResult => {
    const { err, profileId } = params;
    if (profileId && isHansonError(err) && err.code === "PROFILE_PAUSED" && err.details?.reasonCode !== "NODES_PAUSED") {
      const recovery = store.recovery?.state(profileId);
      const handoff = recovery?.pending ? undefined : activeTakeoverHandoffId(profileId, recovery?.origin ?? params.origin);
      const url = handoff ? observedTakeoverUrl(profileId, handoff) : portalUrl("takeover", profileId);
      // Only session_status can expose the caller’s own interrupted operation ID.
      const pause = recovery?.paused && recovery.pending
        ? new HansonError("PROFILE_PAUSED", "An interrupted write needs review. Check session_status before continuing.", {
            reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM",
          })
        : err;
      return handleToolErrorImpl({ ...params, err: pause, homeDir, connection: connection(), portalUrl: url });
    }
    return handleToolErrorImpl({ ...params, homeDir, connection: connection() });
  };

  const cloudEnabled = () => Boolean(options.pairedNodeId || getDiagnosticsContext?.().cloudSync?.enabled ||
    (options.viaRelay && connection().portalOrigin));
  // Expose only fixed status signals. Local console and network counters stay on the device.
  const diagnostics = async (profileId: string, auth?: string, blocked: readonly string[] = [], challenge = false) => {
    const profile = store.getProfile(profileId);
    const state = await browser.getProfileRuntimeStatus(profileId);
    const authPromptDetected = auth === "needs_reauth";
    const streamMode = browser.getTakeoverStreamMode?.(profileId);
    const globalPaused = store.getPaused() === true;
    const recovery = store.recovery?.state(profileId);
    const profilePaused = !!recovery?.paused || streamMode === "control";
    const paused = globalPaused || profilePaused;
    const runtimeStateReason = paused ? "paused" : !state.running ? "stopped" : !state.attached ? "detached" :
      challenge ? "challenge" : blocked.length ? "blocked_companion" : authPromptDetected ? "sign_in" :
      auth === "unknown" ? "unknown" : "running";
    const pausedHandoffId = profilePaused && !globalPaused && !recovery?.pending
      ? activeTakeoverHandoffId(profileId, recovery?.origin)
      : undefined;
    const pauseUrl = globalPaused
      ? portalUrl("controls", clientId)
      : profilePaused
        ? (pausedHandoffId ? observedTakeoverUrl(profileId, pausedHandoffId) : portalUrl("takeover", profileId))
        : undefined;
    return {
      runtimeState: scopedRuntimeState(browser, profileId, clientId),
      profileKind: profile?.unmanaged ? "attached" as const : "managed" as const,
      browserKind: state.runtime?.browserKind ?? profile?.browserKind ?? "unknown",
      headless: state.runtime?.headless ?? null, runtimeStateReason,
      authPromptDetected, challengeDetected:challenge, blockedCompanions: [...new Set(blocked)],
      ...(paused
        ? {
            paused,
            retry: false,
            canRequestAccess: false,
            streamMode,
            ...(pauseUrl ? { takeoverUrl: pauseUrl, resumeUrl: pauseUrl } : {}),
          }
        : blocked.length ? { canRequestAccess: !profile?.isProtected && !globalPaused } : {}),
    };
  };
  const hostedPortal = () => (connection().portalOrigin ?? "https://hansonhub.dev") + "/portal";
  const reviewNodeId = () => cloudEnabled()
    ? options.pairedNodeId ?? getDiagnosticsContext?.().nodeId ?? getDiagnosticsContext?.().relayStatus.nodeId : "local-node";
  const portalUrl = (kind: PortalUrlKind, id?: string | null) => {
    const base = cloudEnabled() ? hostedPortal()
      : (dashboardBaseUrl ?? "http://127.0.0.1:" + HANSON_DEFAULT_PORT).replace(/\/+$/, "");
    if (kind === "takeover" && id && !id.startsWith("[") && !id.includes("::") && cloudEnabled()) {
      const node = reviewNodeId();
      if (node) id = node + "::" + id;
    }
    return base + (id ? "/?focus=" + kind + ":" + encodeURIComponent(id) : "/");
  };

  const vaultRecovery = (entries: readonly DetectedVaultSummary[] = options.getVaultHealth?.() ?? []) => {
    const node = reviewNodeId();
    if (!node) return {};
    const controls = store.controls?.read().controls.vaults ?? [];
    const issues = providerIssues(entries, controls);
    const recovery = issues.map(issue => ({ ...issue, portalUrl: portalUrl("vault", node + ":" + issue.id) }));
    return recovery[0] ? { portalUrl: recovery[0].portalUrl, vaultRecovery: recovery } : {};
  };

  // An unscoped status read must not disclose provider health. Recheck policy after browser I/O.
  const scopedVaultRecovery = (profileId: string, origin: string | null) => {
    const canonicalOrigin = origin ? safeOriginFromUrl(origin) : null;
    if (!canonicalOrigin?.startsWith("https://") || !policy.evaluateNavigation(clientId, profileId, canonicalOrigin).allowed) return {};
    const mode = policy.evaluateAgentSecretsSignIn?.(clientId, profileId, canonicalOrigin)?.mode;
    if (mode === "block" || store.getPaused()) return { vaultAccess: { mode: store.getPaused() ? "paused" : "block" } };
    if (!mode || !homeDir || !options.getVaultHealth) return {};
    return { vaultAccess: { mode, connectedProviders: getVerifiedProviders() }, ...vaultRecovery() };
  };

  const activeTakeoverHandoffId = (profileId: string, expectedOrigin?: string | null): string | undefined => {
    const canonicalExpected = expectedOrigin ? safeOriginFromUrl(expectedOrigin) : null;
    const challenges = browser.listAuthChallenges?.() ?? [];
    for (let i = challenges.length - 1; i >= 0; i -= 1) {
      const item = challenges[i];
      if (
        item &&
        item.kind === "takeover_handoff" &&
        item.profileId === profileId &&
        item.clientId === clientId &&
        typeof item.id === "string" &&
        (!canonicalExpected || item.origin === canonicalExpected)
      ) {
        return item.id;
      }
    }
    return undefined;
  };

  const observedTakeoverUrl = (profileId: string, handoffId?: string) => {
    const nodeId = reviewNodeId();
    if (!nodeId) return hostedPortal() + "/";
    return handoffId
      ? portalUrl("takeover", JSON.stringify([nodeId, profileId, handoffId]))
      : portalUrl("profile", nodeId + "::" + profileId);
  };

  const resolveProposalUrl = (kind: "policy" | "setting", proposalId: string): string => {
    if (cloudEnabled()) {
      return hostedPortal() + "/";
    }
    if (dashboardBaseUrl) {
      const param = kind === "policy" ? "proposal" : "settingProposal";
      return `${dashboardBaseUrl}/?${param}=${encodeURIComponent(proposalId)}`;
    }
    return hostedPortal() + "/";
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
  }, { instructions: MCP_RECOVERY_INSTRUCTIONS });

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

  const throwNavigationDenied = (
    profile: { id: string; isProtected?: boolean },
    rawUrl: string,
    decision: { reasonCode: string; origin: string | null },
    defaultMessage: string,
  ): never => {
    const targetOrigin = decision.origin ?? (rawUrl ? safeOriginFromUrl(rawUrl) : null);
    if (decision.reasonCode === "SSRF_BLOCKED") {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Loopback and private network URLs are blocked by SSRF policy by default.",
        {
          reasonCode: "SSRF_BLOCKED",
          origin: targetOrigin,
          canRequestAccess: false,
        },
      );
    }
    // Offer a review link for a missing grant only. A pause, explicit block or
    // protected profile must never be presented as a request to expand access.
    const nodeId = reviewNodeId();
    const review =
      decision.reasonCode === "ORIGIN_NOT_ALLOWED" &&
      !profile.isProtected &&
      nodeId &&
      targetOrigin?.startsWith("https://")
        ? portalUrl("add-site", JSON.stringify([nodeId, profile.id, clientId, targetOrigin]))
        : undefined;
    throw new HansonError("ORIGIN_NOT_ALLOWED", defaultMessage, {
      reasonCode: decision.reasonCode,
      origin: targetOrigin,
      canRequestAccess: !!review,
      ...(review
        ? {
            portalUrl: review,
            retry: false,
            hint: "Ask the operator to review this site in Policies. Retry only after list_profiles confirms read access.",
          }
        : {}),
    });
  };

  const folderKey = (profileId: string, origin: string) =>
    JSON.stringify([homeDir ?? "", clientId, profileId, origin]);
  const getVerifiedProviders = () => {
    const summaries = options.getVaultHealth?.() ?? [];
    const controls = store.controls?.read().controls.vaults ?? [];
    const disabledIds = new Set(controls.filter(control => !control.enabled).map(control => control.id.toLowerCase()));
    return verifiedVaultProviders(summaries.filter(summary => !disabledIds.has(summary.id.toLowerCase())));
  };
  const nodeCapabilities = (hasVisibleProfile: boolean) => ({
    vaultsReady: hasVisibleProfile && Boolean(homeDir) && getVerifiedProviders().length > 0,
    supportsOtp: Boolean(browser.submitAuthOtp && (!options.viaRelay || browser.respondAuthChallenge)),
    supportsTabManagement: Boolean(browser.listTabs && browser.openTab && browser.switchTab && browser.closeTab),
    supportsDaemonLogs: true,
    supportsTakeover: Boolean(browser.startTakeoverStream),
  });
  function authReadGuidance(
    profileId: string,
    origin: string,
    status: string | undefined,
    activeChallenge?: { id: string; kind: "otp" | "phone_push" | "qr_link" | "qr_opaque"; status: "otp_required" | "push_approval_required" | "qr_required" },
    challengeDetected?: boolean,
    headless?: boolean | null,
    signal?: ReadPageResult["signal_reason"],
    target?: { tabId?: string; popupIndex?: number },
  ): AuthReadGuidanceResult {
    if (signal === "auth_method_selector") {
      return {
        authStage: "method_selector" as const,
        recommended_next_steps: [
          "Use read_page and interact to select the verification method the operator prefers (phone approval, authenticator, email, or SMS). Then read the same tab for the active challenge.",
        ],
      };
    }
    if (activeChallenge) {
      const capabilities = nodeCapabilities(true);
      return {
        authStage: "active_challenge" as const,
        activeChallenge,
        ...(browser.nextVerificationWait
          ? verificationFollowUp(profileId, activeChallenge.id,
            browser.nextVerificationWait(clientId, profileId, activeChallenge.id),
            activeChallengeSteps(activeChallenge, capabilities.supportsOtp, capabilities.supportsTakeover), target)
          : { recommended_next_steps: activeChallengeSteps(activeChallenge, capabilities.supportsOtp, capabilities.supportsTakeover) }),
      };
    }
    if (challengeDetected && status === "needs_reauth") {
      const capabilities = nodeCapabilities(true);
      return {
        recommended_next_steps: [
          "A security verification or CAPTCHA challenge is blocking this page. Do not treat it as authenticated or attempt to bypass it.",
          headless === true
            ? "This profile is currently headless: if sole holder and Hub Controls permit, try restart_profile(mode: 'headed') once before handing off; never restart an active OTP/2FA tab."
            : "This profile is already visible/headed — do not call restart_profile in a loop; hand off directly to the operator.",
          ...(capabilities.supportsTakeover ? ["Use takeoverUrl (Tier 3 last resort) to hand the CAPTCHA/verification directly to the operator."] : []),
        ],
      };
    }
    if (status !== "needs_reauth") return {};
    // This passive hint must not execute a provider, fetch credentials, or disclose account labels.
    assertProfileVisible(profileId, true);
    const secretsMode = policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin)?.mode;
    const canLookUp = Boolean(homeDir && origin.startsWith("https://") &&
      policy.evaluateNavigation(clientId, profileId, origin).allowed &&
      (secretsMode === "allow" || secretsMode === "ask"));
    const providers = canLookUp ? getVerifiedProviders() : [];
    const bindings = canLookUp && homeDir
      ? listVaultAccounts(homeDir, profileId, origin, store.controls?.read().controls.vaults)
      : [];
    const providerFingerprint = providers.join(",");
    const cachedLookup = canLookUp ? sharedVaultLookupCache.get(folderKey(profileId, origin)) : undefined;
    const freshLookup =
      cachedLookup &&
      cachedLookup.expires > Date.now() &&
      cachedLookup.providerFingerprint === providerFingerprint
        ? cachedLookup
        : undefined;
    const hasStaticLogin = bindings.some(
      (a) => a.kind === "login" && (a.scope !== "idp_bound" || isTrustedAuthFrameOrigin(origin, a.origin)),
    );
    const vaultHint = {
      connected: providers.length > 0,
      providers,
      hasBoundLogin: hasStaticLogin || Boolean(freshLookup && freshLookup.boundLoginCount > 0),
      folderKeyCount: freshLookup ? freshLookup.folderKeyCount : 0,
    };
    const capabilities = nodeCapabilities(true);
    return {
      vaultHint,
      recommended_next_steps: authReadSteps(
        vaultHint, canLookUp, capabilities.supportsOtp, capabilities.supportsTakeover, { origin, headless },
      ),
    };
  }

  const prevOnInitialized = server.server.oninitialized;
  server.server.oninitialized = () => {
    try {
      const info = server.server.getClientVersion();
      const rawName = typeof info?.name === "string" ? info.name : "";
      const sanitizedName = rawName
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      const detectedKey = sanitizedName.toLowerCase().replace(/[_\s]+/g, "-");
      const current = store.getClient(clientId);
      const currentKey = current?.name.trim().toLowerCase().replace(/[_\s]+/g, "-") ?? "";
      if (
        current &&
        current.revokedAt === null &&
        GENERIC_CLIENT_NAMES.has(currentKey) &&
        sanitizedName.length >= 2 &&
        !GENERIC_CLIENT_NAMES.has(detectedKey)
      ) {
        store.renameClient?.(clientId, sanitizedName);
      }
    } catch {
      // Never block MCP initialization on best-effort client name detection.
    }
    prevOnInitialized?.();
  };

  const catalog = new Map<string, RegisteredTool>();
  const advanced = () => store.getClient(clientId)?.revokedAt===null && store.controls?.read().controls.advanced.includes(clientId) === true;
  const canAddSites = () => {
    if (store.getClient(clientId)?.revokedAt !== null || !store.controls) return false;
    const controls = store.controls.read().controls;
    return store.listProfiles().some((p) => {
      if (p.isProtected) return false;
      try { assertProfileVisible(p.id, true); } catch { return false; }
      const eff = resolveControls(controls, { profileId: p.id, clientId });
      // Add sites allows standard clients to propose new sites when Strict Mode is active.
      return eff.strictMode && eff.allowAgentsToAddSites && eff.securityConfig !== "block";
    });
  };
  const disabled = (feature:string) => new HansonError("FEATURE_DISABLED",feature+" is disabled.",
    {portalUrl:portalUrl("controls",clientId)});
  const filesDisabled = () => new HansonError("FEATURE_DISABLED", "File staging is disabled.", {
    reasonCode: "STAGING_DISABLED", portalUrl: portalUrl("controls", clientId),
  });
  const resolveEffectiveFileTransfer = (profile: { id: string; isProtected?: boolean; stagingEnabled?: boolean }, origin?: string) => {
    const resolved = resolveEffectiveFilePolicy({
      store,
      profileId: profile.id,
      clientId,
      ...(origin ? { origin } : {}),
    });
    const enabled = origin
      ? resolved.enabled
      : resolved.enabled || hasAnyEffectiveFileAccess({ store, policy, profileId: profile.id, clientId });
    const destinationsConfigured = Boolean(
      homeDir && hasConfiguredDestination(homeDir, profile.id, clientId, origin),
    );
    return {
      enabled,
      maxFileBytes: resolved.maxFileBytes,
      retentionMs: resolved.retentionMs,
      asyncCaptureRecommended: true as const,
      chunkReadMaxBytes: MAX_STAGED_CHUNK_BYTES,
      destinationsConfigured,
      localOnly: true as const,
    };
  };

  const hasFiles = () => store.listProfiles().some(p=>{
    if (!hasAnyEffectiveFileAccess({ store, policy, profileId: p.id, clientId })) return false;
    try { assertProfileVisible(p.id,true); return true; } catch { return false; }
  });

  const ctx: McpToolRegistrationContext = {
    server,
    catalog,
    options,
    clientId,
    store,
    policy,
    browser,
    homeDir,
    dashboardBaseUrl,
    getDiagnosticsContext,
    onPendingRequestCreated,
    connection,
    handleToolError,
    cloudEnabled,
    diagnostics,
    hostedPortal,
    reviewNodeId,
    portalUrl,
    vaultRecovery,
    scopedVaultRecovery,
    activeTakeoverHandoffId,
    observedTakeoverUrl,
    resolveProposalUrl,
    notifyApprovalCreated,
    assertActiveClient,
    hasOptOutAccess,
    visiblePolicies,
    assertProfileVisible,
    throwNavigationDenied,
    folderKey,
    getVerifiedProviders,
    nodeCapabilities,
    authReadGuidance,
    advanced,
    disabled,
    filesDisabled,
    resolveEffectiveFileTransfer,
  };

  // Register all 22 tools in exact original insertion order so SHA-256 tool-list-revision is unchanged.
  registerNavigationTools(ctx);
  registerInteractTool(ctx);
  registerPolicyAdminTools(ctx);
  registerVaultPaymentTools(ctx);
  registerReadDaemonLogsTool(ctx);
  registerSkillsTool(ctx);

  // Memoize the 4 public MCP tool catalog variants (filesEnabled x advancedEnabled)
  // so tools/list and control updates avoid recompiling Zod schemas and hashing identical descriptors.
  // Permissions and revocation are still strictly rechecked on every call!
  type CatalogVariant = {
    tools: Array<{
      name: string;
      title: string | undefined;
      description: string | undefined;
      annotations: RegisteredTool["annotations"];
      inputSchema: Record<string, unknown> & { type: "object" };
    }>;
    _meta: { [TOOL_LIST_REVISION_META_KEY]: string };
  };
  const catalogVariantCache = new Map<string, CatalogVariant>();
  const currentCatalog = () => {
    // HTTP verifies this before dispatch. Also deny discovery for a revoked
    // client on an already-established stdio transport.
    if (store.getClient(clientId)?.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", "MCP client has been revoked or removed");
    }
    const files = hasFiles();
    const extra = advanced();
    const addSites = extra || canAddSites();
    const variantKey = `${files ? "1" : "0"}:${extra ? "1" : "0"}:${addSites ? "1" : "0"}`;
    const cached = catalogVariantCache.get(variantKey);
    if (cached) {
      return cached;
    }
    const tools = [...catalog].flatMap(([name, tool]) => {
      if ((!extra && ["node_diagnostics","propose_vault_plugin"].includes(name)) ||
          (!addSites && name === "request_policy_change") ||
          (!files && name==="read_staged_file")) return [];
      const schema = tool.inputSchema;
      const isZodSchema = Boolean(schema && typeof schema === "object" && "_zod" in schema);
      const inputSchema: z.core.JSONSchema.JSONSchema = isZodSchema
        ? z.toJSONSchema(schema as z.core.$ZodType, { io: "input", unrepresentable: "any" })
        : {};
      if (name === "interact" && inputSchema.properties && (!files || !extra)) {
        const filteredTypes = InteractToolInputShape.type.options.filter((t) => {
          if (!files && (t === "upload_file" || t === "capture_download" || t === "cleanup_staged_file" || t === "print_to_pdf")) {
            return false;
          }
          if (!extra && t === "evaluate") {
            return false;
          }
          return true;
        });
        inputSchema.properties.type = { type: "string", enum: filteredTypes };
        if (!files) {
          for (const key of ["async", "destination", "stagingPath", "stagingPaths", "maxBytes"]) {
            delete inputSchema.properties[key];
          }
        }
        if (!extra) {
          delete inputSchema.properties.expression;
        }
      }
      return [{name,title:tool.title,description:!files && name==="interact" ? INTERACT_GUIDANCE : tool.description,
        annotations:tool.annotations,inputSchema:{...inputSchema,type:"object" as const}}];
    });
    // Only the public descriptors visible to this caller and the daemon's
    // release version participate. No owner/client identifier or private
    // policy digest is exposed. A revision is a hint, never a grant or token.
    const revision = createHash("sha256")
      .update(JSON.stringify([MCP_SERVER_VERSION, tools]))
      .digest("hex");
    const built: CatalogVariant = { tools, _meta: { [TOOL_LIST_REVISION_META_KEY]: revision } };
    catalogVariantCache.set(variantKey, built);
    return built;
  };
  server.server.setRequestHandler(ListToolsRequestSchema, () => {
    const result = currentCatalog();
    options.onCatalogListed?.(result._meta[TOOL_LIST_REVISION_META_KEY]);
    return result;
  });
  let previousRevision = currentCatalog()._meta[TOOL_LIST_REVISION_META_KEY];
  const unsubscribe = store.controls?.subscribe(() => {
    if (store.getClient(clientId)?.revokedAt !== null) return;
    const nextRevision = currentCatalog()._meta[TOOL_LIST_REVISION_META_KEY];
    if (nextRevision === previousRevision) return;
    previousRevision = nextRevision;
    options.onCatalogChanged?.(nextRevision);
    if (!options.viaRelay) void server.sendToolListChanged();
  });
  const close=server.server.onclose;
  server.server.onclose=()=>{unsubscribe?.();close?.();};
  return server;
}
