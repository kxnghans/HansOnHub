import {
  TakeoverFrameWindow,
  jsonSecurityResponse,
  parseTakeoverMotionEvent,
} from "../protocol";
import { readSocketAttachment } from "./helpers";
import {
  WEBSOCKET_OPEN_READY_STATE,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayWebSocketPair,
} from "./types";

interface ViewerSocketState {
  profileId: string;
  frames: TakeoverFrameWindow;
  lastRttSentAt: number;
}

export interface ViewerStreamHubDeps {
  ctx: RelayDurableObjectState;
  closingSockets: WeakSet<RelayDurableSocket>;
  createWebSocketPair: () => RelayWebSocketPair;
  createUpgradeResponse: (
    clientSocket: RelayDurableSocket,
    extraHeaders?: Record<string, string>
  ) => Response;
  now: () => number;
  getActiveDaemonSocket: () => RelayDurableSocket | undefined;
  supportsTakeoverWs: (ws: RelayDurableSocket) => boolean;
  supportsTakeoverWsInput: (ws: RelayDurableSocket) => boolean;
}

/**
 * Manages hibernatable Take Over viewer WebSockets, single-use stream tickets,
 * per-profile stream generations, and zero-copy binary frame fan-out.
 */
export class ViewerStreamHub {
  private readonly viewerStates = new WeakMap<RelayDurableSocket, ViewerSocketState>();
  private readonly viewerStreamTickets = new Map<
    string,
    { profileId: string; streamGen: number; expiresAt: number }
  >();
  private readonly viewerStreamGenerations = new Map<string, number>();

  constructor(private readonly deps: ViewerStreamHubDeps) {}

  public isViewerSocket(ws: RelayDurableSocket): boolean {
    if (this.viewerStates.has(ws)) return true;
    const att = readSocketAttachment(ws);
    return att?.role === "viewer" && typeof att.profileId === "string";
  }

  public getViewerState(ws: RelayDurableSocket): ViewerSocketState | null {
    const existing = this.viewerStates.get(ws);
    if (existing) return existing;
    const att = readSocketAttachment(ws);
    if (att?.role === "viewer" && typeof att.profileId === "string" && att.profileId.length > 0) {
      const hydrated: ViewerSocketState = {
        profileId: att.profileId,
        frames: new TakeoverFrameWindow(),
        lastRttSentAt: 0,
      };
      this.viewerStates.set(ws, hydrated);
      return hydrated;
    }
    return null;
  }

  public getLiveViewerSockets(profileId?: string): RelayDurableSocket[] {
    return this.deps.ctx.getWebSockets(profileId ?? "viewer").filter((ws) => {
      if (this.deps.closingSockets.has(ws)) return false;
      if (ws.readyState !== undefined && ws.readyState !== WEBSOCKET_OPEN_READY_STATE) return false;
      const state = this.getViewerState(ws);
      if (!state) return false;
      return profileId === undefined || state.profileId === profileId;
    });
  }

  public getGeneration(profileId: string): number {
    return this.viewerStreamGenerations.get(profileId) ?? 0;
  }

  public clearAllTickets(): void {
    this.viewerStreamTickets.clear();
  }

  public advanceGeneration(profileId: string): number {
    const next = (this.viewerStreamGenerations.get(profileId) ?? 0) + 1;
    this.viewerStreamGenerations.set(profileId, next);
    for (const [key, entry] of this.viewerStreamTickets.entries()) {
      if (entry.profileId === profileId) {
        this.viewerStreamTickets.delete(key);
      }
    }
    return next;
  }

  public issueTicket(profileId: string, streamGen: number): string {
    const now = this.deps.now();
    for (const [key, entry] of this.viewerStreamTickets.entries()) {
      if (entry.expiresAt <= now) this.viewerStreamTickets.delete(key);
    }
    while (this.viewerStreamTickets.size >= 64) {
      const oldest = this.viewerStreamTickets.keys().next().value;
      if (oldest === undefined) break;
      this.viewerStreamTickets.delete(oldest);
    }
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const ticket = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    this.viewerStreamTickets.set(ticket, { profileId, streamGen, expiresAt: now + 30_000 });
    return ticket;
  }

  private consumeTicket(ticket: string): { profileId: string; streamGen: number } | null {
    const now = this.deps.now();
    const entry = this.viewerStreamTickets.get(ticket);
    if (!entry) return null;
    this.viewerStreamTickets.delete(ticket);
    if (entry.expiresAt <= now) return null;
    const currentGen = this.viewerStreamGenerations.get(entry.profileId) ?? 0;
    if (entry.streamGen !== currentGen) return null;
    return { profileId: entry.profileId, streamGen: entry.streamGen };
  }

  public notifyNodeSubscribe(
    profileId: string,
    active: boolean,
    rttMs?: number,
    viewerCount?: number,
  ): void {
    const daemonSocket = this.deps.getActiveDaemonSocket();
    if (!daemonSocket || !this.deps.supportsTakeoverWs(daemonSocket)) return;
    try {
      daemonSocket.send(
        JSON.stringify({
          type: "takeover_subscribe",
          profileId,
          active,
          ...(rttMs !== undefined ? { rttMs } : {}),
          ...(viewerCount !== undefined ? { viewerCount } : {}),
        }),
      );
    } catch {
      // Ignore send failure on disconnecting daemon socket.
    }
  }

  public closeViewers(profileId?: string, code = 1000, reason = "Stream ended"): void {
    for (const viewer of this.getLiveViewerSockets(profileId)) {
      this.deps.closingSockets.add(viewer);
      const state = this.viewerStates.get(viewer);
      state?.frames.clear();
      try {
        viewer.close(code, reason);
      } catch {
        // Ignore already-closed viewer socket.
      }
    }
  }

  public handleUpgrade(request: Request, url: URL): Response {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return jsonSecurityResponse(
        { error: { code: "UPGRADE_REQUIRED", message: "WebSocket upgrade required" } },
        426,
        { Upgrade: "websocket" },
      );
    }
    const ticket = url.searchParams.get("ticket")?.trim() ?? "";
    const verified = ticket ? this.consumeTicket(ticket) : null;
    if (!verified) {
      return jsonSecurityResponse(
        { error: { code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" } },
        401,
      );
    }
    const daemonSocket = this.deps.getActiveDaemonSocket();
    if (!daemonSocket || !this.deps.supportsTakeoverWs(daemonSocket)) {
      return jsonSecurityResponse(
        { error: { code: "NODE_OFFLINE", message: "Streaming node unavailable" } },
        503,
      );
    }
    if (this.getLiveViewerSockets().length >= 8) {
      return jsonSecurityResponse(
        { error: { code: "RELAY_BUSY", message: "Too many concurrent stream viewers for this node" } },
        429,
      );
    }
    const pair = this.deps.createWebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.deps.ctx.acceptWebSocket(server, ["viewer", verified.profileId]);
    server.serializeAttachment?.({ role: "viewer", profileId: verified.profileId });
    this.viewerStates.set(server, {
      profileId: verified.profileId,
      frames: new TakeoverFrameWindow(),
      lastRttSentAt: 0,
    });
    const liveCount = Math.max(1, this.getLiveViewerSockets(verified.profileId).length);
    this.notifyNodeSubscribe(verified.profileId, true, undefined, liveCount);
    return this.deps.createUpgradeResponse(client);
  }

  public handleMessage(ws: RelayDurableSocket, message: string | ArrayBuffer): void {
    if (this.deps.closingSockets.has(ws)) return;
    const state = this.getViewerState(ws);
    if (!state) return;
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {
        // The viewer bounds its own probe.
      }
      return;
    }
    if ((typeof message === "string" ? message.length : message.byteLength) > 512) return;
    const raw = typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      return;
    }
    const rec = parsed as Record<string, unknown>;
    if (rec.type === "input") {
      const event = parseTakeoverMotionEvent(rec.event);
      if (!event) return;
      const daemonSocket = this.deps.getActiveDaemonSocket();
      if (!daemonSocket || !this.deps.supportsTakeoverWsInput(daemonSocket)) return;
      const lockId =
        typeof rec.lockId === "string" && rec.lockId.length > 0 && rec.lockId.length <= 128
          ? rec.lockId
          : undefined;
      const sessionId =
        typeof rec.sessionId === "string" && rec.sessionId.length > 0 && rec.sessionId.length <= 128
          ? rec.sessionId
          : undefined;
      try {
        daemonSocket.send(
          JSON.stringify({
            type: "takeover_input",
            profileId: state.profileId,
            ...(lockId ? { lockId } : {}),
            ...(sessionId ? { sessionId } : {}),
            event,
          }),
        );
      } catch {
        // Ignore send failure on disconnecting daemon socket.
      }
      return;
    }
    if (rec.type !== "ack") {
      return;
    }
    const now = this.deps.now();
    const rttMs = state.frames.ack(now, (packet) => ws.send(packet));
    if (rttMs !== undefined && now - state.lastRttSentAt >= 2_000) {
      state.lastRttSentAt = now;
      const liveCount = this.getLiveViewerSockets(state.profileId).length;
      this.notifyNodeSubscribe(state.profileId, true, Math.min(60_000, rttMs), liveCount);
    }
  }

  public fanOutFramePush(profileId: string, packet: ArrayBuffer): void {
    const viewers = this.getLiveViewerSockets(profileId);
    if (viewers.length === 0) {
      this.notifyNodeSubscribe(profileId, false, undefined, 0);
      return;
    }
    const now = this.deps.now();
    for (const viewer of viewers) {
      this.getViewerState(viewer)?.frames.push(packet, now, (bytes) => viewer.send(bytes));
    }
  }

  public handleSocketCleanup(ws: RelayDurableSocket): void {
    const state = this.getViewerState(ws);
    if (state) {
      state.frames.clear();
      const remaining = this.getLiveViewerSockets(state.profileId).length;
      this.notifyNodeSubscribe(state.profileId, remaining > 0, undefined, remaining);
    }
  }
}
