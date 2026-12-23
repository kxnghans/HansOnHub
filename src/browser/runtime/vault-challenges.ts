import type { Page } from "playwright-core";
import {
  assertSafeProfileId,
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../contracts";
import type { ChallengeE2eeBox } from "../../crypto/challenge-e2ee";
import {
  listResolvedVaultBindings,
  resolveVaultBindingByHandleAsync,
} from "../credential-provider";
import {
  executeHeuristicInsertSecret,
  executeHeuristicSubmitOtp,
  getPageId,
  type SignInChallengeRegistry,
  type SignInCircuitBreaker,
} from "../local-login";
import type { SessionKeepAlive } from "../session-keepalive";
import type { OwnedClientTab } from "../tab-manager";
import { allowedVaultPluginScope, listVaultPluginBindings } from "../vault-plugin-proposals";

export interface RuntimeVaultChallengesHost {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  authChallenges: SignInChallengeRegistry;
  signInBreaker: SignInCircuitBreaker;
  challengeE2ee: ChallengeE2eeBox;
  challengeE2eePublicJwk: JsonWebKey | null;
  keepAlive: SessionKeepAlive;
  buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string;
  enqueueClientOp<T>(profileId: string, clientId: string, operation: () => Promise<T>, options?: { allowPausedHeadedRecovery?: boolean }): Promise<T>;
  requireExistingClientTab(clientId: string, profileId: string): Promise<OwnedClientTab>;
  resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null;
  watchPageChallenges(page: Page): void;
  yieldForHumanActivity?(tab: OwnedClientTab, targetPage?: Page): Promise<void>;
}

export async function runtimeInsertVaultSecret(
  host: RuntimeVaultChallengesHost,
  
    clientId: string,
    profileId: string,
    originInput: string,
    secretHandle: string,
    options?: { challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const origin = parseCanonicalOrigin(originInput);
    const takeoverUrl = host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

    return host.enqueueClientOp(safeId, clientId, async () => {
      const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
      if (!navDecision.allowed) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Destination origin is not authorized for secret insertion (${navDecision.reasonCode}).`,
          next_action: "Grant access to this origin first or enter the secret via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const decision = host.policy.evaluateAgentSecretsSignIn
        ? host.policy.evaluateAgentSecretsSignIn(clientId, safeId, origin)
        : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin };

      if (decision.mode === "block") {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Agent secret insertion is blocked by policy (${decision.reasonCode}).`,
          next_action: "Enter the secret manually via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const vaultControls = host.store?.controls?.read().controls.vaults;
      const suppliedChallengeId = options?.challengeId?.trim();
      const challengeRecord = suppliedChallengeId ? host.authChallenges.get(suppliedChallengeId) : null;
      if (suppliedChallengeId && !challengeRecord) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Secret insertion challenge could not be used (CHALLENGE_NOT_FOUND).",
          next_action: "Request a fresh approval or enter the secret via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
      const approvedSecretHandle =
        challengeRecord?.selectedHandle?.trim() || challengeRecord?.accountHandle?.trim() || undefined;
      const agentSecretHandle = secretHandle.trim();

      // Prevent substituting a different secret handle after operator consent.
      if (suppliedChallengeId && approvedSecretHandle && agentSecretHandle && agentSecretHandle !== approvedSecretHandle) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Requested secret_handle does not match the operator-approved secret.",
          next_action: "Retry with the approved secret or request fresh consent.",
          takeover_url: takeoverUrl,
        };
      }

      const effectiveSecretHandle = approvedSecretHandle ?? agentSecretHandle;
      const pluginScope = { clientId, profileId: safeId, origin };
      const isPlugin = effectiveSecretHandle.startsWith("plugin:");
      const pluginAllowed = () => Boolean(host.store && allowedVaultPluginScope(host.store, host.policy, pluginScope));
      const resolvePlugin = () => pluginAllowed()
        ? listVaultPluginBindings(host.homeDir, pluginScope, effectiveSecretHandle)[0]
        : undefined;
      const binding = isPlugin ? resolvePlugin() : await resolveVaultBindingByHandleAsync(
        host.homeDir,
        safeId,
        origin,
        effectiveSecretHandle,
        "secret",
        vaultControls,
      );
      if (!binding) {
        const allSecrets = listResolvedVaultBindings(host.homeDir, safeId, origin, "secret", vaultControls);
        if (allSecrets.length >= 2) {
          const selectChallenge = host.authChallenges.create({
            clientId,
            profileId: safeId,
            origin,
            kind: "insert_secret",
            portalKind: "secret_select",
            accounts: allSecrets.map((b) => b.descriptor),
            bindingFingerprints: Object.fromEntries(
              allSecrets.map((b) => [b.descriptor.account_handle, b.fingerprint ?? ""]),
            ),
          });
          return {
            status: "secret_selection_required",
            challenge_id: selectChallenge.challengeId,
            origin,
            summary: `Secret handle "${secretHandle}" not found; select one of ${allSecrets.length} origin-bound secrets.`,
            next_action: "Ask the user which secret_handle to insert.",
            takeover_url: takeoverUrl,
            accounts: allSecrets.map((b) => b.descriptor),
          };
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Secret handle "${secretHandle}" is not bound to ${origin}.`,
          next_action: "Call list_vault_accounts to inspect valid origin-bound secret handles.",
          takeover_url: takeoverUrl,
        };
      }

      // Unbound flat vault-folder keys ALWAYS require 1-tap operator destination confirmation, even under Allow.
      // Any supplied challenge_id is always validated and consumed once, even under Allow.
      let tab: OwnedClientTab | null = null;
      if (suppliedChallengeId) {
        tab = await host.requireExistingClientTab(clientId, safeId);
        await host.yieldForHumanActivity?.(tab);
        const consumed = host.authChallenges.consume(suppliedChallengeId, {
          clientId,
          profileId: safeId,
          origin,
          kind: "insert_secret",
          expectedHandle: binding.descriptor.account_handle,
          expectedFingerprint: binding.fingerprint ?? null,
        });
        if (!consumed.ok) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: `Secret insertion challenge could not be used (${consumed.reason}).`,
            next_action: "Request a fresh approval or enter the secret via Take Over.",
            takeover_url: takeoverUrl,
          };
        }
      } else if (decision.mode === "ask" || binding.requiresConfirmation === true) {
        const consent = host.authChallenges.create({
          clientId,
          profileId: safeId,
          origin,
          kind: "insert_secret",
          portalKind: "secret_insert",
          accountHandle: binding.descriptor.account_handle,
          bindingFingerprint: binding.fingerprint ?? null,
          secretLabel: binding.descriptor.label,
          vaultName: binding.descriptor.vault,
        });
        return {
          status: "consent_required",
          challenge_id: consent.challengeId,
          origin,
          summary: `User approval required before inserting "${binding.descriptor.label}" on ${origin}.`,
          next_action: "Wait for one-shot user approval on this challenge_id, or use Take Over.",
          takeover_url: takeoverUrl,
          accounts: [binding.descriptor],
        };
      }

      if (!tab) {
        tab = await host.requireExistingClientTab(clientId, safeId);
        await host.yieldForHumanActivity?.(tab);
      }
      const activeTab = tab;
      const runInsert = () =>
        executeHeuristicInsertSecret({
          page: activeTab.page,
          binding,
          expectedOrigin: origin,
          takeoverUrl,
          ...(isPlugin ? { authorize: () => resolvePlugin()?.fingerprint === binding.fingerprint } : {}),
        });
      return activeTab.humanActivity ? activeTab.humanActivity.runAsAgent(runInsert) : runInsert();
    });
  }

export async function runtimeSubmitAuthOtp(
  host: RuntimeVaultChallengesHost,
  
    clientId: string,
    challengeId: string,
    code: string,
    options?: { dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const existing = host.authChallenges.get(challengeId);
    const fallbackOrigin = existing?.origin ?? "https://invalid.local";
    const takeoverUrl = host.buildTakeoverUrl(existing?.profileId ?? "default", options?.dashboardBaseUrl);

    if (!existing) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: fallbackOrigin,
        summary: "OTP challenge rejected (CHALLENGE_NOT_FOUND).",
        next_action: "Start a fresh sign-in or complete verification via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const { profileId, origin } = existing;
    return host.enqueueClientOp(profileId, clientId, async () => {
      // Re-verify client revocation, hub pause, profile protection, origin auth, and secret policy inside the execution queue.
      const client = host.store?.getClient(clientId);
      const controlsSnapshot = host.store?.controls?.read().controls;
      const clientDisabled = controlsSnapshot?.clients?.[clientId]?.disabled === true;
      const profile = host.store?.getProfile(profileId);
      const navAllowed = host.policy.evaluateNavigation(clientId, profileId, origin).allowed;
      const secretMode = host.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask";

      if (
        !origin.startsWith("https://") ||
        (host.store && (!client || client.revokedAt !== null)) ||
        host.store?.getPaused() ||
        clientDisabled ||
        profile?.isProtected ||
        !navAllowed ||
        secretMode === "block"
      ) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: !origin.startsWith("https://")
            ? "OTP submission requires a canonical HTTPS origin."
            : "OTP submission blocked by current client, pause, or policy state.",
          next_action: "Verify client access or complete sign-in via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const pending = host.authChallenges.get(challengeId);
      if (!pending || pending.kind !== "otp" || !pending.pageId || pending.clientId !== clientId || pending.profileId !== profileId || pending.origin !== origin) {
        if (pending && !pending.pageId) {
          host.authChallenges.cancel(challengeId);
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "OTP challenge is no longer valid for this client, tab, or origin.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const tab = await host.requireExistingClientTab(clientId, profileId);
      const boundPage = host.resolveBoundChallengePage(tab, pending.pageId);
      const boundOrigin = boundPage ? host.policy.normalizeOrigin(boundPage.url()) : null;
      if (!boundPage || !boundOrigin || !boundOrigin.startsWith("https://") || boundOrigin !== origin) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "The sign-in tab bound to this OTP challenge changed or closed.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      // Wait for any active operator typing on the exact bound page BEFORE consuming the OTP challenge.
      await host.yieldForHumanActivity?.(tab, boundPage);
      const recheckedOrigin = !boundPage.isClosed() ? host.policy.normalizeOrigin(boundPage.url()) : null;
      if (boundPage.isClosed() || recheckedOrigin !== origin) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "The sign-in tab bound to this OTP challenge changed or closed while waiting for the operator.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const consumed = host.authChallenges.consume(challengeId, {
        clientId,
        profileId,
        origin,
        pageId: pending.pageId,
        kind: "otp",
      });
      if (!consumed.ok) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `OTP challenge rejected (${consumed.reason}).`,
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const runSubmitOtp = () =>
        executeHeuristicSubmitOtp({
          page: boundPage,
          expectedOrigin: origin,
          code,
          takeoverUrl: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
          challenges: host.authChallenges,
          clientId,
          profileId,
        });
      const result = await (tab.humanActivity ? tab.humanActivity.runAsAgent(runSubmitOtp) : runSubmitOtp());
      if (result.status === "signed_in") {
        const boundPageId = getPageId(boundPage);
        host.signInBreaker.reset(profileId, origin);
        host.keepAlive.markSignedIn(profileId, origin);
        host.authChallenges.clearPassiveByOrigin(profileId, origin, boundPageId);
        if (consumed.record.requestedOrigin && consumed.record.requestedOrigin !== origin) {
          host.signInBreaker.reset(profileId, consumed.record.requestedOrigin);
          host.keepAlive.markSignedIn(profileId, consumed.record.requestedOrigin);
          host.authChallenges.clearPassiveByOrigin(profileId, consumed.record.requestedOrigin, boundPageId);
        }
      } else if (result.challenge_id) {
        host.watchPageChallenges(boundPage);
      }
      return result;
    });
  }

export function runtimeListAuthChallenges(
  host: RuntimeVaultChallengesHost, ): ReadonlyArray<Record<string, unknown>> {
    return host.authChallenges.listPending().map((rec) => {
      let domain = rec.origin;
      try {
        domain = new URL(rec.origin).host || rec.origin;
      } catch {
        // Keep raw origin string if unparseable.
      }
      const clientName = host.store?.getClient(rec.clientId)?.name ?? rec.clientId;
      const profileName = host.store?.getProfile(rec.profileId)?.name ?? rec.profileId;
      const base = {
        id: rec.challengeId,
        profileId: rec.profileId,
        profileName,
        clientId: rec.clientId,
        clientName,
        origin: rec.origin,
        domain,
        status: "pending" as const,
        expiresAt: new Date(rec.expiresAt).toISOString(),
      };
      const mappedChoices = (rec.accounts ?? []).map((acct) => ({
        id: acct.account_handle,
        label: acct.label,
        ...(acct.username ? { username: acct.username } : {}),
        origin: acct.origin,
        vaultId: acct.vault,
        vaultName: acct.vault,
      }));

      switch (rec.portalKind) {
        case "otp":
          return {
            ...base,
            kind: "otp",
            ...(rec.hint ? { hint: rec.hint } : {}),
            digits: 6,
            ...(host.challengeE2eePublicJwk ? { e2eePublicKey: host.challengeE2eePublicJwk } : {}),
          };
        case "account_select":
          return {
            ...base,
            kind: "account_select",
            accounts: mappedChoices,
            multiSelect: mappedChoices.length >= 2,
            rememberOrigin: rec.requestedOrigin ?? rec.origin,
          };
        case "secret_select":
          return { ...base, kind: "secret_select", secrets: mappedChoices };
        case "secret_insert":
          return {
            ...base,
            kind: "secret_insert",
            secretId: rec.accountHandle ?? rec.challengeId,
            secretLabel: rec.secretLabel ?? rec.accountHandle ?? "Vault secret",
            ...(rec.vaultName ? { vaultName: rec.vaultName } : {}),
          };
        case "qr_link":
          return {
            ...base,
            kind: "qr_link",
            vetted: Boolean(rec.qrVetted),
            url: rec.qrUrl ?? rec.origin,
            host: rec.qrHost ?? domain,
            ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
          };
        case "qr_opaque":
          return {
            ...base,
            kind: "qr_opaque",
            host: rec.qrHost ?? domain,
            ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
          };
        case "phone_push":
          return {
            ...base,
            kind: "phone_push",
            promptText: rec.promptText ?? "Approve sign-in on your trusted device",
            ...(rec.challengeNumber ? { challengeNumber: rec.challengeNumber } : {}),
          };
        case "auto_launch":
          return {
            ...base,
            kind: "auto_launch",
            nodeName: "Local workstation",
            browserName: "Chrome",
            profileName,
            ...(rec.promptText ? { promptText: rec.promptText } : {}),
            ...(rec.accountHandle ? { operation: rec.accountHandle } : {}),
          };
      }
    });
  }

export async function runtimeRespondAuthChallenge(
  host: RuntimeVaultChallengesHost,
  
    challengeId: string,
    payload: { action?: string; code?: string; encryptedCode?: string; viaRelay?: boolean; expectedClientId?: string; accountHandle?: string; accountHandles?: string[]; secretHandle?: string; rememberAccount?: boolean }
  ): Promise<{ ok: boolean; status: string; challengeId: string }> {
    const action = typeof payload.action === "string" ? payload.action.trim() : "";
    if (!["approve", "deny", "cancel", "submit"].includes(action)) {
      return { ok: false, status: "invalid_action", challengeId };
    }
    const existing = host.authChallenges.get(challengeId);
    if (!existing) {
      return { ok: false, status: "not_found", challengeId };
    }
    if (payload.expectedClientId && existing.clientId !== payload.expectedClientId) {
      return { ok: false, status: "client_mismatch", challengeId };
    }
    if (action === "deny" || action === "cancel") {
      const canceled = host.authChallenges.cancel(challengeId);
      return { ok: canceled, status: canceled ? "canceled" : "not_found", challengeId };
    }
    if (existing.kind === "qr_link" || existing.kind === "qr_opaque" || existing.kind === "phone_push") {
      // Passive verification challenges clear only on verified authentication or explicit cancellation.
      return { ok: false, status: "invalid_action", challengeId };
    }
    if (existing.kind === "otp") {
      const rawCode = typeof payload.code === "string" ? payload.code.trim() : "";
      const rawEncrypted = typeof payload.encryptedCode === "string" ? payload.encryptedCode.trim() : "";
      // Reject mixed plaintext + ciphertext payloads unconditionally.
      if (rawCode && rawEncrypted) {
        return { ok: false, status: "invalid_otp_response", challengeId };
      }
      // Hosted Relay OTP submissions MUST use WebCrypto E2EE (plaintext allowed only on loopback).
      if (payload.viaRelay && !rawEncrypted) {
        return { ok: false, status: "e2ee_required", challengeId };
      }
      let resolvedCode = rawCode;
      if (rawEncrypted) {
        const decrypted = await host.challengeE2ee.decrypt(rawEncrypted);
        if (!decrypted) {
          return { ok: false, status: "invalid_e2ee_payload", challengeId };
        }
        resolvedCode = decrypted.trim();
      }
      if (action !== "submit" || !resolvedCode || !/^[A-Za-z0-9]{4,12}$/.test(resolvedCode)) {
        return { ok: false, status: "invalid_otp_response", challengeId };
      }
      const otpRes = await runtimeSubmitAuthOtp(host, existing.clientId, challengeId, resolvedCode);
      return { ok: otpRes.status === "signed_in", status: otpRes.status, challengeId };
    }
    if (action !== "approve") {
      return { ok: false, status: "invalid_action", challengeId };
    }
    const selectedHandles = Array.isArray(payload.accountHandles)
      ? payload.accountHandles.map((h) => h.trim()).filter(Boolean)
      : undefined;
    const rawSingular = payload.accountHandle?.trim() || payload.secretHandle?.trim() || undefined;
    if (
      payload.accountHandle?.trim() &&
      payload.secretHandle?.trim() &&
      payload.accountHandle.trim() !== payload.secretHandle.trim()
    ) {
      return { ok: false, status: "invalid_selection", challengeId };
    }
    const approved = host.authChallenges.approve(challengeId, {
      selectedHandle: rawSingular,
      selectedHandles,
      rememberAccount: !payload.viaRelay && payload.rememberAccount === true,
    });
    return { ok: Boolean(approved), status: approved ? "approved" : "invalid_selection", challengeId };
  }

