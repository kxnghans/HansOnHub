import {
  RelayPayloadTooLargeError,
  decodeBinaryRelayFrame,
  filterResponseHeaders,
  isStringRecord,
  parseTakeoverError,
  peekBinaryRelayHeader,
} from "../protocol";
import type {
  PendingRelayRequest,
  PendingTakeoverRequest,
  RelayDurableSocket,
} from "./types";

export interface BinaryFrameHandlerDeps {
  pending: Map<string, PendingRelayRequest>;
  pendingTakeover: Map<string, PendingTakeoverRequest>;
  now: () => number;
  getMaxBodyBytes: (ws: RelayDurableSocket) => number;
  fanOutTakeoverFramePush: (profileId: string, packet: ArrayBuffer) => void;
}

export async function handleBinaryRelayMessage(
  deps: BinaryFrameHandlerDeps,
  ws: RelayDurableSocket,
  message: ArrayBuffer,
  socketGeneration: number
): Promise<void> {
  const peeked = peekBinaryRelayHeader(message);
  if (!peeked) return;
  const peekType = peeked.type;
  if (
    peekType === "takeover_frame_push" &&
    typeof peeked.profileId === "string" &&
    peeked.profileId.length > 0 &&
    peeked.profileId.length <= 128
  ) {
    // Zero-copy pass-through of pre-framed binary JPEG/WebP push packet to ready viewers.
    deps.fanOutTakeoverFramePush(peeked.profileId, message);
    return;
  }
  const peekId =
    typeof peeked.id === "string" && peeked.id.length > 0 && peeked.id.length <= 128 ? peeked.id : null;
  if (!peekId) return;

  const matchedMcp = peekType === "mcp_response" ? deps.pending.get(peekId) : undefined;
  const matchedTakeover = peekType === "takeover_response" ? deps.pendingTakeover.get(peekId) : undefined;
  // Ignore unsolicited and stale frames before allocating a decompression stream.
  // The pending request is checked again after the asynchronous decode below.
  const matched = matchedMcp ?? matchedTakeover;
  if (!matched || matched.socket !== ws || matched.connectionGeneration !== socketGeneration) return;
  const effectiveMaxBodyBytes = matchedMcp?.maxBodyBytes ?? deps.getMaxBodyBytes(ws);

  let decoded: Awaited<ReturnType<typeof decodeBinaryRelayFrame>>;
  try {
    decoded = await decodeBinaryRelayFrame(message, effectiveMaxBodyBytes);
  } catch (err) {
    if (
      matchedMcp &&
      matchedMcp.socket === ws &&
      matchedMcp.connectionGeneration === socketGeneration &&
      deps.pending.get(peekId) === matchedMcp &&
      err instanceof RelayPayloadTooLargeError
    ) {
      clearTimeout(matchedMcp.timer);
      deps.pending.delete(peekId);
      matchedMcp.reject(err);
    } else if (
      matchedTakeover &&
      matchedTakeover.socket === ws &&
      matchedTakeover.connectionGeneration === socketGeneration &&
      deps.pendingTakeover.get(peekId) === matchedTakeover &&
      err instanceof RelayPayloadTooLargeError
    ) {
      clearTimeout(matchedTakeover.timer);
      deps.pendingTakeover.delete(peekId);
      matchedTakeover.reject(err);
    }
    return;
  }
  if (!decoded) return;
  const { header, body } = decoded;
  const frameType = header.type;
  const id = typeof header.id === "string" && header.id.length > 0 && header.id.length <= 128 ? header.id : null;
  const status =
    typeof header.status === "number" && Number.isInteger(header.status) && header.status >= 100 && header.status <= 599
      ? header.status
      : null;
  if (!id || status === null) return;

  if (frameType === "mcp_response") {
    const pendingEntry = deps.pending.get(id);
    if (!pendingEntry || pendingEntry.socket !== ws || pendingEntry.connectionGeneration !== socketGeneration) {
      return;
    }
    if (deps.now() > pendingEntry.deadlineMs) return;
    if (!isStringRecord(header.headers)) return;
    clearTimeout(pendingEntry.timer);
    deps.pending.delete(id);
    pendingEntry.resolve({
      type: "mcp_response",
      id,
      status,
      headers: filterResponseHeaders(header.headers),
      bodyBase64: "",
      rawBodyBytes: body,
    });
    return;
  }

  if (frameType === "takeover_response" && typeof header.ok === "boolean") {
    const pendingEntry = deps.pendingTakeover.get(id);
    if (!pendingEntry || pendingEntry.socket !== ws || pendingEntry.connectionGeneration !== socketGeneration) {
      return;
    }
    if (deps.now() > pendingEntry.deadlineMs) return;
    let data: unknown;
    if (body.byteLength > 0) {
      try {
        data = JSON.parse(new TextDecoder().decode(body));
      } catch {
        return;
      }
    }
    const errObj = parseTakeoverError(header.error);
    clearTimeout(pendingEntry.timer);
    deps.pendingTakeover.delete(id);
    pendingEntry.resolve({
      type: "takeover_response",
      id,
      status,
      ok: header.ok,
      ...(data !== undefined ? { data } : {}),
      ...(errObj ? { error: errObj } : {}),
    });
  }
}
