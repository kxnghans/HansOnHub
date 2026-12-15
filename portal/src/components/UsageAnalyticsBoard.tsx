import { useMemo, useState } from "react";
import { LAUNCH_COMMAND, LAUNCH_COMMAND_LABEL } from "../data/catalog";
import type { PortalClient, PortalMode, PortalStatusSummary, PortalUsageAnalytics } from "../types";
import { formatClientAnalyticsLabel, formatHost } from "../utils/workspace";
import { PortalIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";

interface UsageAnalyticsBoardProps {
  analytics: PortalUsageAnalytics;
  status: PortalStatusSummary;
  mode: PortalMode;
  clients: PortalClient[];
  onCopyCommand: (command: string, label: string) => void;
  onOpenWorkspace: () => void;
}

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

/* Single state-driven visual analytics board reused across active, empty, and telemetry-off states. */
export function UsageAnalyticsBoard({
  analytics,
  status,
  mode,
  clients,
  onCopyCommand,
  onOpenWorkspace,
}: UsageAnalyticsBoardProps) {
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const daily = analytics.daily;
  const currTotal = daily.reduce((sum, d) => sum + d.currentCalls, 0);
  const prevTotal = daily.reduce((sum, d) => sum + d.prevCalls, 0);
  const hasHistogramData = currTotal > 0 || prevTotal > 0;

  const rawMax = daily.reduce((max, d) => Math.max(max, d.currentCalls, d.prevCalls), 0);
  const maxVal = Math.max(4, Math.ceil(rawMax / 4) * 4);

  const pctDelta =
    prevTotal > 0 ? Math.round(((currTotal - prevTotal) / prevTotal) * 100) : null;

  const deltaLabel = !hasHistogramData
    ? "No cycle calls yet"
    : pctDelta === null
      ? "New cycle"
      : `${pctDelta >= 0 ? "+" : ""}${pctDelta}% vs prev`;

  const deltaTone = !hasHistogramData
    ? "muted"
    : pctDelta !== null && pctDelta < 0
      ? "muted"
      : "good";

  const activeBucket = selectedDay !== null ? daily[selectedDay] ?? null : null;
  const projectedMonthly = Math.round((currTotal / Math.max(1, daily.length)) * 30);

  const { autoReads, approvedWrites, blocked } = analytics.decisions;
  const decisionsTotal = autoReads + approvedWrites + blocked;

  const autoLen = decisionsTotal > 0 ? (autoReads / decisionsTotal) * DONUT_C : 0;
  const approvedLen = decisionsTotal > 0 ? (approvedWrites / decisionsTotal) * DONUT_C : 0;
  const blockedLen = decisionsTotal > 0 ? (blocked / decisionsTotal) * DONUT_C : 0;

  const slotW = PLOT_W / Math.max(1, daily.length);
  const barW = Math.max(6, Math.floor((slotW - 10) / 2));

  /* Resolve audit client IDs to friendly client names (including revoked clients for historical rows). */
  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const client of clients) {
      const name = client.name.trim();
      if (name) {
        map.set(client.id, name);
      }
    }
    return map;
  }, [clients]);

  const { rankedClients, unattributedCalls } = useMemo(() => {
    const ranked: Array<{ key: string; label: string; rawId: string; calls: number; isUnresolved: boolean }> = [];
    let unattributed = 0;
    for (const row of analytics.topClients) {
      const display = formatClientAnalyticsLabel(row.clientId, clientNameById);
      if (display.isUnattributed) {
        unattributed += row.calls;
      } else {
        ranked.push({
          key: row.clientId,
          label: display.label,
          rawId: row.clientId,
          calls: row.calls,
          isUnresolved: display.isUnresolved,
        });
      }
    }
    return { rankedClients: ranked, unattributedCalls: unattributed };
  }, [analytics.topClients, clientNameById]);

  const maxClientCalls = rankedClients.reduce((max, row) => Math.max(max, row.calls), 1);
  const maxOriginCalls = analytics.topOrigins.reduce((max, row) => Math.max(max, row.calls), 1);
  const windowTag = `${analytics.days}d`;

  return (
    <div className="analytics-stack">
      {!status.telemetryEnabled && (
        <div className="reassurance-banner" role="status">
          <PortalIcon name="shield" size={16} />
          <span>
            Product telemetry is turned off in Data &amp; Privacy. Your own account usage and gate
            charts stay private to you.
          </span>
        </div>
      )}

      <div className="analytics-grid">
        <article className="panel-card chart-card">
          <div className="chart-head">
            <div>
              <h3 className="card-title">Daily Relay Activity</h3>
              <p className="card-sub">
                Last {analytics.days} days paired side-by-side against the previous {analytics.days} days
              </p>
            </div>
            <div className="chart-legend-wrap">
              <div className="chart-legend" aria-label="Chart series legend">
                <span className="legend-item">
                  <span className="legend-swatch is-prev" aria-hidden="true" />
                  <span>Prev ({prevTotal.toLocaleString()})</span>
                </span>
                <span className="legend-item">
                  <span className="legend-swatch is-curr" aria-hidden="true" />
                  <span>This cycle ({currTotal.toLocaleString()})</span>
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
              aria-label="Daily relay activity comparing current 14-day cycle against previous 14-day cycle"
            >
              {[0, 0.5, 1].map((ratio) => {
                const y = PAD_TOP + PLOT_H * (1 - ratio);
                const labelVal = Math.round(maxVal * ratio);
                return (
                  <g key={ratio}>
                    <line
                      x1={PAD_LEFT}
                      y1={y}
                      x2={CHART_W - PAD_RIGHT}
                      y2={y}
                      className="chart-grid-line"
                    />
                    <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className="chart-axis-text">
                      {hasHistogramData ? labelVal : ""}
                    </text>
                  </g>
                );
              })}

              {daily.map((bucket, idx) => {
                const groupX = PAD_LEFT + idx * slotW;
                const pairStart = groupX + (slotW - (barW * 2 + 2)) / 2;
                const showAxis = idx === 0 || idx === 4 || idx === 9 || idx === daily.length - 1;
                const isSelected = selectedDay === idx;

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
                const currH = bucket.currentCalls > 0 ? Math.max(3, (bucket.currentCalls / maxVal) * PLOT_H) : 0;

                return (
                  <g
                    key={bucket.dayIndex}
                    className={isSelected ? "chart-day-group is-selected" : "chart-day-group"}
                    tabIndex={0}
                    role="button"
                    aria-label={`${formatShortDay(bucket.date)}: ${bucket.currentCalls} calls vs ${bucket.prevCalls} previous cycle`}
                    onMouseEnter={() => setSelectedDay(idx)}
                    onMouseLeave={() => setSelectedDay(null)}
                    onFocus={() => setSelectedDay(idx)}
                    onBlur={() => setSelectedDay(null)}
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
                  {mode === "cloud" ? "No hosted relay calls yet" : "No local calls logged yet"}
                </p>
                <p className="chart-empty-sub">
                  {mode === "cloud"
                    ? "Start the daemon on your machine to see daily calls compared side-by-side."
                    : "Connect an AI client to see daily browser calls compared across cycles."}
                </p>
                <div className="chart-empty-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onCopyCommand(LAUNCH_COMMAND, "HansOnHub launch command")}
                  >
                    <PortalIcon name="copy" size={14} />
                    <span>{LAUNCH_COMMAND_LABEL}</span>
                  </button>
                  <button type="button" className="btn-ghost btn-sm" onClick={onOpenWorkspace}>
                    <span>Open Workspace</span>
                  </button>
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
                <span>Hover or focus any day pair to inspect exact delta.</span>
                <span className="tabular-nums">
                  Projected pace: ~{projectedMonthly.toLocaleString()} calls / 30d
                </span>
              </div>
            )}
          </div>
        </article>

        <article className="panel-card chart-card">
          <div className="chart-head">
            <div>
              <h3 className="card-title">Safety Gate Decisions</h3>
              <p className="card-sub">Outcomes enforced by your 5-level deny-wins cascade</p>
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
                    ? `${decisionsTotal} evaluated actions: ${autoReads} auto reads, ${approvedWrites} approved writes, ${blocked} blocked`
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
                        strokeDasharray={`${autoLen} ${DONUT_C}`}
                        strokeDashoffset={0}
                      />
                    )}
                    {approvedLen > 0 && (
                      <circle
                        cx="70"
                        cy="70"
                        r={DONUT_R}
                        className="donut-approved"
                        strokeDasharray={`${approvedLen} ${DONUT_C}`}
                        strokeDashoffset={-autoLen}
                      />
                    )}
                    {blockedLen > 0 && (
                      <circle
                        cx="70"
                        cy="70"
                        r={DONUT_R}
                        className="donut-blocked"
                        strokeDasharray={`${blockedLen} ${DONUT_C}`}
                        strokeDashoffset={-(autoLen + approvedLen)}
                      />
                    )}
                  </g>
                )}
              </svg>
              <div className="donut-center">
                <strong className="tabular-nums">
                  {decisionsTotal > 0 ? decisionsTotal.toLocaleString() : "Armed"}
                </strong>
                <span>{decisionsTotal > 0 ? "Evaluated" : "Guardrails"}</span>
              </div>
            </div>

            {decisionsTotal > 0 ? (
              <div className="donut-metrics">
                <div className="donut-row">
                  <span className="donut-label">
                    <span className="dot is-good" aria-hidden="true" />
                    <span>Auto reads</span>
                  </span>
                  <strong className="tabular-nums">
                    {autoReads.toLocaleString()} ({Math.round((autoReads / decisionsTotal) * 100)}%)
                  </strong>
                </div>
                <div className="donut-row">
                  <span className="donut-label">
                    <span className="dot is-warn" aria-hidden="true" />
                    <span>Approved writes</span>
                  </span>
                  <strong className="tabular-nums">
                    {approvedWrites.toLocaleString()} (
                    {Math.round((approvedWrites / decisionsTotal) * 100)}%)
                  </strong>
                </div>
                <div className="donut-row">
                  <span className="donut-label">
                    <span className="dot is-danger" aria-hidden="true" />
                    <span>Blocked</span>
                  </span>
                  <strong className="tabular-nums">
                    {blocked.toLocaleString()} ({Math.round((blocked / decisionsTotal) * 100)}%)
                  </strong>
                </div>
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

      <div className="analytics-subgrid">
        <article className="panel-card compact-card">
          <div className="card-head-inline">
            <h3 className="card-title">Top AI Clients</h3>
            <span className="muted-tag">{windowTag}</span>
          </div>
          {rankedClients.length === 0 && unattributedCalls === 0 ? (
            <p className="empty-inline">No AI clients have sent requests in this window.</p>
          ) : (
            <>
              {rankedClients.length > 0 && (
                <div className="proportion-list">
                  {rankedClients.map((row) => (
                    <div key={row.key} className="proportion-row">
                      <div className="proportion-meta">
                        <span
                          className={row.isUnresolved ? "client-analytics-label is-muted" : "client-analytics-label"}
                          title={row.rawId}
                        >
                          {row.label}
                        </span>
                        <strong className="tabular-nums">{row.calls.toLocaleString()}</strong>
                      </div>
                      <progress
                        className="proportion-progress"
                        value={row.calls}
                        max={maxClientCalls}
                        aria-hidden="true"
                      />
                    </div>
                  ))}
                </div>
              )}
              {unattributedCalls > 0 && (
                <div className="analytics-unattributed-foot">
                  <span>Unattributed activity</span>
                  <span className="tabular-nums">
                    {unattributedCalls.toLocaleString()} {unattributedCalls === 1 ? "call" : "calls"}
                  </span>
                </div>
              )}
            </>
          )}
        </article>

        <article className="panel-card compact-card">
          <div className="card-head-inline">
            <h3 className="card-title">Top Origins</h3>
            <span className="muted-tag">{windowTag}</span>
          </div>
          {analytics.topOrigins.length === 0 ? (
            <p className="empty-inline">No site origins have been reached in this window.</p>
          ) : (
            <div className="proportion-list">
              {analytics.topOrigins.map((row) => {
                const displayHost = formatHost(row.origin);
                return (
                  <div key={row.origin} className="proportion-row">
                    <div className="proportion-meta">
                      <span className="analytics-origin-label" title={row.origin} aria-label={row.origin}>
                        <SiteFavicon
                          originOrHost={row.origin}
                          mode={mode}
                          size={14}
                          className="analytics-origin-favicon"
                        />
                        <span className="mono-truncate">{displayHost}</span>
                      </span>
                      <strong className="tabular-nums">{row.calls.toLocaleString()}</strong>
                    </div>
                    <progress
                      className="proportion-progress"
                      value={row.calls}
                      max={maxOriginCalls}
                      aria-hidden="true"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
