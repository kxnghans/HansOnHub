import {
  assertSafeProfileId,
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
} from "../../../contracts";
import {
  computeBindingFingerprint,
  listResolvedVaultBindings,
  resolveVaultBindingByHandleAsync,
} from "../../credential-provider";
import { executeHeuristicInsertSecret } from "../../local-login";
import type { OwnedClientTab } from "../../tab-manager";
import { allowedVaultPluginScope, listVaultPluginBindings } from "../../vault-plugin-proposals";
import { resolveExactOriginPage, selectOwnedTabForOrigin } from "../vault-sign-in/origin-tabs";
import type { RuntimeVaultChallengesHost } from "./types";

export async function runtimeInsertVaultSecret(
  host: RuntimeVaultChallengesHost,
  clientId: string,
  profileId: string,
  originInput: string,
  secretHandle: string,
  options?: { tabId?: string; ref?: string; selector?: string; challengeId?: string; dashboardBaseUrl?: string },
): Promise<AgentAuthBlockerPayload> {
  const safeId = assertSafeProfileId(profileId);
  const origin = parseCanonicalOrigin(originInput);
  const explicitTabId = options?.tabId?.trim() || undefined;
  const explicitRef = options?.ref?.trim() || undefined;
  const explicitSelector = options?.selector?.trim() || undefined;
  const takeoverUrl = host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

  return host.enqueueClientOp(safeId, clientId, async () => {
    const requireTargetTab = async (): Promise<OwnedClientTab> => {
      if (explicitTabId) {
        return host.requireExistingClientTab(clientId, safeId, explicitTabId);
      }
      if (host.tabs) {
        const matched = selectOwnedTabForOrigin(host.tabs, safeId, clientId, [origin]);
        if (matched) {
          return host.requireExistingClientTab(clientId, safeId, matched.tabId);
        }
      }
      return host.requireExistingClientTab(clientId, safeId);
    };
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
    const plugin = isPlugin ? resolvePlugin() : undefined;
    const binding = isPlugin ? plugin : await resolveVaultBindingByHandleAsync(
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
        host.onPendingRequestCreated?.();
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

    // Hub Controls are authoritative: `ask` requires 1-tap Portal confirmation, `allow` executes
    // directly while preserving exact HTTPS origin, same-origin form, and field-redaction guards.
    // Any supplied challenge_id is always validated and consumed once, even under Allow.
    const customTargetKey = explicitRef
      ? `ref:${explicitRef}`
      : explicitSelector && explicitSelector !== binding.selector
        ? `sel:${explicitSelector}`
        : "";
    const effectiveFingerprint = customTargetKey
      ? computeBindingFingerprint([binding.fingerprint ?? "", customTargetKey])
      : (binding.fingerprint ?? null);
    const effectiveSecretLabel = customTargetKey
      ? `${binding.descriptor.label} (targeted field)`
      : binding.descriptor.label;

    let tab: OwnedClientTab | null = null;
    if (suppliedChallengeId) {
      tab = await requireTargetTab();
      const suppliedTarget = resolveExactOriginPage(tab, origin);
      await host.yieldForHumanActivity?.(tab, suppliedTarget);
      const consumed = host.authChallenges.consume(suppliedChallengeId, {
        clientId,
        profileId: safeId,
        origin,
        kind: "insert_secret",
        expectedHandle: binding.descriptor.account_handle,
        expectedFingerprint: effectiveFingerprint,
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
    } else if (decision.mode === "ask") {
      const consent = host.authChallenges.create({
        clientId,
        profileId: safeId,
        origin,
        kind: "insert_secret",
        portalKind: "secret_insert",
        accountHandle: binding.descriptor.account_handle,
        bindingFingerprint: effectiveFingerprint,
        secretLabel: effectiveSecretLabel,
        vaultName: binding.descriptor.vault,
      });
      host.onPendingRequestCreated?.();
      return {
        status: "consent_required",
        challenge_id: consent.challengeId,
        origin,
        summary: `User approval required before inserting "${effectiveSecretLabel}" on ${origin}.`,
        next_action: "Wait for one-shot user approval on this challenge_id, or use Take Over.",
        takeover_url: takeoverUrl,
        accounts: [binding.descriptor],
      };
    }

    if (!tab) {
      tab = await requireTargetTab();
      const target = resolveExactOriginPage(tab, origin);
      await host.yieldForHumanActivity?.(tab, target);
    }
    const activeTab = tab;
    const targetPage = resolveExactOriginPage(activeTab, origin);
    const runInsert = () =>
      executeHeuristicInsertSecret({
        page: targetPage,
        binding,
        expectedOrigin: origin,
        takeoverUrl,
        ...(explicitRef ? { ref: explicitRef } : {}),
        ...(explicitSelector ? { selector: explicitSelector } : {}),
        vaultReader: plugin?.vaultReader,
        ...(isPlugin ? { authorize: () => resolvePlugin()?.fingerprint === binding.fingerprint } : {}),
      });
    const result = await (activeTab.humanActivity ? activeTab.humanActivity.runAsAgent(runInsert) : runInsert());
    return { ...result, tabId: activeTab.tabId };
  }, { tabId: explicitTabId });
}
