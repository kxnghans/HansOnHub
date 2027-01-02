import { providerActions } from "@hansonhub/contracts/provider-issues";
import { lazy, Suspense, useState, type ComponentProps } from "react";
import { BitwardenSetup } from "../../components/BitwardenSetup";
import { OsIdentityIcon, PortalIcon, VaultIdentityIcon } from "../../components/Icons";
import { InfisicalApiForm } from "../../components/InfisicalApiForm";
import { OtherPortalLink } from "../../components/OtherPortalLink";
import { StatusDot } from "../../components/StatusDot";
import { VaultBindingForm } from "../../components/VaultBindingForm";
import { VaultConnectOptions } from "../../components/VaultConnectOptions";
import { VAULT_PROVIDER_RECOMMENDATIONS } from "../../data/vault-import";
import type {
  CloudEnvKey,
  ControlState,
  PortalAdapter,
  PortalClient,
  PortalDetectedVault,
  PortalMode,
  PortalNode,
  PortalProfile,
  PortalStatusSummary,
  PortalVaultKeySummary,
} from "../../types";
import { deviceVault, hostedVault, vaultPresentation } from "../../utils/vault-presentation";
import {
  formatCustomVaultName,
  paymentStatusBadge,
  VAULT_CAPABILITY_META,
  type LocalPaymentEntry,
  type LocalVaultEntry,
  type VaultCapability,
} from "./vault-helpers";

// Remote setup pulls in the full vault schemas and JWE implementation. Keep both
// behind the vault disclosure in cloud builds. Guest builds inline dynamic imports.
const LazyVaultRemoteSetup = lazy(() =>
  import("../../components/VaultRemoteSetup")
    .then(({ VaultRemoteSetup }) => ({ default: VaultRemoteSetup }))
    .catch(() => ({ default: () => <small role="alert">Device setup couldn’t load. Reload the Portal to try again.</small> }))
);

function VaultRemoteSetup(props: ComponentProps<typeof LazyVaultRemoteSetup>) {
  if (!props.adapter.createVaultSetupTicket && !props.adapter.sendVaultSetupEnvelope) return null;
  return (
    <Suspense fallback={<small role="status">Loading device setup…</small>}>
      <LazyVaultRemoteSetup {...props} />
    </Suspense>
  );
}

export function VaultCapabilityIcons({
  capabilities,
  paymentsDisabled = false,
}: {
  capabilities: readonly VaultCapability[];
  paymentsDisabled?: boolean;
}) {
  return (
    <span className="vault-cap-row" aria-label={`Supports ${capabilities.map((c) => VAULT_CAPABILITY_META[c].label.toLowerCase()).join(", ")}`}>
      {capabilities.map((cap) => {
        const meta = VAULT_CAPABILITY_META[cap];
        const inactive = cap === "payments" && paymentsDisabled;
        return (
          <span
            key={cap}
            className={inactive ? "vault-cap-pill is-inactive" : "vault-cap-pill"}
            title={inactive ? `${meta.title} (disabled)` : meta.title}
            aria-label={inactive ? `${meta.title} disabled` : meta.title}
          >
            <PortalIcon name={meta.icon} size={11} />
          </span>
        );
      })}
    </span>
  );
}

export interface AccountVaultsSectionProps {
  mode: PortalMode;
  env: CloudEnvKey;
  adapter: PortalAdapter;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  peerNodes: PortalNode[];
  localNode?: PortalNode;
  localNodeId?: string;
  onlineDevices: PortalNode[];
  activeClients: PortalClient[];
  profiles: PortalProfile[];
  busy: boolean;
  localConsole: boolean;
  vaultProvider?: string;
  vaultDevice?: string;
  focusedDevice?: PortalNode;
  vaults: LocalVaultEntry[];
  payments: LocalPaymentEntry[];
  controlStates: Record<string, ControlState>;
  customDetectedVaults: PortalDetectedVault[];
  openVault: string | null;
  setOpenVault: (id: string | null) => void;
  vaultError: string;
  paymentError: string;
  savingVaults: boolean;
  savingPayments: boolean;
  verifyingVault: boolean;
  vaultKeys: PortalVaultKeySummary[];
  onLoadVaultKeys: (force?: boolean) => void;
  onChangeVaultAccess: (id: string, enabled: boolean) => Promise<void>;
  onChangePaymentAccess: (id: string, enabled: boolean) => Promise<void>;
  onVerifyVault: () => Promise<void>;
  onOpenImportPasswords: (vaultId?: string) => void;
  onCopy: (text: string, label: string) => void;
  refresh: () => Promise<void>;
}

export function AccountVaultsSection({
  mode,
  env,
  adapter,
  status,
  nodes,
  peerNodes,
  localNode,
  localNodeId,
  onlineDevices,
  activeClients,
  profiles,
  busy,
  localConsole,
  vaultProvider,
  vaultDevice,
  focusedDevice,
  vaults,
  payments,
  controlStates,
  customDetectedVaults,
  openVault,
  setOpenVault,
  vaultError,
  paymentError,
  savingVaults,
  savingPayments,
  verifyingVault,
  vaultKeys,
  onLoadVaultKeys,
  onChangeVaultAccess,
  onChangePaymentAccess,
  onVerifyVault,
  onOpenImportPasswords,
  onCopy,
  refresh,
}: AccountVaultsSectionProps) {
  const [addVaultsOpen, setAddVaultsOpen] = useState(false);
  const [addCustomVaultOpen, setAddCustomVaultOpen] = useState(false);

  const focusedIssue = focusedDevice?.issues?.find((issue) => issue.id === vaultProvider);
  const customPaymentHealth = status.detectedPayments?.find((entry) => entry.id === "custom");

  const customState = (row: PortalDetectedVault) =>
    mode === "cloud"
      ? hostedVault(nodes, row.id)
      : vaultPresentation(
          Boolean(localNodeId && controlStates[localNodeId]),
          !vaults.some((v) => v.id === row.id && !v.enabled),
          row,
        );

  const builtInVaults = vaults.filter((vault) => !vault.custom);
  const isBuiltInConfigured = (vault: LocalVaultEntry): boolean => {
    const paymentEntry = payments.find((entry) => entry.id === vault.id);
    const detectedPayment = status.detectedPayments?.find((entry) => entry.id === vault.id);
    if (vault.paymentOnly) {
      return Boolean(
        paymentEntry?.enabled &&
        detectedPayment?.configured &&
        detectedPayment.state === "ready" &&
        typeof detectedPayment.cardCount === "number" &&
        detectedPayment.cardCount > 0,
      );
    }
    const targetDevice = mode === "cloud" && vaultProvider === vault.id ? focusedDevice : undefined;
    const detectedEntry = (targetDevice ? targetDevice.vaults : status.detectedVaults)?.find((entry) => entry.id === vault.id);
    const deviceVerified = Boolean(localNodeId && controlStates[localNodeId]);
    const presentation = mode === "cloud"
      ? hostedVault(targetDevice ? [targetDevice] : nodes, vault.id)
      : vaultPresentation(deviceVerified, vault.enabled, detectedEntry);
    return (
      presentation.connected ||
      Boolean(detectedEntry?.configured) ||
      presentation.state === "locked" ||
      presentation.state === "project" ||
      presentation.state === "saved" ||
      presentation.state === "mixed"
    );
  };

  const configuredBuiltIns = builtInVaults.filter(isBuiltInConfigured);
  const unconfiguredBuiltIns = builtInVaults.filter((vault) => !isBuiltInConfigured(vault));
  const hasConfiguredVault = configuredBuiltIns.length > 0 || customDetectedVaults.length > 0;
  const openVaultIsHidden = hasConfiguredVault && unconfiguredBuiltIns.some((vault) => vault.id === openVault);
  const addVaultsExpanded = addVaultsOpen || addCustomVaultOpen || openVaultIsHidden;
  const primaryBuiltIns = hasConfiguredVault ? configuredBuiltIns : builtInVaults;

  const renderBuiltInVaultItem = (vault: LocalVaultEntry) => {
    const paymentEntry = payments.find((entry) => entry.id === vault.id);
    const detectedPayment = status.detectedPayments?.find((entry) => entry.id === vault.id);
    const paymentBadge = paymentEntry ? paymentStatusBadge(paymentEntry, detectedPayment) : null;
    const detailId = "vault-detail-" + vault.id;

    if (vault.paymentOnly && paymentEntry && paymentBadge) {
      return (
        <div key={vault.id} role="listitem">
          <div className="vault-row">
            <div className="vault-identity">
              <span className="icon-bay" aria-hidden="true"><VaultIdentityIcon vaultId={vault.id} decorative /></span>
              <div className="vault-copy">
                <div className="vault-title-line">
                  <strong>{vault.name}</strong>
                  <VaultCapabilityIcons
                    capabilities={vault.capabilities}
                    paymentsDisabled={!paymentEntry.enabled}
                  />
                </div>
                <small>{vault.subtitle}</small>
              </div>
            </div>
            <div className="vault-actions">
              <StatusDot
                active={paymentBadge.tone === "is-good"}
                label={paymentBadge.label}
                exception={paymentBadge.label === "Locked" || paymentBadge.label === "Disabled"}
              />
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-expanded={openVault === vault.id}
                aria-controls={detailId}
                aria-label={`Manage ${vault.name}`}
                onClick={() => setOpenVault(openVault === vault.id ? null : vault.id)}
              >Manage</button>
            </div>
          </div>
          <div id={detailId} tabIndex={-1} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
            {focusedIssue?.id === vault.id && <p role="status" className="inline-notice is-warn">
              {focusedDevice?.name} · {providerActions[focusedIssue.reason]}
            </p>}
            <div className="vault-custom-form vault-copy">
              <ol className="vault-setup-steps">
                <li>Uses your browser&apos;s built-in saved wallet handoff on checkout pages.</li>
                <li>Governed by your <strong>Payments</strong> control (Block / Ask / Allow) and never clicks Pay.</li>
              </ol>
              {paymentBadge.label === "Not checked" && (
                <small>
                  {mode === "cloud" && !nodes.length
                    ? "Pair a device to check saved card status."
                    : "Checks automatically when a paired device is online."}
                </small>
              )}
              {mode === "local" && localNodeId && (
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    aria-label={`${paymentEntry.enabled ? "Disable" : "Enable"} ${vault.name}`}
                    disabled={busy || savingPayments}
                    onClick={() => void onChangePaymentAccess(paymentEntry.id, !paymentEntry.enabled)}
                  >
                    {paymentEntry.enabled ? "Disable" : "Enable"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    const targetDevice = mode === "cloud" && vaultProvider === vault.id ? focusedDevice : undefined;
    const detectedEntry = (targetDevice ? targetDevice.vaults : status.detectedVaults)?.find((entry) => entry.id === vault.id);
    const deviceVerified = Boolean(localNodeId && controlStates[localNodeId]);
    const { state, connected, exception, action, badge } = mode === "cloud"
      ? hostedVault(targetDevice ? [targetDevice] : nodes, vault.id)
      : vaultPresentation(deviceVerified, vault.enabled, detectedEntry);
    const recMeta = VAULT_PROVIDER_RECOMMENDATIONS[vault.id];
    const bitwarden = vault.id === "bitwarden";
    const cardCountSuffix =
      paymentEntry?.enabled &&
      detectedPayment?.state === "ready" &&
      typeof detectedPayment.cardCount === "number" &&
      detectedPayment.cardCount > 0
        ? ` · ${detectedPayment.cardCount} ${detectedPayment.cardCount === 1 ? "card" : "cards"}`
        : "";
    const canImportApple = Boolean(recMeta?.supportsAppleImport || vault.custom);

    return (
      <div key={vault.id} role="listitem">
        <div className="vault-row">
          <div className="vault-identity">
            <span className="icon-bay" aria-hidden="true">
              {vault.custom
                ? <PortalIcon name="terminal" size={16} />
                : <VaultIdentityIcon vaultId={vault.id} decorative />}
            </span>
            <div className="vault-copy">
              <div className="vault-title-line">
                <strong>{vault.name}</strong>
                <VaultCapabilityIcons
                  capabilities={vault.capabilities}
                  paymentsDisabled={paymentEntry ? !paymentEntry.enabled : false}
                />
              </div>
              <small>{vault.subtitle}{cardCountSuffix}</small>
            </div>
          </div>
          <div className="vault-actions">
            <StatusDot
              active={connected}
              label={badge}
              exception={exception}
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-expanded={openVault === vault.id}
              aria-controls={detailId}
              aria-label={action + (action === "Sign in" ? " to " : " ") + vault.name}
              onClick={() => {
                const nextOpen = openVault === vault.id ? null : vault.id;
                setOpenVault(nextOpen);
                if (nextOpen === "infisical") onLoadVaultKeys(true);
              }}
            >{action}</button>
          </div>
        </div>
        <div id={detailId} tabIndex={-1} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
          {focusedIssue?.id === vault.id && <p role="status" className="inline-notice is-warn">
            {focusedDevice?.name} · {providerActions[focusedIssue.reason]}
          </p>}
          <div className="vault-custom-form vault-copy">
            {mode === "cloud" ? <>
              {nodes.length > 0 && (
                <div className="vault-device-list" role="list" aria-label={`${vault.name} status by device`}>
                  {nodes.map((node) => {
                    const dv = deviceVault(node, vault.id);
                    return (
                      <div key={node.id} className="vault-device-row" role="listitem">
                        <span className="vault-device-identity">
                          <OsIdentityIcon platform={node.platform} size={14} decorative />
                          <strong>{node.name}</strong>
                        </span>
                        <StatusDot active={dv.connected} label={dv.badge} exception={dv.exception} />
                      </div>
                    );
                  })}
                </div>
              )}
              {!nodes.length ? <small>Pair the browser device below.</small>
                : state === "offline" ? <small>Check again when the device is online.</small>
                : state === "disabled" ? <small>Enable access in the device’s Guest Console.</small>
                : bitwarden || vault.id === "infisical" ? <>
                  {!connected && (
                    <small>
                      {bitwarden
                        ? "Sign in locally on the device first, or unlock a signed-in session remotely below."
                        : state === "project"
                          ? "Choose your project, environment, and folder on the device."
                          : state === "locked"
                            ? "Your local Infisical CLI session expired. Switch to Universal Auth so it stays unlocked, or re-run infisical login on the device."
                            : "Connect locally or send a one-time E2EE Direct API setup to an online device."}
                    </small>
                  )}
                  {openVault === vault.id && onlineDevices.length > 0 && (
                    <VaultRemoteSetup
                      key={JSON.stringify([vaultDevice, vault.id])}
                      clients={activeClients}
                      adapter={adapter}
                      devices={onlineDevices}
                      profiles={profiles}
                      onComplete={refresh}
                      initiallyOpen={false}
                      targetProvider={bitwarden ? "bitwarden" : "infisical"}
                      targetNode={vaultProvider === vault.id ? vaultDevice : undefined}
                    />
                  )}
                </> : !connected && <small>Review {vault.name} in the browser device’s Guest Console → Vaults.</small>}
            </> : !deviceVerified ? <small>Reconnect the local daemon to manage vaults.</small>
              : !vault.enabled ? <small>Enable access to use this vault on this device.</small>
              : connected ? null
              : bitwarden && adapter.connectBitwarden ? localConsole ? (
                openVault === vault.id && <BitwardenSetup key={state}
                  provider={detectedEntry} connect={(input) => adapter.connectBitwarden!(input)} refresh={refresh} />
              ) : <small>Open the Guest Console on localhost to sign in or unlock Bitwarden.</small>
              : vault.id === "infisical" ? (
                adapter.configureInfisicalApi ? null : (
                  <small>{state === "project" ? "Choose the project, environment and folder for this device."
                    : detectedEntry?.configured ? detectedEntry.setupHint || "Check the saved connection, then verify again."
                    : <>Run <code>infisical login</code> on this device or choose Direct API.</>}</small>
                )
              )
              : vault.id === "keepassxc" && detectedEntry?.configured ? <small>KeePassXC checks its database locally when a bound sign-in runs.</small>
              : <small>{detectedEntry?.setupHint || `Unlock ${vault.name} on this device, then select Verify now.`}</small>}
            {connected && <small>{status.paused ? "MCP is paused. Resume the device to use this vault."
              : "MCP access depends on the client, profile and site. Check access before signing in."}</small>}
            {mode === "local" && peerNodes.length > 0 && (
              <div className="vault-device-list" role="list" aria-label={`${vault.name} status by device`}>
                {localNode && (
                  <div className="vault-device-row" role="listitem">
                    <span className="vault-device-identity">
                      <OsIdentityIcon platform={localNode.platform} size={14} decorative />
                      <strong>{localNode.name}</strong>
                      <span className="muted-tag">this device</span>
                    </span>
                    <StatusDot active={connected} label={badge} exception={exception} />
                  </div>
                )}
                {peerNodes.map((peer) => {
                  const dv = deviceVault(peer, vault.id);
                  return (
                    <div key={peer.id} className="vault-device-row" role="listitem">
                      <span className="vault-device-identity">
                        <OsIdentityIcon platform={peer.platform} size={14} decorative />
                        <strong>{peer.name}</strong>
                      </span>
                      <StatusDot active={dv.connected} label={dv.badge} exception={dv.exception} />
                    </div>
                  );
                })}
              </div>
            )}
            <div className="row-actions vault-detail-actions">
              {connected && !status.paused && (
                <button type="button" className="btn-secondary btn-sm" onClick={() => {
                  const prompt = `Check ${vault.name} access for the intended site using HansOnHub MCP. Confirm the device, profile and exact site with me if unclear. Use list_profiles, then session_status with that profile and origin. Report vaultAccess for this client and site, including any approval requirement. If unavailable, share the matching Portal recovery link or say what could not be verified. Do not list accounts, reveal secrets, change settings or sign in.`;
                  onCopy(prompt, "MCP access check");
                }}><PortalIcon name="copy" size={14} />Copy MCP check</button>
              )}
              {canImportApple && connected && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onOpenImportPasswords(vault.id)}
                >
                  <PortalIcon name="download" size={14} />
                  <span>Import logins</span>
                </button>
              )}
              {mode === "local" && deviceVerified && vault.enabled && !(vault.id === "keepassxc" && detectedEntry?.configured) && (
                <button type="button" className="btn-secondary btn-sm" disabled={busy || verifyingVault} onClick={() => void onVerifyVault()}>
                  {verifyingVault ? "Checking…" : "Verify now"}
                </button>
              )}
              {mode === "local" && deviceVerified && (!vault.enabled || connected || vault.explicitlyEnabled || detectedEntry?.configured) && (
                <button type="button" className="btn-secondary btn-sm" disabled={busy || savingVaults} onClick={() => void onChangeVaultAccess(vault.id, !vault.enabled)}>
                  {vault.enabled ? "Disconnect access" : "Enable local access"}
                </button>
              )}
            </div>
            {(connected || (vault.id === "keepassxc" && Boolean(detectedEntry?.configured))) && vault.id !== "infisical" && (recMeta?.bindCommand || vault.custom) && (
              <div className="vault-bind-hint">
                <span className="field-label">Bind &amp; sign in (first login)</span>
                <div className="readonly-well">
                  <code className="mono-truncate">
                    {recMeta?.bindCommand || `hansonhub vault bind --vault ${vault.id} --origin https://example.com --key "Item Name" --kind login`}
                  </code>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() =>
                      onCopy(
                        recMeta?.bindCommand || `hansonhub vault bind --vault ${vault.id} --origin https://example.com --key "Item Name" --kind login`,
                        `${vault.name} bind command`,
                      )
                    }
                  >
                    <PortalIcon name="copy" size={13} />
                    <span>Copy</span>
                  </button>
                </div>
              </div>
            )}
            {paymentEntry && paymentBadge && (
              <div className="vault-sub-row">
                <div className="vault-copy">
                  <strong>Card fills</strong>
                  <small>
                    Follows Payments control (Block / Ask / Allow) · never clicks Pay
                    {paymentBadge.label === "Not checked"
                      ? mode === "cloud" && !nodes.length
                        ? " · Pair a device to check cards."
                        : " · Checks when a device is online."
                      : ""}
                  </small>
                </div>
                <div className="vault-actions">
                  <StatusDot
                    active={paymentBadge.tone === "is-good"}
                    label={paymentBadge.label}
                    exception={paymentBadge.label === "Locked" || paymentBadge.label === "Disabled"}
                  />
                  {mode === "local" && localNodeId && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      aria-label={`${paymentEntry.enabled ? "Disable" : "Enable"} ${vault.name} card fills`}
                      disabled={busy || savingPayments}
                      onClick={() => void onChangePaymentAccess(paymentEntry.id, !paymentEntry.enabled)}
                    >
                      {paymentEntry.enabled ? "Disable" : "Enable"}
                    </button>
                  )}
                </div>
              </div>
            )}
            {openVault === vault.id &&
              (vault.id === "bitwarden" ||
                vault.id === "1password" ||
                vault.id === "keepassxc" ||
                (vault.id === "infisical" && (mode === "cloud" || !adapter.configureInfisicalApi))) && (
                <VaultConnectOptions providerId={vault.id} mode={mode} onCopy={onCopy} />
              )}
            {mode === "local" && deviceVerified && vault.enabled && openVault === vault.id && vault.id === "infisical" && adapter.configureInfisicalApi && (
              <InfisicalApiForm
                configure={(input) => adapter.configureInfisicalApi!(input)}
                initiallyOpen={!detectedEntry?.configured}
                configureCli={adapter.configureInfisicalCli}
                getScope={adapter.getInfisicalScope}
                discoverProjects={adapter.discoverInfisicalProjects}
                startCliLogin={adapter.startInfisicalCliLogin}
                onCopy={onCopy}
                onConfigured={() => {
                  void onVerifyVault();
                  onLoadVaultKeys(true);
                }}
              />
            )}
            {mode === "local" && connected && vault.id === "infisical" && localNodeId && adapter.bindVaultKey && (
              <VaultBindingForm
                keys={vaultKeys}
                profiles={profiles.filter((profile) => profile.nodeId === localNodeId)}
                bind={(input) => adapter.bindVaultKey!(input)}
                onBound={() => onLoadVaultKeys(true)}
              />
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderCustomVaultSetupBlock = (inline = false) => {
    const setupPanel = addCustomVaultOpen && (
      <div className="vault-detail-panel">
        <div className="vault-custom-form vault-copy">
          {vaultKeys.length > 0 && (
            <div className="vault-keys-list">
              <p className="field-label">Scoped vault key names (values never leave host)</p>
              {vaultKeys.map((item) => (
                <div key={`${item.vault}:${item.key}`} className="line-row readonly-well">
                  <code className="mono-truncate">
                    {item.key}
                    {item.folder ? ` (${item.folder})` : ""}
                  </code>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => onCopy(item.key, `Vault key ${item.key}`)}
                  >
                    <PortalIcon name="copy" size={14} /> Copy key
                  </button>
                </div>
              ))}
            </div>
          )}
          <VaultConnectOptions providerId="custom" mode={mode} onCopy={onCopy} />
        </div>
      </div>
    );

    if (inline) {
      return (
        <div className="vault-custom-section">
          <div className="vault-row">
            <div className="vault-identity">
              <span className="icon-bay" aria-hidden="true">
                <PortalIcon name="key" size={15} />
              </span>
              <div className="vault-copy">
                <div className="vault-title-line">
                  <strong>Custom vault</strong>
                  <VaultCapabilityIcons capabilities={["passwords", "secrets", "payments"]} />
                </div>
                <small>Local CLI or MCP secret manager</small>
              </div>
            </div>
            <div className="vault-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-expanded={addCustomVaultOpen}
                aria-label={addCustomVaultOpen ? "Close custom vault setup" : "Add custom vault"}
                onClick={() => {
                  const next = !addCustomVaultOpen;
                  setAddCustomVaultOpen(next);
                  if (next) onLoadVaultKeys(true);
                }}
              >
                <span>{addCustomVaultOpen ? "Close" : "Set up"}</span>
              </button>
            </div>
          </div>
          {setupPanel}
        </div>
      );
    }

    return (
      <div className="vault-custom-section">
        <div className="vault-custom-head">
          <div className="disclosure-title-inline">
            <strong>Custom vaults</strong>
            {customDetectedVaults.length > 0 && (
              <span className="badge is-muted tabular-nums">{customDetectedVaults.length}</span>
            )}
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-expanded={addCustomVaultOpen}
            onClick={() => {
              const next = !addCustomVaultOpen;
              setAddCustomVaultOpen(next);
              if (next) onLoadVaultKeys(true);
            }}
          >
            <PortalIcon name={addCustomVaultOpen ? "close" : "plus"} size={13} />
            <span>{addCustomVaultOpen ? "Close" : "Add custom vault"}</span>
          </button>
        </div>
        {customDetectedVaults.length === 0 && !vaults.some((v) => v.custom && v.id !== "custom") && !addCustomVaultOpen && (
          <div className="empty-policy-well">
            <div className="empty-policy-copy">
              <PortalIcon name="key" size={14} className="empty-policy-icon" />
              <span>No custom vaults yet — connect any local CLI or MCP secret manager.</span>
            </div>
          </div>
        )}
        {setupPanel}
      </div>
    );
  };

  return (
    <section className="panel-card" id="vaults" tabIndex={-1}>
      <div className="card-head-inline vault-section-head">
        <div>
          <h2 className="card-title">Vaults</h2>
          <p className="card-sub">{mode === "cloud" && !nodes.length
            ? <>Pair a device with {env === "qa" ? "Beta" : "Stable"} to check its vaults. <OtherPortalLink env={env} /></>
            : "Vaults connect per device. Google sign-in doesn’t connect Google Password Manager."}</p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm vault-import-trigger"
          onClick={() => onOpenImportPasswords()}
        >
          <PortalIcon name="download" size={14} />
          <span>Import logins</span>
        </button>
      </div>
      {nodes.some((node) => node.liveStatusUnavailable) && (
        <p className="card-sub" role="status">Some vault checks are delayed. Retrying…</p>
      )}
      <div className="vault-legend" aria-label="Supported vault item types">
        {(["passwords", "secrets", "payments"] as const).map((cap) => {
          const meta = VAULT_CAPABILITY_META[cap];
          return (
            <span key={cap} className="vault-cap-chip">
              <PortalIcon name={meta.icon} size={11} />
              <span>{meta.label}</span>
            </span>
          );
        })}
      </div>
      {(vaultError || paymentError) && (
        <p className="inline-notice is-danger" role="alert">
          {vaultError || paymentError}
        </p>
      )}
      {primaryBuiltIns.length > 0 && (
        <div className="vault-list" role="list">
          {primaryBuiltIns.map(renderBuiltInVaultItem)}
        </div>
      )}
      {customDetectedVaults.length > 0 && (
        <div className="vault-list" role="list" aria-label="Custom vaults">
          {customDetectedVaults.map((cv) => {
            const cvState = customState(cv);
            const controlVault = vaults.find((v) => v.id === cv.id);
            const ownerDevices = nodes.filter((node) =>
              (node.vaults ?? []).some((entry) => entry.id === cv.id)
            );
            const hasCustomCardSupport = Boolean(
              customPaymentHealth &&
                (customPaymentHealth.configured || customPaymentHealth.state === "ready")
            );
            const capabilities: readonly VaultCapability[] = hasCustomCardSupport
              ? ["passwords", "secrets", "payments"]
              : ["passwords", "secrets"];
            return (
              <div key={cv.id} className="vault-row" role="listitem">
                <div className="vault-identity">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="key" size={15} />
                  </span>
                  <div className="vault-copy">
                    <div className="vault-title-line">
                      <strong>{formatCustomVaultName(cv.label || cv.id)}</strong>
                      <VaultCapabilityIcons capabilities={capabilities} />
                    </div>
                    {ownerDevices.length > 0 ? (
                      <div className="vault-custom-devices">
                        {ownerDevices.map((node) => (
                          <span key={node.id} className="policy-profile-device">
                            <OsIdentityIcon platform={node.platform} size={12} decorative />
                            <span>{node.name}</span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <small>Local credential broker · {cv.id}</small>
                    )}
                  </div>
                </div>
                <div className="vault-actions">
                  <StatusDot active={cvState.connected} label={cvState.badge} exception={cvState.exception} />
                  {mode === "local" && localNodeId && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy || verifyingVault}
                      onClick={() => void onVerifyVault()}
                    >
                      {verifyingVault ? "Checking…" : "Verify"}
                    </button>
                  )}
                  {mode === "local" && localNodeId && controlVault && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy || savingVaults}
                      onClick={() => void onChangeVaultAccess(controlVault.id, !controlVault.enabled)}
                    >
                      {controlVault.enabled ? "Disable" : "Enable"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {customPaymentHealth && (customPaymentHealth.configured || customPaymentHealth.state === "ready") && (
        <div className="vault-sub-row">
          <div className="vault-copy">
            <strong>Custom card fills</strong>
            <small>Follows Payments control (Block / Ask / Allow) · never clicks Pay</small>
          </div>
          <div className="vault-actions">
            <StatusDot
              active={customPaymentHealth.state === "ready" && customPaymentHealth.verification === "verified"}
              label={
                customPaymentHealth.state === "locked"
                  ? "Locked"
                  : customPaymentHealth.state === "ready" && customPaymentHealth.verification === "verified"
                    ? "Ready"
                    : "Not verified"
              }
              exception={customPaymentHealth.state === "locked"}
            />
          </div>
        </div>
      )}
      {mode === "local" && localNodeId && payments.filter((entry) => entry.custom).map((entry) => (
        <div key={entry.id} className="vault-sub-row">
          <div className="vault-copy">
            <strong>{formatCustomVaultName(entry.name)}</strong>
            <small>{entry.subtitle}</small>
          </div>
          <div className="vault-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-label={`${entry.enabled ? "Disable" : "Enable"} ${entry.name} card fills`}
              disabled={busy || savingPayments}
              onClick={() => void onChangePaymentAccess(entry.id, !entry.enabled)}
            >
              {entry.enabled ? "Disable" : "Enable"}
            </button>
          </div>
        </div>
      ))}
      {mode === "local" && <VaultRemoteSetup clients={activeClients} adapter={adapter} devices={nodes.filter((n) => !n.isPeer)} profiles={profiles} />}
      {hasConfiguredVault ? (
        <div className="vault-add-group">
          <button
            type="button"
            className="vault-add-row"
            aria-expanded={addVaultsExpanded}
            aria-controls="vault-add-drawer"
            onClick={() => setAddVaultsOpen((prev) => !prev)}
          >
            <span className="vault-add-row-label">
              <PortalIcon name="plus" size={14} />
              <span>Add vault</span>
            </span>
            <PortalIcon name="chevronDown" size={14} className="disclosure-caret" />
          </button>
          {addVaultsExpanded && (
            <div id="vault-add-drawer" className="vault-add-drawer">
              {unconfiguredBuiltIns.length > 0 && (
                <div className="vault-list" role="list" aria-label="Available vaults">
                  {unconfiguredBuiltIns.map(renderBuiltInVaultItem)}
                </div>
              )}
              {renderCustomVaultSetupBlock(true)}
            </div>
          )}
        </div>
      ) : (
        renderCustomVaultSetupBlock(false)
      )}
    </section>
  );
}
