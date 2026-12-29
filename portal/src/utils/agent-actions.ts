import type { Controls, PermissionsPreset } from "../../../src/contracts/controls";
import {
  AGENT_ACTIONS_PRESET_CONFIGS,
  deriveAgentActionsPreset,
  type AgentActionControlSet,
} from "../../../src/contracts/resolve-controls";

export type AgentActionsPreset = PermissionsPreset;
export type AgentActionSettings = Pick<AgentActionControlSet, "allowAgentsToAddSites" | "agentSecretsSignIn"> &
  Partial<Pick<AgentActionControlSet, "systemManagement" | "securityConfig">>;

export function agentActionsPreset(settings: AgentActionSettings): AgentActionsPreset {
  return deriveAgentActionsPreset({
    ...settings,
    systemManagement: settings.systemManagement ?? "ask",
    securityConfig: settings.securityConfig ?? "ask",
  });
}

/** Write all 4 unified Agent Actions sub-controls; backend authorization remains authoritative. */
export function writeAgentActions(
  layer: Controls["hub"],
  settings: AgentActionSettings | Exclude<AgentActionsPreset, "custom">,
): void {
  if (typeof settings === "string") {
    const values = AGENT_ACTIONS_PRESET_CONFIGS[settings];
    layer.agentActionsPreset = settings;
    layer.allowAgentsToAddSites = values.allowAgentsToAddSites;
    layer.agentSecretsSignIn = values.agentSecretsSignIn;
    layer.systemManagement = values.systemManagement;
    layer.securityConfig = values.securityConfig;
    return;
  }
  layer.allowAgentsToAddSites = settings.allowAgentsToAddSites;
  layer.agentSecretsSignIn = settings.agentSecretsSignIn;
  if (settings.systemManagement) layer.systemManagement = settings.systemManagement;
  if (settings.securityConfig) layer.securityConfig = settings.securityConfig;
}
