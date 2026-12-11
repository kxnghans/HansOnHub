/*
 * DOM view builders for the Form-First Hosted Beta Console (#console) and
 * OAuth 2.1 + PKCE Consent page (#oauth). Uses safe createElement helpers and
 * centralized SVG icons only (no raw HTML injection or inline styles).
 */

import {
  actionLink,
  badgeEl,
  el,
  factsEl,
  formatTimestamp,
  panelEl,
  segmentedEl,
  terminalEl,
  textLink,
} from "../dom.js";
import { browserBadge, clientBadge, domainBadge, icon } from "../icons.js";
import {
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
    tone === "danger"
      ? "alertTriangle"
      : tone === "warn"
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

/* Slim 1-row operational status bar: Prod/QA switcher, live relay pill, and signed-in controls. */
function buildStatusBar() {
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
    : el("span", { className: "badge good", text: "Production" });

  const relayBadge = el(
    "span",
    { className: rh.tone ? `badge ${rh.tone}` : "badge" },
    icon(relayIcon, { size: 13 }),
    asyncLabelEl(rh.label, checkingRelay)
  );

  const leftGroup = el(
    "div",
    { className: "console-status-group" },
    showQaSwitcher ? el("span", { className: "console-status-label", text: "Env" }) : null,
    envControl,
    relayBadge
  );

  const rightGroup = consoleState.session
    ? el(
        "div",
        { className: "console-status-group" },
        el("span", { className: "console-account-email", text: consoleState.session.user.email }),
        el(
          "button",
          {
            className: "button small",
            attrs: { type: "button", disabled: consoleState.loadingData },
            dataset: { consoleAction: "refresh-console" },
          },
          icon("refresh", { size: 14 }),
          asyncLabelEl(consoleState.loadingData ? "Refreshing..." : "Refresh", consoleState.loadingData)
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

/* Collapsible Diagnostics & endpoints disclosure keeping raw URLs and manual probes unobtrusive. */
function buildDiagnosticsDisclosure() {
  const cfg = getActiveEnvConfig();
  const rh = consoleState.relayHealth;
  const checkingRelay = rh.status === "checking";

  return el(
    "details",
    {
      className: "console-diagnostics",
      id: "console-diagnostics",
      attrs: { open: Boolean(consoleState.diagnosticsMessage) || !cfg.publishableKey },
    },
    el(
      "summary",
      null,
      el(
        "span",
        { className: "console-diagnostics-title" },
        icon("sliders", { size: 15 }),
        el("span", { text: "Diagnostics and endpoints" })
      ),
      icon("chevronRight", { size: 15, className: "console-diagnostics-chevron" })
    ),
    el(
      "div",
      { className: "console-diagnostics-body" },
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
          }),
          el("p", {
            className: "field-hint",
            text: "Stored in sessionStorage for this tab only. Secret and service_role keys are blocked.",
          })
        ),
        el(
          "div",
          { className: "actions" },
          el("button", {
            className: "button small",
            text: "Save key for tab",
            attrs: { type: "submit" },
          }),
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

/* Sign-in / Sign-up form paired beside a compact local-data reassurance panel. */
function buildConsoleAuthView() {
  const cfg = getActiveEnvConfig();
  const isSignUp = consoleState.authMode === "signup";
  const authSwitch = segmentedEl(
    "Authentication mode",
    [
      ["signin", "Sign in"],
      ["signup", "Sign up"],
    ],
    consoleState.authMode,
    "authMode"
  );
  authSwitch.classList.add("well-inset");

  const authPanel = el(
    "section",
    {
      className: "panel console-auth-card glass-surface",
      id: "console-auth",
      attrs: { "aria-labelledby": "console-auth-heading" },
    },
    el(
      "div",
      { className: "console-auth-panel-head" },
      el("h2", {
        id: "console-auth-heading",
        text: isSignUp ? "Create operator account" : "Sign in",
      }),
      authSwitch
    ),
    consoleState.authMessage ? noticeEl(consoleState.authMessage, consoleState.authTone, "status") : null,
    el(
      "form",
      { className: "console-form", dataset: { consoleForm: "auth" } },
      !cfg.hasBuiltInKey
        ? el(
            "div",
            { className: "field" },
            el("label", {
              text: `Supabase publishable / anon key (${cfg.label})`,
              attrs: { for: "console-pubkey" },
            }),
            el("input", {
              id: "console-pubkey",
              className: "well-inset",
              attrs: {
                name: "publishableKey",
                type: "password",
                autocomplete: "off",
                placeholder: "sb_publishable_... or anon JWT",
                value: cfg.publishableKey,
                required: true,
              },
            }),
            el("p", {
              className: "field-hint",
              text: "Stored in sessionStorage for this tab only. Public client key only; service_role keys are blocked.",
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
        "div",
        { className: "actions" },
        el(
          "button",
          {
            className: "button primary",
            attrs: { type: "submit", disabled: consoleState.authBusy },
          },
          icon("key", { size: 15 }),
          asyncLabelEl(
            consoleState.authBusy ? "Working..." : isSignUp ? "Create account" : "Sign in",
            consoleState.authBusy
          )
        )
      )
    )
  );

  const reassurancePanel = panelEl("Local data stays local", [
    el(
      "ul",
      { className: "console-reassurance-list" },
      el(
        "li",
        { className: "console-reassurance-item" },
        el("span", { className: "icon-bay console-reassurance-icon" }, icon("shield", { size: 15 })),
        el(
          "div",
          { className: "console-reassurance-copy" },
          el("strong", { text: "Browser sessions stay on your workstation" }),
          el("span", {
            text: "Cookies, tabs, and vault credentials remain inside your local Chromium profiles.",
          })
        )
      ),
      el(
        "li",
        { className: "console-reassurance-item" },
        el("span", { className: "icon-bay console-reassurance-icon" }, icon("lock", { size: 15 })),
        el(
          "div",
          { className: "console-reassurance-copy" },
          el("strong", { text: "Session token lives in sessionStorage only" }),
          el("span", {
            text: "Closing this tab clears your console session automatically; never written to localStorage.",
          })
        )
      ),
      el(
        "li",
        { className: "console-reassurance-item" },
        el("span", { className: "icon-bay console-reassurance-icon" }, icon("globe", { size: 15 })),
        el(
          "div",
          { className: "console-reassurance-copy" },
          el("strong", { text: "Zero-retention relay transit" }),
          el("span", {
            text: "Remote MCP calls pass through without storing page bodies, cookies, or payloads.",
          })
        )
      )
    ),
    el("div", { className: "actions" }, textLink("security", "Read security model")),
  ]);

  return el("div", { className: "console-auth-grid" }, authPanel, reassurancePanel);
}

/* One-time pairing token reveal held strictly in closure memory until dismissed. */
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
      text: `Copy this one-time token now. Dismissing clears it immediately from memory. Tier: ${reveal.relayTier}. Expires: ${formatTimestamp(reveal.expiresAt)}.`,
    }),
    el(
      "div",
      { className: "panel terminal terminal-wrap" },
      el(
        "div",
        { className: "bar" },
        el(
          "span",
          { className: "bar-title" },
          icon("key", { size: 14 }),
          el("span", { text: "One-time node pairing token" })
        ),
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
        el(
          "span",
          { className: "bar-title" },
          icon("terminal", { size: 14 }),
          el("span", { text: "Configure local daemon (hansonhub config)" })
        ),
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
        el(
          "span",
          { className: "bar-title" },
          icon("terminal", { size: 14 }),
          el("span", { text: "Or pair directly from CLI (with HANSONHUB_ACCESS_TOKEN set)" })
        ),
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

/* Compact Universal MCP OAuth URL copy card for signed-in operators. */
function buildUniversalMcpCard() {
  return el(
    "section",
    {
      className: "panel oauth-url-card",
      attrs: { "aria-labelledby": "console-mcp-url-heading" },
    },
    el(
      "div",
      { className: "oauth-url-head" },
      el(
        "div",
        null,
        el("h2", { id: "console-mcp-url-heading", text: "Universal MCP OAuth URL" }),
        el("p", {
          className: "muted",
          text: "Add this URL in Executor, Claude, Cursor, or Codex to connect with OAuth 2.1 + PKCE.",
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
}

/* Paired nodes list with synced profile health chips, rotate token, and 2-step revoke. */
function buildPairedNodesPanel() {
  const profilesByNode = new Map();
  for (const profile of consoleState.profiles) {
    const existing = profilesByNode.get(profile.node_id) || [];
    existing.push(profile);
    profilesByNode.set(profile.node_id, existing);
  }

  const content = [];
  if (consoleState.loadingData && consoleState.nodes.length === 0) {
    content.push(
      el("p", { className: "muted" }, asyncLabelEl("Loading paired nodes and profiles...", true))
    );
  } else if (consoleState.nodes.length === 0) {
    content.push(
      el("p", {
        className: "muted",
        text: "No paired nodes yet. Run hansonhub login or issue a one-time pairing token above.",
      })
    );
  } else {
    content.push(
      el(
        "div",
        { className: "node-list" },
        consoleState.nodes.map((node) => {
          const isRevoked = node.status === "revoked";
          const statusTone = node.status === "online" ? "good" : isRevoked ? "danger" : "warn";
          const tierLabel = node.relay_tier ? `tier: ${node.relay_tier}` : "tier: free";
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
                browserBadge(node.browser || "Chromium"),
                badgeEl(node.status || "offline", statusTone),
                badgeEl(tierLabel, node.relay_tier && node.relay_tier !== "free" ? "good" : "")
              )
            ),
            el(
              "div",
              { className: "node-meta" },
              el("span", { text: `Platform: ${node.platform || "unknown"}` }),
              el("span", { text: `Daemon: ${node.daemon_version || "0.1.0"}` }),
              el("span", { text: `Last seen: ${formatTimestamp(node.last_seen_at)}` }),
              node.pairing_token_expires_at
                ? el("span", {
                    text: `Token expires: ${formatTimestamp(node.pairing_token_expires_at)}`,
                  })
                : null
            ),
            nodeProfiles.length > 0
              ? el(
                  "div",
                  { className: "profile-chip-list" },
                  nodeProfiles.map((prof) => {
                    const healthTone =
                      prof.health_status === "authenticated"
                        ? "good"
                        : prof.health_status === "needs_reauth"
                          ? "warn"
                          : prof.health_status === "browser_stopped"
                            ? "danger"
                            : "";
                    return el(
                      "div",
                      { className: "profile-chip" },
                      el("strong", { text: prof.display_name || prof.profile_id }),
                      badgeEl(prof.health_status || "unknown", healthTone)
                    );
                  })
                )
              : el("p", {
                  className: "field-hint",
                  text: "No synced browser profiles reported for this node yet.",
                }),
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
                            attrs: {
                              type: "button",
                              disabled: Boolean(consoleState.revokingNodeId),
                            },
                            dataset: {
                              consoleAction: "confirm-revoke-node",
                              nodeId: node.id,
                            },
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
                          attrs: {
                            type: "button",
                            disabled: Boolean(consoleState.revokingNodeId),
                          },
                          dataset: {
                            consoleAction: "ask-revoke-node",
                            nodeId: node.id,
                          },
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
      )
    );
  }

  return panelEl("Paired nodes and profiles", content, "", { attrs: { id: "console-nodes" } });
}

/* Pending write approval queue with Approve once and Deny controls. */
function buildApprovalsPanel() {
  const content = [];
  if (consoleState.approvals.length === 0) {
    content.push(
      el("p", {
        className: "muted",
        text: "No pending write approvals. Approval-gated interact calls from paired nodes appear here.",
      })
    );
  } else {
    content.push(
      el(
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
              el(
                "div",
                { className: "actions" },
                domainBadge(req.origin, { label: req.origin }),
                badgeEl("Pending", "warn", "lock")
              )
            ),
            el(
              "div",
              { className: "node-meta" },
              el("span", { text: `Node: ${req.node_id}` }),
              el("span", { text: `Profile: ${req.profile_id}` }),
              el("span", { text: `Client: ${req.client_id}` }),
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
                  dataset: {
                    consoleAction: "decide-approval",
                    approvalId: req.id,
                    decision: "approved",
                  },
                },
                icon("check", { size: 14 }),
                asyncLabelEl(busy ? "Saving..." : "Approve once", busy)
              ),
              el(
                "button",
                {
                  className: "button small danger",
                  attrs: { type: "button", disabled: Boolean(consoleState.decidingApprovalId) },
                  dataset: {
                    consoleAction: "decide-approval",
                    approvalId: req.id,
                    decision: "denied",
                  },
                },
                asyncLabelEl(busy ? "Saving..." : "Deny", busy)
              )
            )
          );
        })
      )
    );
  }

  return panelEl("Pending write approvals", content, "", { attrs: { id: "console-approvals" } });
}

/* Privacy JSON export and 2-step cloud metadata purge controls. */
function buildPrivacyPanel() {
  return panelEl(
    "Data and privacy",
    [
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
                asyncLabelEl(
                  consoleState.purgeBusy ? "Purging..." : "Confirm permanent purge",
                  consoleState.purgeBusy
                )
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
            "This permanently deletes all paired nodes, synced profiles, cloud policies, pending approvals, and audit rows. Local browser profiles on your workstation are untouched.",
            "warn",
            "alert"
          )
        : null,
    ],
    "",
    { attrs: { id: "console-privacy" } }
  );
}

/* Lookup map from MCP client ID to friendly OAuth client label. */
function buildClientLabelMap() {
  const map = new Map();
  for (const token of consoleState.oauthTokens) {
    if (token.mcp_client_id && token.client_name && !map.has(token.mcp_client_id)) {
      map.set(token.mcp_client_id, token.client_name);
    }
  }
  return map;
}

/* CLI 1-command browser pairing card rendered at top of #console when cli_port & cli_state are present. */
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
      text: "Confirm the Node ID below to mint a per-node pairing token and send it directly to your local hansonhub login listener on loopback.",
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
          el("p", {
            className: "field-hint mono",
            text: `http://127.0.0.1:${cliParams.port}/callback`,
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

/* Populate or hot-swap profile selector options for the selected node in Remote Origin Grants. */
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

/* Remote Origin Grants panel: list node_policies, add cloud-sourced grants, or revoke grants. */
function buildRemoteGrantsPanel() {
  const activeNodes = consoleState.nodes.filter((n) => n.status !== "revoked");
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
  for (const blk of consoleState.blockedOrigins) {
    if (blk.client_id && !knownClients.has(blk.client_id)) {
      knownClients.set(blk.client_id, clientLabels.get(blk.client_id) || blk.client_id);
    }
  }

  const sortedPolicies = [...consoleState.policies].sort((a, b) => {
    const aRevoked = a.revoked_at ? 1 : 0;
    const bRevoked = b.revoked_at ? 1 : 0;
    if (aRevoked !== bRevoked) {
      return aRevoked - bRevoked;
    }
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });

  const content = [
    el("p", {
      className: "muted",
      text: "Add or revoke exact canonical origin grants synced back to your local daemon.",
    }),
  ];

  if (activeNodes.length > 0) {
    const hasSyncedProfiles = consoleState.profiles.some((p) => p.node_id === selectedNodeId);
    content.push(
      el(
        "form",
        { className: "console-form grant-form", dataset: { consoleForm: "add-grant" } },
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
                  text: "No synced profiles for this node yet. Run hansonhub up so profiles sync before granting.",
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
            el("label", { text: "MCP client ID", attrs: { for: "grant-client-id" } }),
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
                el("option", {
                  attrs: {
                    value: cid,
                    label: label !== cid ? `${label} (${cid})` : cid,
                  },
                })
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
                placeholder: "https://vendor.example",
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
            el("label", { text: "Write interaction mode", attrs: { for: "grant-interact-mode" } }),
            el(
              "select",
              { id: "grant-interact-mode", className: "well-inset", attrs: { name: "interactMode" } },
              el("option", { text: "Deny writes (read-only)", attrs: { value: "deny" } }),
              el("option", { text: "Require 1-click approval", attrs: { value: "approve" } }),
              el("option", { text: "Allow writes", attrs: { value: "allow" } })
            )
          ),
          el(
            "div",
            { className: "field field-checkbox" },
            el(
              "label",
              {
                className: "checkbox-label well-inset",
                attrs: { for: "grant-read-allowed" },
              },
              el("input", {
                id: "grant-read-allowed",
                attrs: {
                  name: "readAllowed",
                  type: "checkbox",
                  checked: true,
                },
              }),
              "Allow reading pages on this origin"
            )
          )
        ),
        el(
          "div",
          { className: "actions" },
          el(
            "button",
            {
              className: "button primary small",
              attrs: { type: "submit", disabled: consoleState.grantBusy },
            },
            asyncLabelEl(consoleState.grantBusy ? "Saving grant..." : "Add origin grant", consoleState.grantBusy)
          )
        )
      )
    );
  } else {
    content.push(
      el("p", {
        className: "field-hint",
        text: "Pair an active node first to add remote origin grants.",
      })
    );
  }

  if (sortedPolicies.length === 0) {
    content.push(
      el("p", {
        className: "muted",
        text: "No origin grants synced yet. New OAuth clients start with zero site grants until you approve exact origins.",
      })
    );
  } else {
    content.push(
      el(
        "div",
        { className: "policy-list" },
        sortedPolicies.map((pol) => {
          const isRevoked = Boolean(pol.revoked_at);
          const sourceLabel = pol.source === "cloud" ? "cloud" : "local";
          const clientLabel = clientLabels.get(pol.client_id);
          const revokingThis = consoleState.revokingPolicyId === pol.id;
          const interactTone =
            pol.interact_mode === "allow"
              ? "warn"
              : pol.interact_mode === "approve"
                ? "good"
                : "";
          return el(
            "article",
            { className: "approval-card" },
            el(
              "div",
              { className: "node-head" },
              domainBadge(pol.origin, { label: pol.origin }),
              el(
                "div",
                { className: "actions" },
                badgeEl(isRevoked ? "Revoked" : "Active", isRevoked ? "danger" : "good"),
                badgeEl(`source: ${sourceLabel}`, sourceLabel === "cloud" ? "good" : ""),
                badgeEl(pol.read_allowed ? "read: allow" : "read: deny", pol.read_allowed ? "good" : "warn"),
                badgeEl(`writes: ${pol.interact_mode || "deny"}`, interactTone)
              )
            ),
            el(
              "div",
              { className: "node-meta" },
              el("span", { text: `Node: ${pol.node_id}` }),
              el("span", { text: `Profile: ${pol.profile_id}` }),
              el(
                "span",
                null,
                "Client: ",
                el("code", {
                  text: clientLabel ? `${clientLabel} (${pol.client_id})` : pol.client_id,
                })
              ),
              el("span", {
                text: isRevoked
                  ? `Revoked: ${formatTimestamp(pol.revoked_at)}`
                  : `Updated: ${formatTimestamp(pol.updated_at || pol.created_at)}`,
              })
            ),
            !isRevoked
              ? el(
                  "div",
                  { className: "actions" },
                  el(
                    "button",
                    {
                      className: "button small danger",
                      attrs: {
                        type: "button",
                        disabled: Boolean(consoleState.revokingPolicyId),
                      },
                      dataset: {
                        consoleAction: "revoke-policy",
                        policyId: pol.id,
                      },
                    },
                    asyncLabelEl(revokingThis ? "Revoking..." : "Revoke", revokingThis)
                  )
                )
              : null
          );
        })
      )
    );
  }

  return panelEl("Remote origin grants", content, "", { attrs: { id: "console-grants" } });
}

/* Blocked SPA Companion Origins panel with 1-click read-only allow. */
function buildBlockedOriginsPanel() {
  const clientLabels = buildClientLabelMap();
  const content = [];

  if (consoleState.blockedOrigins.length === 0) {
    content.push(
      el("p", {
        className: "muted",
        text: "No blocked companion origins reported. Unlisted API or asset origins appear here for 1-click read-only approval.",
      })
    );
  } else {
    content.push(
      el(
        "div",
        { className: "approval-list" },
        consoleState.blockedOrigins.map((row) => {
          const key = `${row.node_id}|${row.client_id}|${row.profile_id}|${row.origin}`;
          const busy = consoleState.allowingBlockedKey === key;
          const resourceList =
            Array.isArray(row.resource_types) && row.resource_types.length > 0
              ? row.resource_types.join(", ")
              : "subresource";
          const clientLabel = clientLabels.get(row.client_id);
          return el(
            "article",
            { className: "approval-card" },
            el(
              "div",
              { className: "node-head" },
              domainBadge(row.origin, { label: row.origin }),
              badgeEl(`${Number(row.hit_count) || 1} blocked`, "warn", "shield")
            ),
            el(
              "div",
              { className: "node-meta" },
              el("span", { text: `Node: ${row.node_id}` }),
              el("span", { text: `Profile: ${row.profile_id}` }),
              el(
                "span",
                null,
                "Client: ",
                el("code", {
                  text: clientLabel ? `${clientLabel} (${row.client_id})` : row.client_id,
                })
              ),
              el("span", { text: `Resources: ${resourceList}` }),
              el("span", { text: `Last seen: ${formatTimestamp(row.last_seen_at)}` })
            ),
            el(
              "div",
              { className: "actions" },
              el(
                "button",
                {
                  className: "button small primary",
                  attrs: {
                    type: "button",
                    disabled: Boolean(consoleState.allowingBlockedKey),
                  },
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
      )
    );
  }

  return panelEl("Blocked companion origins", content);
}

/* Connected OAuth 2.1 MCP clients list with 1-click revoke. */
function buildOAuthClientsPanel() {
  const content = [];
  if (consoleState.oauthTokens.length === 0) {
    content.push(
      el("p", {
        className: "muted",
        text: "No OAuth MCP clients connected yet. Point Executor, Claude, Cursor, or Codex at the Universal MCP OAuth URL.",
      })
    );
  } else {
    const nowMs = Date.now();
    content.push(
      el(
        "div",
        { className: "approval-list" },
        consoleState.oauthTokens.map((tok) => {
          const isRevoked = Boolean(tok.revoked_at);
          const expiresMs = tok.expires_at ? Date.parse(tok.expires_at) : Number.NaN;
          const isExpired = !isRevoked && Number.isFinite(expiresMs) && expiresMs <= nowMs;
          const statusLabel = isRevoked ? "Revoked" : isExpired ? "Expired" : "Active";
          const statusTone = isRevoked ? "danger" : isExpired ? "warn" : "good";
          const busy = consoleState.revokingOAuthTokenId === tok.id;

          return el(
            "article",
            { className: "approval-card" },
            el(
              "div",
              { className: "node-head" },
              el(
                "div",
                { className: "node-title-stack" },
                clientBadge(tok.client_name || "MCP Client"),
                tok.mcp_client_id ? el("code", { className: "muted", text: tok.mcp_client_id }) : null
              ),
              badgeEl(statusLabel, statusTone)
            ),
            el(
              "div",
              { className: "node-meta" },
              el("span", { text: `Node: ${tok.node_id}` }),
              el("span", { text: `Prefix: ${tok.token_prefix || "hsn_oat_"}` }),
              el("span", { text: `Scope: ${tok.scope || "mcp"}` }),
              el("span", { text: `Connected: ${formatTimestamp(tok.created_at)}` }),
              el("span", {
                text: isRevoked
                  ? `Revoked: ${formatTimestamp(tok.revoked_at)}`
                  : `Expires: ${formatTimestamp(tok.expires_at)}`,
              })
            ),
            !isRevoked
              ? el(
                  "div",
                  { className: "actions" },
                  el(
                    "button",
                    {
                      className: "button small danger",
                      attrs: {
                        type: "button",
                        disabled: Boolean(consoleState.revokingOAuthTokenId),
                      },
                      dataset: {
                        consoleAction: "revoke-oauth-token",
                        tokenId: tok.id,
                        clientName: tok.client_name || tok.mcp_client_id || "",
                      },
                    },
                    asyncLabelEl(busy ? "Revoking..." : "Revoke", busy)
                  )
                )
              : null
          );
        })
      )
    );
  }

  return panelEl("Connected OAuth clients", content);
}

/* Signed-in Beta Console workspace containing pairing, nodes, grants, approvals, OAuth, and privacy. */
function buildConsoleSignedInView(cliParams) {
  return el(
    "div",
    { className: "stack" },
    buildCliPairingCard(cliParams),
    consoleState.notice ? noticeEl(consoleState.notice, consoleState.noticeTone, "status") : null,
    consoleState.dataError ? noticeEl(consoleState.dataError, "danger", "alert") : null,
    consoleState.activePairingReveal ? buildOneTimeTokenReveal(consoleState.activePairingReveal) : null,
    el(
      "div",
      { className: "console-grid" },
      panelEl("Pair a node", [
        el("p", {
          className: "muted",
          text: "Run hansonhub login for 1-command browser pairing, or mint a manual one-time token below.",
        }),
        el(
          "form",
          { className: "console-form", dataset: { consoleForm: "pair-node" } },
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
              attrs: {
                name: "name",
                type: "text",
                placeholder: "Work Laptop",
                required: true,
              },
            })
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
                attrs: {
                  name: "ttlHours",
                  type: "number",
                  min: 1,
                  max: 8760,
                  value: 720,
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
                attrs: { type: "submit", disabled: consoleState.pairBusy },
              },
              icon("key", { size: 15 }),
              asyncLabelEl(
                consoleState.pairBusy ? "Issuing token..." : "Issue pairing token",
                consoleState.pairBusy
              )
            )
          )
        ),
      ]),
      buildApprovalsPanel()
    ),
    buildPairedNodesPanel(),
    buildRemoteGrantsPanel(),
    el(
      "div",
      { className: "console-grid" },
      buildBlockedOriginsPanel(),
      buildOAuthClientsPanel()
    ),
    buildUniversalMcpCard(),
    buildPrivacyPanel()
  );
}

/* Form-First Beta Console entry view (#console). */
export function buildConsoleView() {
  const cliParams = parseCliPairingParams();
  const signedOutBanner =
    !consoleState.session && cliParams
      ? cliParams.valid
        ? noticeEl(
            `Local CLI pairing requested (127.0.0.1:${cliParams.port}). Sign in below to authorize and connect your workstation.`,
            "good",
            "status"
          )
        : noticeEl(cliParams.error, "danger", "alert")
      : null;

  return el(
    "div",
    { className: "console-page" },
    el(
      "header",
      { className: "console-head" },
      el("h1", { text: "Beta Console" }),
      el("p", {
        className: "lede",
        text: "Manage paired self-hosted nodes, site origin grants, and remote write approvals.",
      })
    ),
    buildStatusBar(),
    signedOutBanner,
    consoleState.session ? buildConsoleSignedInView(cliParams) : buildConsoleAuthView(),
    buildDiagnosticsDisclosure()
  );
}

/* MCP OAuth 2.1 + PKCE Consent view (#oauth). */
export function buildOAuthView() {
  const oauthParams = parseOAuthRequestParams();
  const bodyChildren = [buildStatusBar()];

  if (!oauthParams.valid) {
    bodyChildren.push(
      panelEl(
        "Invalid OAuth authorization request",
        [
          noticeEl(oauthParams.error, "danger", "alert"),
          el("p", {
            className: "muted",
            text: "This page is opened by OAuth 2.1 MCP clients after discovering the Universal MCP OAuth URL.",
          }),
          el(
            "div",
            { className: "actions" },
            actionLink("console", "Open Beta Console", "primary"),
            actionLink("docs", "Quick start")
          ),
        ],
        "oauth-consent-card glass-surface"
      )
    );

    return el(
      "div",
      { className: "console-page" },
      el(
        "header",
        { className: "console-head" },
        el("h1", { text: "Authorize MCP Client" }),
        el("p", {
          className: "lede",
          text: "Connect an OAuth 2.1 MCP client to one of your paired HansOnHub nodes using PKCE (S256).",
        })
      ),
      ...bodyChildren,
      buildDiagnosticsDisclosure()
    );
  }

  if (!consoleState.session) {
    bodyChildren.push(
      panelEl(
        "Pending authorization request",
        [
          el("p", {
            className: "muted",
            text: "Sign in below to choose which paired node this MCP client can reach. Your OAuth parameters are preserved.",
          }),
          factsEl([
            ["Client ID", el("code", { text: oauthParams.clientId })],
            ["Redirect URI", el("code", { text: oauthParams.redirectUri })],
            ["Scope", el("code", { text: oauthParams.scope })],
            ["PKCE", badgeEl("S256 verified", "good", "shield")],
          ]),
        ],
        "oauth-consent-card glass-surface"
      ),
      buildConsoleAuthView()
    );

    return el(
      "div",
      { className: "console-page" },
      el(
        "header",
        { className: "console-head" },
        el("h1", { text: "Authorize MCP Client" }),
        el("p", {
          className: "lede",
          text: "Sign in to select a paired node and approve this OAuth 2.1 PKCE request.",
        })
      ),
      ...bodyChildren,
      buildDiagnosticsDisclosure()
    );
  }

  const activeNodes = consoleState.nodes
    .filter((node) => node.status !== "revoked")
    .sort((a, b) => {
      if (a.status === "online" && b.status !== "online") {
        return -1;
      }
      if (b.status === "online" && a.status !== "online") {
        return 1;
      }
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
            actionLink("console", "Open Beta Console"),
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
            "New MCP clients start with zero site grants until you approve exact origins on your node or in Beta Console.",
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
      { className: "console-head" },
      el("h1", { text: "Authorize MCP Client" }),
      el("p", {
        className: "lede",
        text: "Choose which paired HansOnHub node this MCP client can access.",
      })
    ),
    ...bodyChildren,
    buildDiagnosticsDisclosure()
  );
}
