import type { Page } from "playwright-core";
import { assertSafeProfileId, HansonError } from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import { getActiveRequestSignal } from "../../core/recovery";
import {
  diagnoseMappedAccount,
  listResolvedVaultBindings,
  readCredentialFromProviders,
} from "../credential-provider";
import { signInGoogle } from "../google-login";
import {
  detectAuthWallHeuristics,
  executeHeuristicSignIn,
  localLogin,
  loginSite,
} from "../local-login";
import { detectPageAuthStatus } from "../page-ops";
import type { OwnedClientTab } from "../tab-manager";
import { runTakeoverVault, type TakeoverVaultRequest } from "../takeover-vault";
import { validateTakeoverOrigin } from "../../server/takeover-guard";
import type { ResolvedVaultBinding } from "../vault/bindings";
import { runtimeYieldForHumanActivity } from "./tab-operations";
import type { RuntimeContext } from "./types";

export function isGoogleSignInOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === "accounts.google.com" || host === "google.com" || host.endsWith(".google.com");
  } catch {
    return false;
  }
}

export function hasTakeoverVaultEntry(
  ctx: Pick<RuntimeContext, "homeDir" | "store">,
  id: string,
  origin: string,
): boolean {
  const vaults = ctx.store?.controls?.read().controls.vaults;
  if (loginSite(ctx.homeDir, id, origin, vaults)) return true;
  if (listResolvedVaultBindings(ctx.homeDir, id, origin, "login", vaults).length > 0) return true;
  if (isGoogleSignInOrigin(origin)) {
    const diag = diagnoseMappedAccount(
      ctx.homeDir,
      id,
      origin === "https://accounts.google.com" ? origin : undefined,
      vaults,
    );
    return diag.ok && diag.binding.flow === "google";
  }
  return false;
}

export async function runtimeTakeoverVault(
  ctx: RuntimeContext,
  id: string,
  request: TakeoverVaultRequest,
) {
  const authorize = () => {
    ctx.assertTakeoverAllowed(id);
    const page = ctx.takeoverSessions.requireVaultPage(id, request);
    validateTakeoverOrigin(ctx.store!, id, page.url(), "autofill");
    return page;
  };
  return runTakeoverVault(ctx.homeDir, id, request, authorize, ctx.store?.controls?.read().controls.vaults);
}

export async function runtimeAutofill(
  ctx: RuntimeContext,
  id: string,
  origin: string,
): Promise<void> {
  ctx.assertTakeoverAllowed(id);
  if (ctx.takeoverSessions.isActive(id)) {
    throw new HansonError("FORBIDDEN", "Select a login in the active Take Over session.");
  }
  if (!ctx.store?.recovery?.state(id).paused || ctx.store.getPaused()) {
    throw new HansonError("FORBIDDEN", "Profile must be paused for operator takeover before autofill.");
  }
  const page = ctx.getDedicatedTakeoverPage(id);
  if (!page) {
    throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available. Start takeover first.");
  }
  const vaults = ctx.store.controls?.read().controls.vaults;
  const pageOrigin = ctx.policy.normalizeOrigin(page.url());
  const site = loginSite(ctx.homeDir, id, origin, vaults);
  if (site) {
    if (await localLogin(page, site, false)) {
      return;
    }
    const wall = pageOrigin ? await detectAuthWallHeuristics(page, pageOrigin).catch(() => null) : null;
    if (wall?.blocker) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "MFA, passkey, or CAPTCHA detected. Complete verification directly in the takeover view.",
        { reasonCode: "mfa_or_captcha" },
      );
    }
    if (wall?.hasAccountChooser) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Account chooser detected. Select your account in the takeover view, then retry autofill.",
        { reasonCode: "account_chooser" },
      );
    }
    throw new HansonError(
      "SESSION_EXPIRED",
      "Local autofill could not match the sign-in fields on this page. Type or paste directly in the takeover view.",
      { reasonCode: "form_mismatch" },
    );
  }

  if (isGoogleSignInOrigin(origin) || isGoogleSignInOrigin(pageOrigin)) {
    const diag = diagnoseMappedAccount(
      ctx.homeDir,
      id,
      pageOrigin === "https://accounts.google.com" ? pageOrigin : undefined,
      vaults,
    );
    if (diag.ok && diag.binding.flow === "google") {
      const googleBinding = diag.binding;
      const alreadyOnGoogleAuth = pageOrigin === "https://accounts.google.com";
      const status = await signInGoogle(
        page,
        googleBinding.username,
        false,
        () => readCredentialFromProviders(googleBinding.sources, googleBinding.passwordKey),
        { skipNavigate: alreadyOnGoogleAuth },
      );
      if (status === "verified") return;
      if (status === "unexpected-origin") {
        const landedOrigin = ctx.policy.normalizeOrigin(page.url());
        if (
          landedOrigin &&
          landedOrigin !== "https://accounts.google.com" &&
          (await detectPageAuthStatus(page, null)) === "authenticated"
        ) {
          return;
        }
      }
      if (status === "chooser") {
        throw new HansonError(
          "SESSION_EXPIRED",
          "Account chooser detected. Select your account in the takeover view, then retry autofill.",
          { reasonCode: "account_chooser" },
        );
      }
      if (status === "challenge") {
        throw new HansonError(
          "SESSION_EXPIRED",
          "2-Step Verification or CAPTCHA required. Complete verification directly in the takeover view.",
          { reasonCode: "mfa_or_captcha" },
        );
      }
      if (status === "vault-unavailable") {
        throw new HansonError(
          "SESSION_EXPIRED",
          "Local password vault is locked or unavailable. Unlock your vault or type directly in the takeover view.",
          { reasonCode: "vault_unavailable" },
        );
      }
      if (status === "different-account") {
        throw new HansonError(
          "SESSION_EXPIRED",
          "A different Google account is shown on this page. Switch accounts in the takeover view.",
          { reasonCode: "different_account" },
        );
      }
      const landedOrigin = ctx.policy.normalizeOrigin(page.url());
      const wall = landedOrigin ? await detectAuthWallHeuristics(page, landedOrigin).catch(() => null) : null;
      if (wall?.blocker) {
        throw new HansonError(
          "SESSION_EXPIRED",
          "2-Step Verification or CAPTCHA required. Complete verification directly in the takeover view.",
          { reasonCode: "mfa_or_captcha" },
        );
      }
      if (wall?.hasAccountChooser) {
        throw new HansonError(
          "SESSION_EXPIRED",
          "Account chooser detected. Select your account in the takeover view, then retry autofill.",
          { reasonCode: "account_chooser" },
        );
      }
      throw new HansonError(
        "SESSION_EXPIRED",
        "Google sign-in needs manual input to finish. Type or tap directly in the takeover view.",
        { reasonCode: status },
      );
    }
    if (!diag.ok && diag.reason === "ambiguous-binding") {
      throw new HansonError(
        "SESSION_EXPIRED",
        `Multiple Google vault bindings (${diag.matchedCount}) match this profile. Sign in manually or keep a single Google binding.`,
        { reasonCode: "ambiguous_binding" },
      );
    }
    if (!diag.ok && diag.reason === "provider-disabled") {
      throw new HansonError(
        "SESSION_EXPIRED",
        "The configured local password vault is disabled in Hub controls. Enable it or type directly in the takeover view.",
        { reasonCode: "provider_disabled" },
      );
    }
  }

  throw new HansonError(
    "SESSION_EXPIRED",
    "No local vault login binding is configured for this site. Use the keyboard or Send text bar to sign in.",
    { reasonCode: "no_binding" },
  );
}

export async function runtimeVerifyVaultLogin(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  binding: ResolvedVaultBinding,
  current: () => boolean,
): Promise<boolean> {
  const id = assertSafeProfileId(profileId);
  const origin = binding.origin;
  const target = ctx.tabs.getExistingTab(id, clientId);
  if (!target || target.page.isClosed() || ctx.policy.normalizeOrigin(target.page.url()) !== origin) return false;
  return ctx.enqueueClientOp(id, clientId, () =>
    ctx.enqueueProfileWrite(id, async () => {
      const tab = await ctx.requireExistingClientTab(clientId, id, target.tabId);
      const authorize = () =>
        !getActiveRequestSignal()?.aborted &&
        tab === target &&
        !tab.page.isClosed() &&
        ctx.tabs.getExistingTab(id, clientId) === tab &&
        ctx.policy.normalizeOrigin(tab.page.url()) === origin &&
        !ctx.store?.recovery?.state(id).paused &&
        current();
      if (!authorize()) return false;
      await runtimeYieldForHumanActivity(ctx, tab);
      if (!authorize()) return false;
      let verified = false;
      const submit = () =>
        executeHeuristicSignIn({
          page: tab.page,
          binding,
          clientId,
          profileId: id,
          expectedOrigin: origin,
          authorize,
          challenges: ctx.authChallenges,
          circuitBreaker: ctx.signInBreaker,
          takeoverUrl: "",
          onVerifiedCredentialSubmit: () => {
            verified = true;
          },
        });
      const result = await (tab.humanActivity ? tab.humanActivity.runAsAgent(submit) : submit());
      return result.status === "signed_in" && verified && authorize();
    }),
  );
}

/**
 * Attempt zero-tap local vault authentication on a `sign_in_wall` / `needs_reauth` origin
 * strictly on the host machine BEFORE escalating to human takeover.
 */
export async function runtimeTryZeroTapLocalLogin(
  ctx: RuntimeContext,
  clientId: string,
  safeId: string,
  tab: OwnedClientTab,
  origin: string,
  targetUrl: string,
): Promise<boolean> {
  // Require explicit "allow" from agentSecretsSignIn policy (fail closed if evaluator is absent) and bounded sign-in breaker.
  const secretDecision = ctx.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
  if (secretDecision?.mode !== "allow") {
    return false;
  }
  const site = loginSite(ctx.homeDir, safeId, origin, ctx.store?.controls?.read().controls.vaults);
  if (
    !site ||
    !site.unattended ||
    !ctx.policy.evaluateNavigation(clientId, safeId, origin).allowed ||
    !ctx.store?.recovery ||
    ctx.store.getPaused() ||
    ctx.store.getProfile(safeId)?.isProtected ||
    ctx.store.getProfile(safeId)?.unmanaged ||
    ctx.store.recovery.state(safeId).pending
  ) {
    return false;
  }
  const alone = [...ctx.opQueues.keys()].filter((k) => k.startsWith(safeId + ":")).length === 1;
  if (!alone) {
    return false;
  }
  const policy = ctx.store.getActivePolicy(clientId, safeId, origin);
  const controlsSnapshot = ctx.store.controls?.read().controls;
  const optOutAllowed = controlsSnapshot
    ? !resolveControls(controlsSnapshot, { profileId: safeId, origin, clientId }).strictMode
    : false;
  const originTrusted = (policy?.origin === origin && policy.grantedBy !== "agent") || optOutAllowed;
  if (!originTrusted) {
    return false;
  }
  if (!ctx.signInBreaker.tryReserve(safeId, origin)) {
    return false;
  }
  ctx.store.recovery.pause(safeId, origin);
  ctx.onPendingRequestCreated();
  let login: Page | undefined;
  let resumed = false;
  try {
    login = await tab.page.context().newPage();
    if (
      (await localLogin(login, site, true)) &&
      !ctx.store.getPaused() &&
      ctx.policy.evaluateNavigation(clientId, safeId, targetUrl).allowed
    ) {
      ctx.signInBreaker.reset(safeId, origin);
      ctx.store.recovery.resume(safeId, null);
      resumed = true;
      return true;
    }
    return false;
  } finally {
    ctx.signInBreaker.releaseInFlight(safeId, origin);
    if (login) {
      await login.close().catch(() => {});
    }
    // Never leave `recovery.paused = 1` latched if zero-tap autofill failed or threw with no pending write.
    if (!resumed) {
      const st = ctx.store.recovery.state(safeId);
      if (st.paused && !st.pending) {
        ctx.store.recovery.resume(safeId, null);
      }
    }
  }
}
