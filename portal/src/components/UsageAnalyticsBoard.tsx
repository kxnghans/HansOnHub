import { useMemo, useState } from "react";
import type {
  PortalAuditEvent,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
  PortalUsageAnalytics,
} from "../types";
import { classifyAuditEventOutcome } from "../adapters/cloud";
import { ClientBadge } from "./ClientBadge";
import { PortalIcon } from "./Icons";
import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";
import { SiteFavicon } from "./SiteFavicon";
import { formatCompactCount } from "../utils/workspace";

interface UsageAnalyticsBoardProps {
  analytics: PortalUsageAnalytics;
  audit?: PortalAuditEvent[];
  status: PortalStatusSummary;
  mode: PortalMode;
  nodes?: PortalNode[];
  clients: PortalClient[];
  onOpenWorkspace: () => void;
}

type WindowSlice = 7 | 14;
type OutcomeSlice = "all" | "reads" | "actions" | "blocked";

const CHART_W = 560;
const CHART_H = 186;
const PAD_LEFT = 34;
const PAD_RIGHT = 12;
const PAD_TOP = 16;
const PAD_BOTTOM = 26;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

const DONUT_R = 54;
const DONUT_C = 2 * Math.PI * DONUT_R;

const GHOST_HEIGHTS = [18, 28, 22, 42, 34, 52, 30, 48, 38, 62, 44, 56, 40, 46];

const WINDOW_OPTIONS: ReadonlyArray<SegmentedOption<"7" | "14">> = [
  { value: "7", label: "7D" },
  { value: "14", label: "14D" },
];

const OUTCOME_OPTIONS: ReadonlyArray<SegmentedOption<OutcomeSlice>> = [
  { value: "all", label: "All" },
  { value: "reads", label: "Reads" },
  { value: "actions", label: "Actions" },
  { value: "blocked", label: "Blocked" },
];

function formatShortDay(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[monthIdx] ?? parts[1]} ${day}`;
}

function normalizeDayKey(raw: string): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return raw.trim().toLowerCase();
}

/* Single state-driven visual analytics board with live client-side slicers (zero extra DB calls). */
export function UsageAnalyticsBoard({
  analytics,
  audit = [],
  status,
  mode,
  nodes = [],
  clients,
  onOpenWorkspace,
}: UsageAnalyticsBoardProps) {
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const [pinnedDay, setPinnedDay] = useState<number | null>(null);
  const [windowDays, setWindowDays] = useState<WindowSlice>(14);
  const [outcome, setOutcome] = useState<OutcomeSlice>("all");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [deviceFilter, setDeviceFilter] = useState<string>("all");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const displayClientName = (id: string, fallback?: string): string => {
    if (!id || id.toLowerCase() === "unknown") return "Local & Operator";
    return fallback || id;
  };

  const clientOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      if (c.id) map.set(c.id, displayClientName(c.id, c.name));
    }
    for (const tc of analytics.topClients) {
      if (tc.clientId && !map.has(tc.clientId)) map.set(tc.clientId, displayClientName(tc.clientId));
    }
    for (const ev of audit) {
      if (ev.clientId && !map.has(ev.clientId)) map.set(ev.clientId, displayClientName(ev.clientId));
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [clients, analytics.topClients, audit]);

  const deviceOptions = useMemo(
    () =>
      nodes
        .filter((n) => n.status !== "revoked")
        .map((n) => ({ id: n.id, label: n.name || n.id })),
    [nodes],
  );

  const activeFilterCount =
    (outcome !== "all" ? 1 : 0) +
    (clientFilter !== "all" ? 1 : 0) +
    (deviceFilter !== "all" ? 1 : 0);

  const isFilteredByAudit =
    clientFilter !== "all" || deviceFilter !== "all" || (outcome !== "all" && audit.length > 0);

  const slicedData = useMemo(() => {
    const baseDaily =
      windowDays < analytics.daily.length
        ? analytics.daily.slice(analytics.daily.length - windowDays)
        : analytics.daily;

    if (!isFilteredByAudit) {
      return {
        daily: baseDaily.map((d, idx) => ({ ...d, dayIndex: idx + 1 })),
        decisions: analytics.decisions,
        topClients: analytics.topClients,
        topOrigins: analytics.topOrigins,
      };
    }

    const matchingAudit = audit.filter((ev) => {
      if (clientFilter !== "all" && (ev.clientId || "") !== clientFilter) return false;
      if (deviceFilter !== "all" && (ev.nodeId || "") !== deviceFilter) return false;
      if (outcome !== "all" && classifyAuditEventOutcome(ev) !== outcome) return false;
      return true;
    });

    const decisionsMatchingScope = audit.filter((ev) => {
      if (clientFilter !== "all" && (ev.clientId || "") !== clientFilter) return false;
      if (deviceFilter !== "all" && (ev.nodeId || "") !== deviceFilter) return false;
      return true;
    });

    const dayCounts = new Map<string, number>();
    const clientCounts = new Map<string, number>();
    const originCounts = new Map<string, number>();

    for (const ev of matchingAudit) {
      const day = normalizeDayKey(ev.ts);
      if (day) {
        dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
      }
      if (ev.clientId) clientCounts.set(ev.clientId, (clientCounts.get(ev.clientId) ?? 0) + 1);
      if (ev.origin) originCounts.set(ev.origin, (originCounts.get(ev.origin) ?? 0) + 1);
    }

    let autoReads = 0;
    let approvedWrites = 0;
    let blocked = 0;
    for (const ev of decisionsMatchingScope) {
      const kind = classifyAuditEventOutcome(ev);
      if (kind === "reads") autoReads += 1;
      else if (kind === "blocked") blocked += 1;
      else if (kind === "actions") approvedWrites += 1;
    }

    return {
      daily: baseDaily.map((d, idx) => {
        const currKey = normalizeDayKey(d.date);
        const prevKey = normalizeDayKey(d.prevDate);
        return {
          ...d,
          dayIndex: idx + 1,
          currentCalls: currKey ? (dayCounts.get(currKey) ?? 0) : 0,
          prevCalls: prevKey ? (dayCounts.get(prevKey) ?? 0) : 0,
        };
      }),
      decisions: { autoReads, approvedWrites, blocked },
      topClients: Array.from(clientCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([clientId, calls]) => ({ clientId, calls })),
      topOrigins: Array.from(originCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([origin, calls]) => ({ origin, calls })),
    };
  }, [analytics, audit, windowDays, outcome, clientFilter, deviceFilter, isFilteredByAudit]);

  const daily = slicedData.daily;
  const currTotal = daily.reduce((sum, d) => sum + d.currentCalls, 0);
  const prevTotal = daily.reduce((sum, d) => sum + d.prevCalls, 0);
  const hasHistogramData = currTotal > 0 || prevTotal > 0;

  const rawMax = daily.reduce((max, d) => Math.max(max, d.currentCalls, d.prevCalls), 0);
  const maxVal = Math.max(4, Math.ceil(rawMax / 4) * 4);

  const pctDelta = prevTotal > 0 ? Math.round(((currTotal - prevTotal) / prevTotal) * 100) : null;

  const deltaLabel = !hasHistogramData
    ? activeFilterCount > 0
      ? "No matching calls"
      : "No cycle calls yet"
    : pctDelta === null
      ? "New cycle"
      : `${pctDelta >= 0 ? "+" : ""}${pctDelta}% vs prev`;

  const deltaTone = !hasHistogramData ? "muted" : pctDelta !== null && pctDelta < 0 ? "muted" : "good";

  const activeDayIndex = pinnedDay ?? hoveredDay;
  const activeBucket = activeDayIndex !== null ? (daily[activeDayIndex] ?? null) : null;
  const projectedMonthly = Math.round((currTotal / Math.max(1, daily.length)) * 30);

  const { autoReads, approvedWrites, blocked } = slicedData.decisions;
  const decisionsTotal = autoReads + approvedWrites + blocked;

  const autoLen = decisionsTotal > 0 ? (autoReads / decisionsTotal) * DONUT_C : 0;
  const approvedLen = decisionsTotal > 0 ? (approvedWrites / decisionsTotal) * DONUT_C : 0;
  const blockedLen = decisionsTotal > 0 ? (blocked / decisionsTotal) * DONUT_C : 0;

  const donutCenterRaw =
    outcome === "reads"
      ? autoReads
      : outcome === "actions"
        ? approvedWrites
        : outcome === "blocked"
          ? blocked
          : decisionsTotal;

  const donutCenterValue =
    decisionsTotal === 0 ? "Armed" : formatCompactCount(donutCenterRaw);

  const donutCenterSub =
    decisionsTotal === 0
      ? "Guardrails"
      : outcome === "reads"
        ? "Reads"
        : outcome === "actions"
          ? "Actions"
          : outcome === "blocked"
            ? "Blocked"
            : "Evaluated";

  const slotW = PLOT_W / Math.max(1, daily.length);
  const barW = Math.max(6, Math.floor((slotW - 10) / 2));

  const resetSlicers = () => {
    setOutcome("all");
    setClientFilter("all");
    setDeviceFilter("all");
    setPinnedDay(null);
    setHoveredDay(null);
  };

  const clientLabelMap = useMemo(
    () => new Map(clientOptions.map((c) => [c.id, c.label])),
    [clientOptions],
  );

  const showBreakdown = slicedData.topClients.length > 0 || slicedData.topOrigins.length > 0;
  const maxClientCalls = Math.max(1, ...slicedData.topClients.map((c) => c.calls));
  const maxOriginCalls = Math.max(1, ...slicedData.topOrigins.map((o) => o.calls));

  const renderFilterControls = () => (
    <>
      <SegmentedControl
        options={OUTCOME_OPTIONS}
        value={outcome}
        onChange={(next) => {
          setOutcome(next);
          setPinnedDay(null);
        }}
        ariaLabel="Filter by policy outcome"
        role="radiogroup"
        size="sm"
        className="slicer-outcome-seg"
      />

      {clientOptions.length > 0 && (
        <span className="slicer-select-shell">
          <select
            className="slicer-select"
            aria-label="Filter by AI client"
            value={clientFilter}
            onChange={(e) => {
              setClientFilter(e.target.value);
              setPinnedDay(null);
            }}
          >
            <option value="all">All clients</option>
            {clientOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <PortalIcon name="chevronDown" size={12} className="slicer-select-caret" />
        </span>
      )}

      {deviceOptions.length > 1 && (
        <span className="slicer-select-shell">
          <select
            className="slicer-select"
            aria-label="Filter by device"
            value={deviceFilter}
            onChange={(e) => {
              setDeviceFilter(e.target.value);
              setPinnedDay(null);
            }}
          >
            <option value="all">All devices</option>
            {deviceOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <PortalIcon name="chevronDown" size={12} className="slicer-select-caret" />
        </span>
      )}

      {activeFilterCount > 0 && (
        <button type="button" className="slicer-reset-btn" onClick={resetSlicers}>
          Reset
        </button>
      )}
    </>
  );

  return (
    <div className="analytics-stack">
      {!status.telemetryEnabled && (
        <div className="reassurance-banner" role="status">
          <PortalIcon name="shield" size={16} />
          <span>
            Product telemetry is turned off in Data &amp; Privacy. Your own account usage and gate charts stay
            private to you.
          </span>
        </div>
      )}

      {/* Interactive visual slicers: inline on desktop, compact Filters icon + live tray on mobile */}
      <div className="analytics-slicer-wrap">
        <div className="analytics-slicer-bar">
          <SegmentedControl
            options={WINDOW_OPTIONS}
            value={String(windowDays) as "7" | "14"}
            onChange={(next) => {
              setWindowDays(next === "7" ? 7 : 14);
              setPinnedDay(null);
            }}
            ariaLabel="Time window"
            role="radiogroup"
            size="sm"
            className="slicer-window-seg"
          />

          <div className="slicer-desktop-controls">{renderFilterControls()}</div>

          <button
            type="button"
            className={
              mobileFiltersOpen || activeFilterCount > 0
                ? "slicer-mobile-trigger is-active"
                : "slicer-mobile-trigger"
            }
            aria-expanded={mobileFiltersOpen}
            aria-controls="analytics-mobile-filter-tray"
            aria-label={
              activeFilterCount > 0
                ? `Usage filters (${activeFilterCount} active)`
                : "Usage filters"
            }
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
          >
            <PortalIcon name="sliders" size={14} />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="slicer-count-badge tabular-nums">{activeFilterCount}</span>
            )}
          </button>
        </div>

        {mobileFiltersOpen && (
          <div id="analytics-mobile-filter-tray" className="slicer-mobile-tray">
            {renderFilterControls()}
          </div>
        )}
      </div>

      <div className="analytics-grid">
        <article className="panel-card chart-card">
          <div className="chart-head">
            <div>
              <h3 className="card-title">Daily Activity</h3>
              <p className="card-sub">
                Workspace &amp; relay events — last {daily.length} days vs previous {daily.length} days
              </p>
            </div>
            <div className="chart-legend-wrap">
              <div className="chart-legend" aria-label="Chart series legend">
                <span className="legend-item" title={`${prevTotal.toLocaleString()} calls`}>
                  <span className="legend-swatch is-prev" aria-hidden="true" />
                  <span>Prev ({formatCompactCount(prevTotal)})</span>
                </span>
                <span className="legend-item" title={`${currTotal.toLocaleString()} calls`}>
                  <span className="legend-swatch is-curr" aria-hidden="true" />
                  <span>This cycle ({formatCompactCount(currTotal)})</span>
                </span>
              </div>
              <span className={`delta-pill is-${deltaTone}`}>{deltaLabel}</span>
            </div>
          </div>

          <div className="chart-stage">
            <svg
              className="histogram-svg"
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              role="img"
              aria-label={`Daily relay activity comparing current ${daily.length}-day window against previous ${daily.length}-day window`}
            >
              {[0, 0.5, 1].map((ratio) => {
                const y = PAD_TOP + PLOT_H * (1 - ratio);
                const labelVal = Math.round(maxVal * ratio);
                return (
                  <g key={ratio}>
                    <line x1={PAD_LEFT} y1={y} x2={CHART_W - PAD_RIGHT} y2={y} className="chart-grid-line" />
                    <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className="chart-axis-text">
                      {hasHistogramData ? labelVal : ""}
                    </text>
                  </g>
                );
              })}

              {daily.map((bucket, idx) => {
                const groupX = PAD_LEFT + idx * slotW;
                const pairStart = groupX + (slotW - (barW * 2 + 2)) / 2;
                const showAxis =
                  daily.length <= 7
                    ? idx === 0 || idx === 3 || idx === daily.length - 1
                    : idx === 0 || idx === 4 || idx === 9 || idx === daily.length - 1;
                const isSelected = activeDayIndex === idx;

                if (!hasHistogramData) {
                  const ghostH = GHOST_HEIGHTS[idx % GHOST_HEIGHTS.length] ?? 24;
                  const ghostPrevH = Math.max(10, Math.round(ghostH * 0.7));
                  return (
                    <g key={bucket.dayIndex}>
                      <rect
                        x={pairStart}
                        y={PAD_TOP + PLOT_H - ghostPrevH}
                        width={barW}
                        height={ghostPrevH}
                        rx={2}
                        className="chart-bar-ghost"
                      />
                      <rect
                        x={pairStart + barW + 2}
                        y={PAD_TOP + PLOT_H - ghostH}
                        width={barW}
                        height={ghostH}
                        rx={2}
                        className="chart-bar-ghost"
                      />
                      {showAxis && (
                        <text
                          x={groupX + slotW / 2}
                          y={CHART_H - 6}
                          textAnchor="middle"
                          className="chart-axis-text"
                        >
                          {formatShortDay(bucket.date)}
                        </text>
                      )}
                    </g>
                  );
                }

                const prevH = bucket.prevCalls > 0 ? Math.max(3, (bucket.prevCalls / maxVal) * PLOT_H) : 0;
                const currH =
                  bucket.currentCalls > 0 ? Math.max(3, (bucket.currentCalls / maxVal) * PLOT_H) : 0;

                return (
                  <g
                    key={bucket.dayIndex}
                    className={isSelected ? "chart-day-group is-selected" : "chart-day-group"}
                    tabIndex={0}
                    role="button"
                    aria-label={`${formatShortDay(bucket.date)}: ${bucket.currentCalls} calls vs ${bucket.prevCalls} previous cycle`}
                    aria-pressed={pinnedDay === idx}
                    onMouseEnter={() => setHoveredDay(idx)}
                    onMouseLeave={() => setHoveredDay((prev) => (prev === idx ? null : prev))}
                    onFocus={() => setHoveredDay(idx)}
                    onBlur={() => setHoveredDay((prev) => (prev === idx ? null : prev))}
                    onClick={() => setPinnedDay((prev) => (prev === idx ? null : idx))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setPinnedDay((prev) => (prev === idx ? null : idx));
                      }
                    }}
                  >
                    <rect
                      x={groupX + 1}
                      y={PAD_TOP}
                      width={Math.max(4, slotW - 2)}
                      height={PLOT_H}
                      rx={4}
                      className="chart-hit-band"
                    />
                    {prevH > 0 && (
                      <rect
                        x={pairStart}
                        y={PAD_TOP + PLOT_H - prevH}
                        width={barW}
                        height={prevH}
                        rx={2}
                        className="chart-bar-prev"
                      />
                    )}
                    {currH > 0 && (
                      <rect
                        x={pairStart + barW + 2}
                        y={PAD_TOP + PLOT_H - currH}
                        width={barW}
                        height={currH}
                        rx={2}
                        className="chart-bar-curr"
                      />
                    )}
                    {showAxis && (
                      <text
                        x={groupX + slotW / 2}
                        y={CHART_H - 6}
                        textAnchor="middle"
                        className="chart-axis-text"
                      >
                        {formatShortDay(bucket.date)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {!hasHistogramData && (
              <div className="chart-empty-overlay">
                <p className="chart-empty-title">
                  {activeFilterCount > 0
                    ? "No calls match these filters"
                    : mode === "cloud"
                      ? "No hosted relay calls yet"
                      : "No local calls logged yet"}
                </p>
                <p className="chart-empty-sub">
                  {activeFilterCount > 0
                    ? "Clear a filter above to see all activity across your window."
                    : mode === "cloud"
                      ? "Start HansOnHub on your device to compare daily calls."
                      : "Connect an AI client to see daily browser calls compared across cycles."}
                </p>
                <div className="chart-empty-actions">
                  {activeFilterCount > 0 ? (
                    <button type="button" className="btn-secondary btn-sm" onClick={resetSlicers}>
                      <span>Reset filters</span>
                    </button>
                  ) : (
                    <>
                      <button type="button" className="btn-ghost btn-sm" onClick={onOpenWorkspace}>
                        <span>Open Workspace</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="chart-foot">
            {activeBucket ? (
              <div className="chart-readout">
                <strong>
                  Day {activeBucket.dayIndex} · {formatShortDay(activeBucket.date)} vs{" "}
                  {formatShortDay(activeBucket.prevDate)}
                </strong>
                <span className="tabular-nums">
                  This: {activeBucket.currentCalls} · Prev: {activeBucket.prevCalls} (
                  {activeBucket.currentCalls - activeBucket.prevCalls >= 0 ? "+" : ""}
                  {activeBucket.currentCalls - activeBucket.prevCalls})
                </span>
              </div>
            ) : (
              <div className="chart-readout">
                <span>
                  {isFilteredByAudit && audit.length >= 100
                    ? "Sliced from latest 100 loaded events."
                    : "Select a day to compare calls."}
                </span>
                <span className="tabular-nums" title={`~${projectedMonthly.toLocaleString()} calls / 30d`}>
                  Projected pace: ~{formatCompactCount(projectedMonthly)} calls / 30d
                </span>
              </div>
            )}
          </div>
        </article>

        <article className="panel-card chart-card">
          <div className="chart-head">
            <div>
              <h3 className="card-title">Gate Decisions</h3>
              <p className="card-sub">Outcomes enforced by your workspace policies</p>
            </div>
          </div>

          <div className="donut-layout">
            <div className="donut-stage">
              <svg
                className="donut-svg"
                viewBox="0 0 140 140"
                role="img"
                aria-label={
                  decisionsTotal > 0
                    ? `${decisionsTotal} evaluated actions: ${autoReads} allowed reads, ${approvedWrites} allowed actions, ${blocked} blocked`
                    : "Safety gate armed with built-in blocks active"
                }
              >
                <circle cx="70" cy="70" r={DONUT_R} className="donut-track" />
                {decisionsTotal > 0 && (
                  <g transform="rotate(-90 70 70)">
                    {autoLen > 0 && (
                      <circle
                        cx="70"
                        cy="70"
                        r={DONUT_R}
                        className="donut-auto"
                        strokeDasharray={`${Math.max(0, autoLen - 14)} ${DONUT_C}`}
                        opacity={outcome === "all" || outcome === "reads" ? 1 : 0.22}
                        strokeDashoffset={0}
                      />
                    )}
                    {approvedLen > 0 && (
                      <circle
                        cx="70"
                        cy="70"
                        r={DONUT_R}
                        className="donut-approved"
                        strokeDasharray={`${Math.max(0, approvedLen - 14)} ${DONUT_C}`}
                        opacity={outcome === "all" || outcome === "actions" ? 1 : 0.22}
                        strokeDashoffset={-autoLen}
                      />
                    )}
                    {blockedLen > 0 && (
                      <circle
                        cx="70"
                        cy="70"
                        r={DONUT_R}
                        className="donut-blocked"
                        strokeDasharray={`${Math.max(0, blockedLen - 14)} ${DONUT_C}`}
                        opacity={outcome === "all" || outcome === "blocked" ? 1 : 0.22}
                        strokeDashoffset={-(autoLen + approvedLen)}
                      />
                    )}
                  </g>
                )}
              </svg>
              <div className="donut-center" title={decisionsTotal > 0 ? donutCenterRaw.toLocaleString() : undefined}>
                <strong className="tabular-nums">{donutCenterValue}</strong>
                <span>{donutCenterSub}</span>
              </div>
            </div>

            {decisionsTotal > 0 ? (
              <div className="donut-metrics">
                <button
                  type="button"
                  className={outcome === "reads" ? "donut-row donut-row-btn is-selected" : "donut-row donut-row-btn"}
                  onClick={() => setOutcome((prev) => (prev === "reads" ? "all" : "reads"))}
                >
                  <span className="donut-label">
                    <span className="dot is-good" aria-hidden="true" />
                    <span>Allowed reads</span>
                  </span>
                  <strong className="tabular-nums" title={autoReads.toLocaleString()}>
                    {formatCompactCount(autoReads)} ({Math.round((autoReads / decisionsTotal) * 100)}%)
                  </strong>
                </button>
                <button
                  type="button"
                  className={outcome === "actions" ? "donut-row donut-row-btn is-selected" : "donut-row donut-row-btn"}
                  onClick={() => setOutcome((prev) => (prev === "actions" ? "all" : "actions"))}
                >
                  <span className="donut-label">
                    <span className="dot dot-approved" aria-hidden="true" />
                    <span>Allowed actions</span>
                  </span>
                  <strong className="tabular-nums" title={approvedWrites.toLocaleString()}>
                    {formatCompactCount(approvedWrites)} ({Math.round((approvedWrites / decisionsTotal) * 100)}%)
                  </strong>
                </button>
                <button
                  type="button"
                  className={outcome === "blocked" ? "donut-row donut-row-btn is-selected" : "donut-row donut-row-btn"}
                  onClick={() => setOutcome((prev) => (prev === "blocked" ? "all" : "blocked"))}
                >
                  <span className="donut-label">
                    <span className="dot dot-blocked" aria-hidden="true" />
                    <span>Blocked</span>
                  </span>
                  <strong className="tabular-nums" title={blocked.toLocaleString()}>
                    {formatCompactCount(blocked)} ({Math.round((blocked / decisionsTotal) * 100)}%)
                  </strong>
                </button>
              </div>
            ) : (
              <div className="donut-armed-copy">
                <p>Built-in blocks on password changes and account deletions are active.</p>
                <button type="button" className="btn-secondary btn-sm" onClick={onOpenWorkspace}>
                  <span>Open Workspace</span>
                </button>
              </div>
            )}
          </div>
        </article>
      </div>

      {showBreakdown && (
        <div className="analytics-breakdown-grid">
          {slicedData.topClients.length > 0 && (
            <div className="panel-card analytics-mini-card">
              <div className="analytics-mini-head">
                <strong>Top Clients</strong>
                <small>Tap to slice</small>
              </div>
              <div className="analytics-mini-list">
                {slicedData.topClients.map((entry) => {
                  const label = clientLabelMap.get(entry.clientId) ?? displayClientName(entry.clientId);
                  const pct = Math.max(8, Math.round((entry.calls / maxClientCalls) * 100));
                  const isActive = clientFilter === entry.clientId;
                  return (
                    <button
                      key={entry.clientId}
                      type="button"
                      className={isActive ? "analytics-mini-row is-active" : "analytics-mini-row"}
                      onClick={() =>
                        setClientFilter((prev) => (prev === entry.clientId ? "all" : entry.clientId))
                      }
                    >
                      <span className="analytics-mini-meta">
                        <ClientBadge client={label} size="xs" />
                        <strong className="tabular-nums" title={entry.calls.toLocaleString()}>
                          {formatCompactCount(entry.calls)}
                        </strong>
                      </span>
                      <span className="analytics-mini-track" aria-hidden="true">
                        <span className="analytics-mini-fill" style={{ width: `${pct}%` }} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {slicedData.topOrigins.length > 0 && (
            <div className="panel-card analytics-mini-card">
              <div className="analytics-mini-head">
                <strong>Top Sites</strong>
                <small>By call volume</small>
              </div>
              <div className="analytics-mini-list">
                {slicedData.topOrigins.map((entry) => {
                  const host = entry.origin.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
                  const pct = Math.max(8, Math.round((entry.calls / maxOriginCalls) * 100));
                  return (
                    <div key={entry.origin} className="analytics-mini-row is-static">
                      <span className="analytics-mini-meta">
                        <span className="analytics-mini-site">
                          <SiteFavicon originOrHost={entry.origin} mode={mode} size={13} />
                          <span className="mono">{host}</span>
                        </span>
                        <strong className="tabular-nums" title={entry.calls.toLocaleString()}>
                          {formatCompactCount(entry.calls)}
                        </strong>
                      </span>
                      <span className="analytics-mini-track" aria-hidden="true">
                        <span className="analytics-mini-fill" style={{ width: `${pct}%` }} />
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === "cloud" && (
        <div className="reassurance-banner analytics-saver-strip" role="note">
          <PortalIcon name="zap" size={15} />
          <span>
            Direct local &amp; Tailscale tunnel calls run uncapped on your device and don&apos;t consume hosted
            Relay quota.
          </span>
        </div>
      )}
    </div>
  );
}
