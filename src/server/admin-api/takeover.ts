import type { ChallengeResolvedSurface } from "@hansonhub/contracts/agent-secrets";
import { z } from "zod";
import { TakeoverInputEventSchema } from "../../browser/takeover-session";

interface ExtendedChallengeResponder {
  respondAuthChallenge?(
    challengeId: string,
    payload: {
      action?: string;
      code?: string;
      encryptedCode?: string;
      sealedFormValues?: string;
      formValues?: Record<string, string>;
      saveToVault?: boolean;
      resolvedBySurface?: ChallengeResolvedSurface;
      rememberAccount?: boolean;
      accountHandle?: string;
      accountHandles?: string[];
      secretHandle?: string;
    },
  ): Promise<{
    ok: boolean;
    status: string;
    challengeId: string;
    alreadyResolved?: boolean;
    resolvedBySurface?: ChallengeResolvedSurface;
    filledFieldIds?: string[];
    saveToVaultAvailable?: boolean;
    errorCode?: string;
    fallbackTier?: 3;
  }>;
}
import { parseVaultRequest } from "../../browser/takeover-vault";
import { HansonError, SafeIdentifierSchema } from "../../contracts/index.ts";
import { jsonResponse, readJsonBody } from "../http.ts";
import { takeoverOptionsSchema, validateTakeoverOrigin } from "../takeover-guard.ts";
import { parseInput, safeDecodePathParam, type AdminRouteContext } from "./shared.ts";

const TargetIdSchema = z.object({ targetId: z.string().uuid() });
const VaultPayloadSchema = z.record(z.string(), z.unknown());
const TakeoverModeBodySchema = z
  .object({
    mode: z.enum(["watch", "control"]),
    force: z.boolean().optional(),
    lockId: z.string().min(1).max(128).optional(),
    sessionId: z.string().min(1).max(128).optional(),
    bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]).optional(),
    viewport: z
      .object({
        width: z.number().int().min(320).max(1920),
        height: z.number().int().min(400).max(1600),
        deviceScaleFactor: z.number().finite().min(1).max(3).optional(),
        isMobile: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const TakeoverBandwidthBodySchema = z
  .object({
    bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]),
    lockId: z.string().min(1).max(128).optional(),
    sessionId: z.string().min(1).max(128).optional(),
    force: z.boolean().optional(),
  })
  .strict();

const TakeoverStopBodySchema = z
  .object({
    lockId: z.string().min(1).max(128).optional(),
    sessionId: z.string().min(1).max(128).optional(),
    force: z.boolean().optional(),
  })
  .strict();

export async function handleTakeoverAndChallengeRoutes(
  ctx: AdminRouteContext,
  request: Request,
  url: URL,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { store, browser, lifecycleGate, notifyChange, options } = ctx;

  const remoteTakeoverMatch =
    /^\/api\/profiles\/([^/]+)\/takeover\/(frame|input|stop|close_session|ack_fence|mode|bandwidth|list_vault_accounts|reveal_vault_secret)$/.exec(
      pathname,
    );
  if (remoteTakeoverMatch) {
    const rawProfileId = safeDecodePathParam(remoteTakeoverMatch[1], "profileId");
    const takeoverOp = remoteTakeoverMatch[2];
    const profileId = parseInput(SafeIdentifierSchema, rawProfileId);

    if ((takeoverOp === "close_session" || takeoverOp === "ack_fence") && method === "POST") {
      const { targetId } = parseInput(TargetIdSchema, await readJsonBody(request));
      await lifecycleGate.runForProfile(profileId, async () => {
        if (takeoverOp === "close_session") {
          if (!browser.closeActiveSession) {
            throw new HansonError("BROWSER_UNAVAILABLE", "Close unavailable.");
          }
          await browser.closeActiveSession(profileId, targetId);
        } else if (!store.recovery?.ackFencedOp(profileId, targetId)) {
          throw new HansonError("SESSION_EXPIRED", "This operation has already been reviewed.");
        }
      });
      store.appendAudit({
        profileId,
        action: "admin.profile." + takeoverOp,
        decision: "allow",
        reasonCode: "OK",
      });
      notifyChange("takeover");
      return jsonResponse({ ok: true });
    }

    if (
      (takeoverOp === "list_vault_accounts" || takeoverOp === "reveal_vault_secret") &&
      method === "POST"
    ) {
      const payload = parseInput(VaultPayloadSchema, await readJsonBody(request));
      const input = parseVaultRequest(takeoverOp, payload);
      if (!browser.takeoverVault) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
      }
      // Discovery can block on a local CLI. Do not hold up keyboard input or handback.
      const result = await browser.takeoverVault(profileId, input);
      store.appendAudit({
        profileId,
        action: "admin.profile." + takeoverOp,
        decision: "allow",
        reasonCode: "OK",
      });
      return jsonResponse(result);
    }

    if (takeoverOp === "frame" && method === "GET") {
      if (!browser.getTakeoverFrame) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Remote takeover view unavailable.");
      }
      // Passive frame reads bypass lifecycleGate so live streaming never stalls behind profile mutations.
      const ifNoneMatch =
        url.searchParams.get("ifNoneMatch")?.trim() ||
        url.searchParams.get("lastFrameHash")?.trim() ||
        request.headers.get("if-none-match")?.trim() ||
        undefined;
      const lockId = request.headers.get("x-takeover-lock");
      const sessionId = request.headers.get("x-takeover-session");
      const streamOwner =
        lockId && sessionId && lockId.length <= 128 && sessionId.length <= 128
          ? { lockId, sessionId }
          : undefined;
      const frame = await browser.getTakeoverFrame(
        profileId,
        streamOwner ? { ifNoneMatch, streamOwner } : ifNoneMatch ? { ifNoneMatch } : undefined,
      );
      if (!frame) {
        throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover session for this profile.");
      }
      if (streamOwner && frame.lockId === lockId && request.headers.get("x-takeover-renew") !== "0") {
        return jsonResponse({ ...frame, ...options.issueTakeoverStreamTicket?.(profileId) });
      }
      return jsonResponse(frame);
    }

    if (takeoverOp === "mode" && method === "POST") {
      if (!browser.setTakeoverMode) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Live stream mode switching unavailable.");
      }
      const parsed = parseInput(TakeoverModeBodySchema, await readJsonBody(request));
      const switched = await lifecycleGate.runForProfile(profileId, () =>
        browser.setTakeoverMode!(profileId, parsed.mode, {
          ...(parsed.force !== undefined ? { force: parsed.force } : {}),
          ...(parsed.lockId ? { lockId: parsed.lockId } : {}),
          ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
          ...(parsed.bandwidthProfile ? { bandwidthProfile: parsed.bandwidthProfile } : {}),
          ...(parsed.viewport ? { viewport: parsed.viewport } : {}),
        }),
      );
      store.appendAudit({
        profileId,
        action: `admin.profile.takeover.${parsed.mode}`,
        decision: "allow",
        reasonCode: "OK",
      });
      notifyChange("takeover");
      return jsonResponse({ ok: true, ...switched });
    }

    if (takeoverOp === "bandwidth" && method === "POST") {
      if (!browser.setTakeoverBandwidth) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Stream bandwidth control unavailable.");
      }
      const parsed = parseInput(TakeoverBandwidthBodySchema, await readJsonBody(request));
      const updated = await browser.setTakeoverBandwidth(profileId, parsed.bandwidthProfile, {
        ...(parsed.lockId ? { lockId: parsed.lockId } : {}),
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        ...(parsed.force !== undefined ? { force: parsed.force } : {}),
      });
      return jsonResponse({ ok: true, profileId, ...updated });
    }

    if (takeoverOp === "input" && method === "POST") {
      if (!browser.sendTakeoverInput) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Remote takeover input unavailable.");
      }
      const rawInput = await readJsonBody(request);
      const ownershipMeta: { lockId?: string; sessionId?: string; force?: boolean } = {};
      let eventCandidate: unknown = rawInput;
      if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
        const copy = { ...(rawInput as Record<string, unknown>) };
        if (typeof copy.lockId === "string" && copy.lockId.trim()) {
          ownershipMeta.lockId = copy.lockId.trim().slice(0, 128);
        }
        if (typeof copy.sessionId === "string" && copy.sessionId.trim()) {
          ownershipMeta.sessionId = copy.sessionId.trim().slice(0, 128);
        }
        if (typeof copy.force === "boolean") {
          ownershipMeta.force = copy.force;
        }
        delete copy.lockId;
        delete copy.sessionId;
        delete copy.force;
        eventCandidate = copy;
      }
      const event = parseInput(TakeoverInputEventSchema, eventCandidate);
      const hasOwnershipMeta =
        ownershipMeta.lockId !== undefined ||
        ownershipMeta.sessionId !== undefined ||
        ownershipMeta.force !== undefined;
      const frame = await lifecycleGate.runForProfile(profileId, () =>
        hasOwnershipMeta
          ? browser.sendTakeoverInput!(profileId, event, ownershipMeta)
          : browser.sendTakeoverInput!(profileId, event),
      );
      const copiedText =
        frame &&
        typeof frame === "object" &&
        "copiedText" in frame &&
        typeof frame.copiedText === "string"
          ? frame.copiedText
          : undefined;
      const redacted =
        frame && typeof frame === "object" && "redacted" in frame && frame.redacted === true;
      return jsonResponse({
        ok: true,
        profileId,
        ...(frame ? { frame } : {}),
        ...(copiedText !== undefined ? { copiedText } : {}),
        ...(redacted ? { redacted: true } : {}),
      });
    }

    if (takeoverOp === "stop" && method === "POST") {
      const stopInput = parseInput(
        TakeoverStopBodySchema,
        await readJsonBody(request, { allowEmpty: true }),
      );
      const hasStopOpts =
        stopInput.lockId !== undefined ||
        stopInput.sessionId !== undefined ||
        stopInput.force !== undefined;
      await lifecycleGate.runForProfile(profileId, async () =>
        browser.stopTakeoverStream?.(profileId, {
          ...(hasStopOpts ? stopInput : {}),
          releasePause: true,
        }),
      );
      notifyChange("takeover");
      return jsonResponse({
        ok: true,
        profileId,
        paused: store.recovery?.state(profileId).paused ?? false,
      });
    }
  }

  const profileTakeoverMatch = /^\/api\/profiles\/([^/]+)\/(takeover|resume|autofill)$/.exec(
    pathname,
  );
  if (profileTakeoverMatch && method === "POST") {
    const rawProfileId = safeDecodePathParam(profileTakeoverMatch[1], "profileId");
    const actionName = profileTakeoverMatch[2] as "takeover" | "resume" | "autofill";
    const profileId = parseInput(SafeIdentifierSchema, rawProfileId);

    const payload = parseInput(
      VaultPayloadSchema,
      await readJsonBody(request, { allowEmpty: true }),
    );
    if (actionName === "autofill" && ("accountId" in payload || "fillMode" in payload)) {
      const selection = parseVaultRequest(actionName, payload);
      if (!browser.takeoverVault) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Vault unavailable.");
      }
      const result = await lifecycleGate.runForProfile(profileId, () =>
        browser.takeoverVault!(profileId, selection),
      );
      store.appendAudit({
        profileId,
        action: "admin.profile.autofill",
        decision: "allow",
        reasonCode: "OK",
      });
      return jsonResponse(result);
    }
    const input = parseInput(takeoverOptionsSchema, payload);
    return await lifecycleGate.runForProfile(profileId, async () => {
      const origin = validateTakeoverOrigin(store, profileId, input.origin, actionName);
      if (!browser.takeOver || !browser.resumeProfile) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Takeover unavailable.");
      }
      const requestedMode = input.mode ?? "control";
      let initialFrame: unknown;
      let targetId: string | undefined;
      if (actionName === "takeover") {
        const startedFrame = await browser.takeOver(profileId, !!input.confirm, origin, {
          remote: !!input.remote || requestedMode === "watch",
          handoffId: input.handoffId,
          mode: requestedMode,
          ...(input.lockId ? { lockId: input.lockId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.force !== undefined ? { force: input.force } : {}),
          ...(input.bandwidthProfile ? { bandwidthProfile: input.bandwidthProfile } : {}),
          ...(input.viewport ? { viewport: input.viewport } : {}),
        });
        if (!input.remote && requestedMode !== "watch" && !origin) {
          targetId = await browser.getTakeoverTargetId?.(profileId);
        }
        if (startedFrame !== undefined) {
          initialFrame = startedFrame;
        } else if ((input.remote || requestedMode === "watch") && browser.getTakeoverFrame) {
          initialFrame = (await browser.getTakeoverFrame(profileId)) ?? null;
        }
      } else if (actionName === "autofill") {
        if (!origin || !browser.autofill) {
          throw new HansonError("FORBIDDEN", "Local sign-in unavailable");
        }
        await browser.autofill(profileId, origin);
      } else {
        await browser.resumeProfile(profileId, input.pending ?? null, origin, {
          force: input.force === true,
          lockId: input.lockId,
          sessionId: input.sessionId,
          ...(input.ackPending ? { ackPending: input.ackPending } : {}),
        });
      }
      store.appendAudit({
        profileId,
        action: "admin.profile." + actionName,
        decision: "allow",
        reasonCode: "OK",
      });
      notifyChange("takeover");
      const recoveryState = store.recovery?.state(profileId);
      const activeMode =
        requestedMode === "watch"
          ? "watch"
          : (browser.getTakeoverStreamMode?.(profileId) ??
            (actionName === "takeover" ? requestedMode : null));
      const frameLockId =
        initialFrame &&
        typeof initialFrame === "object" &&
        "lockId" in initialFrame &&
        typeof (initialFrame as { lockId?: unknown }).lockId === "string"
          ? (initialFrame as { lockId: string }).lockId
          : undefined;
      const frameLockExpiresAt =
        initialFrame &&
        typeof initialFrame === "object" &&
        "lockExpiresAt" in initialFrame &&
        typeof (initialFrame as { lockExpiresAt?: unknown }).lockExpiresAt === "string"
          ? (initialFrame as { lockExpiresAt: string }).lockExpiresAt
          : undefined;
      const streamTicketInfo =
        actionName === "takeover" && (input.remote || requestedMode === "watch")
          ? options.issueTakeoverStreamTicket?.(profileId)
          : undefined;
      return jsonResponse({
        profileId,
        paused: recoveryState?.paused ?? (actionName === "takeover" && requestedMode === "control"),
        ...(actionName === "takeover"
          ? {
              mode: activeMode ?? requestedMode,
              suspendedAgents: (activeMode ?? requestedMode) === "control",
              ...(frameLockId ? { lockId: frameLockId } : {}),
              ...(frameLockExpiresAt ? { lockExpiresAt: frameLockExpiresAt } : {}),
              ...(streamTicketInfo ? streamTicketInfo : {}),
            }
          : {}),
        ...(recoveryState?.pausedAt ? { pausedAt: recoveryState.pausedAt } : {}),
        ...(actionName === "takeover" && input.handoffId
          ? { origin: recoveryState?.origin, pending: recoveryState?.pending }
          : {}),
        ...(targetId ? { targetId } : {}),
        ...(initialFrame !== undefined ? { frame: initialFrame } : {}),
      });
    });
  }

  if (pathname === "/api/challenges" && method === "GET") {
    const challenges = browser.listAuthChallenges?.() ?? [];
    return jsonResponse({ challenges }, 200);
  }

  const challengeRespondMatch = /^\/api\/challenges\/([^/]+)\/respond$/.exec(pathname);
  if (challengeRespondMatch && method === "POST") {
    const challengeId = safeDecodePathParam(challengeRespondMatch[1], "challengeId").trim();
    if (!challengeId) {
      throw new HansonError("VALIDATION_ERROR", "Challenge ID is required");
    }
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const resolvedBySurface: ChallengeResolvedSurface | undefined =
      body.resolvedBySurface === "chat"
        ? "chat"
        : body.resolvedBySurface === "portal"
          ? "portal"
          : undefined;
    const rawFormValues =
      body.formValues && typeof body.formValues === "object" && !Array.isArray(body.formValues)
        ? (body.formValues as Record<string, string>)
        : undefined;
    const responder = browser as ExtendedChallengeResponder;
    const result = await responder.respondAuthChallenge?.(challengeId, {
      action:
        typeof body.action === "string"
          ? body.action
          : typeof body.decision === "string"
            ? body.decision
            : undefined,
      code: typeof body.code === "string" ? body.code : undefined,
      encryptedCode: typeof body.encryptedCode === "string" ? body.encryptedCode : undefined,
      sealedFormValues:
        typeof body.sealedFormValues === "string" ? body.sealedFormValues : undefined,
      ...(rawFormValues ? { formValues: rawFormValues } : {}),
      ...(typeof body.saveToVault === "boolean" ? { saveToVault: body.saveToVault } : {}),
      ...(resolvedBySurface ? { resolvedBySurface } : {}),
      rememberAccount: body.rememberAccount === true,
      accountHandle:
        typeof body.accountHandle === "string"
          ? body.accountHandle
          : typeof body.selectedId === "string"
            ? body.selectedId
            : undefined,
      accountHandles: Array.isArray(body.accountHandles)
        ? body.accountHandles.filter((x): x is string => typeof x === "string")
        : Array.isArray(body.selectedIds)
          ? body.selectedIds.filter((x): x is string => typeof x === "string")
          : undefined,
      secretHandle:
        typeof body.secretHandle === "string"
          ? body.secretHandle
          : typeof body.selectedId === "string"
            ? body.selectedId
            : undefined,
    });
    store.appendAudit({
      action: "admin.challenge.respond",
      decision: result?.ok ? "allow" : "deny",
      reasonCode: result?.status?.toUpperCase() ?? "CHALLENGE_NOT_FOUND",
    });
    if (result?.ok) notifyChange("challenge");
    const failStatus = !result || result.status === "not_found" ? 404 : result.status === "portal_only_required" ? 403 : 400;
    return jsonResponse(
      result ?? { ok: false, status: "not_found", challengeId },
      result?.ok ? 200 : failStatus,
    );
  }

  const challengeCancelMatch = /^\/api\/challenges\/([^/]+)\/cancel$/.exec(pathname);
  if (challengeCancelMatch && method === "POST") {
    const challengeId = safeDecodePathParam(challengeCancelMatch[1], "challengeId").trim();
    if (!challengeId) {
      throw new HansonError("VALIDATION_ERROR", "Challenge ID is required");
    }
    const canceled = browser.cancelAuthChallenge?.(challengeId) ?? false;
    store.appendAudit({
      action: "admin.challenge.cancel",
      decision: "allow",
      reasonCode: canceled ? "CHALLENGE_CANCELED" : "CHALLENGE_NOT_FOUND",
    });
    if (canceled) notifyChange("challenge");
    return jsonResponse({ canceled, challengeId }, 200);
  }

  return null;
}
