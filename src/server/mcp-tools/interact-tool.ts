import type { RequestFormInputField } from "@hansonhub/contracts/agent-secrets";
import type {
  CompleteFormClearResult,
  CompleteFormCreateResult,
} from "../../browser/runtime/form-handoff";
import { classifyEscalationTier } from "../../browser/runtime/auth-challenges";
import { mcpRequestSignal } from "../../core/recovery";

interface FormInputCapableRuntime {
  requestFormInput?(
    clientId: string,
    profileId: string,
    input: {
      tabId?: string;
      fields: ReadonlyArray<RequestFormInputField>;
      title?: string;
      description?: string;
      saveToVaultEligible?: boolean;
      replaceChallengeId?: string;
      dashboardBaseUrl?: string;
    },
  ): Promise<CompleteFormCreateResult>;
  clearFormInput?(clientId: string, challengeId: string): CompleteFormClearResult;
}
import { logDaemonEvent } from "../daemon-log";
import { fileTransferSteps, frictionSteps } from "../mcp-recovery-guidance";
import {
  HansonError,
  InteractToolInputShape,
  isHansonError,
  type InteractAction,
  type InteractSnapshotSummary,
} from "../../contracts/index.ts";
import {
  INTERACT_GUIDANCE,
  SLOW_MCP_TOOL_WARN_MS,
  abortableSleep,
  jsonTextResult,
  normalizeInteractType,
  truncateText,
  type McpToolRegistrationContext,
} from "./shared";

export function registerInteractTool(ctx: McpToolRegistrationContext): void {
  const {
    server,
    catalog,
    clientId,
    store,
    policy,
    browser,
    homeDir,
    dashboardBaseUrl,
    onPendingRequestCreated,
    handleToolError,
    portalUrl,
    activeTakeoverHandoffId,
    observedTakeoverUrl,
    notifyApprovalCreated,
    assertProfileVisible,
    nodeCapabilities,
    authReadGuidance,
    advanced,
    disabled,
    filesDisabled,
    resolveEffectiveFileTransfer,
  } = ctx;

  // 6. interact — policy-gated interaction with single-use operator approval workflow
  catalog.set("interact", server.registerTool(
    "interact",
    {
      title: "Interact",
      description:
        INTERACT_GUIDANCE + " Use async=true for capture_download when file staging is enabled.",
      inputSchema: InteractToolInputShape,
    },
    async (args) => {
      const normalizedType = normalizeInteractType(args.type);
      const startedAtMs = Date.now();
      try {
        assertProfileVisible(args.profileId, false);

        if (normalizedType === "evaluate" && !advanced()) {
          throw disabled("Page JavaScript evaluation");
        }

        if (
          normalizedType === "upload_file" ||
          normalizedType === "capture_download" ||
          normalizedType === "cleanup_staged_file" ||
          normalizedType === "print_to_pdf"
        ) {
          const { profile } = assertProfileVisible(args.profileId, true);
          if (!resolveEffectiveFileTransfer(profile).enabled) throw filesDisabled();
        }
        if (
          args.ref &&
          (args.selector || ["dialog", "cleanup_staged_file", "print_to_pdf", "fill_form", "evaluate"].includes(normalizedType))
        ) {
          throw new HansonError("VALIDATION_ERROR","Use a ref instead of a selector for a targeted action.");
        }
        const selector = args.ref ?? args.selector?.trim() ?? "";
        const hasCoords = args.x !== undefined && args.y !== undefined;
        const hasText = Boolean(args.text && args.text.trim().length > 0);
        if (normalizedType === "request_form_input") {
          const formRuntime = browser as FormInputCapableRuntime;
          if (args.clearChallengeId && (!Array.isArray(args.formFields) || args.formFields.length === 0)) {
            if (typeof formRuntime.clearFormInput !== "function") {
              throw new HansonError("INTERNAL_ERROR", "Complete Form handoff is unavailable on this runtime");
            }
            const cleared = formRuntime.clearFormInput(clientId, args.clearChallengeId);
            if (cleared.cleared) onPendingRequestCreated?.();
            return jsonTextResult(cleared);
          }
          const pausedRecovery = store.recovery?.state(args.profileId);
          if (pausedRecovery?.paused) {
            throw new HansonError(
              "PROFILE_PAUSED",
              `Profile "${args.profileId}" is paused for operator takeover.`,
              { resumeUrl: portalUrl("takeover", args.profileId) },
            );
          }
          if (!Array.isArray(args.formFields) || args.formFields.length === 0) {
            throw new HansonError(
              "VALIDATION_ERROR",
              'Action "request_form_input" requires a non-empty formFields array (1..20 items with @e... refs), or clearChallengeId to clear an existing card.',
            );
          }
          if (typeof formRuntime.requestFormInput !== "function") {
            throw new HansonError("INTERNAL_ERROR", "Complete Form handoff is unavailable on this runtime");
          }
          const created = await formRuntime.requestFormInput(clientId, args.profileId, {
            ...(args.tabId ? { tabId: args.tabId } : {}),
            fields: args.formFields,
            title: args.title,
            description: args.description,
            saveToVaultEligible: args.saveToVaultEligible,
            ...(args.replaceChallengeId ? { replaceChallengeId: args.replaceChallengeId } : {}),
            dashboardBaseUrl,
          });
          store.appendAudit({
            clientId,
            profileId: args.profileId,
            action: "mcp.interact.request_form_input",
            origin: created.origin,
            decision: "pending_approval",
            reasonCode: "COMPLETE_FORM_REQUIRED",
          });
          onPendingRequestCreated?.();
          return jsonTextResult({
            ...created,
            escalation: classifyEscalationTier({ hasFormFields: true }),
            portalUrl: portalUrl("challenge", created.challengeId),
          });
        }
        const selectorOptional = [
          "wait",
          "scroll",
          "wheel",
          "dialog",
          "cleanup_staged_file",
          "press",
          "copy",
          "paste",
          "print_to_pdf",
          "fill_form",
          "evaluate",
          "request_form_input",
        ].includes(normalizedType);
        const allowsPointerOrTextFallback = [
          "click",
          "double_click",
          "hover",
          "right_click",
          "drag",
          "copy",
          "paste",
          "check",
          "uncheck",
        ].includes(normalizedType);
        if (
          !selectorOptional &&
          selector.length === 0 &&
          !(allowsPointerOrTextFallback && (hasCoords || hasText))
        ) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Action "${normalizedType}" requires a non-empty ref/selector, (x, y) coordinates, or text fallback`
          );
        }

        const action: InteractAction = {
          ...(args.tabId ? { tabId: args.tabId } : {}),
          type: normalizedType,
          selector,
          x: args.x,
          y: args.y,
          toX: args.toX,
          toY: args.toY,
          toRef: args.toRef,
          toSelector: args.toSelector,
          toText: args.toText,
          text: args.text,
          textGone: args.textGone,
          url: args.url,
          timeMs: args.timeMs,
          waitState: args.waitState,
          fields: args.fields,
          modifiers: args.modifiers,
          promptText: args.promptText,
          expression: args.expression,
          button: args.button,
          steps: args.steps,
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
          containerRef: args.containerRef,
          containerSelector: args.containerSelector,
          direction: args.direction,
          deltaY: args.deltaY,
          deltaX: args.deltaX,
          redact: args.redact,
          settleMs: args.settleMs,
          returnSnapshot: args.returnSnapshot,
        };

        // Operator takeover pause blocks writes; interrupted-write UNKNOWN_OUTCOME is advisory only
        // so agents can inspect live page state and proceed under normal Submit & delete governance.
        const pausedRecovery = store.recovery?.state(args.profileId);
        if (pausedRecovery?.paused) {
          const pausedHandoffId = activeTakeoverHandoffId(args.profileId, pausedRecovery.origin);
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${args.profileId}" is paused for operator takeover. Complete sign-in in the Control Portal or run \`hansonhub profile resume ${args.profileId}\`.`,
            {
              resumeUrl: pausedHandoffId
                ? observedTakeoverUrl(args.profileId, pausedHandoffId)
                : portalUrl("takeover", args.profileId),
            },
          );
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

          const challengeGuidance = result.activeChallenge
            ? {
                ...authReadGuidance(args.profileId, result.origin, "needs_reauth", result.activeChallenge,
                  true, undefined, undefined, { tabId: result.tabId ?? args.tabId, popupIndex: args.popupIndex }),
                escalation: classifyEscalationTier({ activeChallengeKind: result.activeChallenge.kind }),
                takeoverUrl: observedTakeoverUrl(args.profileId, result.takeoverHandoffId),
              }
            : result.takeoverHandoffId
              ? {
                  takeoverUrl: observedTakeoverUrl(args.profileId, result.takeoverHandoffId),
                  escalation: classifyEscalationTier({
                    isComplexInteraction: normalizedType === "drag",
                  }),
                  recommended_next_steps: [
                    "A sign-in popup is open on this tab. Prefer Tier 1 request_verification for 2FA/push/QR or Tier 2 interact(type='request_form_input') for multi-field sensitive forms; reserve takeoverUrl (Tier 3) strictly for CAPTCHAs, passkeys, stale selectors, or explicit user takeover.",
                  ],
                }
              : {};
          const interactProfile = store.getProfile(args.profileId);
          const fileInteractGuidance =
            !result.activeChallenge &&
            interactProfile &&
            (action.type === "capture_download" || action.type === "upload_file")
              ? (() => {
                  const ft = resolveEffectiveFileTransfer(interactProfile, result.origin);
                  const stage =
                    action.type === "upload_file"
                      ? ("upload_completed" as const)
                      : result.downloadId
                        ? ("capture_started" as const)
                        : ("capture_completed" as const);
                  return {
                    fileHint: {
                      enabled: ft.enabled,
                      maxFileBytes: ft.maxFileBytes,
                      asyncCaptureRecommended: true as const,
                      destinationsConfigured: ft.destinationsConfigured,
                      localOnly: true as const,
                    },
                    recommended_next_steps: fileTransferSteps({
                      stage,
                      destinationsConfigured: ft.destinationsConfigured,
                      supportsTakeover: nodeCapabilities(true).supportsTakeover,
                      delivery: result.downloadReceipt?.delivery,
                    }),
                  };
                })()
              : {};
          type CompactFileInteractPayload = typeof result &
            typeof challengeGuidance & {
              fileHint?: {
                enabled: boolean;
                maxFileBytes: number | null;
                asyncCaptureRecommended: true;
                destinationsConfigured: boolean;
                localOnly: true;
              };
              recommended_next_steps?: string[];
              truncated?: true;
            };
          const isFileTransferAction =
            action.type === "capture_download" ||
            action.type === "upload_file" ||
            action.type === "cleanup_staged_file";
          const appliedSettleMs =
            !isFileTransferAction && typeof args.settleMs === "number" && args.settleMs > 0
              ? args.settleMs
              : 0;
          if (appliedSettleMs > 0) {
            await abortableSleep(appliedSettleMs);
          }
          let postActionSnapshot: InteractSnapshotSummary | undefined;
          if (
            !isFileTransferAction &&
            args.returnSnapshot === true &&
            !mcpRequestSignal.getStore()?.aborted &&
            !store.recovery?.state(args.profileId).paused
          ) {
            try {
              assertProfileVisible(args.profileId, true);
              const snap = await browser.readPage(clientId, args.profileId, {
                tabId: result.tabId ?? args.tabId,
                popupIndex: args.popupIndex,
                includeSnapshot: false,
                maxTextChars: 3_000,
              });
              if (policy.evaluateNavigation(clientId, args.profileId, snap.url).allowed) {
                const boundedSnapText = truncateText(snap.text, 3_000);
                const tabId = snap.tabId ?? result.tabId ?? args.tabId;
                const openPopups = tabId ? snap.openPopups?.filter((popup) =>
                  popup.index >= 0 && popup.index <= 16 &&
                  policy.evaluateNavigation(clientId, args.profileId, popup.origin).allowed
                ).slice(0, 5).map((popup) => ({
                  tabId,
                  popupIndex: popup.index,
                  origin: popup.origin,
                })) : undefined;
                postActionSnapshot = {
                  url: snap.url,
                  origin: snap.origin,
                  title: snap.title,
                  authStatus: snap.authStatus,
                  ...(snap.classification ? { classification: snap.classification } : {}),
                  ...(snap.refs ? { refs: snap.refs } : {}),
                  ...(openPopups?.length ? { openPopups } : {}),
                  text: boundedSnapText.text,
                  truncated: snap.truncated || boundedSnapText.truncated,
                  ...(snap.activeDialog ? { activeDialog: snap.activeDialog } : {}),
                  ...(snap.recentConsoleErrors ? { recentConsoleErrors: snap.recentConsoleErrors } : {}),
                  ...(snap.challengeDetected ? { challengeDetected: true } : {}),
                  ...(snap.untrustedContentNotice
                    ? { untrustedContentNotice: snap.untrustedContentNotice }
                    : {}),
                };
              }
            } catch {
              // Best-effort snapshot must never fail an already-executed interaction.
            }
          }
          const interactDurationMs = Date.now() - startedAtMs;
          const intentionalWaitMs =
            appliedSettleMs +
            (action.type === "wait" && typeof args.timeMs === "number" && args.timeMs > 0
              ? args.timeMs
              : 0);
          if (interactDurationMs - intentionalWaitMs >= SLOW_MCP_TOOL_WARN_MS) {
            logDaemonEvent(homeDir, {
              level: "warn",
              event: "mcp.tool.slow",
              action: `mcp.interact.${action.type}`,
              profileId: args.profileId,
              durationMs: interactDurationMs,
            });
          }

          const finalPayload: CompactFileInteractPayload = {
            ...result,
            ...challengeGuidance,
            ...fileInteractGuidance,
            ...(postActionSnapshot ? { snapshot: postActionSnapshot } : {}),
          };
          if (action.type === "capture_download" || action.type === "upload_file") {
            // Guarantee the FULL serialized MCP CallToolResult envelope (including JSON-escaped inner text
            // and heavily escaped fields like dialogReceipt/approvalId/filename) ALWAYS stays <= 4096 bytes.
            const MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES = 4096;
            const serializedEnvelopeLen = (obj: object) =>
              Buffer.byteLength(JSON.stringify(jsonTextResult(obj, false)), "utf8");

            if (serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES) {
              if (finalPayload.url.length > 256) {
                finalPayload.url = `${finalPayload.url.slice(0, 253)}...`;
              }
              if (finalPayload.openPopups && serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES) {
                delete finalPayload.openPopups;
              }
              if (finalPayload.uploadReceipt) {
                const compactUploadReceipt = {
                  ...finalPayload.uploadReceipt,
                  files: [...finalPayload.uploadReceipt.files],
                  totalFiles:
                    finalPayload.uploadReceipt.totalFiles ?? finalPayload.uploadReceipt.files.length,
                  totalBytes:
                    finalPayload.uploadReceipt.totalBytes ??
                    finalPayload.uploadReceipt.files.reduce((sum, item) => sum + item.bytes, 0),
                };
                finalPayload.uploadReceipt = compactUploadReceipt;
                while (
                  compactUploadReceipt.files.length > 0 &&
                  serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
                ) {
                  compactUploadReceipt.files.pop();
                  compactUploadReceipt.truncated = true;
                }
              }
              if (
                finalPayload.recommended_next_steps &&
                serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
              ) {
                finalPayload.recommended_next_steps = finalPayload.recommended_next_steps.slice(0, 2);
              }
              if (
                finalPayload.recommended_next_steps &&
                serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
              ) {
                delete finalPayload.recommended_next_steps;
              }
              if (
                finalPayload.fileHint &&
                serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
              ) {
                delete finalPayload.fileHint;
              }
              if (
                finalPayload.dialogReceipt &&
                serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
              ) {
                delete finalPayload.dialogReceipt;
              }
              if (
                finalPayload.message.length > 160 &&
                serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES
              ) {
                finalPayload.message = `${finalPayload.message.slice(0, 157)}...`;
              }
              // Hard final fallback: mathematically guarantees <= 4096 bytes even under adversarial escaping.
              if (serializedEnvelopeLen(finalPayload) > MAX_COMPACT_MCP_FILE_PAYLOAD_BYTES) {
                const minimal: CompactFileInteractPayload = {
                  executed: finalPayload.executed,
                  status: finalPayload.status,
                  url: finalPayload.url.slice(0, 256),
                  origin: finalPayload.origin.slice(0, 256),
                  reasonCode: finalPayload.reasonCode.slice(0, 64),
                  message: "File transfer completed (compact receipt).",
                  truncated: true,
                  ...(finalPayload.downloadId ? { downloadId: finalPayload.downloadId } : {}),
                  ...(result.uploadReceipt
                    ? {
                        uploadReceipt: {
                          files: [],
                          totalFiles: result.uploadReceipt.totalFiles ?? result.uploadReceipt.files.length,
                          totalBytes: result.uploadReceipt.totalBytes,
                          truncated: true,
                          method: result.uploadReceipt.method,
                        },
                      }
                    : {}),
                  ...(result.downloadReceipt
                    ? {
                        downloadReceipt: {
                          filename: result.downloadReceipt.filename.slice(0, 64),
                          bytes: result.downloadReceipt.bytes,
                          sha256: result.downloadReceipt.sha256,
                          stagingRelativePath: result.downloadReceipt.stagingRelativePath.slice(0, 128),
                          ...(result.downloadReceipt.delivery
                            ? {
                                delivery: {
                                  provider: result.downloadReceipt.delivery.provider,
                                  name: result.downloadReceipt.delivery.name.slice(0, 64),
                                  verified: result.downloadReceipt.delivery.verified,
                                },
                              }
                            : {}),
                        },
                      }
                    : {}),
                };
                return jsonTextResult(minimal, false);
              }
            }
          }
          return jsonTextResult(finalPayload, false);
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

          const approvalSteps = frictionSteps("APPROVAL_REQUIRED", result.reasonCode);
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
              ...(approvalSteps ? { recommended_next_steps: approvalSteps } : {}),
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
          portalUrl: approvalLink ?? observedTakeoverUrl(args.profileId),
          store,
          clientId,
          profileId: args.profileId,
          action: `mcp.interact.${normalizedType}`,
          origin: null,
        });
      }
    }
  ));
}
