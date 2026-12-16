import type { Controls } from "./controls";
export const defaults = {
  autoLaunch: true,
  headlessMode: true,
  groupSubdomains: false,
  stagingEnabled: false,
  awake: "job" as const,
};
export function resolveControls(c: Controls, id?: string) {
  return { ...defaults, ...c.hub, ...c.node, ...(id ? c.profiles[id] : {}) };
}
