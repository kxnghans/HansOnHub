import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProfileDirectorySchema } from "../contracts";
import type { LocalProfileChoice } from "../contracts";
import { discoverDefaultBrowserTargets } from "./default-browser-attach";
import { probeCdpEndpoint } from "./launcher";

// Local State also contains encrypted keys and account details. Only return the
// directory identifiers. Keep live CDP separate because it cannot switch profiles.
export function profileDirectories(root: string): LocalProfileChoice[] {
  try {
    const file = path.join(root, "Local State");
    if (fs.statSync(file).size > 8 * 1024 * 1024) return [];
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return Object.keys(data.profile.info_cache).filter(key =>
      ProfileDirectorySchema.safeParse(key).success &&
      fs.existsSync(path.join(root, key)) && fs.lstatSync(path.join(root, key)).isDirectory()
    ).map(profileDirectory => ({
      name: (path.basename(root) === "User Data" ? path.basename(path.dirname(root)) : path.basename(root)) + " " + profileDirectory,
      userDataDir: root,
      profileDirectory,
      attachMode: "profile_directory" as const,
    }));
  } catch {
    return [];
  }
}

export async function discoverLocalProfiles(home = os.homedir()): Promise<LocalProfileChoice[]> {
  const choices: LocalProfileChoice[] = [];

  // Surface everyday Chromium-family browsers via DevToolsActivePort (`chrome://inspect/#remote-debugging`,
  // Brave, Edge, Chromium, Vivaldi) so users can attach without restarting. Never offer default OS
  // sub-profile launch entries here because Chrome 136+ blocks --remote-debugging-port on default dirs
  // and DevToolsActivePort cannot select a sub-profile reliably.
  const defaultBrowsers = await discoverDefaultBrowserTargets({ homeDir: home });
  for (const browser of defaultBrowsers) {
    choices.push({
      name: browser.remoteDebuggingActive
        ? `${browser.label} (live remote debugging)`
        : `${browser.label} (everyday browser)`,
      userDataDir: browser.userDataDir,
      browserKind: browser.browserKind,
      attachMode: "devtools_active_port",
      remoteDebuggingActive: browser.remoteDebuggingActive,
      inspectUrl: browser.inspectUrl,
    });
  }

  // Dedicated non-default automation directory still supports explicit --profile-directory launches.
  choices.push(...profileDirectories(path.join(home, ".chrome-automation")));

  if (await probeCdpEndpoint(9222, 450)) {
    choices.push({
      name: "Live browser on port 9222",
      cdpUrl: "http://127.0.0.1:9222",
      attachMode: "cdp_url",
      remoteDebuggingActive: true,
    });
  }
  return choices;
}
