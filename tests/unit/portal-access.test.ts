import { backgroundReview } from "../../portal/src/utils/workspace";
import { buildAnalyticsFromAudit } from "../../portal/src/adapters/cloud";
import { expect, test } from "bun:test";
import {
  verifiedRead,
  clientOverridesFor,
  changeClientOverride,
  clientOverrideIsSet,
  deviceOverrides,
  globalScope,
  locationOf,
  restore,
} from "../../portal/src/utils/access";
import { resolveSiteReview, reviewSite, siteRules } from "../../portal/src/utils/site-policy";
import { privacyCsv } from "../../portal/src/utils/privacy";
import { defaults } from "../../src/contracts/resolve-controls";
import type { ControlState, PortalClient, PortalProfile } from "../../portal/src/types";
const client: PortalClient = { id: "c", nodeId: "d", name: "Agent", revokedAt: null };
const grant = { clientId: "c", profileId: "p", remaining: 1, until: "2030-01-01T00:00:00Z" };
const controls: ControlState["controls"] = {
  hub: { autoLaunch: false },
  node: { autoLaunch: true, headlessMode: true },
  profiles: { p: { stagingEnabled: true } },
  advanced: ["c", "other"],
  companions: [{ clientId: "c", profileId: "p", origin: "https://example.com", resources: ["image"] }],
  grants: [
    grant,
    { ...grant, clientId: "other" },
    { ...grant, profileId: "past", until: "2020-01-01T00:00:00Z" },
    { ...grant, profileId: "used", remaining: 0 },
  ],
};
test("transport labels separate BYO, Relay and Cloud without guessing unknown locations", () => {
  expect(["local", "byo", "Tailscale", "Hanson Relay", "relay", "Cloud", "unknown"].map(locationOf)).toEqual([
    "Local",
    "Local",
    "Local",
    "Relay",
    "Relay",
    "Cloud",
    "Unknown",
  ]);
});
test("device differences compare against inherited values and reset without flattening profiles", () => {
  expect(defaults.autoLaunch).toBe(true);
  expect(deviceOverrides(controls)).toEqual([{ key: "autoLaunch", value: true, parent: false }]);
  expect(deviceOverrides({ ...controls, hub: {}, node: { autoLaunch: false } })).toEqual([
    { key: "autoLaunch", value: false, parent: true },
  ]);
  expect(restore(controls, undefined, "autoLaunch")).toEqual({ ...controls, node: { headlessMode: true } });
  expect(restore(controls)).toEqual({ ...controls, node: {} });
});
test("client reset isolates advanced tools and grants from unrelated clients, profiles and companions", () => {
  expect(clientOverridesFor(controls, "c", Date.parse("2026-12-16"))).toEqual(["advanced", "grant:p"]);
  expect(restore(controls, client, "advanced")).toEqual({ ...controls, advanced: ["other"] });
  expect(restore(controls, client, "grant:p")).toEqual({ ...controls, grants: controls.grants.slice(1) });
  expect(restore(controls, client)).toEqual({
    ...controls,
    advanced: ["other"],
    grants: [{ ...grant, clientId: "other" }],
  });
  expect(controls.advanced).toEqual(["c", "other"]);
  const scoped = { ...controls, clients: { c: { disabled: true, write: false, files: true } } };
  expect(restore(scoped, client, "disabled").clients?.c).toEqual({ write: false, files: true });
  expect(restore(scoped, client, "write").clients?.c).toEqual({ disabled: true, files: true });
  expect(restore(scoped, client).clients?.c).toEqual({ files: true });
});
test("site review isolates selected profiles and excludes protected, revoked and overlapping scopes", () => {
  const profile: PortalProfile = {
    id: "p",
    nodeId: "d",
    name: "Personal",
    healthStatus: "ready",
    isProtected: false,
  };
  const snapshot = {
    nodes: [
      {
        id: "d",
        name: "Desktop",
        status: "offline",
        platform: "win",
        daemonVersion: "1",
        lastSeenAt: null,
        transport: "relay",
      },
    ],
    clients: [client, { ...client, id: "r", revokedAt: "2025-01-01" }],
    profiles: [profile, { ...profile, id: "b", isProtected: true }],
    policies: [
      {
        id: "old",
        nodeId: "d",
        clientId: "c",
        profileId: "p",
        origin: "https://*.example.com",
        readAllowed: false,
        interactMode: "deny" as const,
        revokedAt: null,
      },
    ],
  };
  const link = (profileId: string, clientId: string, origin: string) =>
    resolveSiteReview(snapshot, JSON.stringify(["d", profileId, clientId, origin]));
  expect(link("p", "c", "https://other.com")).toEqual({ key: "d::p", client: "c", site: "https://other.com" });
  expect(link("b", "c", "https://other.com")).toBeUndefined();
  expect(reviewSite({ ...snapshot, profiles: [{ ...profile, isProtected: undefined }] },
    globalScope, "https://other.com").targets).toHaveLength(0);
  expect(link("p", "r", "https://other.com")).toBeUndefined();
  expect(link("p", "c", "https://www.example.com")).toBeUndefined();
  expect(link("p", "c", "https://other.com/private")).toBeUndefined();
  expect(link("p", "c", "https://*.other.com")).toBeUndefined();
  expect(resolveSiteReview(snapshot, "{")).toBeUndefined();
  const entry = { nodeId: "d", profileId: "p", clientId: "c", origin: "https://cdn.other.com",
    count: 1, lastSeenAt: "2026-12-17", resourceTypes: ["script"] };
  const assets = { ...snapshot, blockedOrigins: [{ ...entry, isTracker: true, origin: "https://tracker.com" }, entry] };
  expect(backgroundReview(assets, "d::p::c")).toEqual({
    tab: "pending", profileKey: "d::p", focusId: "blocked:d::p::c::https://cdn.other.com",
  });
  expect(backgroundReview(assets, "another::p::c")).toBeNull();
  expect(backgroundReview(assets, "d::p::other")).toBeNull();
  const result = reviewSite(snapshot, globalScope, "https://other.com");
  expect(result.targets.map((t) => t.profileId)).toEqual(["p"]);
  expect(result.protectedCount).toBe(1);
  expect(result.offline).toBe(1);
  expect(reviewSite(snapshot, globalScope, "https://www.example.com").targets).toHaveLength(0);
  expect(
    reviewSite(snapshot, { level: "profile", node: "d", profile: "b" }, "https://other.com").targets
  ).toHaveLength(0);
  snapshot.policies[0]!.origin = "https://www.example.com";
  expect(reviewSite(snapshot, globalScope, "https://*.example.com").targets).toHaveLength(0);
});
test("read-only site grants block both groups and never opt into automatic writes", () => {
  expect(siteRules(false, false)).toMatchObject({
    submit: "block",
    download: "block",
    upload: "block",
    click: "block",
  });
  expect(siteRules(true, false)).toEqual({ upload: "block", download: "block" });
  expect(siteRules(true, true)).toEqual({});
});
test("CSV export preserves nested records and quotes formula-like strings", () => {
  const text = privacyCsv({ audit: ["=1+2", { value: "hello,world" }], missing: undefined });
  expect(text.split("\r\n")).toHaveLength(4);
  expect(text).toContain('"""=1+2"""');
  expect(text).toContain('""hello,world""');
});

test("local analytics recognize MCP reads and exclude pending actions from completed outcomes", () => {
  const row = {
    id: "read",
    ts: new Date().toISOString(),
    origin: "https://example.com",
    action: "mcp.read_page",
    decision: "allow",
    reasonCode: "OK",
  };
  const { decisions } = buildAnalyticsFromAudit([
    row,
    { ...row, id: "write", action: "mcp.submit_form" },
    { ...row, id: "pending", action: "mcp.submit_form", decision: "pending_approval" },
    { ...row, id: "deny", decision: "deny" },
  ]);
  expect(decisions).toEqual({ autoReads: 1, approvedWrites: 1, blocked: 1 });
});

test("an allowed page request only earns a receipt when it reached usable content", () => {
  const event = { action: "mcp.read_page", decision: "allow", reasonCode: "OK" };
  expect(verifiedRead(event)).toBe(true);
  for (const reasonCode of ["PAGE_BLOCKED_COMPANION", "PAGE_SIGN_IN_WALL", "PAGE_EMPTY_DOM", "PAGE_UNAVAILABLE"]) {
    expect(verifiedRead({ ...event, reasonCode })).toBe(false);
  }
  expect(verifiedRead({ ...event, decision: "deny" })).toBe(false);
});

test("client setting changes only its reviewed override and never grants write", () => {
  const baseline = { ...controls, clients: { c: { files: true }, other: { disabled: true } } };
  const readOnly = changeClientOverride(baseline, "c", "write", true);
  expect(readOnly.clients).toEqual({ c: { files: true, write: false }, other: { disabled: true } });
  expect(clientOverrideIsSet(readOnly, "c", "write")).toBe(true);
  expect(changeClientOverride(readOnly, "c", "write", false)).toEqual(baseline);
  expect(changeClientOverride(readOnly, "c", "disabled", true).clients)
    .toEqual({ c: { files: true, write: false, disabled: true }, other: { disabled: true } });
  const coreOnly = changeClientOverride(readOnly, "c", "advanced", false);
  expect(coreOnly.advanced).toEqual(["other"]);
  expect(coreOnly.grants).toEqual(baseline.grants);
  expect(baseline.clients.c).toEqual({ files: true });
});
