import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
  type BrowserRuntimeState,
  type IStateStore,
  type LaunchProfileOptions,
} from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import {
  buildRemoteDebuggingRequiredError,
  inferBrowserKindFromUserDataDir,
  probeDevToolsActivePort,
} from "../default-browser-attach";
import { probeExternalCdpUrl, type AttachedBrowserHandle } from "../launcher";
import type { GracefulShutdownResult } from "../profile-supervisor";
import type { RuntimeContext } from "./types";
import { runtimeRefreshDetachedWatchStatus } from "./watch-status";

/**
 * Unmanaged profiles without an explicit `profileDirectory` are strictly attach-only
 * (everyday browser DevToolsActivePort or explicit CDP URL): they must NEVER enter
 * managed Chromium spawning, lock-file removal, or Playwright Chromium fallback.
 */
export function isExternalAttachOnlyProfile(
  storedProfile?: { unmanaged?: boolean; profileDirectory?: string } | null,
): boolean {
  return Boolean(storedProfile?.unmanaged && !storedProfile.profileDirectory);
}

export function resolveRunInBackgroundMode(
  store: IStateStore | undefined,
  profileId: string,
  storedProfile?: { headlessMode?: boolean } | null,
  scope?: { clientId?: string; origin?: string },
): "off" | "auto" | "on" {
  const controlsSnapshot = store?.controls?.read().controls;
  if (controlsSnapshot) {
    return resolveControls(
      controlsSnapshot,
      scope ? { profileId, clientId: scope.clientId, origin: scope.origin } : profileId,
    ).runInBackground;
  }
  const headlessPref = storedProfile?.headlessMode ?? store?.getSettings?.().headlessMode ?? true;
  return headlessPref ? "auto" : "off";
}

async function tryAttachUnmanagedProfile(
  ctx: RuntimeContext,
  safeId: string,
  storedProfile: {
    userDataDir: string;
    cdpUrl?: string | null;
    profileDirectory?: string;
    browserKind?: BrowserRuntimeState["browserKind"];
  },
): Promise<BrowserRuntimeState | null> {
  // Explicit sub-profile directory launches must NEVER silently attach to an arbitrary
  // DevToolsActivePort session (which may belong to a different signed-in sub-profile).
  if (storedProfile.profileDirectory) {
    return null;
  }
  if (storedProfile.userDataDir && !storedProfile.userDataDir.startsWith("external-cdp:")) {
    const fromActivePort = await ctx.launcher.attachExternalUserDataDir(safeId, storedProfile.userDataDir, {
      browserKind: storedProfile.browserKind,
    });
    if (fromActivePort) {
      return fromActivePort;
    }
  }
  if (storedProfile.cdpUrl) {
    return ctx.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl, {
      browserKind: storedProfile.browserKind,
      ...(storedProfile.userDataDir && !storedProfile.userDataDir.startsWith("external-cdp:")
        ? { userDataDir: storedProfile.userDataDir }
        : {}),
    });
  }
  return null;
}

export async function runtimeLaunchProfile(
  ctx: RuntimeContext,
  profileId: string,
  options?: LaunchProfileOptions,
): Promise<BrowserRuntimeState> {
  const safeId = assertSafeProfileId(profileId);
  const storedProfile = ctx.store?.getProfile(safeId);
  if (isExternalAttachOnlyProfile(storedProfile)) {
    const attached = await tryAttachUnmanagedProfile(ctx, safeId, storedProfile!);
    if (attached) {
      return attached;
    }
    if (storedProfile!.cdpUrl) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Unable to attach to external unmanaged CDP endpoint",
        { profileId: safeId },
      );
    }
    throw buildRemoteDebuggingRequiredError(
      safeId,
      storedProfile!.userDataDir,
      storedProfile!.browserKind,
    );
  }
  // Chromium owns a single process lock per user-data root, even for different subprofiles.
  const root = storedProfile?.profileDirectory ? storedProfile.userDataDir.toLowerCase() : undefined;
  if (root && ctx.launchingRoots.has(root)) {
    throw new HansonError("BROWSER_UNAVAILABLE", "Browser directory is in use.");
  }
  if (root) ctx.launchingRoots.add(root);
  try {
    if (root) {
      for (const other of ctx.store?.listProfiles() ?? []) {
        if (
          other.id !== safeId &&
          other.userDataDir.toLowerCase() === root &&
          (await ctx.launcher.getProfileRuntimeStatus(other.id)).running
        ) {
          throw new HansonError("BROWSER_UNAVAILABLE", "Stop the other browser using this directory first.");
        }
      }
    }
    const state = await ctx.launcher.launchProfile(
      safeId,
      {
        ...options,
        profileDirectory: storedProfile?.profileDirectory,
        pinnedKind: options?.browserPath ? undefined : storedProfile?.browserKind,
        browserPath: options?.browserPath ?? storedProfile?.browserPath,
      },
      storedProfile?.userDataDir,
    );
    if (state.browserKind && storedProfile) {
      const fallback =
        state.browserKind === "playwright-chromium" &&
        storedProfile.browserKind &&
        storedProfile.browserKind !== state.browserKind;
      if (fallback) {
        if (ctx.fallbackNotified.has(safeId)) return state;
        ctx.fallbackNotified.add(safeId);
        ctx.store?.appendAudit({
          profileId: safeId,
          action: "browser.fallback",
          decision: "allow",
          reasonCode: "SIGN_IN_AGAIN",
        });
        return { ...state, signInNotice: true };
      }
      ctx.fallbackNotified.delete(safeId);
      if (
        storedProfile.browserKind !== state.browserKind ||
        storedProfile.browserPath !== state.executablePath ||
        options?.browserPath
      ) {
        ctx.store?.pinBrowser?.(safeId, state.browserKind, state.executablePath);
      }
    }
    return state;
  } finally {
    if (root) ctx.launchingRoots.delete(root);
  }
}

export async function runtimeAttachProfile(
  ctx: RuntimeContext,
  profileId: string,
): Promise<BrowserRuntimeState | null> {
  const safeId = assertSafeProfileId(profileId);
  const storedProfile = ctx.store?.getProfile(safeId);
  let state: BrowserRuntimeState | null = null;
  if (storedProfile?.unmanaged) {
    state = await tryAttachUnmanagedProfile(ctx, safeId, storedProfile);
    if (!state && !isExternalAttachOnlyProfile(storedProfile)) {
      state = await ctx.launcher.attachProfile(safeId);
    }
  } else {
    state = await ctx.launcher.attachProfile(safeId);
  }
  const handle = ctx.launcher.getAttachedHandle(safeId);
  if (handle) {
    await runtimeEnsureContextReconciled(ctx, safeId, handle);
  }
  return state;
}

export async function runtimeGetProfileRuntimeStatus(
  ctx: RuntimeContext,
  profileId: string,
): Promise<{
  running: boolean;
  attached: boolean;
  runtime: BrowserRuntimeState | null;
}> {
  const safeId = assertSafeProfileId(profileId);
  const baseStatus = await ctx.launcher.getProfileRuntimeStatus(safeId);
  if (baseStatus.running) {
    if (!baseStatus.attached && baseStatus.runtime?.cdpPort) {
      await runtimeRefreshDetachedWatchStatus(
        ctx,
        safeId,
        baseStatus.runtime.cdpPort,
        baseStatus.runtime.headless,
      );
    }
    return baseStatus;
  }
  ctx.detachedWatchCache.delete(safeId);

  const storedProfile = ctx.store?.getProfile(safeId);
  if (!isExternalAttachOnlyProfile(storedProfile)) {
    return baseStatus;
  }

  if (storedProfile!.userDataDir && !storedProfile!.userDataDir.startsWith("external-cdp:")) {
    const probe = await probeDevToolsActivePort(storedProfile!.userDataDir, 350);
    if (probe.live && probe.activePort) {
      const inferredKind =
        storedProfile!.browserKind ?? inferBrowserKindFromUserDataDir(storedProfile!.userDataDir);
      return {
        running: true,
        attached: false,
        runtime: {
          profileId: safeId,
          pid: 0,
          cdpPort: probe.activePort.port,
          wsEndpoint: probe.activePort.wsEndpoint,
          executablePath: `external-cdp:${storedProfile!.userDataDir}`,
          ...(inferredKind ? { browserKind: inferredKind } : {}),
          headless: false,
          startedAt: storedProfile!.updatedAt,
        },
      };
    }
  }

  if (storedProfile!.cdpUrl) {
    const probed = await probeExternalCdpUrl(storedProfile!.cdpUrl, 400);
    if (probed?.reachable) {
      return {
        running: true,
        attached: false,
        runtime: {
          profileId: safeId,
          pid: 0,
          cdpPort: probed.cdpPort,
          wsEndpoint: probed.wsEndpoint,
          executablePath: "external-cdp",
          ...(storedProfile!.browserKind ? { browserKind: storedProfile!.browserKind } : {}),
          headless: false,
          startedAt: storedProfile!.updatedAt,
        },
      };
    }
  }

  return baseStatus;
}

export async function runtimeListActiveProfileIds(ctx: RuntimeContext): Promise<string[]> {
  const active = new Set<string>(await ctx.launcher.listActiveProfileIds());
  const storedProfiles = ctx.store?.listProfiles() ?? [];
  await Promise.all(
    storedProfiles
      .filter((profile) => profile.unmanaged && !active.has(profile.id))
      .map(async (profile) => {
        const status = await runtimeGetProfileRuntimeStatus(ctx, profile.id).catch(() => null);
        if (status?.running) {
          active.add(profile.id);
        }
      }),
  );
  return Array.from(active).sort();
}

export async function runtimeStopProfileBrowserDetailed(
  ctx: RuntimeContext,
  profileId: string,
  options?: { preserveDurableTabs?: boolean },
): Promise<GracefulShutdownResult> {
  const safeId = assertSafeProfileId(profileId);
  ctx.autoEscalatedProfiles.delete(safeId);
  ctx.profileLastActivityAt.delete(safeId);
  const storedProfile = ctx.store?.getProfile(safeId);
  // Unmanaged external browsers (user's everyday Chrome/Brave/Edge) must NEVER be killed:
  // detach HansOnHub's isolated agent tabs and CDP client only.
  if (storedProfile?.unmanaged) {
    const wasAttached = Boolean(ctx.launcher.getAttachedHandle(safeId));
    await runtimeDetachProfile(ctx, safeId);
    return { exited: wasAttached, method: "skipped_unowned", flushCompleted: false };
  }
  ctx.pacer.clear(safeId);
  ctx.keepAlive.clearProfile(safeId);
  ctx.signInBreaker.reset(safeId);
  ctx.authChallenges.revokeByProfile(safeId);
  ctx.takeoverSessions.profiles.pages.delete(safeId);
  await ctx.takeoverSessions.stop(safeId);
  ctx.store?.recovery?.releasePause(safeId);
  if (options?.preserveDurableTabs) {
    await ctx.tabs.releaseProfileInMemory(safeId);
  } else {
    await ctx.tabs.releaseProfile(safeId);
  }
  if (typeof ctx.launcher.stopProfileBrowserDetailed === "function") {
    return ctx.launcher.stopProfileBrowserDetailed(safeId);
  }
  const exited = await ctx.launcher.stopProfileBrowser(safeId);
  return { exited, method: exited ? "cdp" : "already_dead", flushCompleted: exited };
}

export async function runtimeDetachProfile(ctx: RuntimeContext, profileId: string): Promise<void> {
  const safeId = assertSafeProfileId(profileId);
  ctx.pacer.clear(safeId);
  ctx.keepAlive.clearProfile(safeId);
  ctx.takeoverSessions.profiles.pages.delete(safeId);
  await ctx.takeoverSessions.stop(safeId);
  ctx.store?.recovery?.releasePause(safeId);
  await ctx.tabs.releaseProfile(safeId);
  await ctx.launcher.detachProfile(safeId);
}

/**
 * Clear cookies and site storage for one canonical origin inside `profileId` via CDP
 * `Storage.clearDataForOrigin`, without exposing or reading cookie values.
 */
export async function runtimeClearOriginStorage(
  ctx: RuntimeContext,
  profileId: string,
  origin: string,
): Promise<void> {
  const safeId = assertSafeProfileId(profileId);
  const canonicalOrigin = parseCanonicalOrigin(origin);
  const handle = await runtimeRequireAttachedHandle(ctx, safeId, { allowAutoLaunch: false });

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
    ctx.keepAlive.unmarkOrigin(safeId, canonicalOrigin);
  } finally {
    await session.detach().catch(() => {});
    if (tempPage && !tempPage.isClosed()) {
      await tempPage.close().catch(() => {});
    }
  }
}

/**
 * Single-flight persisted-tab reconciliation per attached BrowserContext so concurrent
 * calls or early attaches (`sessionStatus`, `attachProfile`) can never race or skip re-adoption.
 * Returns `true` only when reconciliation completed without any transient target lookup/attach failure;
 * unowned tab listing & cleanup fail closed until `reconciledCompleteContexts` is established.
 */
export function runtimeEnsureContextReconciled(
  ctx: RuntimeContext,
  profileId: string,
  handle: AttachedBrowserHandle,
): Promise<boolean> {
  if (ctx.reconciledCompleteContexts.has(handle.context)) {
    return Promise.resolve(true);
  }
  let pending = ctx.reconciliationPromises.get(handle.context);
  if (!pending) {
    const storedProfile = ctx.store?.getProfile(profileId);
    pending = ctx.tabs
      .reconcilePersistedTabs(profileId, handle.context, {
        headless: handle.state.headless,
        externalBrowser: isExternalAttachOnlyProfile(storedProfile),
      })
      .then((res) => {
        // Remove any newly adopted or quarantined pages from reattachedOrphanPages so restart/fallback
        // blocker checks never misclassify restored client tabs, popups, or revoked-client tabs as disposable orphans (HH-63).
        if (handle.reattachedOrphanPages) {
          for (const page of handle.context.pages()) {
            if (ctx.tabs.getPageOwner(page) !== null || ctx.tabs.isQuarantinedPage(page)) {
              handle.reattachedOrphanPages.delete(page);
            }
          }
        }
        if (res.complete) {
          ctx.reconciledCompleteContexts.add(handle.context);
          return true;
        }
        // Allow the next call to retry reconciliation cleanly.
        ctx.reconciliationPromises.delete(handle.context);
        return false;
      })
      .catch(() => {
        ctx.reconciliationPromises.delete(handle.context);
        return false;
      });
    ctx.reconciliationPromises.set(handle.context, pending);
  }
  return pending;
}

/**
 * Ensure the profile's Chromium instance is attached via CDP, auto-reattaching
 * across daemon restarts when `.runtime.json` points to a live browser, and
 * honoring opt-in per-profile `autoLaunch` on authorized `navigate` calls.
 */
export async function runtimeRequireAttachedHandle(
  ctx: RuntimeContext,
  profileId: string,
  options?: { allowAutoLaunch?: boolean; clientId?: string; origin?: string },
): Promise<AttachedBrowserHandle> {
  const existing = ctx.launcher.getAttachedHandle(profileId);
  if (existing) {
    await runtimeEnsureContextReconciled(ctx, profileId, existing);
    return existing;
  }

  const storedProfile = ctx.store?.getProfile(profileId);
  let attachedState: BrowserRuntimeState | null = null;
  const isExternalAttachOnly = isExternalAttachOnlyProfile(storedProfile);
  if (storedProfile?.unmanaged) {
    attachedState = await tryAttachUnmanagedProfile(ctx, profileId, storedProfile);
    if (!attachedState && !isExternalAttachOnly) {
      attachedState = await ctx.launcher.attachProfile(profileId);
    }
  } else {
    attachedState = await ctx.launcher.attachProfile(profileId);
  }

  if (!attachedState && options?.allowAutoLaunch === true && !isExternalAttachOnly) {
    const controlsSnapshot = ctx.store?.controls?.read().controls;
    const autoLaunchMode = controlsSnapshot
      ? resolveControls(controlsSnapshot, {
          profileId: storedProfile?.id ?? profileId,
          profileProtected: storedProfile?.isProtected,
          clientId: options.clientId,
          origin: options.origin,
        }).autoLaunchBrowser
      : storedProfile?.autoLaunch === true
        ? "allow"
        : "block";

    let shouldLaunch = autoLaunchMode === "allow";
    if (autoLaunchMode === "ask" && options.clientId) {
      const launchOrigin = "https://localhost";
      const launchHandle = "system:launch";
      const approvedLaunch = ctx.authChallenges.findApproved({
        clientId: options.clientId,
        profileId,
        kind: "auto_launch",
        origin: launchOrigin,
        expectedHandle: launchHandle,
      });
      if (approvedLaunch) {
        const consumed = ctx.authChallenges.consume(approvedLaunch.challengeId, {
          clientId: options.clientId,
          profileId,
          origin: launchOrigin,
          kind: "auto_launch",
          expectedHandle: launchHandle,
        });
        shouldLaunch = consumed.ok;
      } else {
        const launchChallenge = ctx.authChallenges.create({
          clientId: options.clientId,
          profileId,
          origin: launchOrigin,
          kind: "auto_launch",
          portalKind: "auto_launch",
          accountHandle: launchHandle,
          promptText: "Approve launching this browser profile",
        });
        ctx.onPendingRequestCreated();
        throw new HansonError(
          "APPROVAL_REQUIRED",
          "Approve launching the browser for this profile in the Control Portal.",
          {
            profileId,
            origin: launchOrigin,
            challengeId: launchChallenge.challengeId,
            reasonCode: "AUTO_LAUNCH_ASK_REQUIRED",
          },
        );
      }
    }

    if (shouldLaunch) {
      const resolvedBg = resolveRunInBackgroundMode(ctx.store, profileId, storedProfile, {
        ...(options.clientId ? { clientId: options.clientId } : {}),
        ...(options.origin ? { origin: options.origin } : {}),
      });
      const storeHeadless = resolvedBg !== "off";
      const headless =
        process.env.HANSONHUB_HEADED === "1"
          ? false
          : process.env.HANSONHUB_HEADLESS === "1"
            ? true
            : storeHeadless;
      attachedState = await ctx.launchProfile(profileId, { headless });
    }
  }

  if (!attachedState) {
    if (isExternalAttachOnly && storedProfile && !storedProfile.cdpUrl) {
      throw buildRemoteDebuggingRequiredError(
        profileId,
        storedProfile.userDataDir,
        storedProfile.browserKind,
      );
    }
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "Browser is not running for this profile. Launch the profile first.",
      { profileId },
    );
  }

  const handle = ctx.launcher.getAttachedHandle(profileId);
  if (!handle) {
    throw new HansonError("BROWSER_UNAVAILABLE", "Failed to attach to profile browser", {
      profileId,
    });
  }
  await runtimeEnsureContextReconciled(ctx, profileId, handle);
  return handle;
}
