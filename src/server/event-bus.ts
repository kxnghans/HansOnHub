/**
 * Lightweight, bounded Server-Sent Events (SSE) notification broadcaster for the local daemon.
 * Pushes instant non-secret invalidation signals (`event: notification_update`) to connected
 * local Control Portal tabs whenever approvals, challenges, proposals, or recoveries change.
 */

export type LocalNotificationEventKind =
  | "approval"
  | "challenge"
  | "proposal"
  | "policy_proposal"
  | "setting_proposal"
  | "vault_plugin"
  | "takeover"
  | "pause"
  | "recovery"
  | "decision"
  | "status"
  | "visibility";

interface SseSubscriber {
  send: (chunk: string) => void;
  close: () => void;
}

const MAX_LOCAL_SSE_SUBSCRIBERS = 16;
const KEEPALIVE_INTERVAL_MS = 25_000;

export class LocalNotificationEventBus {
  private readonly subscribers = new Set<SseSubscriber>();
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  public publish(kind: LocalNotificationEventKind): void {
    if (this.closed || this.subscribers.size === 0) {
      return;
    }
    const payload = JSON.stringify({ kind, ts: Date.now() });
    const frame = `event: notification_update\ndata: ${payload}\n\n`;
    for (const sub of [...this.subscribers]) {
      try {
        sub.send(frame);
      } catch {
        this.subscribers.delete(sub);
      }
    }
  }

  public createEventStreamResponse(signal?: AbortSignal): Response {
    if (this.closed) {
      return new Response("Event stream closed\n", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    // Evict the oldest subscriber if we hit the bounded cap so hung tabs never leak memory.
    while (this.subscribers.size >= MAX_LOCAL_SSE_SUBSCRIBERS) {
      const oldest = this.subscribers.values().next().value;
      if (!oldest) break;
      this.subscribers.delete(oldest);
      try {
        oldest.close();
      } catch {
        // Ignore already-closed subscriber.
      }
    }

    const encoder = new TextEncoder();
    let subscriber: SseSubscriber | null = null;
    let onAbort: (() => void) | null = null;

    const cleanup = () => {
      if (onAbort && signal) {
        signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
      if (subscriber) {
        this.subscribers.delete(subscriber);
        subscriber = null;
      }
      if (this.subscribers.size === 0 && this.keepaliveTimer !== null) {
        clearInterval(this.keepaliveTimer);
        this.keepaliveTimer = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        subscriber = {
          send: (chunk: string) => {
            controller.enqueue(encoder.encode(chunk));
          },
          close: () => {
            cleanup();
            try {
              controller.close();
            } catch {
              // Already closed.
            }
          },
        };
        this.subscribers.add(subscriber);
        this.ensureKeepalive();
        // Initial retry hint + comment so EventSource transitions to OPEN immediately.
        controller.enqueue(encoder.encode("retry: 2000\n: connected\n\n"));

        if (signal) {
          if (signal.aborted) {
            subscriber.close();
            return;
          }
          onAbort = () => subscriber?.close();
          signal.addEventListener("abort", onAbort, { once: true });
        }
      },
      cancel: () => {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      },
    });
  }

  public subscriberCount(): number {
    return this.subscribers.size;
  }

  public closeAll(): void {
    this.closed = true;
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    for (const sub of [...this.subscribers]) {
      try {
        sub.close();
      } catch {
        // Ignore already-closed subscriber.
      }
    }
    this.subscribers.clear();
  }

  private ensureKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      return;
    }
    this.keepaliveTimer = setInterval(() => {
      if (this.subscribers.size === 0) {
        if (this.keepaliveTimer !== null) {
          clearInterval(this.keepaliveTimer);
          this.keepaliveTimer = null;
        }
        return;
      }
      for (const sub of [...this.subscribers]) {
        try {
          sub.send(": keepalive\n\n");
        } catch {
          this.subscribers.delete(sub);
        }
      }
    }, KEEPALIVE_INTERVAL_MS);
    this.keepaliveTimer.unref?.();
  }
}
