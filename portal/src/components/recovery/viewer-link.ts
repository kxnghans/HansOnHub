import type { TakeoverCallResult, TakeoverInputEvent } from "../../types";

export function readStreamTicket(result: TakeoverCallResult, seq: number) {
  if (!result || !("streamTicket" in result) || !result.streamTicket || !result.streamPath) return null;
  return {
    ticket: result.streamTicket, path: result.streamPath, seq,
    input: result.wsInput === true, probe: result.wsProbe === true,
  };
}

export type StreamTicket = NonNullable<ReturnType<typeof readStreamTicket>>;

// The viewer and its WS endpoint use a single outstanding ordered echo. Never
// infer a dead socket from missing frames alone: a quiet page sends nothing.
export function createViewerLink(ws: WebSocket, ticket: StreamTicket, drop: (reason: string) => void) {
  let pending: { promise: Promise<void>; finish: () => void } | null = null;
  let activityTimer: number | undefined;
  let motionSent = false;
  let motionInProbe = false;
  let disposed = false;

  function received() {
    if (activityTimer !== undefined) window.clearTimeout(activityTimer);
    activityTimer = undefined;
  }

  function probe() {
    if (disposed || !ticket.probe) return;
    if (pending) return pending.promise;
    received();
    motionInProbe = motionSent;
    motionSent = false;
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    const timer = window.setTimeout(() => drop("Viewer probe timed out"), 3000);
    pending = { promise, finish() {
      window.clearTimeout(timer);
      pending = null;
      motionInProbe = false;
      resolve();
    } };
    try { ws.send("ping"); } catch { drop("Viewer probe failed"); }
    return promise;
  }

  function activity() {
    if (!disposed && ticket.probe && !pending && activityTimer === undefined) {
      activityTimer = window.setTimeout(() => void probe(), 1200);
    }
  }

  return {
    activity,
    probe,
    received,
    pong() { pending?.finish(); },
    async beforeCommand() {
      // A pong confirms earlier motion reached the WS endpoint before the
      // subsequent HTTP request. Motion sent during an older probe needs its own echo.
      if ((!motionSent && !motionInProbe) || !ticket.probe) return;
      if (pending) await pending.promise;
      if (motionSent) await probe();
    },
    sendMotion(event: Extract<TakeoverInputEvent, { type: "move" | "scroll" }>, sessionId: string, lockId?: string) {
      if (disposed || !ticket.input || ws.readyState !== WebSocket.OPEN) return false;
      if (ws.bufferedAmount > 16_384) {
        drop("Viewer input stalled");
        return false;
      }
      try {
        ws.send(JSON.stringify({ type: "input", lockId, sessionId, event }));
        // Hover-only pointer moves (buttons === 0) never need a ping/pong ordering barrier
        // before clicks because mouse_down/click always emits mouseMoved(x, y) first on the host.
        // Scrolls and active drags (buttons > 0) keep strict ordered echo protection.
        if (event.type === "scroll" || (event.buttons ?? 0) > 0) {
          motionSent = true;
        }
        activity();
        return true;
      } catch {
        drop("Viewer input failed");
        return false;
      }
    },
    dispose() {
      disposed = true;
      received();
      pending?.finish();
    },
  };
}

export type ViewerLink = ReturnType<typeof createViewerLink>;
