import { useState, type FormEvent } from "react";
import type { PortalAdapter, PortalDetectedVault } from "../types";

export function BitwardenSetup({ provider, connect, refresh }: {
  provider?: PortalDetectedVault;
  connect: NonNullable<PortalAdapter["connectBitwarden"]>;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const prepare = !provider?.configured;
  const signIn = provider?.diagnostic === "unauthenticated";
  const unlock = provider?.verification === "locked" || provider?.state === "locked";

  if (!provider) return <small>Check this device for Bitwarden first.</small>;
  if (!provider.installed || provider.diagnostic === "runtime_error") {
    return <small>Install the <a href="https://bitwarden.com/help/cli/" target="_blank" rel="noreferrer">Bitwarden CLI</a> on this device, then verify again.</small>;
  }
  if (!prepare && !signIn && !unlock) {
    return <small>Check that <code>bw status</code> works on this device, then verify again.</small>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    form.reset();
    setBusy(true);
    setMessage("");
    try {
      await connect(prepare ? { prepare: true } : {
        ...(signIn ? { email: String(fields.get("email") ?? "").trim() } : {}),
        password: String(fields.get("password") ?? ""),
      });
      await refresh();
      setMessage(prepare ? "Checked the installed CLI." : "Bitwarden confirmed access on this device.");
    } catch {
      setMessage("Access not confirmed. Check the device keychain. For SSO or two-step login, run bw login on this device and verify again.");
    } finally {
      setBusy(false);
    }
  }

  return <form method="post" className="vault-custom-form" onSubmit={submit} autoComplete="off">
    {prepare ? <small>Use the Bitwarden CLI installed on this device.</small> : <>
      {signIn && <label>Bitwarden email
        <input className="text-input" name="email" type="email" required maxLength={254} />
      </label>}
      <label>Bitwarden master password
        <input className="text-input" name="password" type="password" required maxLength={2048} autoComplete="off" />
      </label>
      <small>Only the verified session is saved in this device’s OS keychain. Locking or signing out of the CLI ends access.</small>
      {signIn && <small>For SSO or two-step login, run <code>bw login</code> on this device, then verify again.</small>}
    </>}
    <div className="row-actions">
      <button type="submit" className="btn-primary btn-sm" disabled={busy}>
        {busy ? "Checking…" : prepare ? "Use installed CLI" : signIn ? "Sign in to Bitwarden" : "Unlock Bitwarden"}
      </button>
    </div>
    {message && <small role="status">{message}</small>}
  </form>;
}
