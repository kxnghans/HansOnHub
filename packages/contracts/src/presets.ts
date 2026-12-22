export type InteractMode = "deny" | "approve" | "allow";

export interface CompanionPreset {
  id: string;
  name: string;
  description: string;
  primaryOrigin: string;
  takeoverOnly?: boolean;
  companionOrigins: readonly string[];
  defaultInteractMode: InteractMode;
}

// These exact pairs are suggestions. Only an operator can bind one to a live parent grant.
function preset(id: string, name: string, parent: string, hosts: string[], takeoverOnly = false): CompanionPreset {
  return {
    id, name, primaryOrigin: "https://" + parent, companionOrigins: hosts.map(host => "https://" + host),
    defaultInteractMode: "deny", takeoverOnly,
    description: takeoverOnly ? "Complete the challenge in Take over on device." : "Background resources only for " + parent,
  };
}
const google = ["www.gstatic.com", "fonts.gstatic.com", "lh3.googleusercontent.com"];
export const COMPANION_ORIGIN_PRESETS: readonly CompanionPreset[] = [
  preset("google-photos", "Google Photos", "photos.google.com", google),
  preset("google-gemini", "Gemini", "gemini.google.com", google),
  preset("google-login", "Google sign-in", "accounts.google.com", ["www.gstatic.com", "ssl.gstatic.com"]),
  preset("notion", "Notion", "app.notion.com", ["notion-static.com", "a.notion-static.com", "cdnjs.cloudflare.com"]),
  preset("stripe", "Stripe", "dashboard.stripe.com", ["b.stripecdn.com", "js.stripe.com"]),
  preset("yahoo-mail", "Yahoo Mail", "mail.yahoo.com", ["s.yimg.com", "s1.yimg.com"]),
  preset("yahoo-login", "Yahoo sign-in", "login.yahoo.com", ["s.yimg.com"]),
  preset("stripe-challenge", "hCaptcha", "dashboard.stripe.com", ["js.hcaptcha.com"], true),
];
export function presetAllows(id: string, parent: string, origin: string, resource: string) {
  const preset = getCompanionPresetById(id);
  if (!preset || preset.takeoverOnly || preset.primaryOrigin !== parent || !preset.companionOrigins.includes(origin))
    return false;
  if (origin === "https://js.stripe.com") return resource === "script";
  return ["script", "image", "font", "stylesheet"].includes(resource) ||
    (origin === "https://b.stripecdn.com" && resource === "fetch");
}
/** Look up a curated SPA companion-origin preset by canonical slug (case-insensitive). */
export function getCompanionPresetById(presetId: string): CompanionPreset | null {
  const normalized = presetId.trim().toLowerCase();
  return COMPANION_ORIGIN_PRESETS.find((preset) => preset.id === normalized) ?? null;
}
