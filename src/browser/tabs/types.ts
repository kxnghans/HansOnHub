import type { CDPSession, Dialog, Page } from "playwright-core";
import type { TabHumanActivityTracker } from "../human-activity";
import type { PagePolicyInterceptor } from "../interceptor";
import type { PageTelemetryBuffer } from "../page/page-telemetry";

export type BlockingTabDescriptor = {
  category: "another_client" | "extra_owned_tab" | "operator_tab_or_popup";
  /** True when the blocking page is a popup window (e.g. an OAuth popup). Never exposes URLs or titles. */
  isPopup?: boolean;
  /** Present ONLY for the requesting client's own extra tabs/popups (`extra_owned_tab`). */
  tabId?: string;
};

export const MAX_TABS_PER_CLIENT_PROFILE = 8;
export const MAX_RECYCLED_TAB_IDS_PER_KEY = 32;

export interface ArmedDialogRule {
  origin?: string;
  action: "accept" | "dismiss";
  promptText?: string;
}

export interface HandledDialogSummary {
  dialogType: string;
  message: string;
  action: "accept" | "dismiss";
}

export interface OwnedClientTab {
  tabId: string;
  targetId?: string;
  profileId: string;
  clientId: string;
  page: Page;
  interceptor: PagePolicyInterceptor;
  isPopup: boolean;
  lastActivityMs: number;
  lastHttpStatus: number | null;
  softAuthRedirectUrl?: string;
  offline?: boolean;
  errors?: { consoleErrors: number; networkErrors: number };
  telemetry?: PageTelemetryBuffer;
  /** Persistent per-tab CDP session for emulation overrides (offline, timezone, locale, DPR). */
  emulationCdp?: CDPSession | null;
  /** Persistent per-popup CDP sessions for emulation overrides (detached on popup/tab close or reset). */
  popupEmulationCdp?: WeakMap<Page, CDPSession>;
  /** Tracked active popup emulation CDP sessions so tab teardown cleanly detaches all of them. */
  popupEmulationSessions?: Set<CDPSession>;
  pendingDialog: Dialog | null;
  pendingDialogId?: string | null;
  armedDialog: ArmedDialogRule | null;
  lastHandledDialog: HandledDialogSummary | null;
  humanActivity?: TabHumanActivityTracker;
}

export interface QuarantinedTabEntry {
  tabId: string;
  targetId: string;
  profileId: string;
  clientId: string;
  page: Page;
}

export function makeTabKey(profileId: string, clientId: string): string {
  return `${profileId}:${clientId}`;
}
