export type InteractMode = "deny" | "approve" | "allow";

export interface CompanionPreset {
  id: string;
  name: string;
  description: string;
  primaryOrigin: string;
  companionOrigins: readonly string[];
  defaultInteractMode: InteractMode;
}

// Compatibility response for older consoles. New rules always start with observed hosts.
export const COMPANION_ORIGIN_PRESETS: readonly CompanionPreset[] = [];
/** Look up a curated SPA companion-origin preset by canonical slug (case-insensitive). */
export function getCompanionPresetById(presetId: string): CompanionPreset | null {
  const normalized = presetId.trim().toLowerCase();
  return COMPANION_ORIGIN_PRESETS.find((preset) => preset.id === normalized) ?? null;
}
