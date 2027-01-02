import type { Page } from "playwright-core";
import type { IPolicyEvaluator, IStateStore, VisibilityEvidenceCategory, VisibilityNoticeStage, VisibilityRecovery } from "../../../contracts";
import type { PromotionOutcome } from "../headless-fallback/recovery";
import type { SignInChallengeRegistry, SignInCircuitBreaker } from "../../local-login";
import type { SessionKeepAlive } from "../../session-keepalive";
import type { ClientTabManager, OwnedClientTab } from "../../tab-manager";

export interface RuntimeVaultSignInHost {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  authChallenges: SignInChallengeRegistry;
  signInBreaker: SignInCircuitBreaker;
  keepAlive: SessionKeepAlive;
  tabs: ClientTabManager;
  buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string;
  clearPassiveAndResetBreakers(profileId: string, origin: string, page: Page): void;
  enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { profileManagement?: boolean; tabId?: string },
  ): Promise<T>;
  rememberTakeoverTarget(tab: OwnedClientTab, page?: Page): string | undefined;
  requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab>;
  surfacePageAuthChallenge(
    clientId: string,
    profileId: string,
    page: Page,
    origin: string,
  ): Promise<{
    id: string;
    kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
    status: "otp_required" | "push_approval_required" | "qr_required";
    createdAt?: string;
  } | null>;
  tryAutoHeadedFallback(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string },
  ): Promise<OwnedClientTab | null>;
  /** Richer promotion result (blocker, tab mapping); falls back to `tryAutoHeadedFallback` when absent. */
  autoPromoteVisible?(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string },
  ): Promise<PromotionOutcome>;
  classifyVisibility?(page: Page): Promise<VisibilityEvidenceCategory | null>;
  visibilityRecovery?(
    clientId: string,
    profileId: string,
    input: {
      category: VisibilityEvidenceCategory;
      origin: string;
      tab?: { tabId?: string };
      promotion?: PromotionOutcome;
    },
  ): Promise<VisibilityRecovery>;
  watchPageChallenges(page: Page): void;
  yieldForHumanActivity?(tab: OwnedClientTab, targetPage?: Page): Promise<void>;
  onPendingRequestCreated?(): void;
  emitVisibilityNotice?(profileId: string, stage: VisibilityNoticeStage): void;
}
