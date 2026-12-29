import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { KeychainBackend } from "../../core/config-store";
import { buildVaultSubprocessEnv, config, detectPresetForSource } from "./schemas-and-presets";

async function run(executable: string, args: string[], env: Record<string, string>) {
  const { stdout } = await promisify(execFile)(executable, args, {
    env, shell: false, windowsHide: true, timeout: 10_000, maxBuffer: 8192,
  });
  return stdout.trim();
}

/** A local sign-in needs an explicit email. Remote tickets can only unlock an existing login. */
export async function unlockBitwarden(home: string, keychain: KeychainBackend, input: { password: string; email?: string },
  current: () => boolean, execute = run): Promise<void> {
  if (keychain.kind === "file_0600_fallback" || keychain.degradedPlaintextFallback || process.env.BW_SESSION || !current()) throw new Error("Unavailable");
  const settings = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  const candidates = Object.values(settings.providers).filter(source => detectPresetForSource(source) === "bitwarden");
  const source = candidates[0];
  if (candidates.length !== 1 || source?.kind !== "cli" || !path.isAbsolute(source.executable)) throw new Error("Unavailable");
  const env = buildVaultSubprocessEnv(source);
  try {
    const previous = keychain.getSecret("bitwardenSession");
    const state = JSON.parse(await execute(source.executable, ["status"], previous ? { ...env, BW_SESSION: previous } : env));
    if (!current()) throw new Error();
    if (state.status === "unlocked" && !input.email) return;
    const command = input.email ? ["login", input.email] : ["unlock"];
    if (state.status !== (input.email ? "unauthenticated" : "locked")) throw new Error();
    const session = await execute(source.executable, [...command, "--passwordenv", "BW_PASSWORD", "--raw", "--nointeraction"],
      { ...env, BW_PASSWORD: input.password });
    if (!current() || !/^[A-Za-z0-9+/=_-]{24,1024}$/.test(session)) throw new Error();
    const verified = JSON.parse(await execute(source.executable, ["status"], { ...env, BW_SESSION: session }));
    if (verified.status !== "unlocked" || !current()) throw new Error();
    keychain.setSecret("bitwardenSession", session);
  } catch {
    // execFile errors can contain provider output.
    throw new Error("The device could not unlock Bitwarden.");
  }
}
