import crypto from "node:crypto";
import type { CDPSession, Page } from "playwright-core";

export type HumanActivitySignalKind = "input" | "blur";

export interface HumanActivityOptions {
  /** Idle duration after last trusted human hardware event before auto-resume. Defaults to 4000ms. */
  idleDebounceMs?: number;
  /** Maximum time an agent operation seamlessly waits for human idle before yielding `HUMAN_ACTIVE`. Defaults to 15000ms. */
  waitBudgetMs?: number;
  /** Cooldown after an agent synthetic input action ends so trailing CDP input events never self-trigger. Defaults to 250ms. */
  postAgentGraceMs?: number;
  /** Brief settle delay after the human switches away from the tab (hidden/window-blur). Defaults to 250ms. */
  blurResumeDelayMs?: number;
  /** Clock provider for deterministic unit testing. */
  clock?: () => number;
}

export interface HumanActivityState {
  humanActive: boolean;
  idleInMs: number;
  lastHumanEventAt: number | null;
}

export interface HumanIdleWaitResult {
  waited: boolean;
  resumed: boolean;
  waitedMs: number;
  remainingMs: number;
}

const DEFAULT_IDLE_DEBOUNCE_MS = 4_000;
const DEFAULT_WAIT_BUDGET_MS = 15_000;
const DEFAULT_POST_AGENT_GRACE_MS = 250;
const DEFAULT_BLUR_RESUME_DELAY_MS = 250;

function clampEnvInt(
  raw: string | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!raw) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export function resolveCoBrowseIdleDebounceMs(env: NodeJS.ProcessEnv = process.env): number {
  return clampEnvInt(env.HANSONHUB_CO_BROWSE_IDLE_MS, 150, 30_000, DEFAULT_IDLE_DEBOUNCE_MS);
}

export function resolveCoBrowseWaitBudgetMs(env: NodeJS.ProcessEnv = process.env): number {
  return clampEnvInt(env.HANSONHUB_CO_BROWSE_WAIT_MS, 250, 60_000, DEFAULT_WAIT_BUDGET_MS);
}

/**
 * Build the self-contained isolated-world listener script.
 * Runs exclusively in a CDP isolated world (invisible to page JavaScript in the main world),
 * transmits ONLY the literal string `"input"` or `"blur"`, and never captures keystrokes,
 * text, coordinates, DOM contents, or URLs.
 */
function buildIsolatedWorldListenerScript(bindingName: string): string {
  const safeBinding = JSON.stringify(bindingName);
  return `(() => {
    if (globalThis.__hhHumanIsolatedInstalled) return;
    Object.defineProperty(globalThis, "__hhHumanIsolatedInstalled", {
      value: true,
      writable: false,
      configurable: false,
      enumerable: false,
    });

    const emit = (kind) => {
      const fn = globalThis[${safeBinding}];
      if (typeof fn === "function") {
        try {
          fn(kind);
        } catch {
          // Ignore teardown races.
        }
      }
    };

    let lastInputSent = 0;
    let lastMoveSent = 0;
    let lastPointerX = null;
    let lastPointerY = null;

    const onDirectInput = (event) => {
      if (!event.isTrusted) return;
      const now = Date.now();
      if (now - lastInputSent < 100) return;
      lastInputSent = now;
      emit("input");
    };

    const onPointerMove = (event) => {
      if (!event.isTrusted) return;
      const x = event.clientX;
      const y = event.clientY;
      if (lastPointerX === null || lastPointerY === null) {
        lastPointerX = x;
        lastPointerY = y;
        return;
      }
      const dist = Math.hypot(x - lastPointerX, y - lastPointerY);
      if (dist < 16) return;
      lastPointerX = x;
      lastPointerY = y;
      const now = Date.now();
      if (now - lastMoveSent < 180) return;
      lastMoveSent = now;
      lastInputSent = now;
      emit("input");
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        emit("blur");
      }
    };

    // Non-capturing window blur with strict target check so tabbing between form fields
    // inside the document NEVER triggers tab-departure resume.
    const onWindowBlur = (event) => {
      if (!event.isTrusted || event.target !== window) return;
      emit("blur");
    };

    for (const evtName of ["pointerdown", "keydown", "wheel", "touchstart", "input"]) {
      window.addEventListener(evtName, onDirectInput, { capture: true, passive: true });
    }
    window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange, { capture: true, passive: true });
    window.addEventListener("blur", onWindowBlur, { capture: false, passive: true });
  })();`;
}

/**
 * Per-tab, zero-PII co-browsing activity tracker for headed and attached browsers.
 *
 * Security & correctness invariants:
 * - Listeners and CDP `Runtime.addBinding` live exclusively inside a per-page CDP isolated world
 *   whose `executionContextId` is verified on the host — page JS in the main world cannot see,
 *   invoke, or spoof `"input"` or `"blur"`.
 * - Captures ONLY `"input"` / `"blur"` signals from `event.isTrusted === true` — zero keystrokes,
 *   text, pointer coordinates, DOM content, or URLs ever leave the browser.
 * - Tracks per-page activity deadlines so a popup losing focus never shortens its opener's
 *   active window (or vice versa), and form-field focus changes never fire window-departure blur.
 * - `runAsAgent(fn)` wraps ONLY synthetic input dispatches (clicks/fills/presses/submits),
 *   never passive waits or navigations, so human activity during waits is never missed.
 */
export class TabHumanActivityTracker {
  private readonly idleDebounceMs: number;
  private readonly waitBudgetMs: number;
  private readonly postAgentGraceMs: number;
  private readonly blurResumeDelayMs: number;
  private readonly clock: () => number;
  private readonly attachedPages = new WeakSet<Page>();
  private readonly cdpSessions = new Map<Page, CDPSession>();
  private readonly activeUntilByPage = new Map<Page, number>();
  private readonly defaultKey = Symbol("default");

  private agentOpsInFlight = 0;
  private ignoreSignalsUntilMs = 0;
  private defaultActiveUntilMs = 0;
  private lastHumanEventAt: number | null = null;

  constructor(options: HumanActivityOptions = {}) {
    this.idleDebounceMs = options.idleDebounceMs ?? resolveCoBrowseIdleDebounceMs();
    this.waitBudgetMs = options.waitBudgetMs ?? resolveCoBrowseWaitBudgetMs();
    this.postAgentGraceMs = options.postAgentGraceMs ?? DEFAULT_POST_AGENT_GRACE_MS;
    this.blurResumeDelayMs = options.blurResumeDelayMs ?? DEFAULT_BLUR_RESUME_DELAY_MS;
    this.clock = options.clock ?? Date.now;
  }

  /**
   * Attach isolated-world trusted-input listeners to a headed/attached Playwright `Page`.
   * Safe to call on mock pages (no-op when CDP sessions are unavailable) and idempotent.
   */
  public async attachToPage(page: Page): Promise<void> {
    if (this.attachedPages.has(page) || page.isClosed()) {
      return;
    }
    const ctx = typeof page.context === "function" ? page.context() : null;
    if (!ctx || typeof ctx.newCDPSession !== "function") {
      return;
    }
    this.attachedPages.add(page);

    const token = crypto.randomBytes(12).toString("hex");
    const worldName = `hh_human_world_${token}`;
    const bindingName = `hh_human_sig_${token}`;
    const source = buildIsolatedWorldListenerScript(bindingName);

    let session: CDPSession | null = null;
    try {
      session = await ctx.newCDPSession(page);
      this.cdpSessions.set(page, session);

      const isolatedContextIds = new Set<number>();

      session.on("Runtime.executionContextCreated", (event) => {
        const ctxInfo = event.context as {
          id?: number;
          name?: string;
          auxData?: { isDefault?: boolean };
        };
        if (
          typeof ctxInfo.id === "number" &&
          ctxInfo.name === worldName &&
          ctxInfo.auxData?.isDefault === false
        ) {
          isolatedContextIds.add(ctxInfo.id);
        }
      });

      session.on("Runtime.executionContextDestroyed", (event) => {
        if (typeof event.executionContextId === "number") {
          isolatedContextIds.delete(event.executionContextId);
        }
      });

      session.on("Runtime.executionContextsCleared", () => {
        isolatedContextIds.clear();
      });

      session.on("Runtime.bindingCalled", (event) => {
        if (event.name !== bindingName) return;
        if (!isolatedContextIds.has(event.executionContextId)) return;
        if (event.payload === "input" || event.payload === "blur") {
          this.recordHumanSignal(event.payload, page);
        }
      });

      await session.send("Runtime.enable");
      await session.send("Page.enable");
      await session.send("Runtime.addBinding", {
        name: bindingName,
        executionContextName: worldName,
      });
      await session.send("Page.addScriptToEvaluateOnNewDocument", {
        source,
        worldName,
      });

      // Immediately arm the currently loaded top-level frame in our isolated world.
      const frameTree = await session.send("Page.getFrameTree").catch(() => null);
      const mainFrameId = frameTree?.frameTree.frame.id;
      if (mainFrameId) {
        const created = await session
          .send("Page.createIsolatedWorld", {
            frameId: mainFrameId,
            worldName,
            grantUniveralAccess: false,
          })
          .catch(() => null);
        if (created && typeof created.executionContextId === "number") {
          isolatedContextIds.add(created.executionContextId);
          await session
            .send("Runtime.evaluate", {
              contextId: created.executionContextId,
              expression: source,
              silent: true,
            })
            .catch(() => {});
        }
      }

      page.once("close", () => {
        this.activeUntilByPage.delete(page);
        const existing = this.cdpSessions.get(page);
        if (existing === session) {
          this.cdpSessions.delete(page);
        }
        void session?.detach().catch(() => {});
      });
    } catch {
      this.attachedPages.delete(page);
      if (session) {
        if (this.cdpSessions.get(page) === session) {
          this.cdpSessions.delete(page);
        }
        await session.detach().catch(() => {});
      }
    }
  }

  /**
   * Detach all per-page CDP isolated-world sessions cleanly.
   */
  public async detachAll(): Promise<void> {
    const sessions = Array.from(this.cdpSessions.values());
    this.cdpSessions.clear();
    this.activeUntilByPage.clear();
    this.defaultActiveUntilMs = 0;
    await Promise.all(sessions.map((s) => s.detach().catch(() => {})));
  }

  /**
   * Record a verified human signal for `page` (or the default slot in unit tests).
   * Ignored while an agent synthetic input action is in flight or within the brief post-action grace window.
   */
  public recordHumanSignal(kind: HumanActivitySignalKind, page?: Page): void {
    const now = this.clock();
    const currentUntil = page
      ? (this.activeUntilByPage.get(page) ?? 0)
      : this.defaultActiveUntilMs;

    if (kind === "input") {
      if (this.agentOpsInFlight > 0 || now < this.ignoreSignalsUntilMs) {
        return;
      }
      this.lastHumanEventAt = now;
      const nextUntil = Math.max(currentUntil, now + this.idleDebounceMs);
      if (page) {
        this.activeUntilByPage.set(page, nextUntil);
      } else {
        this.defaultActiveUntilMs = nextUntil;
      }
      return;
    }

    // Verified window departure or tab hidden -> shorten ONLY this specific page's remaining wait.
    if (kind === "blur" && currentUntil > now) {
      const shortened = Math.min(currentUntil, now + this.blurResumeDelayMs);
      if (page) {
        this.activeUntilByPage.set(page, shortened);
      } else {
        this.defaultActiveUntilMs = shortened;
      }
    }
  }

  /**
   * Wrap ONLY an actual synthetic agent input dispatch (click/fill/press/select/submit/scroll)
   * so Chromium's `isTrusted === true` CDP input events never self-trigger `human_active`.
   */
  public async runAsAgent<T>(fn: () => Promise<T>): Promise<T> {
    this.agentOpsInFlight += 1;
    try {
      return await fn();
    } finally {
      this.agentOpsInFlight = Math.max(0, this.agentOpsInFlight - 1);
      if (this.agentOpsInFlight === 0) {
        this.ignoreSignalsUntilMs = Math.max(
          this.ignoreSignalsUntilMs,
          this.clock() + this.postAgentGraceMs,
        );
      }
    }
  }

  private effectiveActiveUntilMs(page?: Page): number {
    if (page) {
      return Math.max(this.activeUntilByPage.get(page) ?? 0, this.defaultActiveUntilMs);
    }
    let maxUntil = this.defaultActiveUntilMs;
    for (const [trackedPage, until] of this.activeUntilByPage.entries()) {
      if (trackedPage.isClosed()) {
        this.activeUntilByPage.delete(trackedPage);
        continue;
      }
      if (until > maxUntil) {
        maxUntil = until;
      }
    }
    return maxUntil;
  }

  public isHumanActive(page?: Page): boolean {
    return this.clock() < this.effectiveActiveUntilMs(page);
  }

  public getState(page?: Page): HumanActivityState {
    const now = this.clock();
    const idleInMs = Math.max(0, this.effectiveActiveUntilMs(page) - now);
    return {
      humanActive: idleInMs > 0,
      idleInMs,
      lastHumanEventAt: this.lastHumanEventAt,
    };
  }

  /**
   * Wait gracefully for the human operator to finish interacting with `page` (or any owned page
   * in the tab group when omitted). Stops early if `shouldAbort` returns true.
   */
  public async waitForHumanIdle(options?: {
    page?: Page;
    budgetMs?: number;
    pollMs?: number;
    shouldAbort?: () => boolean;
  }): Promise<HumanIdleWaitResult> {
    const targetPage = options?.page;
    const start = this.clock();
    if (!this.isHumanActive(targetPage)) {
      return { waited: false, resumed: true, waitedMs: 0, remainingMs: 0 };
    }

    const budgetMs = Math.max(0, options?.budgetMs ?? this.waitBudgetMs);
    const pollMs = Math.max(25, options?.pollMs ?? 100);
    const deadline = start + budgetMs;

    while (this.isHumanActive(targetPage)) {
      if (options?.shouldAbort?.()) {
        const now = this.clock();
        return {
          waited: true,
          resumed: false,
          waitedMs: Math.max(0, now - start),
          remainingMs: Math.max(0, this.effectiveActiveUntilMs(targetPage) - now),
        };
      }
      const now = this.clock();
      if (now >= deadline) {
        return {
          waited: true,
          resumed: false,
          waitedMs: Math.max(0, now - start),
          remainingMs: Math.max(0, this.effectiveActiveUntilMs(targetPage) - now),
        };
      }
      const remainingUntilIdle = Math.max(10, this.effectiveActiveUntilMs(targetPage) - now);
      const remainingBudget = Math.max(10, deadline - now);
      const stepMs = Math.min(pollMs, remainingUntilIdle, remainingBudget);
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }

    return {
      waited: true,
      resumed: true,
      waitedMs: Math.max(0, this.clock() - start),
      remainingMs: 0,
    };
  }
}
