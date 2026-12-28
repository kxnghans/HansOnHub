import { useState, type FormEvent } from "react";
import { Select } from "@hansonhub/ui";
import type { PortalAdapter } from "../types";

/**
 * Operator-only local form for Infisical setup on this device.
 * Supports either Local CLI scope (reusing an existing `infisical login` session with zero tokens)
 * or Direct Local-Daemon HTTPS API stored strictly in the OS Keychain; zero cloud custody.
 */
export function InfisicalApiForm({
  configure,
  configureCli,
  onConfigured,
  sealedRemote = false,
  initiallyOpen = false,
}: {
  configure: NonNullable<PortalAdapter["configureInfisicalApi"]>;
  configureCli?: PortalAdapter["configureInfisicalCli"];
  onConfigured: () => void;
  sealedRemote?: boolean;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen || sealedRemote);
  const [setupMode, setSetupMode] = useState<"cli" | "api">(configureCli && !sealedRemote ? "cli" : "api");
  const [authMode, setAuthMode] = useState<"token" | "universal_auth">("universal_auth");
  const [regionPreset, setRegionPreset] = useState<"us" | "eu" | "custom">("us");
  const [apiUrl, setApiUrl] = useState("https://app.infisical.com");
  const [projectId, setProjectId] = useState("");
  const [environment, setEnvironment] = useState("dev");
  const [folder, setFolder] = useState("/browser");
  const [token, setToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  function clearCredentials() {
    setToken("");
    setClientId("");
    setClientSecret("");
  }

  if (!open) {
    return (
      <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>
        {configureCli && !sealedRemote ? "Configure Infisical (CLI or Direct API)" : "Configure Direct API (no CLI)"}
      </button>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setStatus("");
    setSaving(true);
    try {
      if (setupMode === "cli" && configureCli) {
        const res = await configureCli({
          projectId: projectId.trim(),
          environment: environment.trim(),
          folder: folder.trim() || "/browser",
        });
        setStatus(`Saved Infisical CLI scope (${res.folder}) on this device.`);
        onConfigured();
      } else {
        const res = await configure({
          apiUrl: apiUrl.trim() || "https://app.infisical.com",
          projectId: projectId.trim(),
          environment: environment.trim(),
          folder: folder.trim() || "/browser",
          authMode,
          ...(authMode === "token"
            ? { token: token.trim() }
            : { clientId: clientId.trim(), clientSecret: clientSecret.trim() }),
        });
        setStatus(`Saved Direct API (${res.folder}) to OS Keychain.`);
        onConfigured();
      }
    } catch {
      setError(
        sealedRemote
          ? "The device did not confirm the save. Check its local vault settings and generate a fresh code before retrying."
          : setupMode === "cli"
            ? "Could not save CLI scope. Check that infisical CLI is installed, signed in, and the Project ID is a valid UUID."
            : "Could not save locally. Check the API URL, project, credentials, and that the OS Keychain is available and unlocked.",
      );
    } finally {
      clearCredentials();
      setSaving(false);
    }
  }

  return (
    <form className="vault-custom-form" onSubmit={(e) => void submit(e)}>
      <strong>{setupMode === "cli" && !sealedRemote ? "Infisical CLI scope" : "Infisical Direct API"}</strong>
      <p className="card-sub">
        {sealedRemote
          ? "Encrypted for the paired device before sending. Stored in its OS Keychain."
          : setupMode === "cli"
            ? "Uses your local infisical login session. No tokens stored or sent to HansOnHub Cloud."
            : "Stored in this device’s OS Keychain. Never sent to HansOnHub Cloud."}
      </p>
      {configureCli && !sealedRemote && (
        <label className="vault-copy">
          Connection method
          <Select
            className="select-input"
            value={setupMode}
            onChange={(e) => {
              clearCredentials();
              setError("");
              setStatus("");
              setSetupMode(e.target.value as "cli" | "api");
            }}
            disabled={saving}
          >
            <option value="cli">Local CLI (infisical login)</option>
            <option value="api">Direct API (OS Keychain, no CLI)</option>
          </Select>
        </label>
      )}
      {(setupMode === "api" || sealedRemote) && (
        <>
          <label className="vault-copy">
            Auth mode
            <Select
              className="select-input"
              value={authMode}
              onChange={(e) => {
                clearCredentials();
                setAuthMode(e.target.value as "token" | "universal_auth");
              }}
              disabled={saving}
            >
              <option value="token">Read-only token</option>
              <option value="universal_auth">Machine Identity (Universal Auth)</option>
            </Select>
          </label>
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
        <input className="text-input" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="11111111-1111-4111-8111-111111111111" required disabled={saving} />
      </label>
      <label className="vault-copy">
        Environment
        <input className="text-input" value={environment} onChange={(e) => setEnvironment(e.target.value)} placeholder="dev" required disabled={saving} />
      </label>
      <label className="vault-copy">
        Folder
        <input className="text-input" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="/browser" required disabled={saving} />
      </label>
      {(setupMode === "api" || sealedRemote) && (authMode === "token" ? (
        <label className="vault-copy">
          Read-only token
          <input className="text-input" type="password" value={token} onChange={(e) => setToken(e.target.value)} required disabled={saving} autoComplete="off" />
        </label>
      ) : (
        <>
          <label className="vault-copy">
            Client ID
            <input className="text-input" value={clientId} onChange={(e) => setClientId(e.target.value)} required disabled={saving} autoComplete="off" />
          </label>
          <label className="vault-copy">
            Client Secret
            <input className="text-input" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} required disabled={saving} autoComplete="off" />
          </label>
        </>
      ))}
      <div className="row-actions">
        <button type="submit" className="btn-primary btn-sm" disabled={saving}>
          {saving ? "Saving…" : setupMode === "cli" ? "Save CLI Scope" : "Save to Keychain"}
        </button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => {
          clearCredentials();
          setError("");
          setStatus("");
          setOpen(false);
        }} disabled={saving}>
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </form>
  );
}
