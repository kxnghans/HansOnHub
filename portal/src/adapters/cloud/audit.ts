import type {
  PermissionTier,
  PortalAuditEvent,
  PortalAuditPageOptions,
  PortalSubscriptionInfo,
  PortalUsageAnalytics,
} from "../../types";

/* Shared audit outcome classifier so fallback analytics and interactive slicers always agree. */
export function classifyAuditEventOutcome(
  row: Pick<PortalAuditEvent, "decision" | "action">,
): "reads" | "actions" | "blocked" | null {
  const decision = (row.decision || "").toLowerCase();
  if (decision === "pending_approval" || decision === "pending") return null;
  if (decision === "deny" || decision === "denied" || decision === "blocked" || decision === "block") {
    return "blocked";
  }
  const action = (row.action || "").replace(/^mcp\./, "").toLowerCase();
  const isReadAction =
    decision === "allow_auto" ||
    action === "navigate" ||
    action === "read_page" ||
    action === "screenshot" ||
    action === "list_profiles" ||
    action === "session_status" ||
    action.includes("read") ||
    action.includes("list") ||
    action.includes("get_") ||
    action.includes("status") ||
    action.includes("snapshot") ||
    action.includes("screenshot");
  if (decision === "allow" || decision === "allow_auto" || decision === "approved") {
    return isReadAction ? "reads" : "actions";
  }
  return "blocked";
}

/* Build fallback metadata-only analytics directly from audit rows if migration 0014 RPC is not yet live. */
export function mapCloudAuditRow(e: Record<string, unknown>): PortalAuditEvent {
  return {
    id: String(e.id),
    ts: String(e.ts),
    nodeId: typeof e.node_id === "string" ? e.node_id : undefined,
    profileId: typeof e.profile_id === "string" ? e.profile_id : null,
    action: String(e.action),
    origin: typeof e.origin === "string" ? e.origin : null,
    // Pre-0022 daemons encoded pending requests as denials with a distinct reason.
    decision:
      e.decision === "deny" &&
      ["APPROVAL_REQUIRED", "POLICY_PROPOSAL_CREATED"].includes(String(e.reason_code))
        ? "pending_approval"
        : String(e.decision),
    reasonCode: String(e.reason_code),
    clientId: typeof e.client_id === "string" ? e.client_id : null,
  };
}

/**
 * Build a PostgREST keyset-paginated query against `public.audit_events`.
 * Uses `ts=lte.<cursorTs>` as a top-level conjunctive range anchor so Postgres
 * seeks directly on `(owner_id, ts DESC[, id DESC])` with zero OFFSET scanning
 * and zero `count=exact` overhead (`limit = pageSize + 1`).
 */
export function buildCloudAuditPagePath(options: PortalAuditPageOptions = {}): {
  path: string;
  limit: number;
} {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)));
  const parts: string[] = [
    "select=id,node_id,profile_id,ts,action,origin,decision,reason_code,client_id",
    "order=ts.desc,id.desc",
    `limit=${safeLimit + 1}`,
  ];

  let keysetOrInner: string | null = null;
  if (options.cursor?.ts) {
    const encTs = encodeURIComponent(options.cursor.ts);
    const idRaw = options.cursor.id?.trim() ?? "";
    if (/^\d+$/.test(idRaw)) {
      // Conjunctive range anchor guarantees an O(log N) B-tree seek even on (owner_id, ts DESC).
      parts.push(`ts=lte.${encTs}`);
      keysetOrInner = `ts.lt.${encTs},and(ts.eq.${encTs},id.lt.${idRaw})`;
    } else {
      parts.push(`ts=lt.${encTs}`);
    }
  }

  let filterOrInner: string | null = null;
  if (options.filter === "allowed") {
    parts.push("decision=eq.allow");
  } else if (options.filter === "pending") {
    filterOrInner =
      "decision.eq.pending_approval,and(decision.eq.deny,reason_code.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))";
  } else if (options.filter === "blocked") {
    filterOrInner =
      "decision.eq.error,and(decision.eq.deny,reason_code.not.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED))";
  }

  if (keysetOrInner && filterOrInner) {
    parts.push(`and=(or(${filterOrInner}),or(${keysetOrInner}))`);
  } else if (keysetOrInner) {
    parts.push(`or=(${keysetOrInner})`);
  } else if (filterOrInner) {
    parts.push(`or=(${filterOrInner})`);
  }

  return {
    path: `/rest/v1/audit_events?${parts.join("&")}`,
    limit: safeLimit,
  };
}

export function buildAnalyticsFromAudit(audit: PortalAuditEvent[], days = 14): PortalUsageAnalytics {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayMs = 86_400_000;
  const currStart = todayUtc - (days - 1) * dayMs;
  const prevStart = currStart - days * dayMs;

  const currCounts = new Array<number>(days).fill(0);
  const prevCounts = new Array<number>(days).fill(0);
  let autoReads = 0;
  let approvedWrites = 0;
  let blocked = 0;
  const clientMap = new Map<string, number>();
  const originMap = new Map<string, number>();

  for (const row of audit) {
    const tsMs = Date.parse(row.ts);
    if (!Number.isFinite(tsMs)) continue;
    if (tsMs >= currStart) {
      const idx = Math.min(days - 1, Math.max(0, Math.floor((tsMs - currStart) / dayMs)));
      currCounts[idx] = (currCounts[idx] ?? 0) + 1;
      const outcome = classifyAuditEventOutcome(row);
      if (outcome === "reads") autoReads += 1;
      else if (outcome === "actions") approvedWrites += 1;
      else if (outcome === "blocked") blocked += 1;
      if (row.clientId) {
        clientMap.set(row.clientId, (clientMap.get(row.clientId) ?? 0) + 1);
      }
      if (row.origin) {
        originMap.set(row.origin, (originMap.get(row.origin) ?? 0) + 1);
      }
    } else if (tsMs >= prevStart) {
      const idx = Math.min(days - 1, Math.max(0, Math.floor((tsMs - prevStart) / dayMs)));
      prevCounts[idx] = (prevCounts[idx] ?? 0) + 1;
    }
  }

  const toIsoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const daily = Array.from({ length: days }, (_, idx) => ({
    dayIndex: idx + 1,
    date: toIsoDay(currStart + idx * dayMs),
    prevDate: toIsoDay(prevStart + idx * dayMs),
    currentCalls: currCounts[idx] ?? 0,
    prevCalls: prevCounts[idx] ?? 0,
  }));

  return {
    days,
    daily,
    decisions: { autoReads, approvedWrites, blocked },
    topClients: Array.from(clientMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([clientId, calls]) => ({ clientId, calls })),
    topOrigins: Array.from(originMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([origin, calls]) => ({ origin, calls })),
  };
}

export function emptySubscription(): PortalSubscriptionInfo {
  return {
    active: false,
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    pauseResumesAt: null,
  };
}

export function parseActionRules(raw: unknown): Record<string, PermissionTier> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, PermissionTier> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === "auto" || v === "ask" || v === "block") {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
