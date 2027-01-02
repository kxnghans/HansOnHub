import { receiveDirectVideo } from "./direct-video";
import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import {
  decodeTakeoverStreamPacket,
  type BrowserPermissionPrompt,
  type TakeoverDialogPrompt,
} from "@hansonhub/contracts/relay-protocol";
import type {
  PortalAdapter,
  TakeoverAgentAction,
  TakeoverBandwidthProfile,
  TakeoverBarrierClassification,
  TakeoverFrameSnapshot,
  TakeoverMode,
  TakeoverOpenPageSummary,
} from "../../types";
import { createViewerLink, readStreamTicket, type StreamTicket, type ViewerLink } from "./viewer-link";
import type { createPreviewPainter } from "../preview-painter";
import {
  classifyTakeoverFailure,
  extractFrame,
  extractResponseLockId,
  extractUnchangedMetadata,
  isUnchangedFrameResponse,
  mergeUnchangedFrameMetadata,
  samePreviewMetadata,
  type createFrameRevisionGate,
  type TakeoverConnectionState,
} from "./protocol";

export interface UseTakeoverStreamOptions {
  open: boolean;
  takeover: boolean;
  activeProfileId: string;
  activeNodeId: string | undefined;
  adapter: PortalAdapter;
  painter: ReturnType<typeof createPreviewPainter>;
  streamTicketState: StreamTicket | null;
  setStreamTicketState: Dispatch<SetStateAction<StreamTicket | null>>;
  viewerSessionId: string;
  viewerLinkRef: MutableRefObject<ViewerLink | null>;
  takeoverSessionSeqRef: MutableRefObject<number>;
  viewportRevRef: MutableRefObject<number>;
  streamModeRef: MutableRefObject<TakeoverMode>;
  controlGenerationRef: MutableRefObject<number>;
  onControlTransferred: () => void;
  switchingRef: MutableRefObject<boolean>;
  switchingFrame: MutableRefObject<{ snap: TakeoverFrameSnapshot; image: Blob } | null>;
  inputInFlightCountRef: MutableRefObject<number>;
  frameGateRef: MutableRefObject<ReturnType<typeof createFrameRevisionGate>>;
  lastFrameHashRef: MutableRefObject<string | undefined>;
  lockIdRef: MutableRefObject<string | undefined>;
  streamWsRef: MutableRefObject<WebSocket | null>;
  streamWsActiveRef: MutableRefObject<boolean>;
  frameKickRef: MutableRefObject<(() => void) | null>;
  applyFrameIfFresh: (
    snap: TakeoverFrameSnapshot | null,
    reqSeq: number,
    sessionSeq: number,
    viewportRev: number,
    modeImage?: Blob | "response",
  ) => boolean;
  handleTerminalFailure: (kind: "expired" | "disconnected") => void;
  setBandwidthProfile: Dispatch<SetStateAction<TakeoverBandwidthProfile>>;
  setFrame: Dispatch<SetStateAction<TakeoverFrameSnapshot | null>>;
  setConnState: Dispatch<SetStateAction<TakeoverConnectionState>>;
  setStageTransitioning: Dispatch<SetStateAction<boolean>>;
  setStatusNote?: Dispatch<SetStateAction<string>>;
}

export function useTakeoverStream({
  open,
  takeover,
  activeProfileId,
  activeNodeId,
  adapter,
  painter,
  streamTicketState,
  setStreamTicketState,
  viewerSessionId,
  viewerLinkRef,
  takeoverSessionSeqRef,
  viewportRevRef,
  streamModeRef,
  controlGenerationRef,
  onControlTransferred,
  switchingRef,
  switchingFrame,
  inputInFlightCountRef,
  frameGateRef,
  lastFrameHashRef,
  lockIdRef,
  streamWsRef,
  streamWsActiveRef,
  frameKickRef,
  applyFrameIfFresh,
  handleTerminalFailure,
  setBandwidthProfile,
  setFrame,
  setConnState,
  setStageTransitioning,
  setStatusNote,
}: UseTakeoverStreamOptions): void {
  // Request a fresh single-use ticket on a fallback read. No extra HTTP loop,
  // repeated start, or extension of the host's operator idle timeout.
  const retry = useRef({ attempts: 0, due: Infinity });
  const frameRequest = useRef<AbortController | null>(null);
  // Adaptive frame polling: fast smooth cadence when frames change / in watch mode, gentle backoff when idle.
  useEffect(() => {
    if (!open || !takeover || !activeProfileId || !adapter.takeover) return;
    const sessionSeq = takeoverSessionSeqRef.current;
    retry.current = { attempts: 0, due: Infinity };
    let cancelled = false;
    const unavailable = () => document.hidden || window.navigator.onLine === false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let unchangedStreak = 0;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const nextDelayMs = () => {
      const isLocal = adapter.mode === "local";
      const isWatch = streamModeRef.current === "watch";
      const fastBase = isWatch ? (isLocal ? 360 : 540) : (isLocal ? 460 : 680);
      if (unchangedStreak === 0) return fastBase;
      if (unchangedStreak <= 2) return Math.round(fastBase * 1.45);
      return isLocal ? 1000 : 1350;
    };

    const scheduleNext = (delayOverride?: number) => {
      clearTimer();
      if (cancelled || streamWsActiveRef.current || unavailable() || takeoverSessionSeqRef.current !== sessionSeq) return;
      timer = window.setTimeout(() => {
        timer = null;
        void poll();
      }, delayOverride ?? nextDelayMs());
    };

    const poll = async () => {
      if (
        cancelled ||
        inFlight ||
        streamWsActiveRef.current ||
        switchingRef.current || (inputInFlightCountRef.current > 0 && Date.now() < retry.current.due) ||
        unavailable() ||
        !adapter.takeover
      ) {
        if (!cancelled && !unavailable() && !streamWsActiveRef.current) scheduleNext(300);
        return;
      }
      inFlight = true;
      const viewportRev = viewportRevRef.current;
      const reqSeq = frameGateRef.current.next();
      const controller = new AbortController();
      frameRequest.current = controller;
      const deadline = window.setTimeout(() => controller.abort(), 8000);
      try {
        const lockId = lockIdRef.current;
        const renewStream = !!lockId && !streamWsRef.current && Date.now() >= retry.current.due;
        const res = await adapter.takeover(activeProfileId, "frame", {
          nodeId: activeNodeId,
          signal: controller.signal,
          ...(lastFrameHashRef.current ? { ifNoneMatch: lastFrameHashRef.current } : {}),
          ...(lockId ? { renewStream, lockId, sessionId: viewerSessionId } : {}),
        });
        if (cancelled || streamWsActiveRef.current || takeoverSessionSeqRef.current !== sessionSeq || unavailable()) return;
        // A mode RPC can rotate the lock while this HTTP poll is in flight.
        if (switchingRef.current || viewportRevRef.current !== viewportRev || lockId !== lockIdRef.current) {
          scheduleNext(200);
          return;
        }
        const responseLock = extractResponseLockId(res);
        if (responseLock && lockIdRef.current && responseLock !== lockIdRef.current) {
          handleTerminalFailure("disconnected");
          return;
        }
        if (streamModeRef.current === "control" &&
            lockId && responseLock === lockId && res && "mode" in res && res.mode === "watch") onControlTransferred();
        if (renewStream) {
          retry.current.due = Infinity;
          const ticket = readStreamTicket(res, sessionSeq);
          if (ticket) setStreamTicketState(ticket);
        }
        if (consecutiveFailures > 0) setStatusNote?.("");
        consecutiveFailures = 0;
        if (isUnchangedFrameResponse(res)) {
          if (!frameGateRef.current.accept(reqSeq)) {
            scheduleNext();
            return;
          }
          const meta = extractUnchangedMetadata(res);
          if (meta?.mode && meta.mode !== streamModeRef.current) { scheduleNext(); return; }
          if (meta?.frameHash) {
            lastFrameHashRef.current = meta.frameHash;
          }

          if (meta?.bandwidthProfile) setBandwidthProfile(meta.bandwidthProfile);
          if (meta) {
            setFrame((prev) => (prev ? mergeUnchangedFrameMetadata(prev, meta) : prev));
          }
          unchangedStreak = meta?.agentAction ? 0 : Math.min(6, unchangedStreak + 1);
          setConnState("connected");
          scheduleNext();
          return;
        }
        const snap = extractFrame(res);
        if (snap) {
          unchangedStreak = 0;
          applyFrameIfFresh(snap, reqSeq, sessionSeq, viewportRev);
        }
        scheduleNext();
      } catch (err) {
        if (cancelled || streamWsActiveRef.current || unavailable() || takeoverSessionSeqRef.current !== sessionSeq) return;
        if (switchingRef.current || viewportRevRef.current !== viewportRev) {
          scheduleNext(300);
          return;
        }
        const failure = classifyTakeoverFailure(err);
        if (failure === "expired" || failure === "disconnected") {
          handleTerminalFailure(failure);
          return;
        }
        consecutiveFailures += 1;
        const maxRetries = failure === "reconnecting" ? 6 : 3;
        if (consecutiveFailures >= maxRetries) {
          handleTerminalFailure("disconnected");
          return;
        }
        if (failure === "reconnecting") {
          setStatusNote?.("Reconnecting…");
          scheduleNext(consecutiveFailures <= 2 ? 1200 : 1800);
          return;
        }
        scheduleNext(1000);
      } finally {
        window.clearTimeout(deadline);
        if (frameRequest.current === controller) frameRequest.current = null;
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      clearTimer();
      if (unavailable()) {
        frameRequest.current?.abort();
      } else if (!streamWsActiveRef.current) {
        unchangedStreak = 0;
        consecutiveFailures = 0;
        if (retry.current.attempts > 0) retry.current = { attempts: 0, due: 0 };
        void poll();
      }
    };
    scheduleNext(adapter.mode === "local" ? 320 : 500);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onVisibilityChange);
    window.addEventListener("offline", onVisibilityChange);
    frameKickRef.current = () => {
      unchangedStreak = 0;
      clearTimer();
      void poll();
    };
    return () => {
      cancelled = true;
      frameKickRef.current = null;
      clearTimer();
      frameRequest.current?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onVisibilityChange);
      window.removeEventListener("offline", onVisibilityChange);
    };
  }, [open, takeover, activeProfileId, activeNodeId, adapter, applyFrameIfFresh, handleTerminalFailure]);

  // Unified zero-base64 binary WebSocket push stream (local, Tailscale, Cloudflare Relay).
  // Automatically falls back to adaptive HTTP polling above if WS is unavailable or drops.
  useEffect(() => {
    if (
      !open ||
      !takeover ||
      !streamTicketState ||
      !adapter.resolveTakeoverStreamUrl ||
      typeof WebSocket === "undefined"
    ) {
      return;
    }
    const { ticket, path, seq } = streamTicketState;
    if (takeoverSessionSeqRef.current !== seq) return;
    if (window.navigator.onLine === false || document.hidden) {
      retry.current.due = 0;
      return;
    }
    const wsUrl = adapter.resolveTakeoverStreamUrl(path, ticket);
    if (!wsUrl) return;
    try {
      const parsedWs = new URL(wsUrl);
      if (parsedWs.protocol !== "ws:" && parsedWs.protocol !== "wss:") return;
    } catch {
      return;
    }

    let closed = false;
    let video:ReturnType<typeof receiveDirectVideo>;
    let firstFrameSeen = false;
    let connectedAt = 0;
    let firstFrameTimer: number | null = null;
    let lastMetadata: TakeoverFrameSnapshot | null = null;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
    } catch {
      return;
    }
    streamWsRef.current = ws;

    const clearTimers = () => {
      if (firstFrameTimer !== null) {
        window.clearTimeout(firstFrameTimer);
        firstFrameTimer = null;
      }
    };

    const fallbackToHttp = (reason: string) => {
      if (closed) return;
      closed = true;
      clearTimers();
      video?.close();
      link.dispose();
      if (streamWsRef.current !== ws) return;
      viewerLinkRef.current = null;
      streamWsActiveRef.current = false;
      streamWsRef.current = null;
      try {
        ws.close(1000, reason);
      } catch {
        // Ignore already-closed WebSocket.
      }
      if (takeoverSessionSeqRef.current === seq) {
        const state = retry.current;
        if (connectedAt && Date.now() - connectedAt > 10_000) state.attempts = 0;
        const delay = [0, 1500, 4000, 10_000, 30_000][state.attempts++];
        state.due = delay === undefined ? Infinity : Date.now() + delay;
        frameKickRef.current?.();
      }
    };
    const link = createViewerLink(ws, streamTicketState, fallbackToHttp);
    const onOffline = () => fallbackToHttp("Network offline");
    const probeViewer = () => {
      if (!closed && !document.hidden && firstFrameSeen) void link.probe();
    };
    const connection = (window.navigator as Navigator & { connection?: EventTarget }).connection;
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", probeViewer);
    connection?.addEventListener("change", probeViewer);

    let deferredAcks = 0;
    const acknowledge = () => {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send('{"type":"ack"}');
      } catch {
        fallbackToHttp("ACK failed");
      }
    };
    const resumeViewer = () => {
      if (closed || document.hidden) return;
      probeViewer();
      while (deferredAcks > 0) {
        deferredAcks--;
        acknowledge();
      }
    };
    document.addEventListener("visibilitychange", resumeViewer);

    // A half-open TCP handshake may never produce an open or close event.
    firstFrameTimer = window.setTimeout(() => fallbackToHttp("Upgrade timeout"), 6000);
    ws.onopen = () => {
      clearTimers();
      if (closed || takeoverSessionSeqRef.current !== seq) {
        ws.close(1000, "Stale session");
        return;
      }
      if (path.startsWith("/api/profiles/") && new URLSearchParams(window.location.search).get("transport") === "webrtc") {
        try {
          video = receiveDirectVideo(text => ws.send(text), source => {
            if (closed || streamWsRef.current !== ws || switchingRef.current || takeoverSessionSeqRef.current !== seq) return;
            painter.video(source);
            setStageTransitioning(false);
          });
        } catch { /* Continue using WebSocket images. */ }
      }
      // Keep HTTP fallback armed until the first valid WS binary frame arrives.
      firstFrameTimer = window.setTimeout(() => {
        if (!firstFrameSeen) {
          fallbackToHttp("First frame timeout");
        }
      }, 4_000);
    };

    ws.onmessage = (evt) => {
      if (closed || streamWsRef.current !== ws || takeoverSessionSeqRef.current !== seq) return;
      if (evt.data === "pong" && streamTicketState.probe) {
        link.pong();
        return;
      }
      if (video && typeof evt.data === "string") { void video.signal(evt.data); return; }
      if (!(evt.data instanceof ArrayBuffer)) {
        fallbackToHttp("Unexpected frame type");
        return;
      }
      const decoded = decodeTakeoverStreamPacket(evt.data);
      if (!decoded || decoded.header.type !== "takeover_frame_push") {
        fallbackToHttp("Frame decode error");
        return;
      }
      if ((decoded.header.profileId && decoded.header.profileId !== activeProfileId) ||
          (decoded.header.lockId && lockIdRef.current && decoded.header.lockId !== lockIdRef.current)) {
        fallbackToHttp("Stale stream");
        return;
      }
      link.received();
      if (!firstFrameSeen) {
        firstFrameSeen = true;
        connectedAt = Date.now();
        viewerLinkRef.current = link;
        frameRequest.current?.abort();
        if (firstFrameTimer !== null) {
          window.clearTimeout(firstFrameTimer);
          firstFrameTimer = null;
        }
        streamWsActiveRef.current = true;
      }
      const hdr = decoded.header;
      video?.metadata(hdr.frameHash);
      const mimeType: "image/jpeg" | "image/webp" = hdr.mimeType === "image/webp" ? "image/webp" : "image/jpeg";
      // A visible viewer can acknowledge immediately. Withhold credits
      // while backgrounded so a hidden tab doesn't consume a live stream.
      if (document.hidden) deferredAcks++;
      else acknowledge();
      if (closed) return;
      // Only an explicit RPC can grant input. A newer generation revokes it even on a quiet page.
      if (!switchingRef.current && typeof hdr.controlGeneration === "number") {
        if (hdr.controlGeneration < controlGenerationRef.current) return;
        if (streamModeRef.current === "control" && controlGenerationRef.current &&
            hdr.controlGeneration > controlGenerationRef.current) onControlTransferred();
        controlGenerationRef.current = hdr.controlGeneration;
        hdr.mode = streamModeRef.current;
        hdr.suspendedAgents = hdr.mode === "control";
      }
      if (!switchingRef.current && hdr.mode && hdr.mode !== streamModeRef.current) return;
      const nextSnap: TakeoverFrameSnapshot = {
        profileId: typeof hdr.profileId === "string" ? hdr.profileId : activeProfileId,
        mimeType,
        base64: "",
        width: typeof hdr.width === "number" ? hdr.width : 1280,
        height: typeof hdr.height === "number" ? hdr.height : 800,
        url: typeof hdr.url === "string" ? hdr.url : "",
        origin: typeof hdr.origin === "string" ? hdr.origin : null,
        title: typeof hdr.title === "string" ? hdr.title : "",
        timestamp: typeof hdr.timestamp === "string" ? hdr.timestamp : new Date().toISOString(),
        hasVaultEntry: hdr.hasVaultEntry === true,
        ...(typeof hdr.frameHash === "string" ? { frameHash: hdr.frameHash } : {}),
        ...(typeof hdr.frameRevision === "number" ? { frameRevision: hdr.frameRevision } : {}),
        ...(hdr.mode === "watch" || hdr.mode === "control" ? { mode: hdr.mode } : {}),
        ...(typeof hdr.suspendedAgents === "boolean" ? { suspendedAgents: hdr.suspendedAgents } : {}),
        ...(hdr.bandwidthProfile === "high" ||
        hdr.bandwidthProfile === "balanced" ||
        hdr.bandwidthProfile === "low" ||
        hdr.bandwidthProfile === "cellular"
          ? { bandwidthProfile: hdr.bandwidthProfile }
          : {}),
        ...(typeof hdr.lockId === "string" ? { lockId: hdr.lockId } : {}),
        ...(typeof hdr.lockExpiresAt === "string" ? { lockExpiresAt: hdr.lockExpiresAt } : {}),
        ...(hdr.agentAction !== undefined ? { agentAction: hdr.agentAction as TakeoverAgentAction | null } : {}),
        ...(typeof hdr.viewerCount === "number" &&
        Number.isInteger(hdr.viewerCount) &&
        hdr.viewerCount >= 0 &&
        hdr.viewerCount <= 64
          ? { viewerCount: hdr.viewerCount }
          : {}),
        ...(hdr.barrier !== undefined ? { barrier: hdr.barrier as TakeoverBarrierClassification | null } : {}),
        ...(hdr.activeInput !== undefined ? { activeInput: hdr.activeInput as TakeoverFrameSnapshot["activeInput"] } : {}),
        ...(Array.isArray(hdr.openPages) ? { openPages: hdr.openPages as TakeoverOpenPageSummary[] } : {}),
        ...(hdr.dialogPrompt !== undefined ? { dialogPrompt: hdr.dialogPrompt as TakeoverDialogPrompt | null } : {}),
        ...(hdr.permissionPrompt !== undefined
          ? { permissionPrompt: hdr.permissionPrompt as BrowserPermissionPrompt | null }
          : {}),
      };
      if (switchingRef.current) {
        // A quiet page may send its only resized frame before the mode request returns.
        if (nextSnap.mode && nextSnap.mode !== streamModeRef.current && decoded.imageBytes.byteLength) {
          switchingFrame.current = { snap: nextSnap, image: new Blob([decoded.imageBytes], { type: mimeType }) };
        }
        return;
      }
      if (decoded.imageBytes.byteLength) {
        painter.push(
          new Blob([decoded.imageBytes], { type: mimeType }),
          () => {
            if (closed) return;
            lastFrameHashRef.current = undefined;
            fallbackToHttp("Image decode failed");
          },
          () => {
            if (!closed) setStageTransitioning(false);
          },
        );
      }
      if (decoded.imageBytes.byteLength) lastFrameHashRef.current = nextSnap.frameHash;
      if (nextSnap.lockId) lockIdRef.current = nextSnap.lockId;
      if (samePreviewMetadata(lastMetadata, nextSnap)) return;
      lastMetadata = nextSnap;
      if (nextSnap.bandwidthProfile) setBandwidthProfile(nextSnap.bandwidthProfile);
      setFrame(previous => nextSnap.activeInput === undefined && previous?.url === nextSnap.url
        ? { ...nextSnap, activeInput: previous.activeInput } : nextSnap);
      setConnState("connected");
    };

    const handleDrop = () => fallbackToHttp("Stream closed");
    ws.onerror = handleDrop;
    ws.onclose = handleDrop;

    return () => {
      document.removeEventListener("visibilitychange", resumeViewer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", probeViewer);
      connection?.removeEventListener("change", probeViewer);
      video?.close();
      link.dispose();
      if (viewerLinkRef.current === link) viewerLinkRef.current = null;
      closed = true;
      clearTimers();
      streamWsActiveRef.current = false;
      if (streamWsRef.current === ws) streamWsRef.current = null;
      try {
        ws.close(1000, "Effect cleanup");
      } catch {
        // Ignore already-closed WebSocket.
      }
    };
  }, [open, takeover, streamTicketState, activeProfileId, adapter, painter]);
}
