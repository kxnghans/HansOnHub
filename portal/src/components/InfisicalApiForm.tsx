import { useState, type FormEvent } from "react";
import type { PortalAdapter } from "../types";

/**
 * Operator-only local form for Direct Local-Daemon Infisical HTTPS API setup.
 * Credentials are posted strictly to loopback and stored in the OS Keychain; zero cloud custody.
 */
export function InfisicalApiForm({
  configure,
  onConfigured,
}: {
  configure: NonNullable<PortalAdapter["configureInfisicalApi"]>;
  onConfigured: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"token" | "universal_auth">("token");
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
        Configure Direct API (no CLI)
      </button>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setStatus("");
    setSaving(true);
    try {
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
    } catch {
      setError("Could not save locally. Check the API URL, project, credentials, and that the OS Keychain is available and unlocked.");
    } finally {
      clearCredentials();
      setSaving(false);
    }
  }

  return (
    <form className="vault-custom-form" onSubmit={(e) => void submit(e)}>
      <strong>Direct Local-Daemon Infisical API</strong>
      <p className="card-sub">Stored in this device’s OS Keychain. Never sent to HansOnHub Cloud.</p>
      <label className="vault-copy">
        Auth mode
        <select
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
        </select>
      </label>
      <label className="vault-copy">
        API URL
        <input className="text-input" type="url" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} required disabled={saving} />
      </label>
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
      {authMode === "token" ? (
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
      )}
      <div className="row-actions">
        <button type="submit" className="btn-primary btn-sm" disabled={saving}>
          {saving ? "Saving…" : "Save to Keychain"}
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
