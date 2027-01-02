import {directVideo} from "./direct-video";
import crypto from "node:crypto";
import {
  parseTakeoverMotionEvent,
  type RelayTakeoverMotionEvent,
  type TakeoverFrameWindow,
} from "@hansonhub/contracts/relay-protocol";
import {
  snapshotToStreamPacket,
  type TakeoverFrameSnapshot,
} from "../../browser/takeover-session";
import type { IBrowserRuntime, IStateStore } from "../../contracts/index.ts";

export interface LocalTakeoverWsData {
  profileId: string;
  frames: TakeoverFrameWindow;
  video?: ReturnType<typeof directVideo>;
  requestedVideo?: boolean;
  lastPacket?: ArrayBuffer;
  unsub: (() => void) | null;
}

type BrowserWithTakeoverStream = IBrowserRuntime & {
  getTakeoverSessionGeneration?: (id: string) => number | null;
  subscribeTakeoverFrames?: (
    id: string,
    listener: (frame: TakeoverFrameSnapshot) => void,
    options?: { source?: "local" | "relay"; onClose?: () => void },
  ) => () => void;
  touchTakeoverViewer?: (id: string) => boolean;
  reportTakeoverViewerRtt?: (id: string, rttMs: number) => void;
  setRelayTakeoverViewerCount?: (
    id: string,
    count: number,
    options?: { pushIfUnchanged?: boolean },
  ) => void;
};

/**
 * Manages single-use, short-lived tickets authorizing local WebSocket takeover streams.
 */
export class TakeoverStreamTicketStore {
  private readonly tickets = new Map<
    string,
    { profileId: string; sessionGen: number; expiresAt: number }
  >();

  constructor(
    private readonly store: IStateStore,
    private readonly browser: IBrowserRuntime,
  ) {}

  public issue(profileId: string): {
    streamTicket: string;
    streamPath: string;
    wsInput: true;
    wsProbe: true;
  } {
    const now = Date.now();
    const browserExt = this.browser as BrowserWithTakeoverStream;
    const sessionGen = browserExt.getTakeoverSessionGeneration?.(profileId) ?? 0;
    for (const [k, entry] of this.tickets.entries()) {
      if (entry.expiresAt <= now || (entry.profileId === profileId && entry.sessionGen !== sessionGen)) {
        this.tickets.delete(k);
      }
    }
    while (this.tickets.size >= 64) {
      const oldest = this.tickets.keys().next().value;
      if (oldest === undefined) break;
      this.tickets.delete(oldest);
    }
    const streamTicket = crypto.randomBytes(24).toString("hex");
    this.tickets.set(streamTicket, { profileId, sessionGen, expiresAt: now + 30_000 });
    return {
      streamTicket,
      streamPath: `/api/profiles/${encodeURIComponent(profileId)}/takeover/stream`,
      wsInput: true,
      wsProbe: true,
    };
  }

  public consume(ticket: string, profileId: string): boolean {
    const now = Date.now();
    const entry = this.tickets.get(ticket);
    if (!entry) return false;
    this.tickets.delete(ticket);
    if (entry.expiresAt <= now || entry.profileId !== profileId) return false;
    if (this.store.getPaused() || this.store.getProfile(profileId)?.isProtected) return false;
    const browserExt = this.browser as BrowserWithTakeoverStream;
    if (typeof browserExt.getTakeoverSessionGeneration === "function") {
      const currentGen = browserExt.getTakeoverSessionGeneration(profileId);
      if (currentGen === null || currentGen !== entry.sessionGen) return false;
    }
    return true;
  }
}

interface LocalTakeoverWsSocket {
  data: LocalTakeoverWsData;
  send(data: string): unknown;
  sendBinary(data: ArrayBuffer | Uint8Array): unknown;
  close(code?: number, reason?: string): unknown;
}

export function createLocalTakeoverWebSocketHandlers(browser: IBrowserRuntime) {
  const browserExt = browser as BrowserWithTakeoverStream;
  const send = (ws:LocalTakeoverWsSocket, bytes:ArrayBuffer) => {
    if (ws.data.video) ws.data.lastPacket = bytes;
    ws.sendBinary(ws.data.video?.packet(bytes) ?? bytes);
  };
  function stopVideo(ws:LocalTakeoverWsSocket) {
    ws.data.video?.close();
    ws.data.video = undefined;
    const last = ws.data.lastPacket;
    ws.data.lastPacket = undefined;
    return last;
  }
  return {
    open: (ws: LocalTakeoverWsSocket) => {
      const { profileId } = ws.data;
      if (!browserExt.subscribeTakeoverFrames) {
        ws.close(1011, "Streaming unavailable");
        return;
      }
      try {
        ws.data.unsub = browserExt.subscribeTakeoverFrames(
          profileId,
          (snap) => {
            ws.data.frames.push(snapshotToStreamPacket(snap).buffer, Date.now(), (bytes) =>
              send(ws,bytes),
            );
          },
          {
            source: "local",
            onClose: () => {
              stopVideo(ws);
              ws.data.frames.clear();
              try {
                ws.close(1000, "Session ended");
              } catch {
                // Ignore already-closed WebSocket.
              }
            },
          },
        );
      } catch {
        ws.close(1008, "Takeover stream forbidden");
      }
    },
    message: (ws: LocalTakeoverWsSocket, message: string | Buffer | Uint8Array) => {
      const size = typeof message === "string" ? message.length : message.byteLength;
      if (size > 512 && (!ws.data.video || size > 65536)) return;
      if (message === "ping") {
        ws.send("pong");
        return;
      }
      const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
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
      if (rec.type === "video_start" && ws.data.unsub && !ws.data.requestedVideo) {
        ws.data.requestedVideo = true;
        ws.data.video = directVideo(text => ws.send(text));
        return;
      }
      if (rec.type === "video_answer") return ws.data.video?.answer(rec.sdp);
      if (size > 512) return;
      if (rec.type === "video_playing") return ws.data.video?.playing();
      if (rec.type === "video_stop") {
        const last = stopVideo(ws);
        if (last) ws.data.frames.push(last,Date.now(), bytes => ws.sendBinary(bytes));
        return;
      }
      if (rec.type === "input") {
        const event = parseTakeoverMotionEvent(rec.event);
        if (!event || !browser.sendTakeoverInput) return;
        const lockId =
          typeof rec.lockId === "string" && rec.lockId.length > 0 && rec.lockId.length <= 128
            ? rec.lockId
            : undefined;
        const sessionId =
          typeof rec.sessionId === "string" &&
          rec.sessionId.length > 0 &&
          rec.sessionId.length <= 128
            ? rec.sessionId
            : undefined;
        const inputEvent =
          event.type === "move" ? { ...event, buttons: event.buttons ?? 0 } : event;
        void browser
          .sendTakeoverInput(ws.data.profileId, inputEvent, {
            ...(lockId ? { lockId } : {}),
            ...(sessionId ? { sessionId } : {}),
          })
          .catch(() => {});
        return;
      }
      if (rec.type !== "ack") {
        return;
      }
      const alive = browserExt.touchTakeoverViewer?.(ws.data.profileId) ?? true;
      if (!alive) {
        ws.close(1000, "Session ended");
        return;
      }
      const rttMs = ws.data.frames.ack(Date.now(), (bytes) => send(ws,bytes));
      if (rttMs !== undefined) browserExt.reportTakeoverViewerRtt?.(ws.data.profileId, rttMs);
    },
    close: (ws: LocalTakeoverWsSocket) => {
      stopVideo(ws);
      ws.data.frames.clear();
      ws.data.unsub?.();
      ws.data.unsub = null;
    },
  };
}

export function createRelayTakeoverStreamBridge(store: IStateStore, browser: IBrowserRuntime) {
  const browserExt = browser as BrowserWithTakeoverStream;
  return {
    subscribeTakeoverStream: (
      profileId: string,
      onPacket: (packet: Uint8Array) => void,
      onClose?: () => void,
    ) => {
      if (!browserExt.subscribeTakeoverFrames) {
        onClose?.();
        return () => {};
      }
      try {
        return browserExt.subscribeTakeoverFrames(
          profileId,
          (snap) => {
            onPacket(snapshotToStreamPacket(snap));
          },
          { source: "relay", onClose },
        );
      } catch {
        onClose?.();
        return () => {};
      }
    },
    onTakeoverViewerRtt: (profileId: string, rttMs: number) => {
      browserExt.touchTakeoverViewer?.(profileId);
      browserExt.reportTakeoverViewerRtt?.(profileId, rttMs);
    },
    onTakeoverViewerCount: (
      profileId: string,
      count: number,
      options?: { pushIfUnchanged?: boolean },
    ) => {
      browserExt.setRelayTakeoverViewerCount?.(profileId, count, options);
    },
    onTakeoverWsInput: (
      profileId: string,
      event: RelayTakeoverMotionEvent,
      ownership: { lockId?: string; sessionId?: string },
    ) => {
      if (!browser.sendTakeoverInput || store.getSettings().paused) return;
      const profile = store.getProfile(profileId);
      if (!profile || profile.isProtected) return;
      const inputEvent =
        event.type === "move" ? { ...event, buttons: event.buttons ?? 0 } : event;
      void browser
        .sendTakeoverInput(profileId, inputEvent, {
          ...(ownership.lockId ? { lockId: ownership.lockId } : {}),
          ...(ownership.sessionId ? { sessionId: ownership.sessionId } : {}),
        })
        .catch(() => {});
    },
  };
}
