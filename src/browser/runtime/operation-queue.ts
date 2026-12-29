import { HansonError } from "../../contracts";
import { assertRequestNotAborted, getActiveRequestSignal, mcpRequestSignal } from "../../core/recovery";

type Phase = "queue_wait" | "attach_guard" | "dom_probe" | "cdp_focus" | "execute";
const phases = new WeakMap<AbortSignal, { phase: Phase; started: number }>();

export function markOperationPhase(phase: Phase): void {
  const signal = getActiveRequestSignal();
  if (signal && phases.has(signal)) phases.set(signal, { phase, started: performance.now() });
}

type Ticket = { owner: string; tab?: string; ready: () => void; running: boolean };

/** An implicit (active-tab) target conflicts with every explicit target for that client. */
export class OperationQueue {
  readonly active = new Map<string, Promise<unknown>>();
  private readonly tickets = new Set<Ticket>();

  private dispatch() {
    const earlier = new Map<string, Set<string | undefined>>();
    for (const ticket of this.tickets) {
      const { owner, tab } = ticket;
      const tabs = earlier.get(owner) ?? new Set();
      if (!ticket.running && (!tabs.size || (tab && !tabs.has(tab) && !tabs.has(undefined)))) {
        ticket.running = true;
        ticket.ready();
      }
      tabs.add(tab);
      earlier.set(owner, tabs);
    }
  }

  /** Never race the lock lifetime against the caller's deadline. Remove cancelled waiters immediately. */
  async run<T>(owner: string, operation: () => Promise<T>, tab?: string): Promise<T> {
    assertRequestNotAborted();
    const signal = getActiveRequestSignal();
    const key = tab ? owner + ":" + tab : owner;
    let wake!: () => void;
    let release!: () => void;
    const completion = new Promise<void>(resolve => { release = resolve; });
    const turn = new Promise<void>(resolve => { wake = resolve; });
    const ticket: Ticket = {
      owner, tab, running: false,
      ready: () => { this.active.set(key, completion); wake(); },
    };
    markOperationPhase("queue_wait");
    this.tickets.add(ticket);
    this.dispatch();
    try {
      if (!ticket.running) {
        signal?.addEventListener("abort", wake, { once: true });
        await turn;
        signal?.removeEventListener("abort", wake);
      }
      assertRequestNotAborted();
      markOperationPhase("execute");
      return await operation();
    } finally {
      this.tickets.delete(ticket);
      if (this.active.get(key) === completion) this.active.delete(key);
      release();
      this.dispatch();
    }
  }
}

/** Return promptly to disconnected clients while Chromium finishes any in-flight command. */
export async function withOperationDeadline<T>(timeoutMs: number, operation: () => Promise<T>): Promise<T> {
  assertRequestNotAborted();
  const parent = getActiveRequestSignal();
  const controller = new AbortController();
  const abort = () => controller.abort(new HansonError("REQUEST_ABORTED", "Request was aborted by the client.", { retryable: false }));
  parent?.addEventListener("abort", abort, { once: true });
  phases.set(controller.signal, { phase: "execute", started: performance.now() });
  const timer = timeoutMs > 0 && Number.isFinite(timeoutMs) ? setTimeout(() => {
    const { phase, started } = phases.get(controller.signal)!;
    controller.abort(new HansonError("UNKNOWN_OUTCOME",
      "Browser operation timed out. Reconcile with read_page and read_daemon_logs before retrying.",
      { reasonCode: "CDP_OPERATION_TIMEOUT", phase, phaseMs: Math.round(performance.now() - started) }));
  }, timeoutMs) : undefined;
  timer?.unref?.();
  const { signal } = controller;
  let rejectAborted!: (reason: unknown) => void;
  const cancelled = new Promise<never>((_, reject) => { rejectAborted = reject; });
  const onAbort = () => rejectAborted(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([cancelled, mcpRequestSignal.run(signal, operation)]);
  } finally {
    clearTimeout(timer);
    phases.delete(signal);
    signal.removeEventListener("abort", onAbort);
    parent?.removeEventListener("abort", abort);
  }
}
