import { z } from "zod";
import { clearVaultPluginRequests } from "../../browser/vault-plugin-proposals";
import {
  ApprovalStatusSchema,
  HansonError,
  ResetGuestDataInputSchema,
  type ApprovalStatus,
} from "../../contracts/index.ts";
import { baseSecurityHeaders, jsonResponse, readJsonBody } from "../http.ts";
import {
  ensureProfileBrowserStopped,
  parseInput,
  removeProfileUserDataDirSafe,
  safeDecodePathParam,
  type AdminRouteContext,
} from "./shared.ts";

const PrivacySettingsUpdateInputSchema = z
  .object({
    telemetryEnabled: z.boolean().optional(),
    keepAwake: z.boolean().optional(),
  })
  .refine(
    (val) => val.telemetryEnabled !== undefined || val.keepAwake !== undefined,
    "At least one setting (telemetryEnabled or keepAwake) must be provided",
  );

export async function handleApprovalsAndPrivacyRoutes(
  ctx: AdminRouteContext,
  request: Request,
  url: URL,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { homeDir, store, browser, lifecycleGate, notifyChange, options } = ctx;
  const { onKeepAwakeChange } = options;

  // --- Approvals ---
  if (pathname === "/api/approvals" && method === "GET") {
    const statusParam = url.searchParams.get("status")?.trim();
    let status: ApprovalStatus | undefined;
    if (statusParam) {
      status = parseInput(ApprovalStatusSchema, statusParam);
    }
    const clientId = url.searchParams.get("clientId")?.trim() || undefined;
    const approvals = store.listApprovals({ status, clientId });
    return jsonResponse({ approvals });
  }

  // Lazy on-demand Review screenshot for a pending Ask approval (zero background capture).
  const approvalReviewShotMatch = /^\/api\/approvals\/([^/]+)\/review-screenshot$/.exec(pathname);
  if (approvalReviewShotMatch && method === "GET") {
    const approvalId = safeDecodePathParam(approvalReviewShotMatch[1], "approvalId").trim();
    if (!approvalId) {
      throw new HansonError("VALIDATION_ERROR", "Approval ID is required");
    }
    const existing = store.getApproval(approvalId);
    if (!existing) {
      throw new HansonError("APPROVAL_INVALID", `Approval "${approvalId}" not found`);
    }
    const expired =
      Number.isFinite(Date.parse(existing.expiresAt)) && Date.parse(existing.expiresAt) <= Date.now();
    if (existing.status !== "pending" || expired) {
      throw new HansonError(
        "APPROVAL_INVALID",
        "Review screenshot is only available for active pending approvals",
      );
    }
    if (!browser.captureApprovalReviewScreenshot) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Review screenshot capture is unavailable");
    }
    const screenshot = await browser.captureApprovalReviewScreenshot(
      existing.clientId,
      existing.profileId,
      existing.origin,
      existing.id,
    );
    store.appendAudit({
      clientId: existing.clientId,
      profileId: existing.profileId,
      action: "admin.approval.review_screenshot",
      origin: screenshot.origin,
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse({ ...screenshot, screenshot }, 200);
  }

  const approvalDecisionMatch = /^\/api\/approvals\/([^/]+)\/(approve|deny|remember)$/.exec(
    pathname,
  );
  if (approvalDecisionMatch && method === "POST") {
    const approvalId = safeDecodePathParam(approvalDecisionMatch[1], "approvalId").trim();
    const decisionAction = approvalDecisionMatch[2];
    if (!approvalId) {
      throw new HansonError("VALIDATION_ERROR", "Approval ID is required");
    }

    const existing = store.getApproval(approvalId);
    if (!existing) {
      throw new HansonError("APPROVAL_INVALID", `Approval "${approvalId}" not found`);
    }

    const nextStatus = decisionAction === "deny" ? "denied" : "approved";
    const updated =
      decisionAction === "remember" && store.rememberWorkflow
        ? store.rememberWorkflow(approvalId)
        : store.decideApproval(approvalId, nextStatus);

    store.appendAudit({
      clientId: updated.clientId,
      profileId: updated.profileId,
      action: `admin.approval.${decisionAction}`,
      origin: updated.origin,
      decision: nextStatus === "approved" ? "allow" : "deny",
      reasonCode: nextStatus.toUpperCase(),
    });
    notifyChange("approval");

    return jsonResponse({ approval: updated });
  }

  // --- Data & Privacy ---
  if (pathname === "/api/privacy/audit" && method === "GET") {
    const beforeTsRaw = url.searchParams.get("beforeTs")?.trim() ?? "";
    const beforeIdRaw = url.searchParams.get("beforeId")?.trim() ?? "";
    const decisionRaw = url.searchParams.get("decision")?.trim().toLowerCase() ?? "";
    const limitRaw = url.searchParams.get("limit");

    let limit = beforeTsRaw ? 50 : 100;
    if (limitRaw !== null && limitRaw.trim().length > 0) {
      const parsedLimit = Number(limitRaw);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
        throw new HansonError("VALIDATION_ERROR", "limit must be an integer between 1 and 500");
      }
      limit = parsedLimit;
    }

    if (beforeIdRaw && !beforeTsRaw) {
      throw new HansonError("VALIDATION_ERROR", "beforeId requires beforeTs");
    }
    if (beforeTsRaw) {
      if (beforeTsRaw.length > 64 || !Number.isFinite(Date.parse(beforeTsRaw))) {
        throw new HansonError("VALIDATION_ERROR", "beforeTs must be a valid ISO timestamp");
      }
    }
    if (beforeIdRaw && beforeIdRaw.length > 128) {
      throw new HansonError("VALIDATION_ERROR", "beforeId is too long");
    }

    let decision: "all" | "allowed" | "pending" | "blocked" | undefined;
    if (decisionRaw) {
      if (
        decisionRaw !== "all" &&
        decisionRaw !== "allowed" &&
        decisionRaw !== "pending" &&
        decisionRaw !== "blocked"
      ) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "decision must be one of all, allowed, pending, or blocked",
        );
      }
      decision = decisionRaw;
    }

    if (typeof store.listAuditPage === "function") {
      return jsonResponse(
        store.listAuditPage({
          limit,
          ...(beforeTsRaw ? { beforeTs: beforeTsRaw } : {}),
          ...(beforeIdRaw ? { beforeId: beforeIdRaw } : {}),
          ...(decision ? { decision } : {}),
        }),
      );
    }

    const auditLogs = store.listAudit(limit);
    return jsonResponse({
      auditLogs,
      nextCursor: null,
      hasMore: false,
    });
  }

  if (pathname === "/api/privacy/settings" && method === "GET") {
    return jsonResponse({ settings: store.getSettings() });
  }

  if (pathname === "/api/privacy/settings" && method === "PATCH") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(PrivacySettingsUpdateInputSchema, rawBody);

    if (parsed.telemetryEnabled !== undefined) {
      const updated = store.setTelemetryEnabled(parsed.telemetryEnabled);
      store.appendAudit({
        action: "admin.privacy.telemetry_update",
        decision: "allow",
        reasonCode: updated.telemetryEnabled ? "TELEMETRY_ENABLED" : "TELEMETRY_DISABLED",
      });
    }

    if (parsed.keepAwake !== undefined) {
      const updated = store.setKeepAwake(parsed.keepAwake);
      onKeepAwakeChange?.();
      store.appendAudit({
        action: "admin.privacy.keep_awake_update",
        decision: "allow",
        reasonCode: updated.keepAwake ? "KEEP_AWAKE_ENABLED" : "KEEP_AWAKE_DISABLED",
      });
    }

    return jsonResponse({ settings: store.getSettings() });
  }

  if (pathname === "/api/privacy/export" && method === "GET") {
    const exportData = store.exportPrivacyData(homeDir);
    store.appendAudit({
      action: "admin.privacy.export",
      decision: "allow",
      reasonCode: "OK",
    });

    const headers = baseSecurityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="hansonhub-privacy-export.json"',
      "Cache-Control": "no-store",
    });
    return new Response(JSON.stringify(exportData, null, 2), { status: 200, headers });
  }

  if (pathname === "/api/privacy/reset" && method === "POST") {
    const rawBody = await readJsonBody(request);
    parseInput(ResetGuestDataInputSchema, rawBody);

    return await lifecycleGate.runGlobal(async () => {
      // Confirm all profile browsers are stopped and wipe every profile directory before
      // resetting SQLite so an unconfirmed shutdown or locked directory fails with 500.
      const existingProfiles = store.listProfiles();
      const unmanagedIds = new Set(
        existingProfiles.filter((profile) => profile.unmanaged === true).map((p) => p.id),
      );
      const activeIds = await browser.listActiveProfileIds();
      const idsToStop = Array.from(
        new Set([
          ...activeIds.filter((id) => !unmanagedIds.has(id)),
          ...existingProfiles
            .filter((profile) => profile.unmanaged !== true)
            .map((profile) => profile.id),
        ]),
      );
      await Promise.all(idsToStop.map((id) => ensureProfileBrowserStopped(browser, id)));
      await browser.detachAll().catch(() => {});

      for (const profile of existingProfiles) {
        // Never delete external userDataDir directories for unmanaged attached profiles.
        if (profile.unmanaged === true) {
          continue;
        }
        removeProfileUserDataDirSafe(profile.userDataDir, homeDir);
      }

      browser.clearBlockedOrigins?.();
      store.resetGuestData();
      clearVaultPluginRequests(homeDir);
      onKeepAwakeChange?.();
      return jsonResponse({ ok: true, reset: true });
    });
  }

  return null;
}
