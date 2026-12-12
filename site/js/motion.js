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
 * CSP-safe (Web Animations API + CSSOM only), and reduced-motion accessible.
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
    if (node.closest("[data-sc-reveal], [data-sc-in], [data-sc-stagger], [data-sc-enter]")) continue;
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
  const header = document.querySelector(".site-head");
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
  // Preserve headings with embedded controls and styled inline content.
  for (const heading of scope.querySelectorAll("h1, h2")) {
    if (!heading.childElementCount && !isHiddenOrOptedOut(heading)) heading.dataset.scKinetic = "lines";
  }
  const entranceTargets = collectEntranceTargets(scope).filter((node) => !node.dataset.scKinetic);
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

  // One observer per route. Collapsed details wait for a real intersection.
  const pending = new Set([...flowTargets, ...kineticTargets, ...scope.querySelectorAll("[data-sc-reveal], [data-sc-count]")]);
  const counts = new Map();
  const timelines = new Map();
  let observer;
  function reveal(node) {
    if (!pending.delete(node)) return;
    observer?.unobserve(node);
    if (node.dataset.scKinetic && !reducedMql.matches && !node.childElementCount) {
      splitElementLines(node);
      // Restore natural wrapping once the mask has cleared, including after rotation.
      const restore = () => {
        if (!node.dataset.scSplitDone) return;
        node.textContent = node.getAttribute("aria-label");
        node.removeAttribute("aria-label");
        delete node.dataset.scSplitDone;
        node.classList.remove("sc-is-split");
      };
      const last = node.querySelector(".sc-split-line:last-child .sc-split-inner");
      if (last) {
        on(last, "transitionend", restore, { once: true });
        on(last, "transitioncancel", restore, { once: true });
        last.getBoundingClientRect();
      }
    }
    node.classList.add("sc-in");
    const stagger = Number(node.dataset.scStagger);
    if (stagger > 0) {
      Array.from(node.children).forEach((child, index) => {
        child.style.setProperty("--sc-delay", Math.min(360, index * stagger) + "ms");
        child.classList.add("sc-in");
      });
    }
    if (reducedMql.matches || !node.hasAttribute("data-sc-count")) return;
    const label = node.textContent;
    const match = label.match(/^[0-9][0-9,]*(?=\s|$)/);
    const end = match && Number(match[0].replaceAll(",", ""));
    if (end > 1) {
      counts.set(node, { label, end, suffix: label.slice(match[0].length), start: performance.now() });
      scheduleUpdate();
    }
  }

  // Read bounds only on input or layout changes. Settling frames interpolate cached targets.
  let dirty = true;
  let previousTime = 0;
  const numbers = new Intl.NumberFormat("en-US");
  function aim(node, key, target) {
    if (!node) return;
    let channels = timelines.get(node);
    if (!channels) {
      channels = new Map();
      timelines.set(node, channels);
    }
    if (!channels.has(key)) channels.set(key, { value: target, written: null });
    channels.get(key).target = target;
  }

  function measure() {
    const isStatic = reducedMql.matches;
    const vh = window.innerHeight;
    const distance = document.documentElement.scrollHeight - vh;
    aim(header, "--sc-page-p", isStatic || distance <= 0 ? 0 : clamp01(window.scrollY / distance));
    for (const scene of scenes) {
      const rect = scene.getBoundingClientRect();
      // Above-fold features need travel even when the entire card is visible on load.
      if (scene.dataset.scScene === "lead") {
        const bottom = window.scrollY + rect.bottom;
        const end = Math.min(distance, Math.max(160, bottom - vh * 0.22));
        aim(scene, "--sc-p", isStatic || end <= 0 ? 1 : clamp01(window.scrollY / end));
        continue;
      }
      const track = scene.dataset.scScene === "track";
      const span = track ? rect.height : Number(scene.dataset.scSpan) || REVEAL_SPAN_PX;
      const start = vh * (track ? 0.68 : 0.9);
      // Short pages still reach the end of their timeline at the footer.
      const available = distance - window.scrollY + start - rect.top;
      aim(scene, "--sc-p", isStatic || distance <= 0 ? 1 :
        clamp01((start - rect.top) / Math.max(1, Math.min(span, available))));
    }
    for (const node of parallaxTargets) {
      const rect = node.getBoundingClientRect();
      const offset = (vh - rect.height) / 2 - rect.top;
      const shift = Math.max(-28, Math.min(28, offset * Number(node.dataset.scParallax || 0.08)));
      aim(node, "--sc-py", isStatic ? 0 : shift * (mobileMql.matches ? 0.45 : 1));
    }
    for (const node of illuminateTargets) {
      aim(node, "--sc-illum", isStatic ? 1 :
        clamp01((vh * 0.86 - node.getBoundingClientRect().top) / Math.max(160, vh * 0.34)));
    }
    // Anchor jumps can skip an entire observer intersection between two frames.
    for (const node of flowTargets) {
      if (!pending.has(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.height && rect.bottom <= 0) reveal(node);
    }
    header?.toggleAttribute("data-sc-scrollable", !isStatic && distance > 0);
    dirty = false;
  }

  function updateScrollDriven(now) {
    frameId = null;
    if (dirty) measure();
    const alpha = reducedMql.matches ? 1 : 1 - Math.exp(-Math.min(32, now - previousTime) / 78);
    previousTime = now;
    let moving = false;
    for (const [node, channels] of timelines) {
      for (const [key, channel] of channels) {
        const delta = channel.target - channel.value;
        channel.value = Math.abs(delta) < 0.0005 ? channel.target : channel.value + delta * alpha;
        if (channel.value !== channel.target) moving = true;
        const unit = key === "--sc-py" ? "px" : key.startsWith("--sc-tilt") ? "deg" : "";
        const output = channel.value.toFixed(4) + unit;
        if (output === channel.written) continue;
        channel.written = output;
        node.style.setProperty(key, output);
      }
    }
    for (const [node, count] of counts) {
      const p = reducedMql.matches ? 1 : clamp01((now - count.start) / 720);
      const label = p === 1 ? count.label : numbers.format(Math.floor(count.end * (1 - (1 - p) ** 3))) + count.suffix;
      if (node.textContent !== label) node.textContent = label;
      if (p === 1) counts.delete(node);
    }
    if (moving || counts.size) scheduleUpdate();
  }

  function scheduleUpdate() {
    if (frameId === null) frameId = window.requestAnimationFrame(updateScrollDriven);
  }
  function invalidate() {
    dirty = true;
    scheduleUpdate();
  }

  if (!reducedMql.matches && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting || (entry.boundingClientRect.height && entry.boundingClientRect.bottom < 0)) {
          reveal(entry.target);
        }
      }
    });
    pending.forEach((node) => observer.observe(node));
    observers.push(observer);
  } else {
    pending.forEach(reveal);
  }

  if (typeof ResizeObserver !== "undefined") {
    const resize = new ResizeObserver(invalidate);
    resize.observe(document.body);
    observers.push(resize);
  }
  on(window, "scroll", invalidate, { passive: true });
  on(window, "resize", invalidate, { passive: true });
  on(reducedMql, "change", () => {
    if (reducedMql.matches) {
      activeAnimations.forEach((animation) => animation.cancel());
      pending.forEach(reveal);
    }
    invalidate();
  });
  invalidate();

  // Tilt shares the timeline clock and springs back when the pointer leaves.
  if (finePointer) {
    for (const node of scope.querySelectorAll("[data-sc-tilt]")) {
      const limit = Math.min(5, Math.abs(Number(node.dataset.scTilt)));
      const tilt = (x, y) => {
        aim(node, "--sc-tilt-x", x);
        aim(node, "--sc-tilt-y", y);
        scheduleUpdate();
      };
      tilt(0, 0);
      on(node, "pointermove", (event) => {
        if (reducedMql.matches || event.pointerType === "touch") return;
        const rect = node.getBoundingClientRect();
        tilt((0.5 - clamp01((event.clientY - rect.top) / rect.height)) * 2 * limit,
          (clamp01((event.clientX - rect.left) / rect.width) - 0.5) * 2 * limit);
      });
      on(node, "pointerleave", () => tilt(0, 0));
      on(reducedMql, "change", () => tilt(0, 0));
    }
  }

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
  if (finePointer) {
    for (const btn of magnetTargets) {
      const strength = Number.parseFloat(btn.dataset.scMagnet || "0.18");
      on(btn, "pointermove", (event) => {
        if (reducedMql.matches) return;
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
    header?.removeAttribute("data-sc-scrollable");
    header?.style.removeProperty("--sc-page-p");
    counts.forEach(({ label }, node) => { node.textContent = label; });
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
