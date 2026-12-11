/*
 * HansOnHub ScrollCraft Motion Engine & T3-Code-Style Page-Load Entrance.
 * Drives across ALL routes (#home, #how, #docs, #security, #pricing, #releases, #roadmap, #signin, #console, #oauth):
 *   - Immediate staggered page-load entrance ([data-sc-enter] + auto-detected route header/hero elements)
 *   - [data-sc-scene]: continuous --sc-p (0..1) scroll-scrubbed progress
 *   - [data-sc-in] / [data-sc-stagger]: GPU-only scroll reveals with fast-scroll safety sweep (zero hidden elements)
 *   - [data-sc-kinetic]: line-masked editorial headline reveals (descender-safe)
 *   - [data-sc-parallax]: subtle GPU depth shift on scroll
 *   - [data-sc-magnet]: fine-pointer magnetic pull on primary CTA buttons
 *
 * Strictly zero innerHTML, CSP-safe (Web Animations API + CSSOM only), and reduced-motion accessible.
 */

const REVEAL_SPAN_PX = 300;
const ENTRANCE_DURATION_MS = 480;
const ENTRANCE_STAGGER_MS = 52;
const ENTRANCE_MAX_DELAY_MS = 260;
const ENTRANCE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const MOBILE_QUERY = "(max-width: 640px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

function clamp01(value) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function isHiddenOrOptedOut(el) {
  return (
    !(el instanceof HTMLElement) ||
    el.hidden ||
    el.hasAttribute("data-sc-static") ||
    Boolean(el.closest("[data-sc-static], .portal-stage, dialog"))
  );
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

/* Collect immediate above-the-fold route entrance elements for T3-Code-style staggered arrival. */
function collectEntranceTargets(scope) {
  const seen = new Set();
  const targets = [];

  const add = (node) => {
    if (isHiddenOrOptedOut(node) || seen.has(node)) return;
    seen.add(node);
    targets.push(node);
  };

  const explicit = Array.from(scope.querySelectorAll("[data-sc-enter]")).filter(
    (node) => node instanceof HTMLElement
  );

  if (explicit.length > 0) {
    for (const node of explicit) {
      if (node.dataset.scEnter === "group") {
        Array.from(node.children).forEach(add);
      } else {
        add(node);
      }
    }
    return targets;
  }

  // Auto-detect lead hero / header / auth / portal shell elements across every route.
  const leadSelectors = [
    ".hero-copy > *",
    ".page-header > *",
    ".signin-card",
    ".oauth-card",
    ".console-header",
    ".console-tabs",
    ".console-topbar",
  ];
  for (const sel of leadSelectors) {
    const matched = scope.querySelectorAll(sel);
    matched.forEach(add);
    if (targets.length >= 6) break;
  }

  if (targets.length === 0) {
    const firstSection = scope.querySelector("section, article, .panel, .card");
    if (firstSection instanceof HTMLElement && !isHiddenOrOptedOut(firstSection)) {
      const children = Array.from(firstSection.children).filter((child) => !isHiddenOrOptedOut(child));
      if (children.length > 0 && children.length <= 5) {
        children.forEach(add);
      } else {
        add(firstSection);
      }
    }
  }

  return targets.slice(0, 7);
}

/* Auto-annotate below-the-fold sections on secondary routes so Scroll Craft stays consistent site-wide. */
function collectFlowTargets(scope, entranceSet) {
  const explicit = Array.from(scope.querySelectorAll("[data-sc-in]")).filter(
    (node) => node instanceof HTMLElement && !isHiddenOrOptedOut(node)
  );
  const targetSet = new Set(explicit);

  // Enhance unannotated sections/panels across secondary routes without double-wrapping nested items.
  const autoCandidates = scope.querySelectorAll(
    "section:not(.hero-section), .console-panel, .pricing-card, .pillar-section, .docs-section, .release-card, .roadmap-card"
  );
  for (const node of autoCandidates) {
    if (!(node instanceof HTMLElement) || isHiddenOrOptedOut(node)) continue;
    if (entranceSet.has(node) || node.querySelector("[data-sc-enter]")) continue;
    if (node.closest("[data-sc-in], [data-sc-stagger], [data-sc-enter]")) continue;
    // Skip very first visible section when it holds the page's immediate entrance targets.
    const containsEntrance = Array.from(entranceSet).some((entry) => node.contains(entry));
    if (containsEntrance) continue;
    node.setAttribute("data-sc-in", "auto");
    targetSet.add(node);
  }

  return Array.from(targetSet);
}

/* Attach T3-Code page-load entrance, ScrollCraft scroll choreography, and pointer polish; returns cleanup. */
export function initScrollMotion(rootEl) {
  const scope = rootEl instanceof Element || rootEl instanceof Document ? rootEl : document;
  const reducedMql = window.matchMedia(REDUCED_MOTION_QUERY);
  const mobileMql = window.matchMedia(MOBILE_QUERY);
  const finePointer = window.matchMedia(FINE_POINTER_QUERY).matches;
  const lastValues = new WeakMap();
  const observers = [];
  const listeners = [];
  const activeAnimations = [];
  let frameId = null;

  const rootHost = scope instanceof HTMLElement ? scope : document.documentElement;
  rootHost.classList.add("sc-ready");

  function on(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    listeners.push({ target, type, handler, opts });
  }

  // --- 0. Immediate T3-Code-style staggered page-load entrance on mount & route change ---
  const entranceTargets = collectEntranceTargets(scope);
  const entranceSet = new Set(entranceTargets);
  entranceTargets.forEach((node, idx) => {
    node.dataset.scEntered = "true";
    // If an entrance element also carried [data-sc-in], mark it revealed immediately so CSS never hides it.
    if (node.hasAttribute("data-sc-in")) {
      node.classList.add("sc-in");
    }
    if (reducedMql.matches || typeof node.animate !== "function") {
      return;
    }
    const delay = Math.min(ENTRANCE_MAX_DELAY_MS, idx * ENTRANCE_STAGGER_MS);
    try {
      const anim = node.animate(
        [
          { opacity: 0, transform: "translate3d(0, 11px, 0)" },
          { opacity: 1, transform: "translate3d(0, 0, 0)" },
        ],
        {
          duration: ENTRANCE_DURATION_MS,
          delay,
          easing: ENTRANCE_EASING,
          fill: "backwards",
        }
      );
      activeAnimations.push(anim);
    } catch {
      // Fall back silently to immediate static presentation if WAAPI is unavailable.
    }
  });

  const scenes = Array.from(scope.querySelectorAll("[data-sc-scene]")).filter(
    (node) => node instanceof HTMLElement
  );
  const flowTargets = collectFlowTargets(scope, entranceSet);
  const kineticTargets = Array.from(scope.querySelectorAll("[data-sc-kinetic]")).filter(
    (node) => node instanceof HTMLElement
  );
  const parallaxTargets = Array.from(scope.querySelectorAll("[data-sc-parallax]")).filter(
    (node) => node instanceof HTMLElement
  );
  const illuminateTargets = Array.from(scope.querySelectorAll("[data-sc-illuminate]")).filter(
    (node) => node instanceof HTMLElement
  );
  const magnetTargets = Array.from(scope.querySelectorAll("[data-sc-magnet]")).filter(
    (node) => node instanceof HTMLElement
  );

  // --- 1. Flow & stagger reveals ([data-sc-in], [data-sc-stagger]) with fast-scroll safety ---
  const pendingFlow = new Set();
  const pendingKinetic = new Set();

  function revealFlow(el) {
    if (el.classList.contains("sc-in")) {
      pendingFlow.delete(el);
      return;
    }
    el.classList.add("sc-in");
    pendingFlow.delete(el);
    const staggerMs = Number.parseFloat(el.dataset.scStagger || "0");
    if (staggerMs > 0) {
      Array.from(el.children).forEach((child, idx) => {
        if (child instanceof HTMLElement) {
          const delay = reducedMql.matches ? 0 : Math.min(360, Math.round(idx * staggerMs));
          child.style.setProperty("--sc-delay", `${delay}ms`);
          child.classList.add("sc-in");
        }
      });
    }
  }

  let flowObserver = null;
  if (reducedMql.matches || typeof IntersectionObserver === "undefined") {
    flowTargets.forEach(revealFlow);
  } else if (flowTargets.length > 0) {
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    flowObserver = new IntersectionObserver(
      (entries) => {
        const curVh = window.innerHeight || document.documentElement.clientHeight || 800;
        for (const entry of entries) {
          // Reveal both intersecting targets and any target scrolled past during fast jumps.
          if (!entry.isIntersecting && entry.boundingClientRect.top > curVh * 0.96) continue;
          if (entry.target instanceof HTMLElement) {
            revealFlow(entry.target);
            flowObserver?.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -4% 0px", threshold: 0.01 }
    );
    flowTargets.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= vh * 0.95) {
        // Already in initial viewport: schedule crisp arrival on next paint frame.
        pendingFlow.add(node);
        window.requestAnimationFrame(() => revealFlow(node));
      } else {
        pendingFlow.add(node);
        flowObserver.observe(node);
      }
    });
    observers.push(flowObserver);
  }

  // --- 2. Kinetic line-masked text reveals ([data-sc-kinetic]) ---
  let kineticObserver = null;
  if (reducedMql.matches || typeof IntersectionObserver === "undefined") {
    kineticTargets.forEach((node) => node.classList.add("sc-in"));
  } else if (kineticTargets.length > 0) {
    kineticTargets.forEach((node) => splitElementLines(node));
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    kineticObserver = new IntersectionObserver(
      (entries) => {
        const curVh = window.innerHeight || document.documentElement.clientHeight || 800;
        for (const entry of entries) {
          if (!entry.isIntersecting && entry.boundingClientRect.top > curVh * 0.96) continue;
          if (entry.target instanceof HTMLElement) {
            entry.target.classList.add("sc-in");
            pendingKinetic.delete(entry.target);
            kineticObserver?.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.02 }
    );
    kineticTargets.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= vh * 0.95) {
        window.requestAnimationFrame(() => node.classList.add("sc-in"));
      } else {
        pendingKinetic.add(node);
        kineticObserver.observe(node);
      }
    });
    observers.push(kineticObserver);
  }

  // --- 3. Continuous scroll-scrubbed scenes ([data-sc-scene]), parallax, & fast-scroll safety sweep ---
  function writeProgress(scene, rawProgress) {
    const clamped = clamp01(rawProgress);
    const quantized = Math.round(clamped * 250) / 250;
    if (lastValues.get(scene) === quantized) return;
    lastValues.set(scene, quantized);
    scene.style.setProperty("--sc-p", String(quantized));
    scene.dataset.scState = quantized >= 0.98 ? "complete" : quantized > 0.02 ? "active" : "idle";
  }

  function sweepVisibleTargets(vh) {
    const revealLine = vh * 0.97;
    if (pendingFlow.size > 0) {
      for (const node of pendingFlow) {
        if (reducedMql.matches || node.getBoundingClientRect().top <= revealLine) {
          revealFlow(node);
          flowObserver?.unobserve(node);
        }
      }
    }
    if (pendingKinetic.size > 0) {
      for (const node of pendingKinetic) {
        if (reducedMql.matches || node.getBoundingClientRect().top <= revealLine) {
          node.classList.add("sc-in");
          pendingKinetic.delete(node);
          kineticObserver?.unobserve(node);
        }
      }
    }
  }

  function updateScrollDriven() {
    frameId = null;
    const isStatic = reducedMql.matches || mobileMql.matches;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const startThreshold = vh * 0.88;

    sweepVisibleTargets(vh);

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

    // Editorial scroll-linked contrast illumination ([data-sc-illuminate]) driving --sc-illum (0..1).
    for (const node of illuminateTargets) {
      if (isStatic) {
        node.style.setProperty("--sc-illum", "1");
      } else {
        const rect = node.getBoundingClientRect();
        const progress = clamp01((vh * 0.86 - rect.top) / Math.max(160, vh * 0.34));
        const quantized = Math.round(progress * 100) / 100;
        if (lastValues.get(node) !== quantized) {
          lastValues.set(node, quantized);
          node.style.setProperty("--sc-illum", String(quantized));
        }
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

  // Delegate to include controls replaced by the simulator and console.
  let sheenFrame = 0;
  let litSurface = null;
  function clearSheen() {
    window.cancelAnimationFrame(sheenFrame);
    sheenFrame = 0;
    if (!litSurface) return;
    delete litSurface.dataset.sheen;
    litSurface.style.removeProperty("--mx");
    litSurface.style.removeProperty("--my");
    litSurface = null;
  }

  if (finePointer) {
    const surfaces = [
      ".glass-surface", ".button", ".recipe-rail-item", ".roadmap-phase-body",
      ".pricing-head-cell", ".close-cmd-strip", ".signin-card",
      ".portal-stat-card", ".portal-site-card", ".portal-plan-card", ".panel",
    ].join(",");
    // Coalesce pointer events and measure the nearest surface before writing styles.
    on(scope, "pointermove", ({ target, clientX, clientY }) => {
      if (reducedMql.matches || !(target instanceof Element)) return;
      const surface = target.closest(surfaces);
      if (!surface) return clearSheen();
      window.cancelAnimationFrame(sheenFrame);
      sheenFrame = window.requestAnimationFrame(() => {
        const rect = surface.getBoundingClientRect();
        if (surface !== litSurface) clearSheen();
        litSurface = surface;
        if (!surface.hasAttribute("data-sheen")) surface.dataset.sheen = "";
        surface.style.setProperty("--mx", Math.round(clientX - rect.left) + "px");
        surface.style.setProperty("--my", Math.round(clientY - rect.top) + "px");
      });
    }, { passive: true });
    on(scope, "pointerleave", clearSheen);
    on(reducedMql, "change", clearSheen);
    on(window, "scroll", clearSheen, { passive: true });
  }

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
    clearSheen();
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    activeAnimations.forEach((anim) => {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animation cancellation errors.
      }
    });
    activeAnimations.length = 0;
    observers.forEach((obs) => obs.disconnect());
    listeners.forEach(({ target, type, handler, opts }) => {
      target.removeEventListener(type, handler, opts);
    });
    rootHost.classList.remove("sc-ready");
  };
}
