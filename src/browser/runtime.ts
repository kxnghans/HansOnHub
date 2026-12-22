import type { Page } from "playwright-core";
import {
  detectAndSurfaceActiveChallenge,
  detectAuthWallHeuristics,
  executeHeuristicInsertSecret,
  executeHeuristicSignIn,
  executeHeuristicSubmitOtp,
  getPageId,
  localLogin,
  loginSite,
  SignInChallengeRegistry,
  SignInCircuitBreaker,
  verifiedAccount,
} from "./local-login";
import {
  diagnoseMappedAccount,
  listResolvedVaultBindings,
  readCredentialFromProviders,
  resolveVaultBindingByHandle,
  resolveVaultBindingByHandleAsync,
} from "./credential-provider";
import { signInGoogle } from "./google-login";
import { allowedVaultPluginScope, listVaultPluginBindings } from "./vault-plugin-proposals";
import { ChallengeE2eeBox } from "../crypto/challenge-e2ee";
import { findRememberedVaultAccount, selectRememberedVaultAccount, rememberVaultAccount } from "./remembered-vault-account";
import { cancelDownloads } from "./download-jobs";
import { detectPageAuthStatus } from "./page-ops";
import path from "node:path";
import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
  type BlockedOriginSummary,
  type BrowserRuntimeState,
  type DiscoveredBrowser,
  type IBrowserRuntime,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type LaunchProfileOptions,
  type NavigateResult,
  type ReadPageOptions,
  type ReadPageResult,
  type ScreenshotOptions,
  type ScreenshotResult,
  type AgentAuthBlockerPayload,
  type ApprovalReviewScreenshotResult,
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
} from "../contracts";
import { discoverBrowser as discoverLocalBrowser } from "./discovery";
import { BlockedOriginTracker } from "./interceptor";
import {
  describeBrowserInternalPage,
  restartBlockerHint,
} from "./internal-page-hints";
import { getPageTargetId, ProfileBrowserLauncher, type AttachedBrowserHandle } from "./launcher";
import {
  captureLazyReviewScreenshot,
  checkSessionStatus,
  executeInteraction,
  navigatePage,
  readPage,
  setPageViewport,
  takeScreenshot,
} from "./page-ops";
import { InteractionPacer, resolvePaceMinIntervalMs } from "./pacing";
import { resolveControls } from "../contracts/controls";
import { SessionKeepAlive } from "./session-keepalive";
import { TakeoverSessionManager, type TakeoverFrameSnapshot, type TakeoverInputEvent, type TakeoverStreamOptions } from "./takeover-session";
import { TakeoverTargets } from "./takeover-targets";
import { ClientTabManager, type OwnedClientTab } from "./tab-manager";

export interface PlaywrightBrowserRuntimeOptions {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  pacer?: InteractionPacer;
  paceMinIntervalMs?: number;
}

/**
 * Concrete `IBrowserRuntime` orchestrating detached Chromium lifecycle,
 * per-client tab isolation, default-deny CDP/Playwright request interception,
 * and bounded page operations.
 */
export class PlaywrightBrowserRuntime implements IBrowserRuntime {
  private readonly homeDir: string;
  private readonly policy: IPolicyEvaluator;
  private readonly store?: IStateStore;
  private readonly launchingRoots = new Set<string>();
  private readonly fallbackNotified = new Set<string>();
  private readonly authChallenges = new SignInChallengeRegistry();
  private readonly signInBreaker = new SignInCircuitBreaker();
  private readonly challengeE2ee = new ChallengeE2eeBox();
  private challengeE2eePublicJwk: JsonWebKey | null = null;
  private readonly launcher: ProfileBrowserLauncher;
  private readonly blockedOrigins: BlockedOriginTracker;
  private readonly pacer: InteractionPacer;
  private readonly tabs: ClientTabManager;
  private readonly keepAlive: SessionKeepAlive;
  private readonly takeoverSessions = new TakeoverSessionManager();
  private readonly takeoverPages = new Map<string, Page>();
  private readonly borrowedTakeoverPages = new WeakSet<Page>();
  private readonly takeoverTargets = new TakeoverTargets<{ tab: OwnedClientTab; page: Page; url: string }>();
  private readonly profileRestarts = new Map<string, Promise<void>>();
  onActivity?: (active:boolean)=>void;
  private readonly opQueues = new Map<string, Promise<unknown>>();
  private readonly profileWriteQueues = new Map<string, Promise<unknown>>();

  constructor(options: PlaywrightBrowserRuntimeOptions) {
    this.homeDir = path.resolve(options.homeDir);
    this.policy = options.policy;
    this.store = options.store;
    this.store?.controls?.subscribe(()=>cancelDownloads(owner=>owner.homeDir===this.homeDir &&
      (!this.store?.getProfile(owner.profileId)?.stagingEnabled ||
        this.store?.getClient(owner.clientId)?.revokedAt!==null ||
        this.store?.getPaused()===true ||
        this.store?.recovery?.state(owner.profileId).paused===true ||
        !this.policy.evaluateNavigation(owner.clientId,owner.profileId,owner.origin).allowed)));
    this.launcher = new ProfileBrowserLauncher(this.homeDir);
    this.blockedOrigins = new BlockedOriginTracker({ store: this.store });
    this.pacer =
      options.pacer ??
      new InteractionPacer({
        minIntervalMs: options.paceMinIntervalMs ?? resolvePaceMinIntervalMs(process.env),
      });
    this.tabs = new ClientTabManager(this.policy, this.blockedOrigins);

    this.keepAlive = new SessionKeepAlive({
      isProfileIdle: (profileId) => this.isProfileIdle(profileId),
      getAttachedContext: (profileId) => this.launcher.getAttachedHandle(profileId)?.context ?? null,
    });
    this.keepAlive.start();
    // Pre-warm ephemeral RSA-OAEP public key so OTP challenges advertise E2EE immediately.
    void this.challengeE2ee.getPublicKeyJwk().then((jwk) => {
      this.challengeE2eePublicJwk = jwk;
    }).catch(() => {});

    this.launcher.onProfileDisconnected((profileId) => {
      this.pacer.clear(profileId);
      this.keepAlive.clearProfile(profileId);
      this.takeoverPages.delete(profileId);
      void this.takeoverSessions.stop(profileId);
      void this.tabs.releaseProfile(profileId);
    });
  }

  private readonly watchedChallengePages = new WeakSet<Page>();
  private readonly pendingBreakerResets = new WeakMap<
    Page,
    Array<{ profileId: string; challengeOrigin: string; requestedOrigin?: string }>
  >();

  private rememberBreakerReset(
    page: Page,
    profileId: string,
    challengeOrigin: string,
    requestedOrigin?: string,
  ): void {
    let entries = this.pendingBreakerResets.get(page);
    if (!entries) {
      entries = [];
      this.pendingBreakerResets.set(page, entries);
    }
    const exists = entries.some(
      (e) =>
        e.profileId === profileId &&
        e.challengeOrigin === challengeOrigin &&
        e.requestedOrigin === requestedOrigin,
    );
    if (!exists) {
      entries.push({ profileId, challengeOrigin, ...(requestedOrigin ? { requestedOrigin } : {}) });
    }
  }

  private watchPageChallenges(page: Page): void {
    if (this.watchedChallengePages.has(page)) return;
    this.watchedChallengePages.add(page);
    const pageId = getPageId(page);
    page.on("close", () => {
      this.pendingBreakerResets.delete(page);
      this.authChallenges.invalidateByPage(pageId, null);
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      this.authChallenges.invalidateByPage(pageId, frame.url(), (retired) => {
        if (
          retired.kind === "phone_push" ||
          retired.kind === "qr_link" ||
          retired.kind === "qr_opaque"
        ) {
          this.rememberBreakerReset(page, retired.profileId, retired.origin, retired.requestedOrigin);
        }
      });
    });
  }

  private resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null {
    if (!pageId) return null;
    const candidates: Page[] = [tab.page, ...tab.interceptor.getAllowedPopups()];
    for (const candidate of candidates) {
      if (!candidate.isClosed() && getPageId(candidate) === pageId) {
        return candidate;
      }
    }
    return null;
  }

  private clearPassiveAndResetBreakers(profileId: string, origin: string, page: Page): void {
    const requestedOrigins = this.authChallenges.clearPassiveByOrigin(profileId, origin, getPageId(page));
    const settledOrigin = !page.isClosed() ? this.policy.normalizeOrigin(page.url()) : null;
    const pending = this.pendingBreakerResets.get(page);
    if (pending && pending.length > 0 && settledOrigin) {
      const remaining: typeof pending = [];
      for (const entry of pending) {
        if (
          entry.profileId === profileId &&
          (entry.challengeOrigin === settledOrigin || entry.requestedOrigin === settledOrigin)
        ) {
          this.signInBreaker.reset(profileId, entry.challengeOrigin);
          this.keepAlive.markSignedIn(profileId, entry.challengeOrigin);
          if (entry.requestedOrigin) {
            this.signInBreaker.reset(profileId, entry.requestedOrigin);
            this.keepAlive.markSignedIn(profileId, entry.requestedOrigin);
          }
        } else {
          remaining.push(entry);
        }
      }
      if (remaining.length > 0) this.pendingBreakerResets.set(page, remaining);
      else this.pendingBreakerResets.delete(page);
    }
    if (requestedOrigins.length > 0 && settledOrigin === origin) {
      this.signInBreaker.reset(profileId, origin);
      for (const reqOrigin of requestedOrigins) {
        this.signInBreaker.reset(profileId, reqOrigin);
        this.keepAlive.markSignedIn(profileId, reqOrigin);
      }
    }
  }

  private rememberTakeoverTarget(tab: OwnedClientTab, page: Page = tab.page): string | undefined {
    const url = page.url();
    if (page.isClosed() || !url.startsWith("https://") ||
        !this.policy.evaluateNavigation(tab.clientId, tab.profileId, url).allowed) return undefined;
    return this.takeoverTargets.remember(
      { tab, page, url },
      Date.now(),
      (existing, next) => existing.tab === next.tab && existing.page === next.page && existing.url === next.url,
    );
  }

  private attachTakeoverTarget<T extends NavigateResult | ReadPageResult>(result: T, tab: OwnedClientTab, page: Page = tab.page): T {
    if (result.authStatus !== "needs_reauth") return result;
    const id = this.rememberTakeoverTarget(tab, page);
    return id ? { ...result, takeoverHandoffId: id } : result;
  }

  /** Operator session only: turn the exact, still-owned tab into a human takeover without navigating it. */
  private async takeOverObservedTab(id: string, handoffId: string, confirm: boolean, requestedOrigin?: string) {
    const recovery = this.store?.recovery;
    const profile = this.store?.getProfile(id);
    const target = this.takeoverTargets.get(handoffId);
    const fail = () => new HansonError("BROWSER_UNAVAILABLE", "The exact sign-in tab is no longer available. Refresh the sign-in task.");
    if (!target || target.tab.profileId !== id || !confirm || !recovery || !profile || profile.isProtected || this.store?.getPaused()) {
      throw fail();
    }
    const { tab, page, url } = target;
    const currentOrigin = this.policy.normalizeOrigin(url);
    const previous = recovery.state(id);
    const work = [...this.opQueues].filter(([key]) => key.startsWith(id + ":"));
    // An exact auth handoff must not displace a different operator takeover or journal entry.
    const check = () => {
      const ongoing = recovery.state(id);
      const active = this.getDedicatedTakeoverPage(id);
      if ((active && active !== page) || ongoing.pending ||
          (ongoing.paused && ongoing.origin && ongoing.origin !== currentOrigin) ||
          !currentOrigin || (requestedOrigin && requestedOrigin !== currentOrigin) ||
          this.store?.getPaused() || this.store?.getProfile(id)?.isProtected ||
          page.isClosed() || page.url() !== url ||
          this.tabs.requireOwnedTab(id, tab.clientId, tab.tabId) !== tab ||
          (page !== tab.page && !tab.interceptor.getAllowedPopups().includes(page)) ||
          page.context() !== this.launcher.getAttachedHandle(id)?.context ||
          !this.policy.evaluateNavigation(tab.clientId, id, url).allowed ||
          (this.policy.evaluateScreenshot && !this.policy.evaluateScreenshot(tab.clientId, id, url).allowed)) throw fail();
    };
    check();
    recovery.pause(id, currentOrigin ?? undefined);
    try {
      cancelDownloads(owner=>owner.homeDir===this.homeDir && owner.profileId===id);
      await Promise.allSettled(work.map(([, task]) => task));
      check();
      this.borrowedTakeoverPages.add(page);
      this.takeoverPages.set(id, page);
      await page.bringToFront();
      check();
      await this.takeoverSessions.start(id, page, {
        hasVaultEntry: Boolean(currentOrigin && this.hasTakeoverVaultEntry(id, currentOrigin)),
      });
    } catch {
      if (this.takeoverPages.get(id) === page) this.takeoverPages.delete(id);
      await this.takeoverSessions.stop(id).catch(() => {});
      if (!previous.paused && !recovery.state(id).pending) recovery.resume(id, null);
      throw fail();
    }
  }

  public async takeOver(id: string, confirm: boolean, origin?: string, options?: { remote?: boolean; handoffId?: string }) {
    const profile = this.store?.getProfile(id);
    if (!profile || !this.store?.recovery || profile.unmanaged) {
      throw new HansonError("FORBIDDEN", "Take over requires a managed profile.");
    }
    if (options?.handoffId) {
      if (!options.remote) throw new HansonError("FORBIDDEN", "Use the remote operator handoff for this sign-in tab.");
      return this.takeOverObservedTab(id, options.handoffId, confirm, origin);
    }
    const work = [...this.opQueues].filter(([key]) => key.startsWith(id + ":"));
    if (work.length && !confirm) throw new HansonError("PROFILE_PAUSED", "Another client is active. Confirm to wait for it.");
    this.store.recovery.pause(id, origin);
    cancelDownloads(owner=>owner.homeDir===this.homeDir && owner.profileId===id);
    await Promise.allSettled(work.map(([, task]) => task));
    const runtime = await this.attachProfile(id);
    const remote = options?.remote === true;
    if (remote) {
      // Remote interactive takeover works directly over CDP screencast even on headless/cloud nodes.
      if (!runtime) await this.launchProfile(id, { headless: true });
    } else {
      if (runtime?.headless) await this.stopProfileBrowser(id);
      if (!runtime || runtime.headless) await this.launchProfile(id, { headless: false });
    }
    const context = this.launcher.getAttachedHandle(id)?.context;
    if (!context) throw new HansonError("BROWSER_UNAVAILABLE", "Profile remains paused. Retry Take over.");
    // Human sign-in reuses the profile's dedicated takeover tab (never an agent tab or leaked duplicates).
    const existingTakeover = this.takeoverPages.get(id);
    const page =
      existingTakeover && !this.borrowedTakeoverPages.has(existingTakeover) &&
        !existingTakeover.isClosed() && existingTakeover.context() === context
        ? existingTakeover
        : await context.newPage();
    if (existingTakeover !== page) {
      this.takeoverPages.set(id, page);
      page.once("close", () => {
        if (this.takeoverPages.get(id) === page) this.takeoverPages.delete(id);
      });
    }
    // Disconnect the previous stream before navigating or switching back to local control.
    await this.takeoverSessions.stop(id);
    if (origin && (existingTakeover !== page || this.policy.normalizeOrigin(page.url()) !== origin)) {
      await page.goto(origin, { waitUntil: "domcontentloaded" });
    }
    await page.bringToFront();
    if (remote) {
      const hasVaultEntry = Boolean(origin && this.hasTakeoverVaultEntry(id, origin));
      await this.takeoverSessions.start(id, page, { hasVaultEntry });
    }
  }

  public async getTakeoverTargetId(id: string): Promise<string | undefined> {
    const page = this.getDedicatedTakeoverPage(id);
    return page && getPageTargetId(page);
  }

  public async startTakeoverStream(
    id: string,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    if (!this.store?.recovery?.state(id).paused) {
      throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to stream frames.");
    }
    const page = this.getDedicatedTakeoverPage(id);
    if (!page || page.isClosed()) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available.");
    }
    const origin = this.policy.normalizeOrigin(page.url()) ?? this.store.recovery.state(id).origin ?? undefined;
    const hasVaultEntry =
      options?.hasVaultEntry ?? Boolean(origin && this.hasTakeoverVaultEntry(id, origin));
    return this.takeoverSessions.start(id, page, { ...options, hasVaultEntry });
  }

  public async getTakeoverFrame(id: string): Promise<TakeoverFrameSnapshot | null> {
    if (!this.store?.recovery?.state(id).paused) {
      return null;
    }
    return this.takeoverSessions.getLatestFrame(id);
  }

  public async sendTakeoverInput(
    id: string,
    event: TakeoverInputEvent,
  ): Promise<TakeoverFrameSnapshot | null> {
    if (!this.store?.recovery?.state(id).paused) {
      throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to accept remote input.");
    }
    return this.takeoverSessions.dispatchInput(id, event);
  }

  public async stopTakeoverStream(id: string): Promise<void> {
    await this.takeoverSessions.stop(id);
    const page = this.getDedicatedTakeoverPage(id);
    this.takeoverPages.delete(id);
    if (!page || this.borrowedTakeoverPages.has(page)) return;
    // Never close Chromium's last window, but do not leave the login screen exposed.
    if (page.context().pages().some(other => other !== page && !other.isClosed())) {
      await page.close().catch(() => {});
    } else {
      await page.goto("about:blank").catch(() => {});
    }
  }

  public hasActiveTakeover(): boolean {
    return this.takeoverSessions.hasAnyActive();
  }

  private getDedicatedTakeoverPage(id: string): Page | undefined {
    const page = this.takeoverPages.get(id);
    if (page && !page.isClosed() && page.context() === this.launcher.getAttachedHandle(id)?.context) return page;
    return undefined;
  }

  private isGoogleSignInOrigin(origin: string | null | undefined): boolean {
    if (!origin) return false;
    try {
      const host = new URL(origin).hostname.toLowerCase();
      return host === "accounts.google.com" || host === "google.com" || host.endsWith(".google.com");
    } catch {
      return false;
    }
  }

  private hasTakeoverVaultEntry(id: string, origin: string): boolean {
    const vaults = this.store?.controls?.read().controls.vaults;
    if (loginSite(this.homeDir, id, origin, vaults)) return true;
    if (listResolvedVaultBindings(this.homeDir, id, origin, "login", vaults).length > 0) return true;
    if (this.isGoogleSignInOrigin(origin)) {
      const diag = diagnoseMappedAccount(this.homeDir, id, undefined, vaults);
      return diag.ok && diag.binding.flow === "google";
    }
    return false;
  }

  private isOriginAllowedForProfile(id: string, origin: string): boolean {
    const profile = this.store?.getProfile(id);
    if (!profile) return false;
    const controls = this.store?.controls?.read().controls;
    const resolved = controls && resolveControls(controls, { profileId: id, origin });
    const optOutAllowed = !profile.isProtected && (resolved
      ? resolved.read && !resolved.strictMode
      : profile.browseMode === "open_browsing");
    if (optOutAllowed) return true;
    return (
      this.store?.listPolicies({ profileId: id, activeOnly: true }).some(
        (p) => p.readAllowed && (p.origin === origin || this.policy.evaluateNavigation(p.clientId, id, origin).allowed),
      ) ?? false
    );
  }

  private isPostLoginRedirectAllowed(id: string, fromOrigin: string, toOrigin: string | null): boolean {
    if (!toOrigin || !toOrigin.startsWith("https://")) return false;
    if (fromOrigin === toOrigin) return true;
    try {
      const fromHost = new URL(fromOrigin).hostname.toLowerCase();
      const toHost = new URL(toOrigin).hostname.toLowerCase();
      const isIdpHost =
        fromHost === "accounts.google.com" ||
        fromHost === "login.yahoo.com" ||
        fromHost === "login.microsoftonline.com" ||
        fromHost === "login.live.com" ||
        fromHost === "appleid.apple.com" ||
        fromHost === "idmsa.apple.com" ||
        /^(accounts|login|auth|sso|signin)\./.test(fromHost);
      const fromParts = fromHost.split(".");
      const toParts = toHost.split(".");
      const sameRegistrableSite =
        fromParts.length >= 2 &&
        toParts.length >= 2 &&
        fromParts.slice(-2).join(".") === toParts.slice(-2).join(".");
      if (sameRegistrableSite) return true;
      if (isIdpHost && this.isOriginAllowedForProfile(id, toOrigin)) return true;
      return false;
    } catch {
      return false;
    }
  }

  public async autofill(id: string, origin: string) {
    if (!this.store?.recovery?.state(id).paused || this.store.getPaused()) {
      throw new HansonError("FORBIDDEN", "Profile must be paused for operator takeover before autofill.");
    }
    const page = this.getDedicatedTakeoverPage(id);
    if (!page) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available. Start takeover first.");
    }
    const vaults = this.store.controls?.read().controls.vaults;
    const pageOrigin = this.policy.normalizeOrigin(page.url());
    const site = loginSite(this.homeDir, id, origin, vaults);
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

    if (this.isGoogleSignInOrigin(origin) || this.isGoogleSignInOrigin(pageOrigin)) {
      const diag = diagnoseMappedAccount(this.homeDir, id, undefined, vaults);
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
          const landedOrigin = this.policy.normalizeOrigin(page.url());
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
        const landedOrigin = this.policy.normalizeOrigin(page.url());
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

  public async resumeProfile(
    id: string,
    pending: string | null,
    origin?: string,
    options?: { force?: boolean },
  ) {
    const recovery = this.store?.recovery;
    if (!recovery || this.store?.getPaused()) throw new HansonError("PROFILE_PAUSED", "Hub paused.");
    await this.attachProfile(id);
    const state = recovery.state(id);
    if (!state.paused || pending !== state.pending) {
      throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
    }
    // Strict reconciliation whenever an interrupted write is pending.
    if (state.pending !== null) {
      if (state.origin && origin !== state.origin) {
        throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
      }
      const originAllowed = Boolean(origin && this.isOriginAllowedForProfile(id, origin));
      // If reconciling an interrupted write whose origin grant was since revoked, allow explicit pending confirmation without requiring a live tab on the revoked site.
      if (!(origin && !originAllowed)) {
        const page = this.getDedicatedTakeoverPage(id);
        if (
          !page ||
          (origin && this.policy.normalizeOrigin(page.url()) !== origin) ||
          (await detectPageAuthStatus(page, null)) !== "authenticated"
        ) {
          throw new HansonError("SESSION_EXPIRED", "Open the signed-in site on this node before selecting Done.");
        }
        const site = loginSite(this.homeDir, id, origin, this.store?.controls?.read().controls.vaults);
        if (site && !(await verifiedAccount(page, site))) {
          throw new HansonError("SESSION_EXPIRED", "Confirm the configured account before resuming.");
        }
      }
      await this.stopTakeoverStream(id);
      recovery.resume(id, pending);
      return;
    }

    // Pure sign-in pause (state.pending === null): explicit operator force-resume clears the pause cleanly.
    if (options?.force === true) {
      await this.stopTakeoverStream(id);
      recovery.resume(id, null);
      return;
    }

    if (state.origin && origin && origin !== state.origin) {
      throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
    }
    const effectiveOrigin = origin ?? state.origin ?? undefined;
    const page = this.getDedicatedTakeoverPage(id);
    const pageOrigin = page ? this.policy.normalizeOrigin(page.url()) : null;
    const originMatches =
      !effectiveOrigin ||
      pageOrigin === effectiveOrigin ||
      this.isPostLoginRedirectAllowed(id, effectiveOrigin, pageOrigin);
    if (!page || !originMatches || (await detectPageAuthStatus(page, null)) !== "authenticated") {
      throw new HansonError("SESSION_EXPIRED", "Open the signed-in site on this node before selecting Done.");
    }
    if (effectiveOrigin && pageOrigin === effectiveOrigin) {
      const site = loginSite(this.homeDir, id, effectiveOrigin, this.store?.controls?.read().controls.vaults);
      if (site && !(await verifiedAccount(page, site))) {
        throw new HansonError("SESSION_EXPIRED", "Confirm the configured account before resuming.");
      }
    }
    await this.stopTakeoverStream(id);
    recovery.resume(id, null);
  }

  public async discoverBrowser(): Promise<DiscoveredBrowser | null> {
    return discoverLocalBrowser();
  }

  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions
  ): Promise<BrowserRuntimeState> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      const attached = await this.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl);
      if (!attached) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Unable to attach to external unmanaged CDP endpoint",
          { profileId: safeId }
        );
      }
      return attached;
    }
    // Chromium owns a single process lock per user-data root, even for different subprofiles.
    const root = storedProfile?.profileDirectory ? storedProfile.userDataDir.toLowerCase() : undefined;
    if (root && this.launchingRoots.has(root)) throw new HansonError("BROWSER_UNAVAILABLE", "Browser directory is in use.");
    if (root) this.launchingRoots.add(root);
    try {
      if (root) {
        for (const other of this.store?.listProfiles() ?? []) {
          if (other.id !== safeId && other.userDataDir.toLowerCase() === root &&
              (await this.launcher.getProfileRuntimeStatus(other.id)).running)
            throw new HansonError("BROWSER_UNAVAILABLE", "Stop the other browser using this directory first.");
        }
      }
      const state = await this.launcher.launchProfile(safeId, {
        ...options,
        profileDirectory: storedProfile?.profileDirectory,
        pinnedKind: options?.browserPath ? undefined : storedProfile?.browserKind,
        browserPath: options?.browserPath ?? storedProfile?.browserPath,
      }, storedProfile?.userDataDir);
      if (state.browserKind && storedProfile) {
        const fallback = state.browserKind === "playwright-chromium" && storedProfile.browserKind &&
          storedProfile.browserKind !== state.browserKind;
        if (fallback) {
          if (this.fallbackNotified.has(safeId)) return state;
          this.fallbackNotified.add(safeId);
          this.store?.appendAudit({profileId:safeId, action:"browser.fallback", decision:"allow", reasonCode:"SIGN_IN_AGAIN"});
          return {...state, signInNotice:true};
        }
        this.fallbackNotified.delete(safeId);
        if (
          storedProfile.browserKind !== state.browserKind ||
          storedProfile.browserPath !== state.executablePath ||
          options?.browserPath
        ) {
          this.store?.pinBrowser?.(safeId, state.browserKind, state.executablePath);
        }
      }
      return state;
    } finally {
      if (root) this.launchingRoots.delete(root);
    }
  }

  public async attachProfile(profileId: string): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      return this.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl);
    }
    return this.launcher.attachProfile(safeId);
  }

  public localErrors(profileId:string) {
    return this.tabs.localErrors(profileId);
  }

  public async getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }> {
    return this.launcher.getProfileRuntimeStatus(profileId);
  }

  public async listActiveProfileIds(): Promise<string[]> {
    return this.launcher.listActiveProfileIds();
  }

  public async detachAll(): Promise<void> {
    this.keepAlive.stop();
    this.takeoverPages.clear();
    await this.takeoverSessions.stopAll();
    await this.tabs.releaseAll();
    await this.launcher.detachAll();
  }

  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    const safeId = assertSafeProfileId(profileId);
    this.pacer.clear(safeId);
    this.keepAlive.clearProfile(safeId);
    this.signInBreaker.reset(safeId);
    this.authChallenges.revokeByProfile(safeId);
    this.takeoverPages.delete(safeId);
    await this.takeoverSessions.stop(safeId);
    await this.tabs.releaseProfile(safeId);
    return this.launcher.stopProfileBrowser(safeId);
  }

  public async cleanupStaleLocks(): Promise<{
    cleanedProfileIds: string[];
    staleLockPaths: string[];
  }> {
    return this.launcher.cleanupStaleLocks();
  }

  public async detachProfile(profileId: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    this.pacer.clear(safeId);
    this.keepAlive.clearProfile(safeId);
    this.takeoverPages.delete(safeId);
    await this.takeoverSessions.stop(safeId);
    await this.tabs.releaseProfile(safeId);
    await this.launcher.detachProfile(safeId);
  }

  /**
   * Clear cookies and site storage for one canonical origin inside `profileId` via CDP
   * `Storage.clearDataForOrigin`, without exposing or reading cookie values.
   */
  public async clearOriginStorage(profileId: string, origin: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    const canonicalOrigin = parseCanonicalOrigin(origin);
    const handle = await this.requireAttachedHandle(safeId, { allowAutoLaunch: false });

    const targetPage = handle.context.pages().find((page) => !page.isClosed());
    const tempPage = targetPage ? null : await handle.context.newPage();
    const cdpTarget = targetPage ?? tempPage;
    if (!cdpTarget) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No browser page available for CDP storage clear");
    }

    const session = await handle.context.newCDPSession(cdpTarget);
    try {
      await session.send("Storage.clearDataForOrigin", {
        origin: canonicalOrigin,
        storageTypes: "all",
      });
      this.keepAlive.unmarkOrigin(safeId, canonicalOrigin);
    } finally {
      await session.detach().catch(() => {});
      if (tempPage && !tempPage.isClosed()) {
        await tempPage.close().catch(() => {});
      }
    }
  }

  public async navigate(
    clientId: string,
    profileId: string,
    url: string
  ): Promise<NavigateResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      // Check navigation policy before spawning or touching a browser tab.
      const preflight = this.policy.evaluateNavigation(clientId, safeId, url);
      if (!preflight.allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy", {
          origin: preflight.origin,
          reasonCode: preflight.reasonCode,
        });
      }

      let tab = await this.requireClientTab(clientId, safeId, {
        allowAutoLaunch: true,
        origin: preflight.origin ?? undefined,
      });
      let result = await navigatePage({ tab, policy: this.policy, url });
      const headedTab = await this.tryAutoHeadedFallback(clientId, safeId, {
        origin: result.origin,
        blocked: await this.isHeadlessBlock(tab, this.isHeadlessNavBlock(result)),
      });
      if (headedTab) {
        tab = headedTab;
        result = await navigatePage({ tab, policy: this.policy, url });
      }
      if (result.authStatus === "authenticated") {
        this.keepAlive.markSignedIn(safeId, result.origin);
        this.clearPassiveAndResetBreakers(safeId, result.origin, tab.page);
      } else if (result.signal_reason === "visible_login_form") {
        const recovered = await this.tryZeroTapLocalLogin(clientId, safeId, tab, result.origin, url);
        if (recovered) {
          const retried = await navigatePage({ tab, policy: this.policy, url });
          if (retried.authStatus === "authenticated") {
            this.keepAlive.markSignedIn(safeId, retried.origin);
            this.clearPassiveAndResetBreakers(safeId, retried.origin, tab.page);
          }
          return this.attachTakeoverTarget(retried, tab);
        }
      }
      if (result.authStatus !== "authenticated") {
        const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, tab.page, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      return this.attachTakeoverTarget(result, tab);
    });
  }

  public async readPage(
    clientId: string,
    profileId: string,
    options?: ReadPageOptions
  ): Promise<ReadPageResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      let tab = await this.requireExistingClientTab(clientId, safeId);
      let targetPage: Page = tab.page;
      const onTargetPage = (page: Page) => { targetPage = page; };
      let result = await readPage({ tab, policy: this.policy, options, onTargetPage });
      // Skip headless-to-visible fallback on popup reads or OTP login inputs so we never destroy active popups/logins.
      if (options?.popupIndex === undefined) {
        const isBotChallenge = await this.isHeadlessBlock(tab, result.classification === "empty_dom");
        const headedTab = await this.tryAutoHeadedFallback(clientId, safeId, {
          origin: result.origin,
          blocked: isBotChallenge,
        });
        if (headedTab) {
          tab = headedTab;
          await navigatePage({ tab, policy: this.policy, url: result.url });
          result = await readPage({ tab, policy: this.policy, options, onTargetPage });
        }
      }
      if (result.authStatus === "authenticated") {
        this.keepAlive.markSignedIn(safeId, result.origin);
        this.clearPassiveAndResetBreakers(safeId, result.origin, targetPage);
      } else if (options?.popupIndex === undefined && result.signal_reason === "visible_login_form" && !result.challengeDetected) {
        const recovered = await this.tryZeroTapLocalLogin(
          clientId,
          safeId,
          tab,
          result.origin,
          result.url,
        );
        if (recovered) {
          await navigatePage({ tab, policy: this.policy, url: result.url });
          const refreshed = await readPage({ tab, policy: this.policy, options, onTargetPage });
          if (refreshed.authStatus === "authenticated") {
            this.keepAlive.markSignedIn(safeId, refreshed.origin);
            this.clearPassiveAndResetBreakers(safeId, refreshed.origin, targetPage);
          }
          return this.attachTakeoverTarget(refreshed, tab, targetPage);
        }
      }
      if (result.authStatus !== "authenticated") {
        const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, targetPage, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      return this.attachTakeoverTarget(result, tab, targetPage);
    });
  }

  public async screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      const tab = await this.requireExistingClientTab(clientId, safeId);
      return takeScreenshot({ tab, policy: this.policy, options });
    });
  }

  /** Built-in viewport resize (always allowed, no permission toggle). */
  public async setViewport(
    clientId: string,
    profileId: string,
    options: SetViewportOptions
  ): Promise<SetViewportResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      const tab = await this.requireExistingClientTab(clientId, safeId);
      return setPageViewport({ tab, options });
    });
  }

  /**
   * Lazy on-demand screenshot captured ONLY when the operator taps Review on a pending Ask approval.
   * Zero background capture occurs on unreviewed approvals.
   */
  public async captureApprovalReviewScreenshot(
    clientId: string,
    profileId: string,
    expectedOrigin: string,
    approvalId: string
  ): Promise<ApprovalReviewScreenshotResult> {
    const safeId = assertSafeProfileId(profileId);
    const canonicalOrigin = parseCanonicalOrigin(expectedOrigin);
    const tab = this.tabs.getExistingTab(safeId, clientId);
    if (!tab || tab.page.isClosed()) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        `No active paused tab found for profile "${safeId}" to capture review screenshot`
      );
    }
    return captureLazyReviewScreenshot({
      page: tab.page,
      approvalId,
      expectedOrigin: canonicalOrigin,
    });
  }

  private buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string {
    const base = (dashboardBaseUrl ?? "http://127.0.0.1:4321").replace(/\/+$/, "");
    return `${base}/?focus=takeover:${encodeURIComponent(profileId)}`;
  }

  public async signInWithVault(
    clientId: string,
    profileId: string,
    originInput: string,
    options?: { accountHandle?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const origin = parseCanonicalOrigin(originInput);
    const takeoverUrl = this.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

    return this.enqueueClientOp(safeId, clientId, async () => {
      const navDecision = this.policy.evaluateNavigation(clientId, safeId, origin);
      if (!navDecision.allowed) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Destination origin is not authorized for sign-in (${navDecision.reasonCode}).`,
          next_action: "Grant access to this origin first or sign in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const decision = this.policy.evaluateAgentSecretsSignIn
        ? this.policy.evaluateAgentSecretsSignIn(clientId, safeId, origin)
        : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin };

      if (decision.mode === "block") {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Agent sign-in is blocked by policy (${decision.reasonCode}).`,
          next_action: "Complete sign-in manually via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      // Early exits still refer to the caller's existing sign-in tab. Never
      // create a new tab or attach a handoff for an unrelated origin.
      const earlyTab = this.tabs.getExistingTab(safeId, clientId);
      const currentUrl = earlyTab?.page.url();
      const activeAtRequest = earlyTab && currentUrl && this.policy.normalizeOrigin(currentUrl) === origin
        ? earlyTab : undefined;
      const attachCurrent = (destination = origin) => {
        if (!activeAtRequest || destination !== origin || activeAtRequest.page.url() !== currentUrl) return {};
        const handoff = this.rememberTakeoverTarget(activeAtRequest);
        return handoff ? { takeoverHandoffId: handoff } : {};
      };
      const observeChoices = async () => {
        if (!activeAtRequest || activeAtRequest.page.url() !== currentUrl) return {};
        const wall = await detectAuthWallHeuristics(activeAtRequest.page, origin).catch(() => null);
        if (!wall || activeAtRequest.page.url() !== currentUrl) return {};
        return wall.availableAuthOptions?.length ? { available_auth_options: wall.availableAuthOptions } : {};
      };
      const vaultControls = this.store?.controls?.read().controls.vaults;
      const bindings = listResolvedVaultBindings(this.homeDir, safeId, origin, "login", vaultControls);
      if (bindings.length === 0) {
        if (activeAtRequest && activeAtRequest.page.url() === currentUrl) {
          const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, activeAtRequest.page, origin);
          if (surfaced) {
            return {
              status: surfaced.status,
              challenge_id: surfaced.id,
              origin,
              ...attachCurrent(),
              summary:
                surfaced.status === "qr_required"
                  ? "QR sign-in challenge surfaced to the operator's Portal."
                  : surfaced.status === "push_approval_required"
                    ? "Push approval is required on the operator's trusted device."
                    : "One-time verification code required to complete sign-in.",
              next_action: "Ask the operator to review the active challenge in the Portal.",
              takeover_url: takeoverUrl,
            };
          }
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          ...await observeChoices(),
          ...attachCurrent(),
          summary: `No origin-bound vault login account configured for ${origin}.`,
          next_action: "Sign in manually via Take Over or bind a local vault account.",
          takeover_url: takeoverUrl,
        };
      }

      const suppliedChallengeId = options?.challengeId?.trim();
      const challengeRecord = suppliedChallengeId ? this.authChallenges.get(suppliedChallengeId) : null;
      if (suppliedChallengeId && !challengeRecord) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Sign-in challenge could not be used (CHALLENGE_NOT_FOUND).",
          next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
      const approvedHandles = challengeRecord?.selectedHandles?.length
        ? challengeRecord.selectedHandles
        : challengeRecord?.selectedHandle?.trim()
          ? [challengeRecord.selectedHandle.trim()]
          : challengeRecord?.accountHandle?.trim()
            ? [challengeRecord.accountHandle.trim()]
            : [];
      const approvedHandle = approvedHandles[0];
      const agentHandle = options?.accountHandle?.trim() || undefined;

      // Helper: combine secret policies across app + IdP destinations, always taking the stricter mode.
      const stricterMode = (a: "block" | "ask" | "allow", b: "block" | "ask" | "allow") =>
        a === "block" || b === "block" ? "block" : a === "ask" || b === "ask" ? "ask" : "allow";
      const evaluateDestinationPolicy = (destOrigin: string) => {
        if (destOrigin !== origin) {
          const idpNav = this.policy.evaluateNavigation(clientId, safeId, destOrigin);
          if (!idpNav.allowed) {
            return { allowed: false as const, mode: "block" as const, reasonCode: idpNav.reasonCode };
          }
        }
        const destSecret = this.policy.evaluateAgentSecretsSignIn
          ? this.policy.evaluateAgentSecretsSignIn(clientId, safeId, destOrigin)
          : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin: destOrigin };
        const effectiveMode = stricterMode(decision.mode, destSecret.mode);
        if (effectiveMode === "block") {
          return { allowed: false as const, mode: "block" as const, reasonCode: destSecret.mode === "block" ? destSecret.reasonCode : decision.reasonCode };
        }
        return { allowed: true as const, mode: effectiveMode, reasonCode: destSecret.reasonCode };
      };

      // Reject conflicting handle selection whenever a challenge was approved (single OR multi-account).
      if (suppliedChallengeId) {
        if (approvedHandles.length >= 2 && agentHandle) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "Cannot override a multi-account approval with a single account_handle.",
            next_action: "Retry with only the approved challenge_id or request fresh consent.",
            takeover_url: takeoverUrl,
          };
        }
        if (approvedHandle && agentHandle && agentHandle !== approvedHandle) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "Requested account_handle does not match the operator-approved account.",
            next_action: "Retry with the approved account or request fresh consent.",
            takeover_url: takeoverUrl,
          };
        }
      }

      // Daemon-side multi-account fan-out when operator explicitly approved >= 2 accounts on a multi_account challenge.
      if (suppliedChallengeId && approvedHandles.length >= 2) {
        // Bind fan-out strictly to the original requesting app origin so a Photos approval cannot replay for Gmail.
        const expectedReqOrigin = challengeRecord!.requestedOrigin ?? challengeRecord!.origin;
        if (expectedReqOrigin !== origin) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "Multi-account approval origin does not match this request.",
            next_action: "Request a fresh sign-in approval for this origin.",
            takeover_url: takeoverUrl,
          };
        }
        const resolvedFanOut = approvedHandles
          .map((handle) => resolveVaultBindingByHandle(this.homeDir, safeId, origin, handle, "login", vaultControls))
          .filter((b): b is NonNullable<typeof b> => b !== null);
        if (resolvedFanOut.length !== approvedHandles.length) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "One or more approved account handles could not be resolved.",
            next_action: "Call list_vault_accounts and request fresh consent.",
            takeover_url: takeoverUrl,
          };
        }
        // Validate every approved binding's fingerprint, navigation policy, AND secret policy before execution.
        for (const item of resolvedFanOut) {
          const expectedFp = challengeRecord?.bindingFingerprints?.[item.descriptor.account_handle];
          if (!expectedFp || expectedFp !== (item.fingerprint ?? "")) {
            return {
              status: "blocked",
              challenge_id: null,
              origin,
              summary: "Approved multi-account vault binding changed before execution.",
              next_action: "Request fresh sign-in consent.",
              takeover_url: takeoverUrl,
            };
          }
          const destCheck = evaluateDestinationPolicy(item.origin);
          if (!destCheck.allowed) {
            return {
              status: "blocked",
              challenge_id: null,
              origin: item.origin,
              summary: `Destination origin ${item.origin} is blocked by policy (${destCheck.reasonCode}).`,
              next_action: "Grant access to the sign-in origin or use Take Over.",
              takeover_url: takeoverUrl,
            };
          }
        }
        const consumedFanOut = this.authChallenges.consume(suppliedChallengeId, {
          clientId,
          profileId: safeId,
          origin: challengeRecord!.origin,
          kind: "sign_in",
          expectedHandle: resolvedFanOut[0]!.descriptor.account_handle,
          expectedFingerprint: resolvedFanOut[0]!.fingerprint ?? null,
        });
        if (!consumedFanOut.ok) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: `Multi-account challenge could not be used (${consumedFanOut.reason}).`,
            next_action: "Request a fresh sign-in approval or use Take Over.",
            takeover_url: takeoverUrl,
          };
        }
        const tab = await this.requireExistingClientTab(clientId, safeId);
        // Execute parallel isolated-tab sign-in when approved accounts target distinct origins
        // (or distinct multi-account paths); fall back to safe sequential execution on shared URLs.
        const distinctOrigins = new Set(resolvedFanOut.map((b) => b.origin));
        const runParallel = distinctOrigins.size === resolvedFanOut.length && resolvedFanOut.length > 1;
        const results: Array<{ account_handle: string; status: AgentAuthBlockerPayload["status"]; summary: string }> = [];

        const canSurfaceOrigin = (candidateOrigin: string): boolean =>
          candidateOrigin.startsWith("https://") &&
          this.policy.evaluateNavigation(clientId, safeId, candidateOrigin).allowed &&
          (this.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, candidateOrigin).mode ?? "ask") !== "block";
        const sanitizeFanOutSummary = (single: AgentAuthBlockerPayload): string => {
          if (single.status === "push_approval_required") {
            return "Push approval is required on the operator's trusted device.";
          }
          if (single.status === "qr_required") {
            return "QR sign-in challenge is active on the operator's Portal.";
          }
          return single.summary;
        };

        if (runParallel) {
          const context = tab.page.context();
          const settled = await Promise.allSettled(
            resolvedFanOut.map(async (binding, index) => {
              const targetPage = index === 0 ? tab.page : await context.newPage();
              try {
                const single = await executeHeuristicSignIn({
                  page: targetPage,
                  binding,
                  expectedOrigin: binding.origin,
                  takeoverUrl,
                  clientId,
                  profileId: safeId,
                  challenges: this.authChallenges,
                  circuitBreaker: this.signInBreaker,
                  canSurfaceOrigin,
                });
                if (single.status === "signed_in") {
                  this.keepAlive.markSignedIn(safeId, binding.origin);
                  this.clearPassiveAndResetBreakers(safeId, binding.origin, targetPage);
                } else if (single.challenge_id) {
                  this.watchPageChallenges(targetPage);
                }
                return {
                  account_handle: binding.descriptor.account_handle,
                  status: single.status,
                  summary: sanitizeFanOutSummary(single),
                };
              } finally {
                if (index > 0 && !targetPage.isClosed()) {
                  await targetPage.close().catch(() => {});
                }
              }
            }),
          );
          for (let i = 0; i < settled.length; i += 1) {
            const outcome = settled[i]!;
            const handle = resolvedFanOut[i]!.descriptor.account_handle;
            if (outcome.status === "fulfilled") {
              results.push(outcome.value);
            } else {
              results.push({
                account_handle: handle,
                status: "blocked",
                summary: "Sign-in could not complete in isolated account tab.",
              });
            }
          }
        } else {
          for (const binding of resolvedFanOut) {
            const single = await executeHeuristicSignIn({
              page: tab.page,
              binding,
              expectedOrigin: binding.origin,
              takeoverUrl,
              clientId,
              profileId: safeId,
              challenges: this.authChallenges,
              circuitBreaker: this.signInBreaker,
              canSurfaceOrigin,
            });
            if (single.status === "signed_in") {
              this.keepAlive.markSignedIn(safeId, binding.origin);
              this.clearPassiveAndResetBreakers(safeId, binding.origin, tab.page);
            } else if (single.challenge_id) {
              this.watchPageChallenges(tab.page);
            }
            results.push({
              account_handle: binding.descriptor.account_handle,
              status: single.status,
              summary: sanitizeFanOutSummary(single),
            });
          }
        }
        const allOk = results.every((r) => r.status === "signed_in");
        return {
          status: allOk ? "signed_in" : "blocked",
          challenge_id: null,
          origin,
          summary: allOk
            ? `Completed multi-account sign-in fan-out (${results.length} accounts).`
            : `Multi-account sign-in completed partially (${results.filter((r) => r.status === "signed_in").length}/${results.length} signed in).`,
          next_action: allOk
            ? "Continue using read_page or interact on the signed-in session."
            : "Inspect per-account results or complete remaining sign-ins via Take Over.",
          takeover_url: takeoverUrl,
          results,
        };
      }

      const requestedHandle = approvedHandle ?? agentHandle;
      const bindingScope = { clientId, profileId: safeId, origin };
      const remembered = requestedHandle || suppliedChallengeId || decision.mode !== "allow"
        ? undefined
        : selectRememberedVaultAccount(
          bindings.filter((item) => item.origin === origin && !item.requiresConfirmation),
          findRememberedVaultAccount(this.homeDir, bindingScope),
        );
      const matchedBinding = requestedHandle
        ? resolveVaultBindingByHandle(this.homeDir, safeId, origin, requestedHandle, "login", vaultControls)
        : remembered ?? (bindings.length === 1 ? bindings[0]! : null);

      if (!matchedBinding) {
        if (bindings.length >= 2 && !requestedHandle) {
          const uniqueDestinations = [...new Set(bindings.map((b) => b.origin))];
          const displayOrigin = uniqueDestinations.length === 1 ? uniqueDestinations[0]! : origin;
          const multiChallenge = this.authChallenges.create({
            clientId,
            profileId: safeId,
            origin: displayOrigin,
            requestedOrigin: origin,
            kind: "sign_in",
            portalKind: "account_select",
            accounts: bindings.map((b) => b.descriptor),
            bindingFingerprints: Object.fromEntries(
              bindings.map((b) => [b.descriptor.account_handle, b.fingerprint ?? ""]),
            ),
          });
          return {
            status: "multi_account",
            challenge_id: multiChallenge.challengeId,
            origin: displayOrigin,
            summary: `Multiple vault accounts (${bindings.length}) match ${displayOrigin}. Select one account_handle.`,
            next_action: "Ask the user which account to use and call sign_in with account_handle.",
            takeover_url: takeoverUrl,
            accounts: bindings.map((b) => b.descriptor),
            ...attachCurrent(displayOrigin),
          };
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          ...await observeChoices(),
          ...attachCurrent(),
          summary: `Account handle "${requestedHandle ?? ""}" is not bound to ${origin}.`,
          next_action: "Call list_vault_accounts to inspect valid origin-bound handles.",
          takeover_url: takeoverUrl,
        };
      }

      // Enforce BOTH navigation and secret policies on the actual destination origin (stricter wins).
      const destCheck = evaluateDestinationPolicy(matchedBinding.origin);
      if (!destCheck.allowed) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: matchedBinding.origin,
          summary: `Sign-in origin ${matchedBinding.origin} is blocked by policy (${destCheck.reasonCode}).`,
          next_action: "Grant access to the sign-in origin or sign in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const mustAsk = destCheck.mode === "ask" || matchedBinding.requiresConfirmation === true;
      if (suppliedChallengeId) {
        // Always validate and atomically consume any supplied challenge once (even under Allow),
        // binding strictly to the original requesting origin so shared-IdP approvals cannot cross apps.
        const expectedReqOrigin = challengeRecord!.requestedOrigin ?? challengeRecord!.origin;
        const challengeOriginAllowed =
          expectedReqOrigin === origin &&
          (challengeRecord!.origin === matchedBinding.origin || challengeRecord!.origin === origin);
        if (!challengeOriginAllowed) {
          return {
            status: "blocked",
            challenge_id: null,
            origin: matchedBinding.origin,
            summary: "Sign-in challenge origin does not match destination origin.",
            next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
            takeover_url: takeoverUrl,
          };
        }
        const consumed = this.authChallenges.consume(suppliedChallengeId, {
          clientId,
          profileId: safeId,
          origin: challengeRecord!.origin,
          kind: "sign_in",
          expectedHandle: matchedBinding.descriptor.account_handle,
          expectedFingerprint: matchedBinding.fingerprint ?? null,
        });
        if (!consumed.ok) {
          return {
            status: "blocked",
            challenge_id: null,
            origin: matchedBinding.origin,
            summary: `Sign-in challenge could not be used (${consumed.reason}).`,
            next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
            takeover_url: takeoverUrl,
          };
        }
      } else if (mustAsk) {
        // Present the actual IdP destination origin in consent so operators approve the exact fill target.
        const consent = this.authChallenges.create({
          clientId,
          profileId: safeId,
          origin: matchedBinding.origin,
          requestedOrigin: origin,
          kind: "sign_in",
          portalKind: "account_select",
          accountHandle: matchedBinding.descriptor.account_handle,
          bindingFingerprint: matchedBinding.fingerprint ?? null,
          accounts: [matchedBinding.descriptor],
          vaultName: matchedBinding.descriptor.vault,
        });
        return {
          status: "consent_required",
          challenge_id: consent.challengeId,
          origin: matchedBinding.origin,
          summary: `User approval required before signing in as ${matchedBinding.descriptor.label} on ${matchedBinding.origin}.`,
          next_action: "Wait for one-shot user approval on this challenge_id, or use Take Over.",
          takeover_url: takeoverUrl,
          accounts: [matchedBinding.descriptor],
          ...attachCurrent(matchedBinding.origin),
        };
      }

      const fingerprint = matchedBinding.fingerprint;
      const saveVerifiedPreference = challengeRecord?.rememberAccount === true && fingerprint &&
        matchedBinding.origin === origin
        ? () => {
          const store = this.store;
          if (
            !store || store.getClient(clientId)?.revokedAt !== null ||
            store.getPaused() === true ||
            store.controls?.read().controls.clients?.[clientId]?.disabled === true ||
            !this.policy.evaluateNavigation(clientId, safeId, origin).allowed ||
            this.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin)?.mode === "block"
          ) return;
          const liveControls = store.controls?.read().controls.vaults;
          const liveBinding = resolveVaultBindingByHandle(this.homeDir, safeId, origin,
            matchedBinding.descriptor.account_handle, "login", liveControls);
          if (!liveBinding || liveBinding.fingerprint !== fingerprint || liveBinding.origin !== origin) return;
          rememberVaultAccount(this.homeDir, {
            ...bindingScope, handle: matchedBinding.descriptor.account_handle, fingerprint,
          });
        }
        : undefined;

      const canSurfaceMfaOrigin = (candidateOrigin: string): boolean =>
        candidateOrigin.startsWith("https://") &&
        this.policy.evaluateNavigation(clientId, safeId, candidateOrigin).allowed &&
        (this.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, candidateOrigin).mode ?? "ask") !== "block";

      let tab = await this.requireExistingClientTab(clientId, safeId);
      const initialSignInUrl = tab.page.url();
      let result = await executeHeuristicSignIn({
        page: tab.page,
        binding: matchedBinding,
        expectedOrigin: matchedBinding.origin,
        takeoverUrl,
        clientId,
        profileId: safeId,
        challenges: this.authChallenges,
        circuitBreaker: this.signInBreaker,
        onVerifiedCredentialSubmit: saveVerifiedPreference,
        canSurfaceOrigin: canSurfaceMfaOrigin,
      });

      // Under `Auto` visibility, automatically step up from headless to a visible window once
      // when an IdP rejects headless sign-in (e.g. Google /v3/signin/rejected) and no other client/operator shares the profile.
      if (result.headless_rejected) {
        const headedTab = await this.tryAutoHeadedFallback(clientId, safeId, {
          origin: matchedBinding.origin,
          blocked: true,
        });
        if (headedTab) {
          tab = headedTab;
          const retryUrl = matchedBinding.loginUrl ?? initialSignInUrl;
          try {
            if (retryUrl && retryUrl.startsWith("https://")) {
              await navigatePage({ tab, policy: this.policy, url: retryUrl });
            }
          } catch {
            // Fall through to executeHeuristicSignIn which verifies exact bound origin.
          }
          result = await executeHeuristicSignIn({
            page: tab.page,
            binding: matchedBinding,
            expectedOrigin: matchedBinding.origin,
            takeoverUrl,
            clientId,
            profileId: safeId,
            challenges: this.authChallenges,
            circuitBreaker: this.signInBreaker,
            canSurfaceOrigin: canSurfaceMfaOrigin,
          });
        }
      }

      if (result.status === "signed_in") {
        this.keepAlive.markSignedIn(safeId, matchedBinding.origin);
        this.clearPassiveAndResetBreakers(safeId, matchedBinding.origin, tab.page);
      } else if (result.challenge_id) {
        this.watchPageChallenges(tab.page);
      }
      const currentPostSignInOrigin = this.policy.normalizeOrigin(tab.page.url());
      if (
        result.status !== "signed_in" &&
        currentPostSignInOrigin &&
        (currentPostSignInOrigin === matchedBinding.origin ||
          (currentPostSignInOrigin.startsWith("https://") &&
            this.policy.evaluateNavigation(clientId, safeId, currentPostSignInOrigin).allowed))
      ) {
        const id = this.rememberTakeoverTarget(tab);
        if (id) return { ...result, takeoverHandoffId: id };
      }
      return result;
    });
  }

  public async insertVaultSecret(
    clientId: string,
    profileId: string,
    originInput: string,
    secretHandle: string,
    options?: { challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const origin = parseCanonicalOrigin(originInput);
    const takeoverUrl = this.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

    return this.enqueueClientOp(safeId, clientId, async () => {
      const navDecision = this.policy.evaluateNavigation(clientId, safeId, origin);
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

      const decision = this.policy.evaluateAgentSecretsSignIn
        ? this.policy.evaluateAgentSecretsSignIn(clientId, safeId, origin)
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

      const vaultControls = this.store?.controls?.read().controls.vaults;
      const suppliedChallengeId = options?.challengeId?.trim();
      const challengeRecord = suppliedChallengeId ? this.authChallenges.get(suppliedChallengeId) : null;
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
      const pluginAllowed = () => Boolean(this.store && allowedVaultPluginScope(this.store, this.policy, pluginScope));
      const resolvePlugin = () => pluginAllowed()
        ? listVaultPluginBindings(this.homeDir, pluginScope, effectiveSecretHandle)[0]
        : undefined;
      const binding = isPlugin ? resolvePlugin() : await resolveVaultBindingByHandleAsync(
        this.homeDir,
        safeId,
        origin,
        effectiveSecretHandle,
        "secret",
        vaultControls,
      );
      if (!binding) {
        const allSecrets = listResolvedVaultBindings(this.homeDir, safeId, origin, "secret", vaultControls);
        if (allSecrets.length >= 2) {
          const selectChallenge = this.authChallenges.create({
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
      if (suppliedChallengeId) {
        const consumed = this.authChallenges.consume(suppliedChallengeId, {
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
        const consent = this.authChallenges.create({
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

      const tab = await this.requireExistingClientTab(clientId, safeId);
      return executeHeuristicInsertSecret({
        page: tab.page,
        binding,
        expectedOrigin: origin,
        takeoverUrl,
        ...(isPlugin ? { authorize: () => resolvePlugin()?.fingerprint === binding.fingerprint } : {}),
      });
    });
  }

  public async submitAuthOtp(
    clientId: string,
    challengeId: string,
    code: string,
    options?: { dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const existing = this.authChallenges.get(challengeId);
    const fallbackOrigin = existing?.origin ?? "https://invalid.local";
    const takeoverUrl = this.buildTakeoverUrl(existing?.profileId ?? "default", options?.dashboardBaseUrl);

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
    return this.enqueueClientOp(profileId, clientId, async () => {
      // Re-verify client revocation, hub pause, profile protection, origin auth, and secret policy inside the execution queue.
      const client = this.store?.getClient(clientId);
      const controlsSnapshot = this.store?.controls?.read().controls;
      const clientDisabled = controlsSnapshot?.clients?.[clientId]?.disabled === true;
      const profile = this.store?.getProfile(profileId);
      const navAllowed = this.policy.evaluateNavigation(clientId, profileId, origin).allowed;
      const secretMode = this.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask";

      if (
        !origin.startsWith("https://") ||
        (this.store && (!client || client.revokedAt !== null)) ||
        this.store?.getPaused() ||
        clientDisabled ||
        profile?.isProtected ||
        !navAllowed ||
        secretMode === "block"
      ) {
        this.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: !origin.startsWith("https://")
            ? "OTP submission requires a canonical HTTPS origin."
            : "OTP submission blocked by current client, pause, or policy state.",
          next_action: "Verify client access or complete sign-in via Take Over.",
          takeover_url: this.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const pending = this.authChallenges.get(challengeId);
      if (!pending || pending.kind !== "otp" || !pending.pageId || pending.clientId !== clientId || pending.profileId !== profileId || pending.origin !== origin) {
        if (pending && !pending.pageId) {
          this.authChallenges.cancel(challengeId);
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "OTP challenge is no longer valid for this client, tab, or origin.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: this.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const tab = await this.requireExistingClientTab(clientId, profileId);
      const boundPage = this.resolveBoundChallengePage(tab, pending.pageId);
      const boundOrigin = boundPage ? this.policy.normalizeOrigin(boundPage.url()) : null;
      if (!boundPage || !boundOrigin || !boundOrigin.startsWith("https://") || boundOrigin !== origin) {
        this.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "The sign-in tab bound to this OTP challenge changed or closed.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: this.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const consumed = this.authChallenges.consume(challengeId, {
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
          takeover_url: this.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const result = await executeHeuristicSubmitOtp({
        page: boundPage,
        expectedOrigin: origin,
        code,
        takeoverUrl: this.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        challenges: this.authChallenges,
        clientId,
        profileId,
      });
      if (result.status === "signed_in") {
        const boundPageId = getPageId(boundPage);
        this.signInBreaker.reset(profileId, origin);
        this.keepAlive.markSignedIn(profileId, origin);
        this.authChallenges.clearPassiveByOrigin(profileId, origin, boundPageId);
        if (consumed.record.requestedOrigin && consumed.record.requestedOrigin !== origin) {
          this.signInBreaker.reset(profileId, consumed.record.requestedOrigin);
          this.keepAlive.markSignedIn(profileId, consumed.record.requestedOrigin);
          this.authChallenges.clearPassiveByOrigin(profileId, consumed.record.requestedOrigin, boundPageId);
        }
      } else if (result.challenge_id) {
        this.watchPageChallenges(boundPage);
      }
      return result;
    });
  }

  public listAuthChallenges(): ReadonlyArray<Record<string, unknown>> {
    return this.authChallenges.listPending().map((rec) => {
      let domain = rec.origin;
      try {
        domain = new URL(rec.origin).host || rec.origin;
      } catch {
        // Keep raw origin string if unparseable.
      }
      const clientName = this.store?.getClient(rec.clientId)?.name ?? rec.clientId;
      const profileName = this.store?.getProfile(rec.profileId)?.name ?? rec.profileId;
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
            ...(this.challengeE2eePublicJwk ? { e2eePublicKey: this.challengeE2eePublicJwk } : {}),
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

  public async respondAuthChallenge(
    challengeId: string,
    payload: { action?: string; code?: string; encryptedCode?: string; viaRelay?: boolean; expectedClientId?: string; accountHandle?: string; accountHandles?: string[]; secretHandle?: string; rememberAccount?: boolean }
  ): Promise<{ ok: boolean; status: string; challengeId: string }> {
    const action = typeof payload.action === "string" ? payload.action.trim() : "";
    if (!["approve", "deny", "cancel", "submit"].includes(action)) {
      return { ok: false, status: "invalid_action", challengeId };
    }
    const existing = this.authChallenges.get(challengeId);
    if (!existing) {
      return { ok: false, status: "not_found", challengeId };
    }
    if (payload.expectedClientId && existing.clientId !== payload.expectedClientId) {
      return { ok: false, status: "client_mismatch", challengeId };
    }
    if (action === "deny" || action === "cancel") {
      const canceled = this.authChallenges.cancel(challengeId);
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
        const decrypted = await this.challengeE2ee.decrypt(rawEncrypted);
        if (!decrypted) {
          return { ok: false, status: "invalid_e2ee_payload", challengeId };
        }
        resolvedCode = decrypted.trim();
      }
      if (action !== "submit" || !resolvedCode || !/^[A-Za-z0-9]{4,12}$/.test(resolvedCode)) {
        return { ok: false, status: "invalid_otp_response", challengeId };
      }
      const otpRes = await this.submitAuthOtp(existing.clientId, challengeId, resolvedCode);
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
    const approved = this.authChallenges.approve(challengeId, {
      selectedHandle: rawSingular,
      selectedHandles,
      rememberAccount: !payload.viaRelay && payload.rememberAccount === true,
    });
    return { ok: Boolean(approved), status: approved ? "approved" : "invalid_selection", challengeId };
  }

  public cancelAuthChallenge(challengeId: string): boolean {
    return this.authChallenges.cancel(challengeId);
  }

  public revokeClientAuthChallenges(clientId: string): number {
    return this.authChallenges.revokeByClient(clientId);
  }

  public async sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string
  ): Promise<SessionStatusResult> {
    const safeId = assertSafeProfileId(profileId);
    const runtimeStatus = await this.launcher.getProfileRuntimeStatus(safeId);
    if (runtimeStatus.running && !runtimeStatus.attached) {
      await this.launcher.attachProfile(safeId);
    }

    const refreshed = await this.launcher.getProfileRuntimeStatus(safeId);
    const existingTab = this.tabs.getExistingTab(safeId, clientId);
    return checkSessionStatus({
      profileId: safeId,
      running: refreshed.running,
      attached: refreshed.attached,
      tab: existingTab,
      policy: this.policy,
      clientId,
      targetOrigin,
    });
  }

  public async interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, () =>
      this.enqueueProfileWrite(safeId, async () => {
        const tab = await this.requireExistingClientTab(clientId, safeId);
        const targetOrigin = await this.resolvePacedInteractionOrigin(tab, action);
        if (targetOrigin) {
          await this.pacer.pace(safeId, targetOrigin);
        }
        let targetPage: Page = tab.page;
        const res = await executeInteraction({
          tab,
          policy: this.policy,
          store: this.store,
          homeDir: this.homeDir,
          action,
          dashboardBaseUrl,
          onTargetPage: (page) => {
            targetPage = page;
          },
        });
        if (res.status === "executed" && res.origin) {
          const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, targetPage, res.origin);
          if (surfaced) {
            const handoff = this.rememberTakeoverTarget(tab, targetPage);
            return {
              ...res,
              challengeDetected: true,
              activeChallenge: surfaced,
              ...(handoff ? { takeoverHandoffId: handoff } : {}),
            };
          }
        }
        return res;
      })
    );
  }

  /**
   * Detect an active in-page OTP, QR, or phone-push screen on an already policy-allowed
   * HTTPS page and surface it to the operator's Portal (bound to the exact tab/popup).
   */
  private async surfacePageAuthChallenge(
    clientId: string,
    profileId: string,
    page: Page,
    origin: string,
  ): Promise<{
    id: string;
    kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
    status: "otp_required" | "push_approval_required" | "qr_required";
  } | null> {
    if (!origin || !origin.startsWith("https://")) return null;
    if (this.store?.getProfile(profileId)?.isProtected) return null;
    if (!this.policy.evaluateNavigation(clientId, profileId, origin).allowed) return null;
    if ((this.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask") === "block") {
      return null;
    }
    const surfaced = await detectAndSurfaceActiveChallenge({
      page,
      expectedOrigin: origin,
      clientId,
      profileId,
      challenges: this.authChallenges,
    });
    if (surfaced) {
      this.watchPageChallenges(page);
    }
    return surfaced;
  }

  public listBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    includeTrackers?: boolean;
  }): BlockedOriginSummary[] {
    return this.blockedOrigins.list(filter);
  }

  public clearBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    origin?: string;
  }): void {
    this.blockedOrigins.clear(filter);
  }

  /**
   * Expose the client's tab manager for unit testing tab ownership assertions
   * without widening `IBrowserRuntime`.
   */
  public getClientTabManager(): ClientTabManager {
    return this.tabs;
  }

  /**
   * Non-destructively determine whether an upcoming interaction is permitted (or has a valid
   * operator approval) so human pacing only delays actual writes — never denied or
   * `APPROVAL_REQUIRED` responses. Never passes `approvalId` into `evaluateInteraction` so
   * single-use approvals are only consumed by `executeInteraction`.
   */
  private async resolvePacedInteractionOrigin(
    tab: OwnedClientTab,
    action: InteractAction
  ): Promise<string | null> {
    const pageUrl = tab.page.url();
    if (!this.policy.normalizeOrigin(pageUrl)) {
      return null;
    }

    if (action.type === "wait" || action.type === "scroll" || action.type === "dialog") {
      return null;
    }

    let targetUrl = pageUrl;
    if (!action.selector.startsWith("@e") && action.selector.trim().length > 0) {
      const handle = await tab.page
        .locator(action.selector)
        .first()
        .elementHandle({ timeout: 250 })
        .catch(() => null);
      if (handle) {
        try {
          const ownerFrame = await handle.ownerFrame().catch(() => null);
          if (ownerFrame) {
            targetUrl = ownerFrame === tab.page.mainFrame() ? pageUrl : ownerFrame.url();
          }
        } finally {
          await handle.dispose().catch(() => {});
        }
      }
    }

    const targetHash = this.policy.hashActionTarget(
      action.type,
      action.selector,
      action.value,
      action.key
    );
    const preflight = this.policy.evaluateInteraction({
      clientId: tab.clientId,
      profileId: tab.profileId,
      currentUrl: targetUrl,
      actionType: action.type,
      targetHash,
    });

    if (preflight.allowed && preflight.origin) {
      return preflight.origin;
    }

    if (preflight.requiresApproval && preflight.origin) {
      const approvalId = action.approvalId?.trim();
      if (!approvalId) {
        return null;
      }
      if (this.store && typeof this.store.getApproval === "function") {
        const record = this.store.getApproval(approvalId);
        if (
          !record ||
          record.status !== "approved" ||
          record.clientId !== tab.clientId ||
          record.profileId !== tab.profileId ||
          record.origin !== preflight.origin ||
          record.actionType !== action.type ||
          record.targetHash !== targetHash ||
          Date.parse(record.expiresAt) <= Date.now()
        ) {
          return null;
        }
      }
      return preflight.origin;
    }

    return null;
  }

  /**
   * Ensure the profile's Chromium instance is attached via CDP, auto-reattaching
   * across daemon restarts when `.runtime.json` points to a live browser, and
   * honoring opt-in per-profile `autoLaunch` on authorized `navigate` calls.
   */
  private async requireAttachedHandle(
    profileId: string,
    options?: { allowAutoLaunch?: boolean; clientId?: string; origin?: string }
  ): Promise<AttachedBrowserHandle> {
    const existing = this.launcher.getAttachedHandle(profileId);
    if (existing) {
      return existing;
    }

    const storedProfile = this.store?.getProfile(profileId);
    let attachedState: BrowserRuntimeState | null = null;
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      attachedState = await this.launcher.attachExternalCdp(profileId, storedProfile.cdpUrl);
    } else {
      attachedState = await this.launcher.attachProfile(profileId);
    }

    if (!attachedState && options?.allowAutoLaunch === true && !(storedProfile?.unmanaged && storedProfile?.cdpUrl)) {
      const controlsSnapshot = this.store?.controls?.read().controls;
      const autoLaunchMode: "block" | "ask" | "allow" = controlsSnapshot
        ? resolveControls(controlsSnapshot, {
            profileId,
            ...(options.clientId ? { clientId: options.clientId } : {}),
            ...(options.origin ? { origin: options.origin } : {}),
          }).autoLaunchBrowser
        : storedProfile?.autoLaunch === true
          ? "allow"
          : "block";

      let shouldLaunch = autoLaunchMode === "allow";
      if (autoLaunchMode === "ask" && options.clientId) {
        const launchOrigin = options.origin ?? "https://localhost";
        const launchHandle = "system:launch";
        const approvedLaunch = this.authChallenges.findApproved({
          clientId: options.clientId,
          profileId,
          kind: "auto_launch",
          origin: launchOrigin,
          expectedHandle: launchHandle,
        });
        if (approvedLaunch) {
          const consumed = this.authChallenges.consume(approvedLaunch.challengeId, {
            clientId: options.clientId,
            profileId,
            origin: launchOrigin,
            kind: "auto_launch",
            expectedHandle: launchHandle,
          });
          shouldLaunch = consumed.ok;
        } else {
          const launchChallenge = this.authChallenges.create({
            clientId: options.clientId,
            profileId,
            origin: launchOrigin,
            kind: "auto_launch",
            portalKind: "auto_launch",
            accountHandle: launchHandle,
            promptText: "Approve launching this browser profile",
          });
          throw new HansonError(
            "APPROVAL_REQUIRED",
            "Approve launching the browser for this profile in the Control Portal.",
            {
              profileId,
              origin: launchOrigin,
              challengeId: launchChallenge.challengeId,
              reasonCode: "AUTO_LAUNCH_ASK_REQUIRED",
            }
          );
        }
      }

      if (shouldLaunch) {
        const resolvedBg = this.resolveRunInBackgroundMode(profileId, storedProfile);
        const storeHeadless = resolvedBg !== "off";
        const headless =
          process.env.HANSONHUB_HEADED === "1"
            ? false
            : process.env.HANSONHUB_HEADLESS === "1"
              ? true
              : storeHeadless;
        attachedState = await this.launchProfile(profileId, { headless });
      }
    }

    if (!attachedState) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Browser is not running for this profile. Launch the profile first.",
        { profileId }
      );
    }

    const handle = this.launcher.getAttachedHandle(profileId);
    if (!handle) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Failed to attach to profile browser", {
        profileId,
      });
    }
    return handle;
  }

  private resolveRunInBackgroundMode(
    profileId: string,
    storedProfile?: { headlessMode?: boolean } | null
  ): "off" | "auto" | "on" {
    const controlsSnapshot = this.store?.controls?.read().controls;
    if (controlsSnapshot) {
      return resolveControls(controlsSnapshot, profileId).runInBackground;
    }
    const headlessPref = storedProfile?.headlessMode ?? this.store?.getSettings?.().headlessMode ?? true;
    return headlessPref ? "auto" : "off";
  }

  private canonicalTabProfileId(profileId: string): string {
    const validated = assertSafeProfileId(profileId);
    return this.store?.getProfile(validated)?.id ?? validated;
  }

  private assertTabLifecycleAllowed(clientId: string, profileId: string, changesSelection: boolean) {
    if (!this.store) return;
    const client = this.store.getClient(clientId);
    if (!client || client.revokedAt !== null) {
      throw new HansonError("FORBIDDEN", "This client is not active.");
    }
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new HansonError("PROFILE_NOT_FOUND", "Browser profile does not exist.");
    if (this.store.getPaused() || this.store.recovery?.state(profileId).paused ||
        this.takeoverSessions.isActive(profileId)) {
      throw new HansonError("PROFILE_PAUSED", "Browser operations are paused.");
    }
    if (changesSelection && (profile.isProtected || profile.unmanaged)) {
      throw new HansonError("FORBIDDEN", "Tab changes require an unprotected managed profile.");
    }
    if (changesSelection && this.store.recovery?.state(profileId).pending) {
      throw new HansonError("UNKNOWN_OUTCOME", "Inspect and reconcile the previous write before changing tabs.");
    }
  }

  private describeOwnedTab(tab: OwnedClientTab) {
    const url = tab.page.url();
    const origin = this.policy.normalizeOrigin(url);
    if (!origin || !this.policy.evaluateNavigation(tab.clientId, tab.profileId, url).allowed) return null;
    return {
      tabId: tab.tabId,
      origin,
      active: this.tabs.getExistingTab(tab.profileId, tab.clientId) === tab,
    };
  }

  public async listTabs(clientId: string, profileId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, false);
      const tabs = this.tabs.ownedTabs(safeId, clientId)
        .map(tab => this.describeOwnedTab(tab)).filter(tab => tab !== null);
      return { tabs };
    });
  }

  public async openTab(clientId: string, profileId: string, url: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, () => this.enqueueProfileWrite(safeId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const origin = parseCanonicalOrigin(url);
      if (!this.policy.evaluateNavigation(clientId, safeId, url).allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy.");
      }
      const handle = await this.requireAttachedHandle(safeId, { allowAutoLaunch: true, clientId, origin });
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const tab = await this.tabs.openTab(safeId, clientId, handle.context);
      try {
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        // An explicit new tab does not restart the profile or recover credentials automatically.
        const result = await navigatePage({ tab, policy: this.policy, url });
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        if (tab.page.url() !== result.url || !this.describeOwnedTab(tab)) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Tab changed before it could be selected.");
        }
        this.tabs.selectTab(tab);
        return { ...result, tabId: tab.tabId };
      } catch (error) {
        await this.tabs.closeOwnedTab(tab).catch(() => {});
        throw error;
      }
    }));
  }

  public async switchTab(clientId: string, profileId: string, tabId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, () => this.enqueueProfileWrite(safeId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const tab = this.tabs.requireOwnedTab(safeId, clientId, tabId);
      const result = this.describeOwnedTab(tab);
      if (!result) throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is not available to this client.");
      // Select for this client's following calls only; never raise the page on the operator's screen.
      this.tabs.selectTab(tab);
      return { ...result, active: true as const };
    }));
  }

  public async closeTab(clientId: string, profileId: string, tabId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, () => this.enqueueProfileWrite(safeId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const tab = this.tabs.requireOwnedTab(safeId, clientId, tabId);
      const selected = this.describeOwnedTab(tab);
      if (!selected) throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is not available to this client.");
      await this.tabs.closeOwnedTab(tab);
      const active = this.tabs.getExistingTab(safeId, clientId);
      return { closed: true as const, activeTabId: active ? this.describeOwnedTab(active)?.tabId ?? null : null };
    }));
  }

  /** Return sanitized blocking-tab diagnostics for `session_status` and `TAB_OWNERSHIP_VIOLATION`. */
  public async listBlockingTabs(clientId: string, profileId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    const handle = this.launcher.getAttachedHandle(safeId);
    return this.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
  }

  /**
   * Policy-guarded agentic profile browser restart/visibility switch (`headed` | `headless` | `restart` | `stop`).
   * Succeeds ONLY when this client is the sole active holder (no other client tabs/queues, no operator tabs/popups)
   * and Hub Controls (`runInBackground`, `autoLaunchBrowser`, `isProtected`, `unmanaged`, `paused`) allow it.
   */
  public async restartProfileForClient(
    clientId: string,
    profileId: string,
    options?: { mode?: "headed" | "headless" | "restart" | "stop" }
  ): Promise<{
    profileId: string;
    mode: "headed" | "headless" | "stopped";
    headless: boolean | null;
    restarted: boolean;
    message: string;
  }> {
    const safeId = this.canonicalTabProfileId(profileId);
    const requestedMode = options?.mode ?? "restart";

    return this.enqueueClientOp(
      safeId,
      clientId,
      async () => {
        if (this.store?.getPaused()) {
          throw new HansonError("PROFILE_PAUSED", "Node is paused; cannot restart profile browser.");
        }
        const storedProfile = this.store?.getProfile(safeId);
        if (!storedProfile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${safeId}" not found.`);
        }
        if (storedProfile.isProtected) {
          throw new HansonError("FORBIDDEN", "Protected profiles cannot be restarted by agents.");
        }
        if (storedProfile.unmanaged) {
          throw new HansonError("BROWSER_UNAVAILABLE", "Unmanaged attached browsers cannot be restarted by agents.");
        }
        const handle = this.launcher.getAttachedHandle(safeId);
        const recoveryState = this.store?.recovery?.state(safeId);
        if (recoveryState?.pending) {
          throw new HansonError("UNKNOWN_OUTCOME", "Inspect and reconcile the previous write before restarting.");
        }
        if (this.takeoverSessions.isActive(safeId) || this.getDedicatedTakeoverPage(safeId)) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is in active operator takeover. Finish takeover or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        // Avoid a headed-reopen catch-22: allow switching a headless paused profile to visible when no active takeover or pending write exists.
        const allowPausedHeadedSwitch =
          requestedMode === "headed" && Boolean(handle?.state.headless) && !recoveryState?.pending;
        if (recoveryState?.paused && !allowPausedHeadedSwitch) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        if (this.profileRestarts.has(safeId)) {
          throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Profile restart is already in progress.");
        }

      // Enforce sole-ownership: never disrupt another client, queued work, or an operator's manual tab/popup.
      if (this.tabs.hasOtherActiveClients(safeId, clientId)) {
        const blockingTabs = await this.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Another MCP client currently holds an active tab on this profile.",
          { blockingTabCount: blockingTabs.length, blockingTabs: JSON.stringify(blockingTabs) },
        );
      }
      const ownQueueKey = `${safeId}:${clientId}`;
      for (const key of this.opQueues.keys()) {
        if (key.startsWith(`${safeId}:`) && key !== ownQueueKey) {
          const blockingTabs = await this.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Another client operation is currently queued on this profile.",
            { blockingTabCount: blockingTabs.length, blockingTabs: JSON.stringify(blockingTabs) },
          );
        }
      }
      if (handle) {
        const ownTab = this.tabs.getExistingTab(safeId, clientId);
        const blockerType = restartBlockerHint(handle.context.pages(), ownTab?.page, handle.startupPage);
        if (blockerType) {
          const blockingTabs = await this.tabs.describeBlockingTabs(safeId, clientId, handle.context.pages(), handle.startupPage);
          const blockerLabel = blockerType === "operator_tab_or_popup"
            ? "An operator tab or extra popup"
            : describeBrowserInternalPage(blockerType);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            `${blockerLabel} is open in this profile. Ask the operator to review it before restarting.`,
            { blockerType, blockingTabCount: blockingTabs.length, blockingTabs: JSON.stringify(blockingTabs) },
          );
        }
      }

      const enforceSystemManagementApproval = (): void => {
        const restartControlsSnapshot = this.store?.controls?.read().controls;
        const systemManagementMode = restartControlsSnapshot
          ? resolveControls(restartControlsSnapshot, { profileId: safeId, clientId }).systemManagement
          : "ask";
        if (systemManagementMode === "block") {
          throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
        }
        if (systemManagementMode === "ask") {
          const restartOrigin = "https://localhost";
          const operationHandle = `system:${requestedMode}`;
          const promptByMode: Record<string, string> = {
            stop: "Approve stopping this browser profile",
            headed: "Approve restarting this browser profile in a visible window",
            headless: "Approve restarting this browser profile in the background",
            restart: "Approve restarting this browser profile",
          };
          const promptText = promptByMode[requestedMode] ?? "Approve restarting this browser profile";
          const approvedRestart = this.authChallenges.findApproved({
            clientId,
            profileId: safeId,
            kind: "auto_launch",
            origin: restartOrigin,
            expectedHandle: operationHandle,
          });
          if (approvedRestart) {
            const consumed = this.authChallenges.consume(approvedRestart.challengeId, {
              clientId,
              profileId: safeId,
              origin: restartOrigin,
              kind: "auto_launch",
              expectedHandle: operationHandle,
            });
            if (!consumed.ok) {
              throw new HansonError(
                "APPROVAL_REQUIRED",
                `${promptText} in the Control Portal.`,
                { profileId: safeId, reasonCode: "SYSTEM_MANAGEMENT_ASK_REQUIRED" },
              );
            }
          } else {
            const restartChallenge = this.authChallenges.create({
              clientId,
              profileId: safeId,
              origin: restartOrigin,
              kind: "auto_launch",
              portalKind: "auto_launch",
              accountHandle: operationHandle,
              promptText,
            });
            throw new HansonError(
              "APPROVAL_REQUIRED",
              `${promptText} in the Control Portal.`,
              {
                profileId: safeId,
                origin: restartOrigin,
                challengeId: restartChallenge.challengeId,
                reasonCode: "SYSTEM_MANAGEMENT_ASK_REQUIRED",
              },
            );
          }
        }
      };

      if (requestedMode === "stop") {
        if (!handle) {
          return {
            profileId: safeId,
            mode: "stopped",
            headless: null,
            restarted: false,
            message: `Profile "${safeId}" is already stopped.`,
          };
        }
        enforceSystemManagementApproval();
        let releaseStop!: () => void;
        const stopBarrier = new Promise<void>((resolve) => {
          releaseStop = resolve;
        });
        this.profileRestarts.set(safeId, stopBarrier);
        try {
          const stopped = await this.stopProfileBrowser(safeId);
          if (!stopped) {
            throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
          }
          return {
            profileId: safeId,
            mode: "stopped",
            headless: null,
            restarted: true,
            message: `Stopped profile "${safeId}" cleanly.`,
          };
        } finally {
          if (this.profileRestarts.get(safeId) === stopBarrier) {
            this.profileRestarts.delete(safeId);
          }
          releaseStop();
        }
      }

      // Enforce Hub visibility & auto-launch policies before relaunching.
      const bgMode = this.resolveRunInBackgroundMode(safeId, storedProfile);
      const controlsSnapshot = this.store?.controls?.read().controls;
      const autoLaunchMode = controlsSnapshot
        ? resolveControls(controlsSnapshot, { profileId: safeId, clientId }).autoLaunchBrowser
        : storedProfile.autoLaunch
          ? "allow"
          : "block";

      if (!handle && autoLaunchMode !== "allow") {
        throw new HansonError(
          "FORBIDDEN",
          `Auto-launch is set to "${autoLaunchMode}" for profile "${safeId}".`,
        );
      }

      const targetHeadless =
        requestedMode === "headed"
          ? false
          : requestedMode === "headless"
            ? true
            : handle
              ? handle.state.headless
              : bgMode !== "off";

      if (!targetHeadless && bgMode === "on") {
        throw new HansonError(
          "FORBIDDEN",
          `Run in background is locked to "on" (headless-only) for profile "${safeId}".`,
        );
      }
      if (targetHeadless && bgMode === "off") {
        throw new HansonError(
          "FORBIDDEN",
          `Run in background is locked to "off" (headed-only) for profile "${safeId}".`,
        );
      }
      if (!targetHeadless) {
        if (
          process.env.HANSONHUB_HEADLESS === "1" ||
          (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
        ) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            "Headed browser mode is unavailable on this host (no display server).",
          );
        }
      }

      // Already running in the exact requested mode (unless explicit "restart" was asked).
      if (handle && requestedMode !== "restart" && handle.state.headless === targetHeadless) {
        return {
          profileId: safeId,
          mode: targetHeadless ? "headless" : "headed",
          headless: targetHeadless,
          restarted: false,
          message: `Profile "${safeId}" is already running in ${targetHeadless ? "headless" : "headed"} mode.`,
        };
      }

      enforceSystemManagementApproval();

      let releaseRestart!: () => void;
      const restartBarrier = new Promise<void>((resolve) => {
        releaseRestart = resolve;
      });
      this.profileRestarts.set(safeId, restartBarrier);
      try {
        if (handle) {
          const stopped = await this.stopProfileBrowser(safeId);
          if (!stopped) {
            throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
          }
        }
        const launched = await this.launchProfile(safeId, { headless: targetHeadless });
        if (launched.headless !== targetHeadless) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            `Unable to launch profile "${safeId}" in ${targetHeadless ? "headless" : "headed"} mode.`,
          );
        }
        return {
          profileId: safeId,
          mode: launched.headless ? "headless" : "headed",
          headless: launched.headless,
          restarted: true,
          message: `Restarted profile "${safeId}" in ${launched.headless ? "headless" : "headed"} mode.`,
        };
      } finally {
        if (this.profileRestarts.get(safeId) === restartBarrier) {
          this.profileRestarts.delete(safeId);
        }
        releaseRestart();
      }
      },
      { allowPausedHeadedRecovery: requestedMode === "headed" },
    );
  }

  private async isHeadlessBlock(tab: OwnedClientTab, blocked: boolean): Promise<boolean> {
    if (!this.launcher.getAttachedHandle(tab.profileId)?.state.headless) return false;
    try {
      // OTP takes precedence over title, HTTP status and empty-DOM signals on mixed challenge pages.
      return await tab.page.evaluate((otherSignal) => {
        if (document.querySelector('input[autocomplete~="one-time-code" i]')) return false;
        const bodyText = (document.body?.innerText ?? "").slice(0, 2000);
        const idpRejected =
          /\/signin\/rejected\b/i.test(document.location.pathname) ||
          /this browser or app may not be secure/i.test(bodyText);
        return (
          otherSignal ||
          idpRejected ||
          !!document.querySelector(
            'iframe[src*="captcha" i],[data-sitekey],#challenge-running,#cf-challenge-running,.cf-turnstile'
          )
        );
      }, blocked);
    } catch {
      return false;
    }
  }

  private isHeadlessNavBlock(result: NavigateResult): boolean {
    if (result.httpStatus === 429) {
      return true;
    }
    if (/\/signin\/rejected\b/i.test(result.url)) {
      return true;
    }
    if (
      /just a moment|attention required|verify you are human|robot or human|security check|captcha|couldn.?t sign you in/i.test(
        result.title
      )
    ) {
      return true;
    }
    return false;
  }

  /**
   * When `Run in background` is set to `auto`, automatically restart a headless browser as a
   * visible window once if a site blocks headless mode, provided no other client or operator tab
   * shares the profile, and serialize the restart against concurrent profile work.
   */
  private async tryAutoHeadedFallback(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean }
  ): Promise<OwnedClientTab | null> {
    if (!context.blocked || process.env.HANSONHUB_HEADLESS === "1") {
      return null;
    }
    if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return null;
    }
    const handle = this.launcher.getAttachedHandle(profileId);
    if (!handle?.state.headless) {
      return null;
    }
    const storedProfile = this.store?.getProfile(profileId);
    if (
      !storedProfile ||
      storedProfile.unmanaged ||
      this.store?.getPaused() ||
      this.store?.recovery?.state(profileId).paused ||
      this.takeoverSessions.isActive(profileId) ||
      this.profileRestarts.has(profileId)
    ) {
      return null;
    }
    if (this.resolveRunInBackgroundMode(profileId, storedProfile) !== "auto") {
      return null;
    }
    if (this.tabs.hasOtherActiveClients(profileId, clientId)) {
      return null;
    }
    // Preserve manually opened operator tabs and any popups owned outside this client's single main tab.
    const ownTab = this.tabs.getExistingTab(profileId, clientId);
    if (!ownTab || handle.context.pages().some(page =>
      !page.isClosed() &&
      page !== ownTab.page &&
      !(page === handle.startupPage && (page.url() === "about:blank" || page.url().startsWith("chrome://newtab")))
    )) return null;
    const ownQueueKey = `${profileId}:${clientId}`;
    for (const key of this.opQueues.keys()) {
      if (key.startsWith(`${profileId}:`) && key !== ownQueueKey) {
        return null;
      }
    }

    let releaseRestart!: () => void;
    const restartBarrier = new Promise<void>((resolve) => {
      releaseRestart = resolve;
    });
    this.profileRestarts.set(profileId, restartBarrier);
    try {
      this.store?.appendAudit({
        clientId,
        profileId,
        origin: context.origin,
        action: "browser.auto_headed_fallback",
        decision: "allow",
        reasonCode: "HEADLESS_BLOCK_FALLBACK",
      });

      if (!await this.stopProfileBrowser(profileId)) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to stop the headless browser.");
      }
      const relaunched = await this.launchProfile(profileId, { headless: false });
      if (relaunched.headless) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to open a visible browser.");
      }
      return await this.requireClientTab(clientId, profileId, { allowAutoLaunch: false });
    } finally {
      if (this.profileRestarts.get(profileId) === restartBarrier) {
        this.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  }

  /** Serialize write dispatches per profile so concurrent clients wait instead of colliding on recovery state. */
  private enqueueProfileWrite<T>(profileId: string, operation: () => Promise<T>): Promise<T> {
    const prior = this.profileWriteQueues.get(profileId) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(() => {
      if (this.store?.recovery?.state(profileId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`,
        );
      }
      return operation();
    });
    const tail = next.then(() => undefined, () => undefined);
    this.profileWriteQueues.set(profileId, tail);
    void tail.finally(() => {
      if (this.profileWriteQueues.get(profileId) === tail) {
        this.profileWriteQueues.delete(profileId);
      }
    });
    return next;
  }

  /**
   * Serialize concurrent page operations for a single `(profileId, clientId)` tab
   * so overlapping navigate/read/interact calls never race on page state or interceptors.
   */
  private enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { allowPausedHeadedRecovery?: boolean },
  ): Promise<T> {
    const key = `${profileId}:${clientId}`;
    const prior = this.opQueues.get(key) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(async () => {
      // Wait for any in-progress Auto headless-to-visible restart to settle before touching tabs.
      while (this.profileRestarts.has(profileId)) {
        await this.profileRestarts.get(profileId);
      }
      if (!options?.allowPausedHeadedRecovery && this.store?.recovery?.state(profileId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`,
        );
      }
      return operation();
    });
    const tail = next.then(
      () => undefined,
      () => undefined
    );
    this.opQueues.set(key, tail);
    this.onActivity?.(true);
    void tail.finally(() => {
      if (this.opQueues.get(key) === tail) {
        this.opQueues.delete(key);
        if (!this.opQueues.size) this.onActivity?.(false);
      }
    });
    return next;
  }

  private async requireClientTab(
    clientId: string,
    profileId: string,
    options?: { allowAutoLaunch?: boolean; origin?: string }
  ): Promise<OwnedClientTab> {
    const handle = await this.requireAttachedHandle(profileId, { ...options, clientId });
    return this.tabs.getOrCreateTab(profileId, clientId, handle.context);
  }

  /**
   * Require an existing navigated tab for read/screenshot/interact so denied or
   * pre-navigation calls never allocate stray blank tabs.
   */
  private isProfileIdle(profileId: string): boolean {
    if (this.store?.getPaused()) return false;
    if (this.store?.recovery?.state(profileId).paused) return false;
    if (this.store?.getProfile(profileId)?.unmanaged) return false;
    if (this.profileWriteQueues.has(profileId)) return false;
    for (const key of this.opQueues.keys()) {
      if (key.startsWith(profileId + ":")) return false;
    }
    return true;
  }

  /**
   * Attempt zero-tap local vault authentication on a `sign_in_wall` / `needs_reauth` origin
   * strictly on the host machine BEFORE escalating to human takeover.
   */
  private async tryZeroTapLocalLogin(
    clientId: string,
    safeId: string,
    tab: OwnedClientTab,
    origin: string,
    targetUrl: string,
  ): Promise<boolean> {
    // Require explicit "allow" from agentSecretsSignIn policy (fail closed if evaluator is absent) and atomic 1-try breaker.
    const secretDecision = this.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
    if (secretDecision?.mode !== "allow") {
      return false;
    }
    const site = loginSite(this.homeDir, safeId, origin, this.store?.controls?.read().controls.vaults);
    if (
      !site ||
      !site.unattended ||
      !this.policy.evaluateNavigation(clientId, safeId, origin).allowed ||
      !this.store?.recovery ||
      this.store.getPaused() ||
      this.store.getProfile(safeId)?.isProtected ||
      this.store.getProfile(safeId)?.unmanaged ||
      this.store.recovery.state(safeId).pending
    ) {
      return false;
    }
    const alone = [...this.opQueues.keys()].filter((k) => k.startsWith(safeId + ":")).length === 1;
    if (!alone) {
      return false;
    }
    const policy = this.store.getActivePolicy(clientId, safeId, origin);
    const controlsSnapshot = this.store.controls?.read().controls;
    const optOutAllowed = controlsSnapshot
      ? !resolveControls(controlsSnapshot, { profileId: safeId, origin, clientId }).strictMode
      : false;
    const originTrusted =
      (policy?.origin === origin && policy.grantedBy !== "agent") || optOutAllowed;
    if (!originTrusted) {
      return false;
    }
    if (!this.signInBreaker.tryReserve(safeId, origin)) {
      return false;
    }
    this.store.recovery.pause(safeId, origin);
    let login: Page | undefined;
    let resumed = false;
    try {
      login = await tab.page.context().newPage();
      if (
        (await localLogin(login, site, true)) &&
        !this.store.getPaused() &&
        this.policy.evaluateNavigation(clientId, safeId, targetUrl).allowed
      ) {
        this.signInBreaker.reset(safeId, origin);
        this.store.recovery.resume(safeId, null);
        resumed = true;
        return true;
      }
      return false;
    } finally {
      if (login) {
        await login.close().catch(() => {});
      }
      // Never leave `recovery.paused = 1` latched if zero-tap autofill failed or threw with no pending write.
      if (!resumed) {
        const st = this.store.recovery.state(safeId);
        if (st.paused && !st.pending) {
          this.store.recovery.resume(safeId, null);
        }
      }
    }
  }

  private async requireExistingClientTab(
    clientId: string,
    profileId: string
  ): Promise<OwnedClientTab> {
    await this.requireAttachedHandle(profileId);
    const existing = this.tabs.getExistingTab(profileId, clientId);
    if (!existing) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "No active approved page for this client. Call navigate to an allowed origin first.",
        { profileId, reasonCode: "NO_ACTIVE_TAB" }
      );
    }
    this.tabs.assertTabOwnership(existing.page, profileId, clientId);
    await existing.interceptor.ensureAttached();
    return existing;
  }
}
