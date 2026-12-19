import { useEffect, useState } from "react";
import type { PortalAdapter, PortalClient, PortalNode, ControlState } from "../types";
import { restore, clientOverridesFor, deviceOverrides, changeClientOverride, clientOverrideIsSet, type ClientOverrideKey } from "../utils/access";

export function useRestoreAction(adapter: PortalAdapter, nodes: PortalNode[]) {
  const [states, setStates] = useState<Record<string, ControlState | null>>({});
  const [failed, setFailed] = useState("");
  const [feedback, setFeedback] = useState<{ id: string; saved: boolean }>();
  const ids = nodes.map((n) => n.id).join(",");
  const pending = Object.values(states).some((s) => s && s.applied !== undefined && s.applied !== s.revision);
  const [generation, reload] = useState(0);
  useEffect(() => {
    let current = true;
    if (!ids || (feedback && !feedback.saved)) return;
    // Device and client summaries read the same revision. Poll only until the device acknowledges it.
    for (const id of ids.split(",")) {
      void adapter
        .readControls?.(id)
        .then((data) => {
          if (current) setStates((prev) => ({ ...prev, [id]: data }));
        })
        .catch(() => {
          if (current) setFailed(id);
        });
    }
    const timer = pending ? setTimeout(() => reload((n) => n + 1), 5000) : undefined;
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [ids, adapter, generation, pending, feedback]);
  useEffect(() => {
    if (!feedback?.saved) return;
    const t = setTimeout(() => setFeedback(undefined), 1800);
    return () => clearTimeout(t);
  }, [feedback]);
  async function reset(id: string, client?: PortalClient, key?: string) {
    const state = states[id];
    if (!state || !adapter.saveControls || feedback) return;
    const action = id + ":" + (client?.id ?? "device") + ":" + (key ?? "all");
    setFeedback({ id: action, saved: false });
    setFailed("");
    try {
      const controls = restore(state.controls, client, key);
      await adapter.saveControls(id, { ...state, controls });
      const current = await adapter.readControls?.(id);
      if (!current || current.revision <= state.revision) throw new Error();
      // A later revision may belong to a concurrent edit. Verify this reset specifically.
      const remaining = client
        ? clientOverridesFor(current.controls, client.id)
        : deviceOverrides(current.controls).map((row) => String(row.key));
      if (key ? remaining.includes(key) : remaining.length) throw new Error();
      setStates((prev) => ({ ...prev, [id]: current }));
      setFeedback({ id: action, saved: true });
    } catch {
      setFeedback(undefined);
      setFailed(id);
    }
  }
  async function setClientOverride(
    id: string, clientId: string, revision: number, key: ClientOverrideKey, enabled: boolean,
  ) {
    if (!adapter.readControls || !adapter.saveControls || feedback) return false;
    const action = id + ":" + clientId + ":setting:" + key;
    setFeedback({ id: action, saved: false });
    setFailed("");
    try {
      const state = await adapter.readControls(id);
      if (!state || state.revision !== revision) throw new Error("Controls changed before confirmation");
      const controls = changeClientOverride(state.controls, clientId, key, enabled);
      await adapter.saveControls(id, { ...state, controls });
      const current = await adapter.readControls(id);
      if (!current || current.revision <= revision || clientOverrideIsSet(current.controls, clientId, key) !== enabled) {
        throw new Error("Client setting not confirmed");
      }
      setStates((prev) => ({ ...prev, [id]: current }));
      setFeedback({ id: action, saved: true });
      return true;
    } catch {
      setFeedback(undefined);
      setFailed(id);
      reload((n) => n + 1);
      return false;
    }
  }
  const rememberControls = (id: string, current: ControlState) => {
    setStates((prev) => ({ ...prev, [id]: current }));
  };
  return { states, feedback, reset, failed, setClientOverride, rememberControls, canEditClient: Boolean(adapter.readControls && adapter.saveControls) };
}
