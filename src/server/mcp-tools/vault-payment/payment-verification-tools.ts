import { z } from "zod";
import { listPaymentMethods } from "../../../browser/credential-provider";
import {
  RequestVerificationInputSchema,
  type RequestVerificationInput,
  type RequestVerificationResult,
} from "@hansonhub/contracts/agent-secrets";
import {
  HansonError,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
  type AuditDecision,
} from "../../../contracts/index.ts";
import {
  jsonTextResult,
  safeOriginFromUrl,
  type McpToolRegistrationContext,
} from "../shared";

interface VerificationCapableRuntime {
  requestVerification?(
    clientId: string,
    profileId: string,
    input: Omit<RequestVerificationInput, "profileId">,
    options?: { dashboardBaseUrl?: string },
  ): Promise<RequestVerificationResult>;
}

export function registerPaymentVerificationTools(ctx: McpToolRegistrationContext): void {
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
    cloudEnabled,
    hostedPortal,
    portalUrl,
    assertProfileVisible,
  } = ctx;

  // Origin-bound Agent Payments tools use the scoped Payments control.
  catalog.set("list_payment_methods", server.registerTool(
    "list_payment_methods",
    {
      title: "List Payment Methods",
      description:
        "List non-secret masked payment descriptors (brand, last4, expiry, label) from enabled local payment bridges, including scoped custom bridges. Never returns card numbers or CVVs. Respects the Payments control.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        includeFolderKeys: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(1000).optional(),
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
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Origin is not authorized for payment lookup", {
            origin,
            reasonCode: navDecision.reasonCode,
          });
        }
        const paymentDecision = policy.evaluateAgentPayments?.(clientId, profile.id, origin);
        if (paymentDecision?.mode === "block") {
          store.appendAudit({
            clientId,
            profileId: profile.id,
            action: "mcp.list_payment_methods",
            origin,
            decision: "deny",
            reasonCode: paymentDecision.reasonCode,
          });
          return jsonTextResult({ profile: profile.id, origin, methods: [], blocked: true });
        }
        const paymentControls = store.controls?.read().controls.payments;
        const methods = homeDir
          ? await listPaymentMethods(homeDir, paymentControls, undefined, { clientId, profileId: profile.id, origin })
          : [];

        // Revalidate policy after async local CLI discovery before returning metadata.
        assertProfileVisible(profile.id, true);
        if (
          !policy.evaluateNavigation(clientId, profile.id, origin).allowed ||
          policy.evaluateAgentPayments?.(clientId, profile.id, origin)?.mode === "block"
        ) {
          throw new HansonError("FORBIDDEN", "Payment descriptor access changed during discovery.");
        }
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.list_payment_methods",
          origin,
          decision: "allow",
          reasonCode: "OK",
        });
        return jsonTextResult({
          profile: profile.id,
          origin,
          methods,
          guidance:
            methods.length > 0
              ? "Pass the chosen payment_handle to fill_payment_method. Governed by your Payments control (Ask confirms in Portal, Allow fills checkout fields blindly) and never clicks Pay."
              : "No enabled payment cards found on this device. Unlock Bitwarden/1Password locally or complete checkout via Take Over.",
        });
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: profileId || null,
          action: "mcp.list_payment_methods",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  ));

  catalog.set("fill_payment_method", server.registerTool(
    "fill_payment_method",
    {
      title: "Fill Payment Method",
      description:
        "Blindly fill a local payment card (or hand off to Stripe Link) on an approved HTTPS checkout origin (supports optional tabId). Governed strictly by your Payments control (Ask confirms in Portal; Allow fills directly). NEVER returns card numbers or CVVs and NEVER clicks Pay / Place order.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        tabId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        payment_handle: z.string().trim().min(1).max(128),
        challenge_id: z.string().trim().min(1).max(128).optional(),
        amount_hint: z.string().trim().min(1).max(40).optional(),
        merchant_hint: z.string().trim().min(1).max(80).optional(),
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
        if (!browser.fillPaymentMethod) {
          throw new HansonError("INTERNAL_ERROR", "Blind payment fill is unavailable on this runtime");
        }
        const effectivePortalBase = cloudEnabled() ? hostedPortal() : dashboardBaseUrl;
        const result = await browser.fillPaymentMethod(
          clientId,
          profile.id,
          origin,
          args.payment_handle,
          {
            ...(args.tabId ? { tabId: args.tabId } : {}),
            challengeId: args.challenge_id,
            amountHint: args.amount_hint,
            merchantHint: args.merchant_hint,
            dashboardBaseUrl: effectivePortalBase,
          },
        );
        const decision: AuditDecision =
          result.status === "payment_filled"
            ? "allow"
            : result.status === "blocked"
              ? "deny"
              : "pending_approval";
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.fill_payment_method",
          origin,
          decision,
          reasonCode: result.status.toUpperCase(),
        });
        if (result.challenge_id) {
          onPendingRequestCreated?.();
        }
        return jsonTextResult({
          ...result,
          takeoverUrl: result.takeover_url,
        });
      } catch (err) {
        return handleToolError({
          err,
          portalUrl: portalUrl("takeover", profileId || undefined),
          store,
          clientId,
          profileId: profileId || null,
          action: "mcp.fill_payment_method",
          origin: safeOriginFromUrl(typeof args.origin === "string" ? args.origin : null),
        });
      }
    }
  ));

  // Tier 1 standalone `request_verification` MCP tool (otp | phone_push | qr_link | qr_opaque).
  catalog.set("request_verification", server.registerTool(
    "request_verification",
    {
      title: "Request Verification",
      description:
        "Tier 1 escalation: proactively request a structured verification challenge (otp, phone_push, qr_link, qr_opaque) instead of jumping to Take Over. OTP prompts are strictly portal_only with E2EE key advertising; non-sensitive prompts (phone_push, qr_link, qr_opaque) default to dual-surface sync (first answer wins). Never returns secrets.",
      inputSchema: RequestVerificationInputSchema.shape,
    },
    async (args) => {
      try {
        const { profile } = assertProfileVisible(args.profileId, false);
        const verificationRuntime = browser as VerificationCapableRuntime;
        if (typeof verificationRuntime.requestVerification !== "function") {
          throw new HansonError("INTERNAL_ERROR", "Standalone verification requests are unavailable on this runtime");
        }
        const effectivePortalBase = cloudEnabled() ? hostedPortal() : dashboardBaseUrl;
        const { profileId: _omitProfileId, ...rest } = args;
        const result = await verificationRuntime.requestVerification(clientId, profile.id, rest, {
          dashboardBaseUrl: effectivePortalBase,
        });
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: `mcp.request_verification.${args.kind}`,
          origin: safeOriginFromUrl(args.origin ?? null),
          decision: "pending_approval",
          reasonCode: result.status.toUpperCase(),
        });
        onPendingRequestCreated?.();
        return jsonTextResult({
          ...result,
          escalation: {
            tier: 1 as const,
            tool: "request_verification" as const,
            deliverySurface: result.deliverySurface,
          },
          portalUrl: result.portalUrl ?? portalUrl("takeover", profile.id),
        });
      } catch (err) {
        return handleToolError({
          err,
          portalUrl: portalUrl("takeover", args.profileId || undefined),
          store,
          clientId,
          profileId: args.profileId || null,
          action: "mcp.request_verification",
          origin: safeOriginFromUrl(args.origin ?? null),
        });
      }
    }
  ));
}
