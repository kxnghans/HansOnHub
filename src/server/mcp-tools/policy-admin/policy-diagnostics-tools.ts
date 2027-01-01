import { z } from "zod";
import { downloadStatus } from "../../../browser/download-jobs";
import { resolveEffectiveFilePolicy } from "../../../browser/file-policy";
import {
  listProfileStagedFiles,
  MAX_STAGED_CHUNK_BYTES,
  readProfileStagedFileChunkAsync,
} from "../../../browser/staging.ts";
import { resolveControls } from "../../../contracts/controls";
import {
  HansonError,
  RequestPolicyChangeInputSchema,
  SafeIdentifierSchema,
  evaluatePolicyCascade,
} from "../../../contracts/index.ts";
import { elicitPolicyDecision } from "../../policy-elicitation";
import { memoryDiagnostics } from "../../runtime-health";
import { fileTransferSteps, frictionSteps } from "../../mcp-recovery-guidance";
import {
  MCP_SERVER_VERSION,
  jsonTextResult,
  parseToolInput,
  safeOriginFromUrl,
  type McpToolRegistrationContext,
} from "../shared";

export function registerPolicyDiagnosticsTools(ctx: McpToolRegistrationContext): void {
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
    resolveProposalUrl,
    notifyApprovalCreated,
    assertActiveClient,
    hasOptOutAccess,
    visiblePolicies,
    assertProfileVisible,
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
}
