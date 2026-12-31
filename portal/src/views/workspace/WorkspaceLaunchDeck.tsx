import { useState, type FormEvent, type ReactNode } from "react";
import { AgentPromptPreview } from "../../components/AgentPromptPreview";
import { CommandSetupActions } from "../../components/CommandSetupActions";
import { PortalIcon } from "../../components/Icons";
import { OperatorPassCard } from "../../components/OperatorPassCard";
import { OtherPortalLink } from "../../components/OtherPortalLink";
import { SegmentedControl } from "../../components/SegmentedControl";
import { SiteFavicon } from "../../components/SiteFavicon";
import {
  buildCommandAgentPrompt,
  loginCommand,
  SAMPLE_PREVIEW_SITES,
} from "../../data/catalog";
import type {
  CloudEnvKey,
  Navigate,
  PortalAccountInfo,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
} from "../../types";
import { TIER_OPTIONS } from "./types";

interface WorkspaceLaunchDeckProps {
  mode: PortalMode;
  env: CloudEnvKey;
  lane: string;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  clients: PortalClient[];
  busy: boolean;
  navigate: Navigate;
  onOpenAccount: () => void;
  onOpenConnectClient: () => void;
  onCopyCommand: (cmd: string, label: string) => void;
  onCreateLocalProfile?: (name: string) => Promise<void>;
  newProfileName: string;
  onChangeNewProfileName: (value: string) => void;
  onCreateProfile: (event: FormEvent) => Promise<void>;
  step2Done: boolean;
  step3Done: boolean;
  step4Done: boolean;
  completedSteps: number;
  progressBar: ReactNode;
}

export function WorkspaceLaunchDeck({
  mode,
  env,
  lane,
  account,
  status,
  nodes,
  clients,
  busy,
  navigate,
  onOpenAccount,
  onOpenConnectClient,
  onCopyCommand,
  onCreateLocalProfile,
  newProfileName,
  onChangeNewProfileName,
  onCreateProfile,
  step2Done,
  step3Done,
  step4Done,
  completedSteps,
  progressBar,
}: WorkspaceLaunchDeckProps) {
  const [cmdVariant, setCmdVariant] = useState<"pair" | "npx" | "prompt">("pair");
  const [previewModes, setPreviewModes] = useState<Record<string, "allow" | "approve" | "deny">>(() =>
    Object.fromEntries(SAMPLE_PREVIEW_SITES.map((item) => [item.origin, item.defaultMode])),
  );

  const activeLaunchCmd = mode === "cloud" ? loginCommand(env, cmdVariant === "npx") : "hansonhub up";
  const activeLaunchPrompt = buildCommandAgentPrompt(
    "Help me pair the intended device with HansOnHub.",
    activeLaunchCmd,
  );

  return (
    <>
      <section className="profiles-launch-stage" aria-label="Operator pass and local launch">
        <OperatorPassCard
          env={env}
          mode={mode}
          account={account}
          status={status}
          nodes={nodes}
          clients={clients}
          navigate={navigate}
          onEditAccount={onOpenAccount}
        />

        <article className="panel-card launch-deck">
          <div className="launch-deck-head">
            <div>
              <h2 className="card-title">
                {mode === "cloud" ? "Bridge your local browser" : "Create your first local profile"}
              </h2>
              <p className="card-sub">
                {mode === "cloud"
                  ? <>Pair a device with {lane} to sync profiles. Pairing replaces the current connection. <OtherPortalLink env={env} /></>
                  : "Create or load a local browser profile to manage domain permissions."}
              </p>
            </div>
            {mode === "cloud" && (
              <SegmentedControl
                className="launch-format-seg"
                ariaLabel="Launch command format"
                role="tablist"
                display="text-only"
                size="sm"
                value={cmdVariant}
                onChange={setCmdVariant}
                options={[
                  { value: "pair", label: "CLI", tone: "accent" },
                  { value: "npx", label: "npx", tone: "accent" },
                  { value: "prompt", label: "Agent prompt", tone: "accent" },
                ]}
              />
            )}
          </div>

          {mode === "cloud" ? (
            cmdVariant === "prompt" ? (
              <div key="prompt" className="code-well mcp-prompt-well portal-swap-in">
                <AgentPromptPreview
                  lead="Help me pair the intended device with HansOnHub:"
                  steps={[
                    {
                      title: "Verify target",
                      body: "Confirm the device and check its existing pairing. Ask before switching accounts or environments.",
                    },
                    {
                      title: "Run command",
                      body: <code className="prompt-inline-code">{activeLaunchCmd}</code>,
                    },
                    {
                      title: "Guardrails",
                      body: "Ask before changing permissions. Keep credentials and tokens out of chat.",
                    },
                  ]}
                />
                <div className="code-well-actions launch-prompt-actions">
                  <button type="button" className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
                    <PortalIcon name="terminal" size={14} />
                    <span>Connect AI client</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-sm copy-corner"
                    onClick={() => onCopyCommand(activeLaunchPrompt, "HansOnHub launch agent prompt")}
                  >
                    <PortalIcon name="copy" size={14} />
                    <span>Copy prompt</span>
                  </button>
                </div>
              </div>
            ) : (
              <div key={cmdVariant} className="launch-cmd-box portal-swap-in">
                <div className="launch-cmd-line">
                  <span className="launch-prompt-glyph mono" aria-hidden="true">
                    $
                  </span>
                  <code className="mono">{activeLaunchCmd}</code>
                </div>
                <div className="launch-cmd-actions">
                  <CommandSetupActions command={activeLaunchCmd} label="HansOnHub launch"
                    action="Help me pair the intended device with HansOnHub." onCopy={onCopyCommand} />
                  <button type="button" className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
                    <PortalIcon name="terminal" size={14} />
                    <span>Connect AI client</span>
                  </button>
                </div>
              </div>
            )
          ) : (
            onCreateLocalProfile && (
              <form className="inline-form compact-form" onSubmit={onCreateProfile}>
                <input
                  className="text-input"
                  placeholder="Profile name (e.g. Work)"
                  value={newProfileName}
                  onChange={(e) => onChangeNewProfileName(e.target.value)}
                />
                <button type="submit" className="btn-primary" disabled={busy}>
                  Create profile
                </button>
              </form>
            )
          )}

          <div className="launch-readiness">
            <div className="launch-readiness-head">
              <span>Setup progress</span>
              <strong className="tabular-nums">{completedSteps * 25}%</strong>
            </div>
            {progressBar}
            <div className="setup-steps is-compact-grid">
              <div className="setup-step is-done">
                <span className="step-check" aria-hidden="true">
                  <PortalIcon name="check" size={12} />
                </span>
                <span>{mode === "cloud" ? "Account signed in" : "Local daemon ready"}</span>
              </div>
              <button
                type="button"
                className={step2Done ? "setup-step is-done" : "setup-step is-next"}
                onClick={() =>
                  mode === "cloud" ? onCopyCommand(activeLaunchCmd, "launch command") : onOpenAccount()
                }
              >
                <span className="step-check" aria-hidden="true">
                  {step2Done ? <PortalIcon name="check" size={12} /> : "2"}
                </span>
                <span>{mode === "cloud" ? "Launch on device" : "Load profile"}</span>
              </button>
              <button
                type="button"
                className={step3Done ? "setup-step is-done" : "setup-step"}
                onClick={onOpenAccount}
              >
                <span className="step-check" aria-hidden="true">
                  {step3Done ? <PortalIcon name="check" size={12} /> : "3"}
                </span>
                <span>Review site rules</span>
              </button>
              <button
                type="button"
                className={step4Done ? "setup-step is-done" : "setup-step"}
                onClick={onOpenConnectClient}
              >
                <span className="step-check" aria-hidden="true">
                  {step4Done ? <PortalIcon name="check" size={12} /> : "4"}
                </span>
                <span>Connect AI client</span>
              </button>
            </div>
          </div>
        </article>
      </section>

      <section className="panel-card preview-sandbox-card" aria-label="Try site controls">
        <div className="card-head-inline">
          <div className="preview-head-copy">
            <div className="site-origin-line">
              <h2 className="card-title">Try site controls</h2>
              <span className="badge is-muted">Preview</span>
            </div>
            <p className="card-sub">Explore sample permissions before pairing your device.</p>
          </div>
          {mode === "cloud" && (
            <CommandSetupActions command={activeLaunchCmd} label="HansOnHub launch"
              action="Help me pair the intended device with HansOnHub." onCopy={onCopyCommand} />
          )}
        </div>

        <div className="site-list" role="list">
          {SAMPLE_PREVIEW_SITES.map((item) => {
            const modeVal = previewModes[item.origin] ?? item.defaultMode;
            return (
              <div key={item.origin} className="site-row is-preview-row" role="listitem">
                <div className="site-identity">
                  <SiteFavicon originOrHost={item.origin} mode={mode} size={16} className="icon-bay" />
                  <div className="site-meta">
                    <strong className="mono">{item.host}</strong>
                  </div>
                </div>

                <SegmentedControl
                  className="tier-control"
                  ariaLabel={`Preview permission for ${item.host}`}
                  role="radiogroup"
                  display="text-only"
                  size="sm"
                  equalWidth
                  value={modeVal}
                  onChange={(nextMode) => setPreviewModes((prev) => ({ ...prev, [item.origin]: nextMode }))}
                  options={TIER_OPTIONS}
                />
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
