import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PortalAdapter, PortalNode } from "../../types";
import { initialSelection } from "../../components/ReviewUpdates";
import { installKey, isSelectable, type PortalOutdatedNode } from "../../utils/update-plan";
import { progressOf, type TrackedUpdate, type UpdateProgress } from "../../utils/update-progress";

const STORE = "hansonhub.portal.updates.v1";
const POLL_MS = 3000;
const DONE_LINGER_MS = 4000;

const load = (): TrackedUpdate[] => {
  try { const value = JSON.parse(sessionStorage.getItem(STORE) ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; }
};
const save = (items: TrackedUpdate[]) => { try { sessionStorage.setItem(STORE, JSON.stringify(items)); } catch { /* private mode */ } };

export interface ReviewState { items: PortalOutdatedNode[]; initial: string[] }

/**
 * Owns the reviewed-update lifecycle for Notifications: one modal for every entry point, one
 * idempotent dispatch per installation, and per-install progress read from node reports.
 */
export function useNodeUpdates(input: {
  adapter: Pick<PortalAdapter, "triggerNodeUpdate">;
  nodes: readonly PortalNode[];
  outdated: readonly PortalOutdatedNode[];
  readOnly?: boolean;
  onRefresh: () => void;
  onNotify?: (message: string, tone?: "danger" | "good" | "info") => void;
}) {
  const { adapter, nodes, outdated, readOnly, onRefresh, onNotify } = input;
  const [tracked, setTracked] = useState<TrackedUpdate[]>(load);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const latest = useRef(outdated);
  latest.current = outdated;
  const dispatching = useRef(false);
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);

  const progress = useMemo(() => new Map(tracked.map((item) => [item.key, progressOf(item, nodeById.get(item.item.nodeId), now)] as const)), [tracked, nodeById, now]);
  const active = tracked.some((item) => !progress.get(item.key)?.terminal);

  useEffect(() => save(tracked), [tracked]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { setNow(Date.now()); onRefresh(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, onRefresh]);
  // Remember that a restart happened, so a later failure reads as a rollback rather than a failed start.
  useEffect(() => {
    const restarted = tracked.filter((item) => !item.sawRestart && progress.get(item.key)?.phase === "restarting");
    if (restarted.length) setTracked((prev) => prev.map((item) => (restarted.some((r) => r.key === item.key) ? { ...item, sawRestart: true } : item)));
  }, [tracked, progress]);
  const completedAt = useRef(new Map<string, number>());
  const doneSignature = tracked
    .filter((item) => progress.get(item.key)?.phase === "updated")
    .map((item) => `${item.key}:${item.updateId}`)
    .join("|");
  // A finished row lingers briefly per row, then clears; polls or other rows never reset its clock.
  useEffect(() => {
    const nowMs = Date.now();
    const liveIds = new Set(doneSignature ? doneSignature.split("|") : []);
    for (const id of completedAt.current.keys()) {
      if (!liveIds.has(id)) completedAt.current.delete(id);
    }
    if (!liveIds.size) return;
    let targetAt = Infinity;
    for (const id of liveIds) {
      let at = completedAt.current.get(id);
      if (at === undefined) {
        at = nowMs;
        completedAt.current.set(id, at);
      }
      if (at < targetAt) targetAt = at;
    }
    const delay = Math.max(0, DONE_LINGER_MS - (nowMs - targetAt));
    const timer = window.setTimeout(() => {
      const expired = new Set(
        [...completedAt.current.entries()]
          .filter(([, at]) => at <= targetAt)
          .map(([id]) => id),
      );
      for (const id of expired) completedAt.current.delete(id);
      setTracked((prev) => prev.filter((item) => !expired.has(`${item.key}:${item.updateId}`)));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [doneSignature]);

  const openReview = useCallback((items: readonly PortalOutdatedNode[], only?: string) => {
    if (readOnly) return;
    setReview({ items: [...items], initial: initialSelection(items, only) });
  }, [readOnly]);

  const confirm = useCallback(async (selected: readonly PortalOutdatedNode[]) => {
    if (!selected.length || dispatching.current || readOnly || !adapter.triggerNodeUpdate) return;
    dispatching.current = true;
    setBusy(true);
    const live = new Map(latest.current.map((item) => [installKey(item), item]));
    const started = Date.now();
    try {
      const results = await Promise.all(selected.map(async (item): Promise<TrackedUpdate | null> => {
        const key = installKey(item);
        const updateId = crypto.randomUUID();
        const entry = { key, updateId, item, acceptedAt: started };
        const fresh = live.get(key);
        // Revalidate against the newest snapshot; the node checks again on its side.
        if (!fresh || !isSelectable(fresh) || fresh.currentVersion !== item.currentVersion || fresh.targetVersion !== item.targetVersion) {
          return { ...entry, rejected: "Eligibility changed. Review updates again." };
        }
        try {
          const result = await adapter.triggerNodeUpdate!(item.nodeId, item.targetVersion, {
            updateId, installationId: item.nodeId, environment: item.lane, channel: item.channel,
            expectedVersion: item.currentVersion, enableManaged: item.eligibility === "enable_managed" || undefined,
          });
          return result.ok ? entry : { ...entry, rejected: result.message };
        } catch {
          return { ...entry, rejected: "Device unreachable." };
        }
      }));
      const accepted = results.filter((entry): entry is TrackedUpdate => entry !== null);
      setTracked((prev) => [...prev.filter((item) => !accepted.some((entry) => entry.key === item.key)), ...accepted]);
      const rejected = accepted.filter((entry) => entry.rejected).length;
      if (rejected) onNotify?.(`${rejected} of ${accepted.length} updates couldn't start.`, "danger");
      setReview(null);
    } finally {
      dispatching.current = false;
      setBusy(false);
      onRefresh();
    }
  }, [adapter, readOnly, onNotify, onRefresh]);

  const failed = tracked.filter((item) => progress.get(item.key)?.failed);
  const retryFailed = useCallback(() => void confirm(failed.map((item) => item.item)), [confirm, failed]);
  const dismissFailed = useCallback(() => setTracked((prev) => prev.filter((item) => !progress.get(item.key)?.failed)), [progress]);

  const rows = useMemo(() => {
    const present = new Set(outdated.map(installKey));
    // A row stays until its own installation reports the new version, reconnects and (on current nodes) returns its receipt.
    const pending = tracked.filter((item) => !present.has(item.key) && !progress.get(item.key)?.terminal).map((item) => item.item);
    return [...outdated, ...pending];
  }, [outdated, tracked, progress]);

  return {
    rows, review, busy, failedCount: failed.length, active,
    openReview, closeReview: () => setReview(null), confirm, retryFailed, dismissFailed,
    stateOf: (item: PortalOutdatedNode): UpdateProgress | undefined => progress.get(installKey(item)),
  };
}
