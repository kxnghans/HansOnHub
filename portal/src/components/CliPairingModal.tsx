import { useState, type FormEvent } from "react";
import { PortalModal } from "./Modals";
import {
  detectBrowserPlatform,
  isValidNodeId,
  type CliPairingParams,
} from "../utils/cli-pairing";

export function CliPairingModal({
  params,
  onPair,
  onClose,
}: {
  params: CliPairingParams;
  onPair: (input: {
    port: number;
    state: string;
    nodeId: string;
    name: string;
    platform: string;
  }) => Promise<{ nodeId: string }>;
  onClose: () => void;
}) {
  const [nodeId, setNodeId] = useState(params.suggestedNodeId);
  const [name, setName] = useState(params.suggestedNodeId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pairedNodeId, setPairedNodeId] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanId = nodeId.trim().toLowerCase();
    if (!isValidNodeId(cleanId)) {
      setError("Node ID must start with a letter or digit and use only a-z, 0-9, -, or _ (max 64 chars).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await onPair({
        port: params.port,
        state: params.state,
        nodeId: cleanId,
        name: name.trim() || cleanId,
        platform: detectBrowserPlatform(),
      });
      setPairedNodeId(res.nodeId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not pair this computer. Re-run `hansonhub login` if the CLI listener timed out."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <PortalModal
      icon="laptop"
      open
      onClose={onClose}
      title={pairedNodeId ? "Device paired" : "Pair this computer"}
    >
      <div className="modal-body">
        {pairedNodeId ? (
          <>
            <p>
              <strong>{pairedNodeId}</strong> is now paired to your HansOnHub account. Return to your
              terminal to finish guided setup or start the daemon.
            </p>
            <div className="row-actions">
              <button type="button" className="btn-primary btn-sm" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <form className="vault-custom-form" onSubmit={(e) => void submit(e)}>
            <p className="card-sub">
              Authorize <code>hansonhub login</code> on this computer. Its pairing token is sent directly to{" "}
              <code>localhost:{params.port}</code> and stored in your OS Keychain.
            </p>
            <label className="vault-copy">
              Device ID
              <input
                className="text-input"
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                required
                disabled={busy}
                spellCheck={false}
              />
            </label>
            <label className="vault-copy">
              Display name
              <input
                className="text-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={busy}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="row-actions">
              <button type="button" className="btn-secondary btn-sm" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-sm" disabled={busy}>
                {busy ? "Pairing…" : "Authorize & pair"}
              </button>
            </div>
          </form>
        )}
      </div>
    </PortalModal>
  );
}
