import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { HansonError } from "../../contracts";
import {
  getFreshAgentAction,
  safeOrigin,
  tokensEqual,
  type ActiveTakeoverSession,
  type TakeoverLockInfo,
  type TakeoverOwnershipOptions,
  type TakeoverSessionInfo,
  type TakeoverWatcherEntry,
} from "./types";

export function createSessionRsaKeyPair(): { publicKeyPem: string; privateKey: KeyObject } {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return {
    publicKeyPem: pair.publicKey,
    privateKey: pair.privateKey,
  };
}

export function rememberWatcher(
  session: ActiveTakeoverSession,
  sessionId: string,
  lockId: string,
): TakeoverWatcherEntry {
  const known = session.watchers.find((w) => w.sessionId === sessionId);
  if (known) return known;
  const viewer: TakeoverWatcherEntry = {
    sessionId,
    lockId,
    startedAt: new Date().toISOString(),
    viewerId: randomUUID(),
  };
  if (session.watchers.length >= 64) session.watchers.shift();
  session.watchers.push(viewer);
  return viewer;
}

export function findWatcher(
  session: ActiveTakeoverSession,
  options?: TakeoverOwnershipOptions,
): TakeoverWatcherEntry | undefined {
  return session.watchers.find(
    (w) => w.sessionId === options?.sessionId && w.lockId === options.lockId,
  );
}

export function listWatchers(session: ActiveTakeoverSession | undefined) {
  if (!session) return [];
  return [
    ...(session.mode === "watch" ? [{ viewerId: "operator", startedAt: session.acquiredAt }] : []),
    ...session.watchers.map(({ viewerId, startedAt }) => ({ viewerId, startedAt })),
  ];
}

export function assertSessionOwnership(
  session: ActiveTakeoverSession,
  options?: TakeoverOwnershipOptions,
  actionLabel = "control this session",
  requireOwnerMatch = false,
): void {
  if (options?.force === true) return;
  if (session.mode === "watch" && findWatcher(session, options)) return;
  if (options?.lockId && !tokensEqual(session.lockId, options.lockId)) {
    throw new HansonError(
      "PROFILE_PAUSED",
      `Takeover lock mismatch; another session holds active control for "${session.profileId}".`,
      {
        reasonCode: "TAKEOVER_ACTIVE",
        profileId: session.profileId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      },
    );
  }
  if (
    options?.operatorId &&
    session.mode === "control" &&
    session.operatorId !== options.operatorId
  ) {
    throw new HansonError(
      "PROFILE_PAUSED",
      `Only the active takeover operator may ${actionLabel}.`,
      {
        reasonCode: "TAKEOVER_ACTIVE",
        profileId: session.profileId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      },
    );
  }
  if (session.ownerSessionId) {
    if (options?.sessionId) {
      if (!tokensEqual(session.ownerSessionId, options.sessionId)) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Another active Portal session owns this stream for "${session.profileId}". Pass force=true to take over.`,
          {
            reasonCode: "TAKEOVER_ACTIVE",
            profileId: session.profileId,
            lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
          },
        );
      }
    } else if (
      requireOwnerMatch &&
      session.mode === "control" &&
      (!options?.lockId || !tokensEqual(session.lockId, options.lockId))
    ) {
      throw new HansonError(
        "PROFILE_PAUSED",
        `Active Control session for "${session.profileId}" requires matching lockId or sessionId to ${actionLabel}.`,
        {
          reasonCode: "TAKEOVER_ACTIVE",
          profileId: session.profileId,
          lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        },
      );
    }
  }
}

export function buildLockInfo(session: ActiveTakeoverSession): TakeoverLockInfo {
  return {
    lockId: session.lockId,
    profileId: session.profileId,
    operatorId: session.operatorId,
    acquiredAt: session.acquiredAt,
    expiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
    idleTimeoutMs: session.idleTimeoutMs,
    mode: session.mode,
    suspendedAgents: session.mode === "control",
    reconnectCount: session.reconnectCount,
  };
}

export function buildSessionInfo(session: ActiveTakeoverSession): TakeoverSessionInfo {
  const url = session.page.url();
  return {
    ...buildLockInfo(session),
    bandwidthProfile: session.bandwidthProfile,
    quality: session.quality,
    maxWidth: session.maxWidth,
    maxHeight: session.maxHeight,
    url,
    origin: safeOrigin(url),
    barrier: session.lastBarrier,
    agentAction: getFreshAgentAction(session),
  };
}
