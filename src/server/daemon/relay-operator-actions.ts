import type { DaemonUpdateRequest, ServiceUpdateSnapshot } from "@hansonhub/contracts/relay-protocol";
import { z } from "zod";
import type { ChallengeResolvedSurface } from "@hansonhub/contracts/agent-secrets";
import { liveVaultStates, providerIssues } from "@hansonhub/contracts/provider-issues";

interface RelayExtendedChallengeResponder {
  respondAuthChallenge?(
    challengeId: string,
    payload: {
      action?: string;
      code?: string;
      encryptedCode?: string;
      sealedFormValues?: string;
      formValues?: Record<string, string>;
      saveToVault?: boolean;
      resolvedBySurface?: ChallengeResolvedSurface;
      viaRelay?: boolean;
      rememberAccount?: boolean;
      accountHandle?: string;
      accountHandles?: string[];
      secretHandle?: string;
    },
  ): Promise<{
    ok: boolean;
    status: string;
    challengeId: string;
    alreadyResolved?: boolean;
    resolvedBySurface?: ChallengeResolvedSurface;
    filledFieldIds?: string[];
    saveToVaultAvailable?: boolean;
    errorCode?: string;
    fallbackTier?: 3;
  }>;
}
import {
  bindScopedInfisicalKey,
  configureInfisicalApiProvider,
  listVaultKeyNamesForPortal,
  readInfisicalScopeMetadata,
} from "../../browser/credential-provider";
import { clearTakeoverVaultSearchCache } from "../../browser/takeover-vault";
import {
  allowedVaultPluginScope,
  decideVaultPluginProposal,
  listVaultPluginProposals,
} from "../../browser/vault-plugin-proposals";
import { VaultPluginDecisionSchema } from "../../contracts/vault-setup";
import {
  HansonError,
  SafeIdentifierSchema,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type RelayConfig,
} from "../../contracts/index.ts";
import type { KeychainBackend } from "../../core/index.ts";
import type { LocalNotificationEventBus } from "../event-bus";
import type { RelayTakeoverDispatcher } from "../../cloud/relay-client.ts";
import { listSkillPreviews } from "../skills-registry";
import { parseUpdateRequest } from "../service-update";
import type { VaultHealthMonitor } from "../vault-health-monitor";
import type { VaultSetupEnrollment } from "../vault-setup";


const RelayVaultBindingSchema = z
  .object({
    profileId: SafeIdentifierSchema,
    origin: z.string().trim().min(1).max(320),
    vault: z.string().trim().min(1).max(120),
    key: z.string().trim().min(1).max(128),
    kind: z.enum(["secret", "login"]).optional(),
    username: z.string().trim().min(1).max(160).optional(),
    label: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type RelayDispatchResponse = Awaited<ReturnType<RelayTakeoverDispatcher>>;

export interface RelayOperatorDeps {
  homeDir: string;
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  eventBus: LocalNotificationEventBus;
  relayConfig: RelayConfig;
  keychainBackend?: KeychainBackend;
  vaultSetupEnrollment?: VaultSetupEnrollment;
  getVaultHealth: () => VaultHealthMonitor | undefined;
  refreshVaultHealth: () => Promise<void>;
  connectBitwarden: (input: { email?: string; password: string }, current: () => boolean) => Promise<void>;
  getServiceUpdate?: () => ServiceUpdateSnapshot | undefined;
  triggerDaemonUpdate: (source: "local" | "relay", target?: string, current?: () => boolean, request?: DaemonUpdateRequest) => Promise<unknown>;
  loginService: unknown;
}

/**
 * Dispatch operator-level relay actions (vault setup, review screenshots, challenges,
 * plugin proposals, and daemon update guidance). Returns null for profile takeover actions.
 */
export async function dispatchRelayOperatorAction(
  deps: RelayOperatorDeps,
  frame: { action: string; profileId: string; payload?: Record<string, unknown> },
  frameDeadlineMs: number | undefined,
  checkFresh: () => { outcome: string; code: string; message: string } | null,
): Promise<RelayDispatchResponse | null> {
  const {
    homeDir,
    store,
    policy,
    browser,
    eventBus,
    relayConfig,
    keychainBackend,
    vaultSetupEnrollment,
    getVaultHealth,
    refreshVaultHealth,
    connectBitwarden,
    triggerDaemonUpdate,
    loginService,
  } = deps;
  const { action, payload } = frame;

  // Handle beta.13 operator relay actions (review screenshots & live auth challenges)
  if (action === "vault_setup") {
    const denied: RelayDispatchResponse = {
      status: 403,
      ok: false,
      error: { code: "FORBIDDEN", message: "Vault setup code unavailable or expired." },
    };
    if (
      !vaultSetupEnrollment ||
      !relayConfig ||
      frame.profileId !== "vault-setup" ||
      store.getSettings().paused
    ) {
      return denied;
    }
    try {
      const result = await vaultSetupEnrollment.receive(payload, async (operation, current) => {
        if (store.getSettings().paused) throw new Error("paused");
        if (operation.action === "unlock_bitwarden") {
          const eligible = () =>
            current() &&
            !checkFresh() &&
            !store.getSettings().paused &&
            !store.controls
              ?.read()
              .controls.vaults?.some((v) => v.id.toLowerCase() === "bitwarden" && !v.enabled);
          await connectBitwarden(operation.input, eligible);
        } else if (operation.action === "connect") {
          configureInfisicalApiProvider(homeDir, operation.input, keychainBackend);
        } else {
          const { login, profileId, origin, vault } = operation.input;
          const requireProfile = () => {
            const profile = store.getProfile(operation.input.profileId);
            if (
              !current() ||
              checkFresh() ||
              !profile ||
              profile.isProtected ||
              store.getSettings().paused ||
              store.controls
                ?.read()
                .controls.vaults?.some((v) => v.id.toLowerCase() === vault.toLowerCase() && !v.enabled)
            ) {
              throw new Error("unavailable");
            }
            if (login) {
              const mode = policy.evaluateAgentSecretsSignIn?.(login.clientId, profileId, origin).mode;
              if (
                (mode !== "ask" && mode !== "allow") ||
                !policy.evaluateNavigation(login.clientId, profileId, origin).allowed
              ) {
                throw new Error("denied");
              }
            }
          };
          requireProfile();
          await bindScopedInfisicalKey(
            homeDir,
            {
              ...operation.input,
              kind: login ? "login" : "secret",
              username: login?.username,
            },
            undefined,
            requireProfile,
            login
              ? async (binding, eligible) =>
                  (await browser.verifyVaultLogin?.(login.clientId, profileId, binding, eligible)) ??
                  false
              : undefined,
          );
        }
        const refreshBudgetMs = Math.max(
          0,
          Math.min(4_000, (frameDeadlineMs ?? Date.now() + 4_000) - Date.now() - 500),
        );
        if (refreshBudgetMs > 0) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              refreshVaultHealth().catch(() => undefined),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, refreshBudgetMs);
                timer.unref?.();
              }),
            ]);
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        } else {
          void refreshVaultHealth().catch(() => undefined);
        }
        store.appendAudit({
          action: "relay.vault.setup",
          decision: "allow",
          reasonCode: "OK",
        });
      });
      return result ? { status: 200, ok: true, data: result } : denied;
    } catch {
      return {
        status: 400,
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            "Local vault setup failed. Check the selected profile and keychain on the device; generate a fresh code to retry.",
        },
      };
    }
  }

  if (action === "review_screenshot") {
    const approvalId = typeof payload?.approvalId === "string" ? payload.approvalId.trim() : "";
    if (!approvalId) {
      return {
        status: 400,
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "Approval ID is required" },
      };
    }
    const existing = store.getApproval(approvalId);
    if (!existing) {
      return {
        status: 404,
        ok: false,
        error: { code: "APPROVAL_INVALID", message: "Approval not found" },
      };
    }
    const expired =
      Number.isFinite(Date.parse(existing.expiresAt)) && Date.parse(existing.expiresAt) <= Date.now();
    if (existing.status !== "pending" || expired) {
      return {
        status: 400,
        ok: false,
        error: { code: "APPROVAL_INVALID", message: "Approval is no longer pending" },
      };
    }
    if (!browser.captureApprovalReviewScreenshot) {
      return {
        status: 503,
        ok: false,
        error: { code: "BROWSER_UNAVAILABLE", message: "Review screenshot unavailable" },
      };
    }
    try {
      const screenshot = await browser.captureApprovalReviewScreenshot(
        existing.clientId,
        existing.profileId,
        existing.origin,
        existing.id,
      );
      store.appendAudit({
        clientId: existing.clientId,
        profileId: existing.profileId,
        action: "relay.approval.review_screenshot",
        origin: screenshot.origin,
        decision: "allow",
        reasonCode: "OK",
      });
      return { status: 200, ok: true, data: { ...screenshot, screenshot } };
    } catch (err) {
      return {
        status: 503,
        ok: false,
        error: {
          code: "BROWSER_UNAVAILABLE",
          message: err instanceof Error ? err.message : "Could not capture review screenshot",
        },
      };
    }
  }

  if (action === "challenges_list") {
    const challenges = browser.listAuthChallenges?.() ?? [];
    const vaultPluginProposals = listVaultPluginProposals(homeDir, (scope) =>
      allowedVaultPluginScope(store, policy, scope),
    );
    // Live operator metadata travels with the existing authenticated poll, never in stored history.
    // Refresh bounded 15s-cached detached CDP tab status so Cloud Portal favicons populate on boot.
    const profiles = store.listProfiles();
    const watchHosts = (
      await Promise.all(
        profiles.map(async (profile) => {
          try {
            await browser.getProfileRuntimeStatus(profile.id);
          } catch {
            // Best-effort passive liveness probe only.
          }
          const live = browser.getWatchStatus?.(profile.id);
          return live ? { profileId: profile.id, ...live } : null;
        }),
      )
    ).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    const controls = store.controls?.read().controls;
    const vaultHealth = getVaultHealth();
    const vaults = vaultHealth?.snapshot() ?? [];
    const vaultStates = liveVaultStates(vaults, controls?.vaults);
    const issues = providerIssues(
      vaults,
      controls?.vaults,
      vaultHealth?.paymentSnapshot(),
      controls?.payments,
    );
    return {
      status: 200,
      ok: true,
      data: { challenges, vaultPluginProposals, watchHosts, vaultStates, issues, loginService, serviceUpdate:deps.getServiceUpdate?.() },
    };
  }

  if (action === "skills_list") {
    const scope = {
      homeDir,
      nodeId: relayConfig.nodeId ?? null,
      visibleProfileIds: store.listProfiles().map((p) => p.id),
      grantedOrigins: store.listPolicies({ activeOnly: true }).map((p) => p.origin),
    };
    const skills = listSkillPreviews(scope);
    return { status: 200, ok: true, data: { skills } };
  }

  if (action === "vaults_keys") {
    const rawKeys = await listVaultKeyNamesForPortal(homeDir);
    const keys = rawKeys.map(({ vault, key, folder, boundOrigins, canBind }) => ({
      vault,
      key,
      ...(folder ? { folder } : {}),
      boundOrigins,
      ...(canBind ? { canBind: true as const } : {}),
    }));
    return { status: 200, ok: true, data: { keys } };
  }

  if (action === "vaults_infisical_scope") {
    const meta = readInfisicalScopeMetadata(homeDir);
    return {
      status: 200,
      ok: true,
      data: {
        configured: meta.configured,
        apiUrl: meta.apiUrl,
        projectId: meta.projectId,
        environment: meta.environment,
        folder: meta.folder,
        authMode: meta.authMode,
        cliInstalled: meta.cliInstalled,
      },
    };
  }

  if (action === "vaults_bindings") {
    if (store.getSettings().paused) {
      return {
        status: 403,
        ok: false,
        error: { code: "FORBIDDEN", message: "Vault bindings cannot be modified while paused." },
      };
    }
    const parsed = RelayVaultBindingSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        status: 400,
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid binding payload. Only non-secret reference metadata is accepted.",
        },
      };
    }
    const input = parsed.data;
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(input.origin);
    } catch {
      return {
        status: 400,
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "Use a valid exact HTTPS origin." },
      };
    }
    if (
      parsedOrigin.protocol !== "https:" ||
      parsedOrigin.username ||
      parsedOrigin.password ||
      input.origin.includes("*") ||
      parsedOrigin.search ||
      parsedOrigin.hash ||
      (parsedOrigin.pathname !== "/" && parsedOrigin.pathname !== "")
    ) {
      return {
        status: 400,
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Only exact HTTPS origins without paths, credentials, or wildcards are allowed.",
        },
      };
    }
    const assertEligible = () => {
      const profile = store.getProfile(input.profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", "Select an existing profile.");
      }
      if (profile.isProtected) {
        throw new HansonError("FORBIDDEN", "Bindings cannot be added to a protected profile.");
      }
      if (
        store.controls
          ?.read()
          .controls.vaults?.some((v) => v.id.toLowerCase() === input.vault.toLowerCase() && !v.enabled)
      ) {
        throw new HansonError("FORBIDDEN", "Selected vault provider is disabled.");
      }
    };
    try {
      assertEligible();
      const result = await bindScopedInfisicalKey(homeDir, input, undefined, assertEligible);
      clearTakeoverVaultSearchCache();
      if (result.created) {
        store.appendAudit({
          profileId: input.profileId,
          action: "relay.vault.binding.add",
          decision: "allow",
          reasonCode: "OK",
        });
      }
      return { status: result.created ? 201 : 200, ok: true, data: result };
    } catch (err) {
      if (err instanceof HansonError) {
        const status =
          err.code === "FORBIDDEN" ? 403 : err.code === "PROFILE_NOT_FOUND" ? 404 : 400;
        return {
          status,
          ok: false,
          error: { code: err.code, message: err.message },
        };
      }
      return {
        status: 400,
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "Could not save vault binding." },
      };
    }
  }

  if (action === "vault_plugin_decision") {
    const parsed = VaultPluginDecisionSchema.safeParse(payload);
    if (parsed.success && frame.profileId === "vault-setup" && relayConfig) {
      try {
        const { id, decision } = parsed.data;
        const proposal = decideVaultPluginProposal(homeDir, id, decision === "approve", (scope) =>
          allowedVaultPluginScope(store, policy, scope),
        );
        store.appendAudit({
          clientId: proposal.clientId,
          profileId: proposal.profileId,
          origin: proposal.origin,
          action: "relay.vault_plugin.decision",
          decision: decision === "approve" ? "allow" : "deny",
          reasonCode: decision.toUpperCase(),
        });
        return { status: 200, ok: true, data: { complete: true } };
      } catch {
        /* Do not expose adapter details or the reason a scope was revoked. */
      }
    }
    return {
      status: 403,
      ok: false,
      error: { code: "FORBIDDEN", message: "Vault request unavailable." },
    };
  }

  if (action === "daemon_update") {
    if (frame.profileId !== "daemon-update" || store.getSettings().paused) {
      return {
        status: 403,
        ok: false,
        error: { code: "FORBIDDEN", message: "Daemon update unavailable while paused." },
      };
    }
    const result = await triggerDaemonUpdate("relay",
      typeof payload?.targetVersion === "string" ? payload.targetVersion : undefined, () => !checkFresh(),
      parseUpdateRequest(payload));
    return { status: 200, ok: true, data: result };
  }

  if (action === "challenge_respond") {
    const challengeId = typeof payload?.challengeId === "string" ? payload.challengeId.trim() : "";
    if (!challengeId) {
      return {
        status: 400,
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "Challenge ID is required" },
      };
    }
    // Fail closed: plaintext formValues are strictly forbidden over Relay.
    if (payload?.formValues !== undefined) {
      store.appendAudit({
        action: "relay.challenge.respond",
        decision: "deny",
        reasonCode: "E2EE_REQUIRED",
      });
      return {
        status: 400,
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Plaintext formValues are rejected over Relay; submit E2EE sealedFormValues.",
        },
      };
    }
    const resolvedBySurface: ChallengeResolvedSurface | undefined =
      payload?.resolvedBySurface === "chat"
        ? "chat"
        : payload?.resolvedBySurface === "portal"
          ? "portal"
          : undefined;
    const responder = browser as RelayExtendedChallengeResponder;
    const result = await responder.respondAuthChallenge?.(challengeId, {
      action:
        typeof payload?.action === "string"
          ? payload.action
          : typeof payload?.decision === "string"
            ? payload.decision
            : undefined,
      code: typeof payload?.code === "string" ? payload.code : undefined,
      encryptedCode: typeof payload?.encryptedCode === "string" ? payload.encryptedCode : undefined,
      sealedFormValues:
        typeof payload?.sealedFormValues === "string" ? payload.sealedFormValues : undefined,
      ...(typeof payload?.saveToVault === "boolean" ? { saveToVault: payload.saveToVault } : {}),
      ...(resolvedBySurface ? { resolvedBySurface } : {}),
      viaRelay: true,
      rememberAccount: payload?.rememberAccount === true,
      accountHandle:
        typeof payload?.accountHandle === "string"
          ? payload.accountHandle
          : typeof payload?.selectedId === "string"
            ? payload.selectedId
            : undefined,
      accountHandles: Array.isArray(payload?.accountHandles)
        ? payload.accountHandles.filter((x): x is string => typeof x === "string")
        : Array.isArray(payload?.selectedIds)
          ? payload.selectedIds.filter((x): x is string => typeof x === "string")
          : undefined,
      secretHandle:
        typeof payload?.secretHandle === "string"
          ? payload.secretHandle
          : typeof payload?.selectedId === "string"
            ? payload.selectedId
            : undefined,
    });
    store.appendAudit({
      action: "relay.challenge.respond",
      decision: result?.ok ? "allow" : "deny",
      reasonCode: result?.status?.toUpperCase() ?? "CHALLENGE_NOT_FOUND",
    });
    if (result?.ok) {
      eventBus.publish("challenge");
    }
    const failStatus =
      !result || result.status === "not_found"
        ? 404
        : result.status === "portal_only_required"
          ? 403
          : 400;
    return result?.ok
      ? { status: 200, ok: true, data: result }
      : {
          status: failStatus,
          ok: false,
          error: {
            code:
              failStatus === 403
                ? "FORBIDDEN"
                : failStatus === 400
                  ? "VALIDATION_ERROR"
                  : "CHALLENGE_NOT_FOUND",
            message:
              failStatus === 403
                ? "Sensitive challenge responses are restricted to Control Portal"
                : failStatus === 400
                  ? (result?.errorCode ?? "Invalid challenge response action or selection")
                  : "Challenge not found or expired",
          },
        };
  }

  if (action === "challenge_cancel") {
    const challengeId = typeof payload?.challengeId === "string" ? payload.challengeId.trim() : "";
    if (!challengeId) {
      return {
        status: 400,
        ok: false,
        error: { code: "VALIDATION_ERROR", message: "Challenge ID is required" },
      };
    }
    const canceled = browser.cancelAuthChallenge?.(challengeId) ?? false;
    store.appendAudit({
      action: "relay.challenge.cancel",
      decision: "allow",
      reasonCode: canceled ? "CHALLENGE_CANCELED" : "CHALLENGE_NOT_FOUND",
    });
    if (canceled) {
      eventBus.publish("challenge");
    }
    return { status: 200, ok: true, data: { canceled, challengeId } };
  }

  return null;
}
