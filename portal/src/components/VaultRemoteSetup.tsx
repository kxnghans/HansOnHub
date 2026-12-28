import { useState, type FormEvent } from "react";
import { Select } from "@hansonhub/ui";
import type { VaultSetupMessage, VaultSetupTicket, VaultSetupPurpose } from "../../../src/contracts/vault-setup";
import { VaultSetupBindingSchema, VaultSetupConnectSchema } from "../../../src/contracts/vault-setup";
import type { PortalAdapter } from "../types";
import { newVaultSetupChallenge, parseDeviceSetupCode, sealVaultSetup } from "../utils/vault-setup";
import { PortalIcon } from "./Icons";
import { InfisicalApiForm } from "./InfisicalApiForm";

export function VaultRemoteSetup({
  adapter, devices, profiles, clients = [], targetNode, targetProvider, onComplete, initiallyOpen,
}: {
  adapter: PortalAdapter;
  initiallyOpen?: boolean;
  onComplete?: () => Promise<void>;
  targetNode?: string;
  targetProvider?: "bitwarden" | "infisical";
  clients?: Array<{ id: string; nodeId?: string; name: string }>;
  devices: Array<{ id: string; name: string }>;
  profiles: Array<{ id: string; nodeId?: string; name: string; isProtected?: boolean }>;
}) {
  const [raw, setRaw] = useState("");
  const [ticket, setTicket] = useState<VaultSetupTicket>();
  const [purpose, setPurpose] = useState<VaultSetupPurpose>(targetProvider === "bitwarden" ? "unlock_bitwarden" : "connect");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [didComplete, setDidComplete] = useState(false);
  const [login, setLogin] = useState(false);
  const [username, setUsername] = useState("");
  const [clientId, setClientId] = useState("");
  const [bindProfile, setBindProfile] = useState("");
  const [bindOrigin, setBindOrigin] = useState("");
  const [bindKey, setBindKey] = useState("");
  const [bindVault, setBindVault] = useState("infisical-api");

  async function send(address: VaultSetupTicket, message: VaultSetupMessage) {
    if (!adapter.sendVaultSetupEnvelope) throw new Error("Remote setup unavailable.");
    return adapter.sendVaultSetupEnvelope(address.nodeId, await sealVaultSetup(address, message));
  }
  async function createCode() {
    setBusy(true); setRaw(""); setStatus("");
    try { setRaw(JSON.stringify(await adapter.createVaultSetupTicket?.(purpose))); }
    catch { setStatus("Connect this device to Relay before generating a setup code."); }
    finally { setBusy(false); }
  }
  async function verify(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setTicket(undefined); setStatus(""); setDidComplete(false);
    try {
      const code = parseDeviceSetupCode(raw);
      if (targetNode && code.nodeId !== targetNode) throw new Error("Wrong device.");
      if (targetProvider && (targetProvider === "bitwarden") !== (code.purpose === "unlock_bitwarden")) {
        throw new Error("Wrong provider.");
      }
      if (!devices.some(device => device.id === code.nodeId)) throw new Error("Unpaired device.");
      const challenge = newVaultSetupChallenge();
      const proof = await send(code, { action: "check", nodeId: code.nodeId, secret: code.secret, challenge });
      if (proof.challenge !== challenge) throw new Error("Device did not prove possession.");
      setLogin(false); setUsername(""); setClientId(""); setBindKey(""); setBindProfile(""); setBindOrigin("");
      setTicket(code);
    } catch {
      setStatus("Could not verify the paired device. Generate a fresh code in that device’s Guest Console.");
    } finally { setBusy(false); setRaw(""); }
  }
  async function apply(message:
    { action: "unlock_bitwarden"; input: { password: string } } |
    { action: "connect"; input: ReturnType<typeof VaultSetupConnectSchema.parse> } |
    { action: "bind"; input: ReturnType<typeof VaultSetupBindingSchema.parse> }
  ) {
    if (!ticket || !devices.some(device => device.id === ticket.nodeId) || (targetNode && ticket.nodeId !== targetNode) || message.action !== ticket.purpose) throw new Error("Verify a new setup code.");
    const nonce = newVaultSetupChallenge();
    let confirmation: Record<string, unknown>;
    try {
      confirmation = await send(ticket, { ...message, nodeId: ticket.nodeId, secret: ticket.secret, receipt: nonce });
    } catch (err) {
      setStatus("The device did not confirm the save. Check its local vault settings before retrying.");
      throw err;
    } finally {
      setTicket(undefined);
    }
    if (confirmation.complete !== true || confirmation.receipt !== nonce) {
      setStatus("The device did not confirm the save. Check its local vault settings before retrying.");
      throw new Error("Device did not confirm the update.");
    }
    setDidComplete(true);
    void onComplete?.().catch(() => undefined);
  }
  if (!adapter.createVaultSetupTicket && !adapter.sendVaultSetupEnvelope) return null;
  return <details open={initiallyOpen || undefined} className="vault-custom-disclosure">
    <summary className="vault-row">
      <span className="vault-identity">
        <span className="icon-bay" aria-hidden="true"><PortalIcon name="smartphone" size={16} /></span>
        <span className="vault-copy">
          <strong>{targetProvider === "bitwarden" ? "Unlock Bitwarden on a paired device"
            : targetProvider === "infisical" ? "Connect Infisical or bind a site" : "Set up from another device"}</strong>
          <small>One-time encrypted setup code</small>
        </span>
      </span>
      <div className="vault-actions">
        <PortalIcon name="chevronDown" className="disclosure-caret" />
      </div>
    </summary>
    <div className="vault-custom-form vault-detail-panel">
    {adapter.createVaultSetupTicket ? <>
      <small>Generate a one-use code on the device that owns this vault. Paste it only into your own signed-in HansOnHub Portal. A new code invalidates the last.</small>
      <Select className="select-input" aria-label="Setup purpose" value={purpose} onChange={e => { setPurpose(e.target.value as VaultSetupPurpose); setRaw(""); }}>
        <option value="unlock_bitwarden">Unlock Bitwarden</option><option value="connect">Connect Infisical</option><option value="bind">Bind a site</option>
      </Select>
      <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void createCode()}>Generate 5-minute code</button>
      {raw && <textarea className="text-input" aria-label="One-time device setup code" readOnly value={raw} onFocus={e => e.target.select()} />}
    </> : <>
      {!ticket && !didComplete && <form className="vault-custom-form" onSubmit={e => void verify(e)}>
        <label>In Vaults, choose “Set up from another device”. Paste the five-minute code here.
          <input className="text-input" type="password" autoComplete="off" maxLength={2048} required value={raw} onChange={e => setRaw(e.target.value)} />
        </label>
        <button className="btn-secondary btn-sm" type="submit" disabled={busy}>{busy ? "Verifying…" : "Verify device"}</button>
      </form>}
      {didComplete && <p role="status">The paired device confirmed the update. <button className="btn-secondary btn-sm" type="button" onClick={() => setDidComplete(false)}>Use another code</button></p>}
      {ticket && <small>Verified: {devices.find(device => device.id === ticket.nodeId)?.name}. <button className="btn-secondary btn-sm" type="button" onClick={() => setTicket(undefined)}>Cancel remote setup</button></small>}
      {ticket?.purpose === "unlock_bitwarden" && (
        <form className="vault-custom-form" onSubmit={event => {
          event.preventDefault();
          if (busy) return;
          const field = event.currentTarget.elements.namedItem("vault-password") as HTMLInputElement;
          const password = field.value;
          field.value = "";
          setBusy(true);
          void apply({ action: "unlock_bitwarden", input: { password } })
            .catch(() => setStatus("Unlock not confirmed. Check the device before generating another code."))
            .finally(() => setBusy(false));
        }}>
          <label>Bitwarden master password
            <input className="text-input" type="password" name="vault-password" autoComplete="off" required maxLength={2048} />
          </label>
          <small>Encrypted for this device. Only the unlocked session is saved in its OS keychain.</small>
          <button type="submit" className="btn-primary btn-sm" disabled={busy}>Unlock Bitwarden</button>
        </form>
      )}
      {ticket?.purpose === "connect" && <InfisicalApiForm sealedRemote onConfigured={() => undefined} configure={async input => {
        const parsed = VaultSetupConnectSchema.parse(input);
        await apply({ action: "connect", input: parsed });
        return { configured: true, authMode: parsed.authMode, folder: parsed.folder ?? "/browser" };
      }} />}
      {ticket?.purpose === "bind" && <form className="vault-custom-form" onSubmit={event => {
        event.preventDefault();
        setBusy(true); setStatus("");
        void Promise.resolve().then(() => apply({ action: "bind", input: VaultSetupBindingSchema.parse({
          profileId: bindProfile, origin: bindOrigin, vault: bindVault, key: bindKey,
          ...(login ? { login: { username, clientId, approveSubmit: true } } : {}),
        }) })).catch(() => setStatus(login ? "Login or save unconfirmed. Check the device and account before trying again." : "The device did not confirm the binding. Check the exact site and scoped key on the device.")).finally(() => {
          setBusy(false); setUsername(""); setBindKey(""); setTicket(undefined);
        });
      }}>
        <label>Profile <Select className="select-input" value={bindProfile} required onChange={e => setBindProfile(e.target.value)}>
          <option value="">Choose profile</option>{profiles.filter(profile => profile.nodeId === ticket.nodeId && !profile.isProtected).map(profile =>
            <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </Select></label>
        <label>Exact HTTPS origin <input className="text-input" type="url" value={bindOrigin} required onChange={e => setBindOrigin(e.target.value)} /></label>
        <label>Provider <Select className="select-input" value={bindVault} onChange={e => setBindVault(e.target.value)}>
          <option value="infisical-api">Infisical Direct API</option><option value="infisical">Infisical CLI</option>
        </Select></label>
        <label>Scoped key name (not the secret) <input className="text-input" required value={bindKey} maxLength={128} autoComplete="off" onChange={e => setBindKey(e.target.value)} /></label>
        <label><input type="checkbox" checked={login} onChange={e => setLogin(e.target.checked)} /> Use this key as a password for the first sign-in</label>
        {login && <>
          <label>Client with the sign-in tab open <Select className="select-input" required value={clientId} onChange={e => setClientId(e.target.value)}>
            <option value="">Choose client</option>
            {clients.filter(c => c.nodeId === ticket.nodeId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select></label>
          <label>Username or email <input className="text-input" required maxLength={160} autoComplete="off" value={username} onChange={e => setUsername(e.target.value)} /></label>
          <small>Approve one sign-in on this client’s active tab at the exact origin above. The device saves the binding only if the site confirms this account.</small>
        </>}
        <button className="btn-primary btn-sm" type="submit" disabled={busy}>{login ? "Approve Bind & Sign In" : "Bind site on device"}</button>
      </form>}
    </>}
    {status && <p role="status">{status}</p>}
    </div>
  </details>;
}
