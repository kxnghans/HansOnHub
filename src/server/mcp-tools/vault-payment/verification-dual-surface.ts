import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { IBrowserRuntime } from "../../../contracts/index.ts";
import { elicitVerificationChoice } from "../../verification-elicitation";

export interface DualSurfaceOutcome {
  resolution: "approved" | "dismissed" | "expired" | "pending";
  resolvedBySurface?: "chat" | "portal";
}

export const DUAL_SURFACE_WAIT_MS = 30_000;

/**
 * Publish a non-sensitive verification to chat while its Portal card is live. The registry's
 * atomic `resolveDualSurface` settles whichever answer arrives first; the loser is withdrawn
 * (chat prompt aborted, or Portal card retired by the registry). A retry never re-applies an answer.
 */
export async function awaitDualSurfaceAnswer(params: {
  session: McpServer["server"];
  browser: Pick<IBrowserRuntime, "respondAuthChallenge" | "getAuthChallengeResolution">;
  clientId: string;
  profileId: string;
  challengeId: string;
  kind: "phone_push" | "qr_link" | "qr_opaque";
  origin: string;
  signal: AbortSignal;
  waitMs?: number;
  pollMs?: number;
}): Promise<DualSurfaceOutcome> {
  const { browser, challengeId } = params;
  const waitMs = params.waitMs ?? DUAL_SURFACE_WAIT_MS;
  const settled = (): DualSurfaceOutcome | null => {
    const meta = browser.getAuthChallengeResolution?.(challengeId);
    if (!meta) return null;
    const resolvedBySurface = meta.resolvedBySurface;
    const base = resolvedBySurface ? { resolvedBySurface } : {};
    if (meta.state === "consumed" || meta.state === "approved") return { resolution: "approved", ...base };
    if (meta.state === "expired") return { resolution: "expired" };
    return { resolution: "dismissed", ...base };
  };
  const early = settled();
  if (early) return early;

  const local = new AbortController();
  const relay = () => local.abort();
  params.signal.addEventListener("abort", relay, { once: true });
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sleep = (ms: number, value: DualSurfaceOutcome) =>
    new Promise<DualSurfaceOutcome>((resolve) => {
      const timer = setTimeout(() => resolve(value), ms);
      timers.add(timer);
    });
  const portal = new Promise<DualSurfaceOutcome>((resolve) => {
    const tick = () => {
      const done = settled();
      if (done) return resolve(done);
      if (local.signal.aborted) return resolve({ resolution: "pending" });
      timers.add(setTimeout(tick, params.pollMs ?? 500));
    };
    tick();
  });
  const chat = elicitVerificationChoice(
    params.session,
    { kind: params.kind, origin: params.origin, profileId: params.profileId },
    params.clientId,
    local.signal,
    waitMs,
  ).then(async (choice): Promise<DualSurfaceOutcome> => {
    if (!choice || !browser.respondAuthChallenge) return { resolution: "pending" };
    try {
      await browser.respondAuthChallenge(challengeId, {
        action: choice,
        resolvedBySurface: "chat",
        expectedClientId: params.clientId,
      });
    } catch {
      // Transient chat submission failure leaves the Portal card live.
      return { resolution: "pending" };
    }
    // Re-read so a Portal answer that won the race is reported, not overwritten.
    return settled() ?? { resolution: "pending" };
  });
  try {
    return await Promise.race([portal, chat, sleep(waitMs, { resolution: "pending" })]);
  } finally {
    local.abort();
    params.signal.removeEventListener("abort", relay);
    for (const timer of timers) clearTimeout(timer);
  }
}
