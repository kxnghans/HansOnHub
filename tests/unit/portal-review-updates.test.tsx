import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement as h, useEffect } from "../../portal/node_modules/react";
import { createRoot } from "../../portal/node_modules/react-dom/client";
import { ReviewUpdates, initialSelection } from "../../portal/src/components/ReviewUpdates";
import { useNodeUpdates } from "../../portal/src/views/workspace/useNodeUpdates";
import { deriveOutdatedNodes, installKey, type PortalOutdatedNode } from "../../portal/src/utils/update-plan";
import { progressOf, type TrackedUpdate } from "../../portal/src/utils/update-progress";
import type { PortalNode } from "../../portal/src/types";

const su = (over: Record<string, unknown>) => ({ installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current",
  serviceState: "registered", ...over }) as PortalNode["serviceUpdate"];
const node = (over: Partial<PortalNode>): PortalNode => ({ name: "Node", platform: "darwin", daemonVersion: "0.1.2-beta.3", status: "online",
  transport: "relay", lastSeenAt: null, id: "n", ...over } as PortalNode);
const beta = { environment: "beta", channel: "beta", latestVersion: "0.1.2-beta.4" };
const stable = { environment: "stable", channel: "stable", latestVersion: "0.1.2" };

/** 3 eligible installs over 2 devices, plus offline / manual / opted-out / unknown / unauthorized variants. */
const fleet = [
  node({ id: "mac-stable", name: "Mac Studio", daemonVersion: "0.1.1", serviceUpdate: su({ ...stable, deviceId: "dev-mac" }) }),
  node({ id: "mac-beta", name: "Mac Studio", serviceUpdate: su({ ...beta, deviceId: "dev-mac", activeTabs: 2 }) }),
  node({ id: "win-beta", name: "Windows laptop", platform: "win32", serviceUpdate: su({ ...beta, deviceId: "dev-win" }) }),
  node({ id: "off", name: "Old PC", platform: "win32", status: "offline", serviceUpdate: su({ ...beta, deviceId: "dev-off" }) }),
  node({ id: "manual", name: "VPS", platform: "linux", serviceUpdate: su({ ...beta, canRemoteUpdate: false, installMode: "manual" }) }),
  node({ id: "optout", name: "Mini", serviceUpdate: su({ ...beta, serviceState: "opted_out" }) }),
  node({ id: "unknown", name: "Legacy", daemonVersion: "0.1.2-beta.1" }),
  node({ id: "dev", name: "Dev box", serviceUpdate: su({ environment: "development", channel: undefined }) }),
  node({ id: "other-lane", name: "Other", serviceUpdate: su({ environment: "development", channel: "beta", latestVersion: "0.1.2-beta.4" }) }),
];
const plan = () => deriveOutdatedNodes(fleet, { env: "qa", authorizedLanes: ["beta", "stable"] }).outdatedNodes;

test("plan marks only verified, authorized, registered installs ready", () => {
  const byId = Object.fromEntries(plan().map((item) => [item.nodeId, item.eligibility]));
  expect(byId).toMatchObject({ "mac-stable": "ready", "mac-beta": "ready", "win-beta": "ready", off: "offline", manual: "manual", optout: "opted_out", unknown: "unknown" });
  // Development installs always report Unsupported (never Sign-in needed), even when not in authorizedLanes.
  expect(byId["other-lane"]).toBe("unsupported");
  const unauthStable = deriveOutdatedNodes(fleet, { env: "qa", authorizedLanes: ["beta"] }).outdatedNodes;
  expect(unauthStable.find((item) => item.nodeId === "mac-stable")?.eligibility).toBe("unauthorized");
  // The Stable install targets its own Stable release, not the Beta one on the same Mac.
  expect(plan().find((item) => item.nodeId === "mac-stable")).toMatchObject({ lane: "stable", targetVersion: "0.1.2" });
});

async function withDom(run: (win: Window, root: ReturnType<typeof createRoot>) => Promise<void>) {
  const win = new Window({ url: "https://beta.hansonhub.dev/portal/" });
  const globals = { window: win, document: win.document, Element: win.Element, HTMLElement: win.HTMLElement, sessionStorage: win.sessionStorage,
    ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true };
  const original = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(win.document.body.appendChild(win.document.createElement("div")));
  try { await run(win, root); } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of original) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    await win.happyDOM.close();
  }
}

test("dialog groups by physical device then lane, preselects ready installs and reuses the ControlImpact tree", () => withDom(async (win, root) => {
  const items = plan();
  await act(async () => root.render(h(ReviewUpdates, { items, initial: initialSelection(items), busy: false, onConfirm() {}, onClose() {} })));
  const html = win.document.body.innerHTML;
  expect(html).toContain("Review updates");
  expect(html).toContain("Confirm &amp; update (3)");
  expect(html).toContain("Cancel");
  // Mac Studio carries both lanes under a single device section.
  expect(html.split('aria-label="Mac Studio"').length - 1).toBe(1);
  expect(html).toMatch(/Mac Studio — Stable — Ready/);
  expect(html).toMatch(/Mac Studio — Beta — Ready/);
  expect(html).toContain("Restarts when idle · 2 active tabs");
  expect(html).toContain("Unsupported");
  expect(html).toContain("Startup off");
  expect(html).toContain("impact-modal-actions"); // same footer and delta ribbon classes as ControlImpact
  expect(html).toContain("impact-delta-ribbon");
  expect(win.document.querySelector(".modal-card.impact-sheet")).not.toBeNull();
}));

test("keyboard and focus: checkboxes toggle, count follows, Escape cancels, confirm sends exactly the selection", () => withDom(async (win, root) => {
  const items = plan();
  let confirmed: PortalOutdatedNode[] = [];
  let closed = 0;
  await act(async () => root.render(h(ReviewUpdates, { items, initial: initialSelection(items), busy: false,
    onConfirm: (selected: PortalOutdatedNode[]) => { confirmed = selected; }, onClose: () => { closed++; } })));
  const boxes = () => [...win.document.querySelectorAll('[role="checkbox"]')] as unknown as HTMLElement[];
  const confirm = () => [...win.document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Confirm"))!;
  expect(boxes()).toHaveLength(3);
  expect(confirm().textContent).toBe("Confirm & update (3)");
  expect(win.document.activeElement?.getAttribute("role")).toBe("dialog");
  await act(async () => boxes()[0]!.click());
  expect(confirm().textContent).toBe("Confirm & update (2)");
  await act(async () => confirm().click());
  expect(confirmed.map((item) => item.nodeId)).toEqual(["mac-stable", "win-beta"]);
  await act(async () => boxes()[1]!.click());
  await act(async () => boxes()[2]!.click());
  expect((confirm() as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(closed).toBe(1);
}));

test("single row and Update all open the same review, preselecting one install or every ready one", () => {
  const items = plan();
  expect(initialSelection(items)).toEqual(["beta:mac-beta", "stable:mac-stable", "beta:win-beta"]);
  expect(initialSelection(items, "beta:win-beta")).toEqual(["beta:win-beta"]);
  // Non-selectable rows can never be preselected, even when named.
  expect(initialSelection(items, installKey(items.find((item) => item.nodeId === "off")!))).toEqual([]);
});

function Harness({ adapter, nodes, outdated, expose }: { adapter: never; nodes: PortalNode[]; outdated: PortalOutdatedNode[]; expose: (api: ReturnType<typeof useNodeUpdates>) => void }) {
  const api = useNodeUpdates({ adapter, nodes, outdated, onRefresh() {} });
  useEffect(() => expose(api));
  return null;
}

test("confirm dispatches one idempotent request per selected install and never twice", () => withDom(async (_win, root) => {
  const calls: Array<[string | undefined, string | undefined, Record<string, unknown> | undefined]> = [];
  const adapter = { triggerNodeUpdate: async (id?: string, target?: string, dispatch?: never) => {
    calls.push([id, target, dispatch]);
    await Bun.sleep(5);
    return id === "win-beta" ? { ok: false, status: "stale", message: "That installation changed. Review updates again." } : { ok: true, status: "pending", message: "Queued" };
  } } as never;
  const outdated = plan();
  let api!: ReturnType<typeof useNodeUpdates>;
  await act(async () => root.render(h(Harness, { adapter, nodes: fleet, outdated, expose: (value: typeof api) => { api = value; } })));
  const both = outdated.filter((item) => item.eligibility === "ready" && item.lane === "beta");
  await act(async () => { void api.confirm(both); void api.confirm(both); });
  await act(async () => { await Bun.sleep(30); });
  expect(calls).toHaveLength(2);
  const mac = calls.find(([id]) => id === "mac-beta")!;
  expect(mac[1]).toBe("0.1.2-beta.4");
  expect(mac[2]).toMatchObject({ installationId: "mac-beta", environment: "beta", channel: "beta", expectedVersion: "0.1.2-beta.3" });
  expect(String(mac[2]!.updateId)).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  // Per-target results: one accepted and waiting on node receipts, one failed with its reason.
  expect(api.stateOf(both.find((item) => item.nodeId === "win-beta")!)).toMatchObject({ phase: "failed", reason: "That installation changed. Review updates again." });
  expect(api.stateOf(both.find((item) => item.nodeId === "mac-beta")!)).toMatchObject({ phase: "queued", terminal: false });
  expect(api.failedCount).toBe(1);
  expect(api.review).toBeNull();
  // Retry failed only touches the failed install.
  calls.length = 0;
  await act(async () => { api.retryFailed(); await Bun.sleep(30); });
  expect(calls.map(([id]) => id)).toEqual(["win-beta"]);
}));

test("a stale snapshot never dispatches", () => withDom(async (_win, root) => {
  let sent = 0;
  const adapter = { triggerNodeUpdate: async () => { sent++; return { ok: true, status: "pending", message: "" }; } } as never;
  const reviewed = plan();
  const changed = deriveOutdatedNodes(fleet.map((n) => (n.id === "mac-beta" ? { ...n, daemonVersion: "0.1.2-beta.4" } : n)), { env: "qa", authorizedLanes: ["beta", "stable"] }).outdatedNodes;
  let api!: ReturnType<typeof useNodeUpdates>;
  await act(async () => root.render(h(Harness, { adapter, nodes: fleet, outdated: changed, expose: (value: typeof api) => { api = value; } })));
  await act(async () => { await api.confirm(reviewed.filter((item) => item.nodeId === "mac-beta")); });
  expect(sent).toBe(0);
  expect(api.stateOf(reviewed.find((item) => item.nodeId === "mac-beta")!)?.reason).toContain("Eligibility changed");
}));

const tracked = (over: Partial<TrackedUpdate> = {}): TrackedUpdate => ({ key: "beta:mac-beta", updateId: "upd-12345678",
  item: plan().find((item) => item.nodeId === "mac-beta")!, acceptedAt: 1_000, ...over });

test("progress clears a row only for the same install, at the expected version, reconnected, with its receipt", () => {
  const at = 5_000;
  const base = { status: "online", daemonVersion: "0.1.2-beta.3" } as const;
  const mk = (over: Record<string, unknown>, extra: Partial<PortalNode> = {}) => ({ ...base, serviceUpdate: su({ ...beta, ...over }), ...extra }) as PortalNode;
  expect(progressOf(tracked(), mk({ updateId: "upd-12345678", updateState: "pending" }), at).label).toBe("Queued");
  expect(progressOf(tracked(), mk({ updateId: "upd-12345678", updateState: "downloading" }), at).label).toBe("Downloading");
  expect(progressOf(tracked(), mk({ updateId: "upd-12345678", updateState: "waiting" }), at).label).toBe("Waiting for idle");
  expect(progressOf(tracked(), mk({ updateId: "upd-12345678", updateState: "restarting" }), at).label).toBe("Restarting");
  expect(progressOf(tracked(), mk({}, { status: "offline" }), at).label).toBe("Restarting");
  // New version online but no matching receipt (another update id): still reconnecting, not done.
  const wrong = mk({ receipt: { updateId: "someone-else", version: "0.1.2-beta.4" } }, { daemonVersion: "0.1.2-beta.4" });
  expect(progressOf(tracked(), wrong, at)).toMatchObject({ phase: "restarting", terminal: false });
  // Transient snapshot omitting serviceUpdate.channel on a receipt-capable install still waits for the receipt.
  const degraded = { status: "online", daemonVersion: "0.1.2-beta.4" } as PortalNode;
  expect(progressOf(tracked(), degraded, at)).toMatchObject({ phase: "restarting", terminal: false });
  const done = mk({ receipt: { updateId: "upd-12345678", version: "0.1.2-beta.4" } }, { daemonVersion: "0.1.2-beta.4" });
  expect(progressOf(tracked(), done, at)).toMatchObject({ phase: "updated", terminal: true });
  // Receipt without a relay reconnection is not enough.
  expect(progressOf(tracked(), { ...done, status: "offline" } as PortalNode, at).terminal).toBe(false);
  expect(progressOf(tracked({ sawRestart: true }), mk({ updateId: "upd-12345678", updateState: "failed" }), at)).toMatchObject({ phase: "rolled_back", failed: true });
  expect(progressOf(tracked(), mk({ updateId: "upd-12345678", updateState: "failed", blocker: "Not enough free disk space to update safely." }), at))
    .toMatchObject({ phase: "failed", reason: "Not enough free disk space to update safely." });
  expect(progressOf(tracked(), undefined, 1_000 + 16 * 60_000)).toMatchObject({ phase: "failed" });
  expect(progressOf(tracked({ rejected: "Device unreachable." }), done, at)).toMatchObject({ phase: "failed", reason: "Device unreachable." });
});

test("completed row clears after DONE_LINGER_MS even while another row keeps polling", () => withDom(async (_win, root) => {
  const adapter = { triggerNodeUpdate: async () => ({ ok: true, status: "pending", message: "Queued" }) } as never;
  const outdated = plan().filter((item) => item.eligibility === "ready" && item.lane === "beta");
  const mac = outdated.find((item) => item.nodeId === "mac-beta")!;
  const winItem = outdated.find((item) => item.nodeId === "win-beta")!;
  let api!: ReturnType<typeof useNodeUpdates>;
  const renderWith = (nodes: PortalNode[]) =>
    act(async () => root.render(h(Harness, { adapter, nodes, outdated, expose: (value: typeof api) => { api = value; } })));
  await renderWith(fleet);
  await act(async () => { await api.confirm([mac, winItem]); });
  const macUpdateId = (JSON.parse(_win.sessionStorage.getItem("hansonhub.portal.updates.v1") ?? "[]") as TrackedUpdate[])
    .find((item) => item.key === "beta:mac-beta")!.updateId;
  // Mark mac-beta completed with its receipt while win-beta stays in flight (polling every 3s).
  const updatedFleet = fleet.map((n) =>
    n.id === "mac-beta"
      ? { ...n, daemonVersion: "0.1.2-beta.4", serviceUpdate: su({ ...beta, receipt: { updateId: macUpdateId, version: "0.1.2-beta.4" } }) }
      : n,
  );
  await renderWith(updatedFleet);
  expect(api.stateOf(mac)?.phase).toBe("updated");
  expect(api.stateOf(winItem)?.terminal).toBe(false);
  // Wait past DONE_LINGER_MS (4s) — which crosses the 3s setNow poll — mac-beta must still clear on time.
  await act(async () => { await Bun.sleep(4300); });
  expect(api.stateOf(mac)).toBeUndefined();
  expect(api.stateOf(winItem)?.terminal).toBe(false);
}), 10_000);
