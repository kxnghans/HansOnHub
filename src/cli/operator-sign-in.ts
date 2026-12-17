import { z } from "zod";
import { mappedAccount, readCredential } from "../browser/credential-provider";
import { signInGoogle } from "../browser/google-login";
import { ProfileBrowserLauncher } from "../browser/launcher";
import type { HansonAdminClient } from "./client";

export async function operatorSignIn(client: HansonAdminClient, home: string, id: string, finish: boolean) {
  const binding = mappedAccount(home, id);
  if (binding?.flow !== "google") return "missing-or-ambiguous-binding";
  if (process.env.DEBUG || process.env.PWDEBUG) return "disable-debug-logging";
  const launcher = new ProfileBrowserLauncher(home);
  try {
    const available = async (paused: boolean) => {
      const profile = (await client.listProfiles()).find(p => p.id === id);
      if (!profile || profile.unmanaged || profile.browseMode !== "locked" || (await client.status()).paused)
        return false;
      const parsed = z.object({ recovery: z.object({
        paused: z.literal(paused), pending: z.null(), origin: paused ? z.null() : z.unknown(),
      }) }).safeParse(profile);
      return parsed.success;
    };
    // Don't interrupt a client operation or take ownership of an unresolved write.
    // A previous sign-in may have left a paused operator page without a pending write.
    if (!await available(finish) && (finish || !await available(true))) return "check-profile-and-recovery";
    if (!finish && !await client.operatorSession(id, "takeover")) return "takeover-required";
    await launcher.attachProfile(id);
    const context = launcher.getAttachedHandle(id)?.context;
    if (!context || !await available(true)) return "takeover-required";
    const page = context.pages().at(-1);
    if (!page || (!finish && page.url() !== "about:blank")) return "operator-tab-required";
    const status = await signInGoogle(page, binding.username, finish, async () =>
      await available(true) ? readCredential(binding.source, binding.passwordKey) : undefined);
    if (status !== "verified") return status;
    if (page !== context.pages().at(-1) || !await available(true)) return "check-profile-and-recovery";
    return await client.operatorSession(id, "resume") ? "resume-required" : "verified";
  } catch {
    return "check-operator-session";
  } finally {
    await launcher.detachAll();
  }
}
