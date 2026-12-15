import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PortalApproval,
  PortalBlockedOrigin,
  PortalNode,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSettingProposal,
} from "../types";
import {
  buildProfileSiteRows,
  formatHost,
  formatSettingLabel,
  formatTierLabel,
  isBlockedAlreadyCovered,
  makeBlockedKey,
  makeProfileKey,
  type WorkspaceJumpTarget,
} from "../utils/workspace";
import { PortalIcon } from "./Icons";

interface PortalSearchModalProps {
  open: boolean;
  onClose: () => void;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  profileDomains: PortalProfileDomain[];
  policies: PortalOriginPolicy[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  approvals: PortalApproval[];
  blockedOrigins: PortalBlockedOrigin[];
  resolvedProposalIds: Set<string>;
  resolvedSettingIds: Set<string>;
  resolvedBlockedKeys: Set<string>;
  optimisticSiteModes: Record<string, "allow" | "approve" | "deny">;
  onSelectResult: (target: WorkspaceJumpTarget) => void;
}

type SearchGroup = "Pending" | "Machines" | "Profiles" | "Sites";

interface SearchResultItem {
  id: string;
  group: SearchGroup;
  title: string;
  breadcrumb: string;
  badgeLabel: string;
  badgeTone: "good" | "warn" | "danger" | "muted";
  searchText: string;
  target: WorkspaceJumpTarget;
}

const GROUP_ORDER: ReadonlyArray<SearchGroup> = ["Pending", "Machines", "Profiles", "Sites"];

export function PortalSearchModal({
  open,
  onClose,
  nodes,
  profiles,
  profileDomains,
  policies,
  proposals,
  settingProposals,
  approvals,
  blockedOrigins,
  resolvedProposalIds,
  resolvedSettingIds,
  resolvedBlockedKeys,
  optimisticSiteModes,
  onSelectResult,
}: PortalSearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const allItems = useMemo<SearchResultItem[]>(() => {
    const nodeNameById = new Map(nodes.map((n) => [n.id, n.name]));
    const profileByKey = new Map(
      profiles.map((p) => [makeProfileKey(p.nodeId, p.id), p])
    );
    const findProfileName = (nodeId: string | null | undefined, profileId: string | null) => {
      if (!profileId) return null;
      const exact = profileByKey.get(makeProfileKey(nodeId, profileId));
      if (exact) return exact.name;
      return profiles.find((p) => p.id === profileId)?.name ?? profileId;
    };
    const makeBreadcrumb = (nodeId: string | null | undefined, profileId: string | null) => {
      const parts: string[] = [];
      const nodeName = nodeId ? nodeNameById.get(nodeId) : null;
      const profileName = findProfileName(nodeId, profileId);
      if (nodeName) parts.push(nodeName);
      if (profileName) parts.push(profileName);
      return parts.join(" › ");
    };

    const items: SearchResultItem[] = [];

    // Pending policy proposals
    for (const pr of proposals) {
      if (pr.status !== "pending" || resolvedProposalIds.has(pr.id)) continue;
      const host = formatHost(pr.origin);
      const crumb = makeBreadcrumb(pr.nodeId, pr.profileId);
      items.push({
        id: `pending-proposal-${pr.id}`,
        group: "Pending",
        title: host,
        breadcrumb: crumb || pr.profileId,
        badgeLabel: "Pending",
        badgeTone: "warn",
        searchText: `${host} ${pr.origin} ${crumb} ${pr.clientId} ${pr.reason} pending proposal`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: makeProfileKey(pr.nodeId, pr.profileId),
          focusId: `proposal:${pr.id}`,
        },
      });
    }

    // Pending setting proposals
    for (const sp of settingProposals) {
      if (sp.status !== "pending" || resolvedSettingIds.has(sp.id)) continue;
      const label = formatSettingLabel(sp.setting);
      const crumb = makeBreadcrumb(sp.nodeId, sp.profileId);
      items.push({
        id: `pending-setting-${sp.id}`,
        group: "Pending",
        title: `${label} (${sp.requestedValue ? "On" : "Off"})`,
        breadcrumb: crumb || sp.clientId,
        badgeLabel: "Pending",
        badgeTone: "warn",
        searchText: `${label} ${sp.setting} ${crumb} ${sp.clientId} ${sp.reason} pending setting`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: sp.profileId ? makeProfileKey(sp.nodeId, sp.profileId) : undefined,
          focusId: `setting:${sp.id}`,
        },
      });
    }

    // Pending write approvals
    for (const ap of approvals) {
      if (ap.status !== "pending") continue;
      const host = formatHost(ap.origin);
      const crumb = makeBreadcrumb(ap.nodeId, ap.profileId);
      items.push({
        id: `pending-approval-${ap.id}`,
        group: "Pending",
        title: host,
        breadcrumb: `${crumb ? `${crumb} · ` : ""}${ap.actionType}`,
        badgeLabel: "Pending",
        badgeTone: "warn",
        searchText: `${host} ${ap.origin} ${crumb} ${ap.actionType} ${ap.targetSummary} ${ap.clientId} pending approval`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: makeProfileKey(ap.nodeId, ap.profileId),
          focusId: `approval:${ap.id}`,
        },
      });
    }

    // Pending blocked origin suggestions
    for (const item of blockedOrigins) {
      const key = makeBlockedKey(item);
      if (resolvedBlockedKeys.has(key) || isBlockedAlreadyCovered(item, policies)) continue;
      const host = formatHost(item.origin);
      const crumb = makeBreadcrumb(item.nodeId, item.profileId);
      items.push({
        id: `pending-blocked-${key}`,
        group: "Pending",
        title: host,
        breadcrumb: crumb || item.profileId,
        badgeLabel: "Pending",
        badgeTone: "warn",
        searchText: `${host} ${item.origin} ${crumb} ${item.clientId} blocked pending`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: makeProfileKey(item.nodeId, item.profileId),
          focusId: `blocked:${key}`,
        },
      });
    }

    // Machines
    for (const node of nodes) {
      const firstProfile = profiles.find((p) => p.nodeId === node.id);
      items.push({
        id: `machine-${node.id}`,
        group: "Machines",
        title: node.name,
        breadcrumb: `${node.platform} · ${node.transport}`,
        badgeLabel: node.status === "online" ? "Online" : node.status === "paused" ? "Paused" : "Offline",
        badgeTone: node.status === "online" ? "good" : "muted",
        searchText: `${node.name} ${node.platform} ${node.status} machine node`.toLowerCase(),
        target: {
          tab: "reviewed",
          profileKey: firstProfile ? makeProfileKey(firstProfile.nodeId, firstProfile.id) : undefined,
          focusId: `node:${node.id}`,
        },
      });
    }

    // Profiles
    for (const profile of profiles) {
      const pKey = makeProfileKey(profile.nodeId, profile.id);
      const nodeName = profile.nodeId ? nodeNameById.get(profile.nodeId) : null;
      const siteCount = buildProfileSiteRows(profile, profileDomains, policies, optimisticSiteModes).length;
      items.push({
        id: `profile-${pKey}`,
        group: "Profiles",
        title: profile.name,
        breadcrumb: nodeName ? `${nodeName} · ${siteCount} ${siteCount === 1 ? "site" : "sites"}` : `${siteCount} ${siteCount === 1 ? "site" : "sites"}`,
        badgeLabel: profile.isProtected ? "Protected" : "Profile",
        badgeTone: profile.isProtected ? "warn" : "muted",
        searchText: `${profile.name} ${profile.id} ${nodeName ?? ""} profile`.toLowerCase(),
        target: {
          tab: "reviewed",
          profileKey: pKey,
          focusId: `profile:${pKey}`,
        },
      });
    }

    // Sites across all profiles
    for (const profile of profiles) {
      const pKey = makeProfileKey(profile.nodeId, profile.id);
      const crumb = makeBreadcrumb(profile.nodeId, profile.id);
      const rows = buildProfileSiteRows(profile, profileDomains, policies, optimisticSiteModes);
      for (const row of rows) {
        const host = formatHost(row.origin);
        const tierLabel = formatTierLabel(row.interactMode);
        const badgeTone =
          row.interactMode === "allow"
            ? "good"
            : row.interactMode === "deny"
              ? "danger"
              : "warn";
        items.push({
          id: `site-${row.key}`,
          group: "Sites",
          title: host,
          breadcrumb: crumb || profile.name,
          badgeLabel: tierLabel,
          badgeTone,
          searchText: `${host} ${row.origin} ${crumb} ${tierLabel}`.toLowerCase(),
          target: {
            tab: "reviewed",
            profileKey: pKey,
            focusId: row.focusId,
          },
        });
      }
    }

    return items;
  }, [
    nodes,
    profiles,
    profileDomains,
    policies,
    proposals,
    settingProposals,
    approvals,
    blockedOrigins,
    resolvedProposalIds,
    resolvedSettingIds,
    resolvedBlockedKeys,
    optimisticSiteModes,
  ]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matching =
      terms.length === 0
        ? allItems
        : allItems.filter((item) => terms.every((term) => item.searchText.includes(term)));

    // Cap per group when query is empty so the sheet opens clean and fast.
    const cap = terms.length === 0 ? 6 : 25;
    const grouped: Array<{ group: SearchGroup; items: SearchResultItem[] }> = [];
    for (const group of GROUP_ORDER) {
      const list = matching.filter((item) => item.group === group).slice(0, cap);
      if (list.length > 0) {
        grouped.push({ group, items: list });
      }
    }
    return grouped;
  }, [allItems, query]);

  const flatResults = useMemo(
    () => filtered.flatMap((section) => section.items),
    [filtered]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (flatResults.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => (prev + 1) % flatResults.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) => (prev - 1 + flatResults.length) % flatResults.length);
      } else if (event.key === "Enter") {
        const chosen = flatResults[activeIndex];
        if (chosen) {
          event.preventDefault();
          onSelectResult(chosen.target);
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, flatResults, activeIndex, onClose, onSelectResult]);

  if (!open) {
    return null;
  }

  let runningIndex = -1;

  return (
    <div className="modal-backdrop search-backdrop" onClick={onClose} role="presentation">
      <div
        className="search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Search workspace"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="search-modal-bar">
          <PortalIcon name="search" size={17} className="muted-icon" />
          <input
            ref={inputRef}
            type="search"
            className="search-modal-input"
            placeholder="Search sites, profiles, machines, or pending..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search sites, profiles, machines, or pending requests"
          />
          <button
            type="button"
            className="icon-btn search-close-btn"
            aria-label="Close search"
            onClick={onClose}
          >
            <PortalIcon name="close" size={16} />
          </button>
        </div>

        <div className="search-modal-results" role="listbox" aria-label="Search results">
          {filtered.length === 0 ? (
            <div className="search-empty">
              <p className="card-sub">
                {query.trim()
                  ? `No matches for "${query.trim()}".`
                  : "Pair a machine or add a site to search your workspace."}
              </p>
            </div>
          ) : (
            filtered.map((section) => (
              <div key={section.group} className="search-group">
                <div className="search-group-label">{section.group}</div>
                <div className="search-group-list">
                  {section.items.map((item) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={active ? "search-result-row is-active" : "search-result-row"}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          onSelectResult(item.target);
                          onClose();
                        }}
                      >
                        <div className="search-result-main">
                          <strong className={item.group === "Sites" || item.group === "Pending" ? "mono" : ""}>
                            {item.title}
                          </strong>
                          {item.breadcrumb && (
                            <span className="search-result-crumb">{item.breadcrumb}</span>
                          )}
                        </div>
                        <span className={`badge is-${item.badgeTone}`}>{item.badgeLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="search-modal-foot">
          <span>Use arrows and Enter to jump directly to a rule.</span>
          <span className="mono">Esc</span>
        </div>
      </div>
    </div>
  );
}
