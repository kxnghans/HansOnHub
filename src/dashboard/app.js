"use strict";

const VALID_TABS = new Set(["overview", "profiles", "clients", "approvals", "privacy"]);
const TAB_TITLES = {
  overview: "Overview",
  profiles: "Profiles",
  clients: "Clients & Policies",
  approvals: "Approvals",
  privacy: "Data & Privacy",
};

const VALID_DIRECTIONS = new Set(["signal-room", "permission-atlas", "session-lab"]);
const LEGACY_THEME_MAP = {
  dark: "signal-room",
  light: "permission-atlas",
};

const DEFAULT_ACTION_POLICY_ROWS = [
  { key: "read", label: "Page reads & snapshots", lockedBlock: false, fallback: "auto" },
  { key: "click", label: "Button & link clicks", lockedBlock: false, fallback: "ask" },
  { key: "fill", label: "Form input & typing", lockedBlock: false, fallback: "ask" },
  { key: "submit", label: "Form submits & payments", lockedBlock: false, fallback: "ask" },
  { key: "upload_file", label: "Staged file uploads", lockedBlock: false, fallback: "ask" },
  { key: "capture_download", label: "Download capture", lockedBlock: false, fallback: "ask" },
  { key: "password_2fa", label: "Password & 2FA changes", lockedBlock: true, fallback: "block" },
  { key: "account_delete", label: "Account deletion", lockedBlock: true, fallback: "block" },
];

const state = {
  activeTab: "overview",
  activeTransport: "http",
  selectedApprovalId: null,
  authenticated: false,
  status: null,
  profiles: [],
  clients: [],
  policies: [],
  defaultActionRules: {},
  blockedOrigins: [],
  approvals: [],
  auditLogs: [],
  settings: { telemetryEnabled: false, updatedAt: "" },
  pollTimer: null,
  approvalsRequestSeq: 0,
  approvalDecisionInFlight: false,
  syncFixCommand: "hansonhub login",
};

const els = {
  // Shell & top controls
  loopbackBadge: document.getElementById("loopback-badge"),
  daemonHealthBadge: document.getElementById("daemon-health-badge"),
  sidebarLoopbackMeta: document.getElementById("sidebar-loopback-meta"),
  directionSelect: document.getElementById("direction-select"),
  pauseAllBtn: document.getElementById("pause-all-btn"),
  refreshAllBtn: document.getElementById("refresh-all-btn"),
  stopDaemonBtn: document.getElementById("stop-daemon-btn"),
  syncGapBanner: document.getElementById("sync-gap-banner"),
  syncGapTitle: document.getElementById("sync-gap-title"),
  syncGapCopy: document.getElementById("sync-gap-copy"),
  copySyncFixBtn: document.getElementById("copy-sync-fix-btn"),
  pendingCountPill: document.getElementById("pending-count-pill"),
  toastRegion: document.getElementById("toast-region"),
  consoleNav: document.querySelector(".console-nav"),

  // Overview
  kpiDaemon: document.getElementById("kpi-daemon"),
  kpiDaemonMeta: document.getElementById("kpi-daemon-meta"),
  kpiProfiles: document.getElementById("kpi-profiles"),
  kpiBrowsersMeta: document.getElementById("kpi-browsers-meta"),
  kpiClients: document.getElementById("kpi-clients"),
  kpiPolicies: document.getElementById("kpi-policies"),
  kpiApprovals: document.getElementById("kpi-approvals"),
  checklistProgressBadge: document.getElementById("checklist-progress-badge"),
  firstReadChecklist: document.getElementById("first-read-checklist"),
  browserKindBadge: document.getElementById("browser-kind-badge"),
  runtimeModeText: document.getElementById("runtime-mode-text"),
  runtimeEndpointText: document.getElementById("runtime-endpoint-text"),
  runtimeProcessText: document.getElementById("runtime-process-text"),
  browserPathText: document.getElementById("browser-path-text"),
  runtimeRelayText: document.getElementById("runtime-relay-text"),
  transportHttpBtn: document.getElementById("transport-http-btn"),
  transportStdioBtn: document.getElementById("transport-stdio-btn"),
  mcpConfigLabel: document.getElementById("mcp-config-label"),
  activeMcpSnippet: document.getElementById("active-mcp-snippet"),
  copySnippetBtn: document.getElementById("copy-snippet-btn"),

  // Profiles
  createProfileForm: document.getElementById("create-profile-form"),
  profileNameInput: document.getElementById("profile-name-input"),
  profileIdInput: document.getElementById("profile-id-input"),
  profilesSummaryCount: document.getElementById("profiles-summary-count"),
  profilesList: document.getElementById("profiles-list"),

  // Clients & Policies
  tokenBanner: document.getElementById("token-banner"),
  tokenBannerTitle: document.getElementById("token-banner-title"),
  tokenBannerCopy: document.getElementById("token-banner-copy"),
  createdTokenValue: document.getElementById("created-token-value"),
  copyCreatedTokenBtn: document.getElementById("copy-created-token-btn"),
  dismissTokenBannerBtn: document.getElementById("dismiss-token-banner-btn"),
  createClientForm: document.getElementById("create-client-form"),
  clientNameInput: document.getElementById("client-name-input"),
  clientsSummaryCount: document.getElementById("clients-summary-count"),
  clientsList: document.getElementById("clients-list"),
  grantPolicyForm: document.getElementById("grant-policy-form"),
  policyClientSelect: document.getElementById("policy-client-select"),
  policyProfileSelect: document.getElementById("policy-profile-select"),
  policyOriginInput: document.getElementById("policy-origin-input"),
  policyInteractSelect: document.getElementById("policy-interact-select"),
  policyReadCheckbox: document.getElementById("policy-read-checkbox"),
  previewClientChip: document.getElementById("preview-client-chip"),
  previewProfileChip: document.getElementById("preview-profile-chip"),
  previewOriginText: document.getElementById("preview-origin-text"),
  previewAccessBadge: document.getElementById("preview-access-badge"),
  previewEnforcementCopy: document.getElementById("preview-enforcement-copy"),
  defaultPolicyRulesList: document.getElementById("default-policy-rules-list"),
  policiesSummaryCount: document.getElementById("policies-summary-count"),
  policiesTableBody: document.getElementById("policies-table-body"),
  blockedOriginsPanel: document.getElementById("blocked-origins-panel"),
  blockedOriginsCount: document.getElementById("blocked-origins-count"),
  clearBlockedOriginsBtn: document.getElementById("clear-blocked-origins-btn"),
  blockedOriginsList: document.getElementById("blocked-origins-list"),

  // Approvals
  approvalReceiptCard: document.getElementById("approval-receipt-card"),
  approvalReceiptContent: document.getElementById("approval-receipt-content"),
  approvalStatusFilter: document.getElementById("approval-status-filter"),
  refreshApprovalsBtn: document.getElementById("refresh-approvals-btn"),
  approvalsList: document.getElementById("approvals-list"),

  // Data & Privacy
  telemetryBadge: document.getElementById("telemetry-badge"),
  telemetryToggle: document.getElementById("telemetry-toggle"),
  telemetryStateLabel: document.getElementById("telemetry-state-label"),
  exportPrivacyBtn: document.getElementById("export-privacy-btn"),
  openResetModalBtn: document.getElementById("open-reset-modal-btn"),
  auditTableBody: document.getElementById("audit-table-body"),

  // Modals
  authModal: document.getElementById("auth-modal"),
  authForm: document.getElementById("auth-form"),
  adminTokenInput: document.getElementById("admin-token-input"),
  authErrorText: document.getElementById("auth-error-text"),
  cancelAuthBtn: document.getElementById("cancel-auth-btn"),
  resetModal: document.getElementById("reset-modal"),
  resetForm: document.getElementById("reset-form"),
  resetConfirmInput: document.getElementById("reset-confirm-input"),
  cancelResetBtn: document.getElementById("cancel-reset-btn"),
};

let lastFocusedBeforeModal = null;

function showToast(message, isError = false) {
  const node = document.createElement("div");
  node.className = isError ? "toast is-error" : "toast";
  node.textContent = message;
  els.toastRegion.appendChild(node);
  window.setTimeout(() => {
    node.remove();
  }, 3600);
}

function clearElement(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function createBadge(text, tone = "") {
  const span = document.createElement("span");
  span.className = tone ? `badge ${tone}` : "badge";
  span.textContent = text;
  return span;
}

function formatTimestamp(iso) {
  if (!iso) {
    return "Not recorded";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

function formatUptime(seconds) {
  if (typeof seconds !== "number" || seconds < 0) {
    return "0s";
  }
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}

function formatCountLabel(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}

async function copyTextWithFallback(text, label, fallbackCodeEl = null) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied`);
  } catch {
    if (fallbackCodeEl) {
      const range = document.createRange();
      range.selectNodeContents(fallbackCodeEl);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      showToast("Selected. Press Ctrl+C to copy.");
      return;
    }
    showToast(`Could not copy ${label}`, true);
  }
}

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });

  if (response.status === 401) {
    state.authenticated = false;
    clearTokenBanner();
    openAuthModal();
    const err = new Error("Admin token required");
    err.authRequired = true;
    throw err;
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    const message =
      (data && data.error && data.error.message) || `Request failed (${response.status})`;
    throw new Error(message);
  }

  return data;
}

/* Visual Direction Switcher */
function normalizeDirection(raw) {
  if (raw && VALID_DIRECTIONS.has(raw)) {
    return raw;
  }
  if (raw && Object.hasOwn(LEGACY_THEME_MAP, raw)) {
    return LEGACY_THEME_MAP[raw];
  }
  return "signal-room";
}

function applyDirection(direction, persist = true) {
  const normalized = normalizeDirection(direction);
  document.documentElement.setAttribute("data-theme", normalized);
  if (els.directionSelect && els.directionSelect.value !== normalized) {
    els.directionSelect.value = normalized;
  }
  if (persist) {
    try {
      window.localStorage.setItem("hanson-theme", normalized);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }
}

function initDirection() {
  let saved = null;
  try {
    saved = window.localStorage.getItem("hanson-theme");
  } catch {
    saved = null;
  }
  applyDirection(saved || "signal-room", Boolean(saved));
}

/* Accessibility & Modal Focus Management */
function resolveTabFromHash() {
  const hash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
  return VALID_TABS.has(hash) ? hash : "overview";
}

function syncNavOrientation() {
  if (!els.consoleNav) {
    return;
  }
  const isHorizontal = window.matchMedia && window.matchMedia("(max-width: 959px)").matches;
  els.consoleNav.setAttribute("aria-orientation", isHorizontal ? "horizontal" : "vertical");
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null);
}

function trapModalTabKey(event, modalEl) {
  if (event.key !== "Tab" || modalEl.classList.contains("is-hidden")) {
    return;
  }
  const focusables = getFocusableElements(modalEl);
  if (focusables.length === 0) {
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!modalEl.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function restoreModalFocus() {
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
    lastFocusedBeforeModal.focus();
  }
  lastFocusedBeforeModal = null;
}

function clearTokenBanner() {
  els.createdTokenValue.textContent = "";
  els.tokenBanner.classList.add("is-hidden");
}

function openAuthModal(errorMessage = "") {
  const resetWasOpen = !els.resetModal.classList.contains("is-hidden");
  if (resetWasOpen) {
    els.resetModal.classList.add("is-hidden");
  }
  // Preserve the pre-modal focus target if another modal was already open.
  if (els.authModal.classList.contains("is-hidden") && !resetWasOpen) {
    lastFocusedBeforeModal = document.activeElement;
  }
  els.authModal.classList.remove("is-hidden");
  if (errorMessage) {
    els.authErrorText.textContent = errorMessage;
    els.authErrorText.classList.remove("is-hidden");
  } else {
    els.authErrorText.classList.add("is-hidden");
  }
  els.adminTokenInput.focus();
}

function closeAuthModal() {
  els.authModal.classList.add("is-hidden");
  els.adminTokenInput.value = "";
  els.authErrorText.classList.add("is-hidden");
  restoreModalFocus();
}

function openResetModal() {
  if (els.resetModal.classList.contains("is-hidden")) {
    lastFocusedBeforeModal = document.activeElement;
  }
  els.resetConfirmInput.value = "";
  els.resetModal.classList.remove("is-hidden");
  els.resetConfirmInput.focus();
}

function closeResetModal() {
  els.resetModal.classList.add("is-hidden");
  restoreModalFocus();
}

function startPolling() {
  if (state.pollTimer !== null) {
    return;
  }
  state.pollTimer = window.setInterval(() => {
    void pollPendingApprovalsBadge();
  }, 8000);
}

function stopPolling() {
  if (state.pollTimer !== null) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function withSubmitLock(formEl, action) {
  const submitBtn = formEl.querySelector('button[type="submit"]');
  if (submitBtn && submitBtn.disabled) {
    return;
  }
  if (submitBtn) {
    submitBtn.disabled = true;
  }
  try {
    await action();
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
    }
  }
}

/* Display Formatters */
function formatClientName(clientId) {
  if (!clientId) {
    return "System";
  }
  const match = state.clients.find((c) => c.id === clientId);
  return match ? match.name : clientId;
}

function formatClientDisplay(clientId) {
  if (!clientId) {
    return "System";
  }
  const match = state.clients.find((c) => c.id === clientId);
  if (!match) {
    return clientId;
  }
  const shortId = clientId.length > 10 ? `${clientId.slice(0, 10)}...` : clientId;
  return `${match.name} (${shortId})`;
}

function formatProfileName(profileId) {
  if (!profileId) {
    return "None";
  }
  const match = state.profiles.find((p) => p.id === profileId);
  return match ? match.name : profileId;
}

function formatProfileDisplay(profileId) {
  if (!profileId) {
    return "None";
  }
  const match = state.profiles.find((p) => p.id === profileId);
  return match ? `${match.name} (${profileId})` : profileId;
}

function showOneTimeTokenBanner(token, title, copy) {
  if (els.tokenBannerTitle) {
    els.tokenBannerTitle.textContent = title;
  }
  if (els.tokenBannerCopy) {
    els.tokenBannerCopy.textContent = copy;
  }
  els.createdTokenValue.textContent = token;
  els.tokenBanner.classList.remove("is-hidden");
}

function describePolicyAccess(readAllowed, interactMode) {
  if (readAllowed && interactMode === "deny") {
    return {
      label: "Read Auto / Writes Block",
      tone: "good",
      copy: "Reads and screenshots run automatically. Writes are blocked.",
    };
  }
  if (readAllowed && interactMode === "approve") {
    return {
      label: "Read Auto / Writes Ask",
      tone: "warn",
      copy: "Reads and screenshots run automatically. Writes require 1-tap approval.",
    };
  }
  if (readAllowed && interactMode === "allow") {
    return {
      label: "Auto (Read & Write)",
      tone: "danger",
      copy: "Reads, screenshots, and writes run automatically without prompts.",
    };
  }
  if (!readAllowed && interactMode === "approve") {
    return {
      label: "Writes Ask",
      tone: "warn",
      copy: "Writes require 1-tap approval. Reads and screenshots are blocked.",
    };
  }
  if (!readAllowed && interactMode === "allow") {
    return {
      label: "Writes Auto",
      tone: "danger",
      copy: "Writes run automatically. Reads and screenshots are blocked.",
    };
  }
  return {
    label: "Block",
    tone: "danger",
    copy: "Reads, screenshots, and writes are blocked.",
  };
}

function normalizeOriginPreview(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "Enter an origin";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Use http:// or https://";
    }
    if (parsed.username || parsed.password) {
      return "Remove username and password from URL";
    }
    return parsed.origin;
  } catch {
    return trimmed;
  }
}

function updatePendingCountBadge(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (els.kpiApprovals) {
    els.kpiApprovals.textContent = String(safeCount);
  }
  if (safeCount > 0) {
    els.pendingCountPill.textContent = String(safeCount);
    els.pendingCountPill.setAttribute("aria-label", `${safeCount} pending`);
    els.pendingCountPill.classList.remove("is-hidden");
  } else {
    els.pendingCountPill.textContent = "0";
    els.pendingCountPill.removeAttribute("aria-label");
    els.pendingCountPill.classList.add("is-hidden");
  }
}

/* Tab Navigation */
function setActiveTab(tabName, options = {}) {
  const safeTab = VALID_TABS.has(tabName) ? tabName : "overview";
  state.activeTab = safeTab;
  document.title = `${TAB_TITLES[safeTab]} | HansOnHub Local Console`;

  const tabButtons = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");

  tabButtons.forEach((btn) => {
    const isMatch = btn.dataset.tab === safeTab;
    btn.classList.toggle("is-active", isMatch);
    btn.setAttribute("aria-selected", isMatch ? "true" : "false");
    btn.setAttribute("tabindex", isMatch ? "0" : "-1");
    if (isMatch && options.focus) {
      btn.focus();
    }
  });

  panels.forEach((panel) => {
    panel.classList.toggle("is-hidden", panel.id !== `panel-${safeTab}`);
  });

  if (options.updateHash !== false) {
    const desiredHash = `#${safeTab}`;
    if (window.location.hash !== desiredHash) {
      window.history.replaceState(null, "", desiredHash);
    }
  }

  if (options.focusTargetId) {
    const target = document.getElementById(options.focusTargetId);
    if (target && typeof target.focus === "function") {
      target.focus();
    }
  }

  if (safeTab === "approvals" && state.authenticated && options.refreshApprovals !== false) {
    void loadApprovals().catch(() => {
      // Errors surface through auth modal or explicit Refresh click.
    });
  }

  if (safeTab === "clients" && state.authenticated) {
    void loadBlockedOrigins().catch(() => {
      // Errors surface through auth modal or explicit Refresh click.
    });
  }
}

/* Auth Exchange */
async function exchangeAdminToken(token) {
  const response = await fetch("/api/auth/session", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });

  if (!response.ok) {
    return false;
  }

  state.authenticated = true;
  closeAuthModal();
  startPolling();
  return true;
}

/* Rendering: Overview */
function renderMcpConfig() {
  const isHttp = state.activeTransport === "http";
  els.transportHttpBtn.setAttribute("aria-pressed", isHttp ? "true" : "false");
  els.transportStdioBtn.setAttribute("aria-pressed", isHttp ? "false" : "true");

  const onboarding = state.status && state.status.onboarding;
  if (!onboarding) {
    els.mcpConfigLabel.textContent = isHttp ? "http://127.0.0.1:4321/mcp" : "Stdio transport";
    els.activeMcpSnippet.textContent = "Waiting for MCP config";
    return;
  }

  if (isHttp) {
    els.mcpConfigLabel.textContent = onboarding.mcpHttpUrl;
    els.activeMcpSnippet.textContent = onboarding.snippets.streamableHttpJson;
  } else {
    els.mcpConfigLabel.textContent = onboarding.stdioCommand || "Stdio transport";
    els.activeMcpSnippet.textContent = onboarding.snippets.stdioJson;
  }
}

function renderFirstReadChecklist() {
  clearElement(els.firstReadChecklist);

  const hasProfile = state.profiles.length > 0;
  const hasRunningBrowser = state.profiles.some((p) => p.browserRunning);
  const hasActiveClient = state.clients.some((c) => !c.revokedAt);
  const hasPolicy = state.policies.length > 0;

  const steps = [
    {
      title: "Create a profile",
      detail: hasProfile
        ? `${formatCountLabel(state.profiles.length, "profile", "profiles")} configured.`
        : "Create a browser profile.",
      done: hasProfile,
      actionLabel: "Profiles",
      targetTab: "profiles",
      focusTargetId: "profile-name-input",
    },
    {
      title: "Launch a browser",
      detail: hasRunningBrowser
        ? `${formatCountLabel(state.profiles.filter((p) => p.browserRunning).length, "browser", "browsers")} running. Sign in from the profile window.`
        : "Launch a profile and sign in from its browser window.",
      done: hasRunningBrowser,
      actionLabel: "Profiles",
      targetTab: "profiles",
    },
    {
      title: "Create an MCP client",
      detail: hasActiveClient
        ? `${formatCountLabel(state.clients.filter((c) => !c.revokedAt).length, "client", "clients")} active.`
        : "Create a client to get a token.",
      done: hasActiveClient,
      actionLabel: "Clients",
      targetTab: "clients",
      focusTargetId: "client-name-input",
    },
    {
      title: "Grant site access",
      detail: hasPolicy
        ? `${formatCountLabel(state.policies.length, "grant", "grants")} active.`
        : "Grant read access for a client and profile.",
      done: hasPolicy,
      actionLabel: "Policies",
      targetTab: "clients",
      focusTargetId: "policy-origin-input",
    },
  ];

  const completedCount = steps.filter((step) => step.done).length;
  els.checklistProgressBadge.textContent = `${completedCount} of ${steps.length} ready`;
  els.checklistProgressBadge.className = completedCount === steps.length ? "badge good" : "badge";

  for (const step of steps) {
    const row = document.createElement("div");
    row.className = "item";

    const main = document.createElement("div");
    main.className = "item-main";

    const titleRow = document.createElement("div");
    titleRow.className = "item-title-row";

    const heading = document.createElement("h3");
    heading.textContent = step.title;
    titleRow.appendChild(heading);
    titleRow.appendChild(createBadge(step.done ? "Ready" : "Next", step.done ? "good" : ""));

    const detail = document.createElement("p");
    detail.className = "item-meta";
    detail.textContent = step.detail;

    main.appendChild(titleRow);
    main.appendChild(detail);

    const jumpBtn = document.createElement("button");
    jumpBtn.type = "button";
    jumpBtn.className = "text-link";
    const jumpLabel = document.createElement("span");
    jumpLabel.textContent = step.actionLabel;
    const jumpArrow = document.createElement("span");
    jumpArrow.className = "link-arrow";
    jumpArrow.setAttribute("aria-hidden", "true");
    jumpArrow.textContent = "\u2197";
    jumpBtn.appendChild(jumpLabel);
    jumpBtn.appendChild(jumpArrow);
    jumpBtn.addEventListener("click", () => {
      setActiveTab(step.targetTab, { focusTargetId: step.focusTargetId });
    });

    row.appendChild(main);
    row.appendChild(jumpBtn);
    els.firstReadChecklist.appendChild(row);
  }
}

function renderPauseAndSyncBanners() {
  const status = state.status;
  const paused = Boolean(status?.localPaused ?? status?.paused);

  if (els.pauseAllBtn) {
    els.pauseAllBtn.textContent = paused ? "Resume all" : "Pause all";
    els.pauseAllBtn.setAttribute("aria-pressed", paused ? "true" : "false");
    els.pauseAllBtn.classList.toggle("is-paused", paused);
  }

  if (!els.syncGapBanner || !status) {
    return;
  }

  const relay = status.relay || null;
  const cloudSync = status.cloudSync || null;
  const relayOrigin = (relay && relay.relayOrigin) || "";
  const isLegacyRelay = relayOrigin.toLowerCase().includes("hansonhub-relay.hansoncreation.workers.dev");
  const hasSyncGap = Boolean(
    status.syncGap ||
      (cloudSync && cloudSync.syncGap) ||
      (relay && relay.enabled && cloudSync && cloudSync.enabled === false)
  );

  if (isLegacyRelay) {
    state.syncFixCommand = "hansonhub doctor --fix";
    els.syncGapTitle.textContent = "Legacy relay URL detected";
    els.syncGapCopy.textContent =
      "This node is still pointing at hansonhub-relay.hansoncreation.workers.dev. Run hansonhub doctor --fix to migrate to https://relay.hansonhub.dev.";
    els.copySyncFixBtn.textContent = "Copy doctor --fix";
    els.syncGapBanner.classList.remove("is-hidden");
    return;
  }

  if (hasSyncGap) {
    state.syncFixCommand = "hansonhub login";
    els.syncGapTitle.textContent = "Cloud sync repair needed";
    els.syncGapCopy.textContent =
      cloudSync?.syncGapHint || "Relay secret is active without cloud sync credentials. Remote Control Portal origin grants and pause toggles will not sync locally until you run hansonhub login.";
    els.copySyncFixBtn.textContent = "Copy hansonhub login";
    els.syncGapBanner.classList.remove("is-hidden");
    return;
  }

  els.syncGapBanner.classList.add("is-hidden");
}

function renderOverview() {
  const status = state.status;
  renderPauseAndSyncBanners();
  if (!status) {
    renderFirstReadChecklist();
    renderMcpConfig();
    return;
  }

  const paused = Boolean(status.paused);
  const loopbackAddress = `${status.host}:${status.port}`;
  els.loopbackBadge.textContent = `Loopback ${loopbackAddress}`;
  els.loopbackBadge.className = status.ok ? "badge good" : "badge danger";

  els.daemonHealthBadge.textContent = paused ? "Paused" : status.ok ? "Running" : "Degraded";
  els.daemonHealthBadge.className = paused
    ? "badge warn"
    : status.ok
      ? "badge good"
      : "badge danger";
  els.sidebarLoopbackMeta.textContent = `${loopbackAddress} (v${status.version})`;

  els.kpiDaemon.textContent = paused ? "Paused" : status.ok ? "Running" : "Degraded";
  els.kpiDaemonMeta.textContent = `v${status.version}, up ${formatUptime(status.uptimeSeconds)}`;
  els.kpiProfiles.textContent = String(status.profilesCount);
  els.kpiBrowsersMeta.textContent = `${formatCountLabel(status.activeBrowsersCount, "browser", "browsers")} running`;
  els.kpiClients.textContent = String(status.clientsCount);
  els.kpiPolicies.textContent = String(status.activePoliciesCount);
  updatePendingCountBadge(status.pendingApprovalsCount);

  if (els.runtimeModeText) {
    els.runtimeModeText.textContent =
      status.relay && status.relay.enabled
        ? "Connected (HansOn Relay + local loopback)"
        : "Local loopback";
  }

  const rawEndpoint =
    (status.onboarding && status.onboarding.dashboardUrl) || `http://${loopbackAddress}`;
  els.runtimeEndpointText.textContent = rawEndpoint.replace(/\/+$/, "");
  els.runtimeProcessText.textContent = `PID ${status.pid}`;

  if (status.browserDiscovery) {
    els.browserKindBadge.textContent = status.browserDiscovery.kind;
    els.browserKindBadge.className = "badge good";
    const versionSuffix = status.browserDiscovery.version
      ? ` (${status.browserDiscovery.version})`
      : "";
    els.browserPathText.textContent = `${status.browserDiscovery.executablePath}${versionSuffix}`;
  } else {
    els.browserKindBadge.textContent = "Not found";
    els.browserKindBadge.className = "badge warn";
    els.browserPathText.textContent = "No supported browser found.";
  }

  if (els.runtimeRelayText) {
    clearElement(els.runtimeRelayText);
    const relay = status.relay;
    if (!relay || !relay.enabled) {
      els.runtimeRelayText.textContent = "Off (local loopback)";
    } else {
      const stateLabels = {
        connected: "Connected",
        connecting: "Connecting",
        disconnected: "Disconnected",
        error: "Error",
      };
      const label = stateLabels[relay.state] || "Enabled";
      els.runtimeRelayText.appendChild(document.createTextNode(`${label} `));
      if (relay.remoteMcpUrl) {
        const code = document.createElement("code");
        code.textContent = relay.remoteMcpUrl;
        els.runtimeRelayText.appendChild(code);
      }
    }
  }

  renderMcpConfig();
  renderFirstReadChecklist();
}

/* Rendering: Profiles */
function renderProfiles() {
  clearElement(els.profilesList);
  els.profilesSummaryCount.textContent = formatCountLabel(
    state.profiles.length,
    "profile",
    "profiles"
  );

  if (state.profiles.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No profiles yet. Create one to get started.";
    els.profilesList.appendChild(empty);
    return;
  }

  for (const profile of state.profiles) {
    const grantCount = state.policies.filter((p) => p.profileId === profile.id).length;

    const item = document.createElement("div");
    item.className = "item";

    const main = document.createElement("div");
    main.className = "item-main";

    const titleRow = document.createElement("div");
    titleRow.className = "item-title-row";

    const heading = document.createElement("h3");
    heading.textContent = profile.name;
    titleRow.appendChild(heading);

    const statusBadge = profile.browserRunning
      ? createBadge(profile.attached ? "Running, attached" : "Running", "good")
      : createBadge("Stopped");
    titleRow.appendChild(statusBadge);
    if (profile.isProtected) {
      titleRow.appendChild(createBadge("Protected", "warn"));
    }
    if (profile.browseMode === "open") {
      titleRow.appendChild(createBadge("Open Browsing", "good"));
    }

    const meta = document.createElement("p");
    meta.className = "item-meta";
    const metaParts = [profile.id, formatCountLabel(grantCount, "grant", "grants")];
    if (profile.cdpPort) {
      metaParts.push(`CDP port ${profile.cdpPort}`);
    }
    meta.textContent = metaParts.join(", ");

    const settingsRow = document.createElement("div");
    settingsRow.className = "profile-settings-grid";

    const buildProfileToggle = (labelText, checked, fieldKey) => {
      const label = document.createElement("label");
      label.className = "profile-toggle";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(checked);
      input.addEventListener("change", async () => {
        const nextVal = input.checked;
        input.disabled = true;
        try {
          await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ [fieldKey]: nextVal }),
          });
          showToast(`Updated ${labelText} for "${profile.name}"`);
          await refreshAll();
        } catch (err) {
          input.checked = !nextVal;
          input.disabled = false;
          showToast(err.message, true);
        }
      });
      const text = document.createElement("span");
      text.textContent = labelText;
      label.appendChild(input);
      label.appendChild(text);
      return label;
    };

    settingsRow.appendChild(buildProfileToggle("Auto-launch", profile.autoLaunch, "autoLaunch"));
    settingsRow.appendChild(buildProfileToggle("Protected", profile.isProtected, "isProtected"));
    settingsRow.appendChild(
      buildProfileToggle("Local Staging", profile.stagingEnabled, "stagingEnabled")
    );

    const browseSelect = document.createElement("select");
    browseSelect.className = "profile-mode-select";
    browseSelect.setAttribute("aria-label", `Browsing mode for ${profile.name}`);
    const optLocked = document.createElement("option");
    optLocked.value = "locked";
    optLocked.textContent = "Locked (allowlist only)";
    const optOpen = document.createElement("option");
    optOpen.value = "open";
    optOpen.textContent = "Open Browsing (* read-only)";
    browseSelect.appendChild(optLocked);
    browseSelect.appendChild(optOpen);
    browseSelect.value = profile.browseMode === "open" ? "open" : "locked";
    browseSelect.addEventListener("change", async () => {
      const prevMode = profile.browseMode === "open" ? "open" : "locked";
      const nextMode = browseSelect.value;
      browseSelect.disabled = true;
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ browseMode: nextMode }),
        });
        showToast(
          `Set "${profile.name}" to ${nextMode === "open" ? "Open Browsing" : "Locked"} mode`
        );
        await refreshAll();
      } catch (err) {
        browseSelect.value = prevMode;
        browseSelect.disabled = false;
        showToast(err.message, true);
      }
    });
    settingsRow.appendChild(browseSelect);

    main.appendChild(titleRow);
    main.appendChild(meta);
    main.appendChild(settingsRow);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const launchBtn = document.createElement("button");
    launchBtn.type = "button";
    launchBtn.className = profile.browserRunning ? "button small" : "button primary small";
    launchBtn.textContent = profile.browserRunning ? "Reattach" : "Launch";
    launchBtn.addEventListener("click", async () => {
      launchBtn.disabled = true;
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}/launch`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        showToast(`Opened "${profile.name}"`);
        await refreshAll();
      } catch (err) {
        launchBtn.disabled = false;
        showToast(err.message, true);
      }
    });

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "button small";
    stopBtn.textContent = "Stop";
    stopBtn.disabled = !profile.browserRunning;
    stopBtn.addEventListener("click", async () => {
      stopBtn.disabled = true;
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}/stop`, {
          method: "POST",
        });
        showToast(`Stopped "${profile.name}"`);
        await refreshAll();
      } catch (err) {
        stopBtn.disabled = false;
        showToast(err.message, true);
      }
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "button danger small";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      if (!window.confirm(`Delete "${profile.name}" and its browser data?`)) {
        return;
      }
      deleteBtn.disabled = true;
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}`, {
          method: "DELETE",
        });
        showToast(`Deleted "${profile.name}"`);
        await refreshAll();
      } catch (err) {
        deleteBtn.disabled = false;
        showToast(err.message, true);
      }
    });

    actions.appendChild(launchBtn);
    actions.appendChild(stopBtn);
    actions.appendChild(deleteBtn);

    item.appendChild(main);
    item.appendChild(actions);
    els.profilesList.appendChild(item);
  }
}

/* Rendering: Clients, Policies & Live Grant Preview */
function updatePolicyGrantPreview() {
  const clientId = els.policyClientSelect.value;
  const profileId = els.policyProfileSelect.value;
  const originPreview = normalizeOriginPreview(els.policyOriginInput.value);
  const interactMode = els.policyInteractSelect.value;
  const readAllowed = els.policyReadCheckbox.checked;

  els.previewClientChip.textContent = clientId ? formatClientName(clientId) : "Select client";
  els.previewProfileChip.textContent = profileId ? formatProfileName(profileId) : "Select profile";
  els.previewOriginText.textContent = originPreview;

  const access = describePolicyAccess(readAllowed, interactMode);
  els.previewAccessBadge.textContent = access.label;
  els.previewAccessBadge.className = access.tone ? `badge ${access.tone}` : "badge";
  els.previewEnforcementCopy.textContent = access.copy;
}

function renderClientsAndSelectors() {
  clearElement(els.clientsList);
  const activeClients = state.clients.filter((c) => !c.revokedAt);
  els.clientsSummaryCount.textContent = `${activeClients.length} active`;

  if (state.clients.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No MCP clients yet. Create one to get a token.";
    els.clientsList.appendChild(empty);
  } else {
    for (const client of state.clients) {
      const grantCount = state.policies.filter((p) => p.clientId === client.id).length;

      const item = document.createElement("div");
      item.className = "item";

      const main = document.createElement("div");
      main.className = "item-main";

      const titleRow = document.createElement("div");
      titleRow.className = "item-title-row";

      const heading = document.createElement("h3");
      heading.textContent = client.name;
      titleRow.appendChild(heading);
      titleRow.appendChild(
        client.revokedAt ? createBadge("Revoked", "danger") : createBadge("Active", "good")
      );

      const meta = document.createElement("p");
      meta.className = "item-meta";
      meta.textContent = `${formatCountLabel(grantCount, "grant", "grants")}, ID ${client.id}, prefix ${client.tokenPrefix}...`;

      main.appendChild(titleRow);
      main.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "item-actions";

      if (!client.revokedAt) {
        const scopeSelect = document.createElement("select");
        scopeSelect.className = "client-scope-select";
        scopeSelect.setAttribute("aria-label", `Access scope for ${client.name}`);
        const scopeOptions = [
          { value: "some", label: "Site grants and profile rules" },
          { value: "all_non_protected", label: "Scope: All non-protected" },
        ];
        for (const optDef of scopeOptions) {
          const opt = document.createElement("option");
          opt.value = optDef.value;
          opt.textContent = optDef.label;
          scopeSelect.appendChild(opt);
        }
        // Legacy "none" and "some" both honor explicit grants and profile rules.
        const currentScope = client.scopeMode === "all_non_protected" ? client.scopeMode : "some";
        scopeSelect.value = currentScope;
        scopeSelect.addEventListener("change", async () => {
          const prevScope = currentScope;
          const nextScope = scopeSelect.value;
          scopeSelect.disabled = true;
          try {
            await apiRequest(`/api/clients/${encodeURIComponent(client.id)}/scope`, {
              method: "POST",
              body: JSON.stringify({ scopeMode: nextScope }),
            });
            showToast(`Updated scope for "${client.name}"`);
            await refreshAll();
          } catch (err) {
            scopeSelect.value = prevScope;
            scopeSelect.disabled = false;
            showToast(err.message, true);
          }
        });
        actions.appendChild(scopeSelect);

        const rotateBtn = document.createElement("button");
        rotateBtn.type = "button";
        rotateBtn.className = "button small";
        rotateBtn.textContent = "Rotate token";
        rotateBtn.addEventListener("click", async () => {
          if (!window.confirm(`Rotate bearer token for "${client.name}"? Existing origin grants stay active.`)) {
            return;
          }
          rotateBtn.disabled = true;
          try {
            const rotated = await apiRequest(`/api/clients/${encodeURIComponent(client.id)}/rotate`, {
              method: "POST",
            });
            showOneTimeTokenBanner(
              rotated.token,
              `Rotated token for ${client.name}`,
              "Copy this new token now. Existing origin grants were preserved; the old token is revoked."
            );
            showToast(`Rotated token for "${client.name}"`);
            await refreshAll();
          } catch (err) {
            rotateBtn.disabled = false;
            showToast(err.message, true);
          }
        });
        actions.appendChild(rotateBtn);

        const revokeBtn = document.createElement("button");
        revokeBtn.type = "button";
        revokeBtn.className = "button danger small";
        revokeBtn.textContent = "Revoke";
        revokeBtn.addEventListener("click", async () => {
          if (!window.confirm(`Revoke "${client.name}" and its site access?`)) {
            return;
          }
          revokeBtn.disabled = true;
          try {
            await apiRequest(`/api/clients/${encodeURIComponent(client.id)}`, {
              method: "DELETE",
            });
            showToast(`Client "${client.name}" revoked`);
            await refreshAll();
          } catch (err) {
            revokeBtn.disabled = false;
            showToast(err.message, true);
          }
        });
        actions.appendChild(revokeBtn);
      }

      item.appendChild(main);
      item.appendChild(actions);
      els.clientsList.appendChild(item);
    }
  }

  // Update policy form dropdowns while preserving current selection when still valid.
  const prevClient = els.policyClientSelect.value;
  clearElement(els.policyClientSelect);
  if (activeClients.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Create a client first";
    els.policyClientSelect.appendChild(opt);
  } else {
    for (const client of activeClients) {
      const opt = document.createElement("option");
      opt.value = client.id;
      opt.textContent = `${client.name} (${client.id})`;
      els.policyClientSelect.appendChild(opt);
    }
    if (prevClient && activeClients.some((c) => c.id === prevClient)) {
      els.policyClientSelect.value = prevClient;
    }
  }

  const prevProfile = els.policyProfileSelect.value;
  clearElement(els.policyProfileSelect);
  if (state.profiles.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Create a profile first";
    els.policyProfileSelect.appendChild(opt);
  } else {
    for (const profile of state.profiles) {
      const opt = document.createElement("option");
      opt.value = profile.id;
      opt.textContent = `${profile.name} (${profile.id})`;
      els.policyProfileSelect.appendChild(opt);
    }
    if (prevProfile && state.profiles.some((p) => p.id === prevProfile)) {
      els.policyProfileSelect.value = prevProfile;
    }
  }

  updatePolicyGrantPreview();
}

function renderDefaultActionRules() {
  if (!els.defaultPolicyRulesList) {
    return;
  }
  clearElement(els.defaultPolicyRulesList);

  const rules = state.defaultActionRules || {};
  for (const rowDef of DEFAULT_ACTION_POLICY_ROWS) {
    const item = document.createElement("div");
    item.className = "item";

    const main = document.createElement("div");
    main.className = "item-main";
    const title = document.createElement("strong");
    title.textContent = rowDef.label;
    const meta = document.createElement("p");
    meta.className = "item-meta mono";
    meta.textContent = rowDef.key;
    main.appendChild(title);
    main.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    if (rowDef.lockedBlock) {
      actions.appendChild(createBadge("Block (locked)", "danger"));
    } else {
      const select = document.createElement("select");
      select.className = "policy-rule-select";
      select.setAttribute("aria-label", `Default policy for ${rowDef.label}`);
      for (const mode of [
        { value: "auto", label: "Auto" },
        { value: "ask", label: "Ask" },
        { value: "block", label: "Block" },
      ]) {
        const opt = document.createElement("option");
        opt.value = mode.value;
        opt.textContent = mode.label;
        select.appendChild(opt);
      }
      const rawVal = typeof rules[rowDef.key] === "string" ? rules[rowDef.key].toLowerCase() : rowDef.fallback;
      select.value = rawVal === "auto" || rawVal === "ask" || rawVal === "block" ? rawVal : rowDef.fallback;

      select.addEventListener("change", async () => {
        const prevVal = rawVal;
        const nextVal = select.value;
        select.disabled = true;
        try {
          const updated = await apiRequest("/api/policies/defaults", {
            method: "PATCH",
            body: JSON.stringify({
              defaultActionRules: {
                ...state.defaultActionRules,
                [rowDef.key]: nextVal,
              },
            }),
          });
          state.defaultActionRules =
            (updated && updated.defaultActionRules) || {
              ...state.defaultActionRules,
              [rowDef.key]: nextVal,
            };
          showToast(`Default "${rowDef.label}" set to ${nextVal.toUpperCase()}`);
          renderDefaultActionRules();
        } catch (err) {
          select.value = prevVal;
          select.disabled = false;
          showToast(err.message, true);
        }
      });
      actions.appendChild(select);
    }

    item.appendChild(main);
    item.appendChild(actions);
    els.defaultPolicyRulesList.appendChild(item);
  }
}

function renderPolicies() {
  clearElement(els.policiesTableBody);
  els.policiesSummaryCount.textContent = `${state.policies.length} active`;

  if (state.policies.length === 0) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 5;
    td.className = "muted";
    td.textContent = "No grants. Access is denied by default.";
    tr.appendChild(td);
    els.policiesTableBody.appendChild(tr);
    return;
  }

  for (const policy of state.policies) {
    const tr = document.createElement("tr");

    const tdClient = document.createElement("td");
    tdClient.setAttribute("data-label", "Client");
    tdClient.textContent = formatClientName(policy.clientId);

    const tdProfile = document.createElement("td");
    tdProfile.setAttribute("data-label", "Profile");
    tdProfile.textContent = formatProfileName(policy.profileId);

    const tdOrigin = document.createElement("td");
    tdOrigin.setAttribute("data-label", "Origin");
    tdOrigin.className = "mono-cell";
    tdOrigin.textContent = policy.origin;

    const tdAccess = document.createElement("td");
    tdAccess.setAttribute("data-label", "Access");
    const access = describePolicyAccess(policy.readAllowed, policy.interactMode);
    tdAccess.appendChild(createBadge(access.label, access.tone));

    const tdActions = document.createElement("td");
    tdActions.setAttribute("data-label", "Actions");
    const revokeBtn = document.createElement("button");
    revokeBtn.type = "button";
    revokeBtn.className = "button danger small";
    revokeBtn.textContent = "Revoke";
    revokeBtn.addEventListener("click", async () => {
      if (!window.confirm(`Revoke access to ${policy.origin}?`)) {
        return;
      }
      revokeBtn.disabled = true;
      try {
        await apiRequest(`/api/policies/${encodeURIComponent(policy.id)}`, {
          method: "DELETE",
        });
        showToast(`Access revoked for ${policy.origin}`);
        await refreshAll();
      } catch (err) {
        revokeBtn.disabled = false;
        showToast(err.message, true);
      }
    });
    tdActions.appendChild(revokeBtn);

    tr.appendChild(tdClient);
    tr.appendChild(tdProfile);
    tr.appendChild(tdOrigin);
    tr.appendChild(tdAccess);
    tr.appendChild(tdActions);
    els.policiesTableBody.appendChild(tr);
  }
}

function renderBlockedOrigins() {
  clearElement(els.blockedOriginsList);
  const count = state.blockedOrigins.length;
  els.blockedOriginsCount.textContent = `${count} blocked`;
  els.blockedOriginsCount.className = count > 0 ? "badge warn" : "badge";
  els.blockedOriginsPanel.classList.toggle("has-blocked", count > 0);
  els.clearBlockedOriginsBtn.disabled = count === 0;

  if (count === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No blocked companion origins recorded.";
    els.blockedOriginsList.appendChild(empty);
    return;
  }

  for (const entry of state.blockedOrigins) {
    const item = document.createElement("div");
    item.className = "item";

    const main = document.createElement("div");
    main.className = "item-main";

    const titleRow = document.createElement("div");
    titleRow.className = "item-title-row";

    const originCode = document.createElement("code");
    originCode.className = "blocked-origin-code";
    originCode.textContent = entry.origin;
    titleRow.appendChild(originCode);
    titleRow.appendChild(createBadge(formatCountLabel(entry.count, "hit", "hits"), "warn"));

    const typesText =
      Array.isArray(entry.resourceTypes) && entry.resourceTypes.length > 0
        ? entry.resourceTypes.join(", ")
        : "subresource";
    const meta = document.createElement("p");
    meta.className = "item-meta";
    meta.textContent = `${formatClientName(entry.clientId)}, ${formatProfileName(entry.profileId)} | ${typesText}`;

    main.appendChild(titleRow);
    main.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const allowBtn = document.createElement("button");
    allowBtn.type = "button";
    allowBtn.className = "button primary small";
    allowBtn.textContent = "Allow read-only";
    allowBtn.addEventListener("click", async () => {
      allowBtn.disabled = true;
      try {
        await apiRequest("/api/policies", {
          method: "POST",
          body: JSON.stringify({
            clientId: entry.clientId,
            profileId: entry.profileId,
            origin: entry.origin,
            readAllowed: true,
            interactMode: "deny",
          }),
        });
        showToast(`Allowed read-only access for ${entry.origin}`);
        await refreshAll();
      } catch (err) {
        allowBtn.disabled = false;
        showToast(err.message, true);
      }
    });

    actions.appendChild(allowBtn);
    item.appendChild(main);
    item.appendChild(actions);
    els.blockedOriginsList.appendChild(item);
  }
}

/* Rendering: Approvals Receipt + Queue */
function describeApprovalStatus(status) {
  if (status === "pending") {
    return { label: "Pending", tone: "warn", cardClass: "" };
  }
  if (status === "approved") {
    return { label: "Approved", tone: "good", cardClass: "is-approved" };
  }
  if (status === "consumed") {
    return { label: "Consumed", tone: "good", cardClass: "is-approved" };
  }
  if (status === "denied") {
    return { label: "Denied", tone: "danger", cardClass: "is-denied" };
  }
  return { label: "Expired", tone: "danger", cardClass: "is-denied" };
}

function createKeyValueRow(label, valueNodeOrText) {
  const row = document.createElement("div");
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  if (typeof valueNodeOrText === "string") {
    dd.textContent = valueNodeOrText;
  } else {
    dd.appendChild(valueNodeOrText);
  }
  row.appendChild(dt);
  row.appendChild(dd);
  return row;
}

function renderApprovalReceipt(approval) {
  clearElement(els.approvalReceiptContent);

  if (!approval) {
    els.approvalReceiptCard.className = "panel decision-card is-neutral";

    const body = document.createElement("div");
    body.className = "receipt-body";

    const title = document.createElement("h2");
    title.className = "receipt-title";
    title.textContent = "No write requests waiting";
    body.appendChild(title);

    els.approvalReceiptContent.appendChild(body);
    return;
  }

  const statusMeta = describeApprovalStatus(approval.status);
  els.approvalReceiptCard.className = statusMeta.cardClass
    ? `panel decision-card ${statusMeta.cardClass}`
    : "panel decision-card";

  const body = document.createElement("div");
  body.className = "receipt-body";

  body.appendChild(createBadge(statusMeta.label, statusMeta.tone));

  const actionLabel =
    approval.actionType.charAt(0).toUpperCase() + approval.actionType.slice(1);
  const summaryText = (approval.targetSummary || "").trim();
  const title = document.createElement("h2");
  title.className = "receipt-title";
  title.textContent = summaryText || `${actionLabel} request`;
  body.appendChild(title);

  const dl = document.createElement("dl");
  dl.className = "key-values";

  dl.appendChild(createKeyValueRow("Requested by", formatClientDisplay(approval.clientId)));
  dl.appendChild(createKeyValueRow("Browser profile", formatProfileDisplay(approval.profileId)));

  const originCode = document.createElement("code");
  originCode.textContent = approval.origin;
  dl.appendChild(createKeyValueRow("Origin", originCode));

  const startsWithVerb =
    summaryText.length > 0 &&
    new RegExp(`^${approval.actionType}\\b`, "i").test(summaryText);
  const interactionText = summaryText
    ? startsWithVerb
      ? summaryText
      : `${actionLabel} ${summaryText}`
    : actionLabel;
  dl.appendChild(createKeyValueRow("Interaction", interactionText));

  const timingLabel =
    approval.status === "pending"
      ? `Expires ${formatTimestamp(approval.expiresAt)}`
      : approval.consumedAt
        ? `Consumed ${formatTimestamp(approval.consumedAt)}`
        : approval.decidedAt
          ? `Decided ${formatTimestamp(approval.decidedAt)}`
          : `Expired ${formatTimestamp(approval.expiresAt)}`;
  dl.appendChild(createKeyValueRow("Validity", timingLabel));

  body.appendChild(dl);

  if (approval.status === "pending") {
    const actions = document.createElement("div");
    actions.className = "actions";

    const approveBtn = document.createElement("button");
    approveBtn.type = "button";
    approveBtn.className = "button primary";
    approveBtn.textContent = "Approve once";
    approveBtn.dataset.decision = "approve";
    approveBtn.disabled = state.approvalDecisionInFlight;
    approveBtn.addEventListener("click", async () => {
      if (state.approvalDecisionInFlight) {
        return;
      }
      state.approvalDecisionInFlight = true;
      approveBtn.disabled = true;
      denyBtn.disabled = true;
      try {
        await apiRequest(`/api/approvals/${encodeURIComponent(approval.id)}/approve`, {
          method: "POST",
        });
        showToast("Approved for one matching retry");
        await refreshAll();
      } catch (err) {
        approveBtn.disabled = false;
        denyBtn.disabled = false;
        showToast(err.message, true);
      } finally {
        state.approvalDecisionInFlight = false;
      }
    });

    const denyBtn = document.createElement("button");
    denyBtn.type = "button";
    denyBtn.className = "button danger";
    denyBtn.textContent = "Deny";
    denyBtn.dataset.decision = "deny";
    denyBtn.disabled = state.approvalDecisionInFlight;
    denyBtn.addEventListener("click", async () => {
      if (state.approvalDecisionInFlight) {
        return;
      }
      state.approvalDecisionInFlight = true;
      approveBtn.disabled = true;
      denyBtn.disabled = true;
      try {
        await apiRequest(`/api/approvals/${encodeURIComponent(approval.id)}/deny`, {
          method: "POST",
        });
        showToast("Write request denied");
        await refreshAll();
      } catch (err) {
        approveBtn.disabled = false;
        denyBtn.disabled = false;
        showToast(err.message, true);
      } finally {
        state.approvalDecisionInFlight = false;
      }
    });

    actions.appendChild(approveBtn);
    actions.appendChild(denyBtn);
    body.appendChild(actions);

    const note = document.createElement("p");
    note.className = "decision-note";
    note.textContent = "Retry this action before the approval expires.";
    body.appendChild(note);
  } else if (approval.status === "approved") {
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = "One matching retry is allowed before expiry.";
    body.appendChild(note);
  }

  els.approvalReceiptContent.appendChild(body);
}

function renderApprovals(options = {}) {
  const focused = document.activeElement;
  const previousSelection = state.selectedApprovalId;
  const focusedApprovalId =
    focused instanceof HTMLButtonElement && els.approvalsList.contains(focused)
      ? focused.dataset.approvalId
      : undefined;
  const focusedDecision =
    focused instanceof HTMLButtonElement && els.approvalReceiptContent.contains(focused)
      ? focused.dataset.decision
      : undefined;

  clearElement(els.approvalsList);

  if (state.approvals.length === 0) {
    state.selectedApprovalId = null;
    renderApprovalReceipt(null);
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      els.approvalStatusFilter.value === "pending" ? "No pending approvals" : "No approvals";
    els.approvalsList.appendChild(empty);
    if (focusedApprovalId || focusedDecision) {
      els.approvalStatusFilter.focus();
    }
    return;
  }

  let selected = state.approvals.find((item) => item.id === state.selectedApprovalId);
  if (!selected) {
    selected = state.approvals.find((item) => item.status === "pending") || state.approvals[0];
    state.selectedApprovalId = selected.id;
  }

  renderApprovalReceipt(selected);

  let selectedBtn = null;
  let focusedQueueButton = null;
  for (const approval of state.approvals) {
    const isSelected = approval.id === state.selectedApprovalId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.approvalId = approval.id;
    if (approval.id === focusedApprovalId) {
      focusedQueueButton = btn;
    }
    btn.className = isSelected ? "queue-item-btn is-selected" : "queue-item-btn";
    if (isSelected) {
      btn.setAttribute("aria-current", "true");
      selectedBtn = btn;
    }

    const main = document.createElement("div");
    main.className = "item-main";

    const title = document.createElement("strong");
    const actionLabel =
      approval.actionType.charAt(0).toUpperCase() + approval.actionType.slice(1);
    title.textContent = `${actionLabel} on ${approval.origin}`;

    const meta = document.createElement("p");
    meta.className = "item-meta";
    meta.textContent = `${formatClientName(approval.clientId)}, ${formatProfileName(approval.profileId)}`;

    main.appendChild(title);
    main.appendChild(meta);

    const statusMeta = describeApprovalStatus(approval.status);
    btn.appendChild(main);
    btn.appendChild(createBadge(approval.status, statusMeta.tone));

    btn.addEventListener("click", () => {
      state.selectedApprovalId = approval.id;
      renderApprovals({ focusSelected: true });
    });

    els.approvalsList.appendChild(btn);
  }

  if (options.focusSelected || focusedApprovalId || focusedDecision) {
    // A refreshed receipt can show a different request. Never transfer focus to its decision.
    const decisionButton =
      focusedDecision && previousSelection === selected.id
        ? els.approvalReceiptContent.querySelector(`button[data-decision="${focusedDecision}"]`)
        : null;
    const nextFocus = decisionButton || focusedQueueButton || selectedBtn || els.approvalStatusFilter;
    nextFocus.focus();
  }
}

/* Rendering: Data & Privacy */
function renderPrivacy() {
  const enabled = Boolean(state.settings && state.settings.telemetryEnabled);
  els.telemetryToggle.checked = enabled;
  els.telemetryStateLabel.textContent = enabled ? "ON" : "OFF";
  els.telemetryBadge.textContent = enabled ? "Telemetry on" : "Telemetry off";
  els.telemetryBadge.className = enabled ? "badge warn" : "badge good";

  clearElement(els.auditTableBody);

  if (state.auditLogs.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "muted";
    td.textContent = "No audit entries yet";
    tr.appendChild(td);
    els.auditTableBody.appendChild(tr);
    return;
  }

  for (const row of state.auditLogs) {
    const tr = document.createElement("tr");

    const tdTime = document.createElement("td");
    tdTime.textContent = formatTimestamp(row.ts);

    const tdAction = document.createElement("td");
    tdAction.className = "mono-cell";
    tdAction.textContent = row.action;

    const tdClient = document.createElement("td");
    tdClient.textContent = formatClientDisplay(row.clientId);

    const tdProfile = document.createElement("td");
    tdProfile.textContent = formatProfileDisplay(row.profileId);

    const tdOrigin = document.createElement("td");
    tdOrigin.className = "mono-cell";
    tdOrigin.textContent = row.origin || "None";

    const tdDecision = document.createElement("td");
    const decisionTone =
      row.decision === "allow"
        ? "good"
        : row.decision === "pending_approval"
          ? "warn"
          : "danger";
    const decisionLabel =
      row.decision === "allow"
        ? "Allowed"
        : row.decision === "pending_approval"
          ? "Pending"
          : row.decision === "deny"
            ? "Denied"
            : "Error";
    tdDecision.appendChild(createBadge(decisionLabel, decisionTone));

    const tdReason = document.createElement("td");
    tdReason.className = "mono-cell";
    tdReason.textContent = row.reasonCode;

    tr.appendChild(tdTime);
    tr.appendChild(tdAction);
    tr.appendChild(tdClient);
    tr.appendChild(tdProfile);
    tr.appendChild(tdOrigin);
    tr.appendChild(tdDecision);
    tr.appendChild(tdReason);
    els.auditTableBody.appendChild(tr);
  }
}

/* Data Loading */
async function loadBlockedOrigins() {
  const res = await apiRequest("/api/blocked-origins");
  state.blockedOrigins = res.blockedOrigins || [];
  renderBlockedOrigins();
}

async function loadApprovals(options = {}) {
  const reqSeq = ++state.approvalsRequestSeq;
  const filter = els.approvalStatusFilter.value;
  const query = filter ? `?status=${encodeURIComponent(filter)}` : "";
  const [filteredRes, pendingRes] = await Promise.all([
    apiRequest(`/api/approvals${query}`),
    filter === "pending"
      ? Promise.resolve(null)
      : apiRequest("/api/approvals?status=pending"),
  ]);
  if (reqSeq !== state.approvalsRequestSeq || (options.fromPoll && state.approvalDecisionInFlight)) {
    return;
  }
  state.approvals = filteredRes.approvals || [];
  const pendingList =
    filter === "pending" ? state.approvals : (pendingRes && pendingRes.approvals) || [];
  updatePendingCountBadge(pendingList.length);
  renderApprovals();
}

async function pollPendingApprovalsBadge() {
  if (!state.authenticated || document.hidden) {
    return;
  }
  try {
    if (state.activeTab === "approvals") {
      if (state.approvalDecisionInFlight) {
        return;
      }
      await loadApprovals({ fromPoll: true });
      return;
    }
    const res = await apiRequest("/api/approvals?status=pending");
    const pendingList = res.approvals || [];
    updatePendingCountBadge(pendingList.length);
  } catch {
    // Polling errors stay quiet until explicit operator interaction.
  }
}

async function refreshAll() {
  try {
    const statusData = await apiRequest("/api/status");
    state.authenticated = true;
    state.status = statusData;

    const [profilesRes, clientsRes, policiesRes, blockedRes, settingsRes, auditRes, defaultsRes] =
      await Promise.all([
        apiRequest("/api/profiles"),
        apiRequest("/api/clients"),
        apiRequest("/api/policies?activeOnly=true"),
        apiRequest("/api/blocked-origins"),
        apiRequest("/api/privacy/settings"),
        apiRequest("/api/privacy/audit?limit=50"),
        apiRequest("/api/policies/defaults").catch(() => ({ defaultActionRules: {} })),
      ]);

    state.profiles = profilesRes.profiles || [];
    state.clients = clientsRes.clients || [];
    state.policies = policiesRes.policies || [];
    state.defaultActionRules = (defaultsRes && defaultsRes.defaultActionRules) || {};
    state.blockedOrigins = blockedRes.blockedOrigins || [];
    state.settings = settingsRes.settings || { telemetryEnabled: false };
    state.auditLogs = auditRes.auditLogs || [];

    renderOverview();
    renderProfiles();
    renderClientsAndSelectors();
    renderDefaultActionRules();
    renderPolicies();
    renderBlockedOrigins();
    renderPrivacy();
    await loadApprovals();
  } catch (err) {
    if (err && err.authRequired) {
      return;
    }
    if (!state.status) {
      els.daemonHealthBadge.textContent = "Unreachable";
      els.daemonHealthBadge.className = "badge danger";
      els.kpiDaemon.textContent = "Unreachable";
    }
    showToast((err && err.message) || "Could not refresh the console", true);
  }
}

/* Event Wiring */
function bindEvents() {
  const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
  tabButtons.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      setActiveTab(btn.dataset.tab || "overview");
    });

    btn.addEventListener("keydown", (event) => {
      if (tabButtons.length === 0) {
        return;
      }
      let nextIdx = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        nextIdx = (idx + 1) % tabButtons.length;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = tabButtons.length - 1;
      }

      if (nextIdx >= 0) {
        event.preventDefault();
        const nextTab = tabButtons[nextIdx];
        setActiveTab(nextTab.dataset.tab || "overview", { focus: true });
      }
    });
  });

  document.querySelectorAll("[data-nav-target]").forEach((el) => {
    el.addEventListener("click", (event) => {
      const target = el.dataset.navTarget;
      if (target && VALID_TABS.has(target)) {
        event.preventDefault();
        setActiveTab(target);
      }
    });
  });

  window.addEventListener("hashchange", () => {
    setActiveTab(resolveTabFromHash(), { updateHash: false });
  });

  window.addEventListener("resize", syncNavOrientation);

  document.addEventListener("keydown", (event) => {
    const authOpen = !els.authModal.classList.contains("is-hidden");
    const resetOpen = !els.resetModal.classList.contains("is-hidden");
    if (event.key === "Escape") {
      if (authOpen) {
        event.preventDefault();
        closeAuthModal();
        return;
      }
      if (resetOpen) {
        event.preventDefault();
        closeResetModal();
        return;
      }
    }
    if (authOpen) {
      trapModalTabKey(event, els.authModal);
    } else if (resetOpen) {
      trapModalTabKey(event, els.resetModal);
    }
  });

  els.directionSelect.addEventListener("change", () => {
    applyDirection(els.directionSelect.value, true);
  });

  els.refreshAllBtn.addEventListener("click", () => {
    void refreshAll();
  });

  if (els.pauseAllBtn) {
    els.pauseAllBtn.addEventListener("click", async () => {
      const nextPaused = !(state.status?.localPaused ?? state.status?.paused);
      els.pauseAllBtn.disabled = true;
      try {
        const res = await apiRequest("/api/pause", {
          method: "POST",
          body: JSON.stringify({ paused: nextPaused }),
        });
        if (state.status) {
          state.status.paused = Boolean(res.paused);
          state.status.localPaused = res.localPaused;
          state.status.remotePaused = res.remotePaused;
        }
        renderOverview();
        showToast(
          nextPaused
            ? "All agent access paused on this node"
            : res.remotePaused ? "Still paused in the Control Portal" : "Agent access resumed on this node"
        );
      } catch (err) {
        showToast(err.message, true);
      } finally {
        els.pauseAllBtn.disabled = false;
      }
    });
  }

  if (els.copySyncFixBtn) {
    els.copySyncFixBtn.addEventListener("click", () => {
      void copyTextWithFallback(state.syncFixCommand, "Repair command");
    });
  }

  els.transportHttpBtn.addEventListener("click", () => {
    state.activeTransport = "http";
    renderMcpConfig();
  });

  els.transportStdioBtn.addEventListener("click", () => {
    state.activeTransport = "stdio";
    renderMcpConfig();
  });

  els.copySnippetBtn.addEventListener("click", () => {
    const label = state.activeTransport === "http" ? "HTTP config" : "Stdio config";
    void copyTextWithFallback(
      els.activeMcpSnippet.textContent || "",
      label,
      els.activeMcpSnippet
    );
  });

  els.copyCreatedTokenBtn.addEventListener("click", () => {
    void copyTextWithFallback(
      els.createdTokenValue.textContent || "",
      "Client token",
      els.createdTokenValue
    );
  });

  els.dismissTokenBannerBtn.addEventListener("click", clearTokenBanner);

  els.stopDaemonBtn.addEventListener("click", async () => {
    if (!window.confirm("Stop the daemon? Browser windows stay open.")) {
      return;
    }
    els.stopDaemonBtn.disabled = true;
    try {
      await apiRequest("/api/daemon/stop", { method: "POST" });
      stopPolling();
      showToast("Stopping daemon. Browser windows stay open.");
      els.daemonHealthBadge.textContent = "Stopped";
      els.daemonHealthBadge.className = "badge";
      els.loopbackBadge.textContent = "Daemon stopped";
      els.loopbackBadge.className = "badge";
      els.kpiDaemon.textContent = "Stopped";
    } catch (err) {
      els.stopDaemonBtn.disabled = false;
      showToast(err.message, true);
    }
  });

  els.createProfileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = els.profileNameInput.value.trim();
    const id = els.profileIdInput.value.trim();
    if (!name) {
      return;
    }

    await withSubmitLock(els.createProfileForm, async () => {
      const payload = id ? { name, id } : { name };
      try {
        await apiRequest("/api/profiles", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        els.profileNameInput.value = "";
        els.profileIdInput.value = "";
        showToast(`Profile "${name}" created`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.createClientForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = els.clientNameInput.value.trim();
    if (!name) {
      return;
    }

    await withSubmitLock(els.createClientForm, async () => {
      try {
        const created = await apiRequest("/api/clients", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        els.clientNameInput.value = "";
        showOneTimeTokenBanner(
          created.token,
          "MCP client token",
          "Copy this token now. HansOnHub stores only its SHA-256 hash and shows it once."
        );
        showToast(`Client "${name}" created`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.policyClientSelect.addEventListener("change", updatePolicyGrantPreview);
  els.policyProfileSelect.addEventListener("change", updatePolicyGrantPreview);
  els.policyOriginInput.addEventListener("input", updatePolicyGrantPreview);
  els.policyInteractSelect.addEventListener("change", updatePolicyGrantPreview);
  els.policyReadCheckbox.addEventListener("change", updatePolicyGrantPreview);

  els.grantPolicyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const clientId = els.policyClientSelect.value;
    const profileId = els.policyProfileSelect.value;
    const origin = els.policyOriginInput.value.trim();
    const interactMode = els.policyInteractSelect.value;
    const readAllowed = els.policyReadCheckbox.checked;

    if (!clientId || !profileId || !origin) {
      showToast("Choose a client and profile, then enter an origin.", true);
      return;
    }

    await withSubmitLock(els.grantPolicyForm, async () => {
      try {
        await apiRequest("/api/policies", {
          method: "POST",
          body: JSON.stringify({ clientId, profileId, origin, readAllowed, interactMode }),
        });
        els.policyOriginInput.value = "";
        updatePolicyGrantPreview();
        showToast("Grant saved");
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.clearBlockedOriginsBtn.addEventListener("click", async () => {
    els.clearBlockedOriginsBtn.disabled = true;
    try {
      await apiRequest("/api/blocked-origins", { method: "DELETE" });
      showToast("Cleared blocked companion origins");
      await refreshAll();
    } catch (err) {
      els.clearBlockedOriginsBtn.disabled = false;
      showToast(err.message, true);
    }
  });

  els.approvalStatusFilter.addEventListener("change", () => {
    void loadApprovals().catch((err) => {
      if (!err || !err.authRequired) {
        showToast((err && err.message) || "Could not load approvals", true);
      }
    });
  });

  els.refreshApprovalsBtn.addEventListener("click", () => {
    void loadApprovals().catch((err) => {
      if (!err || !err.authRequired) {
        showToast((err && err.message) || "Could not load approvals", true);
      }
    });
  });

  els.telemetryToggle.addEventListener("change", async () => {
    const telemetryEnabled = els.telemetryToggle.checked;
    try {
      const res = await apiRequest("/api/privacy/settings", {
        method: "PATCH",
        body: JSON.stringify({ telemetryEnabled }),
      });
      state.settings = res.settings;
      renderPrivacy();
      showToast("Diagnostics preference saved");
    } catch (err) {
      els.telemetryToggle.checked = !telemetryEnabled;
      renderPrivacy();
      showToast(err.message, true);
    }
  });

  els.exportPrivacyBtn.addEventListener("click", async () => {
    try {
      const response = await fetch("/api/privacy/export", { credentials: "same-origin" });
      if (response.status === 401) {
        state.authenticated = false;
        clearTokenBanner();
        openAuthModal("Session expired. Paste the admin token to export privacy data.");
        return;
      }
      if (!response.ok) {
        throw new Error(`Export failed (${response.status})`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = "hansonhub-privacy-export.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      showToast("Privacy export downloaded");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.openResetModalBtn.addEventListener("click", openResetModal);
  els.cancelResetBtn.addEventListener("click", closeResetModal);
  els.cancelAuthBtn.addEventListener("click", closeAuthModal);

  els.resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const confirm = els.resetConfirmInput.value.trim();
    if (confirm !== "RESET_LOCAL_DATA") {
      showToast("Type RESET_LOCAL_DATA to confirm", true);
      return;
    }

    await withSubmitLock(els.resetForm, async () => {
      try {
        await apiRequest("/api/privacy/reset", {
          method: "POST",
          body: JSON.stringify({ confirm }),
        });
        clearTokenBanner();
        closeResetModal();
        showToast("Local data reset");
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = els.adminTokenInput.value.trim();
    if (!token) {
      return;
    }

    await withSubmitLock(els.authForm, async () => {
      try {
        const ok = await exchangeAdminToken(token);
        if (!ok) {
          openAuthModal("Check the admin token and try again.");
          return;
        }
        showToast("Signed in");
        await refreshAll();
      } catch (err) {
        openAuthModal(
          (err && err.message) || "Can't reach the daemon. Check that HansOnHub is running."
        );
      }
    });
  });
}

async function bootstrap() {
  initDirection();
  syncNavOrientation();
  bindEvents();
  setActiveTab(resolveTabFromHash(), { updateHash: false });
  renderFirstReadChecklist();
  renderMcpConfig();
  renderBlockedOrigins();
  renderDefaultActionRules();
  updatePolicyGrantPreview();
  startPolling();

  // If opened with ?token= directly, exchange into HttpOnly cookie and strip token from URL bar.
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get("token");
  if (queryToken) {
    const cleanUrl = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, "", cleanUrl);
    try {
      const ok = await exchangeAdminToken(queryToken.trim());
      if (!ok) {
        openAuthModal("Check the admin token and try again.");
        return;
      }
    } catch {
      openAuthModal("Can't reach the daemon. Check that HansOnHub is running.");
      return;
    }
  }

  await refreshAll();
}

void bootstrap();
