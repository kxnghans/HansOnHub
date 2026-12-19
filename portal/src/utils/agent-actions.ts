import type { Controls, TriStateControlMode } from "../../../src/contracts/controls";

export type AgentActionsPreset = "block" | "ask" | "custom" | "allow";
export type AgentActionSettings = {
  allowAgentsToAddSites: boolean;
  agentSecretsSignIn: TriStateControlMode;
};

const settingsByPreset: Record<Exclude<AgentActionsPreset, "custom">, AgentActionSettings> = {
  block: { allowAgentsToAddSites: false, agentSecretsSignIn: "block" },
  ask: { allowAgentsToAddSites: true, agentSecretsSignIn: "ask" },
  allow: { allowAgentsToAddSites: true, agentSecretsSignIn: "allow" },
};

export function agentActionsPreset(settings: AgentActionSettings): AgentActionsPreset {
  for (const preset of ["block", "ask", "allow"] as const) {
    const target = settingsByPreset[preset];
    if (
      settings.allowAgentsToAddSites === target.allowAgentsToAddSites &&
      settings.agentSecretsSignIn === target.agentSecretsSignIn
    ) return preset;
  }
  return "custom";
}

/** Mutate only the existing supported fields; the authorization backend remains authoritative. */
export function writeAgentActions(
  layer: Controls["hub"],
  settings: AgentActionSettings | Exclude<AgentActionsPreset, "custom">,
): void {
  const values = typeof settings === "string" ? settingsByPreset[settings] : settings;
  layer.allowAgentsToAddSites = values.allowAgentsToAddSites;
  layer.agentSecretsSignIn = values.agentSecretsSignIn;
}
