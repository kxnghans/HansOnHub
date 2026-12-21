/**
 * Lightweight, CSP-safe ScrollCraft reveal engine for the Control Portal.
 * Gives Portal cards, stat tiles, and site rows smooth GPU-only entrance motion
 * matching the marketing site's easing while respecting prefers-reduced-motion
 * and guaranteeing no element ever remains hidden.
 */

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const TARGET_SELECTOR = ".panel-card, .stat-tile, .site-row-card";

export function initPortalMotion(rootEl: HTMLElement | null): () => void {
  if (!rootEl || typeof window === "undefined") {
    return () => {};
  }

  const reduced =
    typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
  const targets = Array.from(rootEl.querySelectorAll<HTMLElement>(TARGET_SELECTOR)).filter(
    (el) => !el.closest("dialog, .modal-backdrop") && !el.hidden
  );

  if (reduced || targets.length === 0 || typeof IntersectionObserver === "undefined") {
    for (const el of targets) {
      el.classList.remove("portal-scroll-reveal");
      el.classList.add("is-revealed");
    }
    return () => {};
  }

  const vh = window.innerHeight || 900;
  const aboveFold: HTMLElement[] = [];
  const belowFold: HTMLElement[] = [];

  for (const el of targets) {
    if (el.dataset.portalRevealed === "true") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    el.classList.add("portal-scroll-reveal");
    if (rect.top < vh * 0.96) {
      aboveFold.push(el);
    } else {
      belowFold.push(el);
    }
  }

  const reveal = (el: HTMLElement, delayMs = 0) => {
    if (delayMs > 0) {
      el.style.setProperty("--portal-reveal-delay", `${delayMs}ms`);
    }
    el.dataset.portalRevealed = "true";
    el.classList.add("is-revealed");
  };

  let rafA = 0;
  let rafB = 0;
  rafA = window.requestAnimationFrame(() => {
    rafB = window.requestAnimationFrame(() => {
      aboveFold.forEach((el, idx) => {
        reveal(el, Math.min(220, idx * 42));
      });
    });
  });

  const observer = new IntersectionObserver(
    (entries) => {
      let batchIdx = 0;
      for (const entry of entries) {
        if (entry.isIntersecting || entry.boundingClientRect.bottom <= 0) {
          const target = entry.target as HTMLElement;
          observer.unobserve(target);
          reveal(target, Math.min(160, batchIdx * 36));
          batchIdx += 1;
        }
      }
    },
    { rootMargin: "48px 0px 48px 0px", threshold: 0.01 }
  );

  for (const el of belowFold) {
    observer.observe(el);
  }

  // Safety sweep so dynamically expanded or fast-scrolled elements can never remain hidden.
  const safetyTimer = window.setTimeout(() => {
    for (const el of aboveFold) {
      if (el.dataset.portalRevealed !== "true") reveal(el, 0);
    }
  }, 450);

  return () => {
    window.cancelAnimationFrame(rafA);
    window.cancelAnimationFrame(rafB);
    window.clearTimeout(safetyTimer);
    observer.disconnect();
  };
}
