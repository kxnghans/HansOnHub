/*
 * DOM view builders for the standalone Sign-In page (#signin / /signin),
 * 5-pillar minimal Human Control Portal (#console / /console), and
 * OAuth 2.1 + PKCE Consent page (#oauth / /oauth).
 * Strictly zero innerHTML, zero inline styles, and centralized SVG icons only.
 */

import {
  actionLink,
  badgeEl,
  copyText,
  el,
  factsEl,
  formatTimestamp,
  panelEl,
  segmentedEl,
  terminalEl,
  textLink,
} from "../dom.js";
import { brandLogoSvg, browserBadge, clientBadge, domainBadge, icon } from "../icons.js";
import {
  BYO_TUNNEL_PRESETS,
  CLI_LOGIN_COMMAND,
  RELAY_BASE_URL,
  RELAY_HEALTH_URL,
  RELAY_MCP_URL,
  buildPairingCliSnippet,
  buildPairingConfigSnippet,
  detectBrowserPlatform,
  parseCliPairingParams,
  parseOAuthRequestParams,
  shouldShowQaEnvSwitcher,
} from "./api.js";
import { consoleState, getActiveEnvConfig } from "./state.js";

const FEATURED_AI_CLIENTS = Object.freeze(["Executor", "Claude", "Cursor", "Codex", "Gemini"]);

/* Transient async text light-sweep label: active strictly while in flight. */
function asyncLabelEl(text, isLoading) {
  return el("span", {
    className: isLoading ? "status-sweep is-loading" : undefined,
    text,
  });
}

/* Status notice banner with tone-matched SVG icon. */
function noticeEl(content, tone = "", role = "status") {
  const iconName =
    tone === "danger" || tone === "warn"
      ? "alertTriangle"
      : tone === "good"
        ? "checkCircle"
        : "activity";
  const body =
    typeof content === "string"
      ? el("span", { text: content })
      : el("span", null, ...(Array.isArray(content) ? content : [content]));

  return el(
    "div",
    {
      className: tone ? `console-notice ${tone}` : "console-notice",
      attrs: { role },
    },
    icon(iconName, { size: 15 }),
    body
  );
}

/* Map synced profile health_status to crisp human labels and semantic tones. */
function profileStatusMeta(healthStatus, isGlobalPaused) {
  if (isGlobalPaused) {
    return { label: "Paused", tone: "warn", iconName: "pause" };
  }
  if (healthStatus === "authenticated") {
    return { label: "Connected", tone: "good", iconName: "checkCircle" };
  }
  if (healthStatus === "needs_reauth") {
    return { label: "Needs Login", tone: "warn", iconName: "alertTriangle" };
  }
  if (healthStatus === "browser_stopped") {
    return { label: "Paused", tone: "danger", iconName: "pause" };
  }
  return { label: "Connected", tone: "good", iconName: "checkCircle" };
}

/* Infer profile capability badges (Protected, Open Browsing, Auto-launch, Staging). */
function inferProfileBadges(profile) {
  const raw = `${profile.profile_id || ""} ${profile.display_name || ""}`.toLowerCase();
  const badges = [];
  if (/work|corp|admin|finance|bank|prod/.test(raw)) {
    badges.push({ label: "Protected", tone: "warn", icon: "shieldCheck" });
  } else {
    badges.push({ label: "Open Browsing", tone: "", icon: "globe" });
  }
  if (/stage|staging|dev|test/.test(raw)) {
    badges.push({ label: "Staging", tone: "", icon: "layers" });
  } else {
    badges.push({ label: "Auto-launch", tone: "good", icon: "zap" });
  }
  return badges;
}

/* -------------------------------------------------------------------------- */
/* Standalone Sign-In Card & Page (#signin / /signin)                         */
/* -------------------------------------------------------------------------- */

function buildSignInCard({ compact = false, headingText = "" } = {}) {
  const cfg = getActiveEnvConfig();
  const isSignUp = consoleState.authMode === "signup";
  const title = headingText || (isSignUp ? "Create your account" : "Sign in to HansOnHub");

  return el(
    "section",
    {
      className: "signin-card",
      id: "console-auth",
      dataset: { scEnter: "true" },
      attrs: { "aria-labelledby": "signin-heading" },
    },
    !compact
      ? el(
          "div",
          { className: "signin-brand-head" },
          el(
            "div",
            { className: "signin-brand-lockup" },
            brandLogoSvg({ size: 24 }),
            el("span", { text: "HansOnHub" })
          ),
          el("h1", { id: "signin-heading", text: title }),
          el("p", {
            className: "signin-sub",
            text: isSignUp
              ? "Pair your workstations, approve writes, and manage site grants."
              : "Manage connected profiles, nodes, and write approvals.",
          })
        )
      : el(
          "div",
          { className: "signin-brand-head" },
          el("h2", { id: "signin-heading", text: title }),
          el("p", {
            className: "signin-sub",
            text: "Sign in to continue to your Control Portal.",
          })
        ),
    consoleState.authMessage ? noticeEl(consoleState.authMessage, consoleState.authTone, "status") : null,
    el(
      "button",
      {
        className: "button signin-google-btn",
        attrs: { type: "button", disabled: consoleState.googleAuthBusy || consoleState.authBusy },
        dataset: { consoleAction: "google-signin" },
      },
      icon("brandGoogle", { size: 17 }),
      asyncLabelEl(
        consoleState.googleAuthBusy ? "Connecting to Google..." : "Continue with Google",
        consoleState.googleAuthBusy
      )
    ),
    el("div", { className: "signin-divider", attrs: { "aria-hidden": "true" } }, el("span", { text: "or" })),
    el(
      "form",
      { className: "console-form", dataset: { consoleForm: "auth" } },
      !cfg.hasBuiltInKey
        ? el(
            "div",
            { className: "field" },
            el("label", {
              text: `Supabase publishable key (${cfg.label})`,
              attrs: { for: "console-pubkey" },
            }),
            el("input", {
              id: "console-pubkey",
              className: "well-inset",
              attrs: {
                name: "publishableKey",
                type: "password",
                autocomplete: "off",
                placeholder: "sb_publishable_...",
                value: cfg.publishableKey,
                required: true,
              },
            })
          )
        : null,
      el(
        "div",
        { className: "field" },
        el("label", { text: "Email", attrs: { for: "console-email" } }),
        el("input", {
          id: "console-email",
          className: "well-inset",
          attrs: {
            name: "email",
            type: "email",
            autocomplete: "email",
            placeholder: "you@example.com",
            required: true,
          },
        })
      ),
      el(
        "div",
        { className: "field" },
        el("label", { text: "Password", attrs: { for: "console-password" } }),
        el("input", {
          id: "console-password",
          className: "well-inset",
          attrs: {
            name: "password",
            type: "password",
            autocomplete: isSignUp ? "new-password" : "current-password",
            minlength: 8,
            placeholder: "At least 8 characters",
            required: true,
          },
        })
      ),
      el(
        "button",
        {
          className: "button primary signin-submit-btn",
          attrs: { type: "submit", disabled: consoleState.authBusy || consoleState.googleAuthBusy },
        },
        icon("logIn", { size: 15 }),
        asyncLabelEl(
          consoleState.authBusy ? "Working..." : isSignUp ? "Create account" : "Sign in",
          consoleState.authBusy
        )
      )
    ),
    el(
      "div",
      { className: "signin-mode-row" },
      el("span", { text: isSignUp ? "Already have an account?" : "New to HansOnHub?" }),
      el("button", {
        className: "button ghost small",
        text: isSignUp ? "Sign in" : "Create account",
        attrs: { type: "button" },
        dataset: { authMode: isSignUp ? "signin" : "signup" },
      })
    ),
    el(
      "div",
      { className: "signin-reassurance" },
      icon("shield", { size: 14 }),
      el("span", { text: "Cookies stay on your machine. Tab-scoped session only." })
    )
  );
}

/* Dedicated standalone Sign-In route (#signin / /signin). */
export function buildSignInView() {
  if (consoleState.session) {
    return el(
      "div",
      { className: "signin-shell" },
      el(
        "section",
        { className: "signin-card", dataset: { scEnter: "true" } },
        el(
          "div",
          { className: "signin-brand-head" },
          el(
            "div",
            { className: "signin-brand-lockup" },
            brandLogoSvg({ size: 24 }),
            el("span", { text: "HansOnHub" })
          ),
          el("h1", { text: "Signed in" }),
          el("p", { className: "signin-sub", text: consoleState.session.user.email })
        ),
        el(
          "div",
          { className: "actions" },
          actionLink("console", "Open Portal", "primary", { iconName: "server" }),
          el("button", {
            className: "button ghost",
            text: "Sign out",
            attrs: { type: "button" },
            dataset: { consoleAction: "sign-out" },
          })
        )
      )
    );
  }

  return el("div", { className: "signin-shell" }, buildSignInCard());
}

/* -------------------------------------------------------------------------- */
/* Top Operational Bar (with Global Pause All Nodes Kill Switch)              */
/* -------------------------------------------------------------------------- */

function buildStatusBar({ showKillSwitch = true } = {}) {
  const rh = consoleState.relayHealth;
  const checkingRelay = rh.status === "checking";
  const relayIcon =
    rh.tone === "good"
      ? "checkCircle"
      : rh.tone === "danger" || rh.tone === "warn"
        ? "alertTriangle"
        : "activity";

  const showQaSwitcher = shouldShowQaEnvSwitcher(consoleState.env);
  const envControl = showQaSwitcher
    ? (() => {
        const sw = segmentedEl(
          "Control plane environment",
          [
            ["prod", "Production"],
            ["qa", "QA"],
          ],
          consoleState.env,
          "consoleEnv"
        );
        sw.classList.add("well-inset");
        return sw;
      })()
    : badgeEl("Production", "good");

  const relayBadge = el(
    "span",
    { className: rh.tone ? `badge ${rh.tone}` : "badge" },
    icon(relayIcon, { size: 13 }),
    asyncLabelEl(rh.label, checkingRelay)
  );

  const leftGroup = el("div", { className: "console-status-group" }, envControl, relayBadge);

  const isPaused = Boolean(consoleState.account?.nodes_paused);
  const killSwitchBtn =
    showKillSwitch && consoleState.session
      ? el(
          "button",
          {
            className: isPaused ? "button small portal-kill-btn" : "button small danger portal-kill-btn",
            attrs: {
              type: "button",
              disabled: consoleState.pauseBusy,
              "aria-pressed": isPaused ? "true" : "false",
            },
            dataset: {
              consoleAction: "toggle-global-pause",
              paused: isPaused ? "true" : "false",
            },
          },
          icon(isPaused ? "play" : "power", { size: 14 }),
          asyncLabelEl(
            consoleState.pauseBusy
              ? "Updating..."
              : isPaused
                ? "Resume All Nodes"
                : "Pause All Nodes",
            consoleState.pauseBusy
          )
        )
      : null;

  const rightGroup = consoleState.session
    ? el(
        "div",
        { className: "console-status-group" },
        killSwitchBtn,
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button", disabled: consoleState.loadingData },
            dataset: { consoleAction: "refresh-console" },
          },
          icon("refresh", { size: 14 }),
          asyncLabelEl(consoleState.loadingData ? "Syncing..." : "Refresh", consoleState.loadingData)
        ),
        el("button", {
          className: "button small ghost",
          text: "Sign out",
          attrs: { type: "button" },
          dataset: { consoleAction: "sign-out" },
        })
      )
    : el(
        "div",
        { className: "console-status-group" },
        el("span", { className: "console-status-label", text: "Tab-scoped session" })
      );

  return el("div", { className: "console-status-bar glass-surface" }, leftGroup, rightGroup);
}

/* -------------------------------------------------------------------------- */
/* Shared Modals/Banners: CLI Pair, One-Time Token Reveal, Profile Selector   */
/* -------------------------------------------------------------------------- */

function buildClientLabelMap() {
  const map = new Map();
  for (const token of consoleState.oauthTokens) {
    if (token.mcp_client_id && token.client_name && !map.has(token.mcp_client_id)) {
      map.set(token.mcp_client_id, token.client_name);
    }
  }
  return map;
}

export function buildGrantProfileField(nodeId) {
  const matchingProfiles = consoleState.profiles.filter((p) => p.node_id === nodeId);
  if (matchingProfiles.length > 0) {
    return el(
      "select",
      { id: "grant-profile-id", className: "well-inset", attrs: { name: "profileId", required: true } },
      matchingProfiles.map((prof) =>
        el("option", {
          text: prof.display_name ? `${prof.display_name} (${prof.profile_id})` : prof.profile_id,
          attrs: { value: prof.profile_id },
        })
      )
    );
  }
  return el("input", {
    id: "grant-profile-id",
    className: "well-inset",
    attrs: {
      name: "profileId",
      type: "text",
      placeholder: "default",
      required: true,
    },
  });
}

function buildOneTimeTokenReveal(reveal) {
  return el(
    "section",
    {
      className: "panel token-reveal",
      attrs: { "aria-labelledby": "token-reveal-heading", role: "region" },
    },
    el(
      "div",
      { className: "node-head" },
      el(
        "div",
        { className: "node-title-stack" },
        badgeEl("Shown once only", "warn", "key"),
        el("h2", {
          id: "token-reveal-heading",
          text:
            reveal.mode === "rotated"
              ? `Rotated token for ${reveal.nodeId}`
              : `Pairing token for ${reveal.nodeId}`,
        })
      ),
      el(
        "button",
        {
          className: "button small danger",
          attrs: { type: "button" },
          dataset: { consoleAction: "dismiss-token" },
        },
        icon("close", { size: 14 }),
        el("span", { text: "Dismiss token" })
      )
    ),
    el("p", {
      className: "muted",
      text: `Copy this one-time token now. Dismissing clears it immediately from memory. Expires: ${formatTimestamp(reveal.expiresAt)}.`,
    }),
    el(
      "div",
      { className: "panel terminal terminal-wrap" },
      el(
        "div",
        { className: "bar" },
        el("span", { className: "bar-title" }, icon("key", { size: 14 }), el("span", { text: "One-time pairing token" })),
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button" },
            dataset: { consoleCopy: "token", copyLabel: "Copy token" },
          },
          icon("copy", { size: 14 }),
          el("span", { text: "Copy token" })
        )
      ),
      el("pre", null, el("code", { text: reveal.token }))
    ),
    el(
      "div",
      { className: "panel terminal terminal-wrap" },
      el(
        "div",
        { className: "bar" },
        el("span", { className: "bar-title" }, icon("terminal", { size: 14 }), el("span", { text: "Configure local daemon" })),
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button" },
            dataset: { consoleCopy: "config", copyLabel: "Copy commands" },
          },
          icon("copy", { size: 14 }),
          el("span", { text: "Copy commands" })
        )
      ),
      el("pre", null, el("code", { text: buildPairingConfigSnippet(reveal) }))
    ),
    el(
      "div",
      { className: "panel terminal terminal-wrap" },
      el(
        "div",
        { className: "bar" },
        el("span", { className: "bar-title" }, icon("terminal", { size: 14 }), el("span", { text: "CLI pair command" })),
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button" },
            dataset: { consoleCopy: "pair", copyLabel: "Copy command" },
          },
          icon("copy", { size: 14 }),
          el("span", { text: "Copy command" })
        )
      ),
      el("pre", null, el("code", { text: buildPairingCliSnippet(reveal) }))
    )
  );
}

function buildCliPairingCard(cliParams) {
  if (!cliParams) {
    return null;
  }
  if (!cliParams.valid) {
    return el(
      "section",
      { className: "panel cli-pair-card", attrs: { role: "alert" } },
      el("h2", { text: "Invalid CLI pairing link" }),
      noticeEl(cliParams.error, "danger", "alert")
    );
  }
  if (consoleState.cliPairSuccess && consoleState.cliPairSuccess.state === cliParams.state) {
    return el(
      "section",
      {
        className: "panel cli-pair-card cli-pair-done",
        attrs: { role: "status", "aria-labelledby": "cli-pair-success-heading" },
      },
      el(
        "div",
        { className: "node-head" },
        el("h2", { id: "cli-pair-success-heading", text: "Authorize Local Computer" }),
        badgeEl(`Node: ${consoleState.cliPairSuccess.nodeId}`, "good", "checkCircle")
      ),
      noticeEl(
        ["Local computer paired. You can close this tab and run ", el("code", { text: "hansonhub up" }), "."],
        "good",
        "status"
      )
    );
  }

  const detectedPlatform = detectBrowserPlatform();
  const platformOptions = [
    ["windows", "Windows"],
    ["macos", "macOS"],
    ["linux", "Linux"],
    ["unknown", "Other"],
  ];

  return el(
    "section",
    {
      className: "panel cli-pair-card",
      attrs: { "aria-labelledby": "cli-pair-heading", role: "region" },
    },
    el(
      "div",
      { className: "node-head" },
      el("h2", { id: "cli-pair-heading", text: "Authorize Local Computer" }),
      badgeEl(`127.0.0.1:${cliParams.port}`, "good", "terminal")
    ),
    el("p", {
      className: "muted",
      text: "Confirm the Node ID below to pair your workstation directly over loopback.",
    }),
    consoleState.cliPairError ? noticeEl(consoleState.cliPairError, "danger", "alert") : null,
    el(
      "form",
      { className: "console-form", dataset: { consoleForm: "cli-pair" } },
      el(
        "div",
        { className: "field-row" },
        el(
          "div",
          { className: "field" },
          el("label", { text: "Node ID", attrs: { for: "cli-pair-node-id" } }),
          el("input", {
            id: "cli-pair-node-id",
            className: "well-inset",
            attrs: {
              name: "nodeId",
              type: "text",
              value: cliParams.suggestedNodeId,
              pattern: "^[a-z0-9][a-z0-9_\\-]{0,63}$",
              required: true,
            },
          })
        ),
        el(
          "div",
          { className: "field" },
          el("label", { text: "Display name", attrs: { for: "cli-pair-node-name" } }),
          el("input", {
            id: "cli-pair-node-name",
            className: "well-inset",
            attrs: {
              name: "name",
              type: "text",
              value: cliParams.suggestedNodeId,
              required: true,
            },
          })
        )
      ),
      el(
        "div",
        { className: "field-row" },
        el(
          "div",
          { className: "field" },
          el("label", { text: "Platform", attrs: { for: "cli-pair-platform" } }),
          el(
            "select",
            { id: "cli-pair-platform", className: "well-inset", attrs: { name: "platform" } },
            platformOptions.map(([val, label]) =>
              el("option", {
                text: label,
                attrs: { value: val, selected: val === detectedPlatform },
              })
            )
          )
        ),
        el(
          "div",
          { className: "field" },
          el("label", { text: "Loopback callback" }),
          el("p", { className: "field-hint mono", text: `http://127.0.0.1:${cliParams.port}/callback` })
        )
      ),
      el(
        "div",
        { className: "actions" },
        el(
          "button",
          {
            className: "button primary",
            attrs: { type: "submit", disabled: consoleState.cliPairBusy },
          },
          icon("check", { size: 15 }),
          asyncLabelEl(
            consoleState.cliPairBusy ? "Authorizing..." : "Authorize and connect node",
            consoleState.cliPairBusy
          )
        )
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* Pillar 1: Connected Sites & Profiles                                       */
/* -------------------------------------------------------------------------- */

function buildAddGrantDisclosure() {
  const activeNodes = consoleState.nodes.filter((n) => n.status !== "revoked");
  if (activeNodes.length === 0) {
    return null;
  }
  const selectedNodeId =
    consoleState.grantNodeId && activeNodes.some((n) => n.id === consoleState.grantNodeId)
      ? consoleState.grantNodeId
      : activeNodes[0]?.id || "";
  const clientLabels = buildClientLabelMap();
  const knownClients = new Map();
  for (const token of consoleState.oauthTokens) {
    if (token.mcp_client_id && !token.revoked_at) {
      knownClients.set(token.mcp_client_id, token.client_name || token.mcp_client_id);
    }
  }
  for (const pol of consoleState.policies) {
    if (pol.client_id && !knownClients.has(pol.client_id)) {
      knownClients.set(pol.client_id, clientLabels.get(pol.client_id) || pol.client_id);
    }
  }
  const hasSyncedProfiles = consoleState.profiles.some((p) => p.node_id === selectedNodeId);

  return el(
    "details",
    { className: "console-diagnostics" },
    el(
      "summary",
      null,
      el("span", { className: "console-diagnostics-title" }, icon("plus", { size: 15 }), el("span", { text: "Add site origin grant" })),
      icon("chevronRight", { size: 15, className: "console-diagnostics-chevron" })
    ),
    el(
      "div",
      { className: "console-diagnostics-body" },
      el(
        "form",
        { className: "console-form", dataset: { consoleForm: "add-grant" } },
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Node", attrs: { for: "grant-node-id" } }),
            el(
              "select",
              {
                id: "grant-node-id",
                className: "well-inset",
                attrs: { name: "nodeId", required: true },
                dataset: { grantNodeSelect: "true" },
              },
              activeNodes.map((node) =>
                el("option", {
                  text: `${node.name || node.id} (${node.id})`,
                  attrs: { value: node.id, selected: node.id === selectedNodeId },
                })
              )
            )
          ),
          el(
            "div",
            { className: "field", id: "grant-profile-field" },
            el("label", { text: "Profile", attrs: { for: "grant-profile-id" } }),
            buildGrantProfileField(selectedNodeId),
            !hasSyncedProfiles
              ? el("p", {
                  className: "field-hint",
                  text: "Run hansonhub up on your machine to sync browser profiles.",
                })
              : null
          )
        ),
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "AI client ID", attrs: { for: "grant-client-id" } }),
            el("input", {
              id: "grant-client-id",
              className: "well-inset",
              attrs: {
                name: "clientId",
                type: "text",
                list: "console-known-clients",
                placeholder: "oauth_... or local client ID",
                required: true,
              },
            }),
            el(
              "datalist",
              { id: "console-known-clients" },
              Array.from(knownClients.entries()).map(([cid, label]) =>
                el("option", { attrs: { value: cid, label: label !== cid ? `${label} (${cid})` : cid } })
              )
            )
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "Canonical origin", attrs: { for: "grant-origin" } }),
            el("input", {
              id: "grant-origin",
              className: "well-inset",
              attrs: {
                name: "origin",
                type: "url",
                placeholder: "https://app.example.com",
                required: true,
              },
            })
          )
        ),
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Write policy", attrs: { for: "grant-interact-mode" } }),
            el(
              "select",
              { id: "grant-interact-mode", className: "well-inset", attrs: { name: "interactMode" } },
              el("option", { text: "Block writes (read-only)", attrs: { value: "deny" } }),
              el("option", { text: "Ask (1-click approval)", attrs: { value: "approve" } }),
              el("option", { text: "Auto (allow writes)", attrs: { value: "allow" } })
            )
          ),
          el(
            "div",
            { className: "field field-checkbox" },
            el(
              "label",
              { className: "checkbox-label well-inset", attrs: { for: "grant-read-allowed" } },
              el("input", {
                id: "grant-read-allowed",
                attrs: { name: "readAllowed", type: "checkbox", checked: true },
              }),
              "Allow reading pages"
            )
          )
        ),
        el(
          "div",
          { className: "actions" },
          el(
            "button",
            { className: "button primary small", attrs: { type: "submit", disabled: consoleState.grantBusy } },
            asyncLabelEl(consoleState.grantBusy ? "Saving..." : "Add site grant", consoleState.grantBusy)
          )
        )
      )
    )
  );
}

function buildSitesAndProfilesPillar() {
  const isGlobalPaused = Boolean(consoleState.account?.nodes_paused);
  const clientLabels = buildClientLabelMap();
  const activePolicies = consoleState.policies.filter((p) => !p.revoked_at);

  /* Group profiles cleanly (Personal / Work or synced node_profiles). */
  const profileGroups = [];
  const seenKeys = new Set();

  for (const prof of consoleState.profiles) {
    const key = `${prof.node_id}::${prof.profile_id}`;
    seenKeys.add(key);
    profileGroups.push({
      nodeId: prof.node_id,
      profileId: prof.profile_id,
      displayName: prof.display_name || prof.profile_id,
      healthStatus: prof.health_status,
      policies: activePolicies.filter((p) => p.node_id === prof.node_id && p.profile_id === prof.profile_id),
    });
  }

  for (const pol of activePolicies) {
    const key = `${pol.node_id}::${pol.profile_id}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      profileGroups.push({
        nodeId: pol.node_id,
        profileId: pol.profile_id,
        displayName: pol.profile_id,
        healthStatus: "authenticated",
        policies: activePolicies.filter((p) => p.node_id === pol.node_id && p.profile_id === pol.profile_id),
      });
    }
  }

  const groupsContent =
    profileGroups.length === 0
      ? [
          panelEl("No synced browser profiles yet", [
            el("p", {
              className: "muted",
              text: "Run hansonhub login then hansonhub up on your workstation to see your Personal and Work profiles here.",
            }),
            terminalEl("hansonhub login", "Connect your workstation"),
          ]),
        ]
      : profileGroups.map((group) => {
          const status = profileStatusMeta(group.healthStatus, isGlobalPaused);
          const badges = inferProfileBadges({
            profile_id: group.profileId,
            display_name: group.displayName,
          });
          return el(
            "section",
            { className: "portal-profile-group" },
            el(
              "div",
              { className: "portal-profile-head" },
              el(
                "div",
                { className: "portal-profile-id" },
                el("span", { className: "icon-bay" }, icon("folderLock", { size: 15 })),
                el(
                  "div",
                  null,
                  el("h3", { text: group.displayName }),
                  el("span", { className: "field-hint mono", text: `${group.nodeId} / ${group.profileId}` })
                )
              ),
              el(
                "div",
                { className: "portal-badge-row" },
                badgeEl(status.label, status.tone, status.iconName),
                ...badges.map((b) => badgeEl(b.label, b.tone, b.icon))
              )
            ),
            group.policies.length === 0
              ? el("p", {
                  className: "muted",
                  text: "Zero sites granted on this profile. Add an exact origin below when an AI client needs access.",
                })
              : el(
                  "div",
                  { className: "portal-site-grid" },
                  group.policies.map((pol) => {
                    const paused = isGlobalPaused || !pol.read_allowed;
                    const writeLabel =
                      pol.interact_mode === "allow"
                        ? "Auto"
                        : pol.interact_mode === "approve"
                          ? "Ask"
                          : "Block";
                    const clientName = clientLabels.get(pol.client_id) || pol.client_id;
                    const busy =
                      consoleState.updatingPolicyId === pol.id ||
                      consoleState.revokingPolicyId === pol.id;
                    return el(
                      "article",
                      { className: "portal-site-card" },
                      el(
                        "div",
                        { className: "portal-site-top" },
                        domainBadge(pol.origin),
                        badgeEl(paused ? "Paused" : "Connected", paused ? "warn" : "good")
                      ),
                      el(
                        "div",
                        { className: "portal-site-meta" },
                        el("span", { text: `Client: ${clientName}` }),
                        el("span", { text: `Writes: ${writeLabel}` })
                      ),
                      el(
                        "div",
                        { className: "actions" },
                        el(
                          "button",
                          {
                            className: "button small",
                            attrs: { type: "button", disabled: busy },
                            dataset: {
                              consoleAction: "toggle-policy-read",
                              policyId: pol.id,
                              nextRead: pol.read_allowed ? "false" : "true",
                            },
                          },
                          icon(pol.read_allowed ? "pause" : "play", { size: 13 }),
                          el("span", { text: pol.read_allowed ? "Pause" : "Resume" })
                        ),
                        el(
                          "button",
                          {
                            className: "button small danger",
                            attrs: { type: "button", disabled: busy },
                            dataset: { consoleAction: "revoke-policy", policyId: pol.id },
                          },
                          el("span", { text: "Revoke" })
                        )
                      )
                    );
                  })
                )
          );
        });

  return el(
    "div",
    { className: "portal-pillar", dataset: { scEnter: "true" } },
    el(
      "div",
      { className: "portal-section-head" },
      el(
        "div",
        { className: "portal-section-copy" },
        el("h2", { text: "Connected Sites & Profiles" }),
        el("p", { text: "Exact origins granted per browser profile. Pause or revoke any site in one click." })
      )
    ),
    ...groupsContent,
    buildAddGrantDisclosure()
  );
}

/* -------------------------------------------------------------------------- */
/* Pillar 2: Nodes & Tunnels (HansOn Relay + 1-Command BYO Tunnels)           */
/* -------------------------------------------------------------------------- */

function buildNodesAndTunnelsPillar() {
  const isGlobalPaused = Boolean(consoleState.account?.nodes_paused);
  const profilesByNode = new Map();
  for (const profile of consoleState.profiles) {
    const existing = profilesByNode.get(profile.node_id) || [];
    existing.push(profile);
    profilesByNode.set(profile.node_id, existing);
  }

  const nodeCards =
    consoleState.nodes.length === 0
      ? [
          panelEl("No paired workstations yet", [
            el("p", {
              className: "muted",
              text: "Run hansonhub login to pair this machine with HansOn Relay, or launch locally with a 1-command BYO tunnel below.",
            }),
            terminalEl(CLI_LOGIN_COMMAND, "1-command workstation pairing"),
          ]),
        ]
      : [
          el(
            "div",
            { className: "node-list" },
            consoleState.nodes.map((node) => {
              const isRevoked = node.status === "revoked";
              const statusLabel = isRevoked
                ? "Revoked"
                : isGlobalPaused
                  ? "Paused"
                  : node.status === "online"
                    ? "Online"
                    : "Offline";
              const statusTone = isRevoked
                ? "danger"
                : isGlobalPaused
                  ? "warn"
                  : node.status === "online"
                    ? "good"
                    : "warn";
              const transportLabel =
                node.relay_tier && node.relay_tier !== "local" ? "HansOn Relay" : "Local";
              const nodeProfiles = profilesByNode.get(node.id) || [];
              const confirmingRevoke = consoleState.confirmRevokeNodeId === node.id;
              const rotatingThis = consoleState.rotatingNodeId === node.id;
              const revokingThis = consoleState.revokingNodeId === node.id;

              return el(
                "article",
                { className: "node-card" },
                el(
                  "div",
                  { className: "node-head" },
                  el(
                    "div",
                    { className: "node-title-stack" },
                    el("h3", { text: node.name || node.id }),
                    el("code", { className: "muted", text: node.id })
                  ),
                  el(
                    "div",
                    { className: "actions" },
                    badgeEl(transportLabel, transportLabel === "HansOn Relay" ? "good" : "", "cloud"),
                    browserBadge(node.browser || "Chromium"),
                    badgeEl(statusLabel, statusTone)
                  )
                ),
                el(
                  "div",
                  { className: "node-meta" },
                  el("span", { text: `Platform: ${node.platform || "unknown"}` }),
                  el("span", { text: `Daemon: ${node.daemon_version || "0.1.0"}` }),
                  el("span", { text: `Last seen: ${formatTimestamp(node.last_seen_at)}` })
                ),
                nodeProfiles.length > 0
                  ? el(
                      "div",
                      { className: "profile-chip-list" },
                      nodeProfiles.map((prof) => {
                        const st = profileStatusMeta(prof.health_status, isGlobalPaused);
                        return el(
                          "div",
                          { className: "profile-chip" },
                          el("strong", { text: prof.display_name || prof.profile_id }),
                          badgeEl(st.label, st.tone)
                        );
                      })
                    )
                  : null,
                !isRevoked
                  ? el(
                      "div",
                      { className: "actions" },
                      el(
                        "button",
                        {
                          className: "button small",
                          attrs: {
                            type: "button",
                            disabled: Boolean(consoleState.rotatingNodeId || consoleState.revokingNodeId),
                          },
                          dataset: {
                            consoleAction: "rotate-node",
                            nodeId: node.id,
                            nodeName: node.name || node.id,
                          },
                        },
                        icon("refresh", { size: 14 }),
                        asyncLabelEl(rotatingThis ? "Rotating..." : "Rotate token", rotatingThis)
                      ),
                      confirmingRevoke
                        ? [
                            el(
                              "button",
                              {
                                className: "button small danger",
                                attrs: { type: "button", disabled: Boolean(consoleState.revokingNodeId) },
                                dataset: { consoleAction: "confirm-revoke-node", nodeId: node.id },
                              },
                              asyncLabelEl(revokingThis ? "Revoking..." : "Confirm revoke", revokingThis)
                            ),
                            el("button", {
                              className: "button small",
                              text: "Cancel",
                              attrs: { type: "button" },
                              dataset: { consoleAction: "cancel-revoke-node" },
                            }),
                          ]
                        : el(
                            "button",
                            {
                              className: "button small danger",
                              attrs: { type: "button", disabled: Boolean(consoleState.revokingNodeId) },
                              dataset: { consoleAction: "ask-revoke-node", nodeId: node.id },
                            },
                            icon("trash", { size: 14 }),
                            el("span", { text: "Revoke" })
                          )
                    )
                  : el("p", {
                      className: "field-hint",
                      text: `Revoked ${formatTimestamp(node.revoked_at)}. Revoked nodes cannot reconnect.`,
                    })
              );
            })
          ),
        ];

  /* Side-by-side 1-command BYO tunnels right beside HansOn Relay. */
  const tunnelsSection = el(
    "section",
    { className: "stack", attrs: { "aria-labelledby": "tunnels-heading" } },
    el(
      "div",
      { className: "portal-section-copy" },
      el("h2", { id: "tunnels-heading", text: "Transport & 1-Command Tunnels" }),
      el("p", {
        text: "Use HansOn Relay for zero-config remote access, or bring your own tunnel with zero relay caps.",
      })
    ),
    el(
      "div",
      { className: "portal-tunnel-grid" },
      BYO_TUNNEL_PRESETS.map((preset) =>
        el(
          "div",
          { className: preset.featured ? "portal-tunnel-card is-featured" : "portal-tunnel-card" },
          el(
            "div",
            { className: "portal-tunnel-head" },
            el("strong", { text: preset.label }),
            badgeEl(preset.badge, preset.featured ? "good" : "")
          ),
          el("p", { className: "field-hint", text: preset.summary }),
          el(
            "div",
            { className: "portal-tunnel-cmd" },
            el("code", { text: preset.command }),
            el(
              "button",
              {
                className: "button small",
                attrs: { type: "button" },
                dataset: { copyLabel: "Copy" },
                on: {
                  click: (event) => {
                    const btn = event.currentTarget;
                    if (btn instanceof HTMLButtonElement) {
                      void copyText(preset.command, btn);
                    }
                  },
                },
              },
              icon("copy", { size: 13 }),
              el("span", { text: "Copy" })
            )
          )
        )
      )
    )
  );

  /* Collapsible manual token mint form (keeps the primary view clean). */
  const manualPairDisclosure = el(
    "details",
    { className: "console-diagnostics" },
    el(
      "summary",
      null,
      el("span", { className: "console-diagnostics-title" }, icon("key", { size: 15 }), el("span", { text: "Issue manual pairing token" })),
      icon("chevronRight", { size: 15, className: "console-diagnostics-chevron" })
    ),
    el(
      "div",
      { className: "console-diagnostics-body" },
      el(
        "form",
        { className: "console-form", dataset: { consoleForm: "pair-node" } },
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Node ID", attrs: { for: "pair-node-id" } }),
            el("input", {
              id: "pair-node-id",
              className: "well-inset",
              attrs: {
                name: "nodeId",
                type: "text",
                placeholder: "workstation-main",
                pattern: "^[a-z0-9][a-z0-9_\\-]{0,63}$",
                required: true,
              },
            })
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "Display name", attrs: { for: "pair-node-name" } }),
            el("input", {
              id: "pair-node-name",
              className: "well-inset",
              attrs: { name: "name", type: "text", placeholder: "Work Laptop", required: true },
            })
          )
        ),
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Platform", attrs: { for: "pair-node-platform" } }),
            el(
              "select",
              { id: "pair-node-platform", className: "well-inset", attrs: { name: "platform" } },
              el("option", { text: "Windows", attrs: { value: "windows" } }),
              el("option", { text: "macOS", attrs: { value: "macos" } }),
              el("option", { text: "Linux", attrs: { value: "linux" } }),
              el("option", { text: "Other", attrs: { value: "unknown" } })
            )
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "TTL (hours)", attrs: { for: "pair-node-ttl" } }),
            el("input", {
              id: "pair-node-ttl",
              className: "well-inset",
              attrs: { name: "ttlHours", type: "number", min: 1, max: 8760, value: 720, required: true },
            })
          )
        ),
        el(
          "div",
          { className: "actions" },
          el(
            "button",
            { className: "button primary small", attrs: { type: "submit", disabled: consoleState.pairBusy } },
            icon("key", { size: 14 }),
            asyncLabelEl(consoleState.pairBusy ? "Issuing..." : "Issue pairing token", consoleState.pairBusy)
          )
        )
      )
    )
  );

  return el(
    "div",
    { className: "portal-pillar", dataset: { scEnter: "true" } },
    el(
      "div",
      { className: "portal-section-head" },
      el(
        "div",
        { className: "portal-section-copy" },
        el("h2", { text: "Nodes & Tunnels" }),
        el("p", { text: "Paired workstations, active transports, and 1-command BYO tunnel presets." })
      )
    ),
    ...nodeCards,
    tunnelsSection,
    manualPairDisclosure
  );
}

/* -------------------------------------------------------------------------- */
/* Pillar 3: AI Clients & Tokens                                              */
/* -------------------------------------------------------------------------- */

function buildAiClientsPillar() {
  const nowMs = Date.now();
  const activeTokens = consoleState.oauthTokens.filter((tok) => !tok.revoked_at);

  const universalUrlCard = el(
    "section",
    { className: "panel oauth-url-card", attrs: { "aria-labelledby": "console-mcp-url-heading" } },
    el(
      "div",
      { className: "oauth-url-head" },
      el(
        "div",
        null,
        el("h2", { id: "console-mcp-url-heading", text: "Universal MCP OAuth URL" }),
        el("p", {
          className: "muted",
          text: "Paste into Executor, Claude, Cursor, Codex, or Gemini for 1-click OAuth 2.1 + PKCE.",
        })
      ),
      el(
        "button",
        {
          className: "button small primary",
          attrs: { type: "button" },
          dataset: { consoleCopy: "universalMcpUrl", copyLabel: "Copy URL" },
        },
        icon("copy", { size: 14 }),
        el("span", { text: "Copy URL" })
      )
    ),
    el("pre", { className: "oauth-url-code" }, el("code", { text: RELAY_MCP_URL }))
  );

  /* Render connected OAuth clients + ready-to-connect visual cards for major AI clients. */
  const clientCards = [];
  const seenClientNames = new Set();

  for (const tok of consoleState.oauthTokens) {
    const displayName = tok.client_name || "MCP Client";
    seenClientNames.add(displayName.toLowerCase());
    const isRevoked = Boolean(tok.revoked_at);
    const expiresMs = tok.expires_at ? Date.parse(tok.expires_at) : Number.NaN;
    const isExpired = !isRevoked && Number.isFinite(expiresMs) && expiresMs <= nowMs;
    const statusLabel = isRevoked ? "Revoked" : isExpired ? "Expired" : "Connected";
    const statusTone = isRevoked ? "danger" : isExpired ? "warn" : "good";
    const clientKey = tok.mcp_client_id || tok.id;
    const currentScope = consoleState.clientScopes[clientKey] || "some";
    const busy = consoleState.revokingOAuthTokenId === tok.id;

    clientCards.push(
      el(
        "article",
        { className: "portal-client-card" },
        el(
          "div",
          { className: "node-head" },
          el(
            "div",
            { className: "node-title-stack" },
            clientBadge(displayName),
            tok.mcp_client_id ? el("code", { className: "muted", text: tok.mcp_client_id }) : null
          ),
          badgeEl(statusLabel, statusTone)
        ),
        el(
          "div",
          { className: "node-meta" },
          el("span", { text: `Node: ${tok.node_id}` }),
          el("span", { text: `Token: ${tok.token_prefix || "hsn_oat_"}` }),
          el("span", { text: `Connected: ${formatTimestamp(tok.created_at)}` })
        ),
        !isRevoked
          ? el(
              "div",
              { className: "portal-client-scope" },
              el("span", { className: "portal-scope-label", text: "Origin access scope" }),
              el(
                "div",
                { className: "segmented", attrs: { role: "group", "aria-label": `Scope for ${displayName}` } },
                [
                  ["none", "None"],
                  ["some", "Some"],
                  ["all_non_protected", "All non-protected"],
                ].map(([val, label]) =>
                  el("button", {
                    text: label,
                    attrs: { type: "button", "aria-pressed": currentScope === val ? "true" : "false" },
                    dataset: { consoleAction: "set-client-scope", clientKey, scopeValue: val },
                  })
                )
              )
            )
          : null,
        !isRevoked
          ? el(
              "div",
              { className: "actions" },
              el(
                "button",
                {
                  className: "button small danger",
                  attrs: { type: "button", disabled: Boolean(consoleState.revokingOAuthTokenId) },
                  dataset: {
                    consoleAction: "revoke-oauth-token",
                    tokenId: tok.id,
                    clientName: displayName,
                  },
                },
                asyncLabelEl(busy ? "Revoking..." : "Revoke access", busy)
              )
            )
          : null
      )
    );
  }

  for (const presetName of FEATURED_AI_CLIENTS) {
    if (seenClientNames.has(presetName.toLowerCase())) {
      continue;
    }
    const clientKey = presetName.toLowerCase();
    const currentScope = consoleState.clientScopes[clientKey] || "none";
    clientCards.push(
      el(
        "article",
        { className: "portal-client-card" },
        el(
          "div",
          { className: "node-head" },
          clientBadge(presetName),
          badgeEl("Ready", "")
        ),
        el("p", {
          className: "field-hint",
          text: `Add ${RELAY_MCP_URL} in ${presetName} to connect via OAuth 2.1.`,
        }),
        el(
          "div",
          { className: "portal-client-scope" },
          el("span", { className: "portal-scope-label", text: "Default scope" }),
          el(
            "div",
            { className: "segmented", attrs: { role: "group", "aria-label": `Default scope for ${presetName}` } },
            [
              ["none", "None"],
              ["some", "Some"],
              ["all_non_protected", "All non-protected"],
            ].map(([val, label]) =>
              el("button", {
                text: label,
                attrs: { type: "button", "aria-pressed": currentScope === val ? "true" : "false" },
                dataset: { consoleAction: "set-client-scope", clientKey, scopeValue: val },
              })
            )
          )
        )
      )
    );
  }

  return el(
    "div",
    { className: "portal-pillar", dataset: { scEnter: "true" } },
    el(
      "div",
      { className: "portal-section-head" },
      el(
        "div",
        { className: "portal-section-copy" },
        el("h2", { text: "AI Clients & Tokens" }),
        el("p", {
          text: `${activeTokens.length} active OAuth connection${activeTokens.length === 1 ? "" : "s"}. New clients start with zero site grants.`,
        })
      )
    ),
    universalUrlCard,
    el("div", { className: "portal-client-grid" }, clientCards)
  );
}

/* -------------------------------------------------------------------------- */
/* Pillar 4: Live Activity, Pending Approvals & Policy Rules                  */
/* -------------------------------------------------------------------------- */

function buildActivityAndApprovalsPillar() {
  const clientLabels = buildClientLabelMap();
  const activePolicies = consoleState.policies.filter((p) => !p.revoked_at);

  const approvalsSection = panelEl("Pending write approvals", [
    consoleState.approvals.length === 0
      ? el("p", {
          className: "muted",
          text: "No pending write approvals. Approval-gated interact calls appear here for 1-click sign-off.",
        })
      : el(
          "div",
          { className: "approval-list" },
          consoleState.approvals.map((req) => {
            const busy = consoleState.decidingApprovalId === req.id;
            return el(
              "article",
              { className: "approval-card" },
              el(
                "div",
                { className: "node-head" },
                el("strong", { text: `${req.action_type}: ${req.target_summary}` }),
                el("div", { className: "actions" }, domainBadge(req.origin), badgeEl("Pending", "warn", "lock"))
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", { text: `Node: ${req.node_id}` }),
                el("span", { text: `Profile: ${req.profile_id}` }),
                el("span", { text: `Expires: ${formatTimestamp(req.expires_at)}` })
              ),
              el(
                "div",
                { className: "actions" },
                el(
                  "button",
                  {
                    className: "button small primary",
                    attrs: { type: "button", disabled: Boolean(consoleState.decidingApprovalId) },
                    dataset: { consoleAction: "decide-approval", approvalId: req.id, decision: "approved" },
                  },
                  icon("check", { size: 14 }),
                  asyncLabelEl(busy ? "Saving..." : "Approve once", busy)
                ),
                el(
                  "button",
                  {
                    className: "button small danger",
                    attrs: { type: "button", disabled: Boolean(consoleState.decidingApprovalId) },
                    dataset: { consoleAction: "decide-approval", approvalId: req.id, decision: "denied" },
                  },
                  asyncLabelEl(busy ? "Saving..." : "Deny", busy)
                )
              )
            );
          })
        ),
  ]);

  const blockedSection =
    consoleState.blockedOrigins.length > 0
      ? panelEl("Blocked companion origins", [
          el(
            "div",
            { className: "approval-list" },
            consoleState.blockedOrigins.map((row) => {
              const key = `${row.node_id}|${row.client_id}|${row.profile_id}|${row.origin}`;
              const busy = consoleState.allowingBlockedKey === key;
              return el(
                "article",
                { className: "approval-card" },
                el(
                  "div",
                  { className: "node-head" },
                  domainBadge(row.origin),
                  badgeEl(`${Number(row.hit_count) || 1} blocked`, "warn", "shield")
                ),
                el(
                  "div",
                  { className: "actions" },
                  el(
                    "button",
                    {
                      className: "button small primary",
                      attrs: { type: "button", disabled: Boolean(consoleState.allowingBlockedKey) },
                      dataset: {
                        consoleAction: "allow-blocked-origin",
                        nodeId: row.node_id,
                        clientId: row.client_id,
                        profileId: row.profile_id,
                        origin: row.origin,
                      },
                    },
                    icon("check", { size: 14 }),
                    asyncLabelEl(busy ? "Allowing..." : "Allow read-only", busy)
                  )
                )
              );
            })
          ),
        ])
      : null;

  /* Compact Auto / Ask / Block write policy controls. */
  const policyRulesPanel = panelEl("Write policy rules", [
    activePolicies.length === 0
      ? el("p", { className: "muted", text: "No active site grants yet." })
      : el(
          "div",
          { className: "portal-policy-list" },
          activePolicies.map((pol) => {
            const busy = consoleState.updatingPolicyId === pol.id;
            const clientName = clientLabels.get(pol.client_id) || pol.client_id;
            return el(
              "div",
              { className: "portal-policy-row" },
              el(
                "div",
                { className: "portal-policy-origin" },
                domainBadge(pol.origin),
                el("span", { className: "field-hint mono", text: `${pol.profile_id} · ${clientName}` })
              ),
              el(
                "div",
                { className: "segmented", attrs: { role: "group", "aria-label": `Write rule for ${pol.origin}` } },
                [
                  ["allow", "Auto"],
                  ["approve", "Ask"],
                  ["deny", "Block"],
                ].map(([mode, label]) =>
                  el("button", {
                    text: label,
                    attrs: {
                      type: "button",
                      disabled: busy,
                      "aria-pressed": pol.interact_mode === mode ? "true" : "false",
                    },
                    dataset: { consoleAction: "set-policy-mode", policyId: pol.id, interactMode: mode },
                  })
                )
              )
            );
          })
        ),
  ]);

  /* Real-time metadata audit feed (origin + decision + reason code only). */
  const auditPanel = panelEl("Recent activity feed", [
    consoleState.auditEvents.length === 0
      ? el("p", {
          className: "muted",
          text: "No synced metadata audit events yet. Decisions appear here without cookies or page bodies.",
        })
      : el(
          "div",
          { className: "portal-audit-list" },
          consoleState.auditEvents.map((ev) => {
            const tone =
              ev.decision === "allow" ? "good" : ev.decision === "deny" ? "warn" : "danger";
            return el(
              "div",
              { className: "portal-audit-row" },
              badgeEl(ev.decision || "event", tone),
              el(
                "div",
                { className: "portal-audit-detail" },
                el("strong", { text: `${ev.action || "tool"} · ${ev.origin || ev.node_id}` }),
                el("span", { className: "field-hint mono", text: ev.reason_code || "OK" })
              ),
              el("span", { className: "portal-audit-time", text: formatTimestamp(ev.ts) })
            );
          })
        ),
  ]);

  return el(
    "div",
    { className: "portal-pillar", dataset: { scEnter: "true" } },
    el(
      "div",
      { className: "portal-section-head" },
      el(
        "div",
        { className: "portal-section-copy" },
        el("h2", { text: "Live Activity & Approvals" }),
        el("p", { text: "1-click write approvals, Auto / Ask / Block rules, and metadata-only audit events." })
      )
    ),
    approvalsSection,
    blockedSection,
    el("div", { className: "portal-activity-grid" }, policyRulesPanel, auditPanel)
  );
}

/* -------------------------------------------------------------------------- */
/* Pillar 5: Usage & Billing                                                  */
/* -------------------------------------------------------------------------- */

function buildUsageAndBillingPillar() {
  const acct = consoleState.account || {};
  const planTier = acct.plan_tier || "free";
  const isPaid = planTier !== "free";
  const callsUsed = Number(acct.monthly_relay_calls_used || 0);
  const callsCap = Number(acct.monthly_relay_call_cap ?? 1000);
  const maxNodes = Number(acct.max_active_nodes ?? 1);
  const maxProfiles = Number(acct.max_profiles_per_node ?? 2);
  const activeNodeCount = consoleState.nodes.filter((n) => n.status !== "revoked").length;
  const pct = callsCap > 0 ? Math.min(100, Math.round((callsUsed / callsCap) * 100)) : 0;
  const meterTone = pct >= 90 ? "danger" : pct >= 70 ? "warn" : "";

  const meterFill = el("span", {
    className: "portal-meter-fill",
    dataset: { tone: meterTone },
  });
  meterFill.style.setProperty("--meter-pct", `${isPaid ? 12 : pct}%`);

  const statsGrid = el(
    "div",
    { className: "portal-usage-grid" },
    el(
      "div",
      { className: "portal-stat-card" },
      el("span", { className: "portal-stat-label", text: "Monthly relay calls" }),
      el("span", {
        className: "portal-stat-value",
        text: isPaid ? `${callsUsed.toLocaleString()} / High` : `${callsUsed.toLocaleString()} / ${callsCap.toLocaleString()}`,
      }),
      el("div", { className: "portal-meter-track" }, meterFill),
      el("span", {
        className: "field-hint",
        text: isPaid ? "HansOn Relay active" : "Resets on the 1st of each UTC month",
      })
    ),
    el(
      "div",
      { className: "portal-stat-card" },
      el("span", { className: "portal-stat-label", text: "Active paired nodes" }),
      el("span", {
        className: "portal-stat-value",
        text: isPaid ? `${activeNodeCount} / Multi` : `${activeNodeCount} / ${maxNodes}`,
      }),
      el("span", { className: "field-hint", text: "Local & BYO tunnels are always unlimited." })
    ),
    el(
      "div",
      { className: "portal-stat-card" },
      el("span", { className: "portal-stat-label", text: "Current plan" }),
      el("span", {
        className: "portal-stat-value",
        text: isPaid ? "HansOn Relay" : "Free Core",
      }),
      el("span", {
        className: "field-hint",
        text: isPaid ? "Multi-node managed relay + 30d audits" : `Up to ${maxProfiles} profiles/node on Free Relay`,
      })
    )
  );

  const plansGrid = el(
    "div",
    { className: "portal-plans-grid" },
    el(
      "article",
      { className: "portal-plan-card" },
      el("div", { className: "node-head" }, el("h3", { text: "Free Core + BYO Tunnels" }), badgeEl(isPaid ? "Included" : "Active", "good")),
      el("p", { className: "muted", text: "$0 forever locally. Unlimited Tailscale, Cloudflare Tunnel, ngrok, or custom HTTPS URLs." }),
      el(
        "ul",
        { className: "portal-plan-list" },
        el("li", null, icon("check", { size: 14 }), "Capped Free Relay: 1 node, 1-2 profiles, 1,000 calls/mo"),
        el("li", null, icon("check", { size: 14 }), "2 MiB control-plane payload, 30s timeout"),
        el("li", null, icon("check", { size: 14 }), "1-command BYO tunnels with zero relay caps")
      ),
      el("button", {
        className: "button small",
        text: "View BYO tunnel commands",
        attrs: { type: "button" },
        dataset: { portalTab: "nodes" },
      })
    ),
    el(
      "article",
      { className: "portal-plan-card is-relay" },
      el("div", { className: "node-head" }, el("h3", { text: "HansOn Relay" }), badgeEl("$15/mo", "good")),
      el("p", { className: "muted", text: "Zero-retention managed edge relay across multiple workstations with higher limits." }),
      el(
        "ul",
        { className: "portal-plan-list" },
        el("li", null, icon("check", { size: 14 }), "Multi-node managed relay + unlimited profiles"),
        el("li", null, icon("check", { size: 14 }), "High-throughput calls, 16 MiB payloads, remote approvals"),
        el("li", null, icon("check", { size: 14 }), "30-day metadata audit history, zero payload retention")
      ),
      isPaid
        ? badgeEl("Plan active", "good", "checkCircle")
        : actionLink("pricing", "Get HansOn Relay", "primary small", { iconName: "zap" })
    )
  );

  return el(
    "div",
    { className: "portal-pillar", dataset: { scEnter: "true" } },
    el(
      "div",
      { className: "portal-section-head" },
      el(
        "div",
        { className: "portal-section-copy" },
        el("h2", { text: "Usage & Billing" }),
        el("p", { text: "Live Free Relay usage meter and transparent switch between BYO tunnels and HansOn Relay." })
      )
    ),
    statsGrid,
    plansGrid
  );
}

/* -------------------------------------------------------------------------- */
/* Bottom Collapsible Disclosures: Data & Privacy + Diagnostics               */
/* -------------------------------------------------------------------------- */

function buildPrivacyDisclosure() {
  return el(
    "details",
    { className: "console-diagnostics", id: "console-privacy", attrs: { open: consoleState.confirmPurge || Boolean(consoleState.exportSummary) } },
    el(
      "summary",
      null,
      el("span", { className: "console-diagnostics-title" }, icon("shield", { size: 15 }), el("span", { text: "Data & Privacy (Export or Purge)" })),
      icon("chevronRight", { size: 15, className: "console-diagnostics-chevron" })
    ),
    el(
      "div",
      { className: "console-diagnostics-body" },
      el("p", {
        className: "muted",
        text: "Control-plane rows store operator metadata, canonical origins, and bounded audits only. Pairing token hashes are excluded from exports.",
      }),
      consoleState.exportSummary ? noticeEl(consoleState.exportSummary, "good", "status") : null,
      el(
        "div",
        { className: "actions" },
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button", disabled: consoleState.exportBusy },
            dataset: { consoleAction: "privacy-export" },
          },
          icon("download", { size: 14 }),
          asyncLabelEl(consoleState.exportBusy ? "Exporting..." : "Export JSON", consoleState.exportBusy)
        ),
        consoleState.confirmPurge
          ? [
              el(
                "button",
                {
                  className: "button small danger",
                  attrs: { type: "button", disabled: consoleState.purgeBusy },
                  dataset: { consoleAction: "confirm-privacy-purge" },
                },
                asyncLabelEl(consoleState.purgeBusy ? "Purging..." : "Confirm permanent purge", consoleState.purgeBusy)
              ),
              el("button", {
                className: "button small",
                text: "Cancel",
                attrs: { type: "button", disabled: consoleState.purgeBusy },
                dataset: { consoleAction: "cancel-privacy-purge" },
              }),
            ]
          : el(
              "button",
              {
                className: "button small danger",
                attrs: { type: "button" },
                dataset: { consoleAction: "ask-privacy-purge" },
              },
              icon("trash", { size: 14 }),
              el("span", { text: "Purge control data" })
            )
      ),
      consoleState.confirmPurge
        ? noticeEl(
            "This permanently deletes all paired nodes, synced profiles, cloud policies, pending approvals, and audit rows. Local browser profiles stay untouched.",
            "warn",
            "alert"
          )
        : null
    )
  );
}

function buildDiagnosticsDisclosure({ compact = false, includeEnvSwitcher = false } = {}) {
  const cfg = getActiveEnvConfig();
  const rh = consoleState.relayHealth;
  const checkingRelay = rh.status === "checking";
  const showQaSwitcher = includeEnvSwitcher && shouldShowQaEnvSwitcher(consoleState.env);

  return el(
    "details",
    {
      className: compact ? "console-diagnostics console-diagnostics-compact" : "console-diagnostics",
      id: "console-diagnostics",
      attrs: { open: Boolean(consoleState.diagnosticsMessage) || !cfg.publishableKey },
    },
    el(
      "summary",
      null,
      el("span", { className: "console-diagnostics-title" }, icon("sliders", { size: 15 }), el("span", { text: "Diagnostics & endpoints" })),
      icon("chevronRight", { size: 15, className: "console-diagnostics-chevron" })
    ),
    el(
      "div",
      { className: "console-diagnostics-body" },
      showQaSwitcher
        ? el(
            "div",
            { className: "console-status-group" },
            el("span", { className: "console-status-label", text: "Environment" }),
            segmentedEl(
              "Control plane environment",
              [
                ["prod", "Production"],
                ["qa", "QA"],
              ],
              consoleState.env,
              "consoleEnv"
            )
          )
        : null,
      factsEl([
        ["Environment", `${cfg.label} (${cfg.env})`],
        ["Supabase project", el("code", { text: cfg.url })],
        ["Relay endpoint", el("code", { text: RELAY_BASE_URL })],
        ["Relay check", rh.detail ? `${rh.label} (${rh.detail})` : rh.label],
        [
          "Publishable key",
          cfg.hasSessionOverride
            ? "Custom sessionStorage override active"
            : cfg.hasBuiltInKey
              ? "Built-in publishable key active"
              : "Not configured",
        ],
      ]),
      el(
        "div",
        { className: "actions" },
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button", disabled: checkingRelay },
            dataset: { consoleAction: "check-relay" },
          },
          icon("refresh", { size: 14 }),
          asyncLabelEl(checkingRelay ? "Checking relay..." : "Check relay health", checkingRelay)
        ),
        textLink(RELAY_HEALTH_URL, "Relay /health")
      ),
      consoleState.diagnosticsMessage
        ? noticeEl(consoleState.diagnosticsMessage, consoleState.diagnosticsTone, "status")
        : null,
      el(
        "form",
        { className: "console-form", dataset: { consoleForm: "pubkey-override" } },
        el(
          "div",
          { className: "field" },
          el("label", {
            text: `Custom Supabase publishable key (${cfg.label}, optional)`,
            attrs: { for: "diag-pubkey" },
          }),
          el("input", {
            id: "diag-pubkey",
            className: "well-inset",
            attrs: {
              name: "publishableKey",
              type: "password",
              autocomplete: "off",
              placeholder: "sb_publishable_... or anon JWT",
              value: cfg.hasSessionOverride ? cfg.publishableKey : "",
            },
          })
        ),
        el(
          "div",
          { className: "actions" },
          el("button", { className: "button small", text: "Save key for tab", attrs: { type: "submit" } }),
          cfg.hasSessionOverride
            ? el("button", {
                className: "button small ghost",
                text: "Use default key",
                attrs: { type: "button" },
                dataset: { consoleAction: "clear-pubkey" },
              })
            : null
        )
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* Control Portal Entry View (#console / /console)                            */
/* -------------------------------------------------------------------------- */

function buildPortalTabsBar() {
  const pendingCount = consoleState.approvals.length + consoleState.blockedOrigins.length;
  const tabs = [
    { key: "sites", label: "Sites & Profiles", icon: "folderLock" },
    { key: "nodes", label: "Nodes & Tunnels", icon: "server", count: consoleState.nodes.filter((n) => n.status !== "revoked").length },
    { key: "clients", label: "AI Clients", icon: "cpu" },
    { key: "activity", label: "Activity & Approvals", icon: "bell", count: pendingCount, warn: pendingCount > 0 },
    { key: "billing", label: "Usage & Billing", icon: "gauge" },
  ];

  return el(
    "nav",
    { className: "portal-tabs", attrs: { role: "tablist", "aria-label": "Control Portal sections" } },
    tabs.map((tab) =>
      el(
        "button",
        {
          className: "portal-tab-btn",
          attrs: {
            type: "button",
            role: "tab",
            "aria-selected": consoleState.activeTab === tab.key ? "true" : "false",
          },
          dataset: { portalTab: tab.key },
        },
        icon(tab.icon, { size: 15 }),
        el("span", { text: tab.label }),
        typeof tab.count === "number" && tab.count > 0
          ? el("span", {
              className: tab.warn ? "portal-tab-count warn" : "portal-tab-count",
              text: String(tab.count),
            })
          : null
      )
    )
  );
}

function buildConsoleSignedInView(cliParams) {
  const activePillar =
    consoleState.activeTab === "nodes"
      ? buildNodesAndTunnelsPillar()
      : consoleState.activeTab === "clients"
        ? buildAiClientsPillar()
        : consoleState.activeTab === "activity"
          ? buildActivityAndApprovalsPillar()
          : consoleState.activeTab === "billing"
            ? buildUsageAndBillingPillar()
            : buildSitesAndProfilesPillar();

  return el(
    "div",
    { className: "stack" },
    buildCliPairingCard(cliParams),
    consoleState.account?.nodes_paused
      ? noticeEl(
          "Global Pause is active. All remote MCP traffic is paused until you click Resume All Nodes above.",
          "warn",
          "alert"
        )
      : null,
    consoleState.notice ? noticeEl(consoleState.notice, consoleState.noticeTone, "status") : null,
    consoleState.dataError ? noticeEl(consoleState.dataError, "danger", "alert") : null,
    consoleState.activePairingReveal ? buildOneTimeTokenReveal(consoleState.activePairingReveal) : null,
    buildPortalTabsBar(),
    activePillar
  );
}

export function buildConsoleView() {
  const cliParams = parseCliPairingParams();
  if (!consoleState.session) {
    const signedOutBanner = cliParams
      ? cliParams.valid
        ? noticeEl(
            `Local CLI pairing requested (127.0.0.1:${cliParams.port}). Sign in below to connect your workstation.`,
            "good",
            "status"
          )
        : noticeEl(cliParams.error, "danger", "alert")
      : null;

    return el(
      "div",
      { className: "console-page" },
      signedOutBanner,
      el(
        "div",
        { className: "signin-shell" },
        buildSignInCard({ headingText: "Sign in to Control Portal" }),
        buildDiagnosticsDisclosure({ compact: true, includeEnvSwitcher: true })
      )
    );
  }

  return el(
    "div",
    { className: "console-page" },
    el(
      "header",
      { className: "console-head", dataset: { scEnter: "true" } },
      el(
        "div",
        { className: "console-head-copy" },
        el("h1", { text: "Control Portal" }),
        el("p", {
          className: "lede",
          text: "Manage connected sites, paired workstations, AI clients, and write approvals.",
        })
      ),
      el("span", { className: "console-account-email", text: consoleState.session.user.email })
    ),
    buildStatusBar({ showKillSwitch: true }),
    buildConsoleSignedInView(cliParams),
    el("div", { className: "portal-utility-stack" }, buildPrivacyDisclosure(), buildDiagnosticsDisclosure())
  );
}

/* -------------------------------------------------------------------------- */
/* OAuth 2.1 + PKCE Consent View (#oauth / /oauth)                            */
/* -------------------------------------------------------------------------- */

export function buildOAuthView() {
  const oauthParams = parseOAuthRequestParams();

  if (!oauthParams.valid) {
    return el(
      "div",
      { className: "console-page" },
      el(
        "header",
        { className: "console-head", dataset: { scEnter: "true" } },
        el(
          "div",
          { className: "console-head-copy" },
          el("h1", { text: "Authorize MCP Client" }),
          el("p", {
            className: "lede",
            text: "Start connection from your MCP client (Executor, Claude, Cursor, or Codex) using https://relay.hansonhub.dev/mcp.",
          })
        )
      ),
      panelEl(
        "Restart from your MCP client",
        [
          el("p", {
            className: "muted",
            text: "This authorization link is incomplete or expired. Open your Control Portal to manage paired nodes, or follow Quick Start to reconnect.",
          }),
          el(
            "div",
            { className: "actions" },
            actionLink("console", "Open Control Portal", "primary", { iconName: "server" }),
            actionLink("docs", "Quick start", "", { iconName: "terminal" })
          ),
          el(
            "div",
            { className: "oauth-tech-detail" },
            el("span", { className: "oauth-tech-label", text: "Validation detail" }),
            noticeEl(oauthParams.error, "warn", "alert")
          ),
        ],
        "oauth-consent-card glass-surface"
      ),
      el(
        "div",
        { className: "portal-utility-stack" },
        buildDiagnosticsDisclosure({ includeEnvSwitcher: true })
      )
    );
  }

  if (!consoleState.session) {
    return el(
      "div",
      { className: "console-page" },
      el(
        "header",
        { className: "console-head", dataset: { scEnter: "true" } },
        el(
          "div",
          { className: "console-head-copy" },
          el("h1", { text: "Authorize MCP Client" }),
          el("p", {
            className: "lede",
            text: "Sign in to select a paired workstation for this OAuth 2.1 request.",
          })
        )
      ),
      el(
        "div",
        { className: "oauth-auth-split" },
        panelEl(
          "Requesting client",
          [
            el("p", {
              className: "muted",
              text: "Your OAuth parameters are preserved while you sign in.",
            }),
            factsEl([
              ["Client", clientBadge(oauthParams.suggestedClientName)],
              ["Client ID", el("code", { text: oauthParams.clientId })],
              ["Redirect URI", el("code", { text: oauthParams.redirectUri })],
              ["Scope", el("code", { text: oauthParams.scope })],
              ["PKCE", badgeEl("S256 verified", "good", "shield")],
            ]),
          ],
          "oauth-consent-card glass-surface"
        ),
        buildSignInCard({ compact: true, headingText: "Sign in to authorize" })
      ),
      el(
        "div",
        { className: "portal-utility-stack" },
        buildDiagnosticsDisclosure({ includeEnvSwitcher: true })
      )
    );
  }

  const bodyChildren = [];

  const activeNodes = consoleState.nodes
    .filter((node) => node.status !== "revoked")
    .sort((a, b) => {
      if (a.status === "online" && b.status !== "online") return -1;
      if (b.status === "online" && a.status !== "online") return 1;
      return String(a.id).localeCompare(String(b.id));
    });

  if (consoleState.loadingData && consoleState.nodes.length === 0) {
    bodyChildren.push(
      panelEl(
        "Loading paired nodes",
        [el("p", { className: "muted" }, asyncLabelEl("Fetching your active paired nodes...", true))],
        "oauth-consent-card glass-surface"
      )
    );
  } else if (consoleState.dataError) {
    bodyChildren.push(
      panelEl(
        "Could not load nodes",
        [
          noticeEl(consoleState.dataError, "danger", "alert"),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button small primary",
              text: "Retry",
              attrs: { type: "button" },
              dataset: { consoleAction: "refresh-console" },
            }),
            el("button", {
              className: "button small",
              text: "Cancel",
              attrs: { type: "button" },
              dataset: { consoleAction: "oauth-cancel" },
            })
          ),
        ],
        "oauth-consent-card glass-surface"
      )
    );
  } else if (activeNodes.length === 0) {
    bodyChildren.push(
      panelEl(
        "No paired nodes available",
        [
          el("p", {
            className: "muted",
            text: "Pair a local computer first by running hansonhub login in your terminal, then refresh.",
          }),
          terminalEl(CLI_LOGIN_COMMAND, "Pair your computer"),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button small primary",
              text: "Refresh nodes",
              attrs: { type: "button" },
              dataset: { consoleAction: "refresh-console" },
            }),
            actionLink("console", "Open Portal"),
            el("button", {
              className: "button small danger",
              text: "Cancel",
              attrs: { type: "button" },
              dataset: { consoleAction: "oauth-cancel" },
            })
          ),
        ],
        "oauth-consent-card glass-surface"
      )
    );
  } else {
    bodyChildren.push(
      panelEl(
        "Connect MCP client to a node",
        [
          factsEl([
            ["Client ID", el("code", { text: oauthParams.clientId })],
            ["Redirect URI", el("code", { text: oauthParams.redirectUri })],
            ["Scope", el("code", { text: oauthParams.scope })],
            ["PKCE", badgeEl("S256 verified", "good", "shield")],
          ]),
          noticeEl(
            "New MCP clients start with zero site grants until you approve exact origins on your node or in the Control Portal.",
            "warn",
            "status"
          ),
          consoleState.oauthError ? noticeEl(consoleState.oauthError, "danger", "alert") : null,
          el(
            "form",
            { className: "console-form", dataset: { consoleForm: "oauth-consent" } },
            el(
              "div",
              { className: "field-row" },
              el(
                "div",
                { className: "field" },
                el("label", { text: "Target node", attrs: { for: "oauth-node-id" } }),
                el(
                  "select",
                  { id: "oauth-node-id", className: "well-inset", attrs: { name: "nodeId", required: true } },
                  activeNodes.map((node) =>
                    el("option", {
                      text: `${node.name || node.id} (${node.id}) [${node.status || "offline"}]`,
                      attrs: { value: node.id },
                    })
                  )
                )
              ),
              el(
                "div",
                { className: "field" },
                el("label", { text: "Client label", attrs: { for: "oauth-client-name" } }),
                el("input", {
                  id: "oauth-client-name",
                  className: "well-inset",
                  attrs: {
                    name: "clientName",
                    type: "text",
                    maxlength: 80,
                    value: oauthParams.suggestedClientName,
                    required: true,
                  },
                })
              )
            ),
            el(
              "div",
              { className: "actions" },
              el(
                "button",
                {
                  className: "button primary",
                  attrs: { type: "submit", disabled: consoleState.oauthBusy },
                },
                icon("check", { size: 15 }),
                asyncLabelEl(consoleState.oauthBusy ? "Authorizing..." : "Authorize", consoleState.oauthBusy)
              ),
              el("button", {
                className: "button danger",
                text: "Cancel",
                attrs: { type: "button", disabled: consoleState.oauthBusy },
                dataset: { consoleAction: "oauth-cancel" },
              })
            )
          ),
        ],
        "oauth-consent-card glass-surface"
      )
    );
  }

  return el(
    "div",
    { className: "console-page" },
    el(
      "header",
      { className: "console-head", dataset: { scEnter: "true" } },
      el(
        "div",
        { className: "console-head-copy" },
        el("h1", { text: "Authorize MCP Client" }),
        el("p", {
          className: "lede",
          text: "Choose which paired HansOnHub node this MCP client can access.",
        })
      )
    ),
    ...bodyChildren,
    el(
      "div",
      { className: "portal-utility-stack" },
      buildDiagnosticsDisclosure({ includeEnvSwitcher: true })
    )
  );
}
