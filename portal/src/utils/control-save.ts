import { canonicalLayer } from "../../../src/contracts/resolve-controls";
import type { ControlState, PortalAdapter } from "../types";
import { jsonEqual } from "./snapshot-diff";

type Layer = ControlState["controls"]["node"];
type States = Record<string, ControlState>;

function mergeLayer(base: Layer, draft: Layer, latest: Layer): Layer {
  const before = canonicalLayer(base);
  const after = canonicalLayer(draft);
  const merged = canonicalLayer(latest);
  for (const key of Object.keys({ ...before, ...after }) as (keyof Layer)[]) {
    if (Object.is(before[key], after[key])) continue;
    if (!Object.is(merged[key], before[key]) && !Object.is(merged[key], after[key])) {
      throw new Error(`Revision conflict on ${key}. Reload the latest controls.`);
    }
    if (after[key] === undefined) delete merged[key];
    else Object.assign(merged, { [key]: after[key] });
  }
  return merged;
}

/** Device snapshots may lag the account or omit settings unsupported by old daemons. */
export function mergeHubEdit(base: Layer, draft: Layer, account: Layer | null | undefined): Layer {
  const hub = canonicalLayer(account ?? base);
  const before = canonicalLayer(base);
  const after = canonicalLayer(draft);
  for (const key of Object.keys(after) as (keyof Layer)[]) {
    if (!Object.is(before[key], after[key])) Object.assign(hub, { [key]: after[key] });
  }
  return hub;
}

/** A fleet save replaces only hub. Replay the reviewed node/profile edits on the actual result. */
export function mergeAfterFanout(base: ControlState, draft: ControlState, latest: ControlState): ControlState {
  const { controls: before } = base;
  const { controls: after } = draft;
  const controls = structuredClone(latest.controls);
  if (!jsonEqual(before.node, after.node)) controls.node = mergeLayer(before.node, after.node, controls.node);
  for (const id of Object.keys({ ...before.profiles, ...after.profiles })) {
    if (jsonEqual(before.profiles[id], after.profiles[id])) continue;
    const layer = mergeLayer(before.profiles[id] ?? {}, after.profiles[id] ?? {}, controls.profiles[id] ?? {});
    if (Object.keys(layer).length) controls.profiles[id] = layer;
    else delete controls.profiles[id];
  }
  return { ...latest, controls };
}

export async function saveControlEdits(
  adapter: Pick<PortalAdapter, "readControls" | "readControlsBatch" | "saveControls">,
  base: States,
  draft: States,
  fleetSaved: boolean,
): Promise<void> {
  const edits = Object.entries(draft).filter(([id, state]) => {
    if (!fleetSaved) return true;
    const original = base[id]!;
    return !jsonEqual(original.controls.node, state.controls.node) ||
      !jsonEqual(original.controls.profiles, state.controls.profiles);
  });
  if (!edits.length) return;
  const batch = fleetSaved ? adapter.readControlsBatch?.(edits.map(([id]) => id)) : undefined;
  const results = await Promise.allSettled(edits.map(async ([id, state]) => {
    let next = state;
    if (fleetSaved) {
      const original = base[id]!;
      const latest = batch ? (await batch).get(id) : await adapter.readControls?.(id);
      if (!latest || !Number.isSafeInteger(latest.revision)) throw new Error("Device revision unavailable.");
      next = mergeAfterFanout(original, state, latest);
    }
    if (!adapter.saveControls) throw new Error("Device controls unavailable.");
    // The cloud adapter handles daemon version compatibility at the write boundary.
    await adapter.saveControls(id, next);
  }));
  const failures = results.filter(r => r.status === "rejected");
  if (failures.length) {
    const reasons = new Set(failures.map(({ reason }) => reason instanceof Error ? reason.message : "Save failed."));
    const prefix = fleetSaved ? "Global controls saved. " : "";
    throw new Error(`${prefix}${failures.length} device save(s) failed. ${[...reasons].join(" ")}`);
  }
}
