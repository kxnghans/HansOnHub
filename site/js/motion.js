/*
 * HansOnHub ScrollCraft Motion Engine (adapted from HansOnDeck's ScrollCraft architecture).
 * Drives:
 *   - [data-sc-scene]: continuous --sc-p (0..1) scroll-scrubbed progress
 *   - [data-sc-in] / [data-sc-stagger]: single-fire 14px flow & staggered child entrances
 *   - [data-sc-kinetic]: line-masked editorial headline reveals (descender-safe)
 *   - [data-sc-parallax]: subtle GPU depth shift on scroll
 *   - [data-sc-magnet]: fine-pointer magnetic pull on primary CTA buttons
 *
 * Strictly zero innerHTML, CSP-safe (CSSOM only), and reduced-motion accessible.
 */

const REVEAL_SPAN_PX = 300;
const MOBILE_QUERY = "(max-width: 640px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

function clamp01(value) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

/* Split a heading's text into wrapped line-masked spans using DOM APIs only. */
function splitElementLines(element) {
  if (element.dataset.scSplitDone === "true") {
    return Array.from(element.querySelectorAll(".sc-split-inner"));
  }
  const text = (element.textContent || "").trim();
  if (!text) return [];

  const words = text.split(/\s+/);
  element.textContent = "";
  const wordSpans = [];
  words.forEach((word, idx) => {
    const span = document.createElement("span");
    span.className = "sc-word-measure";
    span.textContent = idx < words.length - 1 ? `${word} ` : word;
    element.appendChild(span);
    wordSpans.push(span);
  });

  // Group words sharing the same vertical offset into visual lines.
  const lines = [];
  let currentTop = null;
  for (const span of wordSpans) {
    const top = Math.round(span.offsetTop);
    if (currentTop === null || Math.abs(top - currentTop) > 5) {
      lines.push([span.textContent || ""]);
      currentTop = top;
    } else {
      lines[lines.length - 1].push(span.textContent || "");
    }
  }

  element.textContent = "";
  element.setAttribute("aria-label", text);
  const inners = [];
  lines.forEach((lineWords, lineIdx) => {
    const mask = document.createElement("span");
    mask.className = "sc-split-line";
    mask.setAttribute("aria-hidden", "true");
    const inner = document.createElement("span");
    inner.className = "sc-split-inner";
    const cleaned = lineWords.join("").trimEnd();
    inner.textContent = lineIdx < lines.length - 1 ? `${cleaned} ` : cleaned;
    inner.style.setProperty("--sc-line-delay", `${lineIdx * 85}ms`);
    mask.appendChild(inner);
    element.appendChild(mask);
    inners.push(inner);
  });

  element.dataset.scSplitDone = "true";
  element.classList.add("sc-is-split");
  return inners;
}

/* Attach ScrollCraft scroll choreography and pointer polish; returns deterministic cleanup. */
export function initScrollMotion(rootEl) {
  const scope = rootEl instanceof Element || rootEl instanceof Document ? rootEl : document;
  const scenes = Array.from(scope.querySelectorAll("[data-sc-scene]")).filter(
    (node) => node instanceof HTMLElement
  );
  const flowTargets = Array.from(scope.querySelectorAll("[data-sc-in]")).filter(
    (node) => node instanceof HTMLElement
  );
  const kineticTargets = Array.from(scope.querySelectorAll("[data-sc-kinetic]")).filter(
    (node) => node instanceof HTMLElement
  );
  const parallaxTargets = Array.from(scope.querySelectorAll("[data-sc-parallax]")).filter(
    (node) => node instanceof HTMLElement
  );
  const magnetTargets = Array.from(scope.querySelectorAll("[data-sc-magnet]")).filter(
    (node) => node instanceof HTMLElement
  );

  const reducedMql = window.matchMedia(REDUCED_MOTION_QUERY);
  const mobileMql = window.matchMedia(MOBILE_QUERY);
  const finePointer = window.matchMedia(FINE_POINTER_QUERY).matches;
  const lastValues = new WeakMap();
  const observers = [];
  const listeners = [];
  let frameId = null;

  const rootHost = scope instanceof HTMLElement ? scope : document.documentElement;
  rootHost.classList.add("sc-ready");

  function on(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    listeners.push({ target, type, handler, opts });
  }

  // --- 1. Flow & stagger reveals ([data-sc-in], [data-sc-stagger]) ---
  function revealFlow(el) {
    el.classList.add("sc-in");
    const staggerMs = Number.parseFloat(el.dataset.scStagger || "0");
    if (staggerMs > 0) {
      Array.from(el.children).forEach((child, idx) => {
        if (child instanceof HTMLElement) {
          child.style.setProperty("--sc-delay", reducedMql.matches ? "0ms" : `${Math.round(idx * staggerMs)}ms`);
          child.classList.add("sc-in");
        }
      });
    }
  }

  if (reducedMql.matches || typeof IntersectionObserver === "undefined") {
    flowTargets.forEach(revealFlow);
  } else if (flowTargets.length > 0) {
    const flowObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (entry.target instanceof HTMLElement) {
            revealFlow(entry.target);
            flowObserver.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 }
    );
    flowTargets.forEach((node) => flowObserver.observe(node));
    observers.push(flowObserver);
  }

  // --- 2. Kinetic line-masked text reveals ([data-sc-kinetic]) ---
  if (reducedMql.matches || typeof IntersectionObserver === "undefined") {
    kineticTargets.forEach((node) => node.classList.add("sc-in"));
  } else if (kineticTargets.length > 0) {
    kineticTargets.forEach((node) => splitElementLines(node));
    const kineticObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (entry.target instanceof HTMLElement) {
            entry.target.classList.add("sc-in");
            kineticObserver.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.1 }
    );
    kineticTargets.forEach((node) => kineticObserver.observe(node));
    observers.push(kineticObserver);
  }

  // --- 3. Continuous scroll-scrubbed scenes ([data-sc-scene]) + gentle parallax ---
  function writeProgress(scene, rawProgress) {
    const clamped = clamp01(rawProgress);
    const quantized = Math.round(clamped * 250) / 250;
    if (lastValues.get(scene) === quantized) return;
    lastValues.set(scene, quantized);
    scene.style.setProperty("--sc-p", String(quantized));
    scene.dataset.scState = quantized >= 0.98 ? "complete" : quantized > 0.02 ? "active" : "idle";
  }

  function updateScrollDriven() {
    frameId = null;
    const isStatic = reducedMql.matches || mobileMql.matches;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const startThreshold = vh * 0.88;

    for (const scene of scenes) {
      if (isStatic) {
        writeProgress(scene, 1);
      } else {
        const rect = scene.getBoundingClientRect();
        const customSpan = Number(scene.dataset.scSpan);
        const span = Number.isFinite(customSpan) && customSpan >= 160 ? customSpan : REVEAL_SPAN_PX;
        writeProgress(scene, (startThreshold - rect.top) / span);
      }
    }

    for (const node of parallaxTargets) {
      if (isStatic) {
        node.style.setProperty("--sc-py", "0px");
      } else {
        const rate = Number.parseFloat(node.dataset.scParallax || "0.08");
        const rect = node.getBoundingClientRect();
        const centerOffset = rect.top + rect.height * 0.5 - vh * 0.5;
        const shift = Math.max(-28, Math.min(28, -centerOffset * rate));
        node.style.setProperty("--sc-py", `${shift.toFixed(1)}px`);
      }
    }
  }

  function scheduleUpdate() {
    if (frameId !== null) return;
    frameId = window.requestAnimationFrame(updateScrollDriven);
  }

  updateScrollDriven();
  on(window, "scroll", scheduleUpdate, { passive: true });
  on(window, "resize", scheduleUpdate, { passive: true });
  on(reducedMql, "change", scheduleUpdate);
  on(mobileMql, "change", scheduleUpdate);

  // --- 4. Fine-pointer magnetic primary CTAs ([data-sc-magnet]) ---
  if (finePointer && !reducedMql.matches) {
    for (const btn of magnetTargets) {
      const strength = Number.parseFloat(btn.dataset.scMagnet || "0.18");
      on(btn, "pointermove", (event) => {
        const rect = btn.getBoundingClientRect();
        const dx = (event.clientX - (rect.left + rect.width * 0.5)) * strength;
        const dy = (event.clientY - (rect.top + rect.height * 0.5)) * strength;
        btn.style.setProperty("--sc-mx", `${dx.toFixed(1)}px`);
        btn.style.setProperty("--sc-my", `${dy.toFixed(1)}px`);
      });
      on(btn, "pointerleave", () => {
        btn.style.setProperty("--sc-mx", "0px");
        btn.style.setProperty("--sc-my", "0px");
      });
    }
  }

  return function cleanupScrollMotion() {
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    observers.forEach((obs) => obs.disconnect());
    listeners.forEach(({ target, type, handler, opts }) => {
      target.removeEventListener(type, handler, opts);
    });
    rootHost.classList.remove("sc-ready");
  };
}
