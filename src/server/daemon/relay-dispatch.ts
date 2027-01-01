import {
  TakeoverInputEventSchema,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverUnchangedFrame,
} from "../../browser/takeover-session";
import { parseVaultRequest } from "../../browser/takeover-vault";
import {
  HansonError,
  SafeIdentifierSchema,
  type IBrowserRuntime,
} from "../../contracts/index.ts";
import type {
  RelayTakeoverDispatcher,
  RelayTakeoverDispatchMeta,
} from "../../cloud/relay-client.ts";
import type { ProfileLifecycleGate } from "../takeover-guard.ts";
import {
  checkTakeoverDispatchFreshness,
  relayTakeoverFailure,
  takeoverOptionsSchema,
  validateTakeoverOrigin,
} from "../takeover-guard.ts";
import {
  dispatchRelayOperatorAction,
  type RelayDispatchResponse,
  type RelayOperatorDeps,
} from "./relay-operator-actions.ts";

export type { RelayDispatchResponse };
type RelayDispatchFrame = Parameters<RelayTakeoverDispatcher>[0];

export interface RelayDispatchDeps extends RelayOperatorDeps {
  lifecycleGate: ProfileLifecycleGate;
  nudgeCloudSync: () => void;
  trackInFlight: <T>(fn: () => Promise<T>, options?: { countsAsActivity?: boolean }) => Promise<T>;
}

type BrowserWithFrameKey = IBrowserRuntime & {
  getTakeoverFrame?: (
    id: string,
    options?: TakeoverFrameQueryOptions,
  ) => Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
  getTakeoverPublicKeyPem?: (id: string) => string | null;
};

export function createRelayTakeoverDispatcher(deps: RelayDispatchDeps): RelayTakeoverDispatcher {
  const { store, browser, eventBus, lifecycleGate, nudgeCloudSync, trackInFlight } = deps;

  return async (
    frame: RelayDispatchFrame,
    dispatchMeta?: RelayTakeoverDispatchMeta,
  ): Promise<RelayDispatchResponse> =>
    trackInFlight(
      async () => {
        const { action, payload } = frame;
        const frameDeadlineMs = dispatchMeta?.deadlineMs ?? frame.deadlineMs;
        const checkFresh = () =>
          checkTakeoverDispatchFreshness({
            deadlineMs: frameDeadlineMs,
            isSocketCurrent: dispatchMeta?.isConnectionFresh,
          });
        const expiredResponse = (rejected: NonNullable<ReturnType<typeof checkFresh>>): RelayDispatchResponse => ({
          status: 504,
          ok: false,
          data: { outcome: rejected.outcome },
          error: { code: rejected.code, message: rejected.message },
        });
        const preCheck = checkFresh();
        if (preCheck) {
          return expiredResponse(preCheck);
        }

        const operatorResult = await dispatchRelayOperatorAction(
          deps,
          frame,
          frameDeadlineMs,
          checkFresh,
        );
        if (operatorResult !== null) {
          return operatorResult;
        }

        const id = SafeIdentifierSchema.safeParse(frame.profileId);
        const input = takeoverOptionsSchema.safeParse(payload ?? {});
        if (!id.success || !input.success) {
          return {
            status: 400,
            ok: false,
            error: { code: "VALIDATION_ERROR", message: "Invalid takeover request" },
          };
        }
        const profileId = id.data;
        const browserExt = browser as BrowserWithFrameKey;
        const ownershipOpts: { lockId?: string; sessionId?: string; force?: boolean } = {
          ...(input.data.lockId ? { lockId: input.data.lockId } : {}),
          ...(input.data.sessionId ? { sessionId: input.data.sessionId } : {}),
          ...(input.data.force !== undefined ? { force: input.data.force } : {}),
        };
        const hasOwnershipOpts =
          ownershipOpts.lockId !== undefined ||
          ownershipOpts.sessionId !== undefined ||
          ownershipOpts.force !== undefined;

        try {
          if (action === "start") {
            if (!browser.takeOver) {
              return {
                status: 503,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "Takeover unavailable" },
              };
            }
            return await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return expiredResponse(gateCheck);
              const confirm = input.data.confirm === true;
              const requestedMode = input.data.mode ?? "control";
              const origin = validateTakeoverOrigin(store, profileId, input.data.origin, "takeover");
              const priorGeneration = browser.getTakeoverSessionGeneration?.(profileId);
              const startedFrame = await browser.takeOver!(profileId, confirm, origin, {
                remote: true,
                handoffId: input.data.handoffId,
                mode: requestedMode,
                ...ownershipOpts,
                ...(input.data.bandwidthProfile ? { bandwidthProfile: input.data.bandwidthProfile } : {}),
                ...(input.data.viewport ? { viewport: input.data.viewport } : {}),
              });
              const snapshot =
                startedFrame !== undefined
                  ? startedFrame
                  : ((await browser.getTakeoverFrame?.(profileId)) ?? null);
              const publicKeyPem =
                (snapshot && typeof snapshot === "object" && "publicKeyPem" in snapshot
                  ? (snapshot as { publicKeyPem?: string }).publicKeyPem
                  : undefined) ??
                browserExt.getTakeoverPublicKeyPem?.(profileId) ??
                null;
              const frameLockId =
                snapshot &&
                typeof snapshot === "object" &&
                "lockId" in snapshot &&
                typeof (snapshot as { lockId?: unknown }).lockId === "string"
                  ? (snapshot as { lockId: string }).lockId
                  : undefined;
              const frameLockExpiresAt =
                snapshot &&
                typeof snapshot === "object" &&
                "lockExpiresAt" in snapshot &&
                typeof (snapshot as { lockExpiresAt?: unknown }).lockExpiresAt === "string"
                  ? (snapshot as { lockExpiresAt: string }).lockExpiresAt
                  : undefined;
              const activeMode =
                requestedMode === "watch"
                  ? "watch"
                  : (browser.getTakeoverStreamMode?.(profileId) ?? requestedMode);
              store.appendAudit({
                profileId,
                origin,
                action: "relay.profile.takeover",
                decision: "allow",
                reasonCode: "OK",
              });
              eventBus.publish("takeover");
              nudgeCloudSync();
              return {
                status: 200,
                ok: true,
                data: {
                  profileId,
                  mode: activeMode,
                  ...(priorGeneration != null &&
                  browser.getTakeoverSessionGeneration?.(profileId) === priorGeneration
                    ? { streamReused: true }
                    : {}),
                  suspendedAgents: activeMode === "control",
                  paused: store.recovery?.state(profileId).paused ?? activeMode === "control",
                  origin: store.recovery?.state(profileId).origin ?? origin,
                  pending: store.recovery?.state(profileId).pending ?? null,
                  ...(frameLockId ? { lockId: frameLockId } : {}),
                  ...(frameLockExpiresAt ? { lockExpiresAt: frameLockExpiresAt } : {}),
                  ...(publicKeyPem ? { publicKeyPem } : {}),
                  frame: snapshot,
                },
              };
            });
          }

          if (action === "frame") {
            const gateCheck = checkFresh();
            if (gateCheck) return expiredResponse(gateCheck);
            const ifNoneMatch =
              typeof payload?.ifNoneMatch === "string" ? payload.ifNoneMatch : undefined;
            const lastFrameHash =
              typeof payload?.lastFrameHash === "string" ? payload.lastFrameHash : undefined;
            const { lockId, sessionId } = input.data;
            const streamOwner = lockId && sessionId ? { lockId, sessionId } : undefined;
            const frameOpts =
              streamOwner || ifNoneMatch || lastFrameHash
                ? { ifNoneMatch, lastFrameHash, ...(streamOwner ? { streamOwner } : {}) }
                : undefined;
            // Passive frame reads bypass lifecycleGate so live streaming never stalls behind profile mutations.
            const snapshot = await browserExt.getTakeoverFrame?.(profileId, frameOpts);
            if (!snapshot) {
              return {
                status: 404,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "No active takeover session" },
              };
            }
            const data =
              payload?.renewStream && streamOwner && snapshot.lockId === streamOwner.lockId
                ? { ...snapshot, streamRenewed: true }
                : snapshot;
            return { status: 200, ok: true, data };
          }

          if (action === "set_mode" || action === "take_control" || action === "release_control") {
            if (!browser.setTakeoverMode) {
              return {
                status: 503,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "Live mode switching unavailable" },
              };
            }
            const targetMode =
              action === "take_control"
                ? "control"
                : action === "release_control"
                  ? "watch"
                  : payload?.mode === "watch" || payload?.mode === "control"
                    ? payload.mode
                    : null;
            if (!targetMode) {
              return {
                status: 400,
                ok: false,
                error: { code: "VALIDATION_ERROR", message: 'mode must be "watch" or "control"' },
              };
            }
            return await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return expiredResponse(gateCheck);
              const switched = await browser.setTakeoverMode!(profileId, targetMode, {
                ...ownershipOpts,
                ...(input.data.bandwidthProfile ? { bandwidthProfile: input.data.bandwidthProfile } : {}),
                ...(input.data.viewport ? { viewport: input.data.viewport } : {}),
              });
              store.appendAudit({
                profileId,
                action: `relay.profile.takeover.${targetMode}`,
                decision: "allow",
                reasonCode: "OK",
              });
              eventBus.publish("takeover");
              nudgeCloudSync();
              return { status: 200, ok: true, data: { ok: true, ...switched } };
            });
          }

          if (action === "set_bandwidth") {
            if (!browser.setTakeoverBandwidth) {
              return {
                status: 503,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "Stream bandwidth control unavailable" },
              };
            }
            const bw = payload?.bandwidthProfile;
            if (bw !== "high" && bw !== "balanced" && bw !== "low" && bw !== "cellular") {
              return {
                status: 400,
                ok: false,
                error: { code: "VALIDATION_ERROR", message: "Invalid bandwidthProfile" },
              };
            }
            const gateCheck = checkFresh();
            if (gateCheck) return expiredResponse(gateCheck);
            const updated = hasOwnershipOpts
              ? await browser.setTakeoverBandwidth(profileId, bw, ownershipOpts)
              : await browser.setTakeoverBandwidth(profileId, bw);
            return { status: 200, ok: true, data: { ok: true, profileId, ...updated } };
          }

          if (action === "input") {
            if (!browser.sendTakeoverInput) {
              return {
                status: 503,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "Remote input unavailable" },
              };
            }
            // HH-54: Forward sealed_input directly to local decryption without logging or inspecting plaintext.
            const rawSealed =
              payload && typeof payload.sealed_input === "string"
                ? payload.sealed_input
                : payload &&
                    payload.type === "sealed_input" &&
                    typeof payload.sealedCiphertext === "string"
                  ? payload.sealedCiphertext
                  : payload &&
                      payload.type === "sealed_input" &&
                      typeof payload.ciphertext === "string"
                    ? payload.ciphertext
                    : null;
            if (rawSealed !== null) {
              const sealedEvent = TakeoverInputEventSchema.safeParse({
                type: "sealed_input",
                ciphertext: rawSealed,
              });
              if (!sealedEvent.success) {
                return {
                  status: 400,
                  ok: false,
                  error: { code: "VALIDATION_ERROR", message: "Invalid sealed input event" },
                };
              }
              const gateResult = await lifecycleGate.runForProfile(profileId, async () => {
                const gateCheck = checkFresh();
                if (gateCheck) return { expired: gateCheck };
                const frameSnap = hasOwnershipOpts
                  ? await browser.sendTakeoverInput!(profileId, sealedEvent.data, ownershipOpts)
                  : await browser.sendTakeoverInput!(profileId, sealedEvent.data);
                return { frameSnap };
              });
              if ("expired" in gateResult && gateResult.expired) {
                return expiredResponse(gateResult.expired);
              }
              const frameSnap = "frameSnap" in gateResult ? gateResult.frameSnap : null;
              return {
                status: 200,
                ok: true,
                data: { ok: true, profileId, ...(frameSnap ? { frame: frameSnap } : {}) },
              };
            }
            const sanitizedInputPayload =
              payload && typeof payload === "object"
                ? (() => {
                    const copy = { ...payload };
                    delete copy.lockId;
                    delete copy.sessionId;
                    delete copy.force;
                    return copy;
                  })()
                : payload;
            const parsed = TakeoverInputEventSchema.safeParse(sanitizedInputPayload);
            if (!parsed.success) {
              return {
                status: 400,
                ok: false,
                error: { code: "VALIDATION_ERROR", message: "Invalid remote input event" },
              };
            }
            if (parsed.data.type === "type" || parsed.data.type === "paste" ||
                (parsed.data.type === "resolve_dialog" && parsed.data.promptText !== undefined)) {
              return {
                status: 400,
                ok: false,
                error: {
                  code: "VALIDATION_ERROR",
                  message:
                    "Plaintext text/paste input is not allowed over hosted Relay; use sealed_input",
                },
              };
            }
            const gateResult = await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return { expired: gateCheck };
              const frameSnap = hasOwnershipOpts
                ? await browser.sendTakeoverInput!(profileId, parsed.data, ownershipOpts)
                : await browser.sendTakeoverInput!(profileId, parsed.data);
              return { frameSnap };
            });
            if ("expired" in gateResult && gateResult.expired) {
              return expiredResponse(gateResult.expired);
            }
            const frameSnap = "frameSnap" in gateResult ? gateResult.frameSnap : null;
            const copiedText =
              frameSnap &&
              typeof frameSnap === "object" &&
              "copiedText" in frameSnap &&
              typeof frameSnap.copiedText === "string"
                ? frameSnap.copiedText
                : undefined;
            const redacted =
              frameSnap &&
              typeof frameSnap === "object" &&
              "redacted" in frameSnap &&
              frameSnap.redacted === true;
            return {
              status: 200,
              ok: true,
              data: {
                ok: true,
                profileId,
                ...(frameSnap ? { frame: frameSnap } : {}),
                ...(copiedText !== undefined ? { copiedText } : {}),
                ...(redacted ? { redacted: true } : {}),
              },
            };
          }

          if (
            action === "list_vault_accounts" ||
            action === "reveal_vault_secret" ||
            (action === "autofill" && payload && ("accountId" in payload || "fillMode" in payload))
          ) {
            const selection = parseVaultRequest(action, payload ?? {});
            if (!browser.takeoverVault) {
              throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
            }
            const dispatch = async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return expiredResponse(gateCheck);
              const data = await browser.takeoverVault!(profileId, selection);
              store.appendAudit({
                profileId,
                action: "relay.profile." + action,
                decision: "allow",
                reasonCode: "OK",
              });
              return { status: 200, ok: true, data };
            };
            return action === "autofill"
              ? await lifecycleGate.runForProfile(profileId, dispatch)
              : await dispatch();
          }

          if (action === "autofill") {
            if (!browser.autofill) {
              return {
                status: 400,
                ok: false,
                error: { code: "FORBIDDEN", message: "Local sign-in unavailable" },
              };
            }
            return await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return expiredResponse(gateCheck);
              const origin = validateTakeoverOrigin(store, profileId, input.data.origin, "autofill");
              await browser.autofill!(profileId, origin!);
              store.appendAudit({
                profileId,
                origin,
                action: "relay.profile.autofill",
                decision: "allow",
                reasonCode: "OK",
              });
              return { status: 200, ok: true, data: { ok: true, profileId } };
            });
          }

          if (action === "close_session" || action === "ack_fence") {
            return await lifecycleGate.runForProfile(profileId, async () => {
              const stale = checkFresh();
              if (stale) return expiredResponse(stale);
              const target = input.data.targetId;
              if (!target) {
                throw new HansonError("VALIDATION_ERROR", "Missing review or page ID.");
              }
              if (action === "close_session") {
                if (!browser.closeActiveSession) {
                  throw new HansonError("BROWSER_UNAVAILABLE", "Close unavailable.");
                }
                await browser.closeActiveSession(profileId, target);
              } else if (!store.recovery?.ackFencedOp(profileId, target)) {
                throw new HansonError("SESSION_EXPIRED", "This operation has already been reviewed.");
              }
              store.appendAudit({
                profileId,
                action: "relay.profile." + action,
                decision: "allow",
                reasonCode: "OK",
              });
              eventBus.publish("takeover");
              nudgeCloudSync();
              return { status: 200, ok: true, data: { ok: true, profileId } };
            });
          }

          if (action === "resume") {
            if (!browser.resumeProfile) {
              return {
                status: 503,
                ok: false,
                error: { code: "BROWSER_UNAVAILABLE", message: "Resume unavailable" },
              };
            }
            return await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return expiredResponse(gateCheck);
              const pending = input.data.pending ?? null;
              const origin = validateTakeoverOrigin(store, profileId, input.data.origin, "resume");
              await browser.resumeProfile!(profileId, pending, origin, ownershipOpts);
              store.appendAudit({
                profileId,
                origin,
                action: "relay.profile.resume",
                decision: "allow",
                reasonCode: "OK",
              });
              eventBus.publish("takeover");
              nudgeCloudSync();
              return {
                status: 200,
                ok: true,
                data: {
                  ok: true,
                  profileId,
                  paused: false,
                  streamActive: !!browser.getTakeoverStreamMode?.(profileId),
                },
              };
            });
          }

          if (action === "stop") {
            const stopped = await lifecycleGate.runForProfile(profileId, async () => {
              const gateCheck = checkFresh();
              if (gateCheck) return gateCheck;
              await browser.stopTakeoverStream?.(profileId, {
                ...(hasOwnershipOpts ? ownershipOpts : {}),
                releasePause: true,
              });
              return null;
            });
            if (stopped) return expiredResponse(stopped);
            eventBus.publish("takeover");
            nudgeCloudSync();
            return {
              status: 200,
              ok: true,
              data: {
                ok: true,
                profileId,
                streamActive: !!browser.getTakeoverStreamMode?.(profileId),
                paused: store.recovery?.state(profileId).paused ?? false,
              },
            };
          }

          return {
            status: 400,
            ok: false,
            error: { code: "VALIDATION_ERROR", message: "Unsupported takeover action" },
          };
        } catch (err) {
          return relayTakeoverFailure(err);
        }
      },
      { countsAsActivity: frame.action !== "challenges_list" },
    );
}
