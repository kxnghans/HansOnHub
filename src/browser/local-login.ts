export {
  AUTH_PASSWORD_INPUT_SELECTOR,
  AUTH_SUBDOMAIN_PATTERN,
  AUTH_USERNAME_INPUT_SELECTOR,
  GENERIC_2FA_TEXT_SOURCE,
  OTP_INPUT_SELECTOR,
  PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  PUSH_NUMBER_ELEMENT_SELECTOR,
  QR_CHALLENGE_SELECTOR,
  SPLIT_OTP_INPUT_SELECTOR,
  TRUSTED_AUTH_FRAME_RULES,
  getPageId,
  getTrustedAuthFrameRuleForChildOrigin,
  hasTrustedAuthFrameRule,
  isTrustedAuthFrameOrigin,
  resolveTrustedAuthFrame,
  resolveTrustedAuthFrameWithOrigin,
  type ResolvedTrustedAuthFrame,
  type TrustedAuthFrameRule,
} from "./login/trusted-frames";
export {
  localLogin,
  loginSite,
  verifiedAccount,
  type LocalVault,
} from "./login/form-login";
export {
  classifyQrPayload,
  decodeQrFromRgba,
  detectAuthWallHeuristics,
  isSensitiveProvisioningQr,
  type DetectedAuthWall,
} from "./login/auth-wall-detection";
export {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
  type AuthChallengeKind,
  type AuthChallengeRecord,
  type AuthChallengeState,
  type PortalChallengeKind,
} from "./login/challenge-registry";
export {
  executeHeuristicSignIn,
  type HeuristicVaultReader,
} from "./login/heuristic-sign-in";
export {
  detectAndSurfaceActiveChallenge,
  executeHeuristicInsertSecret,
  executeHeuristicSubmitOtp,
} from "./login/heuristic-otp";
