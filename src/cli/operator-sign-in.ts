import { z } from "zod";
import { diagnoseMappedAccount, readCredential } from "../browser/credential-provider";
import { signInGoogle } from "../browser/google-login";
import { getPageTargetId, ProfileBrowserLauncher } from "../browser/launcher";
import type { HansonAdminClient } from "./client";

export async function operatorSignIn(client: HansonAdminClient, home: string, id: string, finish: boolean, account?: string) {
  if (process.env.DEBUG || process.env.PWDEBUG) return "disable-debug-logging";
  const launcher = new ProfileBrowserLauncher(home);
  try {
    const diag = diagnoseMappedAccount(home, id, undefined, await client.vaultControls(), account);
    if (!diag.ok) {
      if (diag.reason === "ambiguous-binding") {
        return `ambiguous-binding (${diag.matchedCount} accounts: ${diag.matchedAccounts.join(", ")})`;
      }
      if (diag.reason === "provider-disabled") {
        return "provider-disabled";
      }
      if (diag.reason === "invalid-config") {
        return "invalid-binding-config";
      }
      return "missing-binding";
    }
    const binding = diag.binding;
    if (binding.flow !== "google") return "missing-binding";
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
    const session = await client.operatorSession(id, "takeover");
    if (!session.paused || !session.targetId) return "takeover-required";
    await launcher.attachProfile(id);
    const context = launcher.getAttachedHandle(id)?.context;
    if (!context || !await available(true)) return "takeover-required";
    // Use only the exact operator tab the daemon will verify on resume.
    const tabs = context.pages();
    const targets = await Promise.all(tabs.map(tab => getPageTargetId(tab).catch(() => undefined)));
    const page = tabs[targets.indexOf(session.targetId)];
    if (!page) return "operator-tab-required";
    await page.bringToFront();
    const status = await signInGoogle(page, binding.username, finish, async () =>
      await available(true) ? readCredential(binding.source, binding.passwordKey) : undefined);
    if (status !== "verified") return status;
    if (page.isClosed() || !await available(true)) return "check-profile-and-recovery";
    return (await client.operatorSession(id, "resume")).paused ? "resume-required" : "verified";
  } catch {
    return "check-operator-session";
  } finally {
    await launcher.detachAll();
  }
}
