export type InteractMode = "deny" | "approve" | "allow";

export interface CompanionPreset {
  id: string;
  name: string;
  description: string;
  primaryOrigin: string;
  companionOrigins: readonly string[];
  defaultInteractMode: InteractMode;
}

/**
 * Curated SPA companion-origin presets for common authenticated web apps.
 * Primary origins carry the requested interaction policy, while companion CDN/API origins
 * default to read-only for legacy exact presets and Ask for wildcard ecosystems.
 */
export const COMPANION_ORIGIN_PRESETS: readonly CompanionPreset[] = [
  {
    id: "google-apps",
    name: "Google Apps",
    description: "Google apps, user content, static assets and APIs across subdomains.",
    primaryOrigin: "https://*.google.com",
    companionOrigins: ["https://*.googleusercontent.com", "https://*.gstatic.com", "https://*.googleapis.com"],
    defaultInteractMode: "approve",
  },
  {
    id: "microsoft-365",
    name: "Microsoft 365",
    description: "Office, Microsoft 365, sign-in and shared assets across subdomains.",
    primaryOrigin: "https://*.office.com",
    companionOrigins: ["https://*.office365.com", "https://*.office.net", "https://*.microsoftonline.com", "https://graph.microsoft.com"],
    defaultInteractMode: "approve",
  },
  {
    id: "github-apps",
    name: "GitHub ecosystem",
    description: "GitHub, APIs, user content and assets across subdomains.",
    primaryOrigin: "https://*.github.com",
    companionOrigins: ["https://*.githubassets.com", "https://*.githubusercontent.com"],
    defaultInteractMode: "approve",
  },
  {
    id: "notion-apps",
    name: "Notion ecosystem",
    description: "Notion workspaces and uploaded content across subdomains.",
    primaryOrigin: "https://*.notion.so",
    companionOrigins: ["https://*.notionusercontent.com"],
    defaultInteractMode: "approve",
  },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "Google Drive web app plus required Google static, API, and avatar companion origins.",
    primaryOrigin: "https://drive.google.com",
    companionOrigins: [
      "https://accounts.google.com",
      "https://apis.google.com",
      "https://clients6.google.com",
      "https://content.googleapis.com",
      "https://docs.google.com",
      "https://lh3.googleusercontent.com",
      "https://ogads-pa.clients6.google.com",
      "https://play.google.com",
      "https://ssl.gstatic.com",
      "https://www.googleapis.com",
      "https://www.gstatic.com",
    ],
    defaultInteractMode: "approve",
  },
  {
    id: "outlook-m365",
    name: "Outlook / Microsoft 365",
    description: "Outlook webmail and Microsoft 365 boot CDNs, Microsoft Graph, and identity origins.",
    primaryOrigin: "https://outlook.live.com",
    companionOrigins: [
      "https://outlook.office.com",
      "https://outlook.office365.com",
      "https://login.microsoftonline.com",
      "https://login.live.com",
      "https://res.cdn.office.net",
      "https://res-1.cdn.office.net",
      "https://res.public.onecdn.static.microsoft",
      "https://substrate.office.com",
      "https://graph.microsoft.com",
      "https://statics.teams.cdn.office.net",
    ],
    defaultInteractMode: "approve",
  },
  {
    id: "github",
    name: "GitHub",
    description: "GitHub web UI with static assets, API, avatars, and raw content companions.",
    primaryOrigin: "https://github.com",
    companionOrigins: [
      "https://api.github.com",
      "https://github.githubassets.com",
      "https://avatars.githubusercontent.com",
      "https://raw.githubusercontent.com",
      "https://objects.githubusercontent.com",
      "https://collector.github.com",
    ],
    defaultInteractMode: "approve",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Notion workspace with media CDN, file storage, and real-time sync companions.",
    primaryOrigin: "https://www.notion.so",
    companionOrigins: [
      "https://notion.so",
      "https://img.notionusercontent.com",
      "https://file.notion.so",
      "https://msgstore.www.notion.so",
    ],
    defaultInteractMode: "approve",
  },
] as const;

/** Look up a curated SPA companion-origin preset by canonical slug (case-insensitive). */
export function getCompanionPresetById(presetId: string): CompanionPreset | null {
  const normalized = presetId.trim().toLowerCase();
  return COMPANION_ORIGIN_PRESETS.find((preset) => preset.id === normalized) ?? null;
}
