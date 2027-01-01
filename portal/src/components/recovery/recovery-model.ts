import type { CSSProperties } from "react";
import type {
  PortalClient,
  PortalNode,
  PortalProfile,
  PortalSnapshot,
  TakeoverFrameSnapshot,
  TakeoverMode,
} from "../../types";

type PortalPolicy = PortalSnapshot["policies"][number];
import { matchesPolicyOrigin } from "../../utils/origin-scope";
import {
  formatHost,
  getRecoveryNotificationState,
  getRecoveryTimestamp,
  normalizeSiteOriginInput,
} from "../../utils/workspace";
import { ACCESSORY_HEIGHT, keyboardShift, mapRemoteToStagePx } from "./geometry";
import { BANDWIDTH_CYCLE, type TakeoverConnectionState } from "./protocol";

export function selectActiveRecoveryProfile(
  profiles: PortalProfile[],
  focus?: string,
  manual?: string,
): PortalProfile | undefined {
  return (
    profiles.find((item) => item.id === focus) ??
    profiles.find((item) => item.recovery?.pending) ??
    profiles.find(
      (item) =>
        item.recovery?.paused || ["waiting_for_login", "needs_reauth"].includes(item.healthStatus),
    ) ??
    profiles.find((item) => item.id === manual)
  );
}

export function deriveReadableSites(
  policies: PortalPolicy[],
  profileId: string | undefined,
  nodeId: string | undefined,
) {
  const now = Date.now();
  const list = policies.filter(
    (r) =>
      r.profileId === profileId &&
      r.nodeId === nodeId &&
      r.readAllowed &&
      !r.revokedAt &&
      (!r.expiresAt || Date.parse(r.expiresAt) > now) &&
      r.origin.startsWith("https://") &&
      r.actionRules?.read !== "block",
  );
  return {
    readable: list,
    sites: [...new Set(list.filter((r) => !r.origin.includes("*")).map((r) => r.origin))].sort(),
    wildcard: list.some((r) => r.origin.includes("*")),
  };
}

export function deriveRecoveryOrigin(params: {
  profile: PortalProfile | undefined;
  remoteRecovery: { pending: string | null; origin?: string } | null;
  pending: string | null | undefined;
  destination: string;
  readable: PortalPolicy[];
  sites: string[];
}) {
  const fixedOrigin = params.remoteRecovery
    ? params.remoteRecovery.origin
    : params.pending || params.profile?.recovery?.paused
      ? params.profile?.recovery?.origin
      : undefined;
  const parsed = normalizeSiteOriginInput(params.destination);
  const selected =
    parsed.ok &&
    !parsed.isWildcard &&
    parsed.origin.startsWith("https://") &&
    (params.readable.length === 0 ||
      params.readable.some((r) => matchesPolicyOrigin(r.origin, parsed.origin)))
      ? parsed.origin
      : undefined;
  const origin =
    fixedOrigin ??
    (params.destination
      ? selected
      : (params.profile?.loginOrigin ?? (params.sites.length === 1 ? params.sites[0] : undefined)));
  return {
    fixedOrigin,
    origin,
    invalidSite: !fixedOrigin && !!params.destination && !selected,
  };
}

export function deriveHudPresentation(params: {
  profile: PortalProfile;
  client: PortalClient | undefined;
  device: PortalNode | undefined;
  nodes: PortalNode[];
  origin: string | undefined;
  pending: string | null | undefined;
  optional: boolean;
  frame: TakeoverFrameSnapshot | null;
  connState: TakeoverConnectionState;
  streamMode: TakeoverMode;
  statusNote: string;
  bandwidthProfile: string;
  fullscreen: boolean;
  hudHidden: boolean;
  touchKeyboardOpen: boolean;
  pasteFallbackOpen: boolean;
  vaultKey: string;
  vaultOpen: boolean;
  takeover: boolean;
  canTakeover: boolean;
  trackpadMode: boolean;
  cursorPos: { x: number; y: number } | null;
  stageSize: { width: number; height: number } | null;
  visualHeight: number | null;
  nowMs: number | undefined;
  onDismiss: (() => void) | undefined;
}) {
  const isWatchMode = params.streamMode === "watch";
  const displayHost = params.frame?.origin
    ? formatHost(params.frame.origin)
    : params.origin
      ? formatHost(params.origin)
      : params.profile.name;
  const knownInputState =
    params.frame?.activeInput !== undefined && params.frame?.activeInput !== null;
  const inEditableField = Boolean(
    params.frame?.activeInput?.editable || params.touchKeyboardOpen || params.pasteFallbackOpen,
  );
  const currentBwLabel =
    BANDWIDTH_CYCLE.find((item) => item.id === params.bandwidthProfile)?.label ?? "Auto";
  const statusDotClass =
    params.connState === "expired" || params.statusNote === "Reconnecting…"
      ? "takeover-pill-dot is-warn"
      : params.connState === "disconnected"
        ? "takeover-pill-dot is-danger"
        : params.connState === "connected"
          ? isWatchMode
            ? "takeover-pill-dot is-live"
            : "takeover-pill-dot is-control"
          : "takeover-pill-dot is-muted";

  const titleLabel = params.pending
    ? "Verify outcome"
    : params.optional
      ? "Browser session"
      : "Sign in";
  const contextLabel = !params.client && params.device?.name ? params.device.name : "";
  const recoveryTimestamp = getRecoveryTimestamp(params.profile);
  const notifState = getRecoveryNotificationState(params.profile, params.nodes, params.nowMs);
  const isLiveTakeover = notifState === "live";
  const isExpired = notifState === "expired";
  const isOffline = notifState === "offline";
  const isLivePaused = Boolean(
    isLiveTakeover && (params.profile.recovery?.paused || params.profile.recovery?.pending),
  );
  const showQuickResume = Boolean(
    params.profile.recovery?.paused &&
      !params.pending &&
      !params.takeover &&
      params.canTakeover &&
      !isOffline,
  );
  const showDismiss = Boolean(params.onDismiss && !isLivePaused);

  const overlayClass = [
    "takeover-overlay",
    params.fullscreen ? "is-fullscreen" : "",
    isWatchMode ? "is-watch-mode" : "",
    params.hudHidden ? "is-hud-tucked" : "",
    params.touchKeyboardOpen ? "is-keyboard-open" : "",
    params.vaultOpen ? "is-vault-open" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const shift = params.touchKeyboardOpen
    ? keyboardShift(params.frame, params.stageSize, params.visualHeight)
    : 0;
  const overlayStyle = {
    "--takeover-vvh": params.visualHeight ? `${params.visualHeight}px` : undefined,
    "--takeover-accessory-height": `${ACCESSORY_HEIGHT}px`,
    "--takeover-pan": `-${shift}px`,
  } as CSSProperties;

  const openPages = params.frame?.openPages ?? [];
  const otherPages = openPages.filter((pg) => !pg.active);
  const visibleOtherPages = otherPages.slice(0, 2);
  const overflowPageCount = Math.max(0, otherPages.length - visibleOtherPages.length);
  const virtualCursorPx =
    params.trackpadMode &&
    params.takeover &&
    !isWatchMode &&
    params.cursorPos &&
    params.stageSize
      ? mapRemoteToStagePx(
          params.stageSize.width,
          params.stageSize.height,
          params.frame?.width ?? 1280,
          params.frame?.height ?? 800,
          params.cursorPos.x,
          params.cursorPos.y,
        )
      : null;

  return {
    displayHost,
    showCopyBtn: !knownInputState || Boolean(params.frame?.activeInput?.hasSelection),
    showPasteBtn: !knownInputState || inEditableField,
    showKeyboardBtn: !knownInputState || inEditableField,
    showVaultBtn: Boolean(
      params.vaultKey &&
        (!knownInputState ||
          inEditableField ||
          params.frame?.activeInput?.hasLoginForm ||
          params.vaultOpen),
    ),
    currentBwLabel,
    statusDotClass,
    titleLabel,
    contextLabel,
    recoveryTimestamp,
    isLiveTakeover,
    isExpired,
    isOffline,
    showQuickResume,
    showDismiss,
    overlayClass,
    overlayStyle,
    openPages,
    visibleOtherPages,
    overflowPageCount,
    virtualCursorPx,
  };
}
