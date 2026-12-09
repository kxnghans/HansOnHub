"use strict";

const state = {
  activeTab: "overview",
  authenticated: false,
  status: null,
  profiles: [],
  clients: [],
  policies: [],
  approvals: [],
  auditLogs: [],
  settings: { telemetryEnabled: false, updatedAt: "" },
  pollTimer: null,
};

const els = {
  daemonHealthBadge: document.getElementById("daemon-health-badge"),
  loopbackBadge: document.getElementById("loopback-badge"),
  pendingCountPill: document.getElementById("pending-count-pill"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  refreshAllBtn: document.getElementById("refresh-all-btn"),
  toastRegion: document.getElementById("toast-region"),

  // Overview
  kpiDaemon: document.getElementById("kpi-daemon"),
  kpiDaemonMeta: document.getElementById("kpi-daemon-meta"),
  kpiBrowsers: document.getElementById("kpi-browsers"),
  kpiProfilesMeta: document.getElementById("kpi-profiles-meta"),
  kpiPolicies: document.getElementById("kpi-policies"),
  kpiClientsMeta: document.getElementById("kpi-clients-meta"),
  kpiApprovals: document.getElementById("kpi-approvals"),
  mcpEndpointPill: document.getElementById("mcp-endpoint-pill"),
  snippetHttp: document.getElementById("snippet-http"),
  snippetStdio: document.getElementById("snippet-stdio"),
  copyHttpSnippetBtn: document.getElementById("copy-http-snippet-btn"),
  copyStdioSnippetBtn: document.getElementById("copy-stdio-snippet-btn"),
  browserKindBadge: document.getElementById("browser-kind-badge"),
  browserPathText: document.getElementById("browser-path-text"),
  stopDaemonBtn: document.getElementById("stop-daemon-btn"),

  // Profiles
  createProfileForm: document.getElementById("create-profile-form"),
  profileNameInput: document.getElementById("profile-name-input"),
  profileIdInput: document.getElementById("profile-id-input"),
  profilesSummaryCount: document.getElementById("profiles-summary-count"),
  profilesList: document.getElementById("profiles-list"),

  // Clients & Policies
  tokenBanner: document.getElementById("token-banner"),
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
  policiesSummaryCount: document.getElementById("policies-summary-count"),
  policiesTableBody: document.getElementById("policies-table-body"),

  // Approvals
  approvalStatusFilter: document.getElementById("approval-status-filter"),
  refreshApprovalsBtn: document.getElementById("refresh-approvals-btn"),
  approvalsList: document.getElementById("approvals-list"),

  // Privacy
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
  resetModal: document.getElementById("reset-modal"),
  resetForm: document.getElementById("reset-form"),
  resetConfirmInput: document.getElementById("reset-confirm-input"),
  cancelResetBtn: document.getElementById("cancel-reset-btn"),
};

function showToast(message, isError = false) {
  const node = document.createElement("div");
  node.className = isError ? "toast is-error" : "toast";
  node.textContent = message;
  els.toastRegion.appendChild(node);
  window.setTimeout(() => {
    node.remove();
  }, 3500);
}

function clearElement(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function createBadge(text, variant) {
  const span = document.createElement("span");
  span.className = `badge badge-${variant}`;
  span.textContent = text;
  return span;
}

function formatTimestamp(iso) {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

function formatUptime(seconds) {
  if (typeof seconds !== "number" || seconds < 0) {
    return "—";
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

async function copyToClipboard(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied`);
  } catch {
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
    openAuthModal();
    throw new Error("Admin authentication required");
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

/* Theme Handling */
function initTheme() {
  const saved = window.localStorage.getItem("hanson-theme");
  const prefersDark =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
  els.themeToggleBtn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  window.localStorage.setItem("hanson-theme", next);
  els.themeToggleBtn.textContent = next === "dark" ? "Light Mode" : "Dark Mode";
}

/* Tab Navigation */
function setActiveTab(tabName) {
  state.activeTab = tabName;
  const tabButtons = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");

  tabButtons.forEach((btn) => {
    const isMatch = btn.dataset.tab === tabName;
    btn.classList.toggle("is-active", isMatch);
    btn.setAttribute("aria-selected", isMatch ? "true" : "false");
  });

  panels.forEach((panel) => {
    panel.classList.toggle("is-hidden", panel.id !== `panel-${tabName}`);
  });
}

/* Auth Modal */
function openAuthModal(errorMessage = "") {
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
}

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
  return true;
}

/* Rendering */
function renderOverview() {
  const status = state.status;
  if (!status) {
    return;
  }

  els.daemonHealthBadge.textContent = status.ok ? "Running" : "Degraded";
  els.daemonHealthBadge.className = status.ok ? "badge badge-ok" : "badge badge-danger";
  els.loopbackBadge.textContent = `${status.host}:${status.port}`;

  els.kpiDaemon.textContent = `v${status.version}`;
  els.kpiDaemonMeta.textContent = `PID ${status.pid} · up ${formatUptime(status.uptimeSeconds)}`;
  els.kpiBrowsers.textContent = String(status.activeBrowsersCount);
  els.kpiProfilesMeta.textContent = `${status.profilesCount} profiles configured`;
  els.kpiPolicies.textContent = String(status.activePoliciesCount);
  els.kpiClientsMeta.textContent = `${status.clientsCount} active MCP clients`;
  els.kpiApprovals.textContent = String(status.pendingApprovalsCount);

  if (status.pendingApprovalsCount > 0) {
    els.pendingCountPill.textContent = String(status.pendingApprovalsCount);
    els.pendingCountPill.classList.remove("is-hidden");
  } else {
    els.pendingCountPill.classList.add("is-hidden");
  }

  if (status.onboarding) {
    els.mcpEndpointPill.textContent = status.onboarding.mcpHttpUrl;
    els.snippetHttp.textContent = status.onboarding.snippets.streamableHttpJson;
    els.snippetStdio.textContent = status.onboarding.snippets.stdioJson;
  }

  if (status.browserDiscovery) {
    els.browserKindBadge.textContent = status.browserDiscovery.kind;
    els.browserKindBadge.className = "badge badge-ok";
    const versionSuffix = status.browserDiscovery.version
      ? ` (${status.browserDiscovery.version})`
      : "";
    els.browserPathText.textContent = `${status.browserDiscovery.executablePath}${versionSuffix}`;
  } else {
    els.browserKindBadge.textContent = "Not Found";
    els.browserKindBadge.className = "badge badge-warn";
    els.browserPathText.textContent = "No Chromium-family binary detected on host.";
  }
}

function renderProfiles() {
  clearElement(els.profilesList);
  els.profilesSummaryCount.textContent = `${state.profiles.length} profiles`;

  if (state.profiles.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No browser profiles yet. Create one above to launch a dedicated Chromium session.";
    els.profilesList.appendChild(empty);
    return;
  }

  for (const profile of state.profiles) {
    const item = document.createElement("div");
    item.className = "list-item";

    const main = document.createElement("div");
    main.className = "list-item-main";

    const title = document.createElement("p");
    title.className = "list-item-title";
    title.textContent = profile.name;

    const statusBadge = profile.browserRunning
      ? createBadge(profile.attached ? "running · attached" : "running", "ok")
      : createBadge("browser_stopped", "neutral");
    title.appendChild(statusBadge);

    const meta = document.createElement("p");
    meta.className = "list-item-meta";
    const cdpInfo = profile.cdpPort ? ` · CDP :${profile.cdpPort}` : "";
    meta.textContent = `ID: ${profile.id}${cdpInfo}`;

    main.appendChild(title);
    main.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "list-item-actions";

    const launchBtn = document.createElement("button");
    launchBtn.type = "button";
    launchBtn.className = "btn btn-primary btn-sm";
    launchBtn.textContent = profile.browserRunning ? "Reattach" : "Launch";
    launchBtn.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}/launch`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        showToast(`Profile "${profile.name}" launched`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "btn btn-secondary btn-sm";
    stopBtn.textContent = "Stop";
    stopBtn.disabled = !profile.browserRunning;
    stopBtn.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}/stop`, {
          method: "POST",
        });
        showToast(`Profile "${profile.name}" stopped`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-danger-outline btn-sm";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.id)}`, {
          method: "DELETE",
        });
        showToast(`Profile "${profile.name}" deleted`);
        await refreshAll();
      } catch (err) {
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

function renderClientsAndSelectors() {
  clearElement(els.clientsList);
  const activeClients = state.clients.filter((c) => !c.revokedAt);
  els.clientsSummaryCount.textContent = `${activeClients.length} active`;

  if (state.clients.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No MCP clients registered yet.";
    els.clientsList.appendChild(empty);
  } else {
    for (const client of state.clients) {
      const item = document.createElement("div");
      item.className = "list-item";

      const main = document.createElement("div");
      main.className = "list-item-main";

      const title = document.createElement("p");
      title.className = "list-item-title";
      title.textContent = client.name;
      title.appendChild(
        client.revokedAt ? createBadge("revoked", "danger") : createBadge("active", "ok")
      );

      const meta = document.createElement("p");
      meta.className = "list-item-meta";
      meta.textContent = `ID: ${client.id} · Prefix: ${client.tokenPrefix}…`;

      main.appendChild(title);
      main.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "list-item-actions";

      if (!client.revokedAt) {
        const revokeBtn = document.createElement("button");
        revokeBtn.type = "button";
        revokeBtn.className = "btn btn-danger-outline btn-sm";
        revokeBtn.textContent = "Revoke";
        revokeBtn.addEventListener("click", async () => {
          try {
            await apiRequest(`/api/clients/${encodeURIComponent(client.id)}`, {
              method: "DELETE",
            });
            showToast(`Client "${client.name}" revoked`);
            await refreshAll();
          } catch (err) {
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

  // Update policy form dropdowns preserving previous selection when possible.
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
}

function renderPolicies() {
  clearElement(els.policiesTableBody);
  els.policiesSummaryCount.textContent = `${state.policies.length} active`;

  if (state.policies.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "muted-text";
    td.textContent = "No active origin policies. All origins are denied by default.";
    tr.appendChild(td);
    els.policiesTableBody.appendChild(tr);
    return;
  }

  const clientNames = new Map(state.clients.map((c) => [c.id, c.name]));
  const profileNames = new Map(state.profiles.map((p) => [p.id, p.name]));

  for (const policy of state.policies) {
    const tr = document.createElement("tr");

    const tdClient = document.createElement("td");
    tdClient.textContent = clientNames.get(policy.clientId) || policy.clientId;

    const tdProfile = document.createElement("td");
    tdProfile.textContent = profileNames.get(policy.profileId) || policy.profileId;

    const tdOrigin = document.createElement("td");
    tdOrigin.className = "mono-cell";
    tdOrigin.textContent = policy.origin;

    const tdRead = document.createElement("td");
    tdRead.appendChild(
      policy.readAllowed ? createBadge("allowed", "ok") : createBadge("denied", "neutral")
    );

    const tdInteract = document.createElement("td");
    const modeVariant =
      policy.interactMode === "allow"
        ? "warn"
        : policy.interactMode === "approve"
          ? "teal"
          : "neutral";
    tdInteract.appendChild(createBadge(policy.interactMode, modeVariant));

    const tdActions = document.createElement("td");
    const revokeBtn = document.createElement("button");
    revokeBtn.type = "button";
    revokeBtn.className = "btn btn-danger-outline btn-sm";
    revokeBtn.textContent = "Revoke";
    revokeBtn.addEventListener("click", async () => {
      try {
        await apiRequest(`/api/policies/${encodeURIComponent(policy.id)}`, {
          method: "DELETE",
        });
        showToast(`Revoked policy for ${policy.origin}`);
        await refreshAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    tdActions.appendChild(revokeBtn);

    tr.appendChild(tdClient);
    tr.appendChild(tdProfile);
    tr.appendChild(tdOrigin);
    tr.appendChild(tdRead);
    tr.appendChild(tdInteract);
    tr.appendChild(tdActions);
    els.policiesTableBody.appendChild(tr);
  }
}

function renderApprovals() {
  clearElement(els.approvalsList);

  if (state.approvals.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No write approval requests match this filter.";
    els.approvalsList.appendChild(empty);
    return;
  }

  for (const approval of state.approvals) {
    const item = document.createElement("div");
    item.className = "list-item";

    const main = document.createElement("div");
    main.className = "list-item-main";

    const title = document.createElement("p");
    title.className = "list-item-title";
    title.textContent = `${approval.actionType.toUpperCase()} on ${approval.origin}`;

    const badgeVariant =
      approval.status === "pending"
        ? "warn"
        : approval.status === "approved" || approval.status === "consumed"
          ? "ok"
          : "danger";
    title.appendChild(createBadge(approval.status, badgeVariant));

    const meta = document.createElement("p");
    meta.className = "list-item-meta";
    meta.textContent = `Target: ${approval.targetSummary} · Client: ${approval.clientId} · Profile: ${approval.profileId} · Expires: ${formatTimestamp(approval.expiresAt)}`;

    main.appendChild(title);
    main.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "list-item-actions";

    if (approval.status === "pending") {
      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "btn btn-primary btn-sm";
      approveBtn.textContent = "Approve Once";
      approveBtn.addEventListener("click", async () => {
        try {
          await apiRequest(`/api/approvals/${encodeURIComponent(approval.id)}/approve`, {
            method: "POST",
          });
          showToast("Approval granted (single-use)");
          await refreshAll();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      const denyBtn = document.createElement("button");
      denyBtn.type = "button";
      denyBtn.className = "btn btn-danger-outline btn-sm";
      denyBtn.textContent = "Deny";
      denyBtn.addEventListener("click", async () => {
        try {
          await apiRequest(`/api/approvals/${encodeURIComponent(approval.id)}/deny`, {
            method: "POST",
          });
          showToast("Approval denied");
          await refreshAll();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      actions.appendChild(approveBtn);
      actions.appendChild(denyBtn);
    }

    item.appendChild(main);
    item.appendChild(actions);
    els.approvalsList.appendChild(item);
  }
}

function renderPrivacy() {
  const enabled = Boolean(state.settings && state.settings.telemetryEnabled);
  els.telemetryToggle.checked = enabled;
  els.telemetryStateLabel.textContent = enabled ? "ON" : "OFF";

  clearElement(els.auditTableBody);

  if (state.auditLogs.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "muted-text";
    td.textContent = "No audit records recorded yet.";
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
    tdClient.textContent = row.clientId || "—";

    const tdProfile = document.createElement("td");
    tdProfile.textContent = row.profileId || "—";

    const tdOrigin = document.createElement("td");
    tdOrigin.className = "mono-cell";
    tdOrigin.textContent = row.origin || "—";

    const tdDecision = document.createElement("td");
    const variant =
      row.decision === "allow"
        ? "ok"
        : row.decision === "pending_approval"
          ? "warn"
          : "danger";
    tdDecision.appendChild(createBadge(row.decision, variant));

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
async function loadApprovals() {
  const filter = els.approvalStatusFilter.value;
  const query = filter ? `?status=${encodeURIComponent(filter)}` : "";
  const data = await apiRequest(`/api/approvals${query}`);
  state.approvals = data.approvals || [];
  renderApprovals();
}

async function refreshAll() {
  try {
    const statusData = await apiRequest("/api/status");
    state.authenticated = true;
    state.status = statusData;

    const [profilesRes, clientsRes, policiesRes, settingsRes, auditRes] = await Promise.all([
      apiRequest("/api/profiles"),
      apiRequest("/api/clients"),
      apiRequest("/api/policies?activeOnly=true"),
      apiRequest("/api/privacy/settings"),
      apiRequest("/api/privacy/audit?limit=50"),
    ]);

    state.profiles = profilesRes.profiles || [];
    state.clients = clientsRes.clients || [];
    state.policies = policiesRes.policies || [];
    state.settings = settingsRes.settings || { telemetryEnabled: false };
    state.auditLogs = auditRes.auditLogs || [];

    renderOverview();
    renderProfiles();
    renderClientsAndSelectors();
    renderPolicies();
    renderPrivacy();
    await loadApprovals();
  } catch (err) {
    if (state.authenticated) {
      showToast(err.message || "Failed to refresh dashboard", true);
    }
  }
}

/* Event Wiring */
function bindEvents() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setActiveTab(btn.dataset.tab || "overview");
    });
  });

  els.themeToggleBtn.addEventListener("click", toggleTheme);
  els.refreshAllBtn.addEventListener("click", () => {
    void refreshAll();
  });

  els.copyHttpSnippetBtn.addEventListener("click", () => {
    void copyToClipboard(els.snippetHttp.textContent || "", "HTTP MCP config");
  });

  els.copyStdioSnippetBtn.addEventListener("click", () => {
    void copyToClipboard(els.snippetStdio.textContent || "", "Stdio MCP config");
  });

  els.copyCreatedTokenBtn.addEventListener("click", () => {
    void copyToClipboard(els.createdTokenValue.textContent || "", "Client bearer token");
  });

  els.dismissTokenBannerBtn.addEventListener("click", () => {
    els.createdTokenValue.textContent = "";
    els.tokenBanner.classList.add("is-hidden");
  });

  els.stopDaemonBtn.addEventListener("click", async () => {
    try {
      await apiRequest("/api/daemon/stop", { method: "POST" });
      showToast("Daemon stopping; running Chromium sessions remain alive");
      els.daemonHealthBadge.textContent = "Stopped";
      els.daemonHealthBadge.className = "badge badge-neutral";
    } catch (err) {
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

  els.createClientForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = els.clientNameInput.value.trim();
    if (!name) {
      return;
    }

    try {
      const created = await apiRequest("/api/clients", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      els.clientNameInput.value = "";
      els.createdTokenValue.textContent = created.token;
      els.tokenBanner.classList.remove("is-hidden");
      showToast(`Client "${name}" created`);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.grantPolicyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const clientId = els.policyClientSelect.value;
    const profileId = els.policyProfileSelect.value;
    const origin = els.policyOriginInput.value.trim();
    const interactMode = els.policyInteractSelect.value;
    const readAllowed = els.policyReadCheckbox.checked;

    if (!clientId || !profileId || !origin) {
      showToast("Select a client, profile, and valid origin URL", true);
      return;
    }

    try {
      await apiRequest("/api/policies", {
        method: "POST",
        body: JSON.stringify({ clientId, profileId, origin, readAllowed, interactMode }),
      });
      els.policyOriginInput.value = "";
      showToast("Origin policy saved");
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.approvalStatusFilter.addEventListener("change", () => {
    void loadApprovals();
  });

  els.refreshApprovalsBtn.addEventListener("click", () => {
    void loadApprovals();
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
      showToast(`Telemetry ${telemetryEnabled ? "enabled" : "disabled"}`);
    } catch (err) {
      els.telemetryToggle.checked = !telemetryEnabled;
      showToast(err.message, true);
    }
  });

  els.exportPrivacyBtn.addEventListener("click", async () => {
    try {
      const response = await fetch("/api/privacy/export", { credentials: "same-origin" });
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

  els.openResetModalBtn.addEventListener("click", () => {
    els.resetConfirmInput.value = "";
    els.resetModal.classList.remove("is-hidden");
    els.resetConfirmInput.focus();
  });

  els.cancelResetBtn.addEventListener("click", () => {
    els.resetModal.classList.add("is-hidden");
  });

  els.resetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const confirm = els.resetConfirmInput.value.trim();
    if (confirm !== "RESET_LOCAL_DATA") {
      showToast("Type RESET_LOCAL_DATA exactly to confirm", true);
      return;
    }

    try {
      await apiRequest("/api/privacy/reset", {
        method: "POST",
        body: JSON.stringify({ confirm }),
      });
      els.resetModal.classList.add("is-hidden");
      showToast("Local guest data reset");
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  els.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = els.adminTokenInput.value.trim();
    if (!token) {
      return;
    }

    const ok = await exchangeAdminToken(token);
    if (!ok) {
      openAuthModal("Invalid admin token. Please check admin.token and try again.");
      return;
    }
    showToast("Authenticated to local daemon");
    await refreshAll();
  });
}

async function bootstrap() {
  initTheme();
  bindEvents();

  // If opened with ?token= directly, exchange into HttpOnly cookie and strip token from URL bar.
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get("token");
  if (queryToken) {
    window.history.replaceState({}, "", window.location.pathname);
    const ok = await exchangeAdminToken(queryToken.trim());
    if (!ok) {
      openAuthModal("Bootstrap token was rejected.");
      return;
    }
  }

  await refreshAll();

  state.pollTimer = window.setInterval(() => {
    if (state.authenticated && state.activeTab === "approvals") {
      void loadApprovals();
    }
  }, 5000);
}

void bootstrap();
