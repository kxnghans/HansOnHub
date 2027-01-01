import {
  isAllowedTakeoverAction,
  jsonSecurityResponse,
  readBoundedBodyBytes,
  type RelayTakeoverResponseFrame,
} from "../protocol";
import { mapRelayForwardError } from "./helpers";
import {
  GatewayTimeoutError,
  NON_MUTATING_TAKEOVER_ACTIONS,
  NodeOfflineError,
  TAKEOVER_CONTROL_ACTIONS,
  type PendingTakeoverRequest,
  type RelayDurableSocket,
  type TaggedRelayTakeoverRequestFrame,
} from "./types";
import type { ViewerStreamHub } from "./viewer-streams";

export interface TakeoverForwardState {
  inFlightTakeover: number;
  inFlightTakeoverControl: number;
  inFlightChallengesList: number;
}

export interface TakeoverForwardDeps {
  state: TakeoverForwardState;
  requestTimeoutMs: number;
  maxInFlightTakeover: number;
  maxInFlightTakeoverControl: number;
  pendingTakeover: Map<string, PendingTakeoverRequest>;
  viewerHub: ViewerStreamHub;
  now: () => number;
  getActiveDaemonSocket: () => RelayDurableSocket | undefined;
  getSocketGeneration: (socket: RelayDurableSocket) => number;
  supportsTakeoverWs: (socket: RelayDurableSocket) => boolean;
  supportsTakeoverWsInput: (socket: RelayDurableSocket) => boolean;
}

export async function handleTakeoverForwardRequest(
  deps: TakeoverForwardDeps,
  request: Request
): Promise<Response> {
  const daemonSocket = deps.getActiveDaemonSocket();
  if (!daemonSocket) {
    return jsonSecurityResponse(
      { error: { code: "NODE_OFFLINE", message: "HansOnHub local node is offline" } },
      503
    );
  }

  let bodyJson: unknown;
  try {
    const bytes = await readBoundedBodyBytes(request, 64 * 1024, deps.requestTimeoutMs);
    bodyJson = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return jsonSecurityResponse(
      { error: { code: "BAD_REQUEST", message: "Invalid takeover request payload" } },
      400
    );
  }

  if (typeof bodyJson !== "object" || bodyJson === null || Array.isArray(bodyJson)) {
    return jsonSecurityResponse(
      { error: { code: "BAD_REQUEST", message: "Takeover request must be a JSON object" } },
      400
    );
  }

  const rec = bodyJson as Record<string, unknown>;
  if (
    typeof rec.profileId !== "string" ||
    rec.profileId.trim().length === 0 ||
    rec.profileId.length > 128 ||
    !isAllowedTakeoverAction(rec.action)
  ) {
    return jsonSecurityResponse(
      { error: { code: "VALIDATION_ERROR", message: "Valid profileId and takeover action are required" } },
      400
    );
  }

  if (
    (rec.action === "vault_setup" || rec.action === "vault_plugin_decision") &&
    request.headers.get("x-hansonhub-internal-vault-setup") !== "1"
  ) {
    return jsonSecurityResponse(
      { error: { code: "FORBIDDEN", message: "Dedicated vault setup route required" } },
      403
    );
  }

  let payload: Record<string, unknown> | undefined;
  if (
    rec.payload !== undefined &&
    typeof rec.payload === "object" &&
    rec.payload !== null &&
    !Array.isArray(rec.payload)
  ) {
    payload = rec.payload as Record<string, unknown>;
  } else {
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (k !== "profileId" && k !== "action" && v !== undefined) {
        rest[k] = v;
      }
    }
    if (Object.keys(rest).length > 0) {
      payload = rest;
    }
  }

  const requestId = crypto.randomUUID();
  const profileId = rec.profileId.trim();
  const viewerGeneration = deps.viewerHub.getGeneration(profileId);
  const isMutating = !NON_MUTATING_TAKEOVER_ACTIONS.has(rec.action);
  const isControlAction = TAKEOVER_CONTROL_ACTIONS.has(rec.action);
  const isChallengesPoll = rec.action === "challenges_list";
  const connectionGeneration = deps.getSocketGeneration(daemonSocket);
  const deadlineMs = deps.now() + deps.requestTimeoutMs;

  // Dedicated per-node Takeover admission caps (separate from MCP). Control actions
  // (`stop`/`resume`/`set_mode`/`take_control`/`release_control`) use their own bounded lane
  // so they still succeed when the interactive lane is saturated. Read-only `challenges_list`
  // polls use a separate ceiling so active screencast streaming never triggers 429s on notifications.
  if (isControlAction) {
    if (deps.state.inFlightTakeoverControl >= deps.maxInFlightTakeoverControl) {
      return jsonSecurityResponse(
        {
          error: {
            code: "RELAY_BUSY",
            message: "Too many concurrent takeover control requests for this node",
          },
        },
        429,
        { "Retry-After": "1" }
      );
    }
  } else if (isChallengesPoll) {
    if (deps.state.inFlightChallengesList >= 4) {
      return jsonSecurityResponse(
        {
          error: {
            code: "RELAY_BUSY",
            message: "Too many concurrent challenge list requests for this node",
          },
        },
        429,
        { "Retry-After": "1" }
      );
    }
  } else if (deps.state.inFlightTakeover >= deps.maxInFlightTakeover) {
    return jsonSecurityResponse(
      {
        error: {
          code: "RELAY_BUSY",
          message: "Too many concurrent takeover requests for this node",
        },
      },
      429,
      { "Retry-After": "1" }
    );
  }

  const frame: TaggedRelayTakeoverRequestFrame = {
    type: "takeover_request",
    id: requestId,
    requestId,
    deadlineMs,
    ttlMs: deps.requestTimeoutMs,
    connectionGeneration,
    profileId,
    action: rec.action,
    ...(payload ? { payload } : {}),
  };

  if (isControlAction) {
    deps.state.inFlightTakeoverControl += 1;
  } else if (isChallengesPoll) {
    deps.state.inFlightChallengesList += 1;
  } else {
    deps.state.inFlightTakeover += 1;
  }
  try {
    const response = await new Promise<RelayTakeoverResponseFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        deps.pendingTakeover.delete(frame.id);
        reject(new GatewayTimeoutError(requestId));
      }, deps.requestTimeoutMs);

      deps.pendingTakeover.set(frame.id, {
        socket: daemonSocket,
        requestId,
        deadlineMs,
        isMutating,
        connectionGeneration,
        resolve,
        reject,
        timer,
      });
      try {
        daemonSocket.send(JSON.stringify(frame));
      } catch {
        clearTimeout(timer);
        deps.pendingTakeover.delete(frame.id);
        reject(
          new NodeOfflineError(
            requestId,
            "Failed to deliver takeover command to local HansOnHub node"
          )
        );
      }
    });

    const responseRecord =
      response.data && typeof response.data === "object" && !Array.isArray(response.data)
        ? (response.data as Record<string, unknown>)
        : null;
    const errorOutcome =
      !response.ok && typeof responseRecord?.outcome === "string"
        ? responseRecord.outcome
        : undefined;
    if (
      (rec.action === "stop" || rec.action === "resume") &&
      response.ok &&
      responseRecord?.streamActive !== true
    ) {
      deps.viewerHub.advanceGeneration(frame.profileId);
      deps.viewerHub.closeViewers(frame.profileId, 1000, "Takeover stopped");
      deps.viewerHub.notifyNodeSubscribe(frame.profileId, false);
    }
    let streamGen: number | undefined;
    if (rec.action === "start" && response.ok) {
      if (payload?.mode === "watch" || (payload?.force === true && responseRecord?.streamReused === true)) {
        streamGen = deps.viewerHub.getGeneration(frame.profileId);
      } else {
        streamGen = deps.viewerHub.advanceGeneration(frame.profileId);
        deps.viewerHub.closeViewers(frame.profileId, 1000, "Session replaced");
      }
    } else if (
      rec.action === "frame" &&
      payload?.renewStream === true &&
      responseRecord?.streamRenewed === true &&
      responseRecord.lockId === payload.lockId &&
      viewerGeneration === deps.viewerHub.getGeneration(frame.profileId)
    ) {
      // A daemon-verified owner can reattach without replacing the host session.
      streamGen = viewerGeneration;
    }
    const nodeIdHeader = request.headers.get("x-hansonhub-node-id")?.trim() ?? "";
    const withStreamTicket =
      response.ok &&
      streamGen !== undefined &&
      nodeIdHeader.length > 0 &&
      deps.supportsTakeoverWs(daemonSocket) &&
      responseRecord
        ? {
            ...responseRecord,
            streamTicket: deps.viewerHub.issueTicket(frame.profileId, streamGen),
            wsProbe: true,
            streamPath: `/nodes/${encodeURIComponent(nodeIdHeader)}/takeover/stream`,
            ...(deps.supportsTakeoverWsInput(daemonSocket) ? { wsInput: true } : {}),
          }
        : response.data ?? { ok: true };
    return jsonSecurityResponse(
      response.ok
        ? withStreamTicket
        : {
            ...(errorOutcome ? { outcome: errorOutcome } : {}),
            error: response.error ?? { code: "TAKEOVER_FAILED", message: "Takeover command failed" },
          },
      response.status
    );
  } catch (err) {
    return mapRelayForwardError(err, isMutating, "takeover");
  } finally {
    if (isControlAction) {
      deps.state.inFlightTakeoverControl = Math.max(0, deps.state.inFlightTakeoverControl - 1);
    } else if (isChallengesPoll) {
      deps.state.inFlightChallengesList = Math.max(0, deps.state.inFlightChallengesList - 1);
    } else {
      deps.state.inFlightTakeover = Math.max(0, deps.state.inFlightTakeover - 1);
    }
  }
}
