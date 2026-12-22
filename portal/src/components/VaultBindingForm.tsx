import { useState, type FormEvent } from "react";
import { Select } from "@hansonhub/ui";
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
  const [kind, setKind] = useState<"secret" | "login">("secret");
  const [username, setUsername] = useState("");
  const [label, setLabel] = useState("");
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
    const cleanUsername = username.trim();
    if (kind === "login" && !cleanUsername) {
      setError("Enter the username or email for this site login.");
      return;
    }
    const cleanLabel = label.trim();

    setSaving(true);
    try {
      const response = await bind({
        profileId,
        origin: exactOrigin,
        vault: selected.vault,
        key: selected.key,
        ...(kind === "login" ? { kind: "login", username: cleanUsername } : {}),
        ...(cleanLabel ? { label: cleanLabel } : {}),
      });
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
      <p className="card-sub">
        {kind === "login"
          ? "Only the key name is shown. Secret values stay on this device."
          : "Only the key name is shown. Each use still requires approval."}
      </p>
      <label className="vault-copy">
        Binding type
        <Select className="select-input" value={kind} onChange={(e) => setKind(e.target.value as "secret" | "login")} disabled={saving}>
          <option value="secret">Secret (insert_secret)</option>
          <option value="login">Site login (sign_in)</option>
        </Select>
      </label>
      <label className="vault-copy">
        Profile
        <Select className="select-input" value={profileId} onChange={(e) => setProfileId(e.target.value)} required disabled={saving}>
          <option value="">Choose a profile</option>
          {eligibleProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </Select>
      </label>
      <label className="vault-copy">
        Site origin
        <input className="text-input" type="url" placeholder="https://example.com" value={origin}
          onChange={(e) => setOrigin(e.target.value)} required disabled={saving} spellCheck={false} />
      </label>
      {kind === "login" && (
        <>
          <label className="vault-copy">
            Username or email
            <input className="text-input" value={username} placeholder="you@example.com"
              onChange={(e) => setUsername(e.target.value)} required disabled={saving} spellCheck={false} />
          </label>
          <label className="vault-copy">
            Label (optional)
            <input className="text-input" value={label} placeholder="Site (you@example.com)"
              onChange={(e) => setLabel(e.target.value)} disabled={saving} />
          </label>
        </>
      )}
      <label className="vault-copy">
        Scoped key
        <Select className="select-input" value={keyId} onChange={(e) => setKeyId(e.target.value)} required disabled={saving}>
          <option value="">Choose a key</option>
          {eligible.map((item) => <option key={idOf(item)} value={idOf(item)}>{item.key}{item.folder ? ` (${item.folder})` : ""}</option>)}
        </Select>
      </label>
      <div className="row-actions">
        <button type="submit" className="btn-primary btn-sm" disabled={saving}>
          {saving ? "Saving…" : "Save binding"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">{result}</p>}
    </form>
  );
}

function idOf(item: PortalVaultKeySummary): string {
  return JSON.stringify([item.vault, item.key]);
}
