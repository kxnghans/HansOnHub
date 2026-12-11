/*
 * HansOnHub site entry point: initializes unified Light/Dark/System theme,
 * live theme-adaptive brand mark, recommended + live search, compact header/drawer,
 * ScrollCraft motion hooks, pathname + hash routing (/signin, /oauth, /console),
 * and lazy-loaded Control Portal / Sign-In / OAuth 2.1 modules.
 */

import { copyText, el } from "./dom.js";
import { brandLogoSvg, icon } from "./icons.js";
import { initScrollMotion } from "./motion.js";
import { createSearchWidget } from "./search-ui.js";
import { buildThemeToggle, initTheme, syncThemeFromUrl } from "./theme.js";
import {
  PUBLIC_VIEW_BUILDERS,
  cleanupPublicView,
  selectSignalScenario,
} from "./views/public-views.js";

const ROUTE_TITLES = Object.freeze({
  home: "Home",
  how: "How it works",
  docs: "Docs",
  recipes: "Recipes",
  security: "Security",
  pricing: "Pricing",
  releases: "Releases",
  roadmap: "Roadmap",
  signin: "Sign in",
  console: "Control Portal",
  oauth: "Authorize MCP Client",
});

const CONTROL_PLANE_ROUTES = new Set(["signin", "console", "oauth"]);
const PATHNAME_ROUTES = new Set([
  "home",
  "how",
  "docs",
  "recipes",
  "security",
  "pricing",
  "releases",
  "roadmap",
  "signin",
  "oauth",
  "console",
]);

const mainRoot = document.getElementById("main-content");
const siteHeader = document.getElementById("site-header");
const headControls = document.getElementById("head-controls");
const headAuthSlot = document.getElementById("head-auth-slot");
const mobileAuthLink = document.getElementById("mobile-auth-link");
const menuToggle = document.getElementById("nav-menu-toggle");
const mobileDrawer = document.getElementById("site-mobile-drawer");
const mobileThemeRow = document.getElementById("mobile-drawer-theme");
const footerBridgeCta = document.getElementById("footer-bridge-cta");

let cleanupMotion = null;
let pendingDeepLink = null;
let consoleBundle = null;
let consoleBundlePromise = null;
let renderGeneration = 0;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function getScrollBehavior() {
  return prefersReducedMotion() ? "auto" : "smooth";
}

/* Detect Supabase OAuth callback tokens/errors in hash or search without loading console bundle early. */
function hasSupabaseAuthCallback() {
  const rawHash = String(window.location.hash || "").replace(/^#/, "");
  if (/(?:^|&)(access_token|refresh_token|error|error_code|error_description)=/.test(rawHash)) {
    return true;
  }
  const params = new URLSearchParams(window.location.search || "");
  return Boolean(params.get("error_description") || (params.get("error") && window.location.pathname === "/signin"));
}

/* Parse active route across both hash routes (#docs, #console) and fragment-free pathnames (/signin, /oauth, /console). */
function currentRoute() {
  const rawHash = String(window.location.hash || "").replace(/^#/, "");
  if (
    rawHash &&
    !/(?:^|&)(access_token|refresh_token|error|error_code|error_description)=/.test(rawHash)
  ) {
    const queryIndex = rawHash.indexOf("?");
    const routeName = (queryIndex === -1 ? rawHash : rawHash.slice(0, queryIndex))
      .replace(/^\/+|\/+$/g, "")
      .toLowerCase();
    if (CONTROL_PLANE_ROUTES.has(routeName) || Object.hasOwn(PUBLIC_VIEW_BUILDERS, routeName)) {
      return routeName;
    }
  }

  const pathname = String(window.location.pathname || "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  if (PATHNAME_ROUTES.has(pathname)) {
    return pathname;
  }
  if (hasSupabaseAuthCallback()) {
    return "signin";
  }
  return "home";
}

/* Lightweight read of tab-scoped session email so navbar renders Portal + pill without loading console JS. */
function readStoredSessionEmail() {
  try {
    const env =
      window.sessionStorage.getItem("hansonhub.portal.env") ||
      window.sessionStorage.getItem("hansonhub.beta.env") ||
      "prod";
    const raw =
      window.sessionStorage.getItem(`hansonhub.portal.session.${env}`) ||
      window.sessionStorage.getItem(`hansonhub.beta.session.${env}`);
    if (!raw) {
      return "";
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.access_token === "string" && parsed.user?.email) {
      return String(parsed.user.email);
    }
  } catch {
    // Ignore storage restrictions.
  }
  return "";
}

/* Sync header Sign in vs Portal + signed-in account pill across desktop header and mobile drawer. */
function syncAuthHeader(session = null) {
  const email = session?.user?.email || readStoredSessionEmail();
  const activeRoute = currentRoute();

  if (headAuthSlot) {
    if (email) {
      const portalLink = el(
        "a",
        {
          className: "head-console-link",
          attrs: {
            href: "#console",
            "aria-current": activeRoute === "console" ? "page" : null,
          },
        },
        el("span", { text: "Portal" })
      );
      const accountPill = el(
        "a",
        {
          className: "head-account-pill",
          attrs: { href: "#console", title: email },
        },
        el("span", { className: "head-account-dot", attrs: { "aria-hidden": "true" } }),
        el("span", { className: "head-account-email", text: email })
      );
      headAuthSlot.replaceChildren(portalLink, accountPill);
    } else {
      const signInLink = el(
        "a",
        {
          className: "head-signin-link",
          attrs: {
            href: "#signin",
            "aria-current": activeRoute === "signin" ? "page" : null,
          },
        },
        el("span", { text: "Sign in" })
      );
      headAuthSlot.replaceChildren(signInLink);
    }
  }

  if (mobileAuthLink instanceof HTMLAnchorElement) {
    if (email) {
      mobileAuthLink.setAttribute("href", "#console");
      mobileAuthLink.textContent = "Control Portal";
    } else {
      mobileAuthLink.setAttribute("href", "#signin");
      mobileAuthLink.textContent = "Sign in";
    }
  }
}

/* Lazy-load Control Portal, Sign-In, and OAuth modules strictly on control-plane routes. */
async function ensureConsoleBundle() {
  if (consoleBundle) {
    return consoleBundle;
  }
  if (!consoleBundlePromise) {
    consoleBundlePromise = Promise.all([
      import("./console/api.js"),
      import("./console/state.js"),
      import("./console/views.js"),
    ]).then(([api, state, views]) => {
      state.bindConsoleHost({
        onRender: () => void render(),
        getRoute: currentRoute,
        onNavigate: (route) => navigateToRoute(route),
        onAuthChange: (session) => syncAuthHeader(session),
      });
      consoleBundle = { api, state, views };
      return consoleBundle;
    });
  }
  return consoleBundlePromise;
}

/* Keep mobile drawer closed on route changes, Escape, or outside click. */
function setMobileDrawerOpen(isOpen) {
  if (!mobileDrawer || !menuToggle) {
    return;
  }
  mobileDrawer.hidden = !isOpen;
  menuToggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
  menuToggle.setAttribute("aria-label", isOpen ? "Close menu" : "Open menu");
  menuToggle.replaceChildren(icon(isOpen ? "close" : "menu", { size: 18 }));
}

function closeHeaderMenus() {
  setMobileDrawerOpen(false);
}

/* Synchronize aria-current="page" across header nav, auth slot, mobile drawer, and footer bridge. */
function syncNavState(activeRoute) {
  syncAuthHeader(consoleBundle?.state.consoleState.session || null);

  const navLinks = document.querySelectorAll(
    "#site-nav a[href^='#'], #head-auth-slot a[href^='#'], #site-mobile-drawer a[href^='#']"
  );
  navLinks.forEach((link) => {
    const targetRoute = (link.getAttribute("href") || "")
      .replace(/^#/, "")
      .split("?")[0]
      .replace(/^\/+|\/+$/g, "")
      .toLowerCase();
    if (targetRoute === activeRoute) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  /* Keep the footer next-action bridge useful on every route without self-linking. */
  if (footerBridgeCta instanceof HTMLAnchorElement) {
    if (activeRoute === "docs") {
      footerBridgeCta.setAttribute("href", "#console");
      footerBridgeCta.textContent = "Open Portal";
    } else {
      footerBridgeCta.setAttribute("href", "#docs");
      footerBridgeCta.textContent = "Quick start";
    }
  }
}

/* Append view output cleanly regardless of whether a builder returns Node, Fragment, or Array. */
function mountViewNodes(root, viewResult) {
  if (Array.isArray(viewResult)) {
    root.replaceChildren(...viewResult.filter(Boolean));
  } else if (viewResult instanceof DocumentFragment || viewResult instanceof Node) {
    root.replaceChildren(viewResult);
  } else {
    root.replaceChildren();
  }
}

/* Apply pending search deep-links to interactive scenarios or page section anchors after render. */
function flushPendingDeepLink(activeRoute) {
  if (!pendingDeepLink || pendingDeepLink.route !== activeRoute) {
    return false;
  }
  const { scenario, section } = pendingDeepLink;
  pendingDeepLink = null;

  if (scenario && typeof selectSignalScenario === "function") {
    selectSignalScenario(scenario);
    window.requestAnimationFrame(() => {
      const sceneEl = mainRoot?.querySelector(".portal-stage, [data-signal-scene]") || null;
      if (sceneEl instanceof HTMLElement) {
        sceneEl.scrollIntoView({ behavior: getScrollBehavior(), block: "center" });
      }
    });
    return true;
  }

  if (section) {
    window.requestAnimationFrame(() => {
      const target = document.getElementById(section);
      if (target instanceof HTMLElement) {
        if (target.closest(".docs-manual-panel[hidden]")) {
          const manualBtn = mainRoot?.querySelector('button[data-docs-mode="manual"]');
          if (manualBtn instanceof HTMLButtonElement) {
            manualBtn.click();
          }
        }
        const hiddenDetails = target.closest("details:not([open])");
        if (hiddenDetails instanceof HTMLDetailsElement) {
          hiddenDetails.open = true;
        }
        target.scrollIntoView({ behavior: getScrollBehavior(), block: "start" });
      }
    });
    return true;
  }

  return false;
}

/* Navigate programmatically from public views, portal, or search results while preserving clean URLs. */
function navigateToRoute(route, item = null) {
  const safeRoute =
    String(route || "home")
      .replace(/^#/, "")
      .split("?")[0]
      .replace(/^\/+|\/+$/g, "")
      .toLowerCase() || "home";
  closeHeaderMenus();

  if (item && (item.scenario || item.section)) {
    pendingDeepLink = {
      route: safeRoute,
      scenario: item.scenario || "",
      section: item.section || "",
    };
  } else {
    pendingDeepLink = null;
  }

  if (currentRoute() === safeRoute) {
    if (!flushPendingDeepLink(safeRoute)) {
      window.scrollTo({ top: 0, behavior: getScrollBehavior() });
    }
    return;
  }

  /* Clear non-root pathnames (/how, /signin, /oauth, /console) when navigating to hash routes. */
  if (window.location.pathname !== "/" && !CONTROL_PLANE_ROUTES.has(safeRoute)) {
    window.history.pushState(null, "", `/#${safeRoute}`);
    handleRouteTransition();
    return;
  }

  window.location.hash = `#${safeRoute}`;
}

/* Render the active route, lazy-loading control-plane modules strictly when needed. */
async function render() {
  if (!mainRoot) {
    return;
  }

  const gen = ++renderGeneration;

  if (typeof cleanupMotion === "function") {
    cleanupMotion();
    cleanupMotion = null;
  }
  if (typeof cleanupPublicView === "function") {
    cleanupPublicView();
  }

  const route = currentRoute();
  document.title = `${ROUTE_TITLES[route] || "HansOnHub"} | HansOnHub`;
  syncNavState(route);

  let viewOutput = null;
  if (CONTROL_PLANE_ROUTES.has(route)) {
    if (!consoleBundle) {
      mountViewNodes(
        mainRoot,
        el(
          "div",
          { className: "signin-shell" },
          el("p", { className: "muted status-sweep is-loading", text: "Loading Control Portal..." })
        )
      );
    }
    const bundle = await ensureConsoleBundle();
    if (gen !== renderGeneration) {
      return;
    }
    if (route === "signin") {
      viewOutput = bundle.views.buildSignInView();
    } else if (route === "oauth") {
      viewOutput = bundle.views.buildOAuthView();
    } else {
      viewOutput = bundle.views.buildConsoleView();
    }
  } else {
    const builder = PUBLIC_VIEW_BUILDERS[route] || PUBLIC_VIEW_BUILDERS.home;
    viewOutput = builder({
      onRerender: () => void render(),
      onNavigate: navigateToRoute,
    });
  }

  if (gen !== renderGeneration) {
    return;
  }

  mountViewNodes(mainRoot, viewOutput);

  if (typeof initScrollMotion === "function") {
    const teardown = initScrollMotion(mainRoot);
    if (typeof teardown === "function") {
      cleanupMotion = teardown;
    }
  }
}

let activeRoute = currentRoute();
let navigation;
let lastUrl = window.location.href;

async function handleRouteTransition() {
  // History traversal can dispatch both popstate and hashchange for the same URL.
  if (lastUrl === window.location.href) return;
  lastUrl = window.location.href;
  navigation?.abort();
  navigation = new AbortController();
  const { signal } = navigation;
  closeHeaderMenus();
  syncThemeFromUrl();
  const route = currentRoute();
  if (mainRoot && route !== activeRoute && !prefersReducedMotion() && !document.hidden) {
    const started = performance.now();
    const motion = await import("./globe-transition.js").catch(() => null);
    if (motion && !signal.aborted) {
      await motion.transitionGlobe(mainRoot, activeRoute, route, signal, started);
    }
    if (signal.aborted) return;
  }
  activeRoute = route;
  await render();
  if (signal.aborted) return;
  if (CONTROL_PLANE_ROUTES.has(route)) {
    const bundle = await ensureConsoleBundle();
    bundle.state.onControlPlaneRouteEnter(route);
  }
  const handledDeepLink = flushPendingDeepLink(route);
  if (!handledDeepLink) {
    window.scrollTo(0, 0);
  }
  mainRoot?.focus({ preventScroll: true });
}

/* Upgrade static img brand marks to live inline SVG logos so manual data-theme toggles update immediately. */
function upgradeBrandMarks() {
  const marks = document.querySelectorAll(".brand-mark");
  marks.forEach((host) => {
    host.replaceChildren(brandLogoSvg({ size: 28 }));
  });
}

/* Mount theme toggle, live brand logo, search widget, SVG icons on chrome buttons, and drawer controls. */
function initHeaderChrome() {
  initTheme();
  upgradeBrandMarks();

  const footerGitHub = document.getElementById("footer-github-link");
  if (footerGitHub) {
    footerGitHub.appendChild(icon("externalLink", { size: 13 }));
  }

  if (headControls) {
    const searchWidget = createSearchWidget({
      onNavigate: (route, item) => navigateToRoute(route, item),
    });
    const desktopThemeToggle = buildThemeToggle();

    if (headAuthSlot) {
      headControls.insertBefore(searchWidget.root, headAuthSlot);
      headControls.insertBefore(desktopThemeToggle, headAuthSlot);
    } else {
      headControls.prepend(desktopThemeToggle);
      headControls.prepend(searchWidget.root);
    }
  }

  syncAuthHeader(null);

  if (mobileThemeRow) {
    mobileThemeRow.appendChild(buildThemeToggle());
  }

  if (menuToggle) {
    menuToggle.replaceChildren(icon("menu", { size: 18 }));
    menuToggle.addEventListener("click", () => {
      const nextOpen = Boolean(mobileDrawer?.hidden);
      setMobileDrawerOpen(nextOpen);
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeHeaderMenus();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    if (mobileDrawer && !mobileDrawer.hidden && siteHeader && !siteHeader.contains(target)) {
      setMobileDrawerOpen(false);
    }
  });
}

/* Register delegated Control Portal, Sign-In, OAuth 2.1, and navigation event listeners. */
function bindDelegatedEvents() {
  window.addEventListener("hashchange", () => {
    void handleRouteTransition();
  });

  window.addEventListener("popstate", () => {
    void handleRouteTransition();
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement) || !target.dataset.grantNodeSelect || !consoleBundle) {
      return;
    }
    const { state, views } = consoleBundle;
    state.consoleState.grantNodeId = target.value;
    const profileField = document.getElementById("grant-profile-field");
    if (profileField) {
      const hasSynced = state.consoleState.profiles.some(
        (p) => p.node_id === state.consoleState.grantNodeId
      );
      const nextChildren = [
        el("label", { text: "Profile", attrs: { for: "grant-profile-id" } }),
        views.buildGrantProfileField(state.consoleState.grantNodeId),
      ];
      if (!hasSynced) {
        nextChildren.push(
          el("p", {
            className: "field-hint",
            text: "Run hansonhub up on your machine to sync browser profiles.",
          })
        );
      }
      profileField.replaceChildren(...nextChildren);
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    const formKind = form.dataset.consoleForm;
    if (!formKind || !consoleBundle) {
      return;
    }
    event.preventDefault();
    const { state } = consoleBundle;
    if (formKind === "auth") {
      void state.handleAuthSubmit(form);
    } else if (formKind === "pair-node") {
      void state.handlePairNodeSubmit(form);
    } else if (formKind === "cli-pair") {
      void state.handleCliPairSubmit(form);
    } else if (formKind === "oauth-consent") {
      void state.handleOAuthAuthorize(form);
    } else if (formKind === "add-grant") {
      void state.handleAddGrantSubmit(form);
    } else if (formKind === "pubkey-override") {
      state.handlePubkeyOverrideSubmit(form);
    }
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    if (target.closest(".skip")) {
      event.preventDefault();
      mainRoot?.focus();
      return;
    }

    /* Cleanly leave non-root pathnames (/how, /signin, /oauth, /console) when clicking a hash link. */
    const anchor = target.closest("a[href^='#']");
    if (anchor instanceof HTMLAnchorElement && window.location.pathname !== "/") {
      const targetHash = anchor.getAttribute("href") || "#home";
      const targetRoute = targetHash.replace(/^#/, "").split("?")[0].toLowerCase();
      if (!CONTROL_PLANE_ROUTES.has(targetRoute)) {
        event.preventDefault();
        navigateToRoute(targetRoute);
        return;
      }
    }

    if (target.closest("#site-mobile-drawer a")) {
      closeHeaderMenus();
      return;
    }

    const button = target.closest("button");
    if (!button || !consoleBundle) {
      return;
    }

    const { api, state } = consoleBundle;

    if (button.dataset.portalTab) {
      state.setActivePortalTab(button.dataset.portalTab);
      return;
    }

    if (button.dataset.consoleCopy) {
      if (button.dataset.consoleCopy === "universalMcpUrl") {
        void copyText(api.RELAY_MCP_URL, button);
        return;
      }
      if (state.consoleState.activePairingReveal) {
        const reveal = state.consoleState.activePairingReveal;
        if (button.dataset.consoleCopy === "token") {
          void copyText(reveal.token, button);
        } else if (button.dataset.consoleCopy === "config") {
          void copyText(api.buildPairingConfigSnippet(reveal), button);
        } else if (button.dataset.consoleCopy === "pair") {
          void copyText(api.buildPairingCliSnippet(reveal), button);
        }
      }
      return;
    }

    if (button.dataset.consoleEnv) {
      state.switchConsoleEnv(button.dataset.consoleEnv);
      return;
    }

    if (button.dataset.authMode === "signin" || button.dataset.authMode === "signup") {
      state.setAuthMode(button.dataset.authMode);
      return;
    }

    const action = button.dataset.consoleAction;
    if (!action) {
      return;
    }

    if (action === "google-signin") {
      void state.handleGoogleSignIn();
    } else if (action === "toggle-global-pause") {
      void state.handleToggleGlobalPause();
    } else if (action === "set-client-scope" && button.dataset.clientKey && button.dataset.scopeValue) {
      state.setClientScope(button.dataset.clientKey, button.dataset.scopeValue);
    } else if (action === "set-policy-mode" && button.dataset.policyId && button.dataset.interactMode) {
      void state.handleSetPolicyMode(button.dataset.policyId, button.dataset.interactMode);
    } else if (action === "toggle-policy-read" && button.dataset.policyId) {
      void state.handleTogglePolicyRead(button.dataset.policyId, button.dataset.nextRead === "true");
    } else if (action === "check-relay") {
      void state.checkRelayHealth();
    } else if (action === "refresh-console") {
      void state.loadConsoleData();
    } else if (action === "sign-out") {
      void state.handleSignOut();
    } else if (action === "dismiss-token") {
      state.dismissPairingToken();
    } else if (action === "rotate-node" && button.dataset.nodeId) {
      void state.handleRotateNodeToken(button.dataset.nodeId, button.dataset.nodeName || "");
    } else if (action === "ask-revoke-node" && button.dataset.nodeId) {
      state.askRevokeNode(button.dataset.nodeId);
    } else if (action === "cancel-revoke-node") {
      state.cancelRevokeNode();
    } else if (action === "confirm-revoke-node" && button.dataset.nodeId) {
      void state.handleRevokeNode(button.dataset.nodeId);
    } else if (
      action === "decide-approval" &&
      button.dataset.approvalId &&
      (button.dataset.decision === "approved" || button.dataset.decision === "denied")
    ) {
      void state.handleApprovalDecision(button.dataset.approvalId, button.dataset.decision);
    } else if (action === "privacy-export") {
      void state.handlePrivacyExport();
    } else if (action === "ask-privacy-purge") {
      state.askPrivacyPurge();
    } else if (action === "cancel-privacy-purge") {
      state.cancelPrivacyPurge();
    } else if (action === "confirm-privacy-purge") {
      void state.handlePrivacyPurge();
    } else if (action === "oauth-cancel") {
      state.handleOAuthCancel();
    } else if (action === "revoke-policy" && button.dataset.policyId) {
      void state.handleRevokePolicy(button.dataset.policyId);
    } else if (
      action === "allow-blocked-origin" &&
      button.dataset.nodeId &&
      button.dataset.clientId &&
      button.dataset.profileId &&
      button.dataset.origin
    ) {
      void state.handleAllowBlockedOrigin(
        button.dataset.nodeId,
        button.dataset.clientId,
        button.dataset.profileId,
        button.dataset.origin
      );
    } else if (action === "revoke-oauth-token" && button.dataset.tokenId) {
      void state.handleRevokeOAuthToken(button.dataset.tokenId, button.dataset.clientName || "");
    } else if (action === "clear-pubkey") {
      state.clearPubkeyOverride();
    }
  });
}

/* Bootstrap the application once DOM references are ready. */
async function bootstrap() {
  if (!mainRoot) {
    return;
  }
  initHeaderChrome();
  bindDelegatedEvents();

  const initialRoute = currentRoute();
  await render();
  if (CONTROL_PLANE_ROUTES.has(initialRoute) || hasSupabaseAuthCallback()) {
    const bundle = await ensureConsoleBundle();
    bundle.state.onControlPlaneRouteEnter(initialRoute);
  }
}

void bootstrap();
