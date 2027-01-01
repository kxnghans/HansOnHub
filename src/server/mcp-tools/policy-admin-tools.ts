import { createHash } from "node:crypto";
import { z } from "zod";
import { downloadStatus } from "../../browser/download-jobs";
import { resolveEffectiveFilePolicy } from "../../browser/file-policy";
import { taskPrefix } from "../../browser/task-tabs";
import {
  allowedVaultPluginScope,
  listReviewedVaultAdapters,
  proposeVaultPlugin,
  VaultPluginIdSchema,
} from "../../browser/vault-plugin-proposals";
import { resolveViewportSpec } from "../../browser/page-ops";
import {
  listProfileStagedFiles,
  MAX_STAGED_CHUNK_BYTES,
  readProfileStagedFileChunkAsync,
} from "../../browser/staging.ts";
import { resolveControls } from "../../contracts/controls";
import { ManageTabsInputSchema, ReadDaemonLogsInputSchema } from "@hansonhub/contracts/schemas";
import {
  HansonError,
  RequestPolicyChangeInputSchema,
  SafeIdentifierSchema,
  SetViewportInputSchema,
  evaluatePolicyCascade,
  isHansonError,
  parseCanonicalOrigin,
} from "../../contracts/index.ts";
import { elicitPolicyDecision } from "../policy-elicitation";
import { memoryDiagnostics } from "../runtime-health";
import { summarizeNodeHealth } from "../node-health";
import { getRecentStructuredDiagnostics } from "../daemon-log";
import { fileTransferSteps, frictionSteps } from "../mcp-recovery-guidance";
import {
  MCP_SERVER_VERSION,
  jsonTextResult,
  parseToolInput,
  safeOriginFromUrl,
  scopedRuntimeState,
  type McpToolRegistrationContext,
} from "./shared";

export function registerPolicyAdminTools(ctx: McpToolRegistrationContext): void {
  const {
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
    handleToolError,
    cloudEnabled,
    diagnostics,
    hostedPortal,
    portalUrl,
    observedTakeoverUrl,
    resolveProposalUrl,
    notifyApprovalCreated,
    assertActiveClient,
    hasOptOutAccess,
    visiblePolicies,
    assertProfileVisible,
    throwNavigationDenied,
    nodeCapabilities,
    advanced,
    disabled,
    filesDisabled,
    resolveEffectiveFileTransfer,
  } = ctx;

  // Automatic grants and inline operator decisions have separate authorization paths.
  catalog.set("request_policy_change", server.registerTool(
    "request_policy_change",
    {
      title: "Request Policy Change",
      description:
        "Request a site policy change. Operators can allowlist temporary Ask grants for new HTTPS sites. Other changes require human review.",
      inputSchema: RequestPolicyChangeInputSchema.shape,
    },
    async (args, extra) => {
      try {
        const parsed = parseToolInput(RequestPolicyChangeInputSchema, args);
        const { profile } = assertProfileVisible(parsed.profileId);
        if (profile.isProtected) throw new HansonError("FORBIDDEN", "Protected profile");
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId, origin: parsed.origin }) : null;
        const isSiteProposal = !parsed.actionCategory && parsed.requestedTier !== "block";
        if (!advanced() && !(isSiteProposal && effControls?.strictMode && effControls?.allowAgentsToAddSites)) {
          throw disabled(isSiteProposal && effControls?.strictMode ? "Add sites" : "Advanced tools");
        }
        if (effControls?.securityConfig === "block") {
          throw new HansonError("FEATURE_DISABLED", "Security configuration requests are blocked for this scope.");
        }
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
          ...memoryDiagnostics(),
          ...diag?.runtimeHealth?.(),
          node: {
            nodeId: diag?.nodeId ?? null,
            version: MCP_SERVER_VERSION,
            startedAt: diag?.startedAt ?? null,
            telemetryEnabled: settings.telemetryEnabled,
            keepAwake: store.getKeepAwake?.() ?? settings.keepAwake ?? false,
            autoUpdate: store.controls
              ? resolveControls(store.controls.read().controls).autoUpdate
              : true,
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
            ? hostedPortal() + "/"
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
        "Poll downloadId, list sandboxed staging files, or read a stagingPath. Screenshot paths return verified evidence receipts. Other files can be read in bounded base64 chunks (up to 160 KiB raw per call). Pass stagingPath to interact(type='upload_file') to transfer files on node.",
      inputSchema: {
        profileId: SafeIdentifierSchema,
        downloadId: z.uuid().optional(),
        stagingPath: z.string().trim().min(1).max(512).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
        offsetBytes: z.number().int().min(0).optional(),
        maxBytes: z.number().int().min(1).max(MAX_STAGED_CHUNK_BYTES).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const { profile } = assertProfileVisible(args.profileId, true);
        if (store.recovery?.state(profile.id).paused) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${profile.id}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profile.id}\`.`,
          );
        }
        const ft = resolveEffectiveFileTransfer(profile);
        if (!ft.enabled) throw filesDisabled();
        if (!homeDir) {
          throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
        }

        // Enforce BOTH live navigation read policy AND live origin-scoped Files permission on every
        // download poll, list, and chunk read (revoking site-level Files immediately revokes access).
        const canAccessStagedOrigin = (origin: string): boolean =>
          policy.evaluateNavigation(clientId, profile.id, origin).allowed &&
          resolveEffectiveFilePolicy({ store, profileId: profile.id, clientId, origin }).enabled;

        if (args.downloadId) {
          const dl = downloadStatus(
            args.downloadId,
            { homeDir, profileId: profile.id, clientId },
            canAccessStagedOrigin,
          );
          const nextSteps =
            dl.status === "completed"
              ? fileTransferSteps({
                  stage: "capture_completed",
                  destinationsConfigured: ft.destinationsConfigured,
                  supportsTakeover: nodeCapabilities(true).supportsTakeover,
                  delivery: dl.downloadReceipt.delivery,
                })
              : dl.status === "failed"
                ? frictionSteps("VALIDATION_ERROR", dl.reasonCode)
                : undefined;
          if (dl.status === "failed" && dl.reasonCode === "LARGE_FILE_APPROVAL_REQUIRED" && dl.approvalId) {
            notifyApprovalCreated(dl.approvalId);
            onPendingRequestCreated?.();
          }
          return jsonTextResult({
            downloadId: args.downloadId,
            ...dl,
            ...(dl.status === "failed" && dl.approvalId
              ? { portalUrl: portalUrl("approval", dl.approvalId) }
              : {}),
            ...(nextSteps ? { recommended_next_steps: nextSteps } : {}),
          });
        }
        if (!args.stagingPath) {
          const allFiles = listProfileStagedFiles(homeDir, profile.id, clientId, canAccessStagedOrigin);
          const listOffset = Math.max(0, Math.floor(args.offset ?? 0));
          const listLimit = Math.max(1, Math.min(100, Math.floor(args.limit ?? 20)));
          const files = allFiles.slice(listOffset, listOffset + listLimit);
          store.appendAudit({
            clientId,
            profileId: profile.id,
            action: "mcp.read_staged_file.list",
            origin: null,
            decision: "allow",
            reasonCode: "OK",
          });
          return jsonTextResult({
            profileId: profile.id,
            files,
            totalFiles: allFiles.length,
            offset: listOffset,
            limit: listLimit,
            hasMore: listOffset + files.length < allFiles.length,
            fileTransfer: {
              enabled: true as const,
              maxFileBytes: ft.maxFileBytes,
              asyncCaptureRecommended: true as const,
              chunkReadMaxBytes: ft.chunkReadMaxBytes,
              destinationsConfigured: ft.destinationsConfigured,
              localOnly: true as const,
            },
          });
        }

        const chunk = await readProfileStagedFileChunkAsync({
          homeDir,
          profileId: profile.id,
          stagingPath: args.stagingPath,
          clientId,
          canReadOrigin: canAccessStagedOrigin,
          canReadScreenshotOrigin: (origin) =>
            (policy.evaluateScreenshot?.(clientId, profile.id, origin) ??
              policy.evaluateNavigation(clientId, profile.id, origin)).allowed,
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
        "Resize this client's active browser tab viewport (presets: mobile/tablet/desktop/reset or custom width/height) and/or apply CDP emulation overrides (color_scheme, reducedMotion, offline, timezoneId, locale). Always allowed.",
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
        const viewportOptions = {
          tabId: parsed.tabId,
          width: parsed.width,
          height: parsed.height,
          preset: parsed.preset,
          is_mobile: parsed.is_mobile,
          device_scale_factor: parsed.device_scale_factor,
          popupIndex: parsed.popupIndex,
          color_scheme: parsed.color_scheme,
          reducedMotion: parsed.reducedMotion,
          offline: parsed.offline,
          timezoneId: parsed.timezoneId,
          locale: parsed.locale,
        };
        resolveViewportSpec(viewportOptions);
        if (!browser.setViewport) {
          throw new HansonError("INTERNAL_ERROR", "Viewport resize is unavailable on this runtime");
        }
        const result = await browser.setViewport(clientId, profileId, viewportOptions);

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

  // Keep the lifecycle a single typed tool; the runtime revalidates ownership on every call.
  if (browser.listTabs && browser.openTab && browser.switchTab && browser.closeTab) {
    catalog.set("manage_tabs", server.registerTool(
      "manage_tabs",
      {
        title: "Manage Browser Tabs",
        description:
          "List, open, switch, or close this client's tabs within one approved profile (owned tabs persist across daemon restarts, up to 8/profile). Tabs in one profile share cookies and storage. Pass activate: false on action='open' for background parallel tabs, focus: true on action='switch' to bring a visible tab forward safely, and expectedOrigin on action='close' to guard against mid-flight navigation. On unprotected managed profiles, list also surfaces idle unownedTabs; if the user explicitly asked to close an exact idle unowned tab, pass confirmUnowned: true (otherwise confirm in chat first). Other active MCP clients' tabs and Protected/external operator tabs are never exposed or touched.",
        inputSchema: ManageTabsInputSchema.shape,
      },
      async (args) => {
        try {
          const { profile } = assertProfileVisible(args.profileId, true);
          if ((args.action === "open") !== Boolean(args.url) ||
              (["switch", "close"].includes(args.action)) !== Boolean(args.tabId)) {
            throw new HansonError("VALIDATION_ERROR", "Use url only for open, or tabId only for switch or close.");
          }
          const prefix = args.taskId && taskPrefix(clientId, profile.id, args.taskId);
          if (prefix && args.tabId && !args.tabId.startsWith(prefix)) {
            throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Tab does not belong to this task.");
          }
          let result: unknown;
          switch (args.action) {
            case "list": {
              const listed = await browser.listTabs!(clientId, profile.id);
              if (prefix) {
                const tabs = listed.tabs.filter(tab => tab.tabId.startsWith(prefix));
                result = {
                  tabs,
                  ownedTabIds: tabs.map(tab => tab.tabId),
                  recommended_next_steps: tabs.length
                    ? ["Close only completed tabs with manage_tabs(close), their exact tabId and the same taskId."] : [],
                };
                break;
              }
              const idleUnownedCount = listed.unownedTabs?.filter((t) => t.idle).length ?? 0;
              const activeUnownedCount = (listed.unownedTabs?.length ?? 0) - idleUnownedCount;
              const sysMode = store.controls
                ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId }).systemManagement
                : "ask";
              const nextSteps: string[] = [];
              if (idleUnownedCount > 0 && sysMode !== "block") {
                nextSteps.push(
                  sysMode === "allow"
                    ? `Found ${idleUnownedCount} idle unowned tab${idleUnownedCount === 1 ? "" : "s"} on this profile. Close directly with manage_tabs(action: 'close', tabId: 'unowned:...') if requested by the user.`
                    : `Found ${idleUnownedCount} idle unowned tab${idleUnownedCount === 1 ? "" : "s"} on this profile. If the user already asked to close this exact tab, proceed with manage_tabs(action: 'close', tabId: 'unowned:...', confirmUnowned: true); otherwise confirm in chat first.`,
                );
              }
              if (activeUnownedCount > 0) {
                nextSteps.push(
                  `${activeUnownedCount} unowned tab${activeUnownedCount === 1 ? " is" : "s are"} currently active (in use by the operator); do not close active tabs.`,
                );
              }
              result = {
                ...listed,
                ...(nextSteps.length > 0 ? { recommended_next_steps: nextSteps } : {}),
              };
              break;
            }
            case "open": {
              const decision = policy.evaluateNavigation(clientId, profile.id, args.url!);
              if (!decision.allowed) {
                throwNavigationDenied(profile, args.url!, decision, "Destination is not authorized for tab navigation.");
              }
              result = await browser.openTab!(
                clientId,
                profile.id,
                args.url!,
                args.activate !== undefined || args.taskId ? { activate: args.activate, taskId: args.taskId } : undefined,
              );
              break;
            }
            case "switch":
              result = await browser.switchTab!(
                clientId,
                profile.id,
                args.tabId!,
                args.focus !== undefined ? { focus: args.focus } : undefined,
              );
              break;
            case "close":
              result = await browser.closeTab!(clientId, profile.id, args.tabId!, {
                confirmUnowned: args.confirmUnowned,
                expectedOrigin: args.expectedOrigin,
              });
              if (prefix) result = { closed: true, tabId: args.tabId };
              break;
          }
          assertProfileVisible(profile.id, true);
          store.appendAudit({
            clientId, profileId: profile.id, action: "mcp.manage_tabs", origin: null,
            decision: "allow", reasonCode: args.action === "close" && args.tabId?.startsWith("unowned:") ? "CLOSE_UNOWNED" : args.action.toUpperCase(),
          });
          return jsonTextResult(result);
        } catch (err) {
          return handleToolError({
            err, store, clientId, profileId: args.profileId, action: "mcp.manage_tabs", origin: null,
          });
        }
      }
    ));
  }

  // Policy-guarded profile browser restart/visibility switch (sole-holder only)
  catalog.set("restart_profile", server.registerTool(
    "restart_profile",
    {
      title: "Restart or Recover Profile Browser",
      description:
        "Restart, stop, switch visibility (headed/headless), or self-heal (`mode: 'recover'`) ONE managed profile when Hub Controls allow it. `mode: 'recover'` safely clears stale/orphaned pauses (when no human is controlling the browser and no write is in flight), cleans stale Chromium locks, and resets transient sign-in breakers without restarting a healthy browser. Leaves other profiles untouched, gracefully flushes cookies on restarts/mode switches, and restores safe owned tabs. Use mode recover with ackPending set to the exact operation ID after checking the result to clear only that review without restarting or replaying. Never restart mid-OTP/CAPTCHA or steal another client's tab.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        mode: z.enum(["headed", "headless", "restart", "stop", "recover"]).optional(),
        ackPending: z.string().uuid().optional(),
      },
    },
    async (args) => {
      const targetProfile = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!targetProfile) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(targetProfile, false);
        const mode = args.mode ?? "restart";
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId }) : null;
        if (effControls?.systemManagement === "block") {
          throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
        }
        if (args.ackPending) {
          if (mode !== "recover" || !browser.acknowledgeInterruption)
            throw new HansonError("VALIDATION_ERROR", "Use recover with the interrupted operation ID.");
          browser.acknowledgeInterruption(clientId, profile.id, args.ackPending);
          store.appendAudit({clientId, profileId: profile.id, action:"mcp.profile.acknowledge", decision:"allow", reasonCode:"OK"});
          return jsonTextResult({ profileId: profile.id, acknowledged: args.ackPending, restarted: false });
        }
        if (!browser.restartProfileForClient) {
          throw new HansonError("INTERNAL_ERROR", "Profile restart is unavailable on this runtime");
        }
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
        const challengeId = isHansonError(err) && err.code === "APPROVAL_REQUIRED" ? err.details?.challengeId : null;
        if (typeof challengeId === "string") onPendingRequestCreated?.();
        return handleToolError({
          err,
          portalUrl: typeof challengeId === "string"
            ? portalUrl("challenge", challengeId)
            : targetProfile ? observedTakeoverUrl(targetProfile) : undefined,
          store,
          clientId,
          profileId: targetProfile || null,
          action: "mcp.restart_profile",
          origin: null,
        });
      }
    }
  ));

  catalog.set("propose_vault_plugin", server.registerTool(
    "propose_vault_plugin",
    {
      title: "Propose Local Vault Adapter",
      description: "List or request an operator-reviewed, device-local adapter for this exact client, profile and HTTPS origin. Review in the local or paired hosted Portal. This never installs software or permits arbitrary configuration.",
      inputSchema: z.object({
        profileId: SafeIdentifierSchema,
        origin: z.string().trim().min(1).max(320),
        adapterId: VaultPluginIdSchema.optional(),
      }).strict(),
    },
    async (args) => {
      try {
        if (!advanced() || !homeDir) throw disabled("Local vault adapter proposals");
        const { profile } = assertProfileVisible(args.profileId, true);
        const origin = parseCanonicalOrigin(args.origin);
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId, origin }) : null;
        if (effControls?.securityConfig === "block") {
          throw new HansonError("FEATURE_DISABLED", "Security configuration requests are blocked for this scope.");
        }
        const scope = { clientId, profileId: profile.id, origin };
        if (!allowedVaultPluginScope(store, policy, scope)) {
          throw new HansonError("FORBIDDEN", "Local adapter proposals are not permitted for this scope.");
        }
        if (!args.adapterId) return jsonTextResult({ adapters: listReviewedVaultAdapters(homeDir, scope) });
        const proposal = proposeVaultPlugin(homeDir, scope, args.adapterId);
        onPendingRequestCreated?.();
        store.appendAudit({ clientId, profileId: profile.id, origin, action: "mcp.propose_vault_plugin",
          decision: "pending_approval", reasonCode: "LOCAL_VAULT_ADAPTER_REVIEW_REQUIRED" });
        return jsonTextResult({
          status: "pending", proposalId: proposal.id, expiresAt: proposal.expiresAt,
          next_action: "Review the device and scope in Portal Notifications. Secrets & sign-in controls still apply.",
        });
      } catch (err) {
        return handleToolError({ err, store, clientId, profileId: args.profileId,
          action: "mcp.propose_vault_plugin", origin: null });
      }
    }
  ));
}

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
