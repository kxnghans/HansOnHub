import type { Page } from "playwright-core";
import type { ChallengeResolvedSurface, SaveToVaultStatus } from "@hansonhub/contracts/agent-secrets";
import type { IPolicyEvaluator, IStateStore } from "../../../contracts";
import type { ChallengeE2eeBox } from "../../../crypto/challenge-e2ee";
import type { SignInChallengeRegistry, SignInCircuitBreaker } from "../../local-login";
import type { SessionKeepAlive } from "../../session-keepalive";
import type { ClientTabManager, OwnedClientTab } from "../../tab-manager";
import type { CompleteFormHandoffManager } from "../form-handoff";

export interface RuntimeVaultChallengesHost {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  authChallenges: SignInChallengeRegistry;
  signInBreaker: SignInCircuitBreaker;
  challengeE2ee: ChallengeE2eeBox;
  challengeE2eePublicJwk: JsonWebKey | null;
  formHandoffs?: CompleteFormHandoffManager;
  keepAlive: SessionKeepAlive;
  tabs?: ClientTabManager;
  buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string;
  enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { profileManagement?: boolean; tabId?: string },
  ): Promise<T>;
  requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab>;
  resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null;
  resolveBoundChallengeTabAndPage?(
    clientId: string,
    profileId: string,
    pageId?: string,
  ): { tab: OwnedClientTab; page: Page } | null;
  watchPageChallenges(page: Page): void;
  onVerificationCompleted?(page: Page): void;
  yieldForHumanActivity?(tab: OwnedClientTab, targetPage?: Page): Promise<void>;
  onPendingRequestCreated?(): void;
}

export interface ExtendedChallengeResponsePayload {
  action?: string;
  code?: string;
  encryptedCode?: string;
  sealedFormValues?: string;
  formValues?: Record<string, string>;
  saveToVault?: boolean;
  viaRelay?: boolean;
  expectedClientId?: string;
  accountHandle?: string;
  accountHandles?: string[];
  secretHandle?: string;
  rememberAccount?: boolean;
  resolvedBySurface?: ChallengeResolvedSurface;
}

export interface ExtendedChallengeResponseResult {
  ok: boolean;
  status: string;
  challengeId: string;
  alreadyResolved?: boolean;
  resolvedBySurface?: ChallengeResolvedSurface;
  filledFieldIds?: string[];
  saveToVaultAvailable?: boolean;
  saved?: boolean;
  saveStatus?: SaveToVaultStatus;
  saveReceipt?: string;
  saveErrorCode?: string;
  errorCode?: string;
  fallbackTier?: 3;
}
