import { useState } from "react";
import { Select } from "@hansonhub/ui";
import type { LocalProfileChoice, PortalAdapter, PortalProfile } from "../types";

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

  return <details className="form-stack">
    <summary>Manage local browser profiles</summary>
    <form className="form-stack" onSubmit={event => { event.preventDefault(); void run("save"); }}>
      <label>Browser profile
        <Select className="select-input" disabled={busy} value={selection} onChange={event => {
          setSelection(event.target.value);
          setName(event.target.selectedIndex ? event.target.selectedOptions[0]?.text ?? "" : "");
        }}>
          <option value="">Create a managed profile</option>
          {profiles.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
          {choices?.map((entry, i) => <option key={i} value={"attach:" + i}>{entry.name}</option>)}
        </Select>
      </label>
      <label>Display name
        <input className="text-input" value={name} disabled={busy} required maxLength={80}
          onChange={event => setName(event.target.value)} />
      </label>
      {choice?.attachMode === "devtools_active_port" && choice.remoteDebuggingActive && (
        <small>Live remote debugging detected. HansOnHub attaches to your running browser in its own isolated tab without restarting it.</small>
      )}
      {choice?.attachMode === "devtools_active_port" && !choice.remoteDebuggingActive && choice.inspectUrl && (
        <small>Open {choice.inspectUrl} in that browser and toggle Remote debugging on (no restart needed).</small>
      )}
      {choice && <small>Attached profiles start protected. Only attach a browser you trust.</small>}
      <div className="line-row">
        <button className="btn-secondary" type="button" disabled={busy} onClick={() => void run("discover")}>Find browsers</button>
        <button className="btn-primary" disabled={busy || !name.trim()}>{choice ? "Attach" : profile ? "Rename" : "Create"}</button>
        {profile && <button className="link-action" type="button" disabled={busy} onClick={() => void run("remove")}>
          {profile.local?.unmanaged ? "Disconnect" : "Delete"}
        </button>}
      </div>
      <small role="status">{message}</small>
    </form>
  </details>;
}
