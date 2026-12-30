import { useState } from "react";
import type { PortalMode } from "../types";
import { AgentPromptPreview } from "./AgentPromptPreview";
import { PortalIcon, type IconName } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

export interface VaultMethodOption {
  id: string;
  icon: IconName;
  label: string;
  badge?: string;
  summary: string;
  command?: string;
  hint?: string;
}

const PROVIDER_METHODS: Record<
  "infisical" | "bitwarden" | "1password" | "keepassxc",
  ReadonlyArray<VaultMethodOption>
> = {
  infisical: [
    {
      id: "infisical-universal",
      icon: "key",
      label: "Universal Auth",
      badge: "Recommended",
      summary: "Client ID & Secret stored in OS Keychain — auto-refreshes so Infisical stays unlocked.",
      command: "hansonhub vault connect infisical --auth universal_auth",
      hint: "Best for always-on or remote devices; eliminates CLI token expiry.",
    },
    {
      id: "infisical-token",
      icon: "lock",
      label: "API Token",
      summary: "Direct read-only HTTPS token in OS Keychain — fast lookups, rotate on expiry.",
      command: "hansonhub vault connect infisical --auth token",
    },
    {
      id: "infisical-cli",
      icon: "terminal",
      label: "Local CLI",
      summary: "Reuses your local infisical login session — zero stored keys, manual re-login on expiry.",
      command: "infisical login",
    },
  ],
  bitwarden: [
    {
      id: "bw-keychain",
      icon: "key",
      label: "CLI + Keychain",
      badge: "Recommended",
      summary: "Sign in or unlock locally; verified session stays in OS Keychain.",
      command: "bw login",
    },
    {
      id: "bw-remote",
      icon: "smartphone",
      label: "Remote E2EE",
      summary: "Unlock a signed-in device from Cloud Portal with a one-time setup code.",
      hint: "Generate a 5-minute code in the device's Guest Console → Vaults.",
    },
  ],
  "1password": [
    {
      id: "op-desktop",
      icon: "shield",
      label: "Desktop App",
      badge: "Recommended",
      summary: "Unlock with Touch ID / Windows Hello; zero stored tokens.",
      hint: "Enable 1Password Settings → Developer → Integrate with 1Password CLI.",
    },
    {
      id: "op-cli",
      icon: "terminal",
      label: "Local CLI",
      summary: "Authenticate directly in terminal with the official op CLI.",
      command: "op signin",
    },
  ],
  keepassxc: [
    {
      id: "kpx-local",
      icon: "lock",
      label: "Local .kdbx",
      badge: "Offline",
      summary: "Reads your encrypted local database via keepassxc-cli.",
      command: 'hansonhub vault bind --vault keepassxc --origin https://example.com --key "Item Name" --kind login',
    },
  ],
};

const CUSTOM_METHODS: ReadonlyArray<VaultMethodOption> = [
  {
    id: "custom-agent",
    icon: "zap",
    label: "Agent setup",
    badge: "Recommended",
    summary: "Paste into your AI client to wire any local CLI or MCP vault with a clean name and scoped capabilities.",
  },
  {
    id: "custom-cli",
    icon: "terminal",
    label: "Manual CLI",
    badge: "Zero cloud",
    summary: "Define a local CLI broker in credential-providers.json and bind origins with hansonhub vault bind.",
    command: 'hansonhub vault bind --vault <provider-id> --origin https://example.com --key "Item Name" --kind login',
    hint: "Values stay on the browser host; only non-secret provider name, health, and capabilities sync to Portal.",
  },
];

const CUSTOM_VAULT_AGENT_PROMPT =
  "Help me connect a custom local vault to HansOnHub following docs/vault-bridge.md. Ask which secret manager, CLI, or local MCP adapter I use (e.g., Doppler, HashiCorp Vault, AWS Secrets Manager, Pass, or a custom card bridge) and which capabilities it should handle (passwords, API secrets, or payment cards). Give it a clear display name, wire the least-privilege local broker in credential-providers.json (or propose an MCP adapter for 1-tap Portal approval), clean up any unused sample providers, verify without printing secret values, and confirm readiness with `hansonhub vault status --json`.";

const INFISICAL_AGENT_PROMPT =
  "Help me connect Infisical to HansOnHub without asking for secrets in chat. Check `hansonhub vault status --json` and inspect my signed-in Infisical workspace via HansOnHub MCP (https://app.infisical.com) to infer my non-secret Region, Project ID, and Environment slug. Pre-fill the non-secret scope locally via `hansonhub vault connect infisical`, then give me the single click/command to complete browser OAuth (`infisical login`) or paste my Universal Auth Client ID/Secret into the local Keychain.";

export function VaultConnectOptions({
  providerId,
  mode,
  onCopy,
}: {
  providerId: "infisical" | "bitwarden" | "1password" | "keepassxc" | "custom";
  mode: PortalMode;
  onCopy: (value: string, label: string) => void;
}) {
  const options = providerId === "custom" ? CUSTOM_METHODS : PROVIDER_METHODS[providerId];
  const [selectedId, setSelectedId] = useState(options[0]?.id ?? "");
  const active = options.find((opt) => opt.id === selectedId) ?? options[0];

  const segmentedOptions: ReadonlyArray<SegmentedOption<string>> = options.map((opt) => ({
    value: opt.id,
    label: opt.label,
    icon: opt.icon,
    tone: "accent",
  }));

  return (
    <div className="vault-inline-flow">
      <div className="vault-method-head">
        <span className="field-label">Connection method</span>
        {active?.badge && <span className="vault-method-badge">{active.badge}</span>}
      </div>

      {options.length > 1 && (
        <SegmentedControl
          className="vault-method-seg"
          ariaLabel={`${providerId} connection options`}
          role="radiogroup"
          size="sm"
          equalWidth
          value={active?.id ?? ""}
          onChange={setSelectedId}
          options={segmentedOptions}
        />
      )}

      {active && (
        <div key={active.id} className="vault-method-panel portal-swap-in">
          <p className="vault-method-summary">{active.summary}</p>

          {active.command && (
            <div className="readonly-well vault-method-cmd">
              <code className="mono-truncate">{active.command}</code>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => onCopy(active.command!, `${active.label} command`)}
              >
                <PortalIcon name="copy" size={13} />
                <span>Copy</span>
              </button>
            </div>
          )}

          {active.hint && <small className="vault-method-hint">{active.hint}</small>}

          {providerId === "infisical" && (
            <div className="row-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onCopy(INFISICAL_AGENT_PROMPT, "Infisical agent setup prompt")}
              >
                <PortalIcon name="copy" size={13} />
                <span>Copy agent setup prompt</span>
              </button>
            </div>
          )}

          {providerId === "custom" && active.id === "custom-agent" && (
            <div className="vault-custom-agent-guide">
              <AgentPromptPreview
                lead="Paste this prompt into Claude, Codex, Cursor, or Executor:"
                steps={[
                  { title: "Pick vault & capabilities", body: "Name your local CLI/MCP vault and choose passwords, secrets, or cards." },
                  { title: "Wire zero-leak broker", body: "Agent configures credential-providers.json locally without exposing values." },
                  {
                    title: "Verify & approve",
                    body:
                      mode === "cloud"
                        ? "Approve any MCP adapter prompt in Notifications and confirm status."
                        : "Verify readiness with `hansonhub vault status --json`.",
                  },
                ]}
              />
              <div className="row-actions">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => onCopy(CUSTOM_VAULT_AGENT_PROMPT, "Custom vault setup prompt")}
                >
                  <PortalIcon name="copy" size={14} />
                  <span>Copy agent setup prompt</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
