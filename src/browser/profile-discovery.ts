import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProfileDirectorySchema } from "../contracts";
import { probeCdpEndpoint } from "./launcher";

import type { LocalProfileChoice } from "../contracts";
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
    ).map(profileDirectory => ({name:(path.basename(root) === "User Data" ? path.basename(path.dirname(root)) : path.basename(root)) + " " + profileDirectory, userDataDir:root, profileDirectory}));
  } catch {
    return [];
  }
}

export async function discoverLocalProfiles(home = os.homedir()) {
  const base = process.env.LOCALAPPDATA ?? path.join(home, "AppData/Local");
  const roots = process.platform === "win32"
    ? ["Google/Chrome/User Data","Microsoft/Edge/User Data","BraveSoftware/Brave-Browser/User Data","Vivaldi/User Data"].map(dir => path.join(base,dir))
    : process.platform === "darwin"
      ? ["Google/Chrome", "Microsoft Edge", "BraveSoftware/Brave-Browser","Vivaldi"].map(dir => path.join(home,"Library/Application Support",dir))
      : ["google-chrome","chromium","microsoft-edge","BraveSoftware/Brave-Browser","vivaldi"].map(dir => path.join(home,".config",dir));
  roots.unshift(path.join(home, ".chrome-automation"));
  const choices = roots.flatMap(profileDirectories);
  if (await probeCdpEndpoint(9222, 450))
    choices.push({ name:"Live browser on port 9222", cdpUrl:"http://127.0.0.1:9222" });
  return choices;
}
