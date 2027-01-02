import { assertSafeProfileId, HansonError } from "../../contracts";
import { resolvePermission } from "../takeover/permission-bridge";
import { resolveControls } from "../../contracts/controls";
import { cancelDownloads } from "../download-jobs";
import type {
  TakeoverBandwidthProfile,
  TakeoverFrameQueryOptions,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
  TakeoverModeSwitchResult,
  TakeoverResumeResult,
  TakeoverStreamOptions,
  TakeoverUnchangedFrame,
} from "../takeover-session";
import { dismissTakeoverTargets, isTakeoverTargetAvailable } from "./auth-challenges";
import { hasTakeoverVaultEntry } from "./takeover-autofill";
import type { RuntimeContext } from "./types";

function wireDialogAndPermissionHandlers(ctx: RuntimeContext): void {
  ctx.tabs.setDialogChangeListener((page) => ctx.takeoverSessions.notifyDialogChanged(page));
  ctx.takeoverSessions.setDialogAndPermissionHandlers({
    getDialogPrompt: (page) => ctx.tabs.getActiveTakeoverDialogPrompt(page),
    resolveDialog: (page, dialogId, action, promptText) =>
      ctx.tabs.resolveTakeoverDialog(page, dialogId, action, promptText),
    permissionMode: (page, profileId, origin) => {
      const owner = ctx.tabs.getPageOwner(page);
      const profile = ctx.store?.getProfile(profileId);
      if (!profile || profile.isProtected || profile.unmanaged || ctx.store?.getPaused()) return "block";
      if (owner) return ctx.policy.evaluatePopups?.(owner.clientId, profileId, origin).mode ?? "block";
      const controls = ctx.store?.controls?.read().controls;
      return controls ? resolveControls(controls, { profileId, origin }).popups : "block";
    },
    resolvePermission: async (page, input) => resolvePermission(page, input.promptId, input.decision),
  });
}

export function runtimeAssertTakeoverAllowed(ctx: RuntimeContext, id: string) {
  if (ctx.store?.getPaused()) {
    throw new HansonError(
      "PROFILE_PAUSED",
      "All HansOnHub nodes are currently paused by the operator.",
      { reasonCode: "NODES_PAUSED", profileId: id },
    );
  }
  const profile = ctx.store?.getProfile(id);
  if (!profile || !ctx.store?.recovery || profile.unmanaged) {
    throw new HansonError("FORBIDDEN", "Take over requires a managed profile.");
  }
  if (profile.isProtected) {
    throw new HansonError(
      "FORBIDDEN",
      "Take over and live streaming are blocked on Protected profiles.",
      { reasonCode: "PROFILE_PROTECTED", profileId: id },
    );
  }
  return profile;
}

/** Operator session only: turn the exact, still-owned tab into a human takeover without navigating it. */
async function takeOverObservedTab(
  ctx: RuntimeContext,
  id: string,
  handoffId: string,
  confirm: boolean,
  requestedOrigin?: string,
  options?: {
    lockId?: string;
    sessionId?: string;
    bandwidthProfile?: TakeoverBandwidthProfile;
    viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
  },
) {
  const recovery = ctx.store?.recovery;
  const profile = ctx.store?.getProfile(id);
  const targets = ctx.takeoverSessions.profiles.targets;
  const pages = ctx.takeoverSessions.profiles.pages;
  const target = targets.get(handoffId);
  const fail = () =>
    new HansonError(
      "BROWSER_UNAVAILABLE",
      "The exact sign-in tab is no longer available. Refresh the sign-in task.",
    );
  if (
    !target ||
    target.dismissed ||
    target.tab.profileId !== id ||
    !confirm ||
    !recovery ||
    !profile ||
    profile.isProtected ||
    ctx.store?.getPaused()
  ) {
    throw fail();
  }
  const { tab, page, url } = target;
  const currentOrigin = ctx.policy.normalizeOrigin(url);
  const previous = recovery.state(id);
  const work = [...ctx.opQueues].filter(([key]) => key.startsWith(id + ":"));
  // An exact auth handoff must not displace a different operator takeover or journal entry.
  const check = () => {
    const ongoing = recovery.state(id);
    const active = ctx.getDedicatedTakeoverPage(id);
    if (
      (active && active !== page) ||
      ongoing.pending ||
      (ongoing.paused && ongoing.origin && ongoing.origin !== currentOrigin) ||
      !currentOrigin ||
      (requestedOrigin && requestedOrigin !== currentOrigin) ||
      targets.get(handoffId) !== target ||
      target.dismissed ||
      !isTakeoverTargetAvailable(ctx, tab, page, url)
    ) {
      throw fail();
    }
    ctx.takeoverSessions.assertCanAcquire(id, {
      lockId: options?.lockId,
      sessionId: options?.sessionId,
    });
  };
  check();
  recovery.pause(id, currentOrigin ?? undefined);
  ctx.onPendingRequestCreated();
  let starting = false;
  try {
    wireDialogAndPermissionHandlers(ctx);
    cancelDownloads((owner) => owner.homeDir === ctx.homeDir && owner.profileId === id);
    await Promise.allSettled(work.map(([, task]) => task));
    check();
    await page.bringToFront();
    check();
    pages.set(id, page, true);
    starting = true;
    return await ctx.takeoverSessions.start(id, page, {
      mode: "control",
      hasVaultEntry: Boolean(currentOrigin && hasTakeoverVaultEntry(ctx, id, currentOrigin)),
      headless: ctx.launcher.getAttachedHandle(id)?.state.headless ?? true,
      ...options,
    });
  } catch {
    if (starting) {
      if (pages.get(id) === page) pages.delete(id);
      await ctx.takeoverSessions.stop(id).catch(() => {});
    }
    if (!previous.paused && !recovery.state(id).pending) recovery.resume(id, null);
    throw fail();
  }
}

export async function runtimeTakeOver(
  ctx: RuntimeContext,
  id: string,
  confirm: boolean,
  origin?: string,
  options?: {
    remote?: boolean;
    handoffId?: string;
    mode?: TakeoverMode;
    bandwidthProfile?: TakeoverBandwidthProfile;
    lockId?: string;
    sessionId?: string;
    force?: boolean;
    viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
  },
): Promise<TakeoverFrameSnapshot | undefined> {
  runtimeAssertTakeoverAllowed(ctx, id);
  wireDialogAndPermissionHandlers(ctx);
  const mode: TakeoverMode = options?.mode ?? "control";
  if (options?.handoffId) {
    if (!options.remote || mode !== "control") {
      throw new HansonError("FORBIDDEN", "Use remote Control for this exact sign-in tab.");
    }
    const { lockId, sessionId, bandwidthProfile, viewport } = options;
    return takeOverObservedTab(ctx, id, options.handoffId, confirm, origin, {
      lockId,
      sessionId,
      bandwidthProfile,
      viewport,
    });
  }

  if (options?.remote && options.sessionId && ctx.takeoverSessions.isActive(id)) {
    if (mode === "watch") {
      const joined = await ctx.takeoverSessions.joinWatch(id, options.sessionId);
      ctx.onPendingRequestCreated();
      return joined;
    }
    if (options.force && confirm && (!origin || origin === ctx.store?.recovery?.state(id).origin)) {
      const result = await runtimeSetTakeoverMode(ctx, id, "control", options);
      if (!result.frame) throw new HansonError("BROWSER_UNAVAILABLE", "No current frame.");
      return {
        ...result.frame,
        lockId: result.lockId,
        mode: result.mode,
        controlGeneration: result.controlGeneration,
      };
    }
  }

  // Enforce active Control lock ownership BEFORE touching browser tabs or recovery pause state.
  ctx.takeoverSessions.assertCanAcquire(id, {
    lockId: options?.lockId,
    sessionId: options?.sessionId,
    force: options?.force,
  });

  const takeoverPages = ctx.takeoverSessions.profiles.pages;

  // Watch mode: stream the live browser without pausing agents, cancelling downloads, or overriding viewport.
  if (mode === "watch") {
    // A stale Portal snapshot must never launch a browser or open a blank tab.
    const runtime = await ctx.attachProfile(id);
    const context = runtime && ctx.launcher.getAttachedHandle(id)?.context;
    if (!context) throw new HansonError("BROWSER_UNAVAILABLE", "Browser stopped. Refresh the device status.");
    const agent = ctx.tabs.getMostRecentActivePage(id);
    const pages = context.pages().filter((p) => !p.isClosed());
    const page =
      (agent && agent.context() === context ? agent : null) ??
      pages.find((p) => /^https?:/.test(p.url())) ??
      pages[0];
    if (!page) throw new HansonError("BROWSER_UNAVAILABLE", "No open tabs to watch.");
    runtimeAssertTakeoverAllowed(ctx, id);
    takeoverPages.set(id, page, true);
    ctx.tabs.attachTakeoverPageDialogListener(page, id);
    const pageOrigin = ctx.policy.normalizeOrigin(page.url()) ?? origin;
    const hasVaultEntry = Boolean(pageOrigin && hasTakeoverVaultEntry(ctx, id, pageOrigin));
    const snap = await ctx.takeoverSessions.start(id, page, {
      mode: "watch",
      hasVaultEntry,
      headless: ctx.launcher.getAttachedHandle(id)?.state.headless ?? true,
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options?.lockId ? { lockId: options.lockId } : {}),
      ...(options?.force ? { forceTakeover: true } : {}),
      ...(options?.bandwidthProfile ? { bandwidthProfile: options.bandwidthProfile } : {}),
    });
    ctx.onPendingRequestCreated();
    return snap;
  }

  const work = [...ctx.opQueues].filter(([key]) => key.startsWith(id + ":"));
  if (work.length && !confirm) {
    throw new HansonError("PROFILE_PAUSED", "Another client is active. Confirm to wait for it.");
  }
  ctx.store!.recovery!.pause(id, origin);
  ctx.onPendingRequestCreated();
  cancelDownloads((owner) => owner.homeDir === ctx.homeDir && owner.profileId === id);
  await Promise.allSettled(work.map(([, task]) => task));
  const runtime = await ctx.attachProfile(id);
  const remote = options?.remote === true;
  if (remote) {
    // Remote interactive takeover works directly over CDP screencast even on headless/cloud nodes.
    if (!runtime) await ctx.launchProfile(id, { headless: true });
  } else {
    if (runtime?.headless) await ctx.stopProfileBrowser(id);
    if (!runtime || runtime.headless) await ctx.launchProfile(id, { headless: false });
  }
  const context = ctx.launcher.getAttachedHandle(id)?.context;
  if (!context) throw new HansonError("BROWSER_UNAVAILABLE", "Profile remains paused. Retry Take over.");
  // Human sign-in reuses the profile's dedicated takeover tab (never an agent tab or leaked duplicates).
  const existingTakeover = takeoverPages.get(id);
  const page =
    existingTakeover &&
    !takeoverPages.borrowed(id) &&
    !existingTakeover.isClosed() &&
    existingTakeover.context() === context
      ? existingTakeover
      : await context.newPage();
  if (existingTakeover !== page) {
    takeoverPages.set(id, page);
    page.once("close", () => {
      if (takeoverPages.get(id) === page) takeoverPages.delete(id);
    });
  }
  ctx.tabs.attachTakeoverPageDialogListener(page, id);
  // Disconnect the previous stream before navigating or switching back to local control.
  await ctx.takeoverSessions.stop(id);
  if (origin && (existingTakeover !== page || ctx.policy.normalizeOrigin(page.url()) !== origin)) {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
  }
  await page.bringToFront();
  if (remote) {
    const hasVaultEntry = Boolean(origin && hasTakeoverVaultEntry(ctx, id, origin));
    return await ctx.takeoverSessions.start(id, page, {
      mode: "control",
      hasVaultEntry,
      headless: ctx.launcher.getAttachedHandle(id)?.state.headless ?? true,
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options?.lockId ? { lockId: options.lockId } : {}),
      ...(options?.force ? { forceTakeover: true } : {}),
      ...(options?.bandwidthProfile ? { bandwidthProfile: options.bandwidthProfile } : {}),
      ...(options?.viewport ? { viewport: options.viewport } : {}),
    });
  }
  return undefined;
}

export async function runtimeRevokeDisallowedTakeoverSessions(ctx: RuntimeContext): Promise<void> {
  const paused = ctx.store?.getPaused() === true;
  const attachedIds =
    typeof ctx.launcher.listAttachedProfileIds === "function"
      ? ctx.launcher.listAttachedProfileIds()
      : [];
  const candidateIds = new Set<string>(attachedIds);
  for (const profile of ctx.store?.listProfiles() ?? []) {
    candidateIds.add(profile.id);
  }
  for (const profileId of candidateIds) {
    if (!ctx.takeoverSessions.isActive(profileId)) continue;
    const profile = ctx.store?.getProfile(profileId);
    if (paused || !profile || profile.isProtected) {
      ctx.takeoverSessions.profiles.pages.delete(profileId);
      await ctx.takeoverSessions.stop(profileId).catch(() => {});
    }
  }
}

export function runtimeSubscribeTakeoverFrames(
  ctx: RuntimeContext,
  id: string,
  listener: (frame: TakeoverFrameSnapshot) => void,
  options?: { source?: "local" | "relay"; onClose?: () => void },
): () => void {
  const safeId = assertSafeProfileId(id);
  runtimeAssertTakeoverAllowed(ctx, safeId);
  let unsub: () => void = () => {};
  let closed = false;
  const closeOnce = () => {
    if (closed) return;
    closed = true;
    try {
      options?.onClose?.();
    } catch {
      // Isolate subscriber close errors.
    }
  };
  const isStillAllowed = (): boolean => {
    if (ctx.store?.getPaused()) return false;
    const profile = ctx.store?.getProfile(safeId);
    if (!profile || profile.isProtected) return false;
    return true;
  };
  unsub = ctx.takeoverSessions.subscribe(
    safeId,
    (frame) => {
      if (!isStillAllowed()) {
        unsub();
        closeOnce();
        void ctx.takeoverSessions.stop(safeId).catch(() => {});
        return;
      }
      listener(frame);
    },
    { emitLatest: true, source: options?.source, onClose: closeOnce },
  );
  return () => {
    unsub();
  };
}

export async function runtimeSetTakeoverMode(
  ctx: RuntimeContext,
  id: string,
  mode: TakeoverMode,
  options?: {
    operatorId?: string;
    lockId?: string;
    sessionId?: string;
    force?: boolean;
    bandwidthProfile?: TakeoverBandwidthProfile;
    viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
  },
): Promise<
  TakeoverModeSwitchResult & {
    paused: boolean;
    pending: string | null;
    origin?: string;
    frame: TakeoverFrameSnapshot | null;
  }
> {
  runtimeAssertTakeoverAllowed(ctx, id);
  // Validate ownership BEFORE touching recovery pause/resume state so concurrent tabs cannot hijack or unpause.
  ctx.takeoverSessions.assertOwnership(
    id,
    mode === "control" ? options : { ...options, force: false },
    "switch stream mode",
  );

  const recovery = ctx.store?.recovery;
  const before = recovery?.state(id);
  // Only a live dispatch can race this handback. A prior interruption stays
  // visible for reconciliation without keeping the operator in Control.
  if (mode === "watch" && before?.pending != null && recovery?.isInFlight(id)) {
    throw new HansonError(
      "UNKNOWN_OUTCOME",
      "An interrupted write is pending review. Confirm or resume it before releasing Control mode.",
      {
        reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM",
        pending: before.pending,
        origin: before.origin ? ctx.policy.normalizeOrigin(before.origin) : null,
        paused: before.paused,
      },
    );
  }

  if (mode === "control") {
    const info = ctx.takeoverSessions.getSessionInfo(id);
    if (recovery && !before?.paused) {
      recovery.pause(id, info?.origin ?? undefined);
    }
    cancelDownloads((owner) => owner.homeDir === ctx.homeDir && owner.profileId === id);
    const work = [...ctx.opQueues].filter(([key]) => key.startsWith(id + ":"));
    if (work.length > 0) {
      await Promise.allSettled(work.map(([, task]) => task));
    }
  } else if (mode === "watch" && ctx.takeoverSessions.getMode(id) === "control") {
    if (before?.paused) recovery?.releasePause(id);
  }
  const switched = ctx.takeoverSessions.setMode(id, mode, {
    ...options,
    skipScreencastRestart: Boolean(mode === "control" && options?.viewport),
  });
  if (mode === "watch") dismissTakeoverTargets(ctx, ctx.getDedicatedTakeoverPage(id));
  if (options?.bandwidthProfile) {
    await ctx.takeoverSessions.setBandwidthProfile(id, options.bandwidthProfile, {
      ...options,
      lockId: switched.lockId,
    });
  }
  let resizedFrame: TakeoverFrameSnapshot | null = null;
  if (mode === "control" && options?.viewport) {
    resizedFrame = await ctx.takeoverSessions
      .dispatchInput(
        id,
        {
          type: "resize",
          width: options.viewport.width,
          height: options.viewport.height,
          deviceScaleFactor: options.viewport.deviceScaleFactor ?? 2,
          isMobile: Boolean(options.viewport.isMobile),
        },
        { ...options, lockId: switched.lockId, settleMs: 0 },
      )
      .catch(() => null);
  }
  ctx.onPendingRequestCreated();
  const latest = resizedFrame ?? (await ctx.takeoverSessions.getLatestFrame(id).catch(() => null));
  const frame = latest && !("unchanged" in latest) ? latest : null;
  // In-flight writes can finish while Control drains the profile's operation queue.
  const current = recovery?.state(id);
  return {
    ...switched,
    paused: current?.paused ?? mode === "control",
    pending: current?.pending ?? null,
    origin: current?.origin ? ctx.policy.normalizeOrigin(current.origin) ?? undefined : undefined,
    frame,
  };
}

export async function runtimeStartTakeoverStream(
  ctx: RuntimeContext,
  id: string,
  options?: TakeoverStreamOptions,
): Promise<TakeoverFrameSnapshot> {
  runtimeAssertTakeoverAllowed(ctx, id);
  wireDialogAndPermissionHandlers(ctx);
  const mode: TakeoverMode = options?.mode ?? "control";
  if (mode === "control" && !ctx.store?.recovery?.state(id).paused) {
    throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to stream frames.");
  }
  const page = ctx.getDedicatedTakeoverPage(id);
  if (!page || page.isClosed()) {
    throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available.");
  }
  const origin = ctx.policy.normalizeOrigin(page.url()) ?? ctx.store?.recovery?.state(id).origin ?? undefined;
  const hasVaultEntry =
    options?.hasVaultEntry ?? Boolean(origin && hasTakeoverVaultEntry(ctx, id, origin));
  return ctx.takeoverSessions.start(id, page, {
    headless: ctx.launcher.getAttachedHandle(id)?.state.headless ?? true,
    ...options,
    mode,
    hasVaultEntry,
  });
}

export async function runtimeGetTakeoverFrame(
  ctx: RuntimeContext,
  id: string,
  options?: TakeoverFrameQueryOptions,
): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null> {
  if (!ctx.takeoverSessions.isActive(id) && !ctx.store?.recovery?.state(id).paused) {
    return null;
  }
  runtimeAssertTakeoverAllowed(ctx, id);
  wireDialogAndPermissionHandlers(ctx);
  const owner = options?.streamOwner;
  const frame = await ctx.takeoverSessions.getLatestFrame(id, options);
  runtimeAssertTakeoverAllowed(ctx, id);
  // A passive read can race a replacement while CDP is collecting page metadata.
  return owner && frame ? ctx.takeoverSessions.viewerFrame(id, owner, frame) : frame;
}

export async function runtimeSendTakeoverInput(
  ctx: RuntimeContext,
  id: string,
  event: TakeoverInputEvent,
  options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean },
): Promise<TakeoverFrameSnapshot | null> {
  runtimeAssertTakeoverAllowed(ctx, id);
  wireDialogAndPermissionHandlers(ctx);
  if (!ctx.takeoverSessions.isActive(id) && !ctx.store?.recovery?.state(id).paused) {
    throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to accept remote input.");
  }
  if (event.type === "sealed_input") {
    return ctx.takeoverSessions.dispatchSealedInput(id, event.ciphertext, {
      e2eeBox: ctx.challengeE2ee,
      ...options,
    });
  }
  return ctx.takeoverSessions.dispatchInput(id, event, options);
}

/**
 * Release the Control pause on expiry or tab close. The interrupted-write journal is independent.
 */
export function releaseStaleRemoteTakeoverPause(
  ctx: RuntimeContext,
  profileId: string,
  mode: TakeoverMode,
  closeDedicatedPage: boolean,
): void {
  const takeoverPages = ctx.takeoverSessions.profiles.pages;
  // During expiration, asking the session manager for the active page re-enters expireIfIdle.
  const page = takeoverPages.get(profileId);
  if (mode === "watch") {
    if (page && takeoverPages.borrowed(profileId)) takeoverPages.delete(profileId);
    ctx.onPendingRequestCreated();
    return;
  }
  dismissTakeoverTargets(ctx, page);
  const borrowed = takeoverPages.borrowed(profileId);
  takeoverPages.delete(profileId);
  if (closeDedicatedPage && page && !borrowed && !page.isClosed()) {
    if (page.context().pages().some((other) => other !== page && !other.isClosed())) {
      void page.close().catch(() => {});
    } else {
      void page.goto("about:blank").catch(() => {});
    }
  }
  ctx.store?.recovery?.releasePause(profileId);
  ctx.onPendingRequestCreated();
}

export async function runtimeStopTakeoverStream(
  ctx: RuntimeContext,
  id: string,
  options?: {
    lockId?: string;
    sessionId?: string;
    operatorId?: string;
    force?: boolean;
    releasePause?: boolean;
  },
): Promise<void> {
  const endedMode = ctx.takeoverSessions.getMode(id);
  if (!endedMode && options?.releasePause) return;
  await ctx.takeoverSessions.stop(id, {
    ...options,
    enforceOwnership: true,
  });
  if (ctx.takeoverSessions.isActive(id)) {
    if (options?.releasePause && endedMode === "control" && ctx.takeoverSessions.getMode(id) === "watch") {
      ctx.store?.recovery?.releasePause(id);
    }
    ctx.onPendingRequestCreated();
    return;
  }
  const takeoverPages = ctx.takeoverSessions.profiles.pages;
  const page = ctx.getDedicatedTakeoverPage(id);
  dismissTakeoverTargets(ctx, page);
  const borrowed = takeoverPages.borrowed(id);
  takeoverPages.delete(id);
  if (page && !borrowed) {
    // Never close Chromium's last window, but do not leave the login screen exposed.
    if (page.context().pages().some((other) => other !== page && !other.isClosed())) {
      await page.close().catch(() => {});
    } else {
      await page.goto("about:blank").catch(() => {});
    }
  }
  if (options?.releasePause === true && endedMode === "control" && !ctx.takeoverSessions.isActive(id)) {
    ctx.store?.recovery?.releasePause(id);
    ctx.onPendingRequestCreated();
  }
}

/**
 * Explicit operator handback: verifies lock ownership when provided, releases the exclusive
 * takeover lock, tears down screencast & tab state, clears the pause flag, and resumes workflows.
 */
export async function runtimeResumeAfterTakeover(
  ctx: RuntimeContext,
  id: string,
  options?: { operatorId?: string; resumeToken?: string; force?: boolean; pending?: string | null },
): Promise<TakeoverResumeResult> {
  const takeoverPages = ctx.takeoverSessions.profiles.pages;
  const page = ctx.getDedicatedTakeoverPage(id);
  const result = await ctx.takeoverSessions.resumeAfterTakeover(id, options);
  dismissTakeoverTargets(ctx, page);
  const borrowed = takeoverPages.borrowed(id);
  takeoverPages.delete(id);
  if (page && !borrowed) {
    if (page.context().pages().some((other) => other !== page && !other.isClosed())) {
      await page.close().catch(() => {});
    } else {
      await page.goto("about:blank").catch(() => {});
    }
  }
  const recovery = ctx.store?.recovery;
  if (
    recovery &&
    recovery.state(id).paused &&
    (recovery.state(id).pending === null || options?.pending !== undefined)
  ) {
    recovery.resume(id, options?.pending ?? null);
  }
  return result;
}

export async function runtimeResumeProfile(
  ctx: RuntimeContext,
  id: string,
  pending: string | null,
  origin?: string,
  options?: { force?: boolean; lockId?: string; sessionId?: string; ackPending?: string },
): Promise<void> {
  const recovery = ctx.store?.recovery;
  if (!recovery || ctx.store?.getPaused()) throw new HansonError("PROFILE_PAUSED", "Hub paused.");
  const state = recovery.state(id);
  if (options?.ackPending) {
    if (!options.force) throw new HansonError("FORBIDDEN", "Acknowledgement requires --force.");
    if (recovery.ackFencedOp(id, options.ackPending)) return;
    if (state.pending !== options.ackPending || recovery.isInFlight(id)) {
      throw new HansonError("UNKNOWN_OUTCOME", "No matching interrupted write.");
    }
    recovery.settleInterruption(id, options.ackPending);
    return;
  }
  if (!state.paused || pending !== state.pending) {
    throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
  }
  // Resume must release the same viewer's lock, even if the request also supplied force.
  const owner = { lockId: options?.lockId, sessionId: options?.sessionId };
  if (ctx.takeoverSessions.getMode(id) === "control" && options?.sessionId) {
    ctx.takeoverSessions.assertOwnership(id, owner, "resume agents");
  }
  // Strict reconciliation whenever an interrupted write is pending.
  if (state.pending !== null) {
    const page = ctx.getDedicatedTakeoverPage(id);
    if (state.origin && origin !== state.origin) {
      throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
    }
    // Control release / pending reconciliation is operator-driven and must never be vetoed by heuristic auth status.
    await runtimeStopTakeoverStream(ctx, id, owner);
    dismissTakeoverTargets(ctx, page);
    recovery.resume(id, pending);
    return;
  }

  // Pure sign-in pause (state.pending === null): explicit operator force-resume clears the pause cleanly.
  if (options?.force === true) {
    const page = ctx.getDedicatedTakeoverPage(id);
    await runtimeStopTakeoverStream(ctx, id, options.sessionId ? owner : { force: true });
    dismissTakeoverTargets(ctx, page);
    recovery.resume(id, null);
    return;
  }

  if (state.origin && origin && origin !== state.origin) {
    throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
  }
  const page = ctx.getDedicatedTakeoverPage(id);
  await runtimeStopTakeoverStream(ctx, id, owner);
  dismissTakeoverTargets(ctx, page);
  recovery.resume(id, null);
}
