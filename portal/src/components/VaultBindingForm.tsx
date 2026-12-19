import { useState, type FormEvent } from "react";
import type { PortalAdapter, PortalProfile, PortalVaultKeySummary } from "../types";

export function VaultBindingForm({
  keys,
  profiles,
  bind,
  onBound,
}: {
  keys: PortalVaultKeySummary[];
  profiles: PortalProfile[];
  bind: NonNullable<PortalAdapter["bindVaultKey"]>;
  onBound: () => void;
}) {
  const [profileId, setProfileId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [origin, setOrigin] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const eligible = keys.filter((item) => item.canBind === true);
  const eligibleProfiles = profiles.filter((profile) => !profile.isProtected);
  if (!eligible.length || !eligibleProfiles.length) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setResult("");
    const selected = eligible.find((item) => idOf(item) === keyId);
    if (!selected || !eligibleProfiles.some((p) => p.id === profileId)) return;
    let exactOrigin: string;
    try {
      const url = new URL(origin.trim());
      if (url.protocol !== "https:" || url.username || url.password ||
          url.pathname !== "/" || url.search || url.hash || origin.includes("*")) throw new Error("Invalid origin");
      exactOrigin = url.origin;
    } catch {
      setError("Enter one exact HTTPS origin, without a page path or wildcard.");
      return;
    }

    setSaving(true);
    try {
      const response = await bind({ profileId, origin: exactOrigin, vault: selected.vault, key: selected.key });
      if (response.bound !== true) throw new Error("Binding was not confirmed");
      setResult(response.created ? "Binding saved on this device." : "This binding already exists.");
      onBound();
    } catch {
      setError("Couldn't confirm the binding. Check the local vault and profile before retrying.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="vault-custom-form" onSubmit={(event) => void submit(event)}>
      <strong>Bind an Infisical key to a site</strong>
      <p className="card-sub">Only the key name is shown. Each use still requires approval.</p>
      <label className="vault-copy">
        Profile
        <select className="select-input" value={profileId} onChange={(e) => setProfileId(e.target.value)} required disabled={saving}>
          <option value="">Choose a profile</option>
          {eligibleProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </label>
      <label className="vault-copy">
        Site origin
        <input className="text-input" type="url" placeholder="https://example.com" value={origin}
          onChange={(e) => setOrigin(e.target.value)} required disabled={saving} spellCheck={false} />
      </label>
      <label className="vault-copy">
        Scoped key
        <select className="select-input" value={keyId} onChange={(e) => setKeyId(e.target.value)} required disabled={saving}>
          <option value="">Choose a key</option>
          {eligible.map((item) => <option key={idOf(item)} value={idOf(item)}>{item.key}{item.folder ? ` (${item.folder})` : ""}</option>)}
        </select>
      </label>
      <button type="submit" className="btn-primary btn-sm" disabled={saving}>
        {saving ? "Saving…" : "Save binding"}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">{result}</p>}
    </form>
  );
}

function idOf(item: PortalVaultKeySummary): string {
  return JSON.stringify([item.vault, item.key]);
}
