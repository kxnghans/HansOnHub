import { Input, Select } from "@hansonhub/ui";
import { useState, type FormEvent } from "react";
import { CommandSetupActions } from "../../components/CommandSetupActions";
import { Connections } from "../../components/Connections";
import { OsIdentityIcon, PortalIcon } from "../../components/Icons";
import { LocalProfiles } from "../../components/LocalProfiles";
import { OtherPortalLink } from "../../components/OtherPortalLink";
import { StatusDot } from "../../components/StatusDot";
import type { useRestoreAction } from "../../components/useRestoreAction";
import { loginCommand } from "../../data/catalog";
import type {
  CloudEnvKey,
  Navigate,
  PortalAdapter,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalProfile,
  PortalStatusSummary,
} from "../../types";
import { deviceStatus } from "../../utils/access";

export interface AccountDevicesSectionProps {
  mode: PortalMode;
  env: CloudEnvKey;
  adapter: PortalAdapter;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  activeClients: PortalClient[];
  profiles: PortalProfile[];
  actions: ReturnType<typeof useRestoreAction>;
  navigate: Navigate;
  busy: boolean;
  onRevokeClient: (clientId: string, nodeId?: string) => Promise<void>;
  onOpenSetupWizard?: () => void;
  onAddPeer?: (input: {
    name: string;
    url: string;
    transport: "tailscale" | "tunnel" | "lan";
    adminToken?: string;
  }) => Promise<void>;
  onRemovePeer?: (peerId: string) => Promise<void>;
  onSaveDeviceOrder?: (nodeIds: string[]) => Promise<void>;
  onCopy: (text: string, label: string) => void;
  refresh: () => Promise<void>;
}

export function AccountDevicesSection({
  mode,
  env,
  adapter,
  status,
  nodes,
  activeClients,
  profiles,
  actions,
  navigate,
  busy,
  onRevokeClient,
  onOpenSetupWizard,
  onAddPeer,
  onRemovePeer,
  onSaveDeviceOrder,
  onCopy,
  refresh,
}: AccountDevicesSectionProps) {
  const [peerFormOpen, setPeerFormOpen] = useState(false);
  const [peerName, setPeerName] = useState("");
  const [peerUrl, setPeerUrl] = useState("");
  const [peerTransport, setPeerTransport] = useState<"tailscale" | "tunnel" | "lan">("tailscale");
  const [peerAdminToken, setPeerAdminToken] = useState("");
  const [peerError, setPeerError] = useState<string | null>(null);
  const [savingPeer, setSavingPeer] = useState(false);
  const [reorderingDevices, setReorderingDevices] = useState(false);
  const [draftNodeOrder, setDraftNodeOrder] = useState<string[]>([]);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOverNodeId, setDragOverNodeId] = useState<string | null>(null);
  const [savingNodeOrder, setSavingNodeOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  const canReorderDevices = nodes.length >= 2 && Boolean(onSaveDeviceOrder);

  const startReorderingDevices = () => {
    setOrderError(null);
    setDraftNodeOrder(nodes.map((node) => node.id));
    setDraggingNodeId(null);
    setDragOverNodeId(null);
    setReorderingDevices(true);
  };

  const cancelReorderingDevices = () => {
    setReorderingDevices(false);
    setDraggingNodeId(null);
    setDragOverNodeId(null);
    setOrderError(null);
  };

  const moveDraftNode = (nodeId: string, delta: -1 | 1) => {
    setDraftNodeOrder((prev) => {
      const idx = prev.indexOf(nodeId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved!);
      return next;
    });
  };

  const dropDraftNode = (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    setDraftNodeOrder((prev) => {
      const from = prev.indexOf(sourceId);
      const to = prev.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  };

  const saveDeviceOrder = async () => {
    if (!onSaveDeviceOrder) return;
    setOrderError(null);
    setSavingNodeOrder(true);
    try {
      await onSaveDeviceOrder(draftNodeOrder);
      setReorderingDevices(false);
      setDraggingNodeId(null);
      setDragOverNodeId(null);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Could not save device priority order.");
    } finally {
      setSavingNodeOrder(false);
    }
  };

  const draftOrderedNodes = reorderingDevices
    ? draftNodeOrder
        .map((id) => nodes.find((node) => node.id === id))
        .filter((node): node is PortalNode => Boolean(node))
        .concat(nodes.filter((node) => !draftNodeOrder.includes(node.id)))
    : nodes;

  const handleSavePeer = async (event: FormEvent) => {
    event.preventDefault();
    if (!onAddPeer) return;
    setPeerError(null);
    const trimmedName = peerName.trim();
    const trimmedUrl = peerUrl.trim();
    if (!trimmedName || !trimmedUrl) {
      setPeerError("Enter both a device name and a local, Tailscale, or tunnel URL.");
      return;
    }
    setSavingPeer(true);
    try {
      await onAddPeer({
        name: trimmedName,
        url: trimmedUrl,
        transport: peerTransport,
        ...(peerAdminToken.trim() ? { adminToken: peerAdminToken.trim() } : {}),
      });
      setPeerName("");
      setPeerUrl("");
      setPeerAdminToken("");
      setPeerFormOpen(false);
    } catch (err) {
      setPeerError(err instanceof Error ? err.message : "Could not save peer device.");
    } finally {
      setSavingPeer(false);
    }
  };

  const handleRemovePeer = onRemovePeer
    ? async (peerId: string) => {
        setPeerError(null);
        try {
          await onRemovePeer(peerId);
        } catch (err) {
          setPeerError(err instanceof Error ? err.message : "Could not remove peer device.");
        }
      }
    : undefined;

  return (
    <section className="panel-card" id="devices" tabIndex={-1}>
      <div className="line-row">
        <h2 className="card-title">Devices</h2>
        <div className="devices-head-actions">
          {reorderingDevices ? (
            <>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={savingNodeOrder}
                onClick={cancelReorderingDevices}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={busy || savingNodeOrder}
                onClick={() => void saveDeviceOrder()}
              >
                {savingNodeOrder ? "Saving…" : "Done"}
              </button>
            </>
          ) : (
            <>
              {canReorderDevices && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy}
                  onClick={startReorderingDevices}
                >
                  <PortalIcon name="arrowUpDown" size={14} /> Order
                </button>
              )}
              {mode === "local" && onAddPeer ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  aria-expanded={peerFormOpen}
                  onClick={() => {
                    setPeerError(null);
                    setPeerFormOpen((prev) => !prev);
                  }}
                >
                  <PortalIcon name="plus" size={14} /> Add device
                </button>
              ) : onOpenSetupWizard ? (
                <button type="button" className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
                  <PortalIcon name="plus" size={14} /> Pair device
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
      {(peerError || orderError) && (
        <p className="inline-notice is-danger" role="alert">
          {orderError || peerError}
        </p>
      )}
      {reorderingDevices && (
        <p className="card-sub device-reorder-hint">
          Order devices by preference. New OAuth connections default to your #1 online device.
        </p>
      )}
      {mode === "local" && peerFormOpen && onAddPeer && (
        <form className="vault-custom-form" onSubmit={(e) => void handleSavePeer(e)}>
          <p className="card-sub">
            Monitor another local, Tailscale, or tunnel HansOnHub device off the grid without signing in.
          </p>
          <div className="field-row-2">
            <label className="field-group">
              <span className="field-label">Device name</span>
              <Input
                required
                maxLength={80}
                placeholder="Office PC"
                value={peerName}
                onChange={(e) => setPeerName(e.target.value)}
              />
            </label>
            <label className="field-group">
              <span className="field-label">Connection</span>
              <Select
                className="select-input"
                value={peerTransport}
                onChange={(e) => setPeerTransport(e.target.value as "tailscale" | "tunnel" | "lan")}
              >
                <option value="tailscale">Tailscale</option>
                <option value="tunnel">Custom tunnel</option>
                <option value="lan">Local / LAN</option>
              </Select>
            </label>
          </div>
          <label className="field-group">
            <span className="field-label">Device URL</span>
            <Input
              required
              type="url"
              placeholder="https://office-pc.tailnet.ts.net"
              value={peerUrl}
              onChange={(e) => setPeerUrl(e.target.value)}
            />
          </label>
          <label className="field-group">
            <span className="field-label">Admin token (optional — stored in OS Keychain for live vaults &amp; counts)</span>
            <Input
              type="password"
              autoComplete="off"
              placeholder="Leave blank for health check only"
              value={peerAdminToken}
              onChange={(e) => setPeerAdminToken(e.target.value)}
            />
          </label>
          <div className="row-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={savingPeer}
              onClick={() => {
                setPeerFormOpen(false);
                setPeerError(null);
                setPeerAdminToken("");
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary btn-sm" disabled={busy || savingPeer}>
              {savingPeer ? "Saving…" : "Save device"}
            </button>
          </div>
          <div className="readonly-well">
            <code className="mono-truncate">hansonhub peer add &quot;Office PC&quot; --url https://office-pc.tailnet.ts.net</code>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() =>
                onCopy('hansonhub peer add "Office PC" --url https://office-pc.tailnet.ts.net', "Add peer command")
              }
            >
              <PortalIcon name="copy" size={13} />
              <span>Copy</span>
            </button>
          </div>
        </form>
      )}
      {reorderingDevices ? (
        <div className="device-reorder-list" role="list" aria-label="Device priority order">
          {draftOrderedNodes.map((node, index) => {
            const rank = index + 1;
            const presence = deviceStatus(node, node.isPeer ? false : status.paused);
            const isDragging = draggingNodeId === node.id;
            const isDragOver = dragOverNodeId === node.id && draggingNodeId !== node.id;
            return (
              <div
                key={node.id}
                role="listitem"
                draggable={!savingNodeOrder}
                className={
                  "device-reorder-row" +
                  (isDragging ? " is-dragging" : "") +
                  (isDragOver ? " is-drag-over" : "")
                }
                onDragStart={(e) => {
                  setDraggingNodeId(node.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", node.id);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverNodeId !== node.id) setDragOverNodeId(node.id);
                }}
                onDragLeave={() => {
                  if (dragOverNodeId === node.id) setDragOverNodeId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const sourceId = draggingNodeId || e.dataTransfer.getData("text/plain");
                  dropDraftNode(sourceId, node.id);
                  setDraggingNodeId(null);
                  setDragOverNodeId(null);
                }}
                onDragEnd={() => {
                  setDraggingNodeId(null);
                  setDragOverNodeId(null);
                }}
              >
                <span
                  className={rank === 1 ? "device-priority-rank is-primary" : "device-priority-rank"}
                  aria-label={`Priority ${rank}`}
                >
                  {rank}
                </span>
                <span className="icon-bay" aria-hidden="true">
                  <OsIdentityIcon platform={node.platform} size={16} decorative />
                </span>
                <div className="person">
                  <strong>{node.name}</strong>
                  <small className="connection-caption">
                    <span>{rank === 1 ? "Primary device" : `Fallback #${rank}`}</span>
                  </small>
                </div>
                <StatusDot active={presence === "Online"} label={presence} exception={presence === "Paused"} />
                <div className="device-reorder-arrows">
                  <button
                    type="button"
                    className="btn-ghost btn-sm device-reorder-step"
                    disabled={savingNodeOrder || index === 0}
                    aria-label={
                      index === 0
                        ? `${node.name} is already priority 1`
                        : `Move ${node.name} up to priority ${rank - 1}`
                    }
                    onClick={() => moveDraftNode(node.id, -1)}
                  >
                    <PortalIcon name="chevronUp" size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm device-reorder-step"
                    disabled={savingNodeOrder || index === draftOrderedNodes.length - 1}
                    aria-label={
                      index === draftOrderedNodes.length - 1
                        ? `${node.name} is already lowest priority`
                        : `Move ${node.name} down to priority ${rank + 1}`
                    }
                    onClick={() => moveDraftNode(node.id, 1)}
                  >
                    <PortalIcon name="chevronDown" size={14} />
                  </button>
                </div>
                <span className="device-reorder-grip" aria-hidden="true" title="Drag to reorder">
                  <PortalIcon name="gripVertical" size={15} />
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <Connections
          {...{ actions, nodes, profiles, navigate, busy, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
          update={status.update}
          onRemovePeer={handleRemovePeer}
        />
      )}
      {adapter.discoverProfiles && <LocalProfiles {...{ adapter, profiles, refresh }} />}
      {mode === "cloud" && !nodes.length && (
        <>
          <p className="card-sub">Pairing with {env === "qa" ? "Beta" : "Stable"} replaces the device’s current connection. <OtherPortalLink env={env} /></p>
          <div className="cmd-well">
            <code>{loginCommand(env)}</code>
            <CommandSetupActions
              command={loginCommand(env)}
              label="HansOnHub launch"
              action="Help me pair the intended device with HansOnHub."
              onCopy={onCopy}
            />
          </div>
        </>
      )}
    </section>
  );
}
