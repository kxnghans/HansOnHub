import type { Locator, Page } from "playwright-core";
import type { AuthEvalTarget } from "./trusted-frames";

export const DEFAULT_AUTH_COOLDOWN_MS = 2 * 60 * 1000;
export const DEFAULT_CHAR_DELAY_MIN_MS = 8;
export const DEFAULT_CHAR_DELAY_MAX_MS = 24;
export const DEFAULT_POINTER_MOVE_STEPS = 5;

export type AuthCooldownReason =
  | "otp_expired"
  | "otp_abandoned"
  | "rate_limited"
  | "auth_failed";

export interface AuthCooldownEntry {
  profileId: string;
  origin: string;
  reason: AuthCooldownReason;
  startedAt: number;
  expiresAt: number;
  remainingMs: number;
}

/**
 * Origin-scoped authentication cooldown tracker.
 * Prevents agents from firing back-to-back `POST /login` loops after an abandoned or
 * expired OTP challenge or explicit provider rate limit, surfacing clear cooldown /
 * Tier 1 / Tier 3 escalation guidance instead.
 */
const MAX_AUTH_COOLDOWN_ENTRIES = 256;

export class AuthCooldownTracker {
  private readonly entries = new Map<string, Omit<AuthCooldownEntry, "remainingMs">>();

  private key(profileId: string, origin: string): string {
    return `${profileId}::${origin}`;
  }

  public recordCooldown(
    profileId: string,
    origin: string,
    reason: AuthCooldownReason,
    options?: { durationMs?: number; nowMs?: number },
  ): AuthCooldownEntry {
    const nowMs = options?.nowMs ?? Date.now();
    for (const [k, existing] of this.entries) {
      if (existing.expiresAt <= nowMs) this.entries.delete(k);
    }
    const durationMs = Math.max(0, options?.durationMs ?? DEFAULT_AUTH_COOLDOWN_MS);
    const entry = {
      profileId,
      origin,
      reason,
      startedAt: nowMs,
      expiresAt: nowMs + durationMs,
    };
    const key = this.key(profileId, origin);
    this.entries.delete(key);
    while (this.entries.size >= MAX_AUTH_COOLDOWN_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, entry);
    return { ...entry, remainingMs: durationMs };
  }

  public getActiveCooldown(
    profileId: string,
    origin: string,
    nowMs = Date.now(),
  ): AuthCooldownEntry | null {
    const k = this.key(profileId, origin);
    const entry = this.entries.get(k);
    if (!entry) return null;
    const remainingMs = entry.expiresAt - nowMs;
    if (remainingMs <= 0) {
      this.entries.delete(k);
      return null;
    }
    return { ...entry, remainingMs };
  }

  public clearCooldown(profileId: string, origin?: string): boolean {
    if (origin !== undefined) {
      return this.entries.delete(this.key(profileId, origin));
    }
    const prefix = `${profileId}::`;
    let removed = false;
    for (const k of Array.from(this.entries.keys())) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
        removed = true;
      }
    }
    return removed;
  }

  public listActive(nowMs = Date.now()): AuthCooldownEntry[] {
    const active: AuthCooldownEntry[] = [];
    for (const [k, entry] of Array.from(this.entries.entries())) {
      const remainingMs = entry.expiresAt - nowMs;
      if (remainingMs <= 0) {
        this.entries.delete(k);
        continue;
      }
      active.push({ ...entry, remainingMs });
    }
    return active;
  }
}

export interface HumanPaceOptions {
  minCharDelayMs?: number;
  maxCharDelayMs?: number;
  /** Cap total typing jitter per field so long passwords / unit tests stay bounded and snappy. */
  maxTotalDelayMs?: number;
  pointerSteps?: number;
  deterministicJitter?: boolean;
  /** When true, skips sleep delays while preserving focus/input/change/blur event order. */
  fastMode?: boolean;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Compute a deterministic bounded inter-keystroke delay in milliseconds.
 */
export function boundedCharDelayMs(index: number, options?: HumanPaceOptions): number {
  if (options?.fastMode) return 0;
  const min = Math.max(0, options?.minCharDelayMs ?? DEFAULT_CHAR_DELAY_MIN_MS);
  const max = Math.max(min, options?.maxCharDelayMs ?? DEFAULT_CHAR_DELAY_MAX_MS);
  if (max === 0) return 0;
  if (options?.deterministicJitter) {
    const span = max - min;
    return min + ((index * 7 + 3) % (span + 1));
  }
  const span = max - min;
  return min + Math.floor(Math.random() * (span + 1));
}

/**
 * Human-paced SPA input filler: focuses the input, emits realistic keystrokes with bounded
 * small jitter (firing framework `input`/`change`/`blur` handlers), and falls back cleanly
 * to `locator.fill()` if a minimal mock or controlled input doesn't accept `pressSequentially`.
 * Never logs or persists `value`.
 */
export async function fillInputHumanPaced(
  locator: Locator,
  value: string,
  options?: HumanPaceOptions,
): Promise<boolean> {
  const timeout = 2_500;
  const maxTotalDelayMs = Math.max(0, options?.maxTotalDelayMs ?? 400);
  const perCharDelay =
    value.length > 0 && !options?.fastMode
      ? Math.min(
          boundedCharDelayMs(0, options),
          Math.floor(maxTotalDelayMs / Math.max(1, value.length)),
        )
      : 0;

  if (typeof locator.click === "function") {
    await locator.click({ timeout: 1_000 }).catch(() => undefined);
  } else if (typeof locator.focus === "function") {
    await locator.focus({ timeout: 1_000 }).catch(() => undefined);
  }

  let typedOk = false;
  if (typeof locator.pressSequentially === "function" && value.length <= 64) {
    typedOk = await locator
      .fill("", { timeout: 1_000 })
      .catch(() => undefined)
      .then(() =>
        locator.pressSequentially(value, {
          ...(perCharDelay > 0 ? { delay: perCharDelay } : {}),
          timeout,
        }),
      )
      .then(async () => {
        if (typeof locator.inputValue !== "function") return true;
        const actual = await locator.inputValue({ timeout: 500 }).catch(() => "");
        return actual.length > 0;
      })
      .catch(() => false);
  }

  if (!typedOk && typeof locator.fill === "function") {
    typedOk = await locator
      .fill(value, { timeout })
      .then(async () => {
        if (typeof locator.inputValue !== "function") return true;
        const actual = await locator.inputValue({ timeout: 500 }).catch(() => "");
        return actual.length > 0;
      })
      .catch(() => false);
  }

  // Ensure framework validation listeners observing `blur` run cleanly on top-level SPAs.
  if (typedOk && typeof locator.dispatchEvent === "function") {
    await locator.dispatchEvent("change").catch(() => undefined);
    await locator.blur?.({ timeout: 500 }).catch(() => undefined);
  }

  return typedOk;
}

/**
 * Smoothly move the pointer to a submit button's center before clicking so behavioral
 * fraud shields observe realistic mouse approach rather than a teleported click.
 */
export async function moveAndClickHumanPaced(
  page: Pick<Page, "mouse">,
  locator: Locator,
  options?: HumanPaceOptions & { timeout?: number },
): Promise<boolean> {
  const timeout = options?.timeout ?? 2_000;
  const steps = Math.max(1, Math.min(12, options?.pointerSteps ?? DEFAULT_POINTER_MOVE_STEPS));

  if (
    typeof locator.boundingBox === "function" &&
    page.mouse &&
    typeof page.mouse.move === "function"
  ) {
    try {
      const box = await locator.boundingBox({ timeout: 600 });
      if (box && box.width > 0 && box.height > 0) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        await page.mouse.move(cx, cy, { steps });
      }
    } catch {
      // Non-fatal: continue directly to trusted locator click.
    }
  }

  return locator
    .click({ timeout })
    .then(() => true)
    .catch(() => false);
}

/**
 * Synthetic DOM fallback for unit-test environments without Playwright locators:
 * fires `focus` -> `input` -> `change` -> `blur` using the native value setter and
 * resets React's `_valueTracker`.
 */
export async function fillTargetInputSynthetic(
  target: AuthEvalTarget,
  origin: string,
  selector: string,
  value: string,
  options?: { markSecret?: boolean },
): Promise<boolean> {
  return target
    .evaluate(
      ({
        expected,
        sel,
        val,
        markSecret,
      }: {
        expected: string;
        sel: string;
        val: string;
        markSecret: boolean;
      }) => {
        if (document.location.origin !== expected) return false;
        const el = document.querySelector(sel);
        if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return false;
        if (markSecret) {
          el.setAttribute("data-hansonhub-secret-field", "1");
        }
        el.focus?.();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })
          ._valueTracker;
        if (tracker && typeof tracker.setValue === "function") {
          tracker.setValue("");
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
        return true;
      },
      { expected: origin, sel: selector, val: value, markSecret: Boolean(options?.markSecret) },
    )
    .catch(() => false);
}

/**
 * Format an agent-facing cooldown error payload recommending wait / Tier 1 / Tier 3 escalation.
 */
export function buildAuthCooldownSummary(entry: AuthCooldownEntry): {
  summary: string;
  next_action: string;
} {
  const remainingSec = Math.max(1, Math.ceil(entry.remainingMs / 1_000));
  const reasonLabel =
    entry.reason === "otp_expired"
      ? "an expired OTP challenge"
      : entry.reason === "otp_abandoned"
        ? "an abandoned OTP challenge"
        : entry.reason === "rate_limited"
          ? "provider rate limiting"
          : "repeated failed sign-in attempts";
  return {
    summary: `Sign-in cooldown active for ${entry.origin} (${remainingSec}s remaining) after ${reasonLabel}. No credentials were resubmitted.`,
    next_action: `Wait ${remainingSec}s before retrying, ask the operator via the Tier 1 Portal challenge card, or escalate to Tier 3 Take Over.`,
  };
}
