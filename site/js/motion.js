/*
 * Lightweight Scrollcraft progress tracker for [data-sc-scene] elements.
 * Drives a normalized --sc-p (0..1) CSS custom property via CSSOM over a short
 * ~280px reveal window while honoring prefers-reduced-motion and <= 640px static layouts.
 */

const REVEAL_SPAN_PX = 280;
const MOBILE_QUERY = "(max-width: 640px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function clamp01(value) {
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

/* Attach passive scroll-linked progress tracking and return a deterministic cleanup hook. */
export function initScrollMotion(rootEl) {
  const scope = rootEl instanceof Element || rootEl instanceof Document ? rootEl : document;
  const scenes = Array.from(scope.querySelectorAll("[data-sc-scene]")).filter(
    (node) => node instanceof HTMLElement
  );

  if (scenes.length === 0) {
    return () => {};
  }

  const reducedMotionMql = window.matchMedia(REDUCED_MOTION_QUERY);
  const mobileMql = window.matchMedia(MOBILE_QUERY);
  const lastValues = new WeakMap();
  let frameId = null;

  /* Apply a quantized --sc-p value only when changed enough to avoid needless style churn. */
  function writeProgress(scene, rawProgress) {
    const clamped = clamp01(rawProgress);
    const quantized = Math.round(clamped * 250) / 250;
    if (lastValues.get(scene) === quantized) {
      return;
    }
    lastValues.set(scene, quantized);
    scene.style.setProperty("--sc-p", String(quantized));
    scene.dataset.scState = quantized >= 0.98 ? "complete" : quantized > 0.02 ? "active" : "idle";
  }

  function isStaticMode() {
    return reducedMotionMql.matches || mobileMql.matches;
  }

  /* Measure scene rects in a single rAF batch; never mutates layout-triggering properties. */
  function updateAllScenes() {
    frameId = null;
    if (isStaticMode()) {
      for (const scene of scenes) {
        writeProgress(scene, 1);
      }
      return;
    }

    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    const startThreshold = viewportHeight * 0.88;

    for (const scene of scenes) {
      const rect = scene.getBoundingClientRect();
      const raw = (startThreshold - rect.top) / REVEAL_SPAN_PX;
      writeProgress(scene, raw);
    }
  }

  function scheduleUpdate() {
    if (frameId !== null) {
      return;
    }
    frameId = window.requestAnimationFrame(updateAllScenes);
  }

  /* Initialize immediately so scenes already in view render at their true progress. */
  updateAllScenes();

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });
  reducedMotionMql.addEventListener("change", scheduleUpdate);
  mobileMql.addEventListener("change", scheduleUpdate);

  return function cleanupScrollMotion() {
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    window.removeEventListener("scroll", scheduleUpdate);
    window.removeEventListener("resize", scheduleUpdate);
    reducedMotionMql.removeEventListener("change", scheduleUpdate);
    mobileMql.removeEventListener("change", scheduleUpdate);
  };
}
