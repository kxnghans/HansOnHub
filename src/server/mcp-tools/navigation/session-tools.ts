import { getActiveRequestSignal } from "../../../core/recovery";
import { resolveControls } from "../../../contracts/controls";
import { summarizeNodeHealth } from "../../node-health";
import { frictionSteps, leadWithVisibilityRecovery } from "../../mcp-recovery-guidance";
import { z } from "zod";
import {
  HansonError,
  SafeIdentifierSchema,
  SessionStatusInputSchema,
} from "../../../contracts/index.ts";
import {
  jsonTextResult,
  scopedRuntimeState,
  type McpToolRegistrationContext,
} from "../shared";

export function registerSessionTools(ctx: McpToolRegistrationContext): void {
  const {
    server,
    catalog,
    clientId,
    store,
    policy,
    browser,
    dashboardBaseUrl,
    getDiagnosticsContext,
    connection,
    handleToolError,
    diagnostics,
    hostedPortal,
    portalUrl,
    scopedVaultRecovery,
    activeTakeoverHandoffId,
    observedTakeoverUrl,
    assertActiveClient,
    hasOptOutAccess,
    visiblePolicies,
    assertProfileVisible,
    nodeCapabilities,
    authReadGuidance,
    resolveEffectiveFileTransfer,
  } = ctx;

  // 1. list_profiles — returns only profiles visible to this client, zero secrets/paths
  catalog.set("list_profiles", server.registerTool(
    "list_profiles",
    {
      title: "List Profiles",
      description:
        "List dedicated browser profiles visible to this MCP client with granted origins and running state.",
      inputSchema: z.object({}).strict(),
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
          fileTransfer: {
            enabled: boolean;
            maxFileBytes: number | null;
            asyncCaptureRecommended: true;
            chunkReadMaxBytes: number;
            destinationsConfigured: boolean;
            localOnly: true;
          };
          allowedOrigins: Array<{ origin: string; readAllowed: boolean; interactMode: string }>;
        }> = [];

        const pendingSignIns = new Set((browser.listAuthChallenges?.() ?? [])
          .filter(item => item.kind === "takeover_handoff" && item.clientId === clientId)
          .map(item => item.profileId));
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

          const fileTransferInfo = resolveEffectiveFileTransfer(profile);
          profiles.push({
            profileId: profile.id,
            name: profile.name,
            ...await diagnostics(profile.id, pendingSignIns.has(profile.id) ? "needs_reauth" : undefined),
            browserRunning: activeIds.has(profile.id),
            autoLaunch: profile.autoLaunch === true,
            isProtected: profile.isProtected === true,
            browseMode: profile.browseMode ?? "locked",
            stagingEnabled: fileTransferInfo.enabled,
            fileTransfer: {
              enabled: fileTransferInfo.enabled,
              maxFileBytes: fileTransferInfo.maxFileBytes,
              asyncCaptureRecommended: fileTransferInfo.asyncCaptureRecommended,
              chunkReadMaxBytes: fileTransferInfo.chunkReadMaxBytes,
              destinationsConfigured: fileTransferInfo.destinationsConfigured,
              localOnly: fileTransferInfo.localOnly,
            },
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
            connection: connection(),
            nodeCapabilities: nodeCapabilities(false),
            hint: `No browser profiles or origins are granted to this client yet. Grant access in the local console (${localConsoleUrl}), run \`hansonhub allow ${clientId} <profile> <origin>\`, or manage remote grants at ${hostedPortal()}/.`,
          });
        }

        return jsonTextResult({ profiles, connection: connection(), nodeCapabilities: nodeCapabilities(true) });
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
        "Check a session using profileId and optional origin, tabId, or popupIndex. When verificationWait is returned, call now with its arguments for up to three automatic 2FA checks. Supply the exact permitted origin to check vaultAccess for this client, and the tab to match a sign-in handoff. Use read_page for page-level recovery guidance and read_daemon_logs for node diagnostics.",
      inputSchema: SessionStatusInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (args, extra) => {
      const originHint = args.origin ?? null;
      try {
        const checkAccess = () => {
          assertProfileVisible(args.profileId, false);
          if (!args.origin) return;
          const decision = policy.evaluateNavigation(clientId, args.profileId, args.origin);
          if (!decision.allowed) {
            throw new HansonError(
              "ORIGIN_NOT_ALLOWED",
              "Requested origin is not granted for this client and profile",
              { reasonCode: decision.reasonCode }
            );
          }
        };
        checkAccess();
        if (args.waitForChallenge && !store.recovery?.state(args.profileId).paused) {
          const upstream = getActiveRequestSignal();
          const signal = upstream ? AbortSignal.any([extra.signal, upstream]) : extra.signal;
          const result = await browser.waitForVerification?.(clientId, args.profileId, args.waitForChallenge, signal);
          checkAccess();
          if (result !== "check" || signal.aborted) return jsonTextResult({
            status: "unknown", verificationWaitStopped: true,
            recommended_next_steps: ["Stop waiting. Check the same tab with read_page for a redirect or completed verification. Do not repeat the submission."],
          });
        }

        const nodeHealth = summarizeNodeHealth(getDiagnosticsContext?.(), store.listAudit(25));
        const recovery = store.recovery?.state(args.profileId);
        const unknownOutcomeAdvisory = recovery?.owner === clientId ? store.recovery?.advisory?.(args.profileId) : null;
        const lastInterruptedAction = store.recovery?.getLastInterruptedAction?.(args.profileId);
        const fencedOps = store.recovery?.listFencedOps?.(args.profileId)
          .filter(op => op.clientId === clientId).map(({ opId, action, recordedAt }) => ({ opId, action, recordedAt }));
        const pausedHandoffId = recovery?.paused && !recovery.pending
          ? activeTakeoverHandoffId(args.profileId, recovery.origin ?? originHint)
          : undefined;
        const takeoverUrl = pausedHandoffId
          ? observedTakeoverUrl(args.profileId, pausedHandoffId)
          : portalUrl("takeover", args.profileId);
        if (recovery?.paused) return jsonTextResult({
          runtimeState: scopedRuntimeState(browser, args.profileId, clientId),
          ...(recovery.owner === clientId && recovery.pending ? { interruptedOperationId: recovery.pending } : {}),
          connection: connection(), runtimeStateReason: "paused", canRequestAccess:false,
          status: recovery.pending ? "unknown" : "waiting_for_login", takeoverUrl,
          ...(pausedHandoffId ? { takeoverHandoffId: pausedHandoffId } : {}),
          resumeUrl: takeoverUrl, retry: false, nodeHealth,
          ...(recovery.pending ? {
            reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM",
            recommended_next_steps: recovery.owner === clientId && browser.getTakeoverStreamMode?.(args.profileId) !== "control"
              ? ["Use restart_profile with mode recover to clear an idle pause. Check the same tab before repeating any write.",
                 "After reconciliation use restart_profile with mode recover and ackPending set to interruptedOperationId. This only clears your review."]
              : frictionSteps("PROFILE_PAUSED", "PENDING_RECOVERY_REQUIRES_CONFIRM"),
          } : {}),
        });
        const status = args.tabId !== undefined || args.popupIndex !== undefined || args.expectedAccount !== undefined
          ? await browser.sessionStatus(clientId, args.profileId, args.origin, {
              ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
              ...(args.popupIndex !== undefined ? { popupIndex: args.popupIndex } : {}),
              ...(args.expectedAccount !== undefined ? { expectedAccount: args.expectedAccount } : {}),
            })
          : await browser.sessionStatus(clientId, args.profileId, args.origin);
        const blockingTabs = await browser.listBlockingTabs?.(clientId, args.profileId).catch(() => []) ?? [];
        const auditedOrigin = status.activeOrigin ?? originHint;
        const observedUrl = observedTakeoverUrl(args.profileId, status.takeoverHandoffId);

        store.appendAudit({
          clientId,
          profileId: args.profileId,
          action: "mcp.session_status",
          origin: auditedOrigin,
          decision: "allow",
          reasonCode: status.status.toUpperCase(),
        });

        return jsonTextResult(leadWithVisibilityRecovery({
          ...status,
          connection: connection(),
          ...scopedVaultRecovery(args.profileId, originHint ?? auditedOrigin),
          ...await diagnostics(args.profileId, status.status, undefined, status.challengeDetected === true),
          ...(status.activeOrigin && (status.activeChallenge || status.signal_reason === "auth_method_selector")
            ? authReadGuidance(args.profileId, status.activeOrigin, status.status, status.activeChallenge,
                status.challengeDetected, undefined, status.signal_reason, args)
            : {}),
          ...(args.waitForChallenge && !status.activeChallenge && status.signal_reason !== "auth_method_selector" ? {
            recommended_next_steps: ["Verify the result on the same tab with read_page. Continue only when the page confirms it. Never repeat an uncertain submission."],
          } : {}),
          ...(status.signal_reason === "auth_method_selector" ? {} : { takeoverUrl: observedUrl }),
          nodeHealth,
          ...(unknownOutcomeAdvisory ? { unknownOutcomeAdvisory, interruptedOperationId: unknownOutcomeAdvisory.operationId } : {}),
          ...(lastInterruptedAction?.clientId === clientId ? { lastInterruptedAction } : {}),
          ...(fencedOps?.length ? { fencedOps, resumeUrl: portalUrl("takeover", args.profileId) } : {}),
          ...(blockingTabs.length > 0 ? { blockingTabs } : {}),
        }));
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

  catalog.set("clear_takeover_handoff", server.registerTool(
    "clear_takeover_handoff",
    {
      title: "Clear Takeover Handoff",
      description: "Dismiss your pending Portal sign-in handoff after verifying completion or abandoning the request. This leaves browser state and operator control unchanged.",
      inputSchema: { profileId: SafeIdentifierSchema, takeoverHandoffId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        assertProfileVisible(args.profileId, false);
        const cleared = browser.clearTakeoverHandoff?.(args.takeoverHandoffId, { clientId, profileId: args.profileId }) ?? false;
        return jsonTextResult({ status: cleared ? "cleared" : "not_found" });
      } catch (err) {
        return handleToolError({ err, store, clientId, profileId: args.profileId, action: "mcp.clear_takeover_handoff", origin: null });
      }
    }
  ));
}
