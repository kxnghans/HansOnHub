import type { Controls, TriStateControlMode } from "../../../src/contracts/controls";

export type AgentActionsPreset = "block" | "ask" | "custom" | "allow";
export type AgentActionSettings = {
  allowAgentsToAddSites: boolean;
  agentSecretsSignIn: TriStateControlMode;
  systemManagement?: TriStateControlMode;
  securityConfig?: TriStateControlMode;
};

const settingsByPreset: Record<Exclude<AgentActionsPreset, "custom">, Required<AgentActionSettings>> = {
  block: {
    allowAgentsToAddSites: false,
    agentSecretsSignIn: "block",
    systemManagement: "block",
    securityConfig: "block",
  },
  ask: {
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "ask",
    systemManagement: "ask",
    securityConfig: "ask",
  },
  allow: {
    allowAgentsToAddSites: true,
    agentSecretsSignIn: "allow",
    systemManagement: "allow",
    securityConfig: "allow",
  },
};

export function agentActionsPreset(settings: AgentActionSettings): AgentActionsPreset {
  const sys = settings.systemManagement ?? settings.agentSecretsSignIn;
  const sec = settings.securityConfig ?? settings.agentSecretsSignIn;
  for (const preset of ["block", "ask", "allow"] as const) {
    const target = settingsByPreset[preset];
    if (
      settings.allowAgentsToAddSites === target.allowAgentsToAddSites &&
      settings.agentSecretsSignIn === target.agentSecretsSignIn &&
      sys === target.systemManagement &&
      sec === target.securityConfig
    ) return preset;
  }
  return "custom";
}

/** Write all 4 unified Agent Actions sub-controls; backend authorization remains authoritative. */
export function writeAgentActions(
  layer: Controls["hub"],
  settings: AgentActionSettings | Exclude<AgentActionsPreset, "custom">,
): void {
  if (typeof settings === "string") {
    const values = settingsByPreset[settings];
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
