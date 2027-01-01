import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import type { SaveToVaultAdapter } from "../browser-permissions";
import { buildVaultSubprocessEnv, config, detectPresetForSource, isNoVaultConfigured, resolveEnabledSourcesForEntry } from "./schemas-and-presets";

export type LoginProvider = "bitwarden" | "1password";

export function loginWriter(home: string, controls?: ReadonlyArray<{id: string; enabled: boolean}>) {
  try {
    const data = config.parse(JSON.parse(readFileSync(join(home, "credential-providers.json"), "utf8")));
    if (isNoVaultConfigured(data)) return;
    const names = data.selectedVault ? [data.selectedVault] : data.providerOrder ?? Object.keys(data.providers);
    for (const src of resolveEnabledSourcesForEntry(data, names, controls, {}, home).sources) {
      const provider = detectPresetForSource(src);
      if (src.kind !== "cli" || (provider !== "bitwarden" && provider !== "1password")) continue;
      return {
        provider: provider as LoginProvider,
        async writeEntry({origin, username, secretValue, accountLabel}) {
          // Only the official CLI receives the login, via stdin. Discard its echoed item.
          const bw = provider === "bitwarden";
          const item = bw
            ? {type: 1, name: accountLabel, login: {username, password: secretValue, uris: [{uri: origin, match: 3}]}}
            : {category: "LOGIN", title: accountLabel, urls: [{href: origin, primary: true}], fields: [
              {id: "username", type: "STRING", purpose: "USERNAME", value: username},
              {id: "password", type: "CONCEALED", purpose: "PASSWORD", value: secretValue},
            ]};
          const raw = Buffer.from(JSON.stringify(item));
          const input = bw ? Buffer.from(raw.toString("base64")) : raw;
          try {
            return await new Promise<{ saved: boolean }>((resolve) => {
              const child = spawn(src.executable, bw ? ["create","item","--nointeraction"] : ["item","create","--vault","Private","-"], {
                env: buildVaultSubprocessEnv(src), stdio: ["pipe","ignore","ignore"], windowsHide: true, timeout: 15_000, killSignal: "SIGKILL",
              });
              child.on("error", () => resolve({saved: false}));
              child.on("close", code => resolve({saved: code === 0}));
              child.stdin.on("error", () => resolve({saved: false}));
              child.stdin.end(input);
            });
          } finally { raw.fill(0); input.fill(0); }
        },
      } satisfies SaveToVaultAdapter;
    }
  } catch { return; }
}
