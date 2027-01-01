import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PortalApproval,
  PortalBlockedOrigin,
  PortalMode,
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
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  type WorkspaceJumpTarget,
} from "../utils/workspace";
import { OsIdentityIcon, PortalIcon, resolveOsIdentity, type IconName } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";

interface PortalSearchModalProps {
  mode: PortalMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
  nowTick: number;
  onSelectResult: (target: WorkspaceJumpTarget) => void;
}

type SearchGroup = "Pending" | "Devices" | "Profiles" | "Sites";

interface SearchResultItem {
  id: string;
  group: SearchGroup;
  nodeId?: string;
  icon: IconName;
  origin?: string;
  platform?: string;
  title: string;
  breadcrumb: string;
  badgeLabel: string;
  badgeTone: "good" | "warn" | "danger" | "muted";
  searchText: string;
  target: WorkspaceJumpTarget;
}

const GROUP_ORDER: ReadonlyArray<SearchGroup> = ["Pending", "Devices", "Profiles", "Sites"];
const NODE_GROUP_ORDER: ReadonlyArray<SearchGroup> = ["Devices", "Profiles", "Sites", "Pending"];

interface ParsedSearchQuery {
  nodeFilter: string | null;
  terms: string[];
}

/* Parse optional `node:<name>` prefix (supports quoted multi-word names and bare `node:` jump). */
function parseSearchQuery(rawQuery: string, nodes: PortalNode[]): ParsedSearchQuery {
  const trimmed = rawQuery.trim();
  const quoted = trimmed.match(/^node:"([^"]*)"(?:\s+(.*))?$/i);
  if (quoted) {
    return {
      nodeFilter: (quoted[1] ?? "").trim().toLowerCase(),
      terms: (quoted[2] ?? "").toLowerCase().split(/\s+/).filter(Boolean),
    };
  }
  const prefixed = trimmed.match(/^node:(.*)$/i);
  if (!prefixed) {
    return { nodeFilter: null, terms: trimmed.toLowerCase().split(/\s+/).filter(Boolean) };
  }
  const rest = (prefixed[1] ?? "").trim().toLowerCase();
  if (!rest) return { nodeFilter: "", terms: [] };
  if (nodes.some((n) => `${n.name} ${n.id}`.toLowerCase().includes(rest))) {
    return { nodeFilter: rest, terms: [] };
  }
  const parts = rest.split(/\s+/).filter(Boolean);
  return { nodeFilter: parts[0] ?? "", terms: parts.slice(1) };
}

/* Render safe inline <mark> highlights matching the main hansonhub.dev search widget. */
function highlightMatches(text: string, terms: readonly string[]) {
  if (!text || terms.length === 0) return text;
  const escaped = terms
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter(Boolean);
  if (escaped.length === 0) return text;
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? <mark key={idx}>{part}</mark> : <span key={idx}>{part}</span>
  );
}

/* Unified inline header search pill + anchored dropdown (and mobile top-bar sheet) matching hansonhub.dev. */
export function PortalSearchModal({
  mode,
  open,
  onOpenChange,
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
  nowTick,
  onSelectResult,
}: PortalSearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

  // Focus input when opened programmatically (Ctrl/Cmd+K or mobile trigger).
  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  // Close anchored popover when clicking outside.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, onOpenChange]);

  const allItems = useMemo<SearchResultItem[]>(() => {
    void nowTick;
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

    // Pending policy proposals (unexpired only)
    for (const pr of proposals) {
      if (pr.status !== "pending" || !isNotExpired(pr.expiresAt) || resolvedProposalIds.has(pr.id)) {
        continue;
      }
      const host = formatHost(pr.origin);
      const crumb = makeBreadcrumb(pr.nodeId, pr.profileId);
      items.push({
        id: `pending-proposal-${pr.id}`,
        group: "Pending",
        nodeId: pr.nodeId ?? "local-node",
        icon: "alert",
        origin: pr.origin,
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

    // Pending setting proposals (unexpired only)
    for (const sp of settingProposals) {
      if (sp.status !== "pending" || !isNotExpired(sp.expiresAt) || resolvedSettingIds.has(sp.id)) {
        continue;
      }
      const label = formatSettingLabel(sp.setting);
      const crumb = makeBreadcrumb(sp.nodeId, sp.profileId);
      items.push({
        id: `pending-setting-${sp.id}`,
        group: "Pending",
        nodeId: sp.nodeId ?? undefined,
        icon: "alert",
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

    // Pending write approvals (unexpired only)
    for (const ap of approvals) {
      if (ap.status !== "pending" || !isNotExpired(ap.expiresAt)) continue;
      const host = formatHost(ap.origin);
      const crumb = makeBreadcrumb(ap.nodeId, ap.profileId);
      items.push({
        id: `pending-approval-${ap.id}`,
        group: "Pending",
        nodeId: ap.nodeId ?? "local-node",
        icon: "alert",
        origin: ap.origin,
        title: host,
        breadcrumb: `${crumb ? `${crumb} · ` : ""}${ap.actionType}`,
        badgeLabel: "Pending",
        badgeTone: "warn",
        searchText: `${host} ${ap.origin} ${crumb} ${ap.actionType} ${ap.targetSummary} pending approval`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: makeProfileKey(ap.nodeId, ap.profileId),
          focusId: `approval:${ap.id}`,
        },
      });
    }

    // Blocked functional origins needing review (keep hidden trackers out of search noise)
    for (const blocked of blockedOrigins) {
      if (blocked.isTracker) continue;
      const key = makeBlockedKey(blocked);
      if (resolvedBlockedKeys.has(key) || isBlockedAlreadyCovered(blocked, policies)) continue;
      const host = formatHost(blocked.origin);
      const crumb = makeBreadcrumb(blocked.nodeId, blocked.profileId);
      items.push({
        id: `pending-blocked-${key}`,
        group: "Pending",
        nodeId: blocked.nodeId ?? "local-node",
        icon: "lock",
        origin: blocked.origin,
        title: host,
        breadcrumb: crumb || blocked.profileId,
        badgeLabel: "Blocked",
        badgeTone: "danger",
        searchText: `${host} ${blocked.origin} ${crumb} ${blocked.clientId} blocked pending`.toLowerCase(),
        target: {
          tab: "pending",
          profileKey: makeProfileKey(blocked.nodeId, blocked.profileId),
          focusId: `blocked:${key}`,
        },
      });
    }

    // Devices (Nodes)
    for (const node of nodes) {
      const profileCount = profiles.filter((p) => (p.nodeId ?? "local-node") === node.id).length;
      const os = resolveOsIdentity(node.platform);
      const osLabel = os.id === "unknown" ? node.platform : os.label;
      items.push({
        id: `node-${node.id}`,
        group: "Devices",
        nodeId: node.id,
        icon: "laptop",
        platform: node.platform,
        title: node.name,
        breadcrumb: `${osLabel} · ${profileCount} ${profileCount === 1 ? "profile" : "profiles"}`,
        badgeLabel: node.status === "online" ? "Online" : node.status === "paused" ? "Paused" : "Offline",
        badgeTone: node.status === "online" ? "good" : node.status === "paused" ? "warn" : "muted",
        searchText: `${node.name} ${node.id} ${node.platform} ${osLabel} ${node.status} machine node`.toLowerCase(),
        target: {
          tab: "reviewed",
          focusId: `node:${node.id}`,
        },
      });
    }

    // Browser profiles & sites computed in a single pass per profile
    for (const profile of profiles) {
      const pKey = makeProfileKey(profile.nodeId, profile.id);
      const nodeName = profile.nodeId ? (nodeNameById.get(profile.nodeId) ?? "") : "";
      const crumb = makeBreadcrumb(profile.nodeId, profile.id);
      const rows = buildProfileSiteRows(profile, profileDomains, policies, optimisticSiteModes);
      const siteCount = rows.length;
      items.push({
        id: `profile-${pKey}`,
        group: "Profiles",
        nodeId: profile.nodeId ?? "local-node",
        icon: "user",
        title: profile.name,
        breadcrumb: nodeName ? `${nodeName} · ${siteCount} sites` : `${siteCount} sites`,
        badgeLabel: profile.isProtected ? "Protected" : "Profile",
        badgeTone: profile.isProtected ? "warn" : "muted",
        searchText: `${profile.name} ${profile.id} ${nodeName} profile`.toLowerCase(),
        target: {
          tab: "reviewed",
          profileKey: pKey,
          focusId: `profile:${pKey}`,
        },
      });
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
          nodeId: profile.nodeId ?? "local-node",
          icon: "globe",
          origin: row.origin,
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
    nowTick,
  ]);

  const parsedQuery = useMemo(() => parseSearchQuery(query, nodes), [query, nodes]);
  const queryTerms = parsedQuery.terms;
  const highlightTerms = useMemo(
    () => (parsedQuery.nodeFilter ? [parsedQuery.nodeFilter, ...queryTerms] : queryTerms),
    [parsedQuery.nodeFilter, queryTerms]
  );
  const isNodeScopeMode = parsedQuery.nodeFilter !== null;

  const filtered = useMemo(() => {
    const matchedNodeIds = isNodeScopeMode
      ? new Set(
          nodes
            .filter((n) => {
              if (!parsedQuery.nodeFilter) return true;
              const os = resolveOsIdentity(n.platform);
              const osLabel = os.id === "unknown" ? n.platform : os.label;
              return `${n.name} ${n.id} ${n.platform} ${osLabel}`.toLowerCase().includes(parsedQuery.nodeFilter);
            })
            .map((n) => n.id)
        )
      : null;

    const matching = allItems.filter((item) => {
      if (matchedNodeIds && (!item.nodeId || !matchedNodeIds.has(item.nodeId))) return false;
      if (queryTerms.length === 0) return isNodeScopeMode ? (parsedQuery.nodeFilter ? true : item.group === "Devices") : true;
      return queryTerms.every((term) => item.searchText.includes(term));
    });

    const cap = !isNodeScopeMode && queryTerms.length === 0 ? 4 : 25;
    const order = isNodeScopeMode ? NODE_GROUP_ORDER : GROUP_ORDER;
    const grouped: Array<{ group: SearchGroup; items: SearchResultItem[] }> = [];
    for (const group of order) {
      const list = matching.filter((item) => item.group === group).slice(0, cap);
      if (list.length > 0) {
        grouped.push({ group, items: list });
      }
    }
    return grouped;
  }, [allItems, nodes, isNodeScopeMode, parsedQuery.nodeFilter, queryTerms]);

  const flatResults = useMemo(
    () => filtered.flatMap((section) => section.items),
    [filtered]
  );

  const activeItem = open && flatResults.length > 0 ? (flatResults[activeIndex] ?? null) : null;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (activeIndex >= flatResults.length) {
      setActiveIndex(0);
    }
  }, [flatResults.length, activeIndex]);

  useEffect(() => {
    if (!open || !activeItem) return;
    const el = optionRefs.current.get(activeItem.id);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeItem]);

  const closeSearch = (restoreMobileTrigger: boolean) => {
    onOpenChange(false);
    if (restoreMobileTrigger && mobileTriggerRef.current) {
      const display = window.getComputedStyle(mobileTriggerRef.current).display;
      if (display !== "none") {
        window.requestAnimationFrame(() => {
          mobileTriggerRef.current?.focus();
        });
        return;
      }
    }
    inputRef.current?.blur();
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (query) {
        setQuery("");
      } else {
        closeSearch(true);
      }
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
        setQuery("");
        closeSearch(false);
      }
    }
  };

  let runningIndex = -1;

  return (
    <div
      ref={rootRef}
      className={[
        "hh-search",
        open ? "is-open is-mobile-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button
        ref={mobileTriggerRef}
        type="button"
        className="hh-search-mobile-trigger"
        aria-label="Search workspace"
        aria-expanded={open}
        onClick={() => onOpenChange(true)}
      >
        <PortalIcon name="search" size={16} />
      </button>

      <div className="hh-search-shell">
        <span className="hh-search-icon" aria-hidden="true">
          <PortalIcon name="search" size={14} />
        </span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          className="hh-search-input"
          placeholder="Search workspace"
          value={query}
          onFocus={() => onOpenChange(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) onOpenChange(true);
          }}
          onKeyDown={handleInputKeyDown}
          aria-label="Search sites, profiles, devices, or pending requests"
          aria-expanded={open}
          aria-controls="portal-search-dropdown"
          aria-activedescendant={activeItem ? `portal-search-opt-${activeItem.id}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        {query ? (
          <button
            type="button"
            className="hh-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            <PortalIcon name="close" size={13} />
          </button>
        ) : (
          <kbd className="hh-search-kbd" aria-hidden="true">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        )}
      </div>

      <button
        type="button"
        className="hh-search-mobile-close"
        aria-label="Close search"
        onClick={() => {
          setQuery("");
          closeSearch(true);
        }}
      >
        <PortalIcon name="close" size={16} />
      </button>

      <div
        id="portal-search-dropdown"
        className={`hh-search-dropdown${queryTerms.length === 0 ? " is-recommended" : ""}`}
        hidden={!open}
        role="listbox"
        aria-label="Workspace search results"
      >
        <div className="hh-search-header">
          <span>
            {isNodeScopeMode
              ? parsedQuery.nodeFilter
                ? `Device scope: "${parsedQuery.nodeFilter}"`
                : "Jump to device"
              : queryTerms.length === 0
                ? "Workspace"
                : `Results for "${query.trim()}"`}
          </span>
          <span>
            {flatResults.length} {flatResults.length === 1 ? "item" : "items"}
          </span>
        </div>

        <div className="hh-search-list-wrap">
          <div className="hh-search-list">
            {filtered.length === 0 ? (
              <div className="hh-search-empty">
                <strong>No matches</strong>
                <span>
                  {query.trim()
                    ? `Nothing matched "${query.trim()}" across your devices, profiles, or sites.`
                    : "Pair a device or add a site to search your workspace."}
                </span>
              </div>
            ) : (
              filtered.map((section) => (
                <div key={section.group} className="hh-search-group">
                  <div className="hh-search-group-label">{section.group}</div>
                  {section.items.map((item) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        id={`portal-search-opt-${item.id}`}
                        ref={(el) => {
                          if (el) {
                            optionRefs.current.set(item.id, el);
                          } else {
                            optionRefs.current.delete(item.id);
                          }
                        }}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={active ? "hh-search-item is-active" : "hh-search-item"}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          onSelectResult(item.target);
                          setQuery("");
                          closeSearch(false);
                        }}
                      >
                        <span className="hh-search-item-icon" aria-hidden="true">
                          {item.origin ? (
                            <SiteFavicon originOrHost={item.origin} mode={mode} size={13} />
                          ) : item.platform !== undefined ? (
                            <OsIdentityIcon platform={item.platform} size={13} decorative />
                          ) : (
                            <PortalIcon name={item.icon} size={13} />
                          )}
                        </span>
                        <span className="hh-search-item-body">
                          <span
                            className={`hh-search-item-title${
                              item.group === "Sites" || item.group === "Pending" ? " mono" : ""
                            }`}
                          >
                            {highlightMatches(item.title, highlightTerms)}
                          </span>
                          {item.breadcrumb && (
                            <span className="hh-search-item-snippet">
                              {highlightMatches(item.breadcrumb, highlightTerms)}
                            </span>
                          )}
                        </span>
                        <span className={`badge is-${item.badgeTone}`}>{item.badgeLabel}</span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="hh-search-footer">
          <div className="hh-search-hints">
            <span className="hh-search-hint">
              <kbd>↑↓</kbd> navigate
            </span>
            <span className="hh-search-hint">
              <kbd>↵</kbd> open
            </span>
            <span className="hh-search-hint">
              <kbd>Esc</kbd> close
            </span>
            <span className="hh-search-hint">
              <kbd>node:</kbd> device
            </span>
          </div>
          <span>Devices · Profiles · Sites</span>
        </div>
      </div>
    </div>
  );
}
