import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../../core/recovery";
import type { TargetHandle } from "../common";

export type ScrollVisualDirection = "up" | "down" | "left" | "right" | "top" | "bottom";

/** Derive a clean directional label from explicit scroll direction or numeric wheel deltas. */
export function inferScrollDirection(input: {
  direction?: string;
  deltaX?: number;
  deltaY?: number;
}): ScrollVisualDirection | undefined {
  if (
    input.direction === "up" ||
    input.direction === "down" ||
    input.direction === "left" ||
    input.direction === "right" ||
    input.direction === "top" ||
    input.direction === "bottom"
  ) {
    return input.direction;
  }
  const dx = input.deltaX ?? 0;
  const dy = input.deltaY ?? 0;
  if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) > 0) {
    return dy > 0 ? "down" : "up";
  }
  if (Math.abs(dx) > 0) {
    return dx > 0 ? "right" : "left";
  }
  return undefined;
}

/**
 * Smoothly scroll either `window` or a scrollable element container when an operator is actively
 * watching (60 FPS cubic ease-out over ~260ms, bounded by a strict `setTimeout` deadline so a
 * backgrounded/occluded window whose `rAF` pauses can NEVER hang).
 * When no viewer is watching (or document is hidden / reduced-motion), scrolls instantaneously.
 */
export async function scrollWindowOrContainer(
  page: Page,
  handle: TargetHandle | undefined,
  input: { direction?: string; deltaX: number; deltaY?: number },
  smooth: boolean,
): Promise<void> {
  if (handle) {
    await handle.evaluate(
      async (el, opts) => {
        if (!el.isConnected) throw new Error("Scroll target detached");
        const startLeft = el.scrollLeft;
        const startTop = el.scrollTop;
        let targetLeft = startLeft;
        let targetTop = startTop;
        if (opts.direction === "top") {
          targetTop = 0;
        } else if (opts.direction === "bottom") {
          targetTop = Math.max(0, el.scrollHeight - el.clientHeight);
        } else {
          const step = Math.max(1, Math.round(el.clientHeight * 0.75));
          const dy = opts.deltaY ?? (opts.direction === "up" ? -step : opts.direction === "down" ? step : 0);
          targetTop = Math.max(0, Math.min(Math.max(0, el.scrollHeight - el.clientHeight), startTop + dy));
          targetLeft = Math.max(0, Math.min(Math.max(0, el.scrollWidth - el.clientWidth), startLeft + opts.deltaX));
        }
        const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
        if (
          !opts.smooth ||
          document.hidden ||
          reduced ||
          (Math.abs(targetTop - startTop) < 4 && Math.abs(targetLeft - startLeft) < 4)
        ) {
          el.scrollTo({ top: targetTop, left: targetLeft, behavior: "instant" });
          return;
        }
        const durationMs = Math.min(300, Math.max(180, Math.round(160 + Math.hypot(targetLeft - startLeft, targetTop - startTop) * 0.14)));
        const started = performance.now();
        await new Promise<void>((resolve) => {
          let settled = false;
          let rafId = 0;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.cancelAnimationFrame(rafId);
            window.clearTimeout(deadline);
            if (el.isConnected) {
              el.scrollTo({ top: targetTop, left: targetLeft, behavior: "instant" });
            }
            resolve();
          };
          const deadline = window.setTimeout(finish, durationMs + 80);
          const stepFrame = () => {
            if (settled) return;
            const elapsed = performance.now() - started;
            const t = Math.min(1, elapsed / durationMs);
            const eased = 1 - Math.pow(1 - t, 3);
            el.scrollTo({
              top: startTop + (targetTop - startTop) * eased,
              left: startLeft + (targetLeft - startLeft) * eased,
              behavior: "instant",
            });
            if (t < 1 && el.isConnected && !document.hidden) {
              rafId = window.requestAnimationFrame(stepFrame);
            } else {
              finish();
            }
          };
          rafId = window.requestAnimationFrame(stepFrame);
        });
      },
      { ...input, smooth },
    );
    return;
  }

  await page.evaluate(
    async (opts) => {
      const root = document.scrollingElement || document.documentElement;
      const startLeft = window.scrollX;
      const startTop = window.scrollY;
      const maxTop = Math.max(0, root.scrollHeight - window.innerHeight);
      const maxLeft = Math.max(0, root.scrollWidth - window.innerWidth);
      let targetLeft = startLeft;
      let targetTop = startTop;
      if (opts.direction === "top") {
        targetTop = 0;
      } else if (opts.direction === "bottom") {
        targetTop = maxTop;
      } else {
        const step = Math.max(240, Math.round(window.innerHeight * 0.75));
        const dy = opts.deltaY ?? (opts.direction === "up" ? -step : opts.direction === "down" ? step : 0);
        targetTop = Math.max(0, Math.min(maxTop, startTop + dy));
        targetLeft = Math.max(0, Math.min(maxLeft, startLeft + opts.deltaX));
      }
      const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      if (
        !opts.smooth ||
        document.hidden ||
        reduced ||
        (Math.abs(targetTop - startTop) < 4 && Math.abs(targetLeft - startLeft) < 4)
      ) {
        window.scrollTo({ top: targetTop, left: targetLeft, behavior: "instant" });
        return;
      }
      const durationMs = Math.min(300, Math.max(180, Math.round(160 + Math.hypot(targetLeft - startLeft, targetTop - startTop) * 0.14)));
      const started = performance.now();
      await new Promise<void>((resolve) => {
        let settled = false;
        let rafId = 0;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.cancelAnimationFrame(rafId);
          window.clearTimeout(deadline);
          window.scrollTo({ top: targetTop, left: targetLeft, behavior: "instant" });
          resolve();
        };
        const deadline = window.setTimeout(finish, durationMs + 80);
        const stepFrame = () => {
          if (settled) return;
          const elapsed = performance.now() - started;
          const t = Math.min(1, elapsed / durationMs);
          const eased = 1 - Math.pow(1 - t, 3);
          window.scrollTo({
            top: startTop + (targetTop - startTop) * eased,
            left: startLeft + (targetLeft - startLeft) * eased,
            behavior: "instant",
          });
          if (t < 1 && !document.hidden) {
            rafId = window.requestAnimationFrame(stepFrame);
          } else {
            finish();
          }
        };
        rafId = window.requestAnimationFrame(stepFrame);
      });
    },
    { ...input, smooth },
  );
}

/**
 * Bring an off-screen (or viewport-edge) target smoothly into the comfortable center of the
 * viewport when an operator is watching so off-screen agent interactions tell a continuous
 * visual story instead of silently acting off-screen or snapping in 1 frame.
 * Always bounded by a strict `setTimeout` deadline (never hangs on paused `rAF`).
 */
export async function revealTargetForViewer(
  handle: TargetHandle,
  timeoutMs: number,
  smooth: boolean,
  onWillScroll?: (direction: ScrollVisualDirection) => Promise<void> | void,
): Promise<{ scrolled: boolean; direction?: ScrollVisualDirection }> {
  if (smooth && typeof handle.evaluate === "function") {
    const maxBudgetMs = Math.max(80, Math.min(260, timeoutMs));
    if (onWillScroll) {
      const predictedDir = await handle
        .evaluate((el) => {
          if (!el || !el.isConnected || typeof el.getBoundingClientRect !== "function") return null;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return null;
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 800;
          const padX = Math.min(48, Math.round(vw * 0.06));
          const padY = Math.min(72, Math.round(vh * 0.1));
          if (rect.top >= padY && rect.bottom <= vh - padY && rect.left >= padX && rect.right <= vw - padX) {
            return null;
          }
          const dy = rect.top + rect.height / 2 - vh / 2;
          const dx = rect.left + rect.width / 2 - vw / 2;
          if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return null;
          return Math.abs(dy) >= Math.abs(dx)
            ? (dy > 0 ? "down" : "up")
            : (dx > 0 ? "right" : "left");
        })
        .catch(() => null);
      if (predictedDir) {
        await Promise.resolve(onWillScroll(predictedDir)).catch(() => {});
      }
    }
    const outcome = await handle
      .evaluate(async (el, budgetMs) => {
        if (!el || !el.isConnected || typeof el.getBoundingClientRect !== "function") {
          return { scrolled: false as const };
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          return { scrolled: false as const };
        }
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const padX = Math.min(48, Math.round(vw * 0.06));
        const padY = Math.min(72, Math.round(vh * 0.1));
        const comfortablyVisible =
          rect.top >= padY &&
          rect.bottom <= vh - padY &&
          rect.left >= padX &&
          rect.right <= vw - padX;
        if (comfortablyVisible) {
          return { scrolled: false as const };
        }

        // Traverse across ShadowRoot boundaries to locate the nearest scrollable ancestor.
        let scrollContainer: Element | null = null;
        for (let node: Element | null = el; node; ) {
          const rootNode = node.getRootNode();
          node = node.parentElement ?? (rootNode instanceof ShadowRoot ? rootNode.host : null);
          if (!node || node === document.scrollingElement) break;
          const style = window.getComputedStyle(node);
          const canScrollY = node.scrollHeight > node.clientHeight + 4 && /^(auto|scroll|overlay)$/.test(style.overflowY);
          const canScrollX = node.scrollWidth > node.clientWidth + 4 && /^(auto|scroll|overlay)$/.test(style.overflowX);
          if (canScrollY || canScrollX) {
            scrollContainer = node;
            break;
          }
        }

        const startX = scrollContainer ? scrollContainer.scrollLeft : window.scrollX;
        const startY = scrollContainer ? scrollContainer.scrollTop : window.scrollY;
        let deltaX = 0;
        let deltaY = 0;
        if (scrollContainer) {
          const cRect = scrollContainer.getBoundingClientRect();
          deltaY = rect.top + rect.height / 2 - (cRect.top + cRect.height / 2);
          deltaX = rect.left + rect.width / 2 - (cRect.left + cRect.width / 2);
        } else {
          deltaY = rect.top + rect.height / 2 - vh / 2;
          deltaX = rect.left + rect.width / 2 - vw / 2;
        }
        const root = document.scrollingElement || document.documentElement;
        const maxX = scrollContainer
          ? Math.max(0, scrollContainer.scrollWidth - scrollContainer.clientWidth)
          : Math.max(0, root.scrollWidth - vw);
        const maxY = scrollContainer
          ? Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight)
          : Math.max(0, root.scrollHeight - vh);
        const targetX = Math.max(0, Math.min(maxX, startX + deltaX));
        const targetY = Math.max(0, Math.min(maxY, startY + deltaY));
        const moveX = targetX - startX;
        const moveY = targetY - startY;
        if (Math.abs(moveX) < 6 && Math.abs(moveY) < 6) {
          return { scrolled: false as const };
        }
        const direction: "up" | "down" | "left" | "right" =
          Math.abs(moveY) >= Math.abs(moveX)
            ? moveY > 0
              ? "down"
              : "up"
            : moveX > 0
              ? "right"
              : "left";

        const applyScroll = (x: number, y: number) => {
          if (scrollContainer) {
            scrollContainer.scrollTo({ left: x, top: y, behavior: "instant" });
          } else {
            window.scrollTo({ left: x, top: y, behavior: "instant" });
          }
        };

        const reduced = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
        if (document.hidden || reduced) {
          applyScroll(targetX, targetY);
          return { scrolled: true as const, direction };
        }

        const durationMs = Math.min(budgetMs, Math.max(120, Math.round(130 + Math.hypot(moveX, moveY) * 0.12)));
        const started = performance.now();
        await new Promise<void>((resolve) => {
          let settled = false;
          let rafId = 0;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.cancelAnimationFrame(rafId);
            window.clearTimeout(deadline);
            if (el.isConnected) applyScroll(targetX, targetY);
            resolve();
          };
          const deadline = window.setTimeout(finish, durationMs + 80);
          const tick = () => {
            if (settled) return;
            const t = Math.min(1, (performance.now() - started) / durationMs);
            const eased = 1 - Math.pow(1 - t, 3);
            applyScroll(startX + moveX * eased, startY + moveY * eased);
            if (t < 1 && el.isConnected && !document.hidden) {
              rafId = window.requestAnimationFrame(tick);
            } else {
              finish();
            }
          };
          rafId = window.requestAnimationFrame(tick);
        });
        return { scrolled: true as const, direction };
      }, maxBudgetMs)
      .catch(() => null);

    // Only run Playwright's fallback scrollIntoViewIfNeeded when the DOM reveal failed or cross-frame.
    if (outcome === null && typeof handle.scrollIntoViewIfNeeded === "function") {
      await handle.scrollIntoViewIfNeeded({ timeout: Math.min(timeoutMs, 2000) }).catch(() => {});
    }
    return outcome ?? { scrolled: false };
  }

  if (typeof handle.scrollIntoViewIfNeeded === "function") {
    await handle.scrollIntoViewIfNeeded({ timeout: Math.min(timeoutMs, 2000) }).catch(() => {});
  }
  return { scrolled: false };
}

/**
 * Dispatch `page.mouse.wheel` smoothly in eased micro-steps when watched (preserving exact total delta),
 * checking abort status between steps, or single-shot when running headless in the background.
 */
export async function dispatchWheelWithSmoothing(
  page: Page,
  deltaX: number,
  deltaY: number,
  smooth: boolean,
): Promise<void> {
  if (!smooth || Math.hypot(deltaX, deltaY) <= 100) {
    await page.mouse.wheel(deltaX, deltaY);
    return;
  }
  const weights = [0.24, 0.22, 0.18, 0.15, 0.12, 0.09] as const;
  let sentX = 0;
  let sentY = 0;
  for (let i = 0; i < weights.length; i += 1) {
    assertRequestNotAborted("wheel");
    const isLast = i === weights.length - 1;
    const stepX = isLast ? deltaX - sentX : Math.round(deltaX * weights[i]!);
    const stepY = isLast ? deltaY - sentY : Math.round(deltaY * weights[i]!);
    sentX += stepX;
    sentY += stepY;
    if (stepX !== 0 || stepY !== 0) {
      await page.mouse.wheel(stepX, stepY);
    }
    if (!isLast) {
      await new Promise((resolve) => setTimeout(resolve, 28));
    }
  }
}
