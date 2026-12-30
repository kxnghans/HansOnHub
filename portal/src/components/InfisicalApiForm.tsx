import { useEffect, useState, type FormEvent } from "react";
import { Select } from "@hansonhub/ui";
import type { PortalAdapter, PortalInfisicalDiscoveredProject } from "../types";
import { PortalIcon, type IconName } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

type InfisicalMethod = "universal_auth" | "token" | "cli";

interface InfisicalMethodOption {
  id: InfisicalMethod;
  icon: IconName;
  label: string;
  badge?: string;
  summary: string;
}

const INFISICAL_METHODS: ReadonlyArray<InfisicalMethodOption> = [
  {
    id: "universal_auth",
    icon: "key",
    label: "Universal Auth",
    badge: "Recommended",
    summary: "Client ID & Secret in Keychain — auto-refreshes so sessions stay unlocked.",
  },
  {
    id: "token",
    icon: "lock",
    label: "API Token",
    summary: "Direct read-only HTTPS token in Keychain — fast, rotate on expiry.",
  },
  {
    id: "cli",
    icon: "terminal",
    label: "Local CLI",
    summary: "Opens browser OAuth via infisical login — zero stored keys, manual re-login on expiry.",
  },
];

const INFISICAL_AGENT_PROMPT =
  "Help me connect Infisical to HansOnHub without asking for secrets in chat. Check `hansonhub vault status --json` and inspect my signed-in Infisical workspace via HansOnHub MCP (https://app.infisical.com) to infer my non-secret Region, Project ID, and Environment slug. Configure the non-secret scope locally via `hansonhub vault connect infisical` (or the local Portal), then tell me the single remaining click to sign in with browser OAuth or paste my Universal Auth Client ID/Secret locally.";

function detectRegionPreset(url: string): "us" | "eu" | "custom" {
  const clean = url.trim().replace(/\/+$/, "").toLowerCase();
  if (!clean || clean === "https://app.infisical.com") return "us";
  if (clean === "https://eu.infisical.com") return "eu";
  return "custom";
}

function regionShortLabel(preset: "us" | "eu" | "custom", url: string): string {
  if (preset === "us") return "US Cloud";
  if (preset === "eu") return "EU Cloud";
  try {
    return new URL(url).host;
  } catch {
    return "Custom";
  }
}

/**
 * Operator-only form for Infisical setup on this device (or E2EE remote Direct API setup).
 * Auto-infers existing non-secret scope, discovers projects/environments from credentials,
 * supports 1-tap local browser OAuth (`infisical login`), and keeps advanced fields collapsed.
 */
export function InfisicalApiForm({
  configure,
  configureCli,
  getScope,
  discoverProjects,
  startCliLogin,
  onCopy,
  onConfigured,
  sealedRemote = false,
  initiallyOpen = false,
}: {
  configure: NonNullable<PortalAdapter["configureInfisicalApi"]>;
  configureCli?: PortalAdapter["configureInfisicalCli"];
  getScope?: PortalAdapter["getInfisicalScope"];
  discoverProjects?: PortalAdapter["discoverInfisicalProjects"];
  startCliLogin?: PortalAdapter["startInfisicalCliLogin"];
  onCopy?: (value: string, label: string) => void;
  onConfigured: () => void;
  sealedRemote?: boolean;
  initiallyOpen?: boolean;
}) {
  const canUseCli = Boolean(configureCli && !sealedRemote);
  const methods = canUseCli
    ? INFISICAL_METHODS
    : INFISICAL_METHODS.filter((item) => item.id !== "cli");

  const [open, setOpen] = useState(initiallyOpen || sealedRemote);
  const [method, setMethod] = useState<InfisicalMethod>("universal_auth");
  const [regionPreset, setRegionPreset] = useState<"us" | "eu" | "custom">("us");
  const [apiUrl, setApiUrl] = useState("https://app.infisical.com");
  const [projectId, setProjectId] = useState("");
  const [environment, setEnvironment] = useState("dev");
  const [folder, setFolder] = useState("/browser");
  const [scopeLoaded, setScopeLoaded] = useState(false);
  const [showAdvancedScope, setShowAdvancedScope] = useState(false);
  const [discoveredProjects, setDiscoveredProjects] = useState<PortalInfisicalDiscoveredProject[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [startingCliLogin, setStartingCliLogin] = useState(false);
  const [cliAuthUrl, setCliAuthUrl] = useState("");
  const [token, setToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || sealedRemote || !getScope || scopeLoaded) return;
    let active = true;
    void getScope()
      .then((meta) => {
        if (!active) return;
        setScopeLoaded(true);
        if (meta.apiUrl) {
          setApiUrl(meta.apiUrl);
          setRegionPreset(detectRegionPreset(meta.apiUrl));
        }
        if (meta.projectId) setProjectId(meta.projectId);
        if (meta.environment) setEnvironment(meta.environment);
        if (meta.folder) setFolder(meta.folder);
      })
      .catch(() => {
        if (active) setScopeLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [open, sealedRemote, getScope, scopeLoaded]);

  const activeMethod = methods.find((item) => item.id === method) ?? methods[0]!;
  const selectedProject = discoveredProjects.find((item) => item.id === projectId);
  const hasProjectId = Boolean(projectId.trim());
  const canDiscover = Boolean(
    !sealedRemote &&
      discoverProjects &&
      ((method === "universal_auth" && clientId.trim().length >= 8 && clientSecret.trim().length >= 8) ||
        (method === "token" && token.trim().length >= 8)),
  );

  function clearCredentials() {
    setToken("");
    setClientId("");
    setClientSecret("");
  }

  if (!open) {
    return (
      <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
        {canUseCli ? "Connect or switch auth method" : "Configure Direct API"}
      </button>
    );
  }

  async function runProjectDiscovery(): Promise<PortalInfisicalDiscoveredProject[]> {
    if (!discoverProjects) return [];
    setError("");
    setStatus("");
    setDiscovering(true);
    try {
      const authMode = method === "token" ? "token" : "universal_auth";
      const res = await discoverProjects({
        apiUrl: apiUrl.trim() || "https://app.infisical.com",
        authMode,
        ...(authMode === "token"
          ? { token: token.trim() }
          : { clientId: clientId.trim(), clientSecret: clientSecret.trim() }),
      });
      const list = res.projects ?? [];
      setDiscoveredProjects(list);
      if (list.length === 0) {
        setShowAdvancedScope(true);
        setStatus("Credentials accepted, but no projects were returned automatically — enter your Project ID below.");
        return [];
      }
      const picked = list.find((item) => item.id === projectId.trim()) ?? list[0]!;
      setProjectId(picked.id);
      if (picked.environments.length > 0 && !picked.environments.some((env) => env.slug === environment)) {
        setEnvironment(picked.environments[0]!.slug);
      }
      setStatus(
        list.length === 1
          ? `Found project "${picked.name}" (${picked.environments[0]?.slug ?? environment}) automatically.`
          : `Found ${list.length} projects — choose your project and environment below.`,
      );
      return list;
    } catch {
      setError("Could not reach Infisical with those credentials. Check Region/API host and keys.");
      return [];
    } finally {
      setDiscovering(false);
    }
  }

  async function handleStartCliBrowserLogin() {
    if (!startCliLogin) return;
    setError("");
    setStatus("");
    setCliAuthUrl("");
    setStartingCliLogin(true);
    try {
      const res = await startCliLogin({ apiUrl: apiUrl.trim() || "https://app.infisical.com" });
      if (res.authUrl) {
        setCliAuthUrl(res.authUrl);
      }
      setStatus(
        res.authUrl
          ? "Browser sign-in started. Finish signing in with Google/SSO in the opened tab, then click Verify now."
          : "Started infisical login on this device. Finish OAuth in your browser, then click Verify now.",
      );
    } catch {
      setError("Could not start infisical login. Check that @infisical/cli is installed on this device.");
    } finally {
      setStartingCliLogin(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setStatus("");

    let resolvedProjectId = projectId.trim();
    let resolvedEnvironment = environment.trim() || "dev";

    // Auto-discover project when omitted so operators never have to copy-paste UUIDs manually.
    if (method !== "cli" && !resolvedProjectId && canDiscover) {
      const found = await runProjectDiscovery();
      if (found.length === 1) {
        resolvedProjectId = found[0]!.id;
        resolvedEnvironment = found[0]!.environments[0]?.slug ?? resolvedEnvironment;
      } else {
        return;
      }
    }

    if (!resolvedProjectId) {
      setShowAdvancedScope(true);
      setError("Enter a Project ID or click Find projects first.");
      return;
    }

    setSaving(true);
    try {
      if (method === "cli" && configureCli) {
        const res = await configureCli({
          projectId: resolvedProjectId,
          environment: resolvedEnvironment,
          folder: folder.trim() || "/browser",
        });
        setStatus(`Saved Infisical CLI scope (${res.folder}) on this device.`);
        onConfigured();
      } else {
        const authMode = method === "token" ? "token" : "universal_auth";
        const res = await configure({
          apiUrl: apiUrl.trim() || "https://app.infisical.com",
          projectId: resolvedProjectId,
          environment: resolvedEnvironment,
          folder: folder.trim() || "/browser",
          authMode,
          ...(authMode === "token"
            ? { token: token.trim() }
            : { clientId: clientId.trim(), clientSecret: clientSecret.trim() }),
        });
        setStatus(`Saved ${authMode === "universal_auth" ? "Universal Auth" : "Direct API"} (${res.folder}) to OS Keychain.`);
        onConfigured();
      }
    } catch {
      setError(
        sealedRemote
          ? "The device did not confirm the save. Check its local vault settings and generate a fresh code before retrying."
          : method === "cli"
            ? "Could not save CLI scope. Check that infisical CLI is installed, signed in, and the Project ID is a valid UUID."
            : "Could not save locally. Check the API URL, project, credentials, and that the OS Keychain is available and unlocked.",
      );
    } finally {
      clearCredentials();
      setSaving(false);
    }
  }

  const methodOptions: ReadonlyArray<SegmentedOption<InfisicalMethod>> = methods.map((option) => ({
    value: option.id,
    label: option.label,
    icon: option.icon,
    tone: "accent",
  }));

  const scopePillText = [
    method !== "cli" ? regionShortLabel(regionPreset, apiUrl) : null,
    selectedProject?.name ?? (hasProjectId ? `Project …${projectId.trim().slice(-6)}` : "Auto-detect project"),
    environment.trim() || "dev",
    folder.trim() || "/browser",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <form className="vault-inline-flow" onSubmit={(e) => void submit(e)}>
      <div className="vault-method-head">
        <span className="field-label">Connection method</span>
        {activeMethod.badge && <span className="vault-method-badge">{activeMethod.badge}</span>}
      </div>

      <SegmentedControl
        className="vault-method-seg"
        ariaLabel="Infisical connection method"
        role="radiogroup"
        size="sm"
        equalWidth
        disabled={saving || discovering}
        value={method}
        onChange={(nextMethod) => {
          clearCredentials();
          setError("");
          setStatus("");
          setCliAuthUrl("");
          setMethod(nextMethod);
        }}
        options={methodOptions}
      />

      <div key={method} className="vault-method-panel portal-swap-in">
        <p className="vault-method-summary">
          {sealedRemote
            ? `${activeMethod.summary} E2EE sealed to this device.`
            : activeMethod.summary}
        </p>

        {method === "cli" && startCliLogin && (
          <div className="row-actions">
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={startingCliLogin || saving}
              onClick={() => void handleStartCliBrowserLogin()}
            >
              <PortalIcon name="globe" size={14} />
              <span>{startingCliLogin ? "Opening browser…" : "Sign in with browser (Google / SSO)"}</span>
            </button>
            {cliAuthUrl && (
              <a className="btn-secondary btn-sm" href={cliAuthUrl} target="_blank" rel="noreferrer">
                Open login tab
              </a>
            )}
          </div>
        )}

        {method === "token" && (
          <label className="vault-copy">
            Read-only token
            <input className="text-input" type="password" value={token} onChange={(e) => setToken(e.target.value)} required disabled={saving} autoComplete="off" />
          </label>
        )}

        {method === "universal_auth" && (
          <div className="field-row-2">
            <label className="vault-copy">
              Client ID
              <input className="text-input" value={clientId} onChange={(e) => setClientId(e.target.value)} required disabled={saving} autoComplete="off" />
            </label>
            <label className="vault-copy">
              Client Secret
              <input className="text-input" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} required disabled={saving} autoComplete="off" />
            </label>
          </div>
        )}
      </div>

      {discoveredProjects.length > 1 && method !== "cli" && (
        <div className="field-row-2">
          <label className="vault-copy">
            Project
            <Select
              className="select-input"
              value={projectId}
              onChange={(e) => {
                const nextId = e.target.value;
                setProjectId(nextId);
                const nextProj = discoveredProjects.find((item) => item.id === nextId);
                if (nextProj?.environments[0]) {
                  setEnvironment(nextProj.environments[0].slug);
                }
              }}
              disabled={saving}
            >
              {discoveredProjects.map((proj) => (
                <option key={proj.id} value={proj.id}>{proj.name}</option>
              ))}
            </Select>
          </label>
          <label className="vault-copy">
            Environment
            <Select
              className="select-input"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              disabled={saving}
            >
              {(selectedProject?.environments ?? [{ slug: environment || "dev", name: environment || "dev" }]).map((env) => (
                <option key={env.slug} value={env.slug}>{env.name} ({env.slug})</option>
              ))}
            </Select>
          </label>
        </div>
      )}

      <div className="vault-scope-bar">
        <span className="vault-scope-summary mono-truncate" title={scopePillText}>
          {scopePillText}
        </span>
        <div className="vault-scope-actions">
          {method !== "cli" && !sealedRemote && discoverProjects && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={!canDiscover || discovering || saving}
              onClick={() => void runProjectDiscovery()}
            >
              {discovering ? "Finding…" : "Find projects"}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm"
            aria-expanded={showAdvancedScope || (!hasProjectId && sealedRemote)}
            onClick={() => setShowAdvancedScope((prev) => !prev)}
          >
            {showAdvancedScope ? "Hide scope" : "Edit scope"}
          </button>
        </div>
      </div>

      {(showAdvancedScope || (sealedRemote && !hasProjectId)) && (
        <div className="vault-scope-fields">
          {method !== "cli" && (
            <>
              <label className="vault-copy">
                Region / API host
                <Select
                  className="select-input"
                  value={regionPreset}
                  onChange={(e) => {
                    const next = e.target.value as "us" | "eu" | "custom";
                    setRegionPreset(next);
                    if (next === "us") setApiUrl("https://app.infisical.com");
                    else if (next === "eu") setApiUrl("https://eu.infisical.com");
                  }}
                  disabled={saving}
                >
                  <option value="us">Infisical Cloud US (app.infisical.com)</option>
                  <option value="eu">Infisical Cloud EU (eu.infisical.com)</option>
                  {!sealedRemote && <option value="custom">Self-hosted HTTPS URL</option>}
                </Select>
              </label>
              {!sealedRemote && regionPreset === "custom" && (
                <label className="vault-copy">
                  Custom API URL
                  <input className="text-input" type="url" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://infisical.example.com" required disabled={saving} />
                </label>
              )}
            </>
          )}

          <label className="vault-copy">
            Project ID (UUID)
            <input className="text-input" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Auto-filled via Find projects or paste UUID" required={sealedRemote || method === "cli"} disabled={saving} />
          </label>

          <div className="field-row-2">
            <label className="vault-copy">
              Environment
              <input className="text-input" value={environment} onChange={(e) => setEnvironment(e.target.value)} placeholder="dev" required disabled={saving} />
            </label>
            <label className="vault-copy">
              Folder
              <input className="text-input" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="/browser" required disabled={saving} />
            </label>
          </div>
        </div>
      )}

      <div className="row-actions">
        <button type="submit" className="btn-primary btn-sm" disabled={saving || discovering}>
          {saving
            ? "Saving…"
            : method === "cli"
              ? "Save CLI Scope"
              : !hasProjectId && canDiscover
                ? "Find & Connect"
                : "Save to Keychain"}
        </button>
        {onCopy && !sealedRemote && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onCopy(INFISICAL_AGENT_PROMPT, "Infisical agent setup prompt")}
            disabled={saving}
          >
            <PortalIcon name="copy" size={13} />
            <span>Agent prompt</span>
          </button>
        )}
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => {
            clearCredentials();
            setError("");
            setStatus("");
            setOpen(false);
          }}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </form>
  );
}
