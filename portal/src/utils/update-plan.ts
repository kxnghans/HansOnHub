import type { UpdateChannel } from "@hansonhub/contracts/relay-protocol";
import type { CloudEnvKey, PortalNode } from "../types";
import { compareDaemonSemver, parseVersionTuple } from "./version";

/** Deployment lane. Explicit (connection environment), never read off a version string or a display name. */
export type UpdateLane = "stable" | "beta" | "development";
export const LANE_LABEL: Record<UpdateLane, string> = { stable: "Stable", beta: "Beta", development: "Development" };
const LANE_CHANNEL: Partial<Record<UpdateLane, UpdateChannel>> = { stable: "stable", beta: "beta" };

export const laneOfEnv = (env?: CloudEnvKey): UpdateLane | undefined => (env === "prod" ? "stable" : env === "qa" ? "beta" : undefined);

export type UpdateEligibility =
  | "ready" | "enable_managed" | "offline" | "manual" | "opted_out" | "unsupported" | "unknown" | "unauthorized" | "mismatch";

export interface PortalOutdatedNode {
  nodeId: string;
  nodeName: string;
  platform: string;
  status: PortalNode["status"];
  currentVersion: string;
  targetVersion: string;
  lane: UpdateLane;
  channel?: UpdateChannel;
  channelVerified: boolean;
  /** Physical-device grouping key: the owner-scoped device id when reported, otherwise this node alone. */
  deviceKey: string;
  eligibility: UpdateEligibility;
  reason?: string;
  /** Secondary recovery: the command to run on that device, only shown when Update is not available. */
  command: string;
  activeTabs: number;
  busy: boolean;
}

export interface UpdatePlanContext {
  env?: CloudEnvKey;
  /** Lanes this Portal session holds separate owner auth for. Defaults to the session's own lane. */
  authorizedLanes?: readonly UpdateLane[];
  /** Release pinned into this Portal build, trusted only for the session's own lane and default channel. */
  referenceVersion?: string | null;
}

export const isSelectable = (item: Pick<PortalOutdatedNode, "eligibility">) => item.eligibility === "ready" || item.eligibility === "enable_managed";
export const defaultSelected = (item: Pick<PortalOutdatedNode, "eligibility">) => item.eligibility === "ready";
export const installKey = (item: Pick<PortalOutdatedNode, "lane" | "nodeId">) => `${item.lane}:${item.nodeId}`;

const ALL_LANES: readonly UpdateLane[] = ["stable", "beta", "development"];
/** The local dashboard talks straight to its own daemon with the local admin token, so its own lane is authorized. */
export const LOCAL_UPDATE_LANES = ALL_LANES;
const SERVICE_COMMAND = "hansonhub service install";
const UPDATE_COMMAND = "hansonhub update";
const IN_FLIGHT = new Set(["pending", "downloading", "waiting", "restarting"]);

type Update = NonNullable<PortalNode["serviceUpdate"]>;
type PlanNode = Pick<PortalNode, "id" | "status"> & Partial<Pick<PortalNode, "name" | "platform" | "daemonVersion" | "serviceUpdate" | "loginService" | "isPeer">>;

function classify(node: PlanNode, su: Update | undefined, lane: UpdateLane, authorized: readonly UpdateLane[]): [UpdateEligibility, string?, string?] {
  if (lane === "development" || su?.environment === "development") return ["unsupported", "Development installs update from source."];
  if (!authorized.includes(lane)) return ["unauthorized", `Sign in to ${LANE_LABEL[lane]} to update this install.`];
  if (node.status !== "online") return ["offline", "Offline. Update once it reconnects."];
  if (node.isPeer) return ["manual", "Managed from its own dashboard."];
  if (!su) return ["unknown", "Older version can't confirm update support."];
  if (su.channel && LANE_CHANNEL[lane] !== su.channel) {
    return ["mismatch", `${LANE_LABEL[lane]} install is on the ${su.channel} channel. Migrating needs its own review.`];
  }
  const service = su.serviceState ?? (node.loginService === "opted_out" ? "opted_out" : node.loginService === "missing" ? "missing" : undefined);
  if (service === "opted_out") return ["opted_out", "Startup at login is turned off on this device.", SERVICE_COMMAND];
  if (service === "unsupported") return ["unsupported", "This install type updates from the command line."];
  if (service === "missing") {
    return su.canEnableManaged
      ? ["enable_managed", "Turns on startup at login for this install, then updates it."]
      : ["manual", "Startup service is missing. Run the setup command on the device.", SERVICE_COMMAND];
  }
  if (!su.canRemoteUpdate) return ["manual", "Updates from the command line."];
  return ["ready"];
}

/**
 * Outdated installations with explicit identity. The target is the verified release for the
 * installation's own lane and channel: the newest release reported by same-lane, same-channel
 * installations from their own signed check, or (for the session's own lane only) the release
 * pinned into this Portal. Never the largest peer version and never guessed from a `-beta.` tag.
 */
export function deriveOutdatedNodes(nodes: readonly PlanNode[] = [], ctx: UpdatePlanContext = {}): { targetVersion: string | null; outdatedNodes: PortalOutdatedNode[] } {
  const own = laneOfEnv(ctx.env);
  const authorized = ctx.authorizedLanes ?? (own ? [own] : ALL_LANES);
  const active = nodes.filter((node) => node.status !== "revoked");
  const laneOf = (node: PlanNode) => node.serviceUpdate?.environment ?? own ?? "development";
  const catalog = new Map<string, string>();
  const offer = (key: string, version?: string | null) => {
    if (!version || !parseVersionTuple(version)) return;
    const prev = catalog.get(key);
    if (!prev || compareDaemonSemver(version, prev) > 0) catalog.set(key, version);
  };
  for (const node of active) {
    const su = node.serviceUpdate;
    if (su?.channel) offer(`${laneOf(node)}:${su.channel}`, su.latestVersion);
  }
  const pinned = ctx.referenceVersion?.trim().replace(/^v/i, "");
  const ownChannel = own && LANE_CHANNEL[own];
  // Fallback only when the pinned release clearly belongs to the session's own default channel.
  if (pinned && own && ownChannel && /-beta\.\d+$/.test(pinned) === (ownChannel === "beta") && !catalog.has(`${own}:${ownChannel}`)) {
    offer(`${own}:${ownChannel}`, pinned);
  }
  const outdatedNodes = active.flatMap((node): PortalOutdatedNode[] => {
    const currentVersion = node.daemonVersion?.trim().replace(/^v/i, "");
    if (!currentVersion || !parseVersionTuple(currentVersion)) return [];
    const su = node.serviceUpdate;
    const lane = laneOf(node);
    const channel = su?.channel ?? LANE_CHANNEL[lane];
    const targetVersion = channel && catalog.get(`${lane}:${channel}`);
    if (!targetVersion || compareDaemonSemver(currentVersion, targetVersion) >= 0) return [];
    const [eligibility, reason, command] = classify(node, su, lane, authorized);
    return [{ nodeId: node.id, nodeName: node.name?.trim() || node.id, platform: node.platform || "unknown", status: node.status,
      currentVersion, targetVersion, lane, channel: su?.channel, channelVerified: Boolean(su?.channel),
      deviceKey: su?.deviceId ?? `node:${node.id}`, eligibility, reason, command: command ?? UPDATE_COMMAND, activeTabs: su?.activeTabs ?? 0,
      busy: Boolean(su && IN_FLIGHT.has(su.updateState)) }];
  }).sort((a, b) => {
    if (a.status === "online" && b.status !== "online") return -1;
    if (a.status !== "online" && b.status === "online") return 1;
    return a.nodeName.localeCompare(b.nodeName) || a.lane.localeCompare(b.lane);
  });
  return { targetVersion: outdatedNodes[0]?.targetVersion ?? null, outdatedNodes };
}
