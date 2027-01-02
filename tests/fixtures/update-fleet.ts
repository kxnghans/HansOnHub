import type { PortalNode } from "../../portal/src/types";

const su = (over: Record<string, unknown>) => ({ installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current",
  serviceState: "registered", ...over }) as PortalNode["serviceUpdate"];
const node = (over: Partial<PortalNode>): PortalNode => ({ name: "Node", platform: "darwin", daemonVersion: "0.1.2-beta.3", status: "online",
  transport: "relay", lastSeenAt: null, id: "n", ...over } as PortalNode);
const beta = { environment: "beta", channel: "beta", latestVersion: "0.1.2-beta.4" };
const stable = { environment: "stable", channel: "stable", latestVersion: "0.1.2" };

/** Synthetic fleet: 3 eligible installs over 2 devices, plus offline / manual / opted-out / unknown / unauthorized variants. */
export const updateFleet: PortalNode[] = [
  node({ id: "mac-stable", name: "Mac Studio", daemonVersion: "0.1.1", serviceUpdate: su({ ...stable, deviceId: "dev-mac" }) }),
  node({ id: "mac-beta", name: "Mac Studio", serviceUpdate: su({ ...beta, deviceId: "dev-mac", activeTabs: 2 }) }),
  node({ id: "win-beta", name: "Windows laptop", platform: "win32", serviceUpdate: su({ ...beta, deviceId: "dev-win" }) }),
  node({ id: "off", name: "Old PC", platform: "win32", status: "offline", serviceUpdate: su({ ...beta, deviceId: "dev-off" }) }),
  node({ id: "manual", name: "VPS", platform: "linux", serviceUpdate: su({ ...beta, canRemoteUpdate: false, installMode: "manual" }) }),
  node({ id: "optout", name: "Mini", serviceUpdate: su({ ...beta, serviceState: "opted_out" }) }),
  node({ id: "unknown", name: "Legacy", daemonVersion: "0.1.2-beta.1" }),
  node({ id: "other-lane", name: "Other", serviceUpdate: su({ environment: "development", channel: "beta", latestVersion: "0.1.2-beta.4" }) }),
];
