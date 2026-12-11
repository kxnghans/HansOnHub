/*
 * HansOnHub site entry point: initializes unified Light/Dark/System theme,
 * live theme-adaptive brand mark, recommended + live search, compact header/drawer,
 * Scrollcraft motion hooks, hash routing, and delegated Beta Console / OAuth events.
 */

import { copyText, el } from "./dom.js";
import { brandLogoSvg, icon } from "./icons.js";
import { initScrollMotion } from "./motion.js";
import { createSearchWidget } from "./search-ui.js";
import { buildThemeToggle, initTheme } from "./theme.js";
import {
  PUBLIC_VIEW_BUILDERS,
  cleanupPublicView,
  selectSignalScenario,
} from "./views/public-views.js";
import {
  RELAY_MCP_URL,
  buildPairingCliSnippet,
  buildPairingConfigSnippet,
  parseLocationHash,
} from "./console/api.js";
import {
  askPrivacyPurge,
  askRevokeNode,
  bindConsoleHost,
  cancelPrivacyPurge,
  cancelRevokeNode,
  checkRelayHealth,
  clearPubkeyOverride,
  consoleState,
  dismissPairingToken,
  handleAddGrantSubmit,
  handleAllowBlockedOrigin,
  handleApprovalDecision,
  handleAuthSubmit,
  handleCliPairSubmit,
  handleOAuthAuthorize,
  handleOAuthCancel,
  handlePairNodeSubmit,
  handlePrivacyExport,
  handlePrivacyPurge,
  handlePubkeyOverrideSubmit,
  handleRevokeNode,
  handleRevokeOAuthToken,
  handleRevokePolicy,
  handleRotateNodeToken,
  handleSignOut,
  loadConsoleData,
  onControlPlaneRouteEnter,
  setAuthMode,
  switchConsoleEnv,
} from "./console/state.js";
import {
  buildConsoleView,
  buildGrantProfileField,
  buildOAuthView,
} from "./console/views.js";

const ROUTE_TITLES = Object.freeze({
  home: "Home",
  how: "How it works",
  docs: "Docs",
  recipes: "Recipes",
  security: "Security",
  pricing: "Pricing",
  releases: "Releases",
  roadmap: "Roadmap",
  console: "Beta Console",
  oauth: "Authorize MCP Client",
});

const MORE_MENU_ROUTES = new Set(["recipes", "releases", "roadmap"]);

const mainRoot = document.getElementById("main-content");
const siteHeader = document.getElementById("site-header");
const headControls = document.getElementById("head-controls");
const navMore = document.getElementById("nav-more");
const menuToggle = document.getElementById("nav-menu-toggle");
const mobileDrawer = document.getElementById("site-mobile-drawer");
const mobileThemeRow = document.getElementById("mobile-drawer-theme");
const footerBridgeCta = document.getElementById("footer-bridge-cta");

let cleanupMotion = null;
let pendingDeepLink = null;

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

function currentRoute() {
  const { routeName } = parseLocationHash();
  if (routeName === "console" || routeName === "oauth") {
    return routeName;
  }
  if (Object.hasOwn(PUBLIC_VIEW_BUILDERS, routeName)) {
    return routeName;
  }
  return "home";
}

/* Keep mobile drawer and desktop "More" disclosure closed on route changes, Escape, or outside click. */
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
  if (navMore instanceof HTMLDetailsElement && navMore.open) {
    navMore.open = false;
  }
}

/* Synchronize aria-current="page" across header nav, More menu, console link, mobile drawer, and footer bridge. */
function syncNavState(activeRoute) {
  const navLinks = document.querySelectorAll(
    "#site-nav a[href^='#'], .head-console-link[href^='#'], #site-mobile-drawer a[href^='#']"
  );
  navLinks.forEach((link) => {
    const targetRoute = (link.getAttribute("href") || "").replace(/^#/, "");
    if (targetRoute === activeRoute) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  if (navMore) {
    const summary = navMore.querySelector("summary");
    if (summary) {
      if (MORE_MENU_ROUTES.has(activeRoute)) {
        summary.setAttribute("data-active", "true");
      } else {
        summary.removeAttribute("data-active");
      }
    }
  }

  /* Keep the footer next-action bridge useful on every route without self-linking. */
  if (footerBridgeCta instanceof HTMLAnchorElement) {
    if (activeRoute === "docs") {
      footerBridgeCta.setAttribute("href", "#console");
      footerBridgeCta.textContent = "Open Beta Console";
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
      const sceneEl =
        mainRoot?.querySelector(
          ".portal-stage, .signal-scene, #signal-demo, #signal-scene, [data-signal-scene]"
        ) || null;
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
        // Reveal Manual 3-Step docs panel or closed <details> ancestors before scrolling to deep-linked anchors.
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

/* Navigate programmatically from public views or search results while preserving clean hash state. */
function navigateToRoute(route, item = null) {
  const safeRoute = String(route || "home").replace(/^#/, "") || "home";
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

  window.location.hash = `#${safeRoute}`;
}

/* Render the active route, tear down previous view/motion listeners, and re-bind Scrollcraft. */
function render() {
  if (!mainRoot) {
    return;
  }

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
  if (route === "console") {
    viewOutput = buildConsoleView();
  } else if (route === "oauth") {
    viewOutput = buildOAuthView();
  } else {
    const builder = PUBLIC_VIEW_BUILDERS[route] || PUBLIC_VIEW_BUILDERS.home;
    viewOutput = builder({
      onRerender: render,
      onNavigate: navigateToRoute,
    });
  }

  mountViewNodes(mainRoot, viewOutput);

  if (typeof initScrollMotion === "function") {
    const teardown = initScrollMotion(mainRoot);
    if (typeof teardown === "function") {
      cleanupMotion = teardown;
    }
  }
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

  /* Add subtle chevron SVG to desktop More menu summary and externalLink to footer GitHub link. */
  const moreSummary = navMore?.querySelector("summary");
  if (moreSummary) {
    moreSummary.appendChild(icon("chevronRight", { size: 13 }));
  }

  const footerGitHub = document.getElementById("footer-github-link");
  if (footerGitHub) {
    footerGitHub.appendChild(icon("externalLink", { size: 13 }));
  }

  if (headControls) {
    const searchWidget = createSearchWidget({
      onNavigate: (route, item) => navigateToRoute(route, item),
    });
    const desktopThemeToggle = buildThemeToggle();
    const consoleLink = headControls.querySelector(".head-console-link");

    /* Insert search widget and direct-child .theme-toggle before Beta Console link (matches base.css). */
    if (consoleLink) {
      headControls.insertBefore(searchWidget.root, consoleLink);
      headControls.insertBefore(desktopThemeToggle, consoleLink);
    } else {
      headControls.prepend(desktopThemeToggle);
      headControls.prepend(searchWidget.root);
    }
  }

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

  /* Dismiss open header menus on Escape or outside pointer clicks. */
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
    if (navMore instanceof HTMLDetailsElement && navMore.open && !navMore.contains(target)) {
      navMore.open = false;
    }
    if (mobileDrawer && !mobileDrawer.hidden && siteHeader && !siteHeader.contains(target)) {
      setMobileDrawerOpen(false);
    }
  });
}

/* Register delegated Beta Console, OAuth 2.1, and accessibility event listeners. */
function bindDelegatedEvents() {
  window.addEventListener("hashchange", () => {
    closeHeaderMenus();
    const route = currentRoute();
    render();
    onControlPlaneRouteEnter(route);
    const handledDeepLink = flushPendingDeepLink(route);
    if (!handledDeepLink) {
      window.scrollTo(0, 0);
    }
    mainRoot?.focus({ preventScroll: true });
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement) || !target.dataset.grantNodeSelect) {
      return;
    }
    consoleState.grantNodeId = target.value;
    const profileField = document.getElementById("grant-profile-field");
    if (profileField) {
      const hasSynced = consoleState.profiles.some((p) => p.node_id === consoleState.grantNodeId);
      const nextChildren = [
        el("label", { text: "Profile", attrs: { for: "grant-profile-id" } }),
        buildGrantProfileField(consoleState.grantNodeId),
      ];
      if (!hasSynced) {
        nextChildren.push(
          el("p", {
            className: "field-hint",
            text: "No synced profiles for this node yet. Run hansonhub up so profiles sync before granting.",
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
    if (!formKind) {
      return;
    }
    event.preventDefault();
    if (formKind === "auth") {
      void handleAuthSubmit(form);
    } else if (formKind === "pair-node") {
      void handlePairNodeSubmit(form);
    } else if (formKind === "cli-pair") {
      void handleCliPairSubmit(form);
    } else if (formKind === "oauth-consent") {
      void handleOAuthAuthorize(form);
    } else if (formKind === "add-grant") {
      void handleAddGrantSubmit(form);
    } else if (formKind === "pubkey-override") {
      handlePubkeyOverrideSubmit(form);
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

    if (target.closest("#site-mobile-drawer a, .nav-more-menu a")) {
      closeHeaderMenus();
      return;
    }

    const button = target.closest("button");
    if (!button) {
      return;
    }

    if (button.dataset.consoleCopy) {
      if (button.dataset.consoleCopy === "universalMcpUrl") {
        void copyText(RELAY_MCP_URL, button);
        return;
      }
      if (consoleState.activePairingReveal) {
        const reveal = consoleState.activePairingReveal;
        if (button.dataset.consoleCopy === "token") {
          void copyText(reveal.token, button);
        } else if (button.dataset.consoleCopy === "config") {
          void copyText(buildPairingConfigSnippet(reveal), button);
        } else if (button.dataset.consoleCopy === "pair") {
          void copyText(buildPairingCliSnippet(reveal), button);
        }
      }
      return;
    }

    if (button.dataset.consoleEnv) {
      switchConsoleEnv(button.dataset.consoleEnv);
      return;
    }

    if (button.dataset.authMode === "signin" || button.dataset.authMode === "signup") {
      setAuthMode(button.dataset.authMode);
      return;
    }

    const action = button.dataset.consoleAction;
    if (!action) {
      return;
    }

    if (action === "check-relay") {
      void checkRelayHealth();
    } else if (action === "refresh-console") {
      void loadConsoleData();
    } else if (action === "sign-out") {
      void handleSignOut();
    } else if (action === "dismiss-token") {
      dismissPairingToken();
    } else if (action === "rotate-node" && button.dataset.nodeId) {
      void handleRotateNodeToken(button.dataset.nodeId, button.dataset.nodeName || "");
    } else if (action === "ask-revoke-node" && button.dataset.nodeId) {
      askRevokeNode(button.dataset.nodeId);
    } else if (action === "cancel-revoke-node") {
      cancelRevokeNode();
    } else if (action === "confirm-revoke-node" && button.dataset.nodeId) {
      void handleRevokeNode(button.dataset.nodeId);
    } else if (
      action === "decide-approval" &&
      button.dataset.approvalId &&
      (button.dataset.decision === "approved" || button.dataset.decision === "denied")
    ) {
      void handleApprovalDecision(button.dataset.approvalId, button.dataset.decision);
    } else if (action === "privacy-export") {
      void handlePrivacyExport();
    } else if (action === "ask-privacy-purge") {
      askPrivacyPurge();
    } else if (action === "cancel-privacy-purge") {
      cancelPrivacyPurge();
    } else if (action === "confirm-privacy-purge") {
      void handlePrivacyPurge();
    } else if (action === "oauth-cancel") {
      handleOAuthCancel();
    } else if (action === "revoke-policy" && button.dataset.policyId) {
      void handleRevokePolicy(button.dataset.policyId);
    } else if (
      action === "allow-blocked-origin" &&
      button.dataset.nodeId &&
      button.dataset.clientId &&
      button.dataset.profileId &&
      button.dataset.origin
    ) {
      void handleAllowBlockedOrigin(
        button.dataset.nodeId,
        button.dataset.clientId,
        button.dataset.profileId,
        button.dataset.origin
      );
    } else if (action === "revoke-oauth-token" && button.dataset.tokenId) {
      void handleRevokeOAuthToken(button.dataset.tokenId, button.dataset.clientName || "");
    } else if (action === "clear-pubkey") {
      clearPubkeyOverride();
    }
  });
}

/* Bootstrap the application once DOM references are ready. */
function bootstrap() {
  if (!mainRoot) {
    return;
  }
  bindConsoleHost({ onRender: render, getRoute: currentRoute });
  initHeaderChrome();
  bindDelegatedEvents();

  const initialRoute = currentRoute();
  render();
  onControlPlaneRouteEnter(initialRoute);
}

bootstrap();
