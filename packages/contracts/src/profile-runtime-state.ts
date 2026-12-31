import { z } from "zod";
import type { SessionHealthStatus } from "./types";

export const DISPATCH_OUTCOMES = [
  "definitely_not_dispatched",
  "possibly_dispatched",
  "confirmed",
] as const;

export type DispatchOutcome = (typeof DISPATCH_OUTCOMES)[number];

export const INTERRUPTED_ACTION_SUBCODES = [
  "pre_dispatch_timeout",
  "post_dispatch_timeout",
  "target_closed",
  "disconnected",
  "dialog_interrupted",
  "request_aborted",
] as const;

export type InterruptedActionSubcode = (typeof INTERRUPTED_ACTION_SUBCODES)[number];

export interface FencedOperation {
  opId: string;
  clientId: string;
  tabId?: string | null;
  origin: string | null;
  action: string | null;
  targetSummary: string | null;
  subcode: InterruptedActionSubcode;
  dispatchOutcome: DispatchOutcome;
  recordedAt: string;
}

export interface InterruptedActionFact {
  opId: string | null;
  clientId?: string | null;
  origin: string | null;
  action: string | null;
  targetSummary: string | null;
  subcode: InterruptedActionSubcode;
  dispatchOutcome: DispatchOutcome;
  elapsedMs?: number;
  recordedAt: string;
}

export interface AuthObservationFacts {
  pageReadable: boolean;
  authRequired: boolean;
  identityVerified: boolean;
  authStatus: SessionHealthStatus;
  signalReason?: string | null;
  hasPasswordInput?: boolean;
  hasOtpInput?: boolean;
  hasPushChallenge?: boolean;
  hasQrChallenge?: boolean;
  hasCaptchaFrame?: boolean;
  observedAt: string;
}

export interface ProfileControlLock {
  lockId: string;
  viewerId: string;
  pageId: string;
  origin?: string | null;
  startedAt: string;
  expiresAt: string;
}

export interface ProfileWatcherSummary {
  viewerId: string;
  pageId: string;
  startedAt: string;
}

export interface ProfileRuntimeState {
  schemaVersion: 1;
  activePageId?: string;
  profileId: string;
  revision: number;
  globalPause: {
    local: boolean;
    remote: boolean;
    pausedAt: string | null;
  };
  control: ProfileControlLock | null;
  watchers: ProfileWatcherSummary[];
  fencedOps: FencedOperation[];
  lastInterruptedAction: InterruptedActionFact | null;
  authFacts?: AuthObservationFacts;
}

export const DispatchOutcomeSchema = z.enum(DISPATCH_OUTCOMES);
export const InterruptedActionSubcodeSchema = z.enum(INTERRUPTED_ACTION_SUBCODES);

export const FencedOperationSchema = z.object({
  opId: z.string().min(1).max(128),
  clientId: z.string().min(1).max(128),
  tabId: z.string().max(128).nullable().optional(),
  origin: z.string().max(256).nullable(),
  action: z.string().max(64).nullable(),
  targetSummary: z.string().max(200).nullable(),
  subcode: InterruptedActionSubcodeSchema,
  dispatchOutcome: DispatchOutcomeSchema,
  recordedAt: z.string().min(1),
});

export const InterruptedActionFactSchema = z.object({
  opId: z.string().max(128).nullable(),
  clientId: z.string().max(128).nullable().optional(),
  origin: z.string().max(256).nullable(),
  action: z.string().max(64).nullable(),
  targetSummary: z.string().max(200).nullable(),
  subcode: InterruptedActionSubcodeSchema,
  dispatchOutcome: DispatchOutcomeSchema,
  elapsedMs: z.number().int().nonnegative().optional(),
  recordedAt: z.string().min(1),
});

export const AuthObservationFactsSchema = z.object({
  pageReadable: z.boolean(),
  authRequired: z.boolean(),
  identityVerified: z.boolean(),
  authStatus: z.enum(["authenticated", "needs_reauth", "browser_stopped", "unknown"]),
  signalReason: z.string().max(64).nullable().optional(),
  hasPasswordInput: z.boolean().optional(),
  hasOtpInput: z.boolean().optional(),
  hasPushChallenge: z.boolean().optional(),
  hasQrChallenge: z.boolean().optional(),
  hasCaptchaFrame: z.boolean().optional(),
  observedAt: z.string().min(1),
});

export const ProfileRuntimeStateSchema = z.object({
  schemaVersion: z.literal(1),
  activePageId: z.string().uuid().optional(),
  profileId: z.string().min(1).max(128),
  revision: z.number().int().nonnegative(),
  globalPause: z.object({
    local: z.boolean(),
    remote: z.boolean(),
    pausedAt: z.string().nullable(),
  }),
  control: z
    .object({
      lockId: z.string().min(1).max(128),
      viewerId: z.string().min(1).max(128),
      pageId: z.string().min(1).max(128),
      origin: z.string().max(256).nullable().optional(),
      startedAt: z.string().min(1),
      expiresAt: z.string().min(1),
    })
    .nullable(),
  watchers: z.array(
    z.object({
      viewerId: z.string().min(1).max(128),
      pageId: z.string().min(1).max(128),
      startedAt: z.string().min(1),
    }),
  ),
  fencedOps: z.array(FencedOperationSchema),
  lastInterruptedAction: InterruptedActionFactSchema.nullable(),
  authFacts: AuthObservationFactsSchema.optional(),
});

export function createDefaultProfileRuntimeState(profileId: string): ProfileRuntimeState {
  return {
    schemaVersion: 1,
    profileId,
    revision: 0,
    globalPause: { local: false, remote: false, pausedAt: null },
    control: null,
    watchers: [],
    fencedOps: [],
    lastInterruptedAction: null,
  };
}
