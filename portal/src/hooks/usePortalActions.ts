import { useCallback, useMemo, useRef, useState } from "react";
import type { SiteCustomizePayload } from "../components/ProfilePolicies";
import type {
  ControlState,
  PermissionTier,
  PortalAdapter,
  PortalBlockedOrigin,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalSettingProposal,
  PortalSnapshot,
  PortalSubscriptionInfo,
} from "../types";
import { formatPortalError } from "../utils/errors";
import { deriveWildcardBaseOrigin } from "../utils/origin-scope";
import { privacyCsv } from "../utils/privacy";
import {
  getActiveHubClients,
  interactModeToTier,
  makeBlockedKey,
  makeSiteKey,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
} from "../utils/workspace";

export interface ToastState {
  message: string;
  notificationIds?: readonly string[];
  tone: "info" | "good" | "warn" | "danger";
}

export function usePortalActions({
  adapter,
  snapshot,
  refresh,
  showToast,
  markTabTouched,
}: {
  adapter: PortalAdapter;
  snapshot: PortalSnapshot;
  refresh: (force?: boolean) => Promise<void>;
  showToast: (toast: ToastState) => void;
  markTabTouched: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [optimisticSiteModes, setOptimisticSiteModes] = useState<
    Record<string, "allow" | "approve" | "deny">
  >({});
  const [rowSaveStates, setRowSaveStates] = useState<Record<string, "saving" | "saved">>({});
  const [resolvedProposals, setResolvedProposals] = useState<Record<string, ResolvedProposalEntry>>({});
  const [resolvedSettings, setResolvedSettings] = useState<Record<string, ResolvedSettingEntry>>({});
  const [resolvedBlocked, setResolvedBlocked] = useState<Record<string, ResolvedBlockedEntry>>({});
  const [decidingApprovals, setDecidingApprovals] = useState<Record<string, boolean>>({});

  const saveQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const saveTokensRef = useRef<Map<string, number>>(new Map());
  const savedBadgeTimersRef = useRef<Map<string, number>>(new Map());

  const clearResolvedPending = useCallback(() => {
    setResolvedProposals({});
    setResolvedSettings({});
    setResolvedBlocked({});
  }, []);

  const clearConfirmedNotifications = useCallback(() => {
    if (!snapshot.status.connected) return;
    setResolvedProposals((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([id, entry]) =>
            entry.state !== "saved" ||
            snapshot.proposals.some((item) => item.id === id && item.status === "pending")
        )
      )
    );
    setResolvedSettings((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([id, entry]) =>
            entry.state !== "saved" ||
            snapshot.settingProposals.some((item) => item.id === id && item.status === "pending")
        )
      )
    );
  }, [snapshot.status.connected, snapshot.proposals, snapshot.settingProposals]);

  const resetOptimisticState = useCallback(() => {
    clearResolvedPending();
    setOptimisticSiteModes({});
    setRowSaveStates({});
  }, [clearResolvedPending]);

  const setTransientSaved = useCallback((badgeKey: string) => {
    const existing = savedBadgeTimersRef.current.get(badgeKey);
    if (existing) window.clearTimeout(existing);
    setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saved" }));
    const timer = window.setTimeout(() => {
      savedBadgeTimersRef.current.delete(badgeKey);
      setRowSaveStates((prev) => {
        if (prev[badgeKey] !== "saved") return prev;
        const next = { ...prev };
        delete next[badgeKey];
        return next;
      });
    }, 2400);
    savedBadgeTimersRef.current.set(badgeKey, timer);
  }, []);

  const enqueueKeyedSave = useCallback((queueKey: string, task: (token: number) => Promise<void>): number => {
    const nextToken = (saveTokensRef.current.get(queueKey) ?? 0) + 1;
    saveTokensRef.current.set(queueKey, nextToken);
    const prevChain = saveQueuesRef.current.get(queueKey) ?? Promise.resolve();
    const nextChain = prevChain.catch(() => undefined).then(() => task(nextToken));
    saveQueuesRef.current.set(queueKey, nextChain);
    void nextChain.finally(() => {
      if (saveQueuesRef.current.get(queueKey) === nextChain) {
        saveQueuesRef.current.delete(queueKey);
      }
    });
    return nextToken;
  }, []);

  const runAction = useCallback(
    async (work: () => Promise<void>, successMessage?: string, options?: { rethrow?: boolean }) => {
      setBusy(true);
      try {
        await work();
        await refresh();
        if (successMessage) {
          showToast({ message: successMessage, tone: "good" });
        }
      } catch (err) {
        if (options?.rethrow) throw err;
        showToast({ message: formatPortalError(err), tone: "danger" });
      } finally {
        setBusy(false);
      }
    },
    [refresh, showToast]
  );

  const handleCopy = useCallback(
    (text: string, label: string) => {
      if (!navigator.clipboard) {
        showToast({ message: `${label}: ${text}`, tone: "info" });
        return;
      }
      navigator.clipboard
        .writeText(text)
        .then(() => showToast({ message: `Copied ${label}`, tone: "good" }))
        .catch(() => showToast({ message: "Could not access clipboard", tone: "danger" }));
    },
    [showToast]
  );

  const handleSelectSiteMode = useCallback(
    (params: {
      profileId: string;
      origin: string;
      interactMode: "allow" | "approve" | "deny";
      nodeId?: string;
      clientId?: string;
      clientIds?: string[];
      policies?: PortalOriginPolicy[];
      actionRules?: Record<string, PermissionTier>;
      existingPolicyId?: string;
    }) => {
      const activeHubClients = getActiveHubClients(snapshot.clients, params.nodeId);
      const targetClientIds =
        params.clientIds && params.clientIds.length > 0
          ? params.clientIds
          : params.clientId
            ? [params.clientId]
            : activeHubClients.length > 0
              ? activeHubClients.map((c) => c.id)
              : ["default"];

      const siteKey = makeSiteKey(params.nodeId, params.profileId, params.origin);
      const badgeKey = `site:${siteKey}`;
      const queueKey = `policy::${siteKey}`;

      setOptimisticSiteModes((prev) => ({ ...prev, [siteKey]: params.interactMode }));
      setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saving" }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          await Promise.all(
            targetClientIds.map((cid) => {
              const matched = params.policies?.find((p) => p.clientId === cid);
              return adapter.updatePolicyTier({
                clientId: cid,
                profileId: params.profileId,
                origin: params.origin,
                interactMode: params.interactMode,
                actionRules: params.actionRules ?? matched?.actionRules,
                nodeId: params.nodeId,
                existingPolicyId:
                  matched?.id ?? (cid === params.clientId ? params.existingPolicyId : undefined),
              });
            })
          );
          if (saveTokensRef.current.get(queueKey) === token) {
            setTransientSaved(badgeKey);
            void refresh().then(() => {
              if (saveTokensRef.current.get(queueKey) === token) {
                setOptimisticSiteModes((prev) => {
                  if (!(siteKey in prev)) return prev;
                  const next = { ...prev };
                  delete next[siteKey];
                  return next;
                });
              }
            });
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setOptimisticSiteModes((prev) => {
              const next = { ...prev };
              delete next[siteKey];
              return next;
            });
            setRowSaveStates((prev) => {
              const next = { ...prev };
              delete next[badgeKey];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.clients, enqueueKeyedSave, setTransientSaved, refresh, showToast]
  );

  const handleCustomizeSite = useCallback(
    (payload: SiteCustomizePayload) => {
      const { row } = payload;
      const siteKey = row.key;
      const badgeKey = `site:${siteKey}`;
      const queueKey = `policy::${siteKey}`;
      const activeHubClients = getActiveHubClients(snapshot.clients, row.nodeId);
      const targetClientIds =
        row.clientIds.length > 0
          ? row.clientIds
          : activeHubClients.length > 0
            ? activeHubClients.map((c) => c.id)
            : ["default"];

      setRowSaveStates((prev) => ({ ...prev, [badgeKey]: "saving" }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          if (payload.kind === "remove") {
            await Promise.all(row.policies.map((p) => adapter.revokePolicy(p.id)));
          } else if (payload.kind === "revoke-agent") {
            await Promise.all(
              row.policies.filter((p) => p.grantedBy === "agent").map((p) => adapter.revokePolicy(p.id))
            );
          } else if (payload.kind === "capabilities" && payload.capabilityPatch) {
            const patch = payload.capabilityPatch;
            await Promise.all(
              targetClientIds.map((cid) => {
                const matched = row.policies.find((p) => p.clientId === cid);
                const clientMode: "allow" | "approve" | "deny" = matched
                  ? matched.readAllowed === false
                    ? "deny"
                    : matched.interactMode
                  : row.interactMode;
                const nextRules: Record<string, PermissionTier> = {
                  ...(matched?.actionRules ?? {}),
                };
                for (const [cat, val] of Object.entries(patch)) {
                  if (val === null) delete nextRules[cat];
                  else nextRules[cat] = val;
                }
                return adapter.updatePolicyTier({
                  clientId: cid,
                  profileId: row.profileId,
                  origin: row.origin,
                  interactMode: clientMode,
                  actionRules: nextRules,
                  nodeId: row.nodeId,
                  existingPolicyId: matched?.id,
                });
              })
            );
          } else if (payload.kind === "client" && payload.clientId) {
            if (payload.clientEnabled) {
              await adapter.grantOrigin({
                clientId: payload.clientId,
                profileId: row.profileId,
                origin: row.origin,
                interactMode: row.interactMode,
                actionRules: row.actionRules,
                nodeId: row.nodeId,
              });
            } else {
              const existing = row.policies.find((p) => p.clientId === payload.clientId);
              if (existing) await adapter.revokePolicy(existing.id);
            }
          } else if (payload.kind === "scope" && payload.targetOrigin) {
            await adapter.convertPolicyScope({
              nodeId: row.nodeId,
              profileId: row.profileId,
              fromOrigin: row.origin,
              toOrigin: payload.targetOrigin,
              clientIds: targetClientIds,
            });
          }

          if (saveTokensRef.current.get(queueKey) === token) {
            setTransientSaved(badgeKey);
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setRowSaveStates((prev) => {
              const next = { ...prev };
              delete next[badgeKey];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.clients, enqueueKeyedSave, setTransientSaved, refresh, showToast]
  );

  const handleDecideProposalTier = useCallback(
    (
      proposal: PortalPolicyProposal,
      mode: "allow" | "approve" | "deny",
      options?: { useWildcard?: boolean }
    ) => {
      const wasAlreadyResolved = Boolean(resolvedProposals[proposal.id]);
      if (wasAlreadyResolved && proposal.actionCategory != null) return;
      markTabTouched();
      const queueKey = `proposal::${proposal.id}`;
      const decision: "approved" | "denied" = mode === "deny" ? "denied" : "approved";
      const grantedTier: PermissionTier = interactModeToTier(mode);
      const wildcardOrigin =
        options?.useWildcard && proposal.actionCategory == null
          ? deriveWildcardBaseOrigin(proposal.origin)
          : null;

      setResolvedProposals((prev) => ({
        ...prev,
        [proposal.id]: { item: proposal, mode, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          if (adapter.mode === "local" && wasAlreadyResolved) {
            const targetOrigin = wildcardOrigin ?? proposal.origin;
            const existingPolicy = snapshot.policies.find(
              (p) =>
                !p.revokedAt &&
                p.clientId === proposal.clientId &&
                p.profileId === proposal.profileId &&
                p.origin === targetOrigin &&
                (!proposal.nodeId || !p.nodeId || p.nodeId === proposal.nodeId)
            );
            await adapter.updatePolicyTier({
              clientId: proposal.clientId,
              profileId: proposal.profileId,
              origin: targetOrigin,
              interactMode: mode,
              nodeId: proposal.nodeId ?? undefined,
              existingPolicyId: existingPolicy?.id,
            });
          } else {
            await adapter.decideProposal(proposal.id, decision, grantedTier);
            if (wildcardOrigin && proposal.actionCategory == null) {
              await adapter.grantOrigin({
                clientId: proposal.clientId,
                profileId: proposal.profileId,
                origin: wildcardOrigin,
                interactMode: mode,
                nodeId: proposal.nodeId ?? undefined,
              });
            }
          }

          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedProposals((prev) => {
              const current = prev[proposal.id];
              if (!current) return prev;
              return { ...prev, [proposal.id]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedProposals((prev) => {
              const next = { ...prev };
              delete next[proposal.id];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, snapshot.policies, resolvedProposals, enqueueKeyedSave, markTabTouched, refresh, showToast]
  );

  const handleDecideSettingProposal = useCallback(
    (proposal: PortalSettingProposal, decision: "approved" | "denied") => {
      markTabTouched();
      const queueKey = `setting::${proposal.id}`;
      setResolvedSettings((prev) => ({
        ...prev,
        [proposal.id]: { item: proposal, decision, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          await adapter.decideSettingProposal(proposal.id, decision);
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedSettings((prev) => {
              const current = prev[proposal.id];
              if (!current) return prev;
              return { ...prev, [proposal.id]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedSettings((prev) => {
              const next = { ...prev };
              delete next[proposal.id];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, enqueueKeyedSave, markTabTouched, refresh, showToast]
  );

  const handleDecideBlockedOrigin = useCallback(
    (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => {
      markTabTouched();
      const key = makeBlockedKey(item);
      const queueKey = `blocked::${key}`;
      setResolvedBlocked((prev) => ({
        ...prev,
        [key]: { item, mode, state: "saving" },
      }));

      enqueueKeyedSave(queueKey, async (token) => {
        try {
          const resources = (item.resourceTypes ?? []).filter(
            (r): r is "image" | "stylesheet" | "font" | "script" | "xhr" | "fetch" =>
              ["image", "stylesheet", "font", "script", "xhr", "fetch"].includes(r)
          );
          if (resources.length && !item.resourceTypes?.includes("document") && item.nodeId) {
            if (!adapter.saveControls) throw new Error("Device controls unavailable.");
            const state: ControlState = (await adapter.readControls?.(item.nodeId)) ?? {
              revision: 0,
              controls: {
                hub: {},
                node: {},
                advanced: [],
                grants: [],
                profiles: Object.fromEntries(
                  snapshot.profiles
                    .filter((p) => p.nodeId === item.nodeId)
                    .map((p) => [
                      p.id,
                      { autoLaunch: !!p.autoLaunch, stagingEnabled: !!p.stagingEnabled },
                    ])
                ),
              },
            };
            const existing = (state.controls.companions ?? []).filter(
              (c) =>
                c.clientId !== item.clientId ||
                c.profileId !== item.profileId ||
                c.origin !== item.origin
            );
            if (mode !== "deny") {
              existing.push({
                clientId: item.clientId,
                profileId: item.profileId,
                origin: item.origin,
                resources,
              });
            }
            await adapter.saveControls(item.nodeId, {
              ...state,
              controls: { ...state.controls, companions: existing },
            });
          } else {
            await adapter.grantOrigin({
              clientId: item.clientId,
              profileId: item.profileId,
              origin: item.origin,
              interactMode: mode,
              nodeId: item.nodeId,
            });
          }
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedBlocked((prev) => {
              const current = prev[key];
              if (!current) return prev;
              return { ...prev, [key]: { ...current, state: "saved" } };
            });
            void refresh();
          }
        } catch (err) {
          if (saveTokensRef.current.get(queueKey) === token) {
            setResolvedBlocked((prev) => {
              const next = { ...prev };
              delete next[key];
              return next;
            });
            showToast({ message: formatPortalError(err), tone: "danger" });
            void refresh();
          }
        }
      });
    },
    [adapter, enqueueKeyedSave, markTabTouched, refresh, showToast, snapshot.profiles]
  );

  const handleDecideApproval = useCallback(
    async (approvalId: string, decision: "approved" | "denied", remember?: boolean) => {
      markTabTouched();
      setDecidingApprovals((prev) => ({ ...prev, [approvalId]: true }));
      try {
        await adapter.decideApproval(approvalId, decision, remember);
        await refresh();
        showToast({
          message: remember
            ? "Workflow remembered"
            : decision === "approved"
              ? "Write approved once"
              : "Write denied",
          tone: "good",
        });
      } catch (err) {
        showToast({ message: formatPortalError(err), tone: "danger" });
        void refresh();
      } finally {
        setDecidingApprovals((prev) => {
          const next = { ...prev };
          delete next[approvalId];
          return next;
        });
      }
    },
    [adapter, markTabTouched, refresh, showToast]
  );

  const handleTogglePause = useCallback(() => {
    void runAction(
      () => adapter.setPaused(!snapshot.status.paused),
      snapshot.status.paused ? "Resumed all devices" : "Paused all devices"
    );
  }, [adapter, snapshot.status.paused, runAction]);

  const handleExportData = useCallback(
    async (format: "json" | "csv") => {
      setBusy(true);
      try {
        const payload = await adapter.exportPrivacyData();
        const blob = new Blob(
          [format === "csv" ? privacyCsv(payload) : JSON.stringify(payload, null, 2)],
          { type: format === "csv" ? "text/csv;charset=utf-8" : "application/json" }
        );
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `hansonhub-export-${new Date().toISOString().slice(0, 10)}.${format}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showToast({ message: "Exported privacy bundle", tone: "good" });
      } catch (err) {
        showToast({ message: formatPortalError(err), tone: "danger" });
      } finally {
        setBusy(false);
      }
    },
    [adapter, showToast]
  );

  const handleManageSubscription = useCallback(
    async (input: {
      action: "pause" | "cancel" | "resume";
      reason?: string;
      pauseDays?: number;
    }): Promise<PortalSubscriptionInfo | undefined> => {
      if (!adapter.manageSubscription) return undefined;
      setBusy(true);
      try {
        const updated = await adapter.manageSubscription(input);
        await refresh();
        if (input.action === "resume") {
          showToast({ message: "HansOn Relay plan resumed", tone: "good" });
        }
        return updated;
      } finally {
        setBusy(false);
      }
    },
    [adapter, refresh, showToast]
  );

  const resolvedProposalIds = useMemo(() => new Set(Object.keys(resolvedProposals)), [resolvedProposals]);
  const resolvedSettingIds = useMemo(() => new Set(Object.keys(resolvedSettings)), [resolvedSettings]);
  const resolvedBlockedKeys = useMemo(() => new Set(Object.keys(resolvedBlocked)), [resolvedBlocked]);
  const totalResolvedCount =
    Object.keys(resolvedProposals).length +
    Object.keys(resolvedSettings).length +
    Object.keys(resolvedBlocked).length;

  return {
    busy,
    setBusy,
    optimisticSiteModes,
    rowSaveStates,
    resolvedProposals,
    resolvedSettings,
    resolvedBlocked,
    resolvedProposalIds,
    resolvedSettingIds,
    resolvedBlockedKeys,
    totalResolvedCount,
    decidingApprovals,
    clearResolvedPending,
    clearConfirmedNotifications,
    resetOptimisticState,
    runAction,
    handleCopy,
    handleSelectSiteMode,
    handleCustomizeSite,
    handleDecideProposalTier,
    handleDecideSettingProposal,
    handleDecideBlockedOrigin,
    handleDecideApproval,
    handleTogglePause,
    handleExportData,
    handleManageSubscription,
  };
}
