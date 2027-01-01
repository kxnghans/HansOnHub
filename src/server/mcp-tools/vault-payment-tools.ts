import { z } from "zod";
import { vaultState } from "@hansonhub/contracts/provider-issues";
import {
  extractUnboundVaultKeyName,
  inferVaultFolderLoginSuggestion,
  inspectVaultHealth,
  listPaymentMethods,
  listVaultAccountsAsync,
  type VaultFolderBindingSuggestion,
} from "../../browser/credential-provider";
import { allowedVaultPluginScope, listVaultPluginBindings } from "../../browser/vault-plugin-proposals";
import { SIGN_IN_REMINDER } from "../../contracts/mcp-guidance";
import { agentAuthResponse, verificationFollowUp } from "../mcp-recovery-guidance";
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
} from "../../contracts/index.ts";

interface VerificationCapableRuntime {
  requestVerification?(
    clientId: string,
    profileId: string,
    input: Omit<RequestVerificationInput, "profileId">,
    options?: { dashboardBaseUrl?: string },
  ): Promise<RequestVerificationResult>;
}
import {
  jsonTextResult,
  safeOriginFromUrl,
  sharedVaultLookupCache,
  type McpToolRegistrationContext,
} from "./shared";

export function registerVaultPaymentTools(ctx: McpToolRegistrationContext): void {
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
    onPendingRequestCreated,
    handleToolError,
    cloudEnabled,
    hostedPortal,
    portalUrl,
    vaultRecovery,
    scopedVaultRecovery,
    observedTakeoverUrl,
    assertActiveClient,
    assertProfileVisible,
    folderKey,
    getVerifiedProviders,
    nodeCapabilities,
  } = ctx;

  // Origin-bound Agent Secrets & Sign-in tools (beta.13/beta.14)
  catalog.set("list_vault_accounts", server.registerTool(
    "list_vault_accounts",
    {
      title: "List Vault Accounts",
      description:
        "List non-secret vault descriptors for a profile and HTTPS origin. Use query to find a vault item by name, or includeFolderKeys: true to browse unrelated folder items. Use limit and offset to page through matches. Pass an identified handle to sign_in or insert_secret. Secrets & sign-in controls apply and secret values stay on the host.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        query: z.string().trim().min(1).max(120).optional(),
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
        const queryArg = args.query?.trim() || undefined;
        const accounts = homeDir
          ? await listVaultAccountsAsync(homeDir, profile.id, origin, vaultControls, queryArg)
          : [];

        // Local discovery can await a CLI/API. Revalidate grants before returning metadata.
        assertProfileVisible(profile.id, true);
        if (
          !policy.evaluateNavigation(clientId, profile.id, origin).allowed ||
          policy.evaluateAgentSecretsSignIn?.(clientId, profile.id, origin)?.mode === "block"
        ) {
          throw new HansonError("FORBIDDEN", "Vault descriptor access changed during discovery.");
        }

        const pluginScope = { clientId, profileId: profile.id, origin };
        if (homeDir && allowedVaultPluginScope(store, policy, pluginScope)) {
          const handles = new Set(accounts.map((account) => account.account_handle));
          for (const { descriptor } of listVaultPluginBindings(homeDir, pluginScope)) {
            if (!handles.has(descriptor.account_handle)) accounts.push(descriptor);
          }
        }
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.list_vault_accounts",
          origin,
          decision: "allow",
          reasonCode: "OK",
        });

        const boundLogins = accounts.filter((a) => a.kind === "login" && a.scope !== "vault_folder");
        const boundSecrets = accounts.filter((a) => a.kind === "secret" && a.scope !== "vault_folder");
        const folderKeys = accounts.filter((a) => a.scope === "vault_folder");
        if (!queryArg) {
          if (sharedVaultLookupCache.size >= 128) {
            const oldest = sharedVaultLookupCache.keys().next().value;
            if (oldest) sharedVaultLookupCache.delete(oldest);
          }
          const cacheKey = folderKey(profile.id, origin);
          sharedVaultLookupCache.delete(cacheKey);
          sharedVaultLookupCache.set(cacheKey, {
            boundLoginCount: boundLogins.length,
            folderKeyCount: folderKeys.length,
            providerFingerprint: getVerifiedProviders().join(","),
            expires: Date.now() + 60_000,
          });
        }
        const rawVaultHealth = homeDir
          ? (options.getVaultHealth?.() ?? inspectVaultHealth(homeDir))
          : [];
        const disabledVaultIds = new Set(
          (vaultControls ?? []).filter((entry) => !entry.enabled).map((entry) => entry.id.toLowerCase()),
        );
        const discoveredLoginCounts = new Map<string, number>();
        for (const login of boundLogins) {
          const v = login.vault.toLowerCase();
          discoveredLoginCounts.set(v, (discoveredLoginCounts.get(v) ?? 0) + 1);
        }
        const providers = rawVaultHealth.map((entry) => {
          const discovered = discoveredLoginCounts.get(entry.id.toLowerCase()) ?? 0;
          const mapped = typeof entry.mappedCount === "number" ? Math.max(entry.mappedCount, discovered) : discovered;
          return {
            id: entry.id,
            installed: entry.installed,
            state: entry.state,
            configured: entry.configured,
            enabled: !disabledVaultIds.has(entry.id.toLowerCase()),
            connection: vaultState(entry, !disabledVaultIds.has(entry.id.toLowerCase())),
            ...(typeof entry.mappedCount === "number" || discovered > 0 ? { mappedCount: mapped } : {}),
            ...(entry.verification ? { verification: entry.verification } : {}),
          };
        });
        const lockedProviderIds = providers
          .filter((p) => p.enabled && p.installed && p.state === "locked")
          .map((p) => p.id);
        const setupProviderIds = providers
          .filter((p) => p.enabled && p.installed && p.state === "needs_setup")
          .map((p) => p.id);

        const queryTerm = queryArg?.toLowerCase() ?? "";
        const includeFolderKeys = args.includeFolderKeys ?? (boundLogins.length === 0 || Boolean(queryTerm));
        const relatedKeys = new Map<string, VaultFolderBindingSuggestion>();
        if (includeFolderKeys && boundLogins.length === 0) {
          for (const account of folderKeys) {
            const keyName = extractUnboundVaultKeyName(account);
            if (!keyName) continue;
            const suggestion = inferVaultFolderLoginSuggestion(keyName, origin, profile.id, account.vault);
            if (suggestion) relatedKeys.set(account.account_handle, suggestion);
          }
        }
        const selectedFolderKeys = includeFolderKeys
          ? folderKeys.filter((item) =>
            args.includeFolderKeys === true || Boolean(queryTerm) || relatedKeys.has(item.account_handle))
          : [];
        const baseAccounts = [...boundLogins, ...boundSecrets, ...selectedFolderKeys];
        const filteredAccounts = queryTerm
          ? baseAccounts.filter((item) => {
              // Do not match synthetic destination `origin` on `vault_folder` items, otherwise
              // querying the current site name matches every unrelated folder key.
              const searchable =
                item.scope === "vault_folder"
                  ? `${item.label} ${item.username ?? ""} ${item.vault} ${item.account_handle}`
                  : `${item.label} ${item.username ?? ""} ${item.origin} ${item.vault} ${item.account_handle}`;
              return searchable.toLowerCase().includes(queryTerm);
            })
          : baseAccounts;
        const limit = args.limit ?? 50;
        const offset = args.offset ?? 0;
        const pagedAccounts = filteredAccounts.slice(offset, offset + limit);
        const hasMore = offset + limit < filteredAccounts.length;
        const suggestions = new Map<string, VaultFolderBindingSuggestion>();
        for (const item of pagedAccounts) {
          const suggestion = relatedKeys.get(item.account_handle);
          if (suggestion) suggestions.set(`${item.vault}\0${suggestion.key}`, suggestion);
        }
        const suggestedBindings = [...suggestions.values()];
        const matchedLogins = filteredAccounts.filter((item) => item.kind === "login" && item.scope !== "vault_folder");
        const recovery = vaultRecovery(rawVaultHealth);
        const guidance = [];
        if (pagedAccounts.length > 0) {
          guidance.push(matchedLogins.length > 1
            ? "Ask the operator which matching login to use before calling sign_in."
            : "Use an identified handle with sign_in or insert_secret when the task calls for it.");
          if (suggestedBindings[0]) guidance.push(`Optional permanent binding: "${suggestedBindings[0].cliHint}".`);
        } else if (filteredAccounts.length > 0) {
          guidance.push("This offset is past the last matching item. Use offset 0 to see the first page.");
        } else if (queryTerm) {
          guidance.push("No vault items matched the query. Try a different item name or sign in via Take Over.");
        } else if (folderKeys.length > 0) {
          guidance.push("Search by vault item name with query or browse folder items with includeFolderKeys: true.");
        } else if (providers.some(provider => provider.connection === "ready")) {
          guidance.push("A vault is connected, but no items matched this site. Check the site binding or use Take Over.");
        } else if (recovery.portalUrl) {
          guidance.push("Share portalUrl with the operator to review the affected vault. Never request credentials in chat.");
        } else if (lockedProviderIds.length > 0) {
          guidance.push(`Ask the operator to unlock the local vault(s) (${lockedProviderIds.join(", ")}) or sign in via Take Over.`);
        } else if (setupProviderIds.length > 0) {
          guidance.push(`Complete setup for ${setupProviderIds.join(", ")} with hansonhub vault status / doctor --fix, or sign in via Take Over.`);
        } else {
          guidance.push("Sign in via Take Over or bind a local vault account.");
        }
        if (hasMore) guidance.push(`Use offset ${offset + limit} with the same filters for the next page.`);

        return jsonTextResult({
          profile: profile.id,
          origin,
          summary: {
            boundLoginCount: boundLogins.length,
            boundSecretCount: boundSecrets.length,
            folderKeyCount: folderKeys.length,
          },
          pagination: {
            total: filteredAccounts.length,
            offset,
            limit,
            hasMore,
            includeFolderKeys,
          },
          providers,
          ...recovery,
          accounts: pagedAccounts,
          ...(suggestedBindings.length > 0 ? { suggestedBindings } : {}),
          guidance: guidance.join(" "),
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
        "Sign in when an approved page is blocked by authentication. Supports optional tabId, a domain-bound login handle, OR any user-identified non-domain-bound vault_folder handle (Infisical, Bitwarden, or 1Password, with optional non-secret username). Governed strictly by your Secrets & sign-in control (Allow fills directly; Ask confirms in Portal; secret values never leave the host).",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        tabId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        account_handle: z.string().trim().min(1).max(128).optional(),
        username: z.string().trim().min(1).max(160).optional(),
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
        const effectivePortalBase = cloudEnabled() ? hostedPortal() : dashboardBaseUrl;
        const result = await browser.signInWithVault(clientId, profile.id, origin, {
          ...(args.tabId ? { tabId: args.tabId } : {}),
          accountHandle: args.account_handle,
          ...(args.username ? { username: args.username } : {}),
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
          reasonCode: result.error_code ?? result.status.toUpperCase(),
        });

        if (result.challenge_id) {
          onPendingRequestCreated?.();
        }
        const currentHeadless = (await browser.getProfileRuntimeStatus?.(profile.id).catch(() => null))?.runtime?.headless ?? null;
        const guided = agentAuthResponse(result, nodeCapabilities(true).supportsOtp, { headless: currentHeadless });
        if (result.status === "verification_required") {
          const { takeover_url: _url, takeoverUrl: _alias, ...progress } = guided;
          return jsonTextResult({ ...progress, authStage: "method_selector", agentGuidance: SIGN_IN_REMINDER });
        }
        const resolvedTakeoverUrl = result.takeoverHandoffId || (guided.takeover_url && cloudEnabled())
          ? observedTakeoverUrl(profile.id, result.takeoverHandoffId)
          : guided.takeover_url;
        return jsonTextResult({
          ...guided,
          ...(browser.nextVerificationWait && result.challenge_id &&
            ["otp_required", "push_approval_required", "qr_required"].includes(result.status)
            ? verificationFollowUp(profile.id, result.challenge_id,
              browser.nextVerificationWait(clientId, profile.id, result.challenge_id), guided.recommended_next_steps, args)
            : {}),
          ...(result.status === "blocked" ? { agentGuidance: SIGN_IN_REMINDER } : {}),
          ...(result.status === "blocked" || result.status === "signed_in" ? {} : scopedVaultRecovery(profile.id, origin)),
          takeover_url: resolvedTakeoverUrl,
          takeoverUrl: resolvedTakeoverUrl,
        });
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
        "Blind secret insertion using any local vault secret_handle (domain-bound OR user-identified non-domain-bound item from Infisical, Bitwarden, or 1Password). Supports optional tabId and optional read_page ref (@e...) or CSS selector for non-password secret fields (API keys, tokens, recovery keys). Governed strictly by your Secrets & sign-in control (Allow fills directly; Ask confirms in Portal), masks/redacts the filled field, and never returns raw secret values.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        tabId: SafeIdentifierSchema.optional(),
        origin: z.string().trim().min(1).max(320),
        secret_handle: z.string().trim().min(1).max(128),
        ref: z.string().trim().regex(/^@e\d+$/).optional(),
        selector: z.string().trim().min(1).max(240).optional(),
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
        const effectivePortalBase = cloudEnabled() ? hostedPortal() : dashboardBaseUrl;
        const result = await browser.insertVaultSecret(clientId, profile.id, origin, args.secret_handle, {
          ...(args.tabId ? { tabId: args.tabId } : {}),
          ...(args.ref ? { ref: args.ref } : {}),
          ...(args.selector ? { selector: args.selector } : {}),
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

        if (result.challenge_id) {
          onPendingRequestCreated?.();
        }
        const guidedSecret = agentAuthResponse(result, nodeCapabilities(true).supportsOtp);
        return jsonTextResult({
          ...guidedSecret,
          takeoverUrl: guidedSecret.takeover_url,
        });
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
        const effectivePortalBase = cloudEnabled() ? hostedPortal() : dashboardBaseUrl;
        if (options.viaRelay && !rawEncrypted) {
          store.appendAudit({
            clientId,
            profileId: null,
            action: "mcp.submit_otp",
            origin: null,
            decision: "deny",
            reasonCode: "E2EE_REQUIRED",
          });
          const otpTakeoverUrl = portalUrl("takeover");
          return jsonTextResult({
            status: "blocked",
            challenge_id: args.challenge_id,
            origin: null,
            summary:
              "Plaintext OTP submission is disabled over hosted Relay. Submit the code via the end-to-end encrypted Control Portal challenge banner or provide encrypted_code.",
            next_action: "Ask the operator to enter the code in the Control Portal banner or complete sign-in via Take Over.",
            takeover_url: otpTakeoverUrl,
            takeoverUrl: otpTakeoverUrl,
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
          const encTakeoverUrl = portalUrl("takeover");
          return jsonTextResult({
            status: responded.ok ? "signed_in" : "blocked",
            challenge_id: args.challenge_id,
            summary: responded.ok
              ? "Submitted encrypted one-time verification code."
              : `Encrypted OTP submission rejected (${responded.status}).`,
            next_action: responded.ok
              ? "Continue browsing on this profile."
              : "Retry via the Control Portal banner or Take Over.",
            takeover_url: encTakeoverUrl,
            takeoverUrl: encTakeoverUrl,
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

        const guidedOtp = agentAuthResponse(result, nodeCapabilities(true).supportsOtp);
        return jsonTextResult({
          ...guidedOtp,
          takeoverUrl: guidedOtp.takeover_url,
        });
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
