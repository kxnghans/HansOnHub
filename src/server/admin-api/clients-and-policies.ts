import { z } from "zod";
import {
  ApplyCompanionPresetInputSchema,
  COMPANION_ORIGIN_PRESETS,
  CanonicalPermissionTierSchema,
  CreateClientInputSchema,
  GrantPolicyInputSchema,
  HansonError,
  PatchPolicyByIdInputSchema,
  ProposalStatusSchema,
  RequestPolicyChangeInputSchema,
  RequestSettingChangeInputSchema,
  RevokePolicyInputSchema,
  SafeIdentifierSchema,
  UpdateClientScopeInputSchema,
  UpdateDefaultActionRulesInputSchema,
  UpdatePolicyTierInputSchema,
  UpsertPolicyCascadeRuleInputSchema,
  getCompanionPresetById,
} from "../../contracts/index.ts";
import { jsonResponse, readJsonBody } from "../http.ts";
import { parseInput, safeDecodePathParam, type AdminRouteContext } from "./shared.ts";

const ReviewedSiteSchema = GrantPolicyInputSchema.pick({ origin: true, actionRules: true })
  .extend({
    targets: z.array(GrantPolicyInputSchema.pick({ clientId: true, profileId: true })).min(1).max(1000),
    interactMode: z.enum(["deny", "approve"]),
  })
  .refine((v) => Object.values(v.actionRules ?? {}).every((rule) => rule === "block"));

const ConvertPolicyScopeInputSchema = z.object({
  profileId: SafeIdentifierSchema,
  fromOrigin: z.string().trim().min(1).max(320),
  toOrigin: z.string().trim().min(1).max(320),
  clientIds: z.array(SafeIdentifierSchema).max(64).optional(),
});

const PolicyProposalDecisionInputSchema = z.object({
  grantedTier: CanonicalPermissionTierSchema.optional(),
});

export async function handleClientsAndPoliciesRoutes(
  ctx: AdminRouteContext,
  request: Request,
  url: URL,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { store, browser, notifyChange, options } = ctx;
  const { onKeepAwakeChange } = options;

  /** Revoke a policy by ID and audit it; shared by the path-param and query-param routes. */
  const revokePolicyByIdAudited = (policyId: string): Response => {
    const existingPolicy = store
      .listPolicies({ activeOnly: false })
      .find((item) => item.id === policyId);

    if (!store.revokePolicyById(policyId)) {
      throw new HansonError("POLICY_NOT_FOUND", `Policy "${policyId}" not found`);
    }

    store.appendAudit({
      clientId: existingPolicy?.clientId ?? null,
      profileId: existingPolicy?.profileId ?? null,
      origin: existingPolicy?.origin ?? null,
      action: "admin.policy.revoke",
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ revoked: true, policyId });
  };

  // --- Clients ---
  if (pathname === "/api/clients" && method === "GET") {
    return jsonResponse({ clients: store.listClients() });
  }

  if (pathname === "/api/clients" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(CreateClientInputSchema, rawBody);
    const created = store.createClient(parsed.name, parsed.scopeMode);

    store.appendAudit({
      clientId: created.client.id,
      action: "admin.client.create",
      decision: "allow",
      reasonCode: "OK",
    });

    // Plaintext bearer token is returned ONCE here and never stored or retrievable again.
    return jsonResponse(created, 201);
  }

  const clientActionMatch = /^\/api\/clients\/([^/]+)\/(rotate|scope|revoke)$/.exec(pathname);
  if (clientActionMatch && method === "POST") {
    const clientId = safeDecodePathParam(clientActionMatch[1], "clientId").trim();
    const clientAction = clientActionMatch[2];
    if (!clientId) {
      throw new HansonError("VALIDATION_ERROR", "Client ID is required");
    }

    if (clientAction === "revoke") {
      const revoked = store.revokeClient(clientId);
      if (!revoked) {
        throw new HansonError("CLIENT_NOT_FOUND", `Client "${clientId}" not found`);
      }
      browser.clearBlockedOrigins?.({ clientId });
      browser.revokeClientAuthChallenges?.(clientId);
      store.appendAudit({
        clientId,
        action: "admin.client.revoke",
        decision: "allow",
        reasonCode: "OK",
      });
      return jsonResponse({ revoked: true, clientId });
    }

    if (clientAction === "rotate") {
      const rotated = store.rotateClientToken(clientId);
      store.appendAudit({
        clientId,
        action: "admin.client.rotate",
        decision: "allow",
        reasonCode: "OK",
      });
      // Fresh one-time bearer token is returned ONCE here; prior policies remain intact.
      return jsonResponse(rotated, 200);
    }

    if (clientAction === "scope") {
      const rawBody = await readJsonBody(request);
      const parsed = parseInput(UpdateClientScopeInputSchema, rawBody);
      const updated = store.setClientScope(clientId, parsed.scopeMode);

      store.appendAudit({
        clientId,
        action: "admin.client.scope",
        decision: "allow",
        reasonCode: parsed.scopeMode.toUpperCase(),
      });

      return jsonResponse({ client: updated });
    }
  }

  const clientIdMatch = /^\/api\/clients\/([^/]+)$/.exec(pathname);
  if (clientIdMatch && method === "DELETE") {
    const clientId = safeDecodePathParam(clientIdMatch[1], "clientId").trim();
    if (!clientId) {
      throw new HansonError("VALIDATION_ERROR", "Client ID is required");
    }

    const revoked = store.revokeClient(clientId);
    if (!revoked) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client "${clientId}" not found`);
    }

    browser.clearBlockedOrigins?.({ clientId });
    browser.revokeClientAuthChallenges?.(clientId);

    store.appendAudit({
      clientId,
      action: "admin.client.revoke",
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ revoked: true, clientId });
  }

  // --- Companion Presets & Default Action Rules ---
  if (pathname === "/api/companion-presets" && method === "GET") {
    return jsonResponse({ presets: COMPANION_ORIGIN_PRESETS });
  }

  if (pathname === "/api/policies/defaults" && method === "GET") {
    return jsonResponse({ defaultActionRules: store.getDefaultActionRules() });
  }

  if (pathname === "/api/policies/defaults" && method === "PATCH") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(UpdateDefaultActionRulesInputSchema, rawBody);
    const settings = store.setDefaultActionRules(parsed.defaultActionRules);

    store.appendAudit({
      action: "admin.policy.defaults_update",
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({
      defaultActionRules: settings.defaultActionRules ?? {},
      updatedAt: settings.updatedAt,
    });
  }

  if (pathname === "/api/policies/add-site" && method === "POST") {
    const { targets, origin, interactMode, actionRules } = parseInput(
      ReviewedSiteSchema,
      await readJsonBody(request),
    );
    const readAllowed = interactMode !== "deny";
    store.addReviewedSite(
      targets.map((target) => ({ ...target, origin, readAllowed, interactMode, actionRules })),
    );
    if (readAllowed) {
      for (const target of targets) browser.clearBlockedOrigins?.({ ...target, origin });
    }
    return jsonResponse({ inserted: targets.length }, 201);
  }

  if (pathname === "/api/policies/apply-preset" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(ApplyCompanionPresetInputSchema, rawBody);
    const preset = getCompanionPresetById(parsed.presetId);
    if (!preset) {
      throw new HansonError("VALIDATION_ERROR", `Unknown companion preset "${parsed.presetId}"`);
    }

    const clientIds = parsed.clientId ? [parsed.clientId] : [...new Set(parsed.clientIds)];
    for (const id of clientIds) {
      const client = store.getClient(id);
      if (!client || client.revokedAt !== null) {
        throw new HansonError("CLIENT_NOT_FOUND", `Active client "${id}" not found`);
      }
    }

    const profile = store.getProfile(parsed.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
    }

    if (
      preset.takeoverOnly ||
      profile.isProtected ||
      !parsed.readAllowed ||
      parsed.actionRules?.read === "block" ||
      (parsed.companionInteractMode && parsed.companionInteractMode !== "deny")
    ) {
      throw new HansonError(
        "FORBIDDEN",
        "Background presets cannot grant interaction or bypass Take over.",
      );
    }
    const applied = store.applyPolicyPreset(
      clientIds.map((clientId) => ({
        clientId,
        profileId: parsed.profileId,
        origin: preset.primaryOrigin,
        readAllowed: true,
        interactMode: parsed.interactMode ?? preset.defaultInteractMode,
        actionRules: parsed.actionRules,
      })),
      preset.id,
    );
    for (const clientId of clientIds) {
      for (const origin of preset.companionOrigins) {
        browser.clearBlockedOrigins?.({ clientId, profileId: parsed.profileId, origin });
      }
      store.appendAudit({
        clientId,
        profileId: parsed.profileId,
        origin: preset.primaryOrigin,
        action: "admin.policy.apply_preset",
        decision: "allow",
        reasonCode: preset.id.toUpperCase(),
      });
    }
    return jsonResponse({ presetId: preset.id, policies: applied }, 201);
  }

  // --- Policies ---
  if (pathname === "/api/policies" && method === "GET") {
    const clientId = url.searchParams.get("clientId")?.trim() || undefined;
    const profileId = url.searchParams.get("profileId")?.trim() || undefined;
    const activeOnlyParam = url.searchParams.get("activeOnly");
    const activeOnly = activeOnlyParam === null ? true : activeOnlyParam !== "false";

    const policies = store.listPolicies({ clientId, profileId, activeOnly });
    return jsonResponse({ policies });
  }

  if (pathname === "/api/policies" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(GrantPolicyInputSchema, rawBody);

    const client = store.getClient(parsed.clientId);
    if (!client || client.revokedAt !== null) {
      throw new HansonError("CLIENT_NOT_FOUND", `Active client "${parsed.clientId}" not found`);
    }

    const profile = store.getProfile(parsed.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
    }

    const policy = store.upsertPolicy({
      clientId: parsed.clientId,
      profileId: parsed.profileId,
      origin: parsed.origin,
      readAllowed: parsed.readAllowed,
      interactMode: parsed.interactMode,
      actionRules: parsed.actionRules,
      expiresAt: parsed.expiresAt ?? null,
    });

    if (parsed.readAllowed) {
      browser.clearBlockedOrigins?.({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
      });
    }

    store.appendAudit({
      clientId: parsed.clientId,
      profileId: parsed.profileId,
      action: "admin.policy.grant",
      origin: parsed.origin,
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ policy }, 201);
  }

  if (pathname === "/api/policies" && method === "PATCH") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(UpdatePolicyTierInputSchema, rawBody);

    const client = store.getClient(parsed.clientId);
    if (!client || client.revokedAt !== null) {
      throw new HansonError("CLIENT_NOT_FOUND", `Active client "${parsed.clientId}" not found`);
    }

    const profile = store.getProfile(parsed.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found`);
    }

    const policy = store.updatePolicyTier({
      clientId: parsed.clientId,
      profileId: parsed.profileId,
      origin: parsed.origin,
      readAllowed: parsed.readAllowed,
      interactMode: parsed.interactMode,
      ...(parsed.actionRules !== undefined ? { actionRules: parsed.actionRules } : {}),
    });

    if (parsed.readAllowed) {
      browser.clearBlockedOrigins?.({
        clientId: parsed.clientId,
        profileId: parsed.profileId,
        origin: parsed.origin,
      });
    }

    store.appendAudit({
      clientId: parsed.clientId,
      profileId: parsed.profileId,
      action: "admin.policy.update_tier",
      origin: parsed.origin,
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ policy }, 200);
  }

  if (pathname === "/api/policies/convert-scope" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(ConvertPolicyScopeInputSchema, rawBody);
    if (!store.convertPolicyScope) {
      throw new HansonError("INTERNAL_ERROR", "Policy scope conversion is unavailable");
    }
    const policies = store.convertPolicyScope({
      profileId: parsed.profileId,
      fromOrigin: parsed.fromOrigin,
      toOrigin: parsed.toOrigin,
      clientIds: parsed.clientIds,
    });
    for (const pol of policies) {
      if (pol.readAllowed) {
        browser.clearBlockedOrigins?.({
          clientId: pol.clientId,
          profileId: pol.profileId,
          origin: pol.origin,
        });
      }
    }
    store.appendAudit({
      profileId: parsed.profileId,
      action: "admin.policy.convert_scope",
      origin: parsed.toOrigin,
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse({ policies }, 200);
  }

  const policyIdMatch = /^\/api\/policies\/([^/]+)$/.exec(pathname);
  if (policyIdMatch && method === "PATCH") {
    const policyId = safeDecodePathParam(policyIdMatch[1], "policyId").trim();
    if (!policyId) {
      throw new HansonError("VALIDATION_ERROR", "Policy ID is required");
    }
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(PatchPolicyByIdInputSchema, rawBody);

    const existing = store.listPolicies({ activeOnly: true }).find((item) => item.id === policyId);
    if (!existing) {
      throw new HansonError("POLICY_NOT_FOUND", `Active policy "${policyId}" not found`);
    }

    const nextReadAllowed = parsed.readAllowed ?? existing.readAllowed;
    const policy = store.updatePolicyTier({
      clientId: existing.clientId,
      profileId: existing.profileId,
      origin: existing.origin,
      readAllowed: nextReadAllowed,
      interactMode: parsed.interactMode,
      ...(parsed.actionRules !== undefined ? { actionRules: parsed.actionRules } : {}),
    });

    if (nextReadAllowed) {
      browser.clearBlockedOrigins?.({
        clientId: existing.clientId,
        profileId: existing.profileId,
        origin: existing.origin,
      });
    }

    store.appendAudit({
      clientId: existing.clientId,
      profileId: existing.profileId,
      action: "admin.policy.update_tier",
      origin: existing.origin,
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ policy }, 200);
  }

  if (policyIdMatch && method === "DELETE") {
    const policyId = safeDecodePathParam(policyIdMatch[1], "policyId").trim();
    if (!policyId) {
      throw new HansonError("VALIDATION_ERROR", "Policy ID is required");
    }
    return revokePolicyByIdAudited(policyId);
  }

  if (pathname === "/api/policies" && method === "DELETE") {
    const policyIdParam = url.searchParams.get("id")?.trim();
    if (policyIdParam) {
      return revokePolicyByIdAudited(policyIdParam);
    }

    const rawBody = await readJsonBody(request, { allowEmpty: true });
    const inputCandidate =
      typeof rawBody === "object" && rawBody !== null && Object.keys(rawBody).length > 0
        ? rawBody
        : {
            clientId: url.searchParams.get("clientId") ?? "",
            profileId: url.searchParams.get("profileId") ?? "",
            origin: url.searchParams.get("origin") ?? "",
          };

    const parsed = parseInput(RevokePolicyInputSchema, inputCandidate);
    const revoked = store.revokePolicy(parsed.clientId, parsed.profileId, parsed.origin);
    if (!revoked) {
      throw new HansonError("POLICY_NOT_FOUND", "Matching active policy not found");
    }

    store.appendAudit({
      clientId: parsed.clientId,
      profileId: parsed.profileId,
      action: "admin.policy.revoke",
      origin: parsed.origin,
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ revoked: true });
  }

  // --- Blocked Companion Origins ---
  if (pathname === "/api/blocked-origins" && method === "GET") {
    const clientId = url.searchParams.get("clientId")?.trim() || undefined;
    const profileId = url.searchParams.get("profileId")?.trim() || undefined;
    const includeTrackers = url.searchParams.get("includeTrackers") === "1";
    const blockedOrigins =
      browser.listBlockedOrigins?.({ clientId, profileId, includeTrackers }) ?? [];
    return jsonResponse({ blockedOrigins });
  }

  if (pathname === "/api/blocked-origins" && method === "DELETE") {
    const clientId = url.searchParams.get("clientId")?.trim() || undefined;
    const profileId = url.searchParams.get("profileId")?.trim() || undefined;
    const origin = url.searchParams.get("origin")?.trim() || undefined;
    browser.clearBlockedOrigins?.({ clientId, profileId, origin });
    return jsonResponse({ cleared: true });
  }

  // --- 5-Level Deny-Wins Policy Cascade Rules ---
  if (pathname === "/api/policy-cascade" && method === "GET") {
    const activeOnly = url.searchParams.get("activeOnly") !== "false";
    return jsonResponse({ rules: store.listPolicyCascadeRules?.({ activeOnly }) ?? [] });
  }

  if (pathname === "/api/policy-cascade" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const input = parseInput(UpsertPolicyCascadeRuleInputSchema, rawBody);
    const rule = store.upsertPolicyCascadeRule?.(input);
    if (!rule) {
      throw new HansonError("INTERNAL_ERROR", "Policy cascade store unavailable");
    }
    store.appendAudit({
      action: "admin.policy_cascade.upsert",
      origin: rule.origin,
      decision: "allow",
      reasonCode: `${rule.scopeLevel.toUpperCase()}_${rule.tier.toUpperCase()}`,
    });
    return jsonResponse({ rule }, 201);
  }

  const cascadeDeleteMatch = /^\/api\/policy-cascade\/([^/]+)$/.exec(pathname);
  if (cascadeDeleteMatch && method === "DELETE") {
    const ruleId = safeDecodePathParam(cascadeDeleteMatch[1], "policy cascade rule ID");
    const revoked = store.revokePolicyCascadeRule?.(ruleId) ?? false;
    if (!revoked) {
      throw new HansonError("POLICY_NOT_FOUND", `Policy cascade rule '${ruleId}' not found`);
    }
    store.appendAudit({
      action: "admin.policy_cascade.revoke",
      decision: "allow",
      reasonCode: "OK",
    });
    return jsonResponse({ revoked: true, id: ruleId });
  }

  // --- Out-of-Band `request_policy_change` Proposals ---
  if (pathname === "/api/policy-proposals" && method === "GET") {
    const status = ProposalStatusSchema.safeParse(url.searchParams.get("status"));
    const proposals =
      store.listPolicyChangeRequests?.(status.success ? { status: status.data } : undefined) ?? [];
    return jsonResponse({ proposals });
  }

  if (pathname === "/api/policy-proposals" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const bodyObj = (rawBody ?? {}) as Record<string, unknown>;
    const clientId = typeof bodyObj.clientId === "string" ? bodyObj.clientId.trim() : "";
    if (!clientId) {
      throw new HansonError("VALIDATION_ERROR", "clientId is required");
    }
    const input = parseInput(RequestPolicyChangeInputSchema, bodyObj);
    const proposal = store.createPolicyChangeRequest?.({
      clientId,
      profileId: input.profileId,
      origin: input.origin,
      actionCategory: input.actionCategory ?? null,
      requestedTier: input.requestedTier,
      reason: input.reason,
      ttlSeconds: input.ttlSeconds,
    });
    if (!proposal) {
      throw new HansonError("INTERNAL_ERROR", "Policy proposal store unavailable");
    }
    notifyChange("policy_proposal");
    return jsonResponse({ proposal }, 201);
  }

  const proposalDecisionMatch = /^\/api\/policy-proposals\/([^/]+)\/(approve|deny)$/.exec(
    pathname,
  );
  if (proposalDecisionMatch && method === "POST") {
    const proposalId = safeDecodePathParam(proposalDecisionMatch[1], "policy proposal ID");
    const decision = proposalDecisionMatch[2] === "approve" ? "approved" : "denied";
    const rawBody = await readJsonBody(request, { allowEmpty: true });
    const parsedBody = parseInput(PolicyProposalDecisionInputSchema, rawBody);
    const proposal = store.decidePolicyChangeRequest?.(
      proposalId,
      decision,
      parsedBody.grantedTier,
    );
    if (!proposal) {
      throw new HansonError("INTERNAL_ERROR", "Policy proposal store unavailable");
    }
    store.appendAudit({
      clientId: proposal.clientId,
      profileId: proposal.profileId,
      origin: proposal.origin,
      action: `admin.policy_proposal.${decision}`,
      decision: decision === "approved" ? "allow" : "deny",
      reasonCode: decision === "approved" ? "PROPOSAL_APPROVED" : "PROPOSAL_DENIED",
    });
    notifyChange("policy_proposal");
    return jsonResponse({ proposal });
  }

  // --- Out-of-Band `request_setting_change` Proposals ---
  if (pathname === "/api/setting-proposals" && method === "GET") {
    const status = ProposalStatusSchema.safeParse(url.searchParams.get("status"));
    const proposals =
      store.listSettingChangeRequests?.(status.success ? { status: status.data } : undefined) ?? [];
    return jsonResponse({ proposals });
  }

  if (pathname === "/api/setting-proposals" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const bodyObj = (rawBody ?? {}) as Record<string, unknown>;
    const clientId = typeof bodyObj.clientId === "string" ? bodyObj.clientId.trim() : "";
    if (!clientId) {
      throw new HansonError("VALIDATION_ERROR", "clientId is required");
    }
    const input = parseInput(RequestSettingChangeInputSchema, bodyObj);
    const proposal = store.createSettingChangeRequest?.({
      clientId,
      setting: input.setting,
      profileId: input.profileId ?? null,
      requestedValue: input.requestedValue,
      reason: input.reason,
      ttlSeconds: input.ttlSeconds,
    });
    if (!proposal) {
      throw new HansonError("INTERNAL_ERROR", "Setting proposal store unavailable");
    }
    notifyChange("setting_proposal");
    return jsonResponse({ proposal }, 201);
  }

  const settingDecisionMatch = /^\/api\/setting-proposals\/([^/]+)\/(approve|deny)$/.exec(
    pathname,
  );
  if (settingDecisionMatch && method === "POST") {
    const proposalId = safeDecodePathParam(settingDecisionMatch[1], "setting proposal ID");
    const decision = settingDecisionMatch[2] === "approve" ? "approved" : "denied";
    const proposal = store.decideSettingChangeRequest?.(proposalId, decision);
    if (!proposal) {
      throw new HansonError("INTERNAL_ERROR", "Setting proposal store unavailable");
    }
    if (proposal.setting === "keepAwake" && decision === "approved") {
      onKeepAwakeChange?.();
    }
    store.appendAudit({
      clientId: proposal.clientId,
      profileId: proposal.profileId,
      origin: null,
      action: `admin.setting_proposal.${decision}`,
      decision: decision === "approved" ? "allow" : "deny",
      reasonCode:
        decision === "approved" ? "SETTING_PROPOSAL_APPROVED" : "SETTING_PROPOSAL_DENIED",
    });
    notifyChange("setting_proposal");
    return jsonResponse({ proposal });
  }

  return null;
}
