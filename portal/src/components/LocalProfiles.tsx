import { useState } from "react";
import { Select } from "@hansonhub/ui";
import type { LocalProfileChoice, PortalAdapter, PortalProfile } from "../types";
import { PortalIcon } from "./Icons";

export function LocalProfiles({ adapter, profiles, refresh }: {
  adapter: PortalAdapter; profiles: PortalProfile[]; refresh: () => Promise<void>;
}) {
  const [choices, setChoices] = useState<LocalProfileChoice[]>();
  const [selection, setSelection] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!adapter.discoverProfiles) return null;
  const profile = profiles.find(item => item.id === selection);
  const choice = choices?.find((_, i) => "attach:" + i === selection);

  async function run(action: "save" | "discover" | "remove") {
    setBusy(true);
    setMessage("");
    try {
      if (action === "discover") {
        const found = await adapter.discoverProfiles!();
        setChoices(found);
        setMessage(found.length ? "Choose a browser profile to attach." : "No local profiles detected.");
        return;
      }
      if (action === "remove" && profile) {
        const warning = profile.local?.unmanaged ? "Disconnect this profile and keep its browser data?" :
          "Permanently delete this profile and its local browser data?";
        if (!window.confirm(warning)) return;
        await adapter.deleteProfile!(profile.id);
      } else if (profile) await adapter.renameProfile!(profile.id, name.trim());
      else if (choice) await adapter.attachProfile!({...choice, name:name.trim()});
      else await adapter.createProfile!(name.trim());
      setName("");
      setSelection("");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update browser profiles.");
    } finally { setBusy(false); }
  }

  return (
    <details className="inline-disclosure">
      <summary className="inline-disclosure-summary">
        <PortalIcon name="sliders" size={14} />
        <span>Manage local browser profiles</span>
      </summary>
      <form className="form-stack modal-section-card" onSubmit={event => { event.preventDefault(); void run("save"); }}>
        <label className="field-group">
          <span className="field-label">Browser profile</span>
          <Select className="select-input" disabled={busy} value={selection} onChange={event => {
            setSelection(event.target.value);
            setName(event.target.selectedIndex ? event.target.selectedOptions[0]?.text ?? "" : "");
          }}>
            <option value="">Create a managed profile</option>
            {profiles.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
            {choices?.map((entry, i) => <option key={i} value={"attach:" + i}>{entry.name}</option>)}
          </Select>
        </label>
        <label className="field-group">
          <span className="field-label">Display name</span>
          <input className="text-input" value={name} disabled={busy} required maxLength={80}
            onChange={event => setName(event.target.value)} />
        </label>
        {choice?.attachMode === "devtools_active_port" && choice.remoteDebuggingActive && (
          <p className="card-sub">Live remote debugging detected. HansOnHub attaches to your running browser in an isolated tab without restarting it.</p>
        )}
        {choice?.attachMode === "devtools_active_port" && !choice.remoteDebuggingActive && choice.inspectUrl && (
          <p className="card-sub">Open <code className="mono">{choice.inspectUrl}</code> in that browser and toggle Remote debugging on (no restart needed).</p>
        )}
        {choice && <p className="card-sub">Attached profiles start protected. Only attach a browser you trust.</p>}
        <div className="row-actions">
          <button className="btn-secondary btn-sm" type="button" disabled={busy} onClick={() => void run("discover")}>Find browsers</button>
          <button className="btn-primary btn-sm" disabled={busy || !name.trim()}>{choice ? "Attach" : profile ? "Rename" : "Create"}</button>
          {profile && <button className="link-action" type="button" disabled={busy} onClick={() => void run("remove")}>
            {profile.local?.unmanaged ? "Disconnect" : "Delete"}
          </button>}
        </div>
        {message && <small className="muted-tag" role="status">{message}</small>}
      </form>
    </details>
  );
}
